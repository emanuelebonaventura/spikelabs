"""Addestramento del modello degli attacchi e sincronizzazione di un .dvw.

    addestra()            usa tutte le partite "già sincronizzate" di dati/partite.json,
                          salva modelli/azioni_lgbm.txt + modelli/azioni_info.json
    sincronizza(partita)  stima i tempi di attacchi e free ball e scrive un NUOVO .dvw
                          accanto all'originale ("<nome> - sync.dvw"); l'originale non si tocca.

Regole dell'utente applicate in scrittura (vedi CLAUDE.md):
    A, F  = tempo stimato (istante in cui chi alza ha la palla in mano)
    E     = attacco successivo − 1 s
    B, D  = tempo dell'attacco a cui rispondono
    S, R  = invariati (la battuta è già sincronizzata dall'utente); negli scout con la battuta non allineata
            (ricezione lontana dalla battuta) S e R = colpo di battuta ritrovato nel video (battute.py);
            in Automatico ogni battuta si controlla nel video e si spostano solo quelle sicure altrove
            (con poche battute viste nel punto scritto si ritrovano tutte)

Uso:
    .venv\\Scripts\\python.exe sincronizza.py --addestra
    .venv\\Scripts\\python.exe sincronizza.py <partita>
"""
import argparse
import datetime
import json
import os
import time

import numpy as np

from azioni import (SOGLIA_MANCANTE, Partita, attacco_mancante, build, correggi_lati, place, rally_actions,
                    stima_anticipo_battuta)
from verita import HERE, partite
import percorsi

MODEL_TXT = os.path.join(HERE, "modelli", "azioni_lgbm.txt")
MODEL_INFO = os.path.join(HERE, "modelli", "azioni_info.json")
# anticipo applicato alla stima (s): l'utente preferisce un errore in anticipo a uno in ritardo.
# Dal 2° attacco in poi il modello tende a stare in ritardo; 0,6 s porta il ritardo dal 17% all'8%
# senza perdere niente sugli "entro 1 s" (prova su 7 partite, CLAUDE.md).
# 2026-10-11 sera con 0,6 / 1,4 l'utente guardando i video: "tutti troppo in anticipo, l'attacco non si vede" → 0.
# 2026-10-15, correggendo PAP-JON nella Correzione: "il motore è quasi preciso fin troppo, mi mette i tempi
# mezzo secondo avanti" → 0,5 s su tutti (il secondo scritto è quello che contiene stima − 0,5: in media
# mezzo secondo prima, cioè 1 s prima quando la stima cade nella prima metà del secondo). Poi l'utente:
# "1 secondo diventerebbe forse troppo", e sulle sue 21 decisioni dei momenti dubbi lo 0,5 avrebbe messo
# 12 tempi su 17 un secondo prima di quello che ha scelto (con 0: 16 su 17 uguali) → resta 0. Il "mezzo
# secondo prima" si ottiene in riproduzione (secondi prima dello spezzone), non spostando il secondo scritto.
ANTICIPO_PRIMA, ANTICIPO_SEGUENTI = 0.0, 0.0
STEPS_NEEDED = ("persone", "palla", "segnali")  # la posa non migliora: non serve


def training_matches():
    return [n for n, i in partite().items() if i.get("alzate_vere") and i.get("addestramento", True)]


def ready(name):
    info = partite()[name]
    cal = info.get("calibrazione")
    return (bool(cal) and os.path.exists(cal) and os.path.exists(info["dvw"])
            and all(os.path.exists(os.path.join(HERE, "dati", f"{s}_{name}.npz")) for s in STEPS_NEEDED))


