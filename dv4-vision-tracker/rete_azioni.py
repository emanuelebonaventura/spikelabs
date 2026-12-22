"""Reti temporali dei tempi degli attacchi, accanto a LightGBM.

LightGBM guarda un istante alla volta (con qualche decimo di contesto); la rete legge tutto lo scambio in sequenza. Da
sole le due reti non fanno meglio, ma sbagliano in punti diversi: `azioni.tempi_probabili` somma i punteggi
(PESO_ALBERI, PESO_RETI). Due reti uguali, addestrate con due obiettivi:
  istanti    ogni istante è o non è un'azione di quella squadra
  sequenza   verosimiglianza dei tempi veri fra tutti i modi di piazzare le azioni dello scambio (gli stessi intervalli
             di tempi_probabili)

L'uso è in numpy (modelli/azioni_reti.npz): nessun pacchetto in più. L'addestramento vuole torch, che c'è solo nel venv
di sviluppo (dv4-vision-tracker/.venv); il riaddestramento da SpikeLabs rifà LightGBM e lascia le reti come sono.

  .venv/Scripts/python.exe rete_azioni.py --addestra    circa 2 minuti
  .venv/Scripts/python.exe rete_azioni.py --misura      6 gruppi di partite, ognuno previsto senza averlo visto (~5 minuti)
"""
import argparse
import datetime
import json
import os
import pickle
import shutil
import sys
import tempfile
import time

import numpy as np

from verita import HERE, partite

PESI = os.path.join(HERE, "modelli", "azioni_reti.npz")
DILATAZIONI = (1, 2, 4, 8, 16)               # con il passo di 0,2 s: ogni istante vede circa ±6 s
CANALI = 96
GRUPPI = 8                                   # GroupNorm
BATTE_PRIMA = 10.0                           # scala del tempo trascorso dalla battuta (ultimo ingresso)


# ------------------------------------------------------------------ uso (numpy)
def _gelu(x):
    from scipy.special import erf
    return 0.5 * x * (1.0 + erf(x / np.sqrt(2.0)))


def _conv(x, w, b, d):
    """Convoluzione 1D con dilatazione e bordi a zero: x (canali, tempo), w (uscite, ingressi, k)."""
    k = w.shape[2]
    m = d * (k - 1) // 2
    X = np.pad(x, ((0, 0), (m, m)))
    out = b[:, None] + 0.0
    for i in range(k):
        out = out + w[:, :, i] @ X[:, i * d:i * d + x.shape[1]]
    return out


def _norma(x, w, b):
    g = x.reshape(GRUPPI, -1)
    g = (g - g.mean(1, keepdims=True)) / np.sqrt(g.var(1, keepdims=True) + 1e-5)
    return g.reshape(x.shape) * w[:, None] + b[:, None]


def calcola(P, X, dalla_battuta):
    """Punteggio per istante di una rete; X = features_batch sulla griglia dello scambio."""
    x = np.clip((np.nan_to_num(np.asarray(X, np.float32)) - P["mu"]) / P["sd"], -5, 5).T
    x = np.vstack([x, (np.asarray(dalla_battuta, np.float32) / BATTE_PRIMA)[None]])
    h = _conv(x, P["inp.weight"], P["inp.bias"], 1)
    for i, d in enumerate(DILATAZIONI):
        h = h + _gelu(_norma(_conv(h, P[f"b.{i}.weight"], P[f"b.{i}.bias"], d), P[f"n.{i}.weight"], P[f"n.{i}.bias"]))
    return _conv(_gelu(h), P["o.weight"], P["o.bias"], 1)[0]


def funzione(reti):
    return lambda X, dalla_battuta: sum(calcola(P, X, dalla_battuta) for P in reti)


