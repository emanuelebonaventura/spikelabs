"""Calibrazione del campo nel browser (2026-11-11: "DV4 Sync dentro SpikeLabs, proprio come interfaccia").

Prima era la finestra Tk di dv4-vision-tracker/1_calibrate_court.py. Qui restano solo i conti, con lo
stesso codice (court_calibration.solve) e lo stesso file .calibration.json (version 3): la pagina
/calibrazione disegna fotogramma, punti e campo proiettato; il server legge i fotogrammi, calcola e salva.
"""
import base64
import json
import os
import shutil
import threading

import cv2
import numpy as np

import percorsi
from court_calibration import COURT_L, COURT_W, LINE_BY_KEY, LINES, WARN_PX, project, solve

COURT_SEGMENTS = [
    ((0, 0), (COURT_W, 0)), ((COURT_W, 0), (COURT_W, COURT_L)),
    ((COURT_W, COURT_L), (0, COURT_L)), ((0, COURT_L), (0, 0)),
    ((0, 600), (COURT_W, 600)), ((0, 900), (COURT_W, 900)), ((0, 1200), (COURT_W, 1200)),
]
ZONE_SEGMENTS = [((300, 0), (300, COURT_L)), ((600, 0), (600, COURT_L)),
                 ((0, 300), (COURT_W, 300)), ((0, 1500), (COURT_W, 1500))]
# zone DV4 da sinistra a destra viste dalla telecamera; la metà lontana è specchiata
ZONE_LABELS = [((150, 150), 1), ((450, 150), 6), ((750, 150), 5),
               ((150, 450), 9), ((450, 450), 8), ((750, 450), 7),
               ((150, 750), 2), ((450, 750), 3), ((750, 750), 4),
               ((150, 1050), 4), ((450, 1050), 3), ((750, 1050), 2),
               ((150, 1350), 7), ((450, 1350), 8), ((750, 1350), 9),
               ((150, 1650), 5), ((450, 1650), 6), ((750, 1650), 1)]
BIRD_K, BIRD_M = 0.12, 150          # vista dall'alto: 0,12 px per cm, 1,5 m di margine

_lock = threading.Lock()
_cap = {}                            # video → (VideoCapture, fps, durata, (w, h))
_usato = {}                          # video → ultimo uso (il file si chiude dopo 60 s: si può spostare o rinominare)
_timer = None


def _chiudi_inattivi():
    global _timer
    import time
    with _lock:
        for v in [v for v, t in _usato.items() if time.time() - t > 60]:
            if v in _cap:
                _cap.pop(v)[0].release()
            _usato.pop(v, None)
        _timer = threading.Timer(30, _chiudi_inattivi) if _cap else None
        if _timer:
            _timer.daemon = True
            _timer.start()


def linee():
    return [{"chiave": l.key, "nome": l.label, "tipo": l.kind, "cm": l.value, "colore": l.color, "aiuto": l.hint}
            for l in LINES]


def _apri(video):
    global _timer
    import time
    _usato[video] = time.time()
    if _timer is None:
        _timer = threading.Timer(30, _chiudi_inattivi)
        _timer.daemon = True
        _timer.start()
    if video in _cap:
        return _cap[video]
    cap = cv2.VideoCapture(video)
    if not cap.isOpened():
        raise ValueError("Video non leggibile: " + os.path.basename(video))
    fps = cap.get(cv2.CAP_PROP_FPS) or 25
    dur = max(0.0, cap.get(cv2.CAP_PROP_FRAME_COUNT) / fps - 0.5)
    size = (int(cap.get(cv2.CAP_PROP_FRAME_WIDTH)), int(cap.get(cv2.CAP_PROP_FRAME_HEIGHT)))
    if len(_cap) > 3:
        for k in list(_cap)[:-2]:
            _cap.pop(k)[0].release()
            _usato.pop(k, None)
    _cap[video] = (cap, fps, dur, size)
    return _cap[video]


def info_video(video):
    with _lock:
        _, fps, dur, size = _apri(video)
    return {"durata": dur, "fps": fps, "larghezza": size[0], "altezza": size[1]}