def partita_verita(n, model=None):
    """Partita per l'addestramento: i tempi veri sono nel .dvw, oppure in "dvw_verita" (il "- corretto"
    di SpikeLabs, quando l'utente ha sistemato i tempi di una partita di un collega).
    Con `model` controlla anche i lati del campo (`correggi_lati`): in AQ26 - JON il voto sui lati era sbagliato in
    tutti e 4 i set e gli esempi sarebbero stati della squadra sbagliata (2026-10-19)."""
    p = Partita(n)
    v = partite()[n].get("dvw_verita")
    if v:
        from dvw import Match
        p.m = Match(v)
    if model is not None:
        for g, meglio, salto in correggi_lati(p, model):
            print(f"  {n}: lati del campo invertiti nei set {g} ({meglio:.0%} delle azioni, +{salto:.2f})", flush=True)
    return p


def modello_attuale(n_features=None):
    """Il modello salvato come funzione (punteggio grezzo), oppure None se non c'è o ha un altro numero di feature."""
    if not os.path.exists(MODEL_TXT):
        return None
    import lightgbm as lgb
    booster = lgb.Booster(model_file=MODEL_TXT)
    if n_features is not None and booster.num_feature() != n_features:
        return None
    return lambda X: booster.predict(np.asarray(X), raw_score=True)


def addestra():
    import lightgbm as lgb
    t0 = time.time()
    names = [n for n in training_matches() if ready(n)]
    saltate = [n for n in training_matches() if n not in names]
    if saltate:
        print(f"  saltate (manca calibrazione, analisi o file): {', '.join(saltate)}", flush=True)
    if not names:
        raise SystemExit("Nessuna partita sincronizzata con l'analisi video completa.")
    P = {}
    attuale = modello_attuale()
    # verifica compatibilità del numero di feature con il modello salvato su disco
    if attuale is not None:
        p0 = Partita(names[0])
        nf = len(p0.features(float(p0.pt[0]) if len(p0.pt) else 0.0, "*", next(iter(p0.near_team), 1)))
        attuale = modello_attuale(nf)
    X, y = [], []
    for k, n in enumerate(names, 1):
        p = P[n] = partita_verita(n, attuale)
        info = partite()[n]
        sc = {tuple(x) for x in info["scambi_verita"]} if info.get("scambi_verita") is not None else None
        Xi, yi, _ = build(p, info["alzate_vere"], info.get("squadre_verita", "*a"), sc)
        X.append(Xi)
        y.append(yi)
        print(f"  {n}: {int(yi.sum())} istanti positivi su {len(yi)} ({k}/{len(names)} partite)", flush=True)
    X, y = np.vstack(X), np.concatenate(y)
    # se non c'era un modello compatibile, facciamo un primo passo veloce per correggere i lati delle partite con voto debole
    if attuale is None and len(names) >= 3:
        m0 = lgb.LGBMClassifier(n_estimators=150, learning_rate=0.08, num_leaves=31, min_child_samples=40,
                                subsample=0.8, subsample_freq=1, colsample_bytree=0.7, reg_lambda=1.0,
                                is_unbalance=True, verbose=-1)
        m0.fit(X, y)
        fn0 = lambda Z: m0.predict(np.asarray(Z), raw_score=True)
        cambiate = False
        X2, y2 = [], []
        for n in names:
            p = P[n]
            inv = correggi_lati(p, fn0)
            if inv:
                cambiate = True
                for g, meglio, salto in inv:
                    print(f"  {n}: lati del campo invertiti nei set {g} ({meglio:.0%} delle azioni, +{salto:.2f})", flush=True)
                info = partite()[n]
                sc = {tuple(x) for x in info["scambi_verita"]} if info.get("scambi_verita") is not None else None
                Xi, yi, _ = build(p, info["alzate_vere"], info.get("squadre_verita", "*a"), sc)
                X2.append(Xi); y2.append(yi)
            else:
                idx_n = names.index(n)
                # riusa già costruito
                X2.append(None); y2.append(None)
        if cambiate:
            # ricostruisci solo le cambiate (già fatte) + riusa le altre
            X, y = [], []
            for k, n in enumerate(names):
                if X2[k] is not None:
                    X.append(X2[k]); y.append(y2[k])
                else:
                    info = partite()[n]
                    sc = {tuple(x) for x in info["scambi_verita"]} if info.get("scambi_verita") is not None else None
                    Xi, yi, _ = build(P[n], info["alzate_vere"], info.get("squadre_verita", "*a"), sc)
                    X.append(Xi); y.append(yi)
            X, y = np.vstack(X), np.concatenate(y)
    model = lgb.LGBMClassifier(n_estimators=400, learning_rate=0.05, num_leaves=31, min_child_samples=40,
                               subsample=0.8, subsample_freq=1, colsample_bytree=0.7, reg_lambda=1.0,
                               is_unbalance=True, verbose=-1)
    model.fit(X, y)
    os.makedirs(os.path.dirname(MODEL_TXT), exist_ok=True)
    # regola CLAUDE.md: prima di sovrascrivere, copia datata dei modelli e .bak di partite.json
    import shutil
    oggi = datetime.date.today().isoformat()
    for src in (MODEL_TXT, MODEL_INFO, os.path.join(os.path.dirname(MODEL_TXT), "battute_lgbm.txt")):
        if os.path.isfile(src):
            base, ext = os.path.splitext(src)
            dst = f"{base}.{oggi}{ext}"
            if not os.path.exists(dst):
                shutil.copy2(src, dst)
    pj = os.path.join(HERE, "dati", "partite.json")
    if os.path.isfile(pj):
        shutil.copy2(pj, pj + ".bak")
    model.booster_.save_model(MODEL_TXT)
    info = dict(partite=names, n_features=X.shape[1], creato=datetime.datetime.now().isoformat(timespec="minutes"),
                attacchi=int(sum(len(rally_actions(ra)) for n in names for ra in P[n].m.rallies
                                 if ra.set in partite()[n]["alzate_vere"])))
    with open(MODEL_INFO, "w", encoding="utf-8") as f:
        json.dump(info, f, indent=2, ensure_ascii=False)
    print(f"scritto {MODEL_TXT} ({len(names)} partite, {time.time() - t0:.0f} s)")
    # rilevatore delle battute (scout con la battuta non allineata): stesse partite
    import battute
    battute.addestra(names, lambda n: P[n], log=lambda x: print(x, flush=True))


