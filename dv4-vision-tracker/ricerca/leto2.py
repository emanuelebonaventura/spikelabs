import pickle, sys, os, cv2, numpy as np
sys.path.insert(0, r"C:\Users\incom\Downloads\Aquila\dv4-vision-tracker")
from verita import partite, HERE
from dvw import Match
S = [s for s in pickle.load(open("pred_10c.pkl", "rb")) if s[0] == "letojanni"]
m = Match(os.path.join(HERE, "dati", partite()["letojanni"]["dvw"]))
setof = {ra.serve.video_time: ra.set for ra in m.rallies if ra.serve and ra.serve.video_time is not None}
B = np.load(os.path.join(HERE, "dati", "palla_letojanni.npz"))
cap = cv2.VideoCapture(os.path.join(HERE, "dati", partite()["letojanni"]["video"]))
def fr(t, lab, col):
    cap.set(cv2.CAP_PROP_POS_MSEC, t * 1000); ok, f = cap.read()
    j = np.searchsorted(B["t"], t)
    if j < len(B["t"]) and B["v"][j]:
        cv2.circle(f, (int(B["x"][j]), int(B["y"][j])), 16, (0, 0, 255), 3)
    f = f[0:620, 100:1180]   # campo e rete, senza il bordo basso
    f = cv2.resize(f, (810, 465))
    cv2.rectangle(f, (0, 0), (810, 40), (0, 0, 0), -1)
    cv2.putText(f, lab, (10, 29), 0, 0.85, col, 2)
    return f
cand = [s for s in S if setof.get(s[4]) == 3 and s[1] >= 2 and s[2] - s[3] < -2.5][:3]
for n, s in enumerate(cand, 1):
    p = int(np.floor(s[2] - 1.4)); u = s[3]
    ts = [p, p + 0.5, p + 1, p + 1.5, p + 2, p + 2.5, u - 0.5, u, u + 0.5, u + 1, u + 1.5, u + 2]
    ts = sorted(set(ts))[:12]
    tiles = []
    for t in ts:
        lab = f"{t:.1f} s" + ("   <- PROGRAMMA" if t == p else "   <- TUO TEMPO" if t == u else "")
        tiles.append(fr(t, lab, (0, 255, 255) if t in (p, u) else (255, 255, 255)))
    while len(tiles) % 3: tiles.append(np.zeros_like(tiles[0]))
    img = np.vstack([np.hstack(tiles[i:i + 3]) for i in range(0, len(tiles), 3)])
    out = os.path.join(HERE, "esempi", f"letojanni_set3_scambio{n}.jpg"); cv2.imwrite(out, img, [cv2.IMWRITE_JPEG_QUALITY, 88]); print(out, p, u)
