"""Battute ritrovate nel video, per gli scout con la S non allineata (2026-11-16).

Caso: scout dei colleghi in cui i timecode sono scritti a mano senza guardare il video (PAP-CUS: ricezione
3-30 s dopo la battuta in 70 scambi su 145, e anche dove S e R hanno lo stesso secondo la battuta vera è
lontana: S 358 / R 360, battuta vera a ~397 s). Il motore piazzava gli attacchi partendo dalla S scritta,
quindi 52 primi attacchi su 138 finivano prima della ricezione.

    rilevatore    LightGBM per istante "adesso c'è il colpo di battuta", con le stesse caratteristiche del
                  modello degli attacchi (Partita.features), addestrato sulle partite di addestramento usando
                  solo le battute con la ricezione nello stesso secondo (S + anticipo della partita).
    riallinea     una battuta per scambio, in ordine, lungo tutto il video: programmazione dinamica sul
                  punteggio del rilevatore (massimo delle due squadre, così un lato del campo sbagliato non
                  conta), con distanza minima fra due battute e un'attrazione debole verso il tempo scritto.
"""
import os

import numpy as np

from verita import HERE

MODEL_TXT = os.path.join(HERE, "modelli", "battute_lgbm.txt")
STEP = 0.2
QUOTA_NON_ALLINEATE = 0.2      # oltre il 20% di ricezioni a più di 1 s dalla battuta = scout da riallineare
SIGMA_SCRITTO = float(os.environ.get("BATT_SIGMA", "2000"))   # s: il tempo scritto attira poco (PAP-CUS: set 1 scritto da 2 a 2785 s, set 2 da 1829)


def _ricezione(ra):
    return next((t for t in ra.touches if t.skill == "R"), None)


def quota_non_allineate(m):
    """Quota di scambi con la ricezione a più di 1 s dalla battuta (fra quelli con ricezione e tempi)."""
    n = k = 0
    for ra in m.rallies:
        r = _ricezione(ra)
        if ra.serve and r and ra.serve.video_time is not None and r.video_time is not None:
            n += 1
            k += abs(r.video_time - ra.serve.video_time) > 1
    return k / n if n else 0.0


def non_allineate(m):
    return quota_non_allineate(m) > QUOTA_NON_ALLINEATE


# ------------------------------------------------------------------ rilevatore
def esempi(p, rng=None):
    from azioni import stima_anticipo_battuta
    rng = rng or np.random.default_rng(0)
    lead = max(0.0, stima_anticipo_battuta(p) - 3.0)
    rs = [ra for ra in p.m.rallies if ra.serve and ra.serve.video_time is not None]
    if not rs:
        return np.zeros((0, 1), np.float32), np.zeros(0, bool)
    serves = [(ra.serve.video_time + lead, ra.serve.team, p.side_key(ra)) for ra in rs]
    st = np.array([s[0] for s in serves])

    def buona(ra):
        r = _ricezione(ra)
        return r is None or r.video_time is None or abs(r.video_time - ra.serve.video_time) <= 1
    ok = np.array([buona(ra) for ra in rs])
    ts = set()
    for s, b in zip(st, ok):
        if b:
            ts.update(np.round(np.arange(s - 6, s + 6, STEP), 1))
    for t in np.arange(max(0, st.min() - 30), st.max() + 20, 0.4):
        if rng.random() < 0.3:
            ts.add(round(float(t), 1))
    X, y = [], []
    for t in sorted(ts):
        if np.any((~ok) & (np.abs(st - t) < 15)):
            continue
        k = max(0, np.searchsorted(st, t, side="right") - 1)
        side = serves[k][2]
        for team in "*a":
            y.append(any(s[1] == team and s[0] - 0.2 <= t < s[0] + 0.8 for s in serves[max(0, k - 1):k + 2]))
            X.append(p.features(t, team, side))
    return np.array(X, np.float32), np.array(y)


def addestra(partite_pronte, carica_partita, log=print):
    import lightgbm as lgb
    X, y = [], []
    for n in partite_pronte:
        Xi, yi = esempi(carica_partita(n))
        if len(yi):
            X.append(Xi)
            y.append(yi)
            log(f"  battute {n}: {int(yi.sum())} istanti positivi su {len(yi)}")
    model = lgb.LGBMClassifier(n_estimators=400, learning_rate=0.05, num_leaves=31, min_child_samples=40,
                               subsample=0.8, subsample_freq=1, colsample_bytree=0.7, reg_lambda=1.0,
                               is_unbalance=True, verbose=-1)
    model.fit(np.vstack(X), np.concatenate(y))
    os.makedirs(os.path.dirname(MODEL_TXT), exist_ok=True)
    model.booster_.save_model(MODEL_TXT)
    log(f"scritto {MODEL_TXT}")


def carica_modello():
    import lightgbm as lgb
    if not os.path.exists(MODEL_TXT):
        return None
    b = lgb.Booster(model_file=MODEL_TXT)
    return lambda X: b.predict(np.asarray(X), raw_score=True)


