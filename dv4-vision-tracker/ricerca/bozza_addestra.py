"""Bozza di scout: addestra i quattro modelli di bozza.py e li salva in modelli/.

    python ricerca/bozza_addestra.py CARTELLA [USCITA]

Prima: bozza_dati, bozza_punteggi e bozza_candidate sulla stessa CARTELLA. I secondi giudizi imparano dai punteggi di
modelli che non hanno visto la partita (gli stessi che incontrano su una partita nuova).
"""
import glob
import json
import os
import sys
from collections import Counter
from concurrent.futures import ProcessPoolExecutor

os.environ.setdefault("OMP_NUM_THREADS", "1")
import numpy as np

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import bozza_attacchi  # noqa: E402
import bozza_candidate  # noqa: E402
from bozza_punteggi import addestra  # noqa: E402


def rilevatore(a):
    dove, nomi, x, y, uscita = a
    rng, xx, yy = np.random.default_rng(0), [], []
    for n in nomi:
        D = np.load(os.path.join(dove, n + ".npz"))
        i = (D[y] > 0) | (rng.random(len(D[y])) < 0.5)
        xx.append(D[x][i])
        yy.append(D[y][i])
    addestra(np.vstack(xx), np.concatenate(yy).astype(int)).booster_.save_model(uscita)
    return uscita


def giudizio(a):
    import lightgbm as lgb
    X, y, alberi, uscita = a
    lgb.LGBMClassifier(n_estimators=alberi, learning_rate=0.04, num_leaves=15, min_child_samples=40, subsample=0.8, subsample_freq=1,
                       colsample_bytree=0.3, reg_lambda=5.0, n_jobs=1, verbose=-1).fit(X, y).booster_.save_model(uscita)
    return uscita


def ruoli(nomi):
    """{"<posto del palleggiatore><r|s>": [quota degli attacchi per distanza dal palleggiatore 0-5]}: chi attacca, dalle formazioni.
    r = primo attacco di chi riceve, s = gli altri."""
    C = {}
    for n in nomi:
        for z, primo, r in bozza_attacchi.chi(n):
            C.setdefault(f"{z}{'r' if primo else 's'}", Counter())[r] += 1
    return {k: [round(c[r] / sum(c.values()), 3) for r in range(6)] for k, c in sorted(C.items())}


if __name__ == "__main__":
    dove = sys.argv[1]
    us = sys.argv[2] if len(sys.argv) > 2 else os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "modelli")
    f = lambda n: os.path.join(us, n + "_lgbm.txt")
    nomi = sorted(os.path.basename(x)[:-9] for x in glob.glob(os.path.join(dove, "*.cand.npz")))
    ver = [n for n in nomi if len(np.load(os.path.join(dove, n + ".npz"))["sets"])]
    print(len(ver), "partite di addestramento")
    with ProcessPoolExecutor(4) as ex:
        r = [ex.submit(rilevatore, (dove, ver, x, y, f(n))) for x, y, n in (("Xs", "ys", "bozza_battute"), ("Xa", "ya", "bozza_attacchi"))]
        for modulo, alberi, n in ((bozza_candidate, 250, "bozza_battute2"), (bozza_attacchi, 300, "bozza_attacchi2")):
            X, Y = [], []
            for p in ex.map(modulo.leggi if modulo is bozza_candidate else modulo.prepara, [(dove, v) for v in ver]):
                if modulo is bozza_candidate:
                    if p[3] is not None:
                        X.append(p[2].reshape(-1, p[2].shape[2]))
                        Y.append(p[3].ravel())
                elif p[4] < 0.2:
                    for *_, F, y in p[1]:
                        X.append(F.reshape(-1, F.shape[2]))
                        Y.append(y.ravel())
            X, Y = np.vstack(X), np.concatenate(Y)
            k = ~np.isnan(Y)
            r.append(ex.submit(giudizio, (X[k], Y[k].astype(int), alberi, f(n))))
        for x in r:
            print(x.result(), os.path.getsize(x.result()) // 1000, "kB", flush=True)
    with open(os.path.join(us, "bozza_info.json"), "w", encoding="utf-8") as fi:
        json.dump({"partite": ver, "ruoli": ruoli(nomi)}, fi, ensure_ascii=False, indent=1)
