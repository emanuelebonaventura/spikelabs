"""Palla alta o veloce dal video, per la combinazione proposta dal Post-scout.

A parità di zona di partenza la combinazione più incerta è alta contro veloce (V5 o X5, V6 o X6, V8 o X8, VP o XP): lo
scout del collega non la scrive e il contesto (zona, ruolo, fase, ricezione) la indovina 3 volte su 4. Nel video la palla
alta resta in aria di più: stesse feature del modello degli attacchi (`Partita.features_batch`) nell'istante
dell'attacco. Il modello impara quanto spostare la probabilità data dal contesto (init_score): il suo punteggio è un
logaritmo di rapporto (> 0 = alta) che la pagina moltiplica alle sue proposte.

Uso:
  python palla_alta.py --addestra     modelli/palla_alta_lgbm.txt (solo questo modello; anche dentro sincronizza --addestra)
  python palla_alta.py --misura       ogni partita con il modello addestrato sulle altre
  python palla_alta.py <partita>      punteggi nel "- sync.palla.json" (sincronizza lo fa da solo)
"""
import argparse
import datetime
import json
import os
import shutil
import sys
import time
from collections import defaultdict

import numpy as np

import percorsi
from azioni import Partita, correggi_lati
from verita import HERE, partite

MODEL_TXT = os.path.join(HERE, "modelli", "palla_alta_lgbm.txt")
ALTA = {"V5": 1, "V6": 1, "V8": 1, "VP": 1, "X5": 0, "X6": 0, "X8": 0, "XP": 0}
LIVELLI = (("z", "ruolo", "fase", "rq"), ("z", "ruolo", "fase"), ("z", "ruolo"), ("z",))   # come propComb in correzione.js
SECONDA = {"1": "9", "6": "8", "5": "7"}
PARAM = dict(n_estimators=200, learning_rate=0.04, num_leaves=15, min_child_samples=30, colsample_bytree=0.5,
             subsample=0.8, subsample_freq=1, reg_lambda=5.0, random_state=1, verbose=-1)


def _ruolo(campi, team, num):
    """Posizione del giocatore rispetto al palleggiatore (0 = palleggiatore … 5), "x" se non è in campo."""
    i0, pp = (14, campi[9]) if team == "*" else (20, campi[10])
    L = [c.strip() for c in campi[i0:i0 + 6]]
    pos = next((i + 1 for i, c in enumerate(L) if c.isdigit() and int(c) == num), None)
    return str((pos - int(pp)) % 6) if pos and pp.strip().isdigit() else "x"


def attacchi(m):
    """[(scambio, tocco, contesto)] degli attacchi, in ordine di file (lo stesso ordine del registro del Post-scout)."""
    out = []
    for ra in m.rallies:
        batte = next((t.team for t in ra.touches if t.skill == "S"), None)
        rq, primo = {}, True
        for t in ra.touches:
            if t.skill == "R":
                rq[t.team] = t.eval
            if t.skill != "A":
                continue
            c = t.row.code.ljust(12, "~")
            z = c[9] if c[9].isdigit() else ""
            out.append((ra, t, dict(z=SECONDA.get(z, z), ruolo=_ruolo(t.row.fields, t.team, t.player),
                                    fase="p" if t.team == batte else "r" if primo else "s", rq=rq.get(t.team, ""),
                                    comb=c[6:8])))
            primo = False
    return out


def _verificato(dvw):
    """(file, registro) con le combinazioni di cui fidarsi: il "- corretto" con le conferme dell'utente, oppure lo scout."""
    cor = os.path.splitext(dvw)[0] + " - corretto.dvw"
    if not os.path.exists(cor):
        return dvw, None
    try:
        with open(percorsi.accessorio(os.path.splitext(cor)[0] + ".correzione.json"), encoding="utf-8") as f:
            return cor, json.load(f).get("A", {})
    except (OSError, ValueError):
        return cor, {}


def esempi(name, model=None):
    """(X, y, contesti) degli attacchi con combinazione alta o veloce verificata; feature nell'istante dell'attacco."""
    from dvw import Match
    p = Partita(name)
    src, reg = _verificato(partite()[name]["dvw"])
    p.m = Match(src)
    if model is not None:
        correggi_lati(p, model)
    X, y, ctx = [], [], []
    for k, (ra, t, c) in enumerate(attacchi(p.m)):
        if c["comb"] not in ALTA or not c["z"] or t.video_time is None:
            continue
        if reg is not None and (reg.get(str(k)) or {}).get("comb") != "c":
            continue
        X.append(p.features_batch(np.array([t.video_time + 0.5]), t.team, p.side_key(ra))[0])
        y.append(ALTA[c["comb"]])
        ctx.append(c)
    return np.array(X, np.float32), np.array(y), ctx


