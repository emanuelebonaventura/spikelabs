"""Geometria della calibrazione del campo, condivisa tra Fase 1 e Fase 2.

Modello: un punto del video p (pixel distorti dall'obiettivo) viene prima
raddrizzato con una distorsione radiale a un parametro

    p_u = c + (p - c) * (1 + k1 * (|p - c| / R)^2)

(c = centro immagine, R = mezza diagonale) e poi portato in cm sul campo con
l'omografia H. Coordinate campo, viste dalla telecamera:
    x: 0 = laterale sinistra, 900 = laterale destra
    y: 0 = fondo lontano, 900 = linea centrale, 1800 = fondo vicino

Uso in Fase 2:
    from court_calibration import load_calibration
    cal = load_calibration("video.calibration.json")
    cm = cal.to_court([(x_piedi, y_piedi), ...])   # solo punti A TERRA
"""
import json
import math
from collections import namedtuple

import cv2
import numpy as np

COURT_W, COURT_L = 900, 1800

Line = namedtuple("Line", "key label kind value color hint")
# kind "h" = trasversale (y costante), "v" = laterale (x costante)
LINES = [
    Line("fondo_lontano", "Fondo lontano", "h", 0, "#4dc3ff",
         "Linea di fondo dalla parte opposta alla telecamera. Zooma: lì 1 pixel vale molti cm."),
    Line("3m_lontana", "3 m lontana", "h", 600, "#ffd24d",
         "Vale anche il tratteggio fuori dal campo: allunga la linea e migliora la precisione."),
    Line("centrale", "Linea centrale", "h", 900, "#ffffff",
         "La linea A TERRA sotto la rete. Mai il nastro della rete: sta a 2,43 m d'altezza."),
    Line("3m_vicina", "3 m vicina", "h", 1200, "#c58cff",
         "Vale anche il tratteggio fuori dal campo: allunga la linea e migliora la precisione."),
    Line("fondo_vicino", "Fondo vicino", "h", 1800, "#ff4dd2",
         "Anche se gli angoli sono fuori inquadratura. 3+ punti (sx, centro, dx): servono a "
         "misurare la curvatura dell'obiettivo."),
    Line("laterale_sx", "Laterale sinistra", "v", 0, "#ff5c5c",
         "Laterale a sinistra vista dalla telecamera. Punti agli estremi del tratto visibile."),
    Line("laterale_dx", "Laterale destra", "v", COURT_W, "#7dff4d",
         "Laterale a destra vista dalla telecamera. Punti agli estremi del tratto visibile."),
]
LINE_BY_KEY = {ln.key: ln for ln in LINES}

WARN_PX = 2.5   # oltre questo residuo una linea è sospetta
MAX_K1 = 0.4    # oltre, la "distorsione" stimata è quasi certamente un errore di click


class Distortion:
    """Distorsione radiale a un parametro (k1 = 0: nessuna correzione)."""

    def __init__(self, k1, width, height):
        self.k1 = float(k1)
        self.c = np.array([width / 2, height / 2], float)
        self.r = math.hypot(width, height) / 2

    def undistort(self, pts):
        """Pixel del video → pixel corretti."""
        d = np.asarray(pts, float).reshape(-1, 2) - self.c
        if self.k1 == 0:
            return d + self.c
        r2 = (d ** 2).sum(1) / self.r ** 2
        return self.c + d * (1 + self.k1 * r2)[:, None]

    def distort(self, pts):
        """Pixel corretti → pixel del video (inversa iterativa)."""
        du = np.asarray(pts, float).reshape(-1, 2) - self.c
        if self.k1 == 0:
            return du + self.c
        d = du.copy()
        for _ in range(25):
            r2 = (d ** 2).sum(1) / self.r ** 2
            d = du / (1 + self.k1 * r2)[:, None]
        return self.c + d


# --------------------------------------------------------------------------- #
# Primitive
# --------------------------------------------------------------------------- #

def court_line(ln):
    """Retta omogenea nel sistema campo."""
    return np.array([0.0, 1.0, -ln.value]) if ln.kind == "h" else np.array([1.0, 0.0, -ln.value])


