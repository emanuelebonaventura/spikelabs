import pickle, numpy as np, sys
S = pickle.load(open(sys.argv[1], "rb"))
k = np.array([s[1] for s in S]); tp = np.array([s[2] for s in S]); tr = np.array([s[3] for s in S])
def m(e): return f"entro1 {np.mean(np.abs(e)<=1):.1%} esatto {np.mean(e==0):.0%} ritardo {np.mean(e>=1):.1%} (2s+ {np.mean(e>=2):.1%}) anticipo {np.mean(e<=-1):.1%} (2s+ {np.mean(e<=-2):.1%}) >2s {np.mean(np.abs(e)>2):.1%}"
print("   d1  dN |")
for d1 in (0, 0.2, 0.4):
    for dn in (0, 0.2, 0.4, 0.6, 0.8, 1.0):
        e = np.floor(tp - np.where(k == 1, d1, dn)) - tr
        print(f"  {d1:.1f} {dn:.1f} | {m(e)}")
