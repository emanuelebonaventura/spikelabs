"""Bozza di scout, passo 2: punteggi di battuta e di attacco ogni 0,2 s, per metà campo, con modelli che non hanno
mai visto la partita (5 gruppi sulle partite verificate; le altre con il modello addestrato su tutte le verificate).

    python ricerca/bozza_punteggi.py CARTELLA
"""
import glob
import os
import sys
import zlib
from concurrent.futures import ProcessPoolExecutor

os.environ.setdefault("OMP_NUM_THREADS", "1")

import numpy as np

GRUPPI = 5


def addestra(X, y):
    import lightgbm as lgb
    return lgb.LGBMClassifier(n_estimators=300, learning_rate=0.06, num_leaves=31, min_child_samples=40, subsample=0.8,
                              subsample_freq=1, colsample_bytree=0.6, reg_lambda=1.0, n_jobs=1, verbose=-1).fit(X, y)


def gruppo(a):
    dove, tr, g = a
    D = {n: np.load(os.path.join(dove, n + ".npz")) for n in tr}
    rng = np.random.default_rng(0)
    mod = []
    for x, y in (("Xs", "ys"), ("Xa", "ya")):
        xx, yy = [], []
        for n in tr:
            Y = D[n][y]
            if len(Y):
                i = (Y > 0) | (rng.random(len(Y)) < 0.5)       # metà dei negativi: stesso risultato, metà del tempo
                xx.append(D[n][x][i]); yy.append(Y[i])
        mod.append(addestra(np.vstack(xx), np.concatenate(yy).astype(int)))
    for n in g:
        G = np.load(os.path.join(dove, n + ".npy"), mmap_mode="r")
        sc = np.stack([[m.predict(np.asarray(G[k]), raw_score=True) for k in (0, 1)] for m in mod])
        np.savez(os.path.join(dove, n + ".sc.npz"), sc=sc.astype(np.float32))     # [battuta/attacco][vicina/lontana][istante]
    return f"{len(tr)} → {[n[:22] for n in g]}"


if __name__ == "__main__":
    dove = sys.argv[1]
    nomi = sorted(os.path.basename(f)[:-4] for f in glob.glob(os.path.join(dove, "*.npz")) if not f.endswith((".sc.npz", ".cand.npz")))
    D = {n: np.load(os.path.join(dove, n + ".npz")) for n in nomi}
    ver = sorted((n for n in nomi if len(D[n]["sets"])), key=lambda n: zlib.crc32(n.encode()))
    gruppi = [ver[i::GRUPPI] for i in range(GRUPPI)] + [[n for n in nomi if n not in ver]]
    lavori = [(dove, [n for n in ver if n not in g], g) for g in gruppi if not all(os.path.exists(os.path.join(dove, n + ".sc.npz")) for n in g)]
    with ProcessPoolExecutor(4) as ex:                  # un thread a testa: con il PC carico i thread di LightGBM si aspettano a vicenda
        for r in ex.map(gruppo, lavori):
            print(r, flush=True)