def carica(n_features=None):
    """Somma delle due reti come funzione (X, secondi dalla battuta), oppure None (file assente o altre feature)."""
    if not os.path.exists(PESI):
        return None
    with np.load(PESI) as z:
        reti = [{k.split("/", 1)[1]: z[k] for k in z.files if k.startswith(n + "/")} for n in ("istanti", "sequenza")]
    if n_features is not None and len(reti[0]["mu"]) != n_features:
        return None
    return funzione(reti)


# ------------------------------------------------------------------ esempi
def partite_vere():
    """Partite di addestramento, più quelle con il Post-scout chiuso (tempi confermati) non ancora aggiunte."""
    import percorsi
    import sincronizza
    out = [n for n in sincronizza.training_matches() if sincronizza.ready(n)]
    for n, i in partite().items():
        if n in out or not isinstance(i, dict) or not i.get("dvw"):
            continue
        cor = os.path.splitext(i["dvw"])[0] + " - corretto.dvw"
        try:
            with open(percorsi.accessorio(os.path.splitext(cor)[0] + ".correzione.json"), encoding="utf-8") as f:
                chiuso = json.load(f).get("fine")
        except (OSError, ValueError):
            continue
        if chiuso and os.path.exists(cor) and sincronizza.ready(n):
            out.append(n)
    return out


def _verita(n):
    """(dvw, set, squadre, scambi) con i tempi veri; per una partita non ancora di addestramento gli scambi con ogni
    attacco confermato nel registro."""
    import percorsi
    from dvw import Match
    i = partite()[n]
    if i.get("addestramento", True) and i.get("alzate_vere"):
        sc = i.get("scambi_verita")
        return i.get("dvw_verita") or i["dvw"], i["alzate_vere"], i.get("squadre_verita", "*a"), None if sc is None else {tuple(x) for x in sc}
    cor = os.path.splitext(i["dvw"])[0] + " - corretto.dvw"
    with open(percorsi.accessorio(os.path.splitext(cor)[0] + ".correzione.json"), encoding="utf-8") as f:
        reg = json.load(f)["A"]
    si, no, k = set(), set(), 0
    for ra in Match(cor).rallies:
        if ra.set:
            si.add((ra.set, ra.number))
        for t in ra.touches:
            if t.skill == "A":
                if (reg.get(str(k)) or {}).get("t") not in ("c", "a"):
                    no.add((ra.set, ra.number))
                k += 1
    return cor, sorted({s for s, _ in si}), "*a", si - no


def partita(n):
    """Partita con i tempi veri, i lati corretti e l'attesa del primo attacco: come in sincronizza."""
    import azioni
    import sincronizza
    from dvw import Match
    dvw, sets, squadre, scambi = _verita(n)
    p = azioni.Partita(n)
    p.m = Match(dvw)
    azioni.correggi_lati(p, sincronizza.modello_attuale())
    azioni.stima_anticipo_battuta(p, sets=sets)
    rs = []
    for ra in p.m.rallies:
        if ra.set not in sets or not ra.serve or ra.serve.video_time is None:
            continue
        if scambi is not None and (ra.set, ra.number) not in scambi:
            continue
        a = azioni.rally_actions(ra)
        if a and all(t.video_time is not None for t in a):
            rs.append(ra)
    return p, rs, squadre, sets, scambi


def _prepara(n):
    """Per ogni scambio: feature per squadra sulla griglia, sequenza delle azioni, tempi veri, intervalli attesi."""
    import azioni
    p, rs, squadre, sets, scambi = partita(n)
    out = []
    for ra in rs:
        grid, seq, tr, primo = azioni.griglia(p, ra)
        s = ra.serve.video_time
        squad = sorted({a.team for a, _ in seq})
        vero = [None if h or a.team not in squadre or not grid[0] <= a.video_time + 1e-6 < grid[-1] - 1 else a.video_time
                for a, h in seq]
        out.append(dict(X=[p.features_batch(grid, t, p.side_key(ra)).astype(np.float32) for t in squad], grid=grid - s,
                        squad=[squad.index(a.team) for a, _ in seq], vero=[None if v is None else v - s for v in vero],
                        incerta=[any(a.team == t and not h and v is None for (a, h), v in zip(seq, vero)) for t in squad],
                        tr=tr, primo=primo))
    X, y, _ = azioni.build(p, sets, squadre, scambi)
    return n, out, X.astype(np.float32), y


