"""Controllo: il motore vede dove salta l'attaccante? (2026-10-15)

Per ogni attacco delle 9 partite di Sync con il punto di partenza (campo 4, di solito il punto della
combinazione), fra i giocatori della squadra che saltano vicino all'istante dell'attacco si prende quello
più vicino al punto e si misura la distanza; e si confronta la posizione lungo la rete del salto con
quella della combinazione (X1 davanti al palleggiatore, X7 più verso il 4, X2 dietro…).
Uso: python ricerca/salto_attaccante.py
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

for W in [(-0.6, 0.4), (-1.2, 1.0)]:
    dist, per = [], collections.defaultdict(list)
    for nome in SYNC:
        p = Partita(nome, use_ball=False, use_extra=False)
        pt, off, feet, ids, jump = giocatori(nome)
        for ra in p.m.rallies:
            vic = p.near_team.get(p.side_key(ra))
            for a in ra.touches:
                f = a.row.fields
                if a.skill != "A" or a.video_time is None or len(f[4].strip()) != 4 or not f[4].strip().isdigit():
                    continue
                r, c = int(f[4][:2]), int(f[4][2:])
                pu, pd = (c - 10) * 0.1125, (50 - r) * 0.225
                i0, i1 = np.searchsorted(pt, a.video_time + W[0]), np.searchsorted(pt, a.video_time + W[1])
                best = None
                for i in range(i0, min(i1, len(pt))):
                    s = slice(off[i], off[i + 1])
                    u, d = orienta(feet[s], a.team == vic)
                    ok = jump[s] >= 0.06
                    for uu, dd in zip(u[ok], d[ok]):
                        if -0.5 <= dd <= 9.5:
                            dz = np.hypot(uu - pu, dd - pd)
                            if best is None or dz < best[0]:
                                best = (dz, uu, dd)
                dist.append(best[0] if best else np.nan)
                if best and f[0][6:8].strip("~"):
                    per[f[0][6:8]].append((pu, best[1], best[0]))
    d = np.array(dist)
    print(f"finestra {W}: attacchi {len(d)} · un salto trovato {np.mean(~np.isnan(d)):.0%} · entro 1 m dal punto {np.nanmean(d <= 1):.0%} · entro 2 m {np.nanmean(d <= 2):.0%} · mediana {np.nanmedian(d):.1f} m")
    for k, L in sorted(per.items(), key=lambda kv: -len(kv[1]))[:8]:
        L = np.array(L)
        print(f"   {k}: N {len(L)} · punto della combinazione u {np.median(L[:, 0]):.1f} m · salto trovato u {np.median(L[:, 1]):.1f} m · distanza mediana {np.median(L[:, 2]):.1f} m")
