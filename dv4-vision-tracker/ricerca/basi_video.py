"""Chiamata del palleggiatore (base K…) dal video: dove salta il centrale e dove alza il palleggiatore.

Idea dell'utente (2026-10-15): "capire dove alza il palleggiatore rispetto alla rete e dove arriva il
centrale: se salta in 7 o al centro, KE lontano dalla rete, KP in 4, KM in 2".

Dati: le 9 partite di `Stagione scorsa/Sync/` (chiamate scritte dall'utente sulle alzate, tempi
sincronizzati), giocatori dal motore (dati/persone_<p>.npz a 5 campioni/s, tracce e salti in
dati/tracce_<p>.npz), metà campo della squadra da `azioni.Partita.near_team`.

Per ogni alzata con chiamata seguita dall'attacco della stessa squadra, nella finestra attacco −1,4 … +0,4 s,
fra i giocatori della squadra a meno di 4,5 m dalla rete (coordinate della squadra: u = metri dalla laterale
sinistra guardando la rete, d = metri dalla rete):
  - centrale = chi salta (salto ≥ 0,06) con u fra 2 e 7,5 m, il primo che salta;
    caratteristiche: u, d e istante del salto rispetto all'attacco, ampiezza del salto, quanti saltano;
  - palleggiatore = il giocatore fermo più vicino alla rete con u ≥ 4,5 m all'istante dell'alzata: u, d.
Classificatore: LightGBM, una partita lasciata fuori alla volta; confronto con la proposta da contesto
(combinazione dell'attacco che segue + rotazione + ricezione, come in Post-scout) e con le due insieme.

Uso: python ricerca/basi_video.py
"""
import collections
import json
import os
import sys

import numpy as np

HERE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, HERE)
sys.path.insert(0, os.path.join(HERE, "ricerca"))
from azioni import Partita, partite  # noqa: E402
from court_calibration import load_calibration  # noqa: E402

SYNC = ["vibo", "ciclope_casa", "lamezia", "corigliano", "palermo", "corigliano_trasferta", "vibo_trasferta",
        "sciacca", "letojanni"]
SALTO = 0.06


def giocatori(nome):
    info = partite()[nome]
    cal = load_calibration(info["calibrazione"])
    P = np.load(os.path.join(HERE, "dati", f"persone_{nome}.npz"))
    T = np.load(os.path.join(HERE, "dati", f"tracce_{nome}.npz"))
    B = P["boxes"]
    feet = cal.to_court(np.c_[(B[:, 0] + B[:, 2]) / 2, B[:, 3]])
    return P["t"], np.r_[0, np.cumsum(P["n"])], feet, T["id"], T["jump"]


def orienta(feet, vicino):
    """cm del campo → (u, d) in metri per la squadra: u dalla sua laterale sinistra, d dalla rete."""
    x, y = feet[:, 0], feet[:, 1]
    if vicino:
        return x / 100, (y - 900) / 100
    return (900 - x) / 100, (900 - y) / 100


def caratteristiche(G, tA, tE, vicino):
    """Punti di stacco (ricerca/stacco_attaccante.py) dei giocatori della squadra che saltano vicino alla rete
    attorno all'attacco: il più vicino alla rete nella fascia centrale (il centrale), poi tutti per u."""
    from stacco_attaccante import stacchi
    j = min(np.searchsorted(G[0], tE), len(G[0]) - 2)
    u, d = orienta(G[2][G[1][j]:G[1][j + 1]], vicino)
    m = (u >= 4.5) & (u <= 9.5) & (d >= -0.5) & (d <= 4.5)
    su, sd = (u[np.argmin(np.where(m, d, 99))], d[np.argmin(np.where(m, d, 99))]) if m.any() else (np.nan, np.nan)
    S = [s for s in stacchi(G, tA - 1.4, tA + 0.6, vicino) if -0.5 <= s[2] <= 4.5 and -1 <= s[1] <= 10]
    # il palleggiatore salta per alzare: fuori chi stacca a meno di 1,2 m da lui
    if not np.isnan(su):
        S = [s for s in S if np.hypot(s[1] - su, s[2] - sd) > 1.2]
    cen = sorted([s for s in S if 1.5 <= s[1] <= 8], key=lambda s: s[0])
    c = (cen[0][0] - tA, cen[0][1], cen[0][2], cen[0][3]) if cen else (np.nan,) * 4
    S = sorted(S, key=lambda s: s[1])[:4]
    tutti = []
    for k in range(4):
        tutti += [S[k][1], S[k][2], S[k][0] - tA] if k < len(S) else [np.nan] * 3
    return [c[0], c[1], c[2], c[3], len(S), len(cen), su, sd] + tutti


