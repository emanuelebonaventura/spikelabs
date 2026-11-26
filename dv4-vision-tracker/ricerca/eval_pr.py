"""Errore del motore dei tempi per tipo di attacco, una partita lasciata fuori alla volta (2026-10-15).
L'utente: "le PR sono attacchi senza alzata, il modello deve imparare a conoscerli" (Aquila – Santa Teresa,
set 4 sul 10-11, due PR di a01 senza tempi giusti). Tipi: PR (rigore), P2/PP (palleggiatore), F (free ball),
primi tempi (X1 X2 X7 XC XD XM), altri attacchi.
Uso: python ricerca/eval_pr.py
"""
import collections
import os
import sys

import numpy as np

HERE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, HERE)
from azioni import Partita, build, place, rally_actions, stima_anticipo_battuta, train_gbm  # noqa: E402
from verita import partite  # noqa: E402

PRIMI = {"X1", "X2", "X7", "XC", "XD", "XM"}


def tipo(a):
    cb = a.row.fields[0][6:8]
    return "F" if a.skill == "F" else "PR" if cb == "PR" else "P2/PP" if cb in ("P2", "PP") else "primo tempo" if cb in PRIMI else "altri"


from sincronizza import ready  # noqa: E402
names = [n for n, i in partite().items() if i.get("alzate_vere") and i.get("addestramento", True) and ready(n)]
print("partite:", names, flush=True)
P = {n: Partita(n) for n in names}
D = {n: build(P[n], partite()[n]["alzate_vere"]) for n in names}
print("campioni pronti", flush=True)
E = collections.defaultdict(list)
casi = []
for n in names:
    tr = [k for k in names if k != n]
    model = train_gbm(np.vstack([D[k][0] for k in tr]), np.concatenate([D[k][1] for k in tr]))
    stima_anticipo_battuta(P[n], model, partite()[n]["alzate_vere"])
    for ra in P[n].m.rallies:
        if ra.set not in partite()[n]["alzate_vere"] or not ra.serve or ra.serve.video_time is None:
            continue
        acts = rally_actions(ra)
        if not acts or any(a.video_time is None for a in acts):
            continue
        for a, tp in zip(acts, place(P[n], ra, model)):
            e = int(np.floor(tp)) - a.video_time
            E[tipo(a)].append(e)
            if tipo(a) == "PR":
                casi.append((n, ra.set, ra.number, a.row.fields[0][:12], a.video_time, int(np.floor(tp))))
    print(n, "fatta", flush=True)
for k, v in sorted(E.items(), key=lambda kv: -len(kv[1])):
    e = np.array(v)
    print(f"{k:12s} n={len(e):4d} | esatto {np.mean(e == 0):.0%} | entro 1 s {np.mean(np.abs(e) <= 1):.0%} | errore > 2 s {np.mean(np.abs(e) > 2):.0%} | mediana {np.median(e):+.0f} s")
print("PR (partita, set, scambio, codice, vero, stimato):")
for c in casi:
    print("  ", c)
