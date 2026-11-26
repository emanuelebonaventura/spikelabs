"""Rilevatore delle battute per gli scout con la S non allineata (2026-11-16, PAP-CUS).

    python ricerca/battute_modello.py dati       # costruisce gli esempi delle partite di addestramento (cache)
    python ricerca/battute_modello.py lofo       # misura lasciando fuori una partita alla volta
    python ricerca/battute_modello.py prova N    # punteggio per istante sulla partita N (salvato in cache)

Etichetta: colpo di battuta = S + anticipo con cui lo scout segna la S in quella partita
(stima_anticipo_battuta − 3 s, come in battute_eval.py).
"""
import os, sys, time, pickle
import numpy as np
sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
from azioni import Partita, train_gbm, stima_anticipo_battuta
from sincronizza import training_matches, ready

CACHE = os.path.join(os.environ.get("BATT_CACHE", os.path.dirname(os.path.abspath(__file__))), "battute_cache")
os.makedirs(CACHE, exist_ok=True)
rng = np.random.default_rng(0)


def esempi(n):
    f = os.path.join(CACHE, f"es_{n}.pkl")
    if os.path.exists(f):
        return pickle.load(open(f, "rb"))
    p = Partita(n)
    lead = max(0.0, stima_anticipo_battuta(p) - 3.0)
    rs = [ra for ra in p.m.rallies if ra.serve and ra.serve.video_time is not None]
    serves = [(ra.serve.video_time + lead, ra.serve.team, p.side_key(ra)) for ra in rs]
    st = np.array([s[0] for s in serves])
    # battute affidabili: ricezione nello stesso secondo (o battuta sbagliata senza ricezione).
    # Negli scout dei colleghi (PAL-ECO) la S può stare 6-10 s prima: lì niente esempi.
    def buona(ra):
        r = next((t for t in ra.touches if t.skill == "R"), None)
        return r is None or r.video_time is None or abs(r.video_time - ra.serve.video_time) <= 1
    ok = np.array([buona(ra) for ra in rs])
    X, y, tt = [], [], []
    def side_at(t):
        return serves[max(0, np.searchsorted(st, t, side="right") - 1)][2]
    def vicino_dubbia(t):
        return bool(np.any((~ok) & (np.abs(st - t) < 15)))
    # vicino alle battute fitto, nel resto della partita a campione (attacchi = confusori)
    ts = set()
    for s, b in zip(st, ok):
        if b:
            ts.update(np.round(np.arange(s - 6, s + 6, 0.2), 1))
    for t in np.arange(max(0, st.min() - 30), st.max() + 20, 0.4):
        if rng.random() < 0.3:
            ts.add(round(float(t), 1))
    for t in sorted(ts):
        if vicino_dubbia(t):
            continue
        k = max(0, np.searchsorted(st, t, side="right") - 1)
        for team in "*a":
            lab = any(s[1] == team and s[0] - 0.2 <= t < s[0] + 0.8 for s in serves[max(0, k - 1):k + 2])
            X.append(p.features(t, team, side_at(t))); y.append(lab); tt.append(t)
    d = dict(X=np.array(X, np.float32), y=np.array(y), t=np.array(tt), lead=lead)
    pickle.dump(d, open(f, "wb"))
    return d


def nomi():
    return [n for n in training_matches() if ready(n)]


def addestra(ns):
    X = np.vstack([esempi(n)["X"] for n in ns])
    y = np.concatenate([esempi(n)["y"] for n in ns]).astype(float)
    return train_gbm(X, y)


if __name__ == "__main__":
    cmd = sys.argv[1]
    t0 = time.time()
    if cmd == "dati":
        for n in nomi():
            d = esempi(n)
            print(f"{n}: {len(d['y'])} esempi, {int(d['y'].sum())} positivi, anticipo {d['lead']:.1f} ({time.time()-t0:.0f}s)", flush=True)
    elif cmd == "prova":
        n = sys.argv[2]
        model = addestra(nomi())
        p = Partita(n)
        rs = [ra for ra in p.m.rallies if ra.serve and ra.serve.video_time is not None]
        st = np.array([ra.serve.video_time for ra in rs])
        grid = np.arange(0, st.max() + 60, 0.2)
        out = {}
        for team in "*a":
            sk = [p.side_key(rs[max(0, np.searchsorted(st, t, side="right") - 1)]) for t in grid]
            out[team] = np.asarray(model([p.features(t, team, s) for t, s in zip(grid, sk)]))
        pickle.dump(dict(t=grid, sc=out), open(os.path.join(CACHE, f"prova_{n}.pkl"), "wb"))
        print(f"fatto ({time.time()-t0:.0f}s)")
