"""Bozza di scout: quanto aiuta ogni informazione inserita da chi la usa, oltre ai punteggi finali dei set.

    python ricerca/bozza_informazioni.py CARTELLA

Ogni informazione di tempo è una battuta indicata sul video con il suo punteggio (bozza_scout.risolvi, `fissi`).
La misura esclude le battute indicate. Solo partite con i tempi dello scout affidabili.
"""
import glob
import os
import sys
from concurrent.futures import ProcessPoolExecutor

os.environ.setdefault("OMP_NUM_THREADS", "1")
import numpy as np

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from bozza_scout import SPERANZA, Campo, cambio_di_campo, confronta, risolvi, vero  # noqa: E402
from verita import carica  # noqa: E402

CASI = {"solo risultati dei set": None, "+ prima battuta della partita": (),
        "+ inizio di ogni set": (0.0,), "+ inizio e fine di ogni set": (0.0, 1.0),
        "+ inizio, metà, fine": (0.0, 0.5, 1.0), "+ inizio, 1/3, 2/3, fine": (0.0, 0.33, 0.67, 1.0),
        "+ inizio, ogni 5 punti, fine": tuple(np.linspace(0, 1, 10))}


def misura(a):
    dove, n = a
    D = np.load(os.path.join(dove, n + ".npz"))
    if float(D["q"]) >= 0.2:
        return n, None
    c = np.load(os.path.join(dove, n + ".cand.npz"))
    V, fin = vero(carica(n))
    lead, ok = float(D["lead"]), c["e"].max(0) > SPERANZA
    out = []
    for quote in CASI.values():
        t, e, punti = c["t"][ok], c["e"][:, ok], []
        for i, s in enumerate(sorted(V)):
            for q in quote or ():
                k = min(int(round(q * (len(V[s]) - 1))), len(V[s]) - 1)
                ts, sq, _, (x, y) = V[s][k]
                if ts is None or x + y >= sum(fin[i]):
                    continue
                punti.append((i, x + y, ts + lead + 0.3, sq, x))
                if np.abs(t - punti[-1][2]).min() > 2.5:
                    j = int(np.searchsorted(t, punti[-1][2]))
                    t, e = np.insert(t, j, punti[-1][2]), np.insert(e, j, 0.0, axis=1)
        fissi = {}
        for i, k, tv, sq, pc in punti:
            fissi.setdefault(i, {})[k] = (int(np.abs(t - tv).argmin()), sq, pc)
        try:
            campo, noto = Campo(t, e), (None, None if quote is None else V[1][0][1], None, None)
            C = confronta(risolvi(campo, fin, bool(D["cambio"]) and cambio_di_campo(campo, fin, noto, fissi), noto, fissi), V, lead)
        except ValueError:                                # uno scout con punti mancanti non rispetta le regole
            out.append(None)
            continue
        C = [x for x in C if x[5] is not None and x[1] not in fissi.get(x[0], {})]
        out.append((len(C), sum(x[2] and x[3] for x in C), sum(x[3] for x in C), sum(x[4] for x in C)))
    return n, out


if __name__ == "__main__":
    dove = sys.argv[1]
    nomi = sorted(os.path.basename(f)[:-9] for f in glob.glob(os.path.join(dove, "*.cand.npz")))
    with ProcessPoolExecutor(5) as ex:
        R = {n: r for n, r in ex.map(misura, [(dove, n) for n in nomi]) if r}
    buone = [n for n in R if all(R[n])]
    print(len(R), "partite,", len(buone), "con regole rispettate in tutti i casi; scartate:", [n for n in R if n not in buone])
    for j, c in enumerate(CASI):
        x = np.array([R[n][j] for n in buone], float)
        print(f"{c:34} battuta giusta (secondo e squadra) {x[:,1].sum()/x[:,0].sum():.1%} | partita peggiore {(x[:,1]/x[:,0]).min():.0%} | "
              f"chi batte {x[:,2].sum()/x[:,0].sum():.1%} | rotazione {x[:,3].sum()/x[:,0].sum():.1%} | errori a partita {(x[:,0]-x[:,1]).mean():.1f}")
