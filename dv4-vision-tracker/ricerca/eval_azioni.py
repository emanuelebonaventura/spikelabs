import os, sys, time, collections, numpy as np
sys.path.insert(0, r"C:\Users\incom\Downloads\Aquila\dv4-vision-tracker")
from azioni import Partita, build, train_lr, train_gbm, place, rally_actions, stima_anticipo_battuta
from verita import partite
from sincronizza import sicurezza

# uso: eval_azioni.py partita[:set,set] ...   (con una sola partita: lascia fuori un set alla volta)
# variabile d'ambiente PALLA=0 per escludere la traiettoria della palla
specs = []
for a in sys.argv[1:]:
    n, _, s = a.partition(":")
    specs.append((n, [int(x) for x in s.split(",")] if s else partite()[n]["alzate_vere"]))
use_ball = os.environ.get("PALLA", "1") == "1"
use_extra = os.environ.get("EXTRA", "1") == "1"          # salti + posa
trainer = train_gbm if os.environ.get("MODELLO", "gbm") == "gbm" else train_lr
W_PRIOR = float(os.environ.get("W_PRIOR", "1.0"))
t0 = time.time()
P = {n: Partita(n, use_ball=use_ball, use_extra=use_extra) for n, _ in specs}
print("configurazione:", dict(palla=use_ball, salti_posa=use_extra, modello=trainer.__name__, w_prior=W_PRIOR))
for n, sets in specs:
    print(f"{n}: squadra vicina {P[n].near_team}, orologio live su {len(P[n].clock)} scambi")
PER_SET = len(specs) == 1 or os.environ.get("PER_SET") == "1"
folds = [(n, [s]) for n, sets in specs for s in sets] if PER_SET else [(n, sets) for n, sets in specs]
data = {(n, s): build(P[n], [s]) for n, sets in specs for s in sets}
print(f"campioni pronti ({time.time()-t0:.0f}s), palla {'sì' if use_ball else 'no'}")

res = collections.defaultdict(lambda: collections.defaultdict(list))
per_match = collections.defaultdict(list)
saved = []
for n, test_sets in folds:
    tr = [k for k in data if k[0] != n] if not PER_SET else [k for k in data if not (k[0] == n and k[1] in test_sets)]
    X = np.vstack([data[k][0] for k in tr]); y = np.concatenate([data[k][1] for k in tr])
    model = trainer(X, y)
    if os.environ.get("ADATTA", "1") == "1":
        print(f"  {n}: primo attacco stimato {stima_anticipo_battuta(P[n], model, test_sets):.1f} s dopo la S", flush=True)
    for ra in P[n].m.rallies:
        if ra.set not in test_sets or not ra.serve or ra.serve.video_time is None:
            continue
        acts = rally_actions(ra)
        if not acts or any(a.video_time is None for a in acts):
            continue
        pred = place(P[n], ra, model, w_prior=W_PRIOR)
        base = ra.serve.video_time
        for k, (a, tp) in enumerate(zip(acts, pred), 1):
            base += 3 if k == 1 else 4
            e = int(np.floor(tp)) - a.video_time
            res["modello"][min(k, 3)].append(e)
            res["regola fissa"][min(k, 3)].append(base - a.video_time)
            per_match[n].append(e)
            saved.append((n, k, tp, a.video_time, ra.serve.video_time, sicurezza(P[n], ra, a, tp, model, first=k == 1) if os.environ.get('SICUREZZA') else None))
print(f"fatto ({time.time()-t0:.0f}s)\n")
for meth in ("regola fissa", "modello"):
    print(meth)
    allr = []
    for k in sorted(res[meth]):
        e = np.array(res[meth][k]); allr += list(e)
        lab = {1: "1ª azione", 2: "2ª azione", 3: "3ª e oltre"}[k]
        print(f"  {lab:11} n={len(e):4} | esatto {np.mean(e==0):.0%} | entro 1s {np.mean(np.abs(e)<=1):.0%} | in ritardo 1s+ {np.mean(e>=1):.0%} | errore >2s {np.mean(np.abs(e)>2):.0%}")
    e = np.array(allr)
    print(f"  {'TOTALE':11} n={len(e):4} | esatto {np.mean(e==0):.0%} | entro 1s {np.mean(np.abs(e)<=1):.0%} | in ritardo 1s+ {np.mean(e>=1):.0%} | errore >2s {np.mean(np.abs(e)>2):.0%}")
print("\nmodello per partita (entro 1 s):", {n: f"{np.mean(np.abs(np.array(v))<=1):.0%}" for n, v in per_match.items()})

if os.environ.get("SALVA"):
    import pickle; pickle.dump(saved, open(os.environ["SALVA"], "wb"))
