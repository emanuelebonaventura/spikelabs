"""Secondo livello: tra i candidati battuta (soglia bassa), quali sono veri? Feature sul contesto, LOMO."""
import os, sys, pickle, numpy as np
sys.path.insert(0, r"C:\Users\incom\Downloads\Aquila\dv4-vision-tracker")
from azioni import Partita
from battute_det import detect, M, R
import lightgbm as lgb
names = list(R)
rows = {}
for n in names:
    p = Partita(n)
    cands = detect(M[n]["t"], M[n]["team"], R[n], -2.0, gap=6.0)
    st = np.array([s[0] for s in M[n]["serves"]])
    T = np.array([c[0] for c in cands]); V = np.array([c[2] for c in cands])
    feats, lab = [], []
    bt = np.arange(len(p.ball["seen"])) / 10 if p.ball is not None else None
    for i, (t, te, v) in enumerate(cands):
        prev_gap = t - T[i - 1] if i > 0 else 99
        next_gap = T[i + 1] - t if i + 1 < len(T) else 99
        neigh = V[(np.abs(T - t) < 20) & (np.abs(T - t) > 0.1)]
        def mot(a, b):
            m = (p.st >= t + a) & (p.st < t + b); return p.sv[m].mean() if m.any() else 0
        def ball(a, b):
            if bt is None: return 0
            m = (bt >= t + a) & (bt < t + b); return p.ball["seen"][m].mean() if m.any() else 0
        def court(tt):
            i0 = min(np.searchsorted(p.pt, tt), len(p.pt) - 1); f = p.feet[p.off[i0]:p.off[i0 + 1]]
            inside = (f[:, 0] > -100) & (f[:, 0] < 1000) & (f[:, 1] > -100) & (f[:, 1] < 1900)
            return inside.sum(), len(f)
        c0, a0 = court(t); c3, a3 = court(t + 3)
        feats.append([v, prev_gap, next_gap, neigh.max() if len(neigh) else -9, v - (neigh.max() if len(neigh) else -9),
                      mot(-6, 0), mot(0, 6), mot(0, 6) - mot(-6, 0), mot(6, 12), ball(-6, 0), ball(0, 6), ball(2, 8),
                      c0, a0, c3, a3])
        lab.append(np.min(np.abs(st - (t - 0.5))) <= 2.0)
    rows[n] = (np.array(feats), np.array(lab), T, np.array([c[1] for c in cands]))
    print(f"{n}: {len(cands)} candidati, {np.mean(lab):.0%} veri", flush=True)
pickle.dump(rows, open("battute_stage2.pkl", "wb"))
for thr in (0.3, 0.4, 0.5, 0.6):
    H = D = N = 0; per = []
    for n in names:
        X = np.vstack([rows[m][0] for m in names if m != n]); y = np.concatenate([rows[m][1] for m in names if m != n])
        clf = lgb.LGBMClassifier(n_estimators=300, learning_rate=0.05, num_leaves=15, min_child_samples=20, verbose=-1).fit(X, y)
        pr = clf.predict_proba(rows[n][0])[:, 1]
        keep = pr >= thr
        T = rows[n][2][keep]
        st = np.array([s[0] for s in M[n]["serves"]]); used = set(); hit = 0
        for t in T:
            j = np.argmin(np.abs(st - (t - 0.5)))
            if abs(st[j] - (t - 0.5)) <= 2.0 and j not in used: used.add(j); hit += 1
        H += hit; D += len(T); N += len(st); per.append(f"{n[:6]} {hit/len(st):.0%}/{(len(T)-hit)/max(len(T),1):.0%}")
    print(f"soglia {thr}: trovate {H/N:.1%}, false {(D-H)/max(D,1):.1%} | " + ", ".join(per), flush=True)
