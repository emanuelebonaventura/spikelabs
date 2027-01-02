"""Rilevamento persone nel video (YOLO11s; scheda video o CPU: vedi dispositivo.py).

Per ogni campione (5 al secondo) salva i riquadri delle persone in pixel del
video originale. I piedi (centro del bordo basso) si portano in cm sul campo
con court_calibration.load_calibration(...).to_court().

Va lanciato con l'ambiente separato:
    .venv\\Scripts\\python.exe persone.py --esporta          # una volta: scarica YOLO e lo converte in ONNX
    .venv\\Scripts\\python.exe persone.py santateresa        # scrive dati/persone_santateresa.npz
"""
import argparse
import os
import time

import cv2
import numpy as np

from verita import HERE, partite

MODEL_PT = "yolo11s.pt"
MODEL_ONNX = os.path.join(HERE, "modelli", "yolo11s_1280.onnx")
IMGSZ = (736, 1280)          # (alto, largo): i giocatori lontani sono piccoli, serve risoluzione
FPS_OUT = 5
CONF = 0.25
NMS_IOU = 0.5


def export():
    from ultralytics import YOLO
    os.makedirs(os.path.dirname(MODEL_ONNX), exist_ok=True)
    cwd = os.getcwd()
    os.chdir(os.path.dirname(MODEL_ONNX))  # ultralytics scarica i pesi nella cartella corrente
    try:
        path = os.path.abspath(YOLO(MODEL_PT).export(format="onnx", imgsz=IMGSZ, simplify=True, opset=17))
    finally:
        os.chdir(cwd)
    os.replace(path, MODEL_ONNX)
    print("modello:", MODEL_ONNX)


def session():
    import dispositivo
    s = dispositivo.sessione(MODEL_ONNX)
    print("esecuzione su:", s.get_providers()[0])
    return s


ZERO_UNO = np.arange(256, dtype=np.float32) / 255.0      # byte -> 0..1 con cv2.LUT: come dividere, 5 volte più veloce


def letterbox(img):
    h, w = img.shape[:2]
    r = min(IMGSZ[0] / h, IMGSZ[1] / w)
    nh, nw = int(round(h * r)), int(round(w * r))
    top, left = (IMGSZ[0] - nh) // 2, (IMGSZ[1] - nw) // 2
    out = np.full((IMGSZ[0], IMGSZ[1], 3), 114, np.uint8)
    out[top:top + nh, left:left + nw] = cv2.resize(img, (nw, nh), interpolation=cv2.INTER_AREA)
    blob = np.empty((1, 3, *IMGSZ), np.float32)
    for k, piano in enumerate(reversed(cv2.split(out))):                # BGR -> RGB
        cv2.LUT(piano, ZERO_UNO, blob[0, k])
    return blob, r, left, top


BALL_CLASS, BALL_CONF = 32, 0.05   # "sports ball": soglia bassa, si filtra dopo con la traiettoria


def detect(sess, img, with_ball=False, pronta=None):
    """Riquadri persona [x1, y1, x2, y2, conf] in pixel dell'immagine originale.

    Con with_ball=True ritorna anche i candidati palla [cx, cy, conf].
    `pronta`: il risultato di letterbox(img) gia' calcolato (img non serve).
    """
    blob, r, left, top = pronta or letterbox(img)
    pred = sess.run(None, {sess.get_inputs()[0].name: blob})[0][0]   # (84, N): cx cy w h + 80 classi; ncnn (6, N): + persona, palla
    people = _people(pred, r, left, top)
    if not with_ball:
        return people
    bc = pred[4 + BALL_CLASS] if len(pred) > 6 else pred[5]
    k = bc > BALL_CONF
    balls = np.c_[(pred[0, k] - left) / r, (pred[1, k] - top) / r, bc[k]].astype(np.float32)
    if len(balls) > 1:
        idx = np.array(cv2.dnn.NMSBoxes([[x - 10, y - 10, 20, 20] for x, y, _ in balls],
                                        balls[:, 2].tolist(), BALL_CONF, 0.3)).reshape(-1)
        balls = balls[idx]
    return people, balls


def _people(pred, r, left, top):
    conf = pred[4]                                                    # classe 0 = persona
    keep = conf > CONF
    if not keep.any():
        return np.zeros((0, 5), np.float32)
    cx, cy, w, h = pred[:4, keep]
    conf = conf[keep]
    x1, y1 = (cx - w / 2 - left) / r, (cy - h / 2 - top) / r
    boxes = np.stack([x1, y1, w / r, h / r], 1)
    idx = cv2.dnn.NMSBoxes(boxes.tolist(), conf.tolist(), CONF, NMS_IOU)
    idx = np.array(idx).reshape(-1)
    b = boxes[idx]
    return np.c_[b[:, 0], b[:, 1], b[:, 0] + b[:, 2], b[:, 1] + b[:, 3], conf[idx]].astype(np.float32)


def run(name, limit_s=None):
    info = partite()[name]
    sess = session()
    cap = cv2.VideoCapture(info["video"])
    fps = cap.get(cv2.CAP_PROP_FPS) or 30
    n = int(cap.get(cv2.CAP_PROP_FRAME_COUNT))
    step = fps / FPS_OUT
    ts, counts, dets, bcounts, bdets = [], [], [], [], []
    next_take, i, t0, bad = 0.0, 0, time.time(), 0
    while True:
        if limit_s and i / fps > limit_s:
            break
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
            d, b = detect(sess, frame, with_ball=True)
            ts.append(cap.get(cv2.CAP_PROP_POS_MSEC) / 1000)  # orologio del video, non il conteggio: negli AVI con fotogrammi mancanti (Letojanni) il conteggio resta indietro fino a 4 s
            counts.append(len(d))
            dets.append(d)
            bcounts.append(len(b))
            bdets.append(b)
            next_take += step
        i += 1
        if i % int(fps * 300) == 0:
            el = time.time() - t0
            print(f"  {i / fps / 60:.0f}/{n / fps / 60:.0f} min ({el:.0f} s, {len(ts) / el:.1f} campioni/s)", flush=True)
    out = os.path.join(HERE, "dati", f"persone_{name}.npz")
    np.savez_compressed(out, t=np.array(ts), n=np.array(counts),
                        boxes=np.concatenate(dets) if dets else np.zeros((0, 5), np.float32),
                        n_ball=np.array(bcounts),
                        balls=np.concatenate(bdets) if bdets else np.zeros((0, 3), np.float32))
    print("scritto", out, f"({len(ts)} campioni, {time.time() - t0:.0f} s)")


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("partita", nargs="?")
    ap.add_argument("--esporta", action="store_true")
    ap.add_argument("--secondi", type=float, help="analizza solo i primi N secondi (prova)")
    a = ap.parse_args()
    if a.esporta:
        export()
    if a.partita:
        run(a.partita, a.secondi)
