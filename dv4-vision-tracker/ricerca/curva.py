import os, sys, time, random, numpy as np
sys.path.insert(0, r"C:\Users\incom\Downloads\Aquila\dv4-vision-tracker")
from azioni import Partita, build, train_gbm, place, rally_actions
from verita import partite
names = sys.argv[1:]
t0 = time.time()
P = {n: Partita(n) for n in names}
D = {n: build(P[n], partite()[n]["alzate_vere"] if n != "santateresa" else [1, 2, 3]) for n in names}
print(f"pronti {time.time()-t0:.0f}s", flush=True)
rng = random.Random(0)
def score(n, model):
    sets = partite()[n]["alzate_vere"] if n != "santateresa" else [1, 2, 3]; e = []
    for ra in P[n].m.rallies:
        if ra.set not in sets or not ra.serve or ra.serve.video_time is None: continue
        acts = rally_actions(ra)
        if not acts or any(a.video_time is None for a in acts): continue
        for k, (a, tp) in enumerate(zip(acts, place(P[n], ra, model))):
            e.append(np.floor(tp - (0 if k == 0 else 0.6)) - a.video_time)
    return np.array(e)
for N in range(1, len(names)):
    E = []
    for n in names:
        others = [m for m in names if m != n]
        for _ in range(2 if N < len(others) else 1):
            sub = rng.sample(others, N)
            X = np.vstack([D[m][0] for m in sub]); y = np.concatenate([D[m][1] for m in sub])
            E.append(score(n, train_gbm(X, y)))
    e = np.concatenate(E)
    print(f"{N} partite di addestramento: entro 1 s {np.mean(np.abs(e)<=1):.1%} | ritardo {np.mean(e>=1):.1%} | errore >2 s {np.mean(np.abs(e)>2):.1%}  ({time.time()-t0:.0f}s)", flush=True)
