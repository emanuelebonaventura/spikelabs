"""Tracker dei giocatori e salti.

Collega i riquadri di `dati/persone_<partita>.npz` (5 al secondo) tra un
istante e il successivo: costo = distanza dei piedi in cm sul campo (con la
posizione prevista dalla velocità) + quanto poco si sovrappongono i riquadri,
abbinamento ottimo (algoritmo ungherese). Un giocatore coperto per un attimo
mantiene il suo numero fino a 1 s.

Salto: i piedi nell'immagine salgono rispetto alla posizione abituale del
giocatore nell'ultimo/prossimo secondo, misurato in altezze del riquadro.
"""
import os

import numpy as np
from scipy.optimize import linear_sum_assignment

from court_calibration import load_calibration
from verita import HERE, partite

MAX_DIST_CM = 180        # spostamento massimo tra due campioni (0,2 s) + margine
MAX_MISS = 5             # campioni (1 s) in cui un giocatore può sparire
JUMP_WIN = 6             # campioni prima/dopo per la posizione abituale (±1,2 s)


def _iou(a, b):
    x0, y0 = np.maximum(a[:, None, 0], b[None, :, 0]), np.maximum(a[:, None, 1], b[None, :, 1])
    x1, y1 = np.minimum(a[:, None, 2], b[None, :, 2]), np.minimum(a[:, None, 3], b[None, :, 3])
    inter = np.clip(x1 - x0, 0, None) * np.clip(y1 - y0, 0, None)
    area = lambda r: (r[:, 2] - r[:, 0]) * (r[:, 3] - r[:, 1])
    return inter / (area(a)[:, None] + area(b)[None, :] - inter + 1e-6)


def track(name):
    """Ritorna dict: t, off (indici per campione), boxes, feet (cm), id (per riquadro), jump (per riquadro)."""
    info = partite()[name]
    P = np.load(os.path.join(HERE, "dati", f"persone_{name}.npz"))
    t, B = P["t"], P["boxes"]
    off = np.r_[0, np.cumsum(P["n"])]
    cal = load_calibration(info["calibrazione"])
    Himg = cal.data["image_size"][1]
    feet = cal.to_court(np.c_[(B[:, 0] + B[:, 2]) / 2, B[:, 3]])
    cut = B[:, 3] >= Himg - 3
    feet[cut, 1] = np.maximum(feet[cut, 1], 1870)
    ids = np.full(len(B), -1)
    tracks = {}            # id -> dict(pos, vel, box, miss)
    next_id = 0
    for i in range(len(t)):
        a, b = off[i], off[i + 1]
        cur = np.arange(a, b)
        live = [k for k, tr in tracks.items() if tr["miss"] <= MAX_MISS]
        if live and len(cur):
            pred = np.array([tracks[k]["pos"] + tracks[k]["vel"] * (1 + tracks[k]["miss"]) for k in live])
            d = np.linalg.norm(pred[:, None] - feet[cur][None], axis=2)
            iou = _iou(np.array([tracks[k]["box"] for k in live]), B[cur, :4])
            cost = d / MAX_DIST_CM + (1 - iou)
            cost[d > MAX_DIST_CM * (1 + 0.5 * np.array([tracks[k]["miss"] for k in live]))[:, None]] = 1e6
            r, c = linear_sum_assignment(cost)
            used = set()
            for rr, cc in zip(r, c):
                if cost[rr, cc] >= 1e6:
                    continue
                k = live[rr]
                j = cur[cc]
                tr = tracks[k]
                tr["vel"] = 0.6 * tr["vel"] + 0.4 * (feet[j] - tr["pos"]) / (1 + tr["miss"])
                tr.update(pos=feet[j], box=B[j, :4], miss=0)
                ids[j] = k
                used.add(cc)
            new = [cc for cc in range(len(cur)) if cc not in used]
        else:
            new = list(range(len(cur)))
        for k in tracks:
            if k not in ids[cur]:
                tracks[k]["miss"] += 1
        for cc in new:
            j = cur[cc]
            tracks[next_id] = dict(pos=feet[j], vel=np.zeros(2), box=B[j, :4], miss=0)
            ids[j] = next_id
            next_id += 1
        tracks = {k: v for k, v in tracks.items() if v["miss"] <= MAX_MISS}
    # salti: piedi nell'immagine rispetto alla mediana del giocatore nei ±1,2 s
    jump = np.zeros(len(B))
    sample = np.repeat(np.arange(len(t)), np.diff(off))
    h = B[:, 3] - B[:, 1]
    for k in np.unique(ids):
        j = np.where(ids == k)[0]
        if len(j) < 5:
            continue
        s = sample[j]
        yb = B[j, 3]
        for q in range(len(j)):
            win = (np.abs(s - s[q]) <= JUMP_WIN)
            base = np.median(yb[win])
            jump[j[q]] = (base - yb[q]) / max(h[j[q]], 1)
        jump[j[cut[j]]] = 0                       # piedi fuori quadro: salto non misurabile
    return dict(t=t, off=off, boxes=B, feet=feet, id=ids, jump=jump, sample=sample)