def model_info():
    if not os.path.exists(MODEL_INFO):
        return None
    with open(MODEL_INFO, encoding="utf-8") as f:
        return json.load(f)


def output_path(name):
    return percorsi.sync_di(partite()[name]["dvw"], crea=True)   # in .spikelabs accanto allo scout


# soglie del punteggio di sicurezza, rimisurate il 2026-11-26 su 20 partite (3.937 attacchi, senza anticipo,
# modello a 347 feature con palla 2D e movimento per metà campo):
# >= 4,00 = ~60% delle azioni, 98,8% entro 1 s, ~1,2% errori >= 2 s (prima a 4,29 era 49,9% con 1,32% >= 2 s).
SOGLIA_DUBBIO, SOGLIA_SICURO = 2.60, 4.00


def sicurezza(p, ra, a, t, model, first=False):
    """Sicurezza della stima: probabilità del modello nell'istante scelto (prob) e del concorrente più
    forte lontano almeno 1,5 s (rivale). Punteggio = logit(prob) − 0,5·logit(rivale) + 2 se è il primo
    attacco dopo la battuta (sbaglia 5% contro 15% dei successivi)."""
    rel = np.arange(-4, 4.01, 0.2)
    pr = 1 / (1 + np.exp(-np.asarray(model(p.features_batch(t + rel, a.team, p.side_key(ra))))))
    here = float(pr[np.abs(rel) < 0.5].max())
    other = float(pr[np.abs(rel) >= 1.5].max())
    lo = lambda x: float(np.log(np.clip(x, 1e-4, 1 - 1e-4) / (1 - np.clip(x, 1e-4, 1 - 1e-4))))
    score = lo(here) - 0.5 * lo(other) + (2.0 if first else 0.0)
    livello = "bassa" if score < SOGLIA_DUBBIO else "media" if score < SOGLIA_SICURO else "alta"
    return dict(prob=round(here, 3), rivale=round(other, 3), sicurezza=round(score, 2), livello=livello)


