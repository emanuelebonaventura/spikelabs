"""Lati del campo senza .dvw: colore delle maglie nella metà vicina e lontana, ogni 20 s."""
import os, sys, pickle, cv2, numpy as np
sys.path.insert(0, r"C:\Users\incom\Downloads\Aquila\dv4-vision-tracker")
from verita import partite, HERE
from azioni import Partita
out = {}
for n in sys.argv[1:]:
    p = Partita(n, use_ball=False, use_extra=False)
    P = np.load(os.path.join(HERE, "dati", f"persone_{n}.npz")); B = P["boxes"]
    cap = cv2.VideoCapture(os.path.join(HERE, "dati", partite()[n]["video"]))
    rows = []
    for t in np.arange(30, p.pt[-1], 20.0):
        i = min(np.searchsorted(p.pt, t), len(p.pt) - 1)
        sl = slice(p.off[i], p.off[i + 1]); f = p.feet[sl]; b = B[sl]
        inside = (f[:, 0] > -50) & (f[:, 0] < 950)
        near = inside & (f[:, 1] > 950) & (f[:, 1] < 1900); far = inside & (f[:, 1] > -100) & (f[:, 1] < 850)
        if near.sum() < 3 or far.sum() < 3: continue
        cap.set(cv2.CAP_PROP_POS_MSEC, p.pt[i] * 1000); ok, img = cap.read()
        if not ok: continue
        lab = cv2.cvtColor(img, cv2.COLOR_BGR2LAB).astype(float)
        def jersey(mask):
            cols = []
            for x1, y1, x2, y2, *_ in b[mask]:
                h, w = y2 - y1, x2 - x1
                ya, yb = int(y1 + 0.2 * h), int(y1 + 0.45 * h); xa, xb = int(x1 + 0.3 * w), int(x2 - 0.3 * w)
                if yb - ya >= 3 and xb - xa >= 2:
                    cols.append(np.median(lab[ya:yb, xa:xb].reshape(-1, 3), 0))
            return np.median(cols, 0) if len(cols) >= 2 else None
        cn, cf = jersey(near), jersey(far)
        if cn is None or cf is None: continue
        rows.append((p.pt[i], cn, cf))
    out[n] = rows
    print(f"{n}: {len(rows)} campioni", flush=True)
pickle.dump(out, open("lati_colore.pkl", "wb"))