# ------------------------------------------------------------------ riallineamento
def punteggi(p, model, rs, fine, log=None):
    """Punteggio "colpo di battuta" ogni 0,2 s su tutto il video, separato per lato: battuta dalla metà vicina
    alla telecamera (vicino) o da quella lontana (lontano). Il lato di ogni set lo sceglie poi riallinea."""
    grid = np.arange(0.0, fine, STEP)
    salva = p.near_team
    p.near_team = {0: "*"}
    try:
        out = []
        for idx_t, team in enumerate("*a", 1):        # "*" con set 0 = senza specchio = metà vicina
            if log:
                log(f"  ricerca battute nel video ({idx_t}/2)…")
            chunks = [model(p.features_batch(grid[i:i + 5000], team, 0)) for i in range(0, len(grid), 5000)]
            out.append(np.concatenate(chunks) if chunks else np.zeros(0))
    finally:
        p.near_team = salva
    return grid, out[0], out[1]


PAUSA_SET = 15.0               # s: fra due set; i video a volte sono tagliati nell'intervallo (Lamezia 21 s, Ciclope 59 s)
W_GAP = float(os.environ.get("BATT_WGAP", "1.0"))
W_EM = float(os.environ.get("BATT_WEM", "1.0"))
SD_CORTO = float(os.environ.get("BATT_SDC", "12.0"))


def _attese(ra):
    """Distanza dalla battuta dello scambio alla battuta seguente (stesso set), dal numero di attacchi e free ball.
    Misurata sulle 20 partite di addestramento (2026-11-16): 0 attacchi p1 16 s, mediana 24; 1 → 21/30; 2 → 24/35;
    3 → 29/40; 4 → 32/46; 5 → 35/52; 6+ → 43/60. Minimo rigido largo (10 + 3·n): con 15 + 4·n l'1% degli scambi
    veri restava fuori e tutta la serie dopo slittava di un minuto o più (jon_tie). Mediana = 24 + 6·n."""
    n = min(sum(1 for t in ra.touches if t.skill in "AF"), 6)
    return 10.0 + 3.0 * n, 24.0 + 6.0 * n


def candidati(grid, sc, soglia=-1.0, sopp=2.0):
    """Massimi locali del punteggio (uno ogni 2 s)."""
    keep = []
    for i in np.argsort(-sc):
        if sc[i] < soglia:
            break
        if all(abs(grid[i] - grid[j]) > sopp for j in keep[-400:]) and all(abs(grid[i] - grid[j]) > sopp for j in keep):
            keep.append(i)
    return np.array(sorted(keep))


def riallinea(p, model, log=print):
    """Istante del colpo di battuta di ogni scambio: {indice di riga della S: (secondi, punteggio)}.

    Programmazione dinamica sui candidati del rilevatore, una battuta per scambio e in ordine: punteggio del
    rilevatore + distanza dalla battuta prima (minimo rigido, attesa morbida dal numero di attacchi; al cambio di
    set almeno l'intervallo) + attrazione debole verso il tempo scritto."""
    rs = [ra for ra in p.m.rallies if ra.serve and ra.serve.video_time is not None]
    if not rs:
        return {}
    fine = float(min(p.pt[-1], max(t.video_time for ra in rs for t in ra.touches if t.video_time is not None) + 120))
    grid, vic, lon = punteggi(p, model, rs, fine, log=log)
    sc = np.maximum(vic, lon)
    ci = candidati(grid, sc)
    T = grid[ci]
    V, L = W_EM * vic[ci], W_EM * lon[ci]
    C, K = len(T), len(rs)
    # emissione per scambio e orientamento (o = 0: casa nella metà vicina, o = 1: ospite vicina)
    def em(ra, o):
        vicina = (ra.serve.team == "*") == (o == 0)
        return V if vicina else L
    scritto = np.array([ra.serve.video_time for ra in rs], float)
    G = T[None, :] - T[:, None]                     # G[i, j] = da candidato i a candidato j
    best = np.full((K, 2, C), -1e18)
    back = np.zeros((K, 2, C), np.int64)            # indice nello stato appiattito (o·C + i)
    for o in (0, 1):
        best[0, o] = em(rs[0], o) - 0.5 * ((T - scritto[0]) / SIGMA_SCRITTO) ** 2
    for k in range(1, K):
        a, b = rs[k - 1], rs[k]
        if a.set != b.set:
            tr = np.where(G >= PAUSA_SET, 0.0, -1e18)
        else:
            mn, med = _attese(a)
            tr = np.where(G < mn, -1e18,
                          np.where(G < med, -0.5 * ((G - med) / SD_CORTO) ** 2, -0.5 * ((G - med) / 60.0) ** 2) * W_GAP)
        cambio = p.side_key(a) != p.side_key(b)     # il lato può cambiare solo fra set (o a 8 punti nel 5°)
        for o in (0, 1):
            fonti = [o, 1 - o] if cambio else [o]
            tot = np.vstack([best[k - 1, f][:, None] + tr for f in fonti])      # (len(fonti)·C, C)
            arg = np.argmax(tot, axis=0)
            f_idx = np.array(fonti)[arg // C]
            back[k, o] = f_idx * C + (arg % C)
            best[k, o] = tot[arg, np.arange(C)] + em(b, o) - 0.5 * ((T - scritto[k]) / SIGMA_SCRITTO) ** 2
    st = int(np.argmax(best[-1].ravel()))
    path = [st]
    for k in range(K - 1, 0, -1):
        st = int(back[k, st // C, st % C])
        path.append(st)
    path = path[::-1]
    out = {}
    for ra, st in zip(rs, path):
        o, j = st // C, st % C
        out[ra.serve.row.index] = (float(T[j]), float(em(ra, o)[j] / W_EM))
    return out


def livello(score):
    return "alta" if score >= 2.5 else "media" if score >= 1.0 else "bassa"
