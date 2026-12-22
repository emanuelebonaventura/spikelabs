"""Benchmark Leave-One-Match-Out (LOMO) reale del modello degli attacchi su tutte le partite pronte.

Replica fedelmente `sincronizza.py`:
  - `stima_anticipo_battuta` + `correggi_lati` (sul modello addestrato sulle ALTRE partite) + `place`
  - Metrica dell'utente (CLAUDE.md 2026-11-02):
      giusto  = stima uguale o 1 s prima del timecode vero (diff in {-1, 0})
      esatto  = diff == 0
      avanti1 = diff == +1
      fuori2  = |diff| >= 2
  - Riporta anche i sottogruppi: partite a 25 fps / con sfasamento palla, file colleghi (dvw_verita),
    e calibrazione della sicurezza (alta / media / bassa).

Uso:
  python ricerca/bench_modello.py [--etichetta BASELINE] [--salva file.json]
"""
import argparse
import json
import os
import sys
import time
from concurrent.futures import ThreadPoolExecutor

import lightgbm as lgb
import numpy as np

HERE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, HERE)

import azioni
import sincronizza
from verita import partite


def carica_tutte():
    P_info = partite()
    names = [n for n in sincronizza.training_matches() if sincronizza.ready(n)]
    p0 = azioni.Partita(names[0])
    nf = len(p0.features(float(p0.pt[0]) if len(p0.pt) else 0.0, "*", next(iter(p0.near_team), 1)))
    attuale = sincronizza.modello_attuale(nf)
    dati = {}
    for n in names:
        p = sincronizza.partita_verita(n, attuale)
        info = P_info[n]
        sc = {tuple(x) for x in info["scambi_verita"]} if info.get("scambi_verita") is not None else None
        sq = info.get("squadre_verita", "*a")
        sets = info["alzate_vere"]
        Xi, yi, _ = azioni.build(p, sets, sq, sc)
        bp = os.path.join(HERE, "dati", f"palla_{n}.npz")
        deriva = 0.0
        if os.path.exists(bp):
            bt = np.load(bp)["t"]
            if len(bt) > 10:
                mid = float(bt[len(bt) // 2])
                bi = min(int(round(mid * 10)) * 3, len(bt) - 1)
                deriva = abs(float(bt[bi] - mid))
        dati[n] = dict(p=p, X=Xi, y=yi, sets=sets, sq=sq, sc=sc,
                       collega=bool(info.get("dvw_verita")), deriva=deriva)
    if attuale is None:
        m0 = lgb.LGBMClassifier(n_estimators=150, learning_rate=0.08, num_leaves=31, min_child_samples=40,
                                subsample=0.8, subsample_freq=1, colsample_bytree=0.7, reg_lambda=1.0,
                                is_unbalance=True, random_state=42, n_jobs=-1, verbose=-1)
        m0.fit(np.vstack([dati[k]["X"] for k in names]), np.concatenate([dati[k]["y"] for k in names]))
        fn0 = lambda Z: m0.predict(np.asarray(Z), raw_score=True)
        for n in names:
            d = dati[n]
            inv = azioni.correggi_lati(d["p"], fn0)
            if inv:
                print(f"  {n}: lati invertiti bootstrap {inv}", flush=True)
                d["X"], d["y"], _ = azioni.build(d["p"], d["sets"], d["sq"], d["sc"])
    return names, dati


def valuta(names, dati, lgb_params=None, calcola_sic=True, insieme=4):
    params = dict(
        n_estimators=400, learning_rate=0.05, num_leaves=31, min_child_samples=40,
        subsample=0.8, subsample_freq=1, colsample_bytree=0.7, reg_lambda=1.0,
        is_unbalance=True, random_state=42, n_jobs=max(1, (os.cpu_count() or 4) // insieme), verbose=-1,
    )
    if lgb_params:
        params.update(lgb_params)

    per_partita = {}
    tutti_diff = []
    tutti_sic = []  # (score, livello, diff, first)

    def addestrato(n):
        return lgb.LGBMClassifier(**params).fit(np.vstack([dati[k]["X"] for k in names if k != n]),
                                                np.concatenate([dati[k]["y"] for k in names if k != n]))

    # più addestramenti insieme, ognuno con pochi thread: con tutti i core su uno solo LightGBM rende meno
    pool = ThreadPoolExecutor(insieme)
    for n, clf in zip(names, pool.map(addestrato, names)):
        model = lambda X, c=clf: c.predict(np.asarray(X), raw_score=True)

        d = dati[n]
        p = d["p"]
        # copia dei lati iniziali per non contaminare tra prove
        salva_lati = dict(p.near_team)
        try:
            azioni.stima_anticipo_battuta(p, sets=d["sets"])
            azioni.correggi_lati(p, model)
            diffs = []
            for ra in p.m.rallies:
                if ra.set not in d["sets"] or not ra.serve or ra.serve.video_time is None:
                    continue
                if d["sc"] is not None and (ra.set, ra.number) not in d["sc"]:
                    continue
                acts = azioni.rally_actions(ra)
                if not acts or any(a.video_time is None for a in acts):
                    continue
                est = azioni.tempi_probabili(p, ra, model)
                for k_i, (a, (scritto, entro1)) in enumerate(zip(acts, est)):
                    if a.team not in d["sq"]:
                        continue
                    diff = scritto - int(a.video_time)
                    diffs.append(diff)
                    tutti_diff.append((n, diff, k_i == 0, d["collega"], d["deriva"] > 2.0))
                    if calcola_sic:
                        s = sincronizza.sicurezza(entro1)
                        tutti_sic.append((s["entro1"], s["livello"], diff, k_i == 0))
            per_partita[n] = riassunto(diffs)
        finally:
            p.near_team = salva_lati

    tot = riassunto([x[1] for x in tutti_diff])
    primo = riassunto([x[1] for x in tutti_diff if x[2]])
    succ = riassunto([x[1] for x in tutti_diff if not x[2]])
    colleghi = riassunto([x[1] for x in tutti_diff if x[3]])
    con_deriva = riassunto([x[1] for x in tutti_diff if x[4]])

    sic_stats = {}
    if tutti_sic:
        for liv in ("alta", "media", "bassa"):
            sub = [x[2] for x in tutti_sic if x[1] == liv]
            sic_stats[liv] = riassunto(sub)

    return dict(
        n_features=int(dati[names[0]]["X"].shape[1]),
        totale=tot, primo=primo, successivi=succ,
        colleghi=colleghi, con_deriva=con_deriva,
        sicurezza=sic_stats, per_partita=per_partita,
        sic_raw=[(round(s, 3), d) for s, _, d, _ in tutti_sic],
    )


def riassunto(diffs):
    if not diffs:
        return dict(n=0, giusto=0.0, esatto=0.0, entro1=0.0, avanti1=0.0, fuori2=0.0)
    a = np.asarray(diffs)
    return dict(
        n=int(len(a)),
        giusto=round(float(np.mean((a == 0) | (a == -1))) * 100, 2),
        esatto=round(float(np.mean(a == 0)) * 100, 2),
        entro1=round(float(np.mean(np.abs(a) <= 1)) * 100, 2),
        avanti1=round(float(np.mean(a == 1)) * 100, 2),
        fuori2=round(float(np.mean(np.abs(a) >= 2)) * 100, 2),
    )


def stampa(etichetta, res):
    print(f"\n=== {etichetta} ({res['n_features']} feature) ===")
    for k, lab in (("totale", "TOTALE"), ("primo", "1° attacco"), ("successivi", "2°+ attacco"),
                   ("colleghi", "File colleghi"), ("con_deriva", "Video 25fps/deriva")):
        r = res[k]
        print(f"  {lab:18s} (n={r['n']:4d}): giusto(0/-1)={r['giusto']:5.2f}%  esatto={r['esatto']:5.2f}%  entro1={r['entro1']:5.2f}%  +1={r['avanti1']:5.2f}%  >=2s={r['fuori2']:5.2f}%")
    if res["sicurezza"]:
        print("  Sicurezza:")
        tot_n = max(res["totale"]["n"], 1)
        for liv in ("alta", "media", "bassa"):
            r = res["sicurezza"][liv]
            print(f"    {liv:6s} ({100*r['n']/tot_n:4.1f}%, n={r['n']:4d}): giusto={r['giusto']:5.2f}%  entro1={r['entro1']:5.2f}%  >=2s={r['fuori2']:5.2f}%")
    print("  Peggiori 6 partite (per >=2s):")
    for n, r in sorted(res["per_partita"].items(), key=lambda x: -x[1]["fuori2"])[:6]:
        print(f"    {n[:42]:42s} n={r['n']:3d}  giusto={r['giusto']:5.1f}%  entro1={r['entro1']:5.1f}%  >=2s={r['fuori2']:5.1f}%")


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--etichetta", default="BENCH")
    ap.add_argument("--salva", default="")
    ap.add_argument("--no-sic", action="store_true")
    a = ap.parse_args()
    t0 = time.time()
    names, dati = carica_tutte()
    print(f"Caricate {len(names)} partite in {time.time() - t0:.1f} s", flush=True)
    t1 = time.time()
    res = valuta(names, dati, calcola_sic=not a.no_sic)
    stampa(f"{a.etichetta} ({time.time() - t1:.0f}s)", res)
    if a.salva:
        with open(a.salva, "w", encoding="utf-8") as f:
            json.dump(res, f, indent=2)
