"""Fase B: attacchi dentro lo scambio SENZA sapere quanti sono (dal .dvw si prendono solo le battute,
che in produzione verranno dal rilevatore). Punteggi per istante dal modello LOMO, poi picchi."""
import os, sys, time, pickle, numpy as np
sys.path.insert(0, r"C:\Users\incom\Downloads\Aquila\dv4-vision-tracker")
from azioni import Partita, build, train_gbm, rally_actions, STEP
from verita import partite
names = sys.argv[1:]
t0 = time.time()
P = {n: Partita(n) for n in names}
sets = {n: ([1, 2, 3] if n == "santateresa" else partite()[n]["alzate_vere"]) for n in names}
data = {n: build(P[n], sets[n]) for n in names}
print(f"pronti ({time.time()-t0:.0f}s)", flush=True)
out = {}
for n in names:
    X = np.vstack([data[m][0] for m in names if m != n]); y = np.concatenate([data[m][1] for m in names if m != n])
    model = train_gbm(X, y)
    p = P[n]
    rs = [ra for ra in p.m.rallies if ra.serve and ra.serve.video_time is not None]
    recs = []
    for k, ra in enumerate(rs):
        if ra.set not in sets[n]: continue
        acts = rally_actions(ra)
        if any(a.video_time is None for a in acts): continue
        s = ra.serve.video_time
        nxt = rs[k + 1].serve.video_time if k + 1 < len(rs) else s + 40
        grid = np.arange(s + 1.0, min(nxt - 3, s + 45), STEP)
        if len(grid) == 0: continue
        sc = {team: model([p.features(t, team, p.side_key(ra)) for t in grid]) for team in "*a"}
        recs.append(dict(grid=grid, sc=sc, truth=[(a.video_time, a.team) for a in acts], serve=s, first_mu=None))
    out[n] = recs
    print(f"  {n}: {len(recs)} scambi ({time.time()-t0:.0f}s)", flush=True)
pickle.dump(out, open("attacchi_k.pkl", "wb"))
