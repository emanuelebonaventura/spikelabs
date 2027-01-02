"""Bozza di scout, passo 4: attacchi e free ball fra una battuta e l'altra, e chi può averli fatti.

    python ricerca/bozza_attacchi.py CARTELLA

Le battute sono quelle della bozza (bozza_scout.risolvi, senza correzioni), non quelle dello scout. Per ogni scambio:
secondo giudizio sulle azioni candidate (cosa succede prima e dopo, secondi dalla battuta, chi riceve), poi la sequenza
più probabile con l'alternanza fra le squadre e chi ha vinto il punto.
Candidati: ruolo rispetto al palleggiatore più frequente in quella rotazione (imparato dalle altre partite).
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
from bozza import SQ, battute, candidati_attacco, carat_attacchi, scambi_di, sequenza  # noqa: E402
from bozza_punteggi import GRUPPI  # noqa: E402
from bozza_scout import vero  # noqa: E402
from verita import carica  # noqa: E402

SOGLIE = (-1.5, -1.0, -0.5, 0.0, 0.5, 1.0)


def prepara(a):
    dove, n = a
    D, c = np.load(os.path.join(dove, n + ".npz")), np.load(os.path.join(dove, n + ".cand.npz"))
    sc, G = np.load(os.path.join(dove, n + ".sc.npz"))["sc"], np.load(os.path.join(dove, n + ".npy"), mmap_mode="r")
    m = carica(n)
    V, fin = vero(m)
    cambio = bool(D["cambio"])
    R, _, cambio = battute(c["t"], c["e"], fin, cambio, prima=SQ[V[1][0][1]], prove=0)
    veri = np.array([(x.video_time + 0.5, SQ.index(x.team)) for r in m.rallies for x in r.touches if x.skill in "AF" and x.video_time is not None])
    ca = candidati_attacco(sc)
    Ga, scambi = np.stack([np.asarray(G[l])[ca] for l in (0, 1)]), []
    for x in scambi_di(R, c["e"], c["t"], cambio, fin):
        tb, fine, sb, vince = x[:4]
        t, F = carat_attacchi(sc, ca, Ga, x)
        y = np.zeros((2, len(t)))
        for tv, sv in veri[(veri[:, 0] > tb) & (veri[:, 0] < fine + 2)]:
            d = np.abs(t - tv)
            y[:, d < 1.8] = np.nan
            if len(d) and d.min() <= 1.5:
                y[:, d.argmin()] = 0
                y[int(sv), d.argmin()] = 1
        scambi.append((tb, fine, sb, vince, t, F, y))
    return n, scambi, veri, bool(len(D["sets"])), float(D["q"])


def allena(a):
    import lightgbm as lgb
    x, y, da = a
    m = lgb.LGBMClassifier(n_estimators=300, learning_rate=0.04, num_leaves=15, min_child_samples=40, subsample=0.8, subsample_freq=1,
                           colsample_bytree=0.3, reg_lambda=5.0, n_jobs=1, verbose=-1).fit(x, y)
    return {n: [np.stack([m.predict(f[s], raw_score=True) for s in (0, 1)]) if f.shape[1] else np.zeros((2, 0)) for f in ff] for n, ff in da.items()}


def conta(pred, veri, tol=2.0):
    """(veri, predetti, trovati, squadra giusta)"""
    usati, tr, sq = set(), 0, 0
    P = np.array([p[0] for p in pred]) if pred else np.zeros(0)
    for tv, sv in veri:
        o = [j for j in np.argsort(np.abs(P - tv))[:3] if j not in usati and abs(P[j] - tv) <= tol]
        if o:
            usati.add(o[0]); tr += 1; sq += pred[o[0]][1] == sv
    return np.array([len(veri), len(pred), tr, sq])


def chi(n):
    """Esempi (rotazione del palleggiatore, primo attacco?, ruolo di chi attacca) di una partita, dalle formazioni dello scout."""
    out = []
    for ra in carica(n).rallies:
        pr = {}
        for x in ra.touches:
            if x.skill != "A":
                continue
            f = x.row.fields
            h = x.team == "*"
            try:
                z, form = int(f[9 if h else 10]), [int(v) for v in (f[14:20] if h else f[20:26])]
            except ValueError:
                continue
            if z < 1 or x.player not in form:
                continue
            out.append((z, not pr.get(x.team) and ra.serve is not None and ra.serve.team != x.team, (form.index(x.player) + 1 - z) % 6))
            pr[x.team] = 1
    return out


if __name__ == "__main__":
    dove = sys.argv[1]
    nomi = sorted(os.path.basename(f)[:-9] for f in glob.glob(os.path.join(dove, "*.cand.npz")))
    with ProcessPoolExecutor(5) as ex:
        L = {r[0]: r[1:] for r in ex.map(prepara, [(dove, n) for n in nomi])}
        ver = sorted((n for n in nomi if L[n][2]), key=lambda n: zlib.crc32(n.encode()))
        lav = []
        for g in [ver[i::GRUPPI] for i in range(GRUPPI)] + [[n for n in nomi if n not in ver]]:
            X, Y = [], []
            for n in ver:
                if n not in g:
                    for *_, f, y in L[n][0]:
                        if f.shape[1]:
                            X.append(f.reshape(-1, f.shape[2])); Y.append(y.ravel())
            X, Y = np.vstack(X), np.concatenate(Y)
            k = ~np.isnan(Y)
            lav.append((X[k], Y[k].astype(int), {n: [q[5] for q in L[n][0]] for n in g}))
        E = {}
        for r in ex.map(allena, lav):
            E.update(r)
        K = dict(zip(nomi, ex.map(chi, nomi)))
    def prova(n, so):
        return [x for (tb, fi, sb, vi, t, _, _), e in zip(L[n][0], E[n]) for x in sequenza(t, e, sb, vi, tb, so)]
    V1 = [n for n in ver if L[n][3] < .2]
    mig = None
    for so in SOGLIE:
        c = sum(conta(prova(n, so), L[n][1]) for n in V1)
        f1 = 2 * c[3] / (c[0] + c[1])
        print(f"soglia {so:+.1f}: trovati {c[2]/c[0]:.1%}, squadra giusta {c[3]/c[2]:.1%}, falsi {1-c[2]/c[1]:.1%}, f1 {f1:.3f}")
        if mig is None or f1 > mig[0]:
            mig = (f1, so)
    so = mig[1]
    print("soglia scelta sulle verificate:", so)
    for n in nomi:
        p = prova(n, so); c = conta(p, L[n][1])
        # candidati: frequenze imparate dalle altre partite
        T = {}
        for o in nomi:
            if o != n:
                for z, pr, r in K[o]:
                    T.setdefault((z, pr), np.ones(6) * .5)[r] += 1
        pos = [int(np.where(np.argsort(-T[(z, pr)]) == r)[0][0]) for z, pr, r in K[n] if (z, pr) in T]
        top = [np.mean([x < k for x in pos]) if pos else 0 for k in (1, 2, 3)]
        print(f"{n[:34]:34} {'mai vista' if n not in ver else 'altra    '} {'tempi?' if L[n][3] >= .2 else '      '} attacchi {c[0]:3} | trovati {c[2]/c[0]:4.0%} squadra {c[3]/max(c[2],1):4.0%} "
              f"falsi {1-c[2]/max(c[1],1):4.0%} | attaccante fra i primi 1/2/3: {top[0]:.0%} {top[1]:.0%} {top[2]:.0%}")
    c = sum(conta(prova(n, so), L[n][1]) for n in nomi if n not in ver and L[n][3] < .2)
    print(f"MAI VISTE: trovati {c[2]/c[0]:.1%}, squadra giusta {c[3]/c[2]:.1%}, falsi {1-c[2]/c[1]:.1%}")
