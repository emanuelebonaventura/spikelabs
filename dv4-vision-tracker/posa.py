"""Posa dei giocatori nella zona di rete, dentro gli scambi (YOLO11m-pose, ONNX, DirectML o CPU).

Il gesto dell'alzata (mani sopra la fronte vicino a rete) è il riferimento più
diretto della regola dell'utente. Il modello di posa sull'immagine intera perde
i giocatori lontani, quindi si guarda solo la fascia di rete (da 4,5 m prima a
4,5 m dopo la rete, fino a ~3,5 m d'altezza), tagliata in due riquadri
ingranditi circa 2 volte. Solo dentro gli scambi (dalla battuta, che è già nel
.dvw), 10 fotogrammi al secondo.

Uso:
    .venv\\Scripts\\python.exe posa.py vibo      # scrive dati/posa_vibo.npz
"""
import os
import sys
import time

import cv2
import numpy as np

from court_calibration import COURT_W, load_calibration
from persone import letterbox
from verita import HERE, carica, partite

MODEL = os.path.join(HERE, "modelli", "yolo11m-pose.onnx")
FPS_OUT = 10
CONF = 0.25


class Pose:
    def __init__(self):
        import onnxruntime as ort
        import dispositivo
        self.s = ort.InferenceSession(MODEL, providers=dispositivo.providers())
        self.name = self.s.get_inputs()[0].name

    def __call__(self, img):
        """Ritorna (riquadri x1 y1 x2 y2 conf, punti 17x3) in pixel di img."""
        blob, r, left, top = letterbox(img)
        pred = self.s.run(None, {self.name: blob})[0][0]       # (56, N): box, conf, 17 punti x/y/conf
        k = pred[4] > CONF
        p = pred[:, k]
        if p.shape[1] == 0:
            return np.zeros((0, 5), np.float32), np.zeros((0, 17, 3), np.float32)
        cx, cy, w, h = p[:4]
        boxes = np.stack([(cx - w / 2 - left) / r, (cy - h / 2 - top) / r, w / r, h / r], 1)
        idx = np.array(cv2.dnn.NMSBoxes(boxes.tolist(), p[4].tolist(), CONF, 0.5)).reshape(-1)
        kp = p[5:].T.reshape(-1, 17, 3)[idx].copy()
        kp[:, :, 0] = (kp[:, :, 0] - left) / r
        kp[:, :, 1] = (kp[:, :, 1] - top) / r
        b = boxes[idx]
        return np.c_[b[:, 0], b[:, 1], b[:, 0] + b[:, 2], b[:, 1] + b[:, 3], p[4][idx]].astype(np.float32), kp


def net_tiles(cal, W, H):
    """Due riquadri (x0, y0, x1, y1) che coprono la fascia di rete con un po' di sovrapposizione."""
    floor = cal.to_image([(-200, 450), (COURT_W + 200, 450), (COURT_W + 200, 1350), (-200, 1350)])
    a, b = cal.to_image([(0, 450), (COURT_W, 450)])
    up = np.linalg.norm(b - a) / COURT_W * 350             # 3,5 m d'altezza alla distanza della linea lontana
    x0, x1 = max(0, floor[:, 0].min()), min(W, floor[:, 0].max())
    y0, y1 = max(0, floor[:, 1].min() - up), min(H, floor[:, 1].max())
    mid, ov = (x0 + x1) / 2, (x1 - x0) * 0.08
    return [tuple(map(int, (x0, y0, mid + ov, y1))), tuple(map(int, (mid - ov, y0, x1, y1)))]


def merge(results):
    B = np.vstack([r[0] for r in results])
    K = np.concatenate([r[1] for r in results])
    if len(B) == 0:
        return B, K
    xywh = np.c_[B[:, 0], B[:, 1], B[:, 2] - B[:, 0], B[:, 3] - B[:, 1]]
    idx = np.array(cv2.dnn.NMSBoxes(xywh.tolist(), B[:, 4].tolist(), CONF, 0.5)).reshape(-1)
    return B[idx], K[idx]


def windows(name):
    """Intervalli da analizzare: da 0,5 s dopo ogni battuta a fine azione (massimo 40 s)."""
    m = carica(name)
    rs = [ra for ra in m.rallies if ra.serve and ra.serve.video_time is not None]
    out = []
    for k, ra in enumerate(rs):
        s = ra.serve.video_time
        n = sum(1 for t in ra.touches if t.skill in "AF")
        end = s + 6 + 5 * n
        if k + 1 < len(rs):
            end = min(end, rs[k + 1].serve.video_time - 1)
        out.append((s + 0.5, min(end, s + 40)))
    return out


def run(name):
    info = partite()[name]
    cal = load_calibration(info["calibrazione"])
    cap = cv2.VideoCapture(info["video"])
    fps = cap.get(cv2.CAP_PROP_FPS) or 30
    W, H = int(cap.get(cv2.CAP_PROP_FRAME_WIDTH)), int(cap.get(cv2.CAP_PROP_FRAME_HEIGHT))
    tiles = net_tiles(cal, W, H)
    pose = Pose()
    step = max(1, int(round(fps / FPS_OUT)))
    ts, counts, boxes, kps = [], [], [], []
    wins = windows(name)
    t0 = time.time()
    for w_i, (a, b) in enumerate(wins):
        cap.set(cv2.CAP_PROP_POS_MSEC, a * 1000)
        i = int(round(cap.get(cv2.CAP_PROP_POS_FRAMES)))
        k = 0
        while i / fps <= b:
            if k % step == 0:
                ok, f = cap.read()
                if not ok:
                    break
                res = merge([_shift(pose(f[y0:y1, x0:x1]), x0, y0) for x0, y0, x1, y1 in tiles])
                ts.append(i / fps)
                counts.append(len(res[0]))
                boxes.append(res[0])
                kps.append(res[1])
            elif not cap.grab():
                break
            i += 1
            k += 1
        if (w_i + 1) % 20 == 0:
            print(f"  {w_i + 1}/{len(wins)} scambi ({time.time() - t0:.0f} s)", flush=True)
    out = os.path.join(HERE, "dati", f"posa_{name}.npz")
    np.savez_compressed(out, t=np.array(ts), n=np.array(counts), tiles=np.array(tiles),
                        boxes=np.concatenate(boxes) if boxes else np.zeros((0, 5), np.float32),
                        kps=np.concatenate(kps) if kps else np.zeros((0, 17, 3), np.float32))
    print("scritto", out, f"({len(ts)} fotogrammi, {time.time() - t0:.0f} s)")


def _shift(res, x0, y0):
    b, k = res
    b = b.copy(); k = k.copy()
    b[:, [0, 2]] += x0; b[:, [1, 3]] += y0
    k[:, :, 0] += x0; k[:, :, 1] += y0
    return b, k


if __name__ == "__main__":
    for n in sys.argv[1:]:
        run(n)
