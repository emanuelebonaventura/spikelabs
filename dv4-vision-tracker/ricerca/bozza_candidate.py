"""Bozza di scout, passo 2b: secondo giudizio sulle battute candidate, guardando cosa succede prima e dopo.

    python ricerca/bozza_candidate.py CARTELLA     # scrive <partita>.cand.npz: t, e[vicina/lontana] = log-quota
"""
import glob
import os
import sys
import zlib
from concurrent.futures import ProcessPoolExecutor

os.environ.setdefault("OMP_NUM_THREADS", "1")

import numpy as np

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from bozza import caratteristiche  # noqa: E402
from bozza_punteggi import GRUPPI  # noqa: E402
from bozza_scout import SQ, vero  # noqa: E402
from verita import carica  # noqa: E402

def etichette(n, t, lead, near, sc):
    """1 = battuta da quel lato; NaN = tempo dello scout dubbio lì vicino."""
    V, _ = vero(carica(n))
    y = np.zeros((2, len(t)))
    # il lato scritto in near_team può essere sbagliato (AQ26 - JON): si tiene quello in cui il rilevatore vede meglio le battute
    def lato_di(s, sq, a, b):
        casa = near.get(str(s), "*") == "*"
        if s >= 5 and max(a, b) >= 8 and str(s + 0.5) in near:
            casa = near[str(s + 0.5)] == "*"
        return 0 if (sq == 0) == casa else 1
    voto = {}
    for s, vv in V.items():
        for ts, sq, _, (a, b) in vv:
            if ts is not None:
                i = np.clip(np.arange(int((ts + lead - 1) * 5), int((ts + lead + 2) * 5)), 0, sc.shape[1] - 1)
                l = lato_di(s, sq, a, b)
                voto[s >= 5] = voto.get(s >= 5, 0) + sc[l, i].max() - sc[1 - l, i].max()
    for s, vv in V.items():
        for ts, sq, _, (a, b) in vv:
            if ts is None:
                continue
            lato = lato_di(s, sq, a, b)
            if voto.get(s >= 5, 1) < 0:
                lato = 1 - lato
            d = np.abs(t - ts - lead - 0.3)
            y[:, d < 4] = np.nan
            j = int(d.argmin())
            if d[j] <= 2.0:
                y[:, j] = 0
                y[lato, j] = 1
    return y


def leggi(a):
    dove, n = a
    D = np.load(os.path.join(dove, n + ".npz"))
    sc = np.load(os.path.join(dove, n + ".sc.npz"))["sc"]
    T, X = caratteristiche(sc, np.load(os.path.join(dove, n + ".npy"), mmap_mode="r"))
    Y = None
    if len(D["sets"]) and float(D["q"]) < 0.2:
        Y = etichette(n, T, float(D["lead"]), dict(zip(D["near_k"].tolist(), D["near_v"].tolist())), sc[0])
    return n, T, X.astype(np.float32), Y, len(D["sets"]) > 0


def gruppo(a):
    import lightgbm as lgb
    dove, x, y, da_fare = a
    m = lgb.LGBMClassifier(n_estimators=250, learning_rate=0.04, num_leaves=15, min_child_samples=40, subsample=0.8, subsample_freq=1,
                           colsample_bytree=0.3, reg_lambda=5.0, n_jobs=1, verbose=-1).fit(x, y)
    for n, T, X in da_fare:
        np.savez(os.path.join(dove, n + ".cand.npz"), t=T, e=np.stack([m.predict(X[l], raw_score=True) for l in (0, 1)]))


if __name__ == "__main__":
    dove = sys.argv[1]
    nomi = sorted(os.path.basename(f)[:-7] for f in glob.glob(os.path.join(dove, "*.sc.npz")))
    with ProcessPoolExecutor(4) as ex:
        L = {r[0]: r[1:] for r in ex.map(leggi, [(dove, n) for n in nomi])}
        ver = sorted((n for n in nomi if L[n][3]), key=lambda n: zlib.crc32(n.encode()))
        lavori = []
        for g in [ver[i::GRUPPI] for i in range(GRUPPI)] + [[n for n in nomi if n not in ver]]:
            tr = [n for n in ver if L[n][2] is not None and n not in g]
            x, y = np.vstack([L[n][1].reshape(-1, L[n][1].shape[2]) for n in tr]), np.concatenate([L[n][2].ravel() for n in tr])
            ok = ~np.isnan(y)
            if g:
                lavori.append((dove, x[ok], y[ok].astype(int), [(n, L[n][0], L[n][1]) for n in g]))
        list(ex.map(gruppo, lavori))
