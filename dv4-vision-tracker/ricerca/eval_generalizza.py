"""Il modello generalizza su squadre e palestre diverse? (2026-10-16, prima di riaddestrare con tutto il materiale)

Partite di prova = quelle di altri (Post-scout, una squadra sola: squadre_verita, scambi_verita, dvw_verita).
Per ognuna: A = addestrato sulle sole partite dell'Aquila; B = Aquila + le altre partite di altri (non la partita
di prova). Errore = secondo stimato − secondo vero sugli attacchi della squadra verificata negli scambi validati.

uso: .venv\\Scripts\\python.exe ricerca\\eval_generalizza.py
"""
import collections
import os
import sys
import time

import numpy as np

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
from azioni import build, place, rally_actions, train_gbm  # noqa: E402
from sincronizza import partita_verita, ready, training_matches  # noqa: E402
from verita import partite  # noqa: E402

t0 = time.time()
P = partite()
nomi = [n for n in training_matches() if ready(n)]
altri = [n for n in nomi if P[n].get("squadre_verita") not in (None, "*a")]
aquila = [n for n in nomi if n not in altri]
print("Aquila:", aquila, "\naltri:", altri, flush=True)

PT, DATA = {}, {}
for n in nomi:
    info = P[n]
    PT[n] = partita_verita(n)
    sc = {tuple(x) for x in info["scambi_verita"]} if info.get("scambi_verita") is not None else None
    X, y, _ = build(PT[n], info["alzate_vere"], info.get("squadre_verita", "*a"), sc)
    DATA[n] = (X, y)
    print(f"  {n}: {len(y)} esempi ({time.time() - t0:.0f} s)", flush=True)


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
    return f"n={len(e):4} | esatto {np.mean(e == 0):.0%} | entro 1 s {np.mean(np.abs(e) <= 1):.0%} | errore > 2 s {np.mean(np.abs(e) > 2):.0%}"


tot = collections.defaultdict(list)
for n in altri:
    for nome, tr in (("A solo Aquila", aquila), ("B Aquila + altri", aquila + [m for m in altri if m != n])):
        X = np.vstack([DATA[m][0] for m in tr]); y = np.concatenate([DATA[m][1] for m in tr])
        e = errori(n, train_gbm(X, y))
        tot[nome] += list(e)
        print(f"{n[:30]:30} {nome:17} {riga(e)}  ({time.time() - t0:.0f} s)", flush=True)
for nome, e in tot.items():
    print(f"{'TOTALE':30} {nome:17} {riga(np.array(e))}")
