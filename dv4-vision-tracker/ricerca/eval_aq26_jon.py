r"""Serve AQ26 - JON (17/10/2026, Post-scout finito) nell'addestramento? (2026-10-19)

Una partita lasciata fuori alla volta: A = addestrato su tutte le altre senza AQ26 - JON, B = anche con AQ26 - JON.
Su AQ26 - JON stessa: addestrato sulle altre 12. Errore = secondo stimato - secondo vero sugli attacchi delle
squadre verificate negli scambi validati. Lati del campo controllati con il modello attuale (correggi_lati).

uso: .venv\Scripts\python.exe ricerca\eval_aq26_jon.py
"""
import os
import sys
import time

import numpy as np

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
from azioni import build, place, rally_actions, train_gbm  # noqa: E402
from sincronizza import modello_attuale, partita_verita, ready, training_matches  # noqa: E402
from verita import partite  # noqa: E402

NUOVA = "sl_17_10_2026_aq26_vs_jon_20b074"
t0 = time.time()
P = partite()
nomi = [n for n in training_matches() if ready(n)]
attuale = modello_attuale()
PT, DATA = {}, {}
for n in nomi:
    info = P[n]
    PT[n] = partita_verita(n, attuale)
    sc = {tuple(x) for x in info["scambi_verita"]} if info.get("scambi_verita") is not None else None
    DATA[n] = build(PT[n], info["alzate_vere"], info.get("squadre_verita", "*a"), sc)[:2]
    print(f"  {n}: {len(DATA[n][1])} esempi ({time.time() - t0:.0f} s)", flush=True)


def errori(n, model):
    info = P[n]
    sq = info.get("squadre_verita", "*a")
    sc = {tuple(x) for x in info["scambi_verita"]} if info.get("scambi_verita") is not None else None
    out = []
    for ra in PT[n].m.rallies:
        if ra.set not in info["alzate_vere"] or not ra.serve or ra.serve.video_time is None:
            continue
        if sc is not None and (ra.set, ra.number) not in sc:
            continue
        acts = rally_actions(ra)
        if not acts or any(a.video_time is None for a in acts):
            continue
        for a, tp in zip(acts, place(PT[n], ra, model)):
            if a.team in sq and a.skill == "A":
                out.append(int(np.floor(tp)) - a.video_time)
    return np.array(out)


def riga(e):
    return f"n={len(e):4} | esatto {np.mean(e == 0):5.0%} | entro 1 s {np.mean(np.abs(e) <= 1):5.0%} | > 2 s {np.mean(np.abs(e) > 2):4.0%}"


def addestra(escluse):
    xs = [DATA[n] for n in nomi if n not in escluse]
    return train_gbm(np.vstack([x[0] for x in xs]), np.concatenate([x[1] for x in xs]))


tot = {"A": [], "B": []}
for n in nomi:
    if n == NUOVA:
        e = errori(n, addestra({n}))
        print(f"{n:52} A {riga(e)}  ({time.time() - t0:.0f} s)", flush=True)
        continue
    for cfg, esc in (("A", {n, NUOVA}), ("B", {n})):
        e = errori(n, addestra(esc))
        tot[cfg].append(e)
        print(f"{n:52} {cfg} {riga(e)}  ({time.time() - t0:.0f} s)", flush=True)
for cfg in "AB":
    print(f"TOTALE {cfg}  {riga(np.concatenate(tot[cfg]))}")
