"""Misura di battute.riallinea: partite di addestramento con le battute giuste, timecode dello scout rovinati come
negli scout dei colleghi (rumore per scambio ±40 s, set 1 stirato ×1,6), rilevatore addestrato senza la partita.
Errore = battuta ritrovata − colpo vero (S + anticipo della partita).

    BATT_CACHE=<cartella con battute_cache> python ricerca/battute_riallinea_eval.py nome1 nome2 ...
"""
import os, sys, pickle, collections
import numpy as np
sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
import battute
from azioni import Partita, train_gbm, stima_anticipo_battuta
from sincronizza import training_matches, ready

CACHE = os.path.join(os.environ["BATT_CACHE"], "battute_cache")
tutte = [n for n in training_matches() if ready(n)]
tot = collections.Counter()
for n in sys.argv[1:]:
    tr = [m for m in tutte if m != n]
    X = np.vstack([pickle.load(open(os.path.join(CACHE, f"es_{m}.pkl"), "rb"))["X"] for m in tr])
    y = np.concatenate([pickle.load(open(os.path.join(CACHE, f"es_{m}.pkl"), "rb"))["y"] for m in tr]).astype(float)
    model = train_gbm(X, y)
    p = Partita(n)
    lead = max(0.0, stima_anticipo_battuta(p) - 3.0)
    rs = [ra for ra in p.m.rallies if ra.serve and ra.serve.video_time is not None]
    vero = {ra.serve.row.index: ra.serve.video_time + lead for ra in rs}
    rng = np.random.default_rng(1)
    s1 = min(ra.serve.video_time for ra in rs if ra.set == 1)
    for ra in rs:
        t = ra.serve.video_time
        if ra.set == 1:
            t = s1 + (t - s1) * 1.6
        p.m.set_video_time(ra.serve, max(0, t + rng.uniform(-40, 40)))
    trov = battute.riallinea(p, model)
    err = np.array([trov[k][0] - vero[k] for k in vero])
    print(f"  scarto mediano {np.median(err):+.2f} s", flush=True)
    c = collections.Counter("a) entro 2 s" if abs(e) <= 2 else "b) 2-5 s" if abs(e) <= 5 else "c) oltre 5 s" for e in err)
    tot.update(c)
    liv = collections.defaultdict(list)
    for k in vero:
        liv[battute.livello(trov[k][1])].append(abs(trov[k][0] - vero[k]) <= 2)
    print(f"{n}: {len(err)} battute · " + " · ".join(f"{k} {v / len(err):.0%}" for k, v in sorted(c.items()))
          + " · per livello " + " ".join(f"{k} {np.mean(v):.0%}/{len(v)}" for k, v in liv.items()), flush=True)
N = sum(tot.values())
print("TOTALE", N, " · ".join(f"{k} {v / N:.0%}" for k, v in sorted(tot.items())))
