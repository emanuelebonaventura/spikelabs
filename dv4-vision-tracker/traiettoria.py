"""Segnali dalla traiettoria della palla (VballNet): tocchi e inversioni.

Dalla posizione della palla fotogramma per fotogramma (dati/palla_<partita>.npz):
  - pulizia: via i salti impossibili, buchi brevi riempiti, leggera lisciatura;
  - `turn`: quanto cambia la velocità tra prima e dopo (picco = qualcuno tocca la palla);
  - `up`: inversione da "scende" a "sale" (tocco da sotto: ricezione, alzata, difesa);
  - `vy`: velocità verticale in pixel/s (positiva = scende nell'immagine).
"""
import os

import numpy as np

from verita import HERE

FPS = 30.0
MAX_JUMP = 120       # px tra due fotogrammi consecutivi oltre cui il punto è un errore
FILL_GAP = 6         # buchi fino a 6 fotogrammi (0,2 s) riempiti per interpolazione
W = 3                # fotogrammi prima/dopo per stimare le velocità


def load(name):
    d = np.load(os.path.join(HERE, "dati", f"palla_{name}.npz"))
    t, v, x, y = d["t"].astype(float), d["v"].astype(bool), d["x"].astype(float), d["y"].astype(float)
    dt_arr = np.diff(t)
    dt_pos = dt_arr[(dt_arr > 0.005) & (dt_arr < 0.25)]
    fps = float(1.0 / np.median(dt_pos)) if len(dt_pos) else FPS
    max_jump = MAX_JUMP * max(1.0, FPS / max(fps, 10.0))
    x[~v], y[~v] = np.nan, np.nan
    # salti impossibili: punto lontano sia dal precedente sia dal successivo
    dx = np.hypot(np.diff(x), np.diff(y))
    bad = np.zeros(len(x), bool)
    bad[1:-1] = (dx[:-1] > max_jump) & (dx[1:] > max_jump)
    x[bad], y[bad] = np.nan, np.nan
    x, y = _fill(x), _fill(y)
    k = np.ones(3) / 3
    xs, ys = _smooth(x, k), _smooth(y, k)
    vx_b = (xs - np.roll(xs, W)) * fps / W
    vy_b = (ys - np.roll(ys, W)) * fps / W
    vx_a = (np.roll(xs, -W) - xs) * fps / W
    vy_a = (np.roll(ys, -W) - ys) * fps / W
    turn = np.hypot(vx_a - vx_b, vy_a - vy_b)
    up = np.clip(vy_b, 0, None) * np.clip(-vy_a, 0, None)        # scendeva e ora sale
    seen = ~np.isnan(xs)
    turn[~seen], up[~seen] = 0, 0
    return dict(t=t, fps=fps, x=xs, y=ys, vx=(vx_a + vx_b) / 2, vy=(vy_a + vy_b) / 2,
                turn=np.nan_to_num(turn), up=np.nan_to_num(up), seen=seen.astype(float))


def _fill(a):
    a = a.copy()
    nan = np.isnan(a)
    if nan.all():
        return a
    idx = np.arange(len(a))
    good = ~nan
    # lunghezza di ogni buco
    run_start = np.r_[True, nan[1:] != nan[:-1]]
    run_id = np.cumsum(run_start)
    sizes = np.bincount(run_id)[run_id]
    fill = nan & (sizes <= FILL_GAP)
    a[fill] = np.interp(idx[fill], idx[good], a[good])
    return a


def _smooth(a, k):
    out = np.convolve(np.nan_to_num(a), k, "same")
    w = np.convolve((~np.isnan(a)).astype(float), k, "same")
    with np.errstate(invalid="ignore", divide="ignore"):
        out = np.where(w > 0.99, out / w, np.nan)
    return out
