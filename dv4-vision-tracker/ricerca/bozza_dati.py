"""Bozza di scout dal solo video, passo 1: esempi di addestramento e caratteristiche di tutta la partita.

    python ricerca/bozza_dati.py CARTELLA     # un .npz e un .npy per partita, in CARTELLA (fuori dal progetto)

Le caratteristiche `griglia` sono ogni 0,2 s su tutto il video e non usano lo scout: [0] = azione nella metà vicina
alla telecamera, [1] = nella metà lontana. Lo scout serve solo agli esempi (addestramento) e alla misura.
"""
import os
import sys
from concurrent.futures import ProcessPoolExecutor

os.environ.setdefault("OMP_NUM_THREADS", "2")
import numpy as np

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
import battute  # noqa: E402
from azioni import Partita, build, stima_anticipo_battuta  # noqa: E402
from sincronizza import ready  # noqa: E402
from verita import partite  # noqa: E402


def prepara(a):
    n, dove = a
    f = os.path.join(dove, n)
    if os.path.exists(f + ".npy"):
        return n, "già pronta"
    p = Partita(n)
    info = partite()[n]
    lead = max(0.0, stima_anticipo_battuta(p) - 3.0)
    q = battute.quota_non_allineate(p.m)
    Xs, ys = battute.esempi(p)
    sets = info.get("alzate_vere") or []
    Xa, ya, _ = build(p, sets) if sets else (np.zeros((0, 1)), np.zeros(0), None)
    near = {str(k): v for k, v in p.near_team.items()}
    grid = np.arange(0.0, float(p.pt[-1]), 0.2)
    p.near_team = {0: "*"}
    G = np.stack([np.concatenate([p.features_batch(grid[i:i + 4000], t, 0).astype(np.float32)
                                  for i in range(0, len(grid), 4000)]) for t in "*a"])
    np.savez(f + ".npz", Xs=Xs.astype(np.float32), ys=ys, Xa=Xa.astype(np.float32), ya=ya, lead=lead, q=q,
             near_k=list(near), near_v=list(near.values()), cambio=p.cambio_campo, sets=sets)
    np.save(f + ".tmp.npy", G)
    os.replace(f + ".tmp.npy", f + ".npy")
    return n, f"anticipo {lead:.1f} s, battute non allineate {q:.0%}, set verificati {sets}, {G.shape}"


if __name__ == "__main__":
    dove = sys.argv[1]
    nomi = [n for n in partite() if ready(n)]
    with ProcessPoolExecutor(3) as ex:
        for n, r in ex.map(prepara, [(n, dove) for n in nomi]):
            print(n[:45], "|", r, flush=True)