def fit_image_line(pts):
    """Retta ai minimi quadrati totali, normalizzata (a²+b²=1). None se degenere."""
    p = np.asarray(pts, float)
    if len(p) < 2 or np.ptp(p, axis=0).max() < 5:
        return None
    c = p.mean(axis=0)
    n = np.linalg.svd(p - c)[2][1]
    return np.array([n[0], n[1], -n @ c])


def intersect(l1, l2):
    p = np.cross(l1, l2)
    if abs(p[2]) < 1e-12:
        return None
    return p[:2] / p[2]


def project(m, pts):
    pts = np.asarray(pts, float).reshape(-1, 2)
    hp = np.c_[pts, np.ones(len(pts))] @ m.T
    return hp[:, :2] / hp[:, 2:3]


def _norm_matrix(cx, cy, s):
    return np.array([[1 / s, 0, -cx / s], [0, 1 / s, -cy / s], [0, 0, 1.0]])


def _line_residuals(g, obs, dist):
    """Distanza con segno (px) di ogni punto cliccato, raddrizzato, dalla sua linea proiettata."""
    gi = np.linalg.inv(g).T
    out = []
    for lc, pts in obs:
        li = gi @ lc
        li = li / math.hypot(li[0], li[1])
        out.append(dist.undistort(pts) @ li[:2] + li[2])
    return np.concatenate(out)


def _levenberg_marquardt(f, v, iters=80, eps=1e-6):
    r = f(v)
    cost, lam = r @ r, 1e-3
    for _ in range(iters):
        jac = np.empty((len(r), len(v)))
        for i in range(len(v)):
            d = np.zeros(len(v))
            d[i] = eps
            jac[:, i] = (f(v + d) - f(v - d)) / (2 * eps)
        a, b = jac.T @ jac, jac.T @ r
        improved = False
        while lam < 1e10:
            try:
                step = np.linalg.solve(a + lam * np.diag(np.diag(a) + 1e-12), -b)
                r_new = f(v + step)
            except np.linalg.LinAlgError:
                lam *= 10
                continue
            c_new = r_new @ r_new
            if c_new < cost:
                v, r, lam, improved = v + step, r_new, max(lam / 10, 1e-12), True
                old, cost = cost, c_new
                break
            lam *= 10
        if not improved or old - cost < 1e-10 * max(old, 1e-12):
            break
    return v


def _refine(g0, obs, img_size, fit_k1):
    """Rifinisce l'omografia campo→immagine corretta (8 parametri) e, se richiesto, k1."""
    w, h = img_size
    ti = _norm_matrix(w / 2, h / 2, w)
    tc = _norm_matrix(COURT_W / 2, COURT_L / 2, COURT_W)
    ti_inv = np.linalg.inv(ti)
    gn = ti @ g0 @ np.linalg.inv(tc)
    gn = gn / gn[2, 2]

    def to_g(v):
        return ti_inv @ np.append(v[:8], 1.0).reshape(3, 3) @ tc

    def f(v):
        return _line_residuals(to_g(v), obs, Distortion(v[8] if fit_k1 else 0.0, w, h))

    v0 = gn.flatten()[:8]
    v = _levenberg_marquardt(f, np.append(v0, 0.0) if fit_k1 else v0)
    g = to_g(v)
    return g / g[2, 2], (float(v[8]) if fit_k1 else 0.0)


# --------------------------------------------------------------------------- #
# Calibrazione
# --------------------------------------------------------------------------- #

def can_fit_distortion(points):
    """Serve almeno una linea con 3+ punti ben distribuiti per vedere la curvatura."""
    for p in points.values():
        p = np.asarray(p, float)
        if len(p) >= 3 and np.ptp(p, axis=0).max() > 200:
            return True
    return False