def correzioni_utente(name):
    """Tempi di attacchi/free ball da NON rifare: confermati in DV4 Studio (revisione "ok")
    o cambiati a mano rispetto a quanto aveva scritto il programma. {riga: secondi}"""
    out = output_path(name)
    root = os.path.splitext(out)[0]
    if not os.path.exists(out):
        return {}
    try:
        with open(percorsi.accessorio(root + ".revisione.json"), encoding="utf-8") as f:
            rev = json.load(f)
    except (OSError, ValueError):
        rev = {}
    try:
        with open(percorsi.accessorio(root + ".stime.json"), encoding="utf-8") as f:
            prev = json.load(f).get("righe", {})
    except (OSError, ValueError):
        prev = {}
    from dvw import Match
    # stime scritte dal 2026-10-25: abbinate per ordine dell'attacco (o free ball) e codice, non per numero di riga.
    # Con il numero di riga, righe inserite nel file (muri, alzate) e spostamenti in blocco dei tempi facevano
    # sembrare "corretti a mano" tempi mai toccati (AQ26 – PAL27: 28 attacchi tenuti con il tempo dello scout).
    # solo le stime di attacchi/free ball (evita collisioni su `n` con le battute S)
    per_n = {v["n"]: v for v in prev.values() if "n" in v and len(str(v.get("codice", ""))) >= 4 and str(v["codice"])[3] in "AF"}
    keep = {}
    af = [t for ra in Match(out).rallies for t in ra.touches if t.skill in "AF"]
    for n, t in enumerate(af):
        if t.video_time is None:
            continue
        k = str(t.row.index)
        if per_n:
            v = per_n.get(n)
            written = v.get("scritto") if v and v.get("codice") == t.row.code[:4] else None
        else:
            written = prev.get(k, {}).get("scritto")
        if rev.get(k) == "ok" or (written is not None and written != t.video_time):
            keep[t.row.index] = t.video_time
    return keep


def _modello_battute():
    import battute
    model = battute.carica_modello()
    if model is None:
        print("  rilevatore delle battute assente: addestramento sulle partite di addestramento…", flush=True)
        battute.addestra([n for n in training_matches() if ready(n)], partita_verita, log=lambda s: print(s, flush=True))
        model = battute.carica_modello()
    return model


def riallinea_battute(p, info, forza=False):
    """Scout con la battuta non allineata (ricezione lontana dalla battuta in più del 20% degli scambi, scout con
    poche battute viste nel video dal controllo dell'Automatico (`forza`), oppure riallineamento forzato per la
    partita): le battute si cercano nel video (battute.py), S e R prendono il secondo del colpo e gli attacchi
    partono da lì. Restituisce il numero di battute spostate."""
    import battute
    q = battute.quota_non_allineate(p.m)
    # impostazione della partita (partite.json → "battute"): None = automatico, True = sempre, False = mai
    scelta = partite()[p.name].get("battute")
    if scelta is False:
        if q > battute.QUOTA_NON_ALLINEATE:
            print(f"  battute non allineate ({q:.0%}) ma riallineamento disattivato per questa partita", flush=True)
        return 0
    if scelta is not True and not forza and q <= battute.QUOTA_NON_ALLINEATE:
        return 0
    model = _modello_battute()
    if forza:
        print("  ricerca di tutte le battute nel video…", flush=True)
    else:
        print(f"  riallineamento delle battute ({q:.0%} delle ricezioni a più di 1 s dalla battuta): "
              f"ricerca delle battute nel video…", flush=True)
    rs = [ra for ra in p.m.rallies if ra.serve and ra.serve.video_time is not None]
    trovate = battute.riallinea(p, model)
    if not trovate:
        return 0
    mosse = 0
    for n, ra in enumerate(rs):
        s = ra.serve
        if s.row.index not in trovate:
            continue
        t, sc = trovate[s.row.index]
        nuovo = max(0, int(np.floor(t)))
        info[s.row.index] = dict(stima=round(t, 2), scritto=nuovo, n=n, codice=s.row.code[:4],
                                 punteggio=round(sc, 2), livello=battute.livello(sc), scout=s.video_time)
        mosse += nuovo != s.video_time
        p.m.set_video_time(s, nuovo)
        r = next((x for x in ra.touches if x.skill == "R"), None)
        if r is not None:
            p.m.set_video_time(r, nuovo)
    p.near_team = p._near_team_per_set()          # i lati si ricavano dalle battute: rifatti con quelle nuove
    if not getattr(p, "cambio_campo", True):
        team = "*" if sum(p._side_score.values()) > 0 else "a"
        p.near_team = {s: team for s in p.near_team}
    p.clock = {}                                  # l'orologio dello scout non vale
    liv = [v["livello"] for v in info.values()]
    print(f"  {mosse} battute spostate su {len(rs)} (stima alta {liv.count('alta')}, media {liv.count('media')}, "
          f"bassa {liv.count('bassa')})", flush=True)
    return mosse


