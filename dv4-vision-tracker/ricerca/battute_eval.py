"""Fase B, primo pezzo: trovare le battute dal solo video (senza .dvw), misurato lasciando fuori una partita.
Classificatore per istante "adesso batte la squadra X" (orientata vicina), poi picchi con soppressione 8 s."""
import os, sys, time, pickle, numpy as np
sys.path.insert(0, r"C:\Users\incom\Downloads\Aquila\dv4-vision-tracker")
from azioni import Partita, train_gbm, stima_anticipo_battuta
from verita import partite
names = sys.argv[1:]
STEP = 0.4
t0 = time.time()
D = {}
for n in names:
    p = Partita(n)
    # colpo di battuta vero = S + anticipo con cui l'utente segna la S in questa partita (dal movimento)
    lead = max(0.0, stima_anticipo_battuta(p) - 3.0)
    serves = [(ra.serve.video_time + lead, ra.serve.team, p.side_key(ra), ra.set) for ra in p.m.rallies if ra.serve and ra.serve.video_time is not None]
    st = np.array([s[0] for s in serves])
    # lato per istante: quello dello scambio più vicino (in produzione verrà da set/pausa + input utente)
    def side_at(t):
        k = max(0, np.searchsorted(st, t, side="right") - 1)
        return serves[k][2]
    tmax = st.max() + 20
    grid = np.arange(max(0, st.min() - 60), tmax, STEP)
    X, y, tt, team_of = [], [], [], []
    for t in grid:
        k = max(0, np.searchsorted(st, t, side="right") - 1)
        for team in "*a":
            lab = any(s[1] == team and s[0] <= t < s[0] + 1 for s in serves[max(0, k - 1):k + 2])
            X.append(p.features(t, team, side_at(t))); y.append(lab); tt.append(t); team_of.append(team)
    D[n] = dict(X=np.array(X, np.float32), y=np.array(y), t=np.array(tt), team=np.array(team_of), serves=serves)
    print(f"{n}: anticipo S {lead:.1f} s, {len(grid)} istanti, {len(serves)} battute ({time.time()-t0:.0f}s)", flush=True)
pickle.dump({n: {k: v for k, v in d.items() if k != "X"} for n, d in D.items()}, open("battute_meta.pkl", "wb"))
res = {}
for n in names:
    tr = [m for m in names if m != n]
    Xs, ys = [], []
    for m in tr:
        d = D[m]; t = d["t"]
        st = np.array([s[0] for s in d["serves"]])
        dist = np.min(np.abs(t[:, None] - (st[None, :] + 0.5)), axis=1)
        keep = d["y"] | ((dist > 2.5) & (np.random.default_rng(0).random(len(t)) < 0.25))
        Xs.append(d["X"][keep]); ys.append(d["y"][keep])
    model = train_gbm(np.vstack(Xs), np.concatenate(ys).astype(float))
    sc = model(D[n]["X"])
    res[n] = sc
    print(f"  addestrato e valutato {n} ({time.time()-t0:.0f}s)", flush=True)
pickle.dump(res, open("battute_score.pkl", "wb"))
