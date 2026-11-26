import pickle, numpy as np
D = pickle.load(open("attacchi_k.pkl", "rb"))
def peaks(grid, sc, thr, gap=1.6):
    teams = np.array(["*", "a"]); S = np.vstack([sc["*"], sc["a"]]); best = S.max(0); who = teams[S.argmax(0)]
    order = np.argsort(-best); taken = np.zeros(len(grid), bool); out = []
    for i in order:
        if best[i] < thr: break
        if taken[i]: continue
        out.append((grid[i], who[i])); taken[np.abs(grid - grid[i]) < gap] = True
    return sorted(out)
for thr in (-1.0, 0.0, 1.0, 2.0, 3.0):
    for gap in (1.6, 2.4):
        nt = nd = hit = team_ok = kex = nr = 0
        for n, recs in D.items():
            for r in recs:
                det = peaks(r["grid"], r["sc"], thr, gap)
                tru = r["truth"]; nt += len(tru); nd += len(det); nr += 1; kex += len(det) == len(tru)
                used = set()
                for t, te in tru:
                    c = [j for j, (d, w) in enumerate(det) if j not in used and -1.5 <= d - t <= 2.5]
                    if c:
                        j = min(c, key=lambda j: abs(det[j][0] - t - 0.5)); used.add(j); hit += 1; team_ok += det[j][1] == te
        print(f"soglia {thr:+.0f} distanza {gap}: attacchi trovati {hit/nt:.1%} (squadra giusta {team_ok/max(hit,1):.1%}), falsi {(nd-hit)/max(nd,1):.1%}, numero esatto per scambio {kex/nr:.1%}")