def controlla_battute(p, info):
    """Automatico (2026-11-27): ogni battuta dello scout si controlla nel video (battute.controlla), dopo la
    correzione dei lati. Se il colpo si vede nel punto scritto in meno di QUOTA_TORNANO_MIN delle battute lo scout
    è rotto → ricerca di tutte le battute (riallinea_battute); altrimenti si spostano solo le battute che il
    controllo trova sicure altrove (S e R), registrate nel .stime.json per il confronto A/B del Post-scout.
    Restituisce (battute spostate, ricerca completa sì/no)."""
    import battute
    if partite()[p.name].get("battute") is not None:
        return 0, False
    model = _modello_battute()
    lead = max(0.0, stima_anticipo_battuta(p) - 3.0)
    print("  controllo delle battute dello scout nel video…", flush=True)
    res = battute.controlla(p, model, lead, log=lambda s: print(s, flush=True))
    print(f"  battute viste nel punto scritto: {res['quota']:.0%} su {res['n']}", flush=True)
    if res["quota"] < battute.QUOTA_TORNANO_MIN:
        print("  scout non allineato al video", flush=True)
        return riallinea_battute(p, info, forza=True), True
    rs = [ra for ra in p.m.rallies if ra.serve and ra.serve.video_time is not None]
    mosse = 0
    for n, ra in enumerate(rs):
        s = ra.serve
        if s.row.index not in res["spostate"]:
            continue
        t, sc = res["spostate"][s.row.index]
        nuovo = int(np.floor(t - lead))
        info[s.row.index] = dict(stima=round(t - lead, 2), scritto=nuovo, n=n, codice=s.row.code[:4],
                                 punteggio=round(sc, 2), livello=battute.livello(sc), scout=s.video_time)
        mosse += nuovo != s.video_time
        p.m.set_video_time(s, nuovo)
        r = next((x for x in ra.touches if x.skill == "R"), None)
        if r is not None:
            p.m.set_video_time(r, nuovo)
    print(f"  {mosse} battute spostate su {len(rs)}" if mosse else "  nessuna battuta da spostare", flush=True)
    return mosse, False