def fotogramma(video, t):
    """BGR del fotogramma al secondo t (se non si legge, il primo)."""
    with _lock:
        cap = _apri(video)[0]
        cap.set(cv2.CAP_PROP_POS_MSEC, max(0.0, float(t)) * 1000)
        ok, f = cap.read()
        if not ok:
            cap.set(cv2.CAP_PROP_POS_FRAMES, 0)
            ok, f = cap.read()
    if not ok:
        raise ValueError("Fotogramma non leggibile")
    return f


def jpeg(img, q=90):
    return cv2.imencode(".jpg", img, [cv2.IMWRITE_JPEG_QUALITY, q])[1].tobytes()


def leggi(path):
    """Punti, secondo del fotogramma e correzione dell'obiettivo di una calibrazione salvata."""
    if not path or not os.path.exists(path):
        return None
    try:
        with open(path, encoding="utf-8") as f:
            d = json.load(f)
    except (OSError, ValueError):
        return None
    return {"punti": {k: v.get("points_px", []) for k, v in d.get("lines", {}).items() if k in LINE_BY_KEY},
            "t": float(d.get("frame_time_s", 1.0)), "obiettivo": bool(d.get("distortion", {}).get("enabled", True)),
            "errore": d.get("rms_error_px"), "video": d.get("video")}


def _punti(p):
    return {l.key: [tuple(map(float, q)) for q in (p or {}).get(l.key, [])] for l in LINES}


def _polilinea(res, p, q):
    t = np.linspace(0, 1, 40 if res["k1"] else 2)[:, None]
    court = np.asarray(p, float) * (1 - t) + np.asarray(q, float) * t
    hp = np.c_[court, np.ones(len(court))] @ res["G"].T
    if hp[:, 2].min() * hp[:, 2].max() <= 0:
        return None
    return np.round(res["dist"].distort(hp[:, :2] / hp[:, 2:3]), 1).tolist()


def _alto(frame, res):
    """Vista dall'alto: per ogni pixel, cm sul campo → pixel del video (come la finestra Tk)."""
    bw, bh = int((COURT_W + 2 * BIRD_M) * BIRD_K), int((COURT_L + 2 * BIRD_M) * BIRD_K)
    xs, ys = np.meshgrid(np.arange(bw), np.arange(bh))
    court = np.c_[xs.ravel(), ys.ravel()] / BIRD_K - BIRD_M
    src = res["dist"].distort(project(res["G"], court)).astype(np.float32)
    top = cv2.remap(frame, src[:, 0].reshape(bh, bw), src[:, 1].reshape(bh, bw), cv2.INTER_LINEAR)
    s = np.array([[BIRD_K, 0, BIRD_M * BIRD_K], [0, BIRD_K, BIRD_M * BIRD_K], [0, 0, 1.0]])
    for p, q in COURT_SEGMENTS:
        pp = project(s, [p, q]).round().astype(int)
        cv2.line(top, tuple(pp[0]), tuple(pp[1]), (208, 255, 0), 1, cv2.LINE_AA)
    return "data:image/jpeg;base64," + base64.b64encode(jpeg(top, 85)).decode()


def calcola(video, punti, obiettivo=True, t=None, alto=False):
    """Risultato per la pagina: linee stimate, campo e zone proiettati, errori, avvisi, vista dall'alto."""
    size = info_video(video)
    w, h = size["larghezza"], size["altezza"]
    pts = _punti(punti)
    res = solve(pts, (w, h), fit_distortion=obiettivo)
    rette = {k: (None if l is None else [float(x) for x in l]) for k, l in res.get("fitted", {}).items()}
    out = {"rette": rette, "punti_n": {k: len(v) for k, v in pts.items()}}
    if "G" not in res:
        out["errore"] = res.get("error", "Calibrazione incompleta")
        return out
    q = "ottimo" if res["rms"] < 1.0 else "buono" if res["rms"] < 1.5 else "da controllare"
    out.update({
        "rms": res["rms"], "max": res["max"], "qualita": q, "k1": res["k1"],
        "per_linea": res["per_line"], "soglia": WARN_PX, "incroci": res["n_intersections"],
        "avvisi": res["warnings"], "cm_per_px": res["cm_per_px"],
        "angoli": np.round(res["corners_img"], 1).tolist(),
        "campo": [s for s in (_polilinea(res, p, q_) for p, q_ in COURT_SEGMENTS) if s],
        "zone": [s for s in (_polilinea(res, p, q_) for p, q_ in ZONE_SEGMENTS) if s],
        "etichette": [[*np.round(res["dist"].distort(project(res["G"], [p]))[0], 1).tolist(), z] for p, z in ZONE_LABELS],
        "H": res["H"].tolist(), "k1c": [res["dist"].c.tolist(), res["dist"].r],
    })
    if alto and t is not None:
        try:
            out["alto"] = _alto(fotogramma(video, t), res)
        except ValueError:
            pass
    return out