def _contesto(ctx_tr, y_tr, ctx, gruppi=None, mio=None):
    """logit(alta) dal solo contesto, contato sugli esempi ctx_tr (tranne quelli del gruppo `mio`)."""
    T = [defaultdict(lambda: [0, 0]) for _ in LIVELLI]
    for i, (c, v) in enumerate(zip(ctx_tr, y_tr)):
        if gruppi is not None and gruppi[i] == mio:
            continue
        for L, t in zip(LIVELLI, T):
            t[tuple(c[k] for k in L)][v] += 1
    out = []
    for c in ctx:
        v = 0.4
        for L, t in zip(LIVELLI, T):
            n = t.get(tuple(c[k] for k in L))
            if n and sum(n) >= 5:
                v = (n[1] + 0.5) / (sum(n) + 1)
                break
        out.append(np.log(v / (1 - v)))
    return np.array(out)


def _carica_esempi(log=print):
    import sincronizza
    names = [n for n, i in partite().items() if isinstance(i, dict) and i.get("dvw") and sincronizza.ready(n)]
    model = sincronizza.modello_attuale(None)
    E, visti = {}, set()
    for n in names:
        f = os.path.basename(partite()[n]["dvw"]).lower()
        if f in visti:                                  # la stessa partita registrata due volte
            continue
        visti.add(f)
        try:
            X, y, c = esempi(n, model)
        except (OSError, ValueError, KeyError, IndexError) as e:
            log(f"  {n}: saltata ({e})")
            continue
        if len(y) >= 10:
            E[n] = (X, y, c)
    return E


def _fit(E, names):
    import lightgbm as lgb
    X = np.vstack([E[n][0] for n in names])
    y = np.concatenate([E[n][1] for n in names])
    ctx = [c for n in names for c in E[n][2]]
    g = [n for n in names for _ in E[n][1]]
    # il contesto di ogni partita si conta sulle altre: è quello che la pagina vedrà su una partita nuova
    init = np.concatenate([_contesto(ctx, y, E[n][2], g, n) for n in names])
    return lgb.LGBMClassifier(**PARAM).fit(X, y, init_score=init), ctx, y


def addestra(log=print):
    t0 = time.time()
    E = _carica_esempi(log)
    if len(E) < 3:
        log("  palla alta o veloce: meno di 3 partite con le combinazioni, modello invariato")
        return False
    m, _, y = _fit(E, list(E))
    if os.path.isfile(MODEL_TXT):
        base, ext = os.path.splitext(MODEL_TXT)
        dst = f"{base}.{datetime.date.today().isoformat()}{ext}"
        if not os.path.exists(dst):
            shutil.copy2(MODEL_TXT, dst)
    m.booster_.save_model(MODEL_TXT)
    log(f"scritto {MODEL_TXT} ({len(E)} partite, {len(y)} attacchi, {time.time() - t0:.0f} s)")
    return True


def misura():
    E = _carica_esempi()
    tot = []
    for n in E:
        m, ctx, y = _fit(E, [k for k in E if k != n])
        c = _contesto(ctx, y, E[n][2])
        s = m.predict(E[n][0], raw_score=True)
        a, b = (c > 0) == E[n][1], (c + s > 0) == E[n][1]
        tot += list(zip(a, b))
        print(f"  {n[:44]:44} {len(a):4} attacchi  contesto {100 * a.mean():5.1f}%  con il video {100 * b.mean():5.1f}%", flush=True)
    a, b = np.array(tot).T
    print(f"{len(E)} partite, {len(a)} attacchi: contesto {100 * a.mean():.1f}%, con il video {100 * b.mean():.1f}%")


def palla_path(name):
    """<sync>.palla.json nella cartella .spikelabs."""
    from sincronizza import output_path
    return percorsi.accessorio(os.path.splitext(output_path(name))[0] + ".palla.json", crea=True)


def scrivi(p, name):
    """Punteggio di ogni attacco del file sync (riga → [punteggio, codice]); p ha già i lati del campo corretti."""
    from dvw import Match
    from sincronizza import output_path
    if not os.path.exists(MODEL_TXT):
        return 0
    import lightgbm as lgb
    booster = lgb.Booster(model_file=MODEL_TXT)
    X, chi = [], []
    for ra, t, _ in attacchi(Match(output_path(name))):
        if t.video_time is not None:
            X.append(p.features_batch(np.array([t.video_time + 0.5]), t.team, p.side_key(ra))[0])
            chi.append(t.row)
    if not X or len(X[0]) != booster.num_feature():
        return 0
    s = booster.predict(np.array(X, np.float32), raw_score=True)
    dst = palla_path(name)
    with open(dst + ".tmp", "w", encoding="utf-8") as f:
        json.dump({"creato": datetime.datetime.now().isoformat(timespec="minutes"),
                   "righe": {str(r.index): [round(float(v), 2), r.code[:4]] for r, v in zip(chi, s)}}, f)
    os.replace(dst + ".tmp", dst)
    return len(chi)


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8")
    ap = argparse.ArgumentParser()
    ap.add_argument("partita", nargs="?")
    ap.add_argument("--addestra", action="store_true")
    ap.add_argument("--misura", action="store_true")
    a = ap.parse_args()
    if a.addestra:
        addestra()
    if a.misura:
        misura()
    if a.partita:
        import sincronizza
        P = Partita(a.partita)
        correggi_lati(P, sincronizza.modello_attuale(None))
        print(f"{scrivi(P, a.partita)} attacchi")