# ------------------------------------------------------------------ addestramento (torch)
def _torch_rete(d):
    import torch
    from torch import nn

    class Rete(nn.Module):
        def __init__(self):
            super().__init__()
            self.inp = nn.Conv1d(d + 1, CANALI, 1)
            self.b = nn.ModuleList([nn.Conv1d(CANALI, CANALI, 3, padding=k, dilation=k) for k in DILATAZIONI])
            self.n = nn.ModuleList([nn.GroupNorm(GRUPPI, CANALI) for _ in DILATAZIONI])
            self.o = nn.Conv1d(CANALI, 1, 1)
            self.di, self.dr = nn.Dropout(0.15), nn.Dropout(0.3)

        def forward(self, x):
            x = self.inp(self.di(x))
            for c, n in zip(self.b, self.n):
                x = x + self.dr(torch.nn.functional.gelu(n(c(x))))
            return self.o(torch.nn.functional.gelu(x))[:, 0]
    return Rete()


def _perdita_istanti(H, B, dove):
    import torch
    M = H.shape[1]
    Y, W = np.zeros((len(dove), M), np.float32), np.zeros((len(dove), M), np.float32)
    for r, (i, t) in enumerate(dove):
        s = B[i]
        if s["incerta"][t]:                                     # tempi di questa squadra non verificati
            continue
        g = s["grid"]
        W[r, :len(g)] = 1
        tempi = [v for v, q in zip(s["vero"], s["squad"]) if q == t and v is not None]
        for v in tempi:                                         # ±1,5 s attorno non dicono niente
            W[r, :len(g)][(g > v - 1.5) & (g < v + 2.5)] = 0
        for v in tempi:
            si = (g >= v - 1e-6) & (g < v + 1 - 1e-6)
            Y[r, :len(g)][si] = W[r, :len(g)][si] = 1
    W = torch.from_numpy(W)
    e = torch.nn.functional.binary_cross_entropy_with_logits(H, torch.from_numpy(Y), reduction="none", pos_weight=torch.tensor(8.0))
    return (e * W).sum() / W.sum().clamp(min=1)


def _perdita_sequenza(H, B, dove):
    import torch
    M, n, no = H.shape[1], len(B), torch.tensor(-1e4)
    riga = {x: r for r, x in enumerate(dove)}
    K = max(len(s["squad"]) for s in B)
    D = torch.arange(M) * 0.2
    G = (D[None] - D[:, None])[None]
    fermo = torch.eye(M)[None].log().clamp(min=-1e4)             # scambio finito prima: niente si muove
    dentro = torch.tensor(np.array([np.arange(M) < len(s["grid"]) for s in B]))
    primo = torch.full((n, M), -1e4)
    for i, s in enumerate(B):
        primo[i, :len(s["grid"])] = torch.from_numpy(s["primo"].astype(np.float32))
    em, veri, tr = [], [], []
    for k in range(K):
        c = [k < len(s["squad"]) for s in B]
        em.append(H[[riga[(i, s["squad"][k] if c[i] else 0)] for i, s in enumerate(B)]] * torch.tensor(c)[:, None])
        v = np.ones((n, M), bool)
        for i, s in enumerate(B):
            if c[i] and s["vero"][k] is not None:
                g = s["grid"]
                v[i] = False
                v[i, :len(g)] = (g >= s["vero"][k] - 1e-6) & (g < s["vero"][k] + 1 - 1e-6)
        veri.append(torch.where(torch.from_numpy(v), 0.0, no))
        if k:
            q = torch.tensor([s["tr"][k - 1] if c[i] else (0, 1, 0) for i, s in enumerate(B)], dtype=torch.float32)[:, :, None, None]
            t = torch.where(G >= q[:, 2] - 1e-4, -0.5 * ((G - q[:, 0]) / q[:, 1]) ** 2 - torch.log(q[:, 1] / 1.6), no)
            tr.append(torch.where(torch.tensor(c)[:, None, None], t, fermo))

    def somma(solo_veri):
        h = primo + em[0] + (veri[0] if solo_veri else 0)
        for k in range(1, K):
            h = torch.logsumexp(h[:, :, None] + tr[k - 1], 1) + em[k] + (veri[k] if solo_veri else 0)
        return torch.logsumexp(torch.where(dentro, h, no), 1)
    return (somma(False) - somma(True)).clamp(max=12).mean() / 2 + 1e-3 * (H ** 2).mean()