def salva(video, uscita, punti, t, obiettivo=True):
    """Scrive <uscita> nello stesso formato di 1_calibrate_court.py (version 3), con .bak della precedente."""
    info = info_video(video)
    w, h = info["larghezza"], info["altezza"]
    pts = _punti(punti)
    res = solve(pts, (w, h), fit_distortion=obiettivo)
    if "G" not in res:
        raise ValueError(res.get("error", "Calibrazione incompleta"))
    data = {
        "version": 3,
        "video": os.path.abspath(video),
        "frame_time_s": round(float(t), 2),
        "image_size": [w, h],
        "units": "cm",
        "map_width": COURT_W,
        "map_height": COURT_L,
        "axes": "x: 0 laterale sinistra -> 900 laterale destra; y: 0 fondo lontano -> 900 linea centrale "
                "-> 1800 fondo vicino (visti dalla telecamera)",
        "note": "Le omografie lavorano su pixel CORRETTI dalla distorsione: usare "
                "court_calibration.load_calibration(path).to_court(pixel_video).",
        "distortion": {"model": "radial_k1", "enabled": bool(obiettivo), "k1": res["k1"],
                       "center_px": res["dist"].c.tolist(), "norm_radius_px": res["dist"].r,
                       "formula": "p_corretto = c + (p - c) * (1 + k1 * (|p - c| / R)^2)"},
        "homography_matrix": res["H"].tolist(),
        "homography_court_to_image": res["G"].tolist(),
        "court_corners_px": res["corners_img"].round(1).tolist(),
        "rms_error_px": round(res["rms"], 3),
        "max_error_px": round(res["max"], 3),
        "cm_per_px": {k: round(v, 1) for k, v in res["cm_per_px"].items()},
        "lines": {l.key: {"kind": l.kind, "value_cm": l.value, "points_px": [list(p) for p in pts[l.key]]}
                  for l in LINES if pts[l.key]},
        "creato_da": "SpikeLabs",
    }
    os.makedirs(os.path.dirname(uscita), exist_ok=True)
    if os.path.exists(uscita):
        shutil.copyfile(uscita, percorsi.bak(uscita))
    tmp = uscita + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(data, f, indent=2, ensure_ascii=False)
    os.replace(tmp, uscita)
    return {"file": uscita, "rms": data["rms_error_px"], "avvisi": res["warnings"]}


def anteprima(video, cal_path, cache_dir):
    """Fotogramma della calibrazione con il campo proiettato in azzurro (come l'anteprima di DV4 Sync)."""
    from court_calibration import load_calibration
    out = os.path.join(cache_dir, os.path.splitext(os.path.basename(cal_path))[0] + ".jpg")
    if os.path.exists(out) and os.path.getmtime(out) >= os.path.getmtime(cal_path):
        with open(out, "rb") as f:
            return f.read()
    cal = load_calibration(cal_path)
    f = fotogramma(video, cal.data.get("frame_time_s", 30)).copy()
    for a, b in COURT_SEGMENTS:
        t = np.linspace(0, 1, 40)[:, None]
        pts = cal.to_image(np.array(a) * (1 - t) + np.array(b) * t)
        cv2.polylines(f, [np.int32(pts)], False, (255, 255, 0), max(2, f.shape[1] // 640), cv2.LINE_AA)
    img = jpeg(cv2.resize(f, (640, int(640 * f.shape[0] / f.shape[1]))), 85)
    os.makedirs(cache_dir, exist_ok=True)
    with open(out, "wb") as fh:
        fh.write(img)
    return img
