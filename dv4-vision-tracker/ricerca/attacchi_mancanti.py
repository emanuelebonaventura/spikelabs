"""Si può segnalare dal video uno scambio con un attacco non scritto?

Simulazione sulle partite di addestramento (timecode veri), modello addestrato senza la partita (5 gruppi):
  - per ogni scambio "intatto" si calcola il guadagno del piazzamento (programmazione dinamica di `place`) se si
    concede un'azione in più, libera (squadra e posizione qualsiasi): gain = miglior punteggio con l'azione in più
    − punteggio con le sole azioni scritte;
  - "tolto A": si toglie un attacco vero dallo scambio (restano alzata e tocchi dopo: le regole di
    `azioni_con_passaggi` di solito mettono già un'azione nascosta);
  - "tolta azione": si toglie l'attacco con la sua alzata e i tocchi subito dopo (muro, difese), il caso di
    un'azione intera persa dal vivo.
Per il rilevamento conta anche dove: l'azione in più deve cadere entro 2 s dal timecode vero dell'attacco tolto.
Uscita: per soglie del guadagno, % scambi segnalati fra gli intatti (falsi) e fra quelli con l'attacco tolto.

Uso: python ricerca/attacchi_mancanti.py [--gruppi 5] [--max 0]
"""
import argparse
import os
import random
import sys
import time

import lightgbm as lgb
import numpy as np

HERE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, HERE)
sys.path.insert(0, os.path.join(HERE, "ricerca"))

import azioni  # noqa: E402
from bench_modello import carica_tutte  # noqa: E402

PARAMS = dict(n_estimators=400, learning_rate=0.05, num_leaves=31, min_child_samples=40, subsample=0.8,
              subsample_freq=1, colsample_bytree=0.7, reg_lambda=1.0, is_unbalance=True, random_state=42,
              n_jobs=-1, verbose=-1)


class FintoScambio:
    def __init__(self, ra, touches):
        self.set, self.number, self.touches = ra.set, ra.number, touches
        self.serve = touches[0] if touches and touches[0].skill == "S" else None


def miglior_punteggio(seq, em, grid, s, mu1):
    """Valore della programmazione dinamica di `place` (stesse regole) e istanti scelti. seq = [(team, skill)]."""
    K, M = len(seq), len(grid)
    if K == 0:
        return 0.0, []
    best = np.full((K, M), -1e18)
    back = np.zeros((K, M), int)
    best[0] = em[seq[0][0]] + azioni.gap_logp(grid - s, True, mu1)
    G = grid[None, :] - grid[:, None]
    for k in range(1, K):
        stessa = seq[k][0] == seq[k - 1][0] and seq[k][1] == "A" and seq[k - 1][1] == "A"
        tr = np.where(G >= (azioni.STESSA_MIN if stessa else 1.0), azioni.gap_logp(G, False), -1e18)
        tot = best[k - 1][:, None] + tr
        back[k] = np.argmax(tot, axis=0)
        best[k] = tot[back[k], np.arange(M)] + em[seq[k][0]]
    j = int(np.argmax(best[-1]))
    path = [j]
    for k in range(K - 1, 0, -1):
        j = back[k, j]
        path.append(j)
    return float(best[-1].max()), list(grid[path[::-1]])


def sequenza(ra):
    return [(t.team, "?" if nascosta else t.skill) for t, nascosta in azioni.azioni_con_passaggi(ra)]


def guadagno(seq, em, grid, s, mu1):
    """Miglior aumento del punteggio concedendo un'azione libera in più; istante dell'azione in più."""
    base, _ = miglior_punteggio(seq, em, grid, s, mu1)
    meglio, dove = -1e18, None
    for pos in range(len(seq) + 1):
        for team in ("*", "a"):
            q = seq[:pos] + [(team, "?")] + seq[pos:]
            v, tt = miglior_punteggio(q, em, grid, s, mu1)
            if v > meglio:
                meglio, dove = v, tt[pos]
    return meglio - base, dove