def allinea_altre_righe(m):
    """Dopo il riallineamento delle battute: le righe che il motore non stima hanno ancora i tempi dello scout del
    collega (PAP-CUS: 50 scambi su 169 fuori ordine). Codici senza stima (muro o difesa prima di ogni attacco) e righe
    $$& = ultimo codice dello scambio; punto, rotazione, cambi e time-out = ultimo codice + 3 s (come il fine azione
    dello Smart Time), mai dopo la battuta seguente; righe prima della prima battuta = quella battuta."""
    righe = m.rows
    battute_t = [(r.index, r.video_time) for r in righe if len(r.code) > 3 and r.code[1:3].isdigit()
                 and r.code[3] == "S" and r.video_time is not None]
    ultimo, nb = None, 0
    for r in righe:
        if r.video_time is None or not r.code:
            continue
        while nb < len(battute_t) and battute_t[nb][0] <= r.index:
            nb += 1
        prossima = battute_t[nb][1] if nb < len(battute_t) else None
        tocco = len(r.code) > 3 and r.code[1:3].isdigit() and r.code[3] in "SREAFBD"
        if tocco:
            if r.code[3] in "SREAF" or ultimo is None:
                ultimo = r.video_time if ultimo is None or r.code[3] == "S" else max(ultimo, r.video_time)
                continue
            t = ultimo                                  # B/D senza attacco stimato prima
        elif "$$&" in r.code:
            t = ultimo
        else:
            t = (ultimo + 3) if ultimo is not None else prossima
            if prossima is not None and t is not None:
                t = min(t, prossima)
        if t is not None and t != r.video_time:
            m.set_video_time(r, t)


def mancanti_path(name):
    """<sync>.mancanti.json nella cartella .spikelabs: scambi con un probabile attacco non scritto."""
    return percorsi.accessorio(os.path.splitext(output_path(name))[0] + ".mancanti.json", crea=True)


def cerca_mancanti(p, model, rs, log=None):
    """Scambi in cui un'azione in più spiega il video meglio delle azioni scritte (guadagno ≥ SOGLIA_MANCANTE).
    set e punteggio prima dello scambio servono al Post-scout per ritrovare lo scambio nel file corretto; naf = A e F
    scritti (se nel file aperto sono di più, l'attacco è già stato aggiunto)."""
    out, pt = [], {}
    for k, ra in enumerate(rs):
        prima = pt.get(ra.set, (0, 0))
        if ra.score:
            pt[ra.set] = ra.score
        r = attacco_mancante(p, ra, model)
        if r and r[0] >= SOGLIA_MANCANTE:
            out.append(dict(set=ra.set, pt=f"{prima[0]}-{prima[1]}", t=round(r[1], 1), team=r[2], gain=round(r[0], 2),
                            naf=len(rally_actions(ra))))
        if log and ((k + 1) % 20 == 0 or k + 1 == len(rs)):
            log(f"  attacchi non scritti: {k + 1}/{len(rs)} scambi")
    return out


