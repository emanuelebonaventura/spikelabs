import sys, pickle, numpy as np
sys.path.insert(0, r"C:\Users\incom\Downloads\Aquila\dv4-vision-tracker")
from azioni import Partita
from scipy.ndimage import median_filter
C = pickle.load(open("lati_colore.pkl", "rb"))
for n, rows in C.items():
    p = Partita(n, use_ball=False, use_extra=False)
    rs = [ra for ra in p.m.rallies if ra.serve and ra.serve.video_time is not None]
    st = np.array([ra.serve.video_time for ra in rs])
    T = np.array([r[0] for r in rows]); d = np.array([r[1] - r[2] for r in rows])
    d = d - np.median(d, 0) * 0     # niente centratura: il segno conta
    u, s, vt = np.linalg.svd(d - d.mean(0), full_matrices=False)
    proj = (d - d.mean(0)) @ vt[0]
    sm = median_filter(np.sign(proj), size=7, mode="nearest")
    truth, pred = [], []
    for t, v in zip(T, sm):
        k = np.searchsorted(st, t, side="right") - 1
        if k < 0 or k + 1 >= len(rs) or st[k + 1] - st[k] > 60: continue     # solo dentro i set
        truth.append(p.near_team[p.side_key(rs[k])]); pred.append(v)
    truth = np.array(truth); pred = np.array(pred)
    acc = max(np.mean((pred > 0) == (truth == "*")), np.mean((pred > 0) == (truth == "a")))
    print(f"{n:22} campioni {len(truth):4} | lato giusto {acc:.1%} | contrasto colori {s[0]/max(s[1],1e-9):.1f}")
