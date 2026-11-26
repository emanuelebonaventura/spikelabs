import pickle, numpy as np
S = pickle.load(open("pred_10s.pkl", "rb"))
k = np.array([s[1] for s in S]); tp = np.array([s[2] for s in S]); tr = np.array([s[3] for s in S])
sic = np.array([s[5]["sicurezza"] for s in S]); prob = np.array([s[5]["prob"] for s in S])
e = np.floor(tp - np.where(k == 1, 0.6, 1.4)) - tr
bad = ~((e >= -2) & (e <= 0))
print(f"azioni {len(e)}, non buone {bad.mean():.1%}")
for name, v in (("sicurezza", sic), ("prob", prob)):
    print(f"\n{name}:")
    for lo, hi, lab in ((-9, 0.12, "dubbio"), (0.12, 0.35, "medio"), (0.35, 9, "sicuro")):
        m = (v >= lo) & (v < hi)
        print(f"  {lab:7} {m.mean():5.1%} delle azioni | non buone {bad[m].mean():5.1%} | ritardo≥1 {(e[m]>=1).mean():5.1%}")
    order = np.argsort(v)
    for frac in (0.1, 0.2, 0.3, 0.5):
        n = int(frac * len(v))
        print(f"  controllando il {frac:.0%} meno sicuro trovi il {bad[order[:n]].sum() / bad.sum():.0%} degli errori")