def casi(nome):
    p = Partita(nome, use_ball=False, use_extra=False)
    G = giocatori(nome)
    out = []
    for ra in p.m.rallies:
        vic = p.near_team.get(p.side_key(ra))
        T = ra.touches
        rq = next((t.eval for t in T if t.skill == "R"), "")
        for k, e in enumerate(T[:-1]):
            a = T[k + 1]
            call = e.row.fields[0][6:8]
            if e.skill != "E" or not call.startswith("K") or a.skill != "A" or a.team != e.team:
                continue
            if a.video_time is None or e.video_time is None:
                continue
            f = a.row.fields
            sp = f[9 if a.team == "*" else 10].strip()
            out.append(dict(call=call, comb=f[0][6:8], rot=sp, rq=rq, partita=nome,
                            x=caratteristiche(G, a.video_time, e.video_time, a.team == vic)))
    return out


def main():
    import lightgbm as lgb
    D = []
    for n in SYNC:
        D += casi(n)
        print(n, len(D), flush=True)
    calls = collections.Counter(d["call"] for d in D)
    keep = [c for c, v in calls.items() if v >= 15]
    D = [d for d in D if d["call"] in keep]
    print("chiamate:", dict(calls.most_common()), "· tenute", keep)
    cid = {c: i for i, c in enumerate(keep)}
    X = np.array([d["x"] for d in D], float)
    y = np.array([cid[d["call"]] for d in D])
    part = np.array([d["partita"] for d in D])
    # contesto come in Post-scout: combinazione che segue, rotazione, ricezione (frequenze dalle altre partite)
    def contesto(tr, te):
        st = collections.defaultdict(collections.Counter)
        for i in tr:
            d = D[i]
            for key in [(d["comb"], d["rot"], d["rq"]), (d["comb"], d["rot"]), (d["comb"],), ()]:
                st[key][d["call"]] += 1
        P = np.zeros((len(te), len(keep)))
        for r, i in enumerate(te):
            d = D[i]
            for key in [(d["comb"], d["rot"], d["rq"]), (d["comb"], d["rot"]), (d["comb"],), ()]:
                if sum(st[key].values()) >= 5:
                    c = st[key]
                    tot = sum(c.values())
                    P[r] = [(c[k] + 0.5) / (tot + 0.5 * len(keep)) for k in keep]
                    break
        return P
    res = {k: [0, 0] for k in ("video", "contesto", "insieme")}
    conf = collections.Counter()
    for n in SYNC:
        te, tr = np.where(part == n)[0], np.where(part != n)[0]
        if not len(te):
            continue
        m = lgb.LGBMClassifier(n_estimators=200, learning_rate=0.05, num_leaves=15, min_child_samples=10, verbose=-1)
        m.fit(X[tr], y[tr])
        Pv = m.predict_proba(X[te])
        Pv2 = np.zeros((len(te), len(keep)))
        Pv2[:, m.classes_] = Pv
        Pc = contesto(tr, te)
        # contesto anche come caratteristica: il modello "insieme" impara dai due
        Pc_tr = np.zeros((len(tr), len(keep)))
        for nn in SYNC:
            if nn == n:
                continue
            a = np.where(part[tr] == nn)[0]
            b = np.where((part != n) & (part != nn))[0]
            Pc_tr[a] = contesto(b, tr[a])
        m2 = lgb.LGBMClassifier(n_estimators=200, learning_rate=0.05, num_leaves=15, min_child_samples=10, verbose=-1)
        m2.fit(np.c_[X[tr], Pc_tr], y[tr])
        Pi = np.zeros((len(te), len(keep)))
        Pi[:, m2.classes_] = m2.predict_proba(np.c_[X[te], Pc])
        for k, P in (("video", Pv2), ("contesto", Pc), ("insieme", Pi)):
            top = np.argsort(-P, 1)
            res[k][0] += int(np.sum(top[:, 0] == y[te]))
            res[k][1] += int(np.sum((top[:, :3] == y[te][:, None]).any(1)))
        for a, b in zip(np.argmax(Pi, 1), y[te]):
            conf[(keep[b], keep[a])] += 1
    N = len(D)
    for k, (g1, g3) in res.items():
        print(f"{k:9s}: primo colpo {g1 / N:.1%} · prime 3 {g3 / N:.1%}  (N {N})")
    print("errori più frequenti (vera → proposta):", [(f"{a}→{b}", v) for (a, b), v in conf.most_common(40) if a != b][:10])
    # quanto è vista la situazione: centrale trovato, palleggiatore trovato
    print(f"centrale trovato {np.mean(~np.isnan(X[:, 1])):.0%} · palleggiatore trovato {np.mean(~np.isnan(X[:, 6])):.0%}")
    # posizione media del centrale per chiamata
    for c in keep:
        s = X[y == cid[c]]
        print(f"  {c}: N {len(s):4d} · centrale u {np.nanmedian(s[:, 1]):.1f} m d {np.nanmedian(s[:, 2]):.1f} m salto a {np.nanmedian(s[:, 0]):+.2f} s"
              f" · palleggiatore u {np.nanmedian(s[:, 6]):.1f} d {np.nanmedian(s[:, 7]):.1f}")
    json.dump([dict(d, x=[float(v) for v in d["x"]]) for d in D], open(os.path.join(HERE, "ricerca", "basi_video.json"), "w"))


if __name__ == "__main__":
    main()
