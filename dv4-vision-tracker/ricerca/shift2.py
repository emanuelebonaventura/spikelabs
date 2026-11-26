import pickle, numpy as np
S = pickle.load(open("pred_w1.0.pkl", "rb"))
k = np.array([s[1] for s in S]); tp = np.array([s[2] for s in S]); tr = np.array([s[3] for s in S])
print("  d1   dN | buono (da -2 a 0) | ritardo 1s | ritardo 2s+ | anticipo oltre 2s")
for d1 in (0, 0.3, 0.6, 1.0):
    for dn in (0.6, 1.0, 1.4, 1.8):
        e = np.floor(tp - np.where(k == 1, d1, dn)) - tr
        print(f"  {d1:.1f}  {dn:.1f} | {np.mean((e>=-2)&(e<=0)):6.1%} | {np.mean(e==1):5.1%} | {np.mean(e>=2):5.1%} | {np.mean(e<-2):5.1%}")