def sincronizza(name, solo_mancanti=False):
    t0 = time.time()
    print("  caricamento modello e dati della partita…", flush=True)
    import lightgbm as lgb
    booster = lgb.Booster(model_file=MODEL_TXT)
    model = lambda X: booster.predict(np.asarray(X), raw_score=True)
    p = Partita(name)
    info = {}
    battute_mosse = riallinea_battute(p, info)
    # con le battute ritrovate nel video i tempi dello scout non valgono: il controllo dei lati (che li usa) si salta
    if not battute_mosse:
        print("  controllo dei lati del campo…", flush=True)
    for g, meglio, salto in ([] if battute_mosse else correggi_lati(p, model)):
        print(f"  lati del campo invertiti nei set {g}: il modello riconosce meglio le azioni così "
              f"({meglio:.0%} delle azioni, +{salto:.2f})", flush=True)
    mosse_controllo = 0
    if not battute_mosse:
        # Automatico: controllo di ogni battuta nel video (lati già corretti); scout rotto → ricerca completa
        mosse_controllo, completa = controlla_battute(p, info)
        if completa:
            battute_mosse = mosse_controllo
    m = p.m
    changed = 0
    rs = [ra for ra in m.rallies if ra.serve and ra.serve.video_time is not None]
    keep = correzioni_utente(name)
    if keep:
        print(f"  tengo {len(keep)} tempi controllati o corretti a mano in DV4 Studio", flush=True)
    print(f"  primo attacco di solito {stima_anticipo_battuta(p, model):.1f} s dopo la S", flush=True)
    ordine = {t.row.index: n for n, t in enumerate(t for ra in m.rallies for t in ra.touches if t.skill in "AF")}
    if solo_mancanti:
        manc = cerca_mancanti(p, model, rs, lambda s: print(s, flush=True))
        with open(mancanti_path(name), "w", encoding="utf-8") as f:
            json.dump({"creato": datetime.datetime.now().isoformat(timespec="minutes"), "soglia": SOGLIA_MANCANTE,
                       "scambi": manc}, f)
        print(f"scritto {mancanti_path(name)} ({len(manc)} scambi, {time.time() - t0:.1f} s)", flush=True)
        return
    ultimo_log = 0.0
    for k, ra in enumerate(rs):
        acts = rally_actions(ra)
        if not acts:
            continue
        pred = place(p, ra, model)
        times = {id(a): int(np.floor(t - (ANTICIPO_PRIMA if i == 0 else ANTICIPO_SEGUENTI)))
                 for i, (a, t) in enumerate(zip(acts, pred))}
        for a in acts:
            if a.row.index in keep:
                times[id(a)] = keep[a.row.index]
        for a, t in zip(acts, pred):
            info[a.row.index] = dict(stima=round(float(t), 2), scritto=times[id(a)],
                                      n=ordine.get(a.row.index), codice=a.row.code[:4],
                                      **sicurezza(p, ra, a, t, model, first=a is acts[0]))
        last_attack = None
        for i, t in enumerate(ra.touches):
            if t.skill in "AF":
                m.set_video_time(t, times[id(t)])
                last_attack = times[id(t)]
                changed += 1
            elif t.skill == "E":
                nxt = next((u for u in ra.touches[i + 1:] if u.skill in "AF"), None)
                if nxt is not None:
                    m.set_video_time(t, times[id(nxt)] - 1)
                    changed += 1
            elif t.skill in "BD" and last_attack is not None:
                m.set_video_time(t, last_attack)
                changed += 1
        now = time.time()
        if (k + 1) % 10 == 0 or k + 1 == len(rs) or now - ultimo_log >= 0.4:
            ultimo_log = now
            print(f"  {k + 1}/{len(rs)} scambi ({now - t0:.0f} s)", flush=True)
    if battute_mosse or mosse_controllo:
        allinea_altre_righe(m)
    print("  salvataggio file sync…", flush=True)
    out = output_path(name)
    m.save(out)
    # per DV4 Studio: quanto è sicura ogni stima (riga del file → dati), per controllare prima le dubbie
    def _scrivi_json_atomico(p_dest, obj):
        tmp_p = p_dest + ".tmp"
        with open(tmp_p, "w", encoding="utf-8") as f:
            json.dump(obj, f)
        os.replace(tmp_p, p_dest)
    _scrivi_json_atomico(percorsi.accessorio(os.path.splitext(out)[0] + ".stime.json", crea=True),
                         {"creato": datetime.datetime.now().isoformat(timespec="minutes"), "righe": info})
    # scambi con un probabile attacco non scritto (Post-scout, filtro "Possibili attacchi mancanti")
    manc = cerca_mancanti(p, model, rs, lambda s: print(s, flush=True))
    _scrivi_json_atomico(mancanti_path(name),
                         {"creato": datetime.datetime.now().isoformat(timespec="minutes"), "soglia": SOGLIA_MANCANTE,
                          "scambi": manc})
    print(f"scritto {out} ({changed} tempi aggiornati, {len(manc)} scambi con un possibile attacco non scritto, "
          f"{time.time() - t0:.1f} s)", flush=True)


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("partita", nargs="?")
    ap.add_argument("--addestra", action="store_true")
    ap.add_argument("--mancanti", action="store_true", help="solo la ricerca degli attacchi non scritti")
    a = ap.parse_args()
    if a.addestra:
        addestra()
    if a.partita:
        sincronizza(a.partita, solo_mancanti=a.mancanti)