def allena(S, obiettivo, thread=4, seme=1):
    """Pesi (dict di array) di una rete addestrata sugli scambi S."""
    import torch
    torch.set_num_threads(thread)
    torch.manual_seed(seme)
    rng = np.random.default_rng(seme)
    perdita, giri, lotto = (_perdita_istanti, 14, 21) if obiettivo == "istanti" else (_perdita_sequenza, 12, 24)
    S = [s for s in S if any(v is not None for v in s["vero"])]
    A = np.nan_to_num(np.vstack([x for s in S for x in s["X"]]))
    mu, sd = A.mean(0), A.std(0) + 1e-3
    m = _torch_rete(A.shape[1])
    del A
    o = torch.optim.AdamW(m.parameters(), 2e-3, weight_decay=0.05)
    passo = torch.optim.lr_scheduler.OneCycleLR(o, 4e-3, total_steps=giri * (len(S) // lotto + 1))
    for _ in range(giri):
        m.train()
        ordine = np.argsort([len(s["grid"]) + 100 * len(s["squad"]) + rng.uniform(0, 60) for s in S])
        lotti = [ordine[i:i + lotto] for i in range(0, len(ordine), lotto)]
        rng.shuffle(lotti)
        for b in lotti:
            B = [S[i] for i in b]
            dove = [(i, t) for i, s in enumerate(B) for t in range(len(s["X"]))]
            M = max(len(s["grid"]) for s in B)
            X = np.zeros((len(dove), len(mu) + 1, M), np.float32)
            for r, (i, t) in enumerate(dove):
                k = len(B[i]["grid"])
                X[r, :-1, :k] = np.clip((np.nan_to_num(B[i]["X"][t]) - mu) / sd, -5, 5).T
                X[r, -1, :k] = B[i]["grid"] / BATTE_PRIMA
            e = perdita(m(torch.from_numpy(X)), B, dove)
            o.zero_grad()
            e.backward()
            torch.nn.utils.clip_grad_norm_(m.parameters(), 1.0)
            o.step()
            passo.step()
    return {**{k: v.detach().numpy().copy() for k, v in m.state_dict().items()}, "mu": mu, "sd": sd}


def _dati(cartella):
    from concurrent.futures import ProcessPoolExecutor
    nomi, conta = partite_vere(), {}
    with ProcessPoolExecutor(6) as ex:
        for n, S, X, y in ex.map(_prepara, nomi):
            with open(os.path.join(cartella, n + ".pkl"), "wb") as f:
                pickle.dump((S, X, y), f)
            conta[n] = len(S)
    return nomi, conta


def _leggi(cartella, nomi):
    out = []
    for n in nomi:
        with open(os.path.join(cartella, n + ".pkl"), "rb") as f:
            out.append(pickle.load(f))
    return out


def _allena_su(t):
    cartella, nomi, obiettivo = t
    return allena([s for S, _, _ in _leggi(cartella, nomi) for s in S], obiettivo, thread=6)


def addestra():
    from concurrent.futures import ProcessPoolExecutor
    t0 = time.time()
    with tempfile.TemporaryDirectory() as d:
        nomi, conta = _dati(d)
        print(f"  {len(nomi)} partite, {sum(conta.values())} scambi ({time.time() - t0:.0f} s)", flush=True)
        ob = ("istanti", "sequenza")
        with ProcessPoolExecutor(2) as ex:
            reti = dict(zip(ob, ex.map(_allena_su, [(d, nomi, o) for o in ob])))
    if os.path.isfile(PESI):
        dst = PESI.replace(".npz", f".{datetime.date.today().isoformat()}.npz")
        if not os.path.exists(dst):
            shutil.copy2(PESI, dst)
    np.savez_compressed(PESI, partite=np.array(nomi), **{f"{o}/{k}": np.asarray(v, np.float32) for o in ob for k, v in reti[o].items()})
    print(f"scritto {PESI} ({time.time() - t0:.0f} s)", flush=True)


def _gruppo(t):
    """Modelli addestrati senza le partite `prova`, poi tempi_probabili su quelle: con gli alberi soli e con le reti."""
    import lightgbm as lgb

    import azioni
    cartella, nomi, prova = t
    D = _leggi(cartella, [n for n in nomi if n not in prova])
    S = [s for x in D for s in x[0]]
    alberi = lgb.LGBMClassifier(n_estimators=400, learning_rate=0.05, num_leaves=31, min_child_samples=40, subsample=0.8,
                                subsample_freq=1, colsample_bytree=0.7, reg_lambda=1.0, is_unbalance=True, verbose=-1, n_jobs=4,
                                random_state=42).fit(np.vstack([x[1] for x in D]), np.concatenate([x[2] for x in D]))
    del D
    reti = funzione([allena(S, o) for o in ("istanti", "sequenza")])
    model = lambda X: alberi.predict(np.asarray(X), raw_score=True)
    out = []
    for n in prova:
        p, rs, squadre, _, _ = partita(n)
        for ra in rs:
            a = azioni.rally_actions(ra)
            for i, (t1, x, y) in enumerate(zip(a, azioni.tempi_probabili(p, ra, model), azioni.tempi_probabili(p, ra, model, reti))):
                if t1.team in squadre:
                    out.append((n, i, x[0] - t1.video_time, x[1], y[0] - t1.video_time, y[1]))
    return out


def misura():
    from concurrent.futures import ProcessPoolExecutor

    import sincronizza
    t0 = time.time()
    with tempfile.TemporaryDirectory() as d:
        nomi, _ = _dati(d)
        with ProcessPoolExecutor(3) as ex:
            R = [r for g in ex.map(_gruppo, [(d, nomi, nomi[i::6]) for i in range(6)]) for r in g]
    print(f"{len(nomi)} partite, {len(R)} azioni ({time.time() - t0:.0f} s)")
    dopo = np.array([r[1] > 0 for r in R])
    for nome, i in (("alberi", 2), ("alberi + reti", 4)):
        d, q = np.array([r[i] for r in R]), np.array([r[i + 1] for r in R])
        riga = lambda d: (f"giusto {100 * np.isin(d, (0, -1)).mean():.1f}  esatto {100 * (d == 0).mean():.1f}  "
                          f"entro 1 s {100 * (abs(d) <= 1).mean():.1f}  da 2 s in su {100 * (abs(d) >= 2).mean():.1f}")
        print(f"{nome:14} {riga(d)}\n{'dopo il primo':>14} {riga(d[dopo])}")
        L = np.array([sincronizza.sicurezza(x, i == 4)["livello"] for x in q])
        for l in ("alta", "media", "bassa"):
            print(f"{l:>14} {100 * (L == l).mean():.1f}% delle azioni: {riga(d[L == l])}")


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8")
    ap = argparse.ArgumentParser()
    ap.add_argument("--addestra", action="store_true")
    ap.add_argument("--misura", action="store_true")
    a = ap.parse_args()
    if a.addestra:
        addestra()
    if a.misura:
        misura()
