"""Bozza di scout, passo 3: la sequenza di battute di tutta la partita che rispetta le regole, e la misura sugli scout.

    python ricerca/bozza_scout.py CARTELLA [partita ...]

Dati chiesti a chi usa la bozza: punteggio finale di ogni set. Il resto viene dal video (bozza_punteggi.py).
Programmazione dinamica sui massimi del rilevatore di battute, stato = (punti casa, punti ospite, chi batte):
chi vince lo scambio batte il successivo; il set finisce al punteggio dato; chi batte sta nella metà giusta (cambio di
campo a ogni set e a 8 nel quinto); la prima battuta si alterna nei set 1-4 (queste due con qualche eccezione); intervalli fra battute plausibili.
"""
import glob
import os
import sys

os.environ.setdefault("OMP_NUM_THREADS", "1")
import numpy as np

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
from bozza import SPERANZA, SQ, Campo, cambio_di_campo, risolvi  # noqa: E402,F401
from verita import carica  # noqa: E402


def vero(m):
    """{set: [(secondo S, squadra 0/1, numero, (casa, ospite) prima)]}, finali dei set."""
    V, fin, prima = {}, {}, {}
    for ra in m.rallies:
        pr = prima.get(ra.set, (0, 0))
        if ra.serve:
            V.setdefault(ra.set, []).append((ra.serve.video_time, SQ.index(ra.serve.team), ra.serve.player, pr))
        if ra.score:
            prima[ra.set] = fin[ra.set] = ra.score
    return V, [fin[s] for s in sorted(fin)]


def rotazioni(q):
    """Per ogni battuta quanti cambi palla ha già vinto la squadra che batte: con la formazione dà il numero di chi batte."""
    k, o, ult = [0, 0], [], None
    for x in q:
        if ult is not None and x != ult:
            k[x] += 1
        ult = x
        o.append((x, k[x] % 6))
    return o


def confronta(R, V, lead):
    """Scambio per scambio: (set da 0, scambio, tempo giusto, squadra giusta, rotazione giusta, secondo vero, squadra vera)."""
    out = []
    for i, (s, pr) in enumerate(zip(sorted(V), R)):
        rp, rv = rotazioni([x[1] for x in pr]), rotazioni([v[1] for v in V[s]])
        for (t, sq, _, (a, b)), q in zip(V[s], rv):
            k = a + b
            if k < len(pr):
                tv = None if t is None else t + lead + 0.3
                out.append((i, k, tv is not None and abs(pr[k][0] - tv) <= 2.5, pr[k][1] == sq, rp[k] == q, tv, sq))
    return out


def misura(a):
    dove, n = a
    D, c = np.load(os.path.join(dove, n + ".npz")), np.load(os.path.join(dove, n + ".cand.npz"))
    V, fin = vero(carica(n))
    noto, cambio, lead, affid = (None, V[1][0][1], None, None), bool(D["cambio"]), float(D["lead"]), float(D["q"]) < 0.2
    ok = c["e"].max(0) > SPERANZA
    t, e, fissi, n_corr, prima = c["t"][ok], c["e"][:, ok], {}, 0, None
    saltati = set()
    cambio = cambio and cambio_di_campo(Campo(t, e), fin, noto)
    while True:
        try:
            R = risolvi(Campo(t, e), fin, cambio, noto, fissi)
        except ValueError:                                 # la correzione viene da un errore dello scout (punto o battuta
            del fissi[i][k]                                # che violano le regole): resta un intervento, ma non vincola
            saltati.add((i, k))
            continue
        C = confronta(R, V, lead)
        if prima is None:
            prima, R0 = C, R
        # primo scambio sbagliato dopo l'ultimo sistemato: chi usa la bozza lo corregge, il resto si ricalcola
        sb = [x for x in C if not (x[2] and x[3]) and x[5] is not None and x[1] not in fissi.get(x[0], {}) and x[:2] not in saltati]
        if not affid or not sb or n_corr >= 60:
            break
        i, k, *_, tv, sq = sb[0]
        n_corr += 1
        j = int(np.abs(t - tv).argmin())
        if abs(t[j] - tv) > 2.5:                                   # battuta che il rilevatore non aveva visto: aggiunta a mano
            j = int(np.searchsorted(t, tv))
            t, e = np.insert(t, j, tv), np.insert(e, j, 0.0, axis=1)
            fissi = {a: {b: (c + (c >= j), s) for b, (c, s) in f.items()} for a, f in fissi.items()}
        fissi.setdefault(i, {})[k] = (j, sq)
    return dict(n=n, cand=len(t), affid=affid, visto=len(D["sets"]) > 0, N=len(prima), corr=n_corr, set=len(fin),
                tutto=sum(x[2] and x[3] for x in prima), squadra=sum(x[3] for x in prima), rot=sum(x[4] for x in prima),
                trov=sum(x[5] is not None and np.min(np.abs(np.array([y[0] for p in R0 for y in p]) - x[5])) <= 2.5 for x in prima))


if __name__ == "__main__":
    from concurrent.futures import ProcessPoolExecutor
    dove = sys.argv[1]
    nomi = sys.argv[2:] or sorted(os.path.basename(f)[:-9] for f in glob.glob(os.path.join(dove, "*.cand.npz")))
    tot = {}
    with ProcessPoolExecutor(5) as ex:
        for r in ex.map(misura, [(dove, n) for n in nomi]):
            N = r["N"]
            g = "tempi dello scout sbagliati" if not r["affid"] else "di addestramento (mai la stessa)" if r["visto"] else "mai viste"
            print(f"{r['n'][:34]:34} scambi {N:3} | trovate {r['trov']/N:4.0%} | tempo e squadra {r['tutto']/N:4.0%} | chi batte {r['squadra']/N:4.0%} "
                  f"rotazione {r['rot']/N:4.0%} | interventi {r['corr'] if r['affid'] else '-'} | candidati {r['cand']}", flush=True)
            x = tot.setdefault(g, dict(N=0, trov=0, tutto=0, squadra=0, rot=0, corr=0, set=0, p=0))
            for k in x:
                x[k] += 1 if k == "p" else r[k]
    for g, x in tot.items():
        print(f"{g}: {x['p']} partite, {x['N']} scambi, " + ", ".join(f"{k} {x[k]/x['N']:.1%}" for k in ("trov", "tutto", "squadra", "rot"))
              + f", interventi a partita {x['corr']/x['p']:.1f} (a set {x['corr']/x['set']:.1f})")