def solve(points, img_size, fit_distortion=True):
    """Calcola la calibrazione dai punti cliccati (pixel del video).

    Ritorna un dict con G (campo→immagine corretta), H (immagine corretta→campo),
    dist (Distortion) e statistiche, oppure {"error": messaggio}.
    """
    fitted = {k: fit_image_line(p) for k, p in points.items()}
    v_keys = [ln.key for ln in LINES if ln.kind == "v" and fitted[ln.key] is not None]
    h_keys = [ln.key for ln in LINES if ln.kind == "h" and fitted[ln.key] is not None]
    missing = []
    if len(v_keys) < 2:
        missing.append("entrambe le laterali")
    if len(h_keys) < 2:
        missing.append("almeno 2 linee trasversali")
    if missing:
        return {"error": "Servono " + " e ".join(missing) + " (2+ punti ciascuna).", "fitted": fitted}

    court_pts, img_pts = [], []
    for vk in v_keys:
        for hk in h_keys:
            p = intersect(fitted[vk], fitted[hk])
            if p is not None and np.all(np.abs(p) < 1e6):
                court_pts.append((LINE_BY_KEY[vk].value, LINE_BY_KEY[hk].value))
                img_pts.append(p)
    if len(court_pts) < 4:
        return {"error": "Le linee tracciate non si incrociano: controlla i punti.", "fitted": fitted}

    g0, _ = cv2.findHomography(np.array(court_pts, float), np.array(img_pts, float), 0)
    if g0 is None:
        return {"error": "Configurazione degenere: controlla i punti.", "fitted": fitted}

    w, h = img_size
    obs = [(court_line(LINE_BY_KEY[k]), np.asarray(p, float)) for k, p in points.items() if p]
    warnings = []
    try:
        g, k1 = _refine(g0, obs, img_size, False)
        if fit_distortion and can_fit_distortion(points):
            g_k, k_k = _refine(g, obs, img_size, True)
            if abs(k_k) <= MAX_K1:
                g, k1 = g_k, k_k
            else:
                warnings.append("Curvatura stimata assurda: probabilmente un punto è sulla linea sbagliata.")
        hmat = np.linalg.inv(g)
    except np.linalg.LinAlgError:
        return {"error": "Calcolo instabile: controlla i punti.", "fitted": fitted}
    hmat = hmat / hmat[2, 2]
    dist = Distortion(k1, w, h)

    res = np.abs(_line_residuals(g, obs, dist))
    per_line, i = {}, 0
    for k, p in points.items():
        if p:
            per_line[k] = float(res[i:i + len(p)].max())
            i += len(p)

    corners_c = np.array([(0, 0), (COURT_W, 0), (COURT_W, COURT_L), (0, COURT_L)], float)
    wsign = (np.c_[corners_c, np.ones(4)] @ g.T)[:, 2]
    if not (np.all(wsign > 0) or np.all(wsign < 0)):
        warnings.append("Il campo attraversa l'orizzonte: qualche punto è sulla linea sbagliata.")
    corners_u = project(g, corners_c)

    def area(q):
        return 0.5 * np.sum(q[:, 0] * np.roll(q[:, 1], -1) - np.roll(q[:, 0], -1) * q[:, 1])
    if area(corners_u) * area(corners_c) < 0:
        warnings.append("Campo specchiato: hai scambiato sinistra/destra o lontano/vicino?")
    bad = [LINE_BY_KEY[k].label for k, m in per_line.items() if m > WARN_PX]
    if bad:
        warnings.append("Punti lontani dal modello su: " + ", ".join(bad) + ".")

    def cm_per_px(y):
        q = dist.distort(project(g, [(COURT_W / 2, y)]))[0]
        back = project(hmat, dist.undistort([q + (0, 1)]))[0]
        return float(np.linalg.norm(back - (COURT_W / 2, y)))

    return {
        "G": g, "H": hmat, "dist": dist, "k1": k1, "fitted": fitted,
        "rms": float(np.sqrt(np.mean(res ** 2))), "max": float(res.max()),
        "per_line": per_line, "n_intersections": len(court_pts),
        "corners_img": dist.distort(corners_u), "warnings": warnings,
        "cm_per_px": {"lontano": cm_per_px(0), "rete": cm_per_px(900), "vicino": cm_per_px(COURT_L)},
    }


class Calibration:
    """Calibrazione caricata da file, per la Fase 2."""

    def __init__(self, data):
        self.data = data
        self.H = np.array(data["homography_matrix"], float)
        self.G = np.array(data["homography_court_to_image"], float)
        w, h = data["image_size"]
        self.dist = Distortion(data.get("distortion", {}).get("k1", 0.0), w, h)

    def to_court(self, pts):
        """Pixel del video (punti A TERRA) → cm sul campo."""
        return project(self.H, self.dist.undistort(pts))

    def to_image(self, pts):
        """cm sul campo → pixel del video."""
        return self.dist.distort(project(self.G, pts))


def load_calibration(path):
    with open(path, encoding="utf-8") as f:
        return Calibration(json.load(f))
