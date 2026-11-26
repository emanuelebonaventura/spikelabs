"""Passo 2: segnali di movimento del video, per trovare gli inizi degli scambi.

Per ogni campione (5 al secondo) misura la frazione di pixel che cambiano
rispetto al campione precedente, dentro alcune zone del campo ricavate dalla
calibrazione:
    campo_vicino, campo_lontano    metà campo (giocatori fino a 2 m d'altezza)
    battuta_vicina, battuta_lontana  zone dietro le linee di fondo
    tutto                          l'intera immagine

Uso:
    python segnali.py santateresa      # scrive dati/segnali_santateresa.npz
"""
import argparse
import os
import time

import cv2
import numpy as np

from court_calibration import COURT_L, COURT_W, load_calibration
from verita import HERE, partite

FPS_OUT = 5                 # campioni al secondo
SMALL_W = 640               # larghezza di lavoro
DIFF_THR = 18               # differenza di grigio (0-255) per dire "pixel cambiato"
PERSON_CM = 200             # altezza con cui si allungano le zone verso l'alto

ZONES = {
    "campo_lontano": [(0, 0), (COURT_W, 0), (COURT_W, COURT_L / 2), (0, COURT_L / 2)],
    "campo_vicino": [(0, COURT_L / 2), (COURT_W, COURT_L / 2), (COURT_W, COURT_L), (0, COURT_L)],
    "battuta_lontana": [(-150, -700), (COURT_W + 150, -700), (COURT_W + 150, -50), (-150, -50)],
    # poco profonda: dietro il fondo vicino c'è la telecamera, oltre la proiezione si ribalta
    "battuta_vicina": [(-150, COURT_L + 20), (COURT_W + 150, COURT_L + 20),
                       (COURT_W + 150, COURT_L + 250), (-150, COURT_L + 250)],
}


def zone_masks(cal, size, scale):
    """Maschere delle zone nell'immagine ridotta, allungate verso l'alto di un'altezza d'uomo."""
    w, h = size
    masks = {}
    for name, poly in ZONES.items():
        poly = np.array(poly, float)
        hp = np.c_[poly, np.ones(len(poly))] @ cal.G.T
        if hp[:, 2].min() * hp[:, 2].max() <= 0:
            continue  # zona che finisce dietro la telecamera
        img = cal.to_image(poly) * scale
        # altezza di una persona in pixel ≈ larghezza di 2 m a terra sul bordo più lontano della zona
        cy = poly[:, 1].min()
        a, b = cal.to_image([(0, cy), (COURT_W, cy)]) * scale
        person_px = np.linalg.norm(b - a) / COURT_W * PERSON_CM
        m = np.zeros((h, w), np.uint8)
        cv2.fillPoly(m, [np.int32(img)], 1)
        cv2.fillPoly(m, [np.int32(img - (0, person_px))], 1)
        # unisce base e copia alzata con il loro inviluppo
        hull = cv2.convexHull(np.int32(np.vstack([img, img - (0, person_px)])))
        cv2.fillPoly(m, [hull], 1)
        masks[name] = m.astype(bool)
    masks["tutto"] = np.ones((h, w), bool)
    return masks


def extract(name):
    info = partite()[name]
    cap = cv2.VideoCapture(info["video"])
    fps = cap.get(cv2.CAP_PROP_FPS) or 30
    n = int(cap.get(cv2.CAP_PROP_FRAME_COUNT))
    W, H = int(cap.get(cv2.CAP_PROP_FRAME_WIDTH)), int(cap.get(cv2.CAP_PROP_FRAME_HEIGHT))
    scale = SMALL_W / W
    size = (SMALL_W, int(round(H * scale)))
    if info.get("calibrazione") and os.path.exists(info["calibrazione"]):
        masks = zone_masks(load_calibration(info["calibrazione"]), size, scale)
    else:
        masks = {"tutto": np.ones(size[::-1], bool)}
    step = fps / FPS_OUT
    names = list(masks)
    out_t, out_v = [], []
    prev, next_take, i, t0, bad = None, 0.0, 0, time.time(), 0
    while True:
        if not cap.grab():
            # fotogramma rovinato (Sciacca a 126 min): si salta e si va avanti, non ci si ferma
            bad += 1
            if i < n - 30 and bad < 300:
                i += 1
                cap.set(cv2.CAP_PROP_POS_FRAMES, i)
                continue
            break
        bad = 0
        if i >= next_take:
            ok, frame = cap.retrieve()
            if not ok:
                break
            g = cv2.GaussianBlur(cv2.cvtColor(cv2.resize(frame, size, interpolation=cv2.INTER_AREA),
                                              cv2.COLOR_BGR2GRAY), (5, 5), 0)
            if prev is not None:
                changed = cv2.absdiff(g, prev) > DIFF_THR
                out_t.append(cap.get(cv2.CAP_PROP_POS_MSEC) / 1000)  # orologio del video, non il conteggio: negli AVI con fotogrammi mancanti (Letojanni) il conteggio resta indietro fino a 4 s
                out_v.append([changed[masks[k]].mean() for k in names])
            prev = g
            next_take += step
        i += 1
        if i % int(fps * 600) == 0:
            print(f"  {i / fps / 60:.0f}/{n / fps / 60:.0f} min ({time.time() - t0:.0f} s)", flush=True)
    out = os.path.join(HERE, "dati", f"segnali_{name}.npz")
    np.savez_compressed(out, t=np.array(out_t), v=np.array(out_v, np.float32), names=np.array(names),
                        masks=np.array([masks[k] for k in names]))
    print("scritto", out, f"({len(out_t)} campioni, {time.time() - t0:.0f} s)")


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("partita")
    extract(ap.parse_args().partita)
