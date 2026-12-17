"""Palla con i modelli VballNet (asigatchov, licenza MIT) in ONNX (DirectML o CPU, vedi dispositivo.py).

I modelli guardano 9 fotogrammi consecutivi in scala di grigi e danno, per
ognuno, dove si trova la palla. Due famiglie:
    heatmap (VballNetV4c, 288x512): una mappa di calore per fotogramma
    grid    (VballNetGrid*, 432x768 o 576x1024): griglia con confidenza e posizione fine

I file .onnx stanno in esterni/fast-volleyball-tracking-inference/models.
"""
import os

import cv2
import numpy as np

from verita import HERE

MODELS_DIR = os.path.join(HERE, "esterni", "fast-volleyball-tracking-inference", "models")
MODELS = {
    "V4c": "VballNetV4c_seq9_grayscale_20260908_213829.onnx",
    "GridV2b": "VballNetGridV2b_seq9_grayscale_20260909_001145.onnx",
    "GridV3": "VballNetGridV3_seq9_grayscale_20260908_225156.onnx",
}
SEQ = 9


class BallModel:
    def __init__(self, name="GridV3", threshold=0.5):
        import onnxruntime as ort
        path = os.path.join(MODELS_DIR, MODELS[name])
        import dispositivo
        self.sess = ort.InferenceSession(path, providers=dispositivo.providers())
        inp, out = self.sess.get_inputs()[0], self.sess.get_outputs()[0]
        self.in_name = inp.name
        self.h, self.w = inp.shape[2], inp.shape[3]
        self.grid = "grid" in out.name or "Grid" in name
        self.out_ch = out.shape[1]
        self.threshold = threshold
        self.name = name

    def prep(self, frame):
        g = cv2.cvtColor(frame, cv2.COLOR_BGR2GRAY)
        return cv2.resize(g, (self.w, self.h), interpolation=cv2.INTER_AREA).astype(np.float32) / 255.0

    def run(self, clip, frame_w, frame_h):
        """clip: 9 fotogrammi già preparati. Ritorna 9 righe [visibile, x, y, conf] in pixel del video."""
        x = np.stack(clip)[None]
        out = self.sess.run(None, {self.in_name: x})[0][0]
        sx, sy = frame_w / self.w, frame_h / self.h
        res = []
        if self.grid:
            planes = self.out_ch // SEQ
            rows, cols = out.shape[1], out.shape[2]
            o = out.reshape(SEQ, planes, rows, cols)
            for k in range(SEQ):
                conf = o[k, 0]
                i = int(np.argmax(conf))
                r, c = divmod(i, cols)
                p = float(conf[r, c])
                if p < self.threshold:
                    res.append((0, -1, -1, p))
                    continue
                xx = (c + float(o[k, 1, r, c])) * (self.w / cols)
                yy = (r + float(o[k, 2, r, c])) * (self.h / rows)
                res.append((1, xx * sx, yy * sy, p))
        else:
            for k in range(SEQ):
                hm = out[k]
                i = int(np.argmax(hm))
                r, c = divmod(i, hm.shape[1])
                p = float(hm[r, c])
                if p < self.threshold:
                    res.append((0, -1, -1, p))
                    continue
                m = (hm > self.threshold).astype(np.uint8)
                n, lab, stats, cent = cv2.connectedComponentsWithStats(m)
                cx, cy = cent[lab[r, c]]
                res.append((1, cx * sx, cy * sy, p))
        return np.array(res, np.float32)


def run_match(name, model_name="V4c"):
    """Palla su tutta la partita, tutti i fotogrammi. Scrive dati/palla_<partita>.npz (t, visibile, x, y, conf)."""
    import time
    from verita import partite
    info = partite()[name]
    model = BallModel(model_name)
    cap = cv2.VideoCapture(info["video"])
    fps = cap.get(cv2.CAP_PROP_FPS) or 30
    n = int(cap.get(cv2.CAP_PROP_FRAME_COUNT))
    W, H = cap.get(cv2.CAP_PROP_FRAME_WIDTH), cap.get(cv2.CAP_PROP_FRAME_HEIGHT)
    # video a 60 fps (telefono): un fotogramma su due, come le partite a 30 su cui sono tarati i segnali
    # (traiettoria.FPS = 30) e metà del lavoro
    passo = max(1, int(round(fps / 30)))
    out, clip, t0, last, bad, k, times = [], [], time.time(), None, 0, 0, []
    while True:
        if k % passo and cap.grab():  # fotogramma saltato: decodificato ma non convertito
            k += 1
            continue
        ok, f = cap.read()
        if not ok:
            # fotogramma rovinato (Sciacca a 126 min): si ripete il precedente per non sfasare i tempi
            bad += 1
            if last is not None and k < n - 30 and bad < 300:
                cap.set(cv2.CAP_PROP_POS_FRAMES, k + 1)
                f = last
            else:
                break
        else:
            bad = 0
        last, k = f, k + 1
        times.append(cap.get(cv2.CAP_PROP_POS_MSEC) / 1000)  # orologio del video, non il conteggio: negli AVI con fotogrammi mancanti (Letojanni) il conteggio resta indietro fino a 4 s
        clip.append(model.prep(f))
        if len(clip) == SEQ:
            out.append(model.run(clip, W, H))
            clip = []
            if len(out) % int(fps / passo * 300 / SEQ) == 0:
                done = len(out) * SEQ * passo
                print(f"  {done / fps / 60:.0f}/{n / fps / 60:.0f} min ({time.time() - t0:.0f} s)", flush=True)
    res = np.vstack(out)
    path = os.path.join(HERE, "dati", f"palla_{name}.npz")
    np.savez_compressed(path, t=np.asarray(times[:len(res)]), v=res[:, 0], x=res[:, 1], y=res[:, 2], conf=res[:, 3])
    print("scritto", path, f"({len(res)} fotogrammi, palla nel {res[:, 0].mean():.0%}, {time.time() - t0:.0f} s)")


def track_segment(model, cap, t0, t1):
    """Palla fotogramma per fotogramma tra t0 e t1 (s). Ritorna (tempi, risultati Nx4)."""
    fps = cap.get(cv2.CAP_PROP_FPS) or 30
    W, H = cap.get(cv2.CAP_PROP_FRAME_WIDTH), cap.get(cv2.CAP_PROP_FRAME_HEIGHT)
    cap.set(cv2.CAP_PROP_POS_MSEC, t0 * 1000)
    i0 = int(round(cap.get(cv2.CAP_PROP_POS_FRAMES)))
    frames = []
    while True:
        ok, f = cap.read()
        if not ok or (i0 + len(frames)) / fps > t1:
            break
        frames.append(model.prep(f))
    n = len(frames) - len(frames) % SEQ
    out = [model.run(frames[k:k + SEQ], W, H) for k in range(0, n, SEQ)]
    res = np.vstack(out) if out else np.zeros((0, 4), np.float32)
    return (i0 + np.arange(len(res))) / fps, res


if __name__ == "__main__":
    import sys
    for name in sys.argv[1:]:
        run_match(name)
