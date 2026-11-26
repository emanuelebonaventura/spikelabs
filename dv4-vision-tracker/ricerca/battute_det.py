"""Dalle probabilità per istante alle battute trovate: picchi, soppressione dei vicini, soglia."""
import pickle, numpy as np
M = pickle.load(open("battute_meta.pkl", "rb")); R = pickle.load(open("battute_score.pkl", "rb"))
def detect(t, team, sc, thr, gap=8.0):
    # per istante: la squadra con il punteggio più alto
    ts = np.unique(t)
    best = {}
    for ti, te, s in zip(t, team, sc):
        if ti not in best or s > best[ti][1]: best[ti] = (te, s)
    T = np.array(sorted(best)); V = np.array([best[x][1] for x in T]); W = np.array([best[x][0] for x in T])
    order = np.argsort(-V); taken = np.zeros(len(T), bool); out = []
    for i in order:
        if V[i] < thr: break
        if taken[i]: continue
        out.append((T[i], W[i], V[i]))
        taken[np.abs(T - T[i]) < gap] = True
    return sorted(out)
def score(dets, serves, tol=2.0):
    st = np.array([s[0] for s in serves]); used = set(); hit = team_ok = 0
    for t, te, v in dets:
        j = np.argmin(np.abs(st - (t - 0.5)))
        if abs(st[j] - (t - 0.5)) <= tol and j not in used:
            used.add(j); hit += 1; team_ok += serves[j][1] == te
    return hit, team_ok, len(dets), len(serves)
if __name__ == "__main__":
  for thr in (-1, 0, 1, 2, 3):
      H = T = D = N = 0
      per = []
      for n in R:
          d = detect(M[n]["t"], M[n]["team"], R[n], thr)
          h, tok, nd, ns = score(d, M[n]["serves"])
          H += h; T += tok; D += nd; N += ns; per.append(f"{n[:6]} {h/ns:.0%}/{(nd-h)/max(nd,1):.0%}")
      print(f"soglia {thr:+d}: trovate {H/N:.1%} delle battute (squadra giusta {T/max(H,1):.1%}), falsi {(D-H)/max(D,1):.1%} | " + ", ".join(per))