def togli(ra, k_att, intera):
    T = list(ra.touches)
    i = T.index(k_att)
    via = {i}
    if intera:
        j = i - 1
        while j >= 0 and T[j].team == k_att.team and T[j].skill == "E":
            via.add(j)
            j -= 1
        j = i + 1
        while j < len(T) and T[j].skill in "BD":
            via.add(j)
            j += 1
    return FintoScambio(ra, [t for n, t in enumerate(T) if n not in via])


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--gruppi", type=int, default=5)
    ap.add_argument("--max", type=int, default=0, help="massimo scambi per partita (0 = tutti)")
    a = ap.parse_args()
    t0 = time.time()
    names, dati = carica_tutte()
    print(f"{len(names)} partite caricate in {time.time() - t0:.0f} s", flush=True)
    rng = random.Random(7)
    ordine = names[:]
    rng.shuffle(ordine)
    gruppi = [ordine[g::a.gruppi] for g in range(a.gruppi)]
    R = {"intatto": [], "tolto A": [], "tolta azione": []}   # (gain, localizzato, ha_nascosta)
    for g, test in enumerate(gruppi):
        clf = lgb.LGBMClassifier(**PARAMS)
        clf.fit(np.vstack([dati[k]["X"] for k in names if k not in test]),
                np.concatenate([dati[k]["y"] for k in names if k not in test]))
        model = lambda X, c=clf: c.predict(np.asarray(X), raw_score=True)
        for n in test:
            d, p = dati[n], dati[n]["p"]
            lati = dict(p.near_team)
            try:
                azioni.stima_anticipo_battuta(p, sets=d["sets"])
                azioni.correggi_lati(p, model)
                mu1 = getattr(p, "first_mu", 3.0)
                fatti = 0
                for ra in p.m.rallies:
                    if ra.set not in d["sets"] or not ra.serve or ra.serve.video_time is None:
                        continue
                    if d["sc"] is not None and (ra.set, ra.number) not in d["sc"]:
                        continue
                    att = [t for t in ra.touches if t.skill == "A" and t.team in d["sq"]]
                    acts = azioni.rally_actions(ra)
                    if not att or any(x.video_time is None for x in acts):
                        continue
                    if a.max and fatti >= a.max:
                        break
                    fatti += 1
                    s = ra.serve.video_time
                    grid = np.arange(s + 1.0, s + 4 + 5 * (len(acts) + 2) + 6, azioni.STEP)
                    em = {t: model(p.features_batch(grid, t, p.side_key(ra))) for t in ("*", "a")}
                    seq = sequenza(ra)
                    gn, _ = guadagno(seq, em, grid, s, mu1)
                    R["intatto"].append((gn, False, any(k == "?" for _, k in seq)))
                    vittima = rng.choice(att)
                    for chiave, intera in (("tolto A", False), ("tolta azione", True)):
                        fr = togli(ra, vittima, intera)
                        if not azioni.rally_actions(fr):
                            # l'unico attacco tolto e nessun'altra azione: la sequenza è vuota, conta il guadagno da zero
                            pass
                        sq2 = sequenza(fr)
                        gn2, dove = guadagno(sq2, em, grid, s, mu1)
                        loc = dove is not None and abs(dove - vittima.video_time) <= 2.0
                        nasc = any(k == "?" for _, k in sq2)
                        R[chiave].append((gn2, loc, nasc))
                print(f"  {n[:40]:40s} {fatti} scambi", flush=True)
            finally:
                p.near_team = lati
    print(f"\nTempo totale {time.time() - t0:.0f} s")
    for k, v in R.items():
        nn = sum(1 for x in v if x[2])
        print(f"{k:13s} n={len(v)}  con azione nascosta dalle regole {100 * nn / max(len(v), 1):.1f}%")
    print("\nsoglia  falsi(intatti)  tolto A: segnalati/localizzati  tolta azione: segnalati/localizzati")
    for thr in (0.5, 1, 1.5, 2, 3, 4, 5, 6, 8):
        f = np.mean([x[0] >= thr for x in R["intatto"]]) * 100
        out = [f"{thr:5.1f}  {f:6.1f}%"]
        for k in ("tolto A", "tolta azione"):
            v = R[k]
            seg = np.mean([x[0] >= thr for x in v]) * 100
            loc = np.mean([x[0] >= thr and x[1] for x in v]) * 100
            out.append(f"{seg:6.1f}% / {loc:5.1f}%")
        print("   ".join(out))


if __name__ == "__main__":
    main()
