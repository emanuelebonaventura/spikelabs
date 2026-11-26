"""Come salto_attaccante.py, ma con il punto di STACCO: per ogni giocatore che salta si prende la posizione
dei piedi nell'ultimo campione a terra (salto < 0,03) prima del picco, non i piedi in aria (che proiettati
come se fossero a terra sembrano più lontani dalla telecamera).
Uso: python ricerca/stacco_attaccante.py
"""
import collections
import os
import sys

import numpy as np

HERE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, HERE)
sys.path.insert(0, os.path.join(HERE, "ricerca"))
from azioni import Partita  # noqa: E402
from basi_video import SYNC, giocatori, orienta  # noqa: E402


def stacchi(G, t0, t1, vicino):
    pt, off, feet, ids, jump = G
    i0, i1 = np.searchsorted(pt, t0 - 0.8), np.searchsorted(pt, t1)
    tr = collections.defaultdict(list)
    for i in range(i0, min(i1, len(pt))):
        s = slice(off[i], off[i + 1])
        u, d = orienta(feet[s], vicino)
        for uu, dd, jj, ii in zip(u, d, jump[s], ids[s]):
            tr[ii].append((pt[i], uu, dd, jj))
    out = []
    for ii, L in tr.items():
        L = np.array(L)
        w = np.where(L[:, 0] >= t0)[0]
        if not len(w):
            continue
        k = w[np.argmax(L[w, 3])]
        if L[k, 3] < 0.06:
            continue
        g = [j for j in range(k - 1, -1, -1) if L[j, 3] < 0.03]
        j = g[0] if g else k
        out.append((L[k, 0], L[j, 1], L[j, 2], L[k, 3], ii))
    return out


if __name__ == "__main__":
    dist, per = [], collections.defaultdict(list)
    for nome in SYNC:
        p = Partita(nome, use_ball=False, use_extra=False)
        G = giocatori(nome)
        for ra in p.m.rallies:
            vic = p.near_team.get(p.side_key(ra))
            for a in ra.touches:
                f = a.row.fields
                if a.skill != "A" or a.video_time is None or len(f[4].strip()) != 4 or not f[4].strip().isdigit():
                    continue
                r, c = int(f[4][:2]), int(f[4][2:])
                pu, pd = (c - 10) * 0.1125, (50 - r) * 0.225
                S = [s for s in stacchi(G, a.video_time - 1.2, a.video_time + 1.0, a.team == vic) if -0.5 <= s[2] <= 9.5]
                best = min(((np.hypot(s[1] - pu, s[2] - pd), s[1], s[2]) for s in S), default=None)
                dist.append(best[0] if best else np.nan)
                if best:
                    per[f[0][6:8]].append((pu, pd, best[1], best[2], best[0]))
    d = np.array(dist)
    print(f"attacchi {len(d)} · stacco trovato {np.mean(~np.isnan(d)):.0%} · entro 1 m {np.nanmean(d <= 1):.0%} · entro 2 m {np.nanmean(d <= 2):.0%} · mediana {np.nanmedian(d):.1f} m")
    for k, L in sorted(per.items(), key=lambda kv: -len(kv[1]))[:10]:
        L = np.array(L)
        print(f"   {k}: N {len(L)} · combinazione u {np.median(L[:, 0]):.1f} d {np.median(L[:, 1]):.1f} · stacco u {np.median(L[:, 2]):.1f} d {np.median(L[:, 3]):.1f} · distanza {np.median(L[:, 4]):.1f} m")
