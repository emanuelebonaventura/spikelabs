import pickle, numpy as np
S = pickle.load(open("pred_10d.pkl", "rb"))
n = np.array([s[0] for s in S]); k = np.array([s[1] for s in S]); tp = np.array([s[2] for s in S]); tr = np.array([s[3] for s in S]); sv = np.array([s[4] for s in S])
def row(lab, e): return f"{lab:22} n={len(e):4} | buono {np.mean((e>=-2)&(e<=0)):5.1%} | ritardo1 {np.mean(e==1):4.1%} | ritardo2+ {np.mean(e>=2):4.1%} | anticipo>2 {np.mean(e<-2):4.1%}"
e = np.floor(tp - np.where(k == 1, 0.6, 1.4)) - tr
base = []
for name in dict.fromkeys(n): print(row(name, e[n == name]))
print(row("TOTALE", e))
for d1, dn in ((0.6, 1.4), (0.6, 1.0), (1.0, 1.4), (0.3, 1.4)):
    print(d1, dn, row("", np.floor(tp - np.where(k == 1, d1, dn)) - tr))
