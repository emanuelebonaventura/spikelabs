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
    # stato dei tracciati attivi in array compatti (stesso costo e abbinamento ungherese, ma senza ricostruire array/dict a ogni fotogramma)
    tr_id = np.empty(0, dtype=np.int64)
    tr_pos = np.empty((0, 2), dtype=np.float64)
    tr_vel = np.empty((0, 2), dtype=np.float64)
    tr_box = np.empty((0, 4), dtype=np.float64)
    tr_miss = np.empty(0, dtype=np.int64)
    next_id = 0
    B4 = B[:, :4]
    for i in range(len(t)):
        a, b = off[i], off[i + 1]
        n_cur = b - a
        n_live = len(tr_id)
        matched_tr = np.zeros(n_live, dtype=bool)
        if n_live and n_cur:
            cur_feet = feet[a:b]
            cur_box = B4[a:b]
            step_m = 1 + tr_miss
            pred = tr_pos + tr_vel * step_m[:, None]
            diff = pred[:, None, :] - cur_feet[None, :, :]
            d = np.hypot(diff[:, :, 0], diff[:, :, 1])
            iou = _iou(tr_box, cur_box)
            cost = d / MAX_DIST_CM + (1.0 - iou)
            cost[d > (MAX_DIST_CM * (1.0 + 0.5 * tr_miss))[:, None]] = 1e6
            r, c = linear_sum_assignment(cost)
            used = np.zeros(n_cur, dtype=bool)
            for rr, cc in zip(r, c):
                if cost[rr, cc] >= 1e6:
                    continue
                j = a + cc
                tr_vel[rr] = 0.6 * tr_vel[rr] + 0.4 * (cur_feet[cc] - tr_pos[rr]) / step_m[rr]
                tr_pos[rr] = cur_feet[cc]
                tr_box[rr] = cur_box[cc]
                tr_miss[rr] = 0
                ids[j] = tr_id[rr]
                matched_tr[rr] = True
                used[cc] = True
            new_cc = np.flatnonzero(~used)
        else:
            new_cc = np.arange(n_cur)
        if n_live:
            tr_miss[~matched_tr] += 1
            keep = tr_miss <= MAX_MISS
            if not keep.all():
                tr_id = tr_id[keep]
                tr_pos = tr_pos[keep]
                tr_vel = tr_vel[keep]
                tr_box = tr_box[keep]
                tr_miss = tr_miss[keep]
        if len(new_cc):
            n_new = len(new_cc)
            new_ids = np.arange(next_id, next_id + n_new, dtype=np.int64)
            next_id += n_new
            new_j = a + new_cc
            ids[new_j] = new_ids
            tr_id = np.concatenate((tr_id, new_ids))
            tr_pos = np.vstack((tr_pos, feet[new_j]))
            tr_vel = np.vstack((tr_vel, np.zeros((n_new, 2), dtype=np.float64)))
            tr_box = np.vstack((tr_box, B4[new_j]))
            tr_miss = np.concatenate((tr_miss, np.zeros(n_new, dtype=np.int64)))
    # salti: piedi nell'immagine rispetto alla mediana del giocatore nei ±1,2 s
    jump = np.zeros(len(B))
    sample = np.repeat(np.arange(len(t)), np.diff(off))
    h = np.maximum(B[:, 3] - B[:, 1], 1.0)
    if len(ids):
        order = np.argsort(ids, kind="mergesort")
        s_ids = ids[order]
        splits = np.flatnonzero(s_ids[1:] != s_ids[:-1]) + 1
        starts = np.r_[0, splits]
        ends = np.r_[splits, len(order)]
        yb_all = B[:, 3]
        for a_i, b_i in zip(starts, ends):
            n_j = b_i - a_i
            if n_j < 5:
                continue
            j = order[a_i:b_i]
            s = sample[j].tolist()
            yb = yb_all[j].tolist()
            bases = [0.0] * n_j
            l = r = 0
            for q in range(n_j):
                sq = s[q]
                while s[l] < sq - JUMP_WIN:
                    l += 1
                while r < n_j and s[r] <= sq + JUMP_WIN:
                    r += 1
                w = sorted(yb[l:r])
                m = len(w)
                bases[q] = w[m >> 1] if (m & 1) else 0.5 * (w[(m >> 1) - 1] + w[m >> 1])
            jump[j] = (np.asarray(bases) - yb_all[j]) / h[j]
            jump[j[cut[j]]] = 0                       # piedi fuori quadro: salto non misurabile
    return dict(t=t, off=off, boxes=B, feet=feet, id=ids, jump=jump, sample=sample)
