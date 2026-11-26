"""Attacchi con K sconosciuto: programmazione dinamica con costo per azione, intervalli tipici e alternanza."""
import pickle, numpy as np
D = pickle.load(open("attacchi_k.pkl", "rb"))
def gap_lp(g, first):
    mu, sd = (3.0, 0.9) if first else (4.0, 1.6)
    return -0.5 * ((g - mu) / sd) ** 2
def dp(grid, sc, serve, lam, w_alt, w_gap=1.0):
    teams = ["*", "a"]; M = len(grid)
    E = np.vstack([sc["*"], sc["a"]])           # 2 x M
    # stato: (istante, squadra) ultimo attacco; best = punteggio migliore che termina lì
    best = np.full((2, M), -1e18); back = np.full((2, M, 2), -1, int)
    for k in range(2):
        best[k] = E[k] - lam + w_gap * gap_lp(grid - serve, True)
    G = grid[None, :] - grid[:, None]
    trans = np.where(G >= 1.0, w_gap * gap_lp(G, False), -1e18)
    for j in range(M):        # ordine temporale: aggiorna j guardando i precedenti
        for k in range(2):
            cands = []
            for kp in range(2):
                v = best[kp, :j] + trans[:j, j] + (0 if kp != k else -w_alt)
                if j: i = int(np.argmax(v)); cands.append((v[i], kp, i))
            if cands:
                v, kp, i = max(cands)
                tot = v + E[k, j] - lam
                if tot > best[k, j]: best[k, j] = tot; back[k, j] = (kp, i)
    # fine: si può terminare ovunque, oppure nessun attacco (punteggio 0)
    k, j = np.unravel_index(np.argmax(best), best.shape)
    if best[k, j] < 0: return []
    out = []
    while j >= 0:
        out.append((grid[j], teams[k])); kp, i = back[k, j]
        if i < 0: break
        k, j = kp, i
    return out[::-1]
def evaluate(lam, w_alt):
    nt = nd = hit = team_ok = kex = nr = 0
    for n, recs in D.items():
        for r in recs:
            det = dp(r["grid"], r["sc"], r["serve"], lam, w_alt); tru = r["truth"]
            nt += len(tru); nd += len(det); nr += 1; kex += len(det) == len(tru); used = set()
            for t, te in tru:
                c = [j for j, (d, w) in enumerate(det) if j not in used and -1.5 <= d - t <= 2.5]
                if c:
                    j = min(c, key=lambda j: abs(det[j][0] - t - 0.5)); used.add(j); hit += 1; team_ok += det[j][1] == te
    return hit / nt, team_ok / max(hit, 1), (nd - hit) / max(nd, 1), kex / nr
for lam in (1.0, 2.0, 3.0):
    for w_alt in (0.0, 1.5):
        h, t, f, k = evaluate(lam, w_alt)
        print(f"costo azione {lam} alternanza {w_alt}: trovati {h:.1%} (squadra {t:.1%}), falsi {f:.1%}, numero esatto {k:.1%}", flush=True)
