"""Bozza di scout dal solo video: battute, punteggio e attacchi con la squadra, senza codici scritti.

    python bozza.py prepara <partita>                    # caratteristiche e candidati → dati/bozza_<partita>.npz (una volta)
    python bozza.py crea <partita> <dati.json> <uscita.json>

Serve l'analisi del video (persone, palla, segnali) e la calibrazione. Dati inseriti nella pagina /bozza:
    {"set": [{"ris": [25, 21], "punti": [{"t": 512.0, "casa": 8, "ospite": 5, "batte": "*"}]}], "cambio": true, "prima": "*"}
`punti` = battute indicate sul video con il loro punteggio: fissano la sequenza in quel punto.

Battute: rilevatore (bozza_battute), secondo giudizio sui candidati (bozza_battute2), programmazione dinamica con stato
(punti casa, punti ospite, chi batte): chi vince lo scambio batte il successivo, il set finisce al punteggio dato, chi
batte sta nella metà giusta, intervalli plausibili. Attacchi: rilevatore (bozza_attacchi), secondo giudizio
(bozza_attacchi2), sequenza con alternanza fra le squadre. Modelli addestrati da ricerca/bozza_addestra.py.
"""
import json
import os
import sys

os.environ.setdefault("OMP_NUM_THREADS", "2")
import numpy as np

import percorsi
from battute import candidati

HERE = os.path.dirname(os.path.abspath(__file__))
MODELLI = ("bozza_battute", "bozza_battute2", "bozza_attacchi", "bozza_attacchi2")
VICINI, PAUSA, SPERANZA, ECCEZIONE = 150, 12.0, -5.0, -6.0
SOGLIA_ATTACCHI = -0.5
ANTICIPO_S = 0.5                       # il colpo di battuta rispetto al timecode che lo scout mette alla S
PROVE, RUMORE = 8, 1.5                 # sicurezza: ricostruzioni ripetute con i punteggi disturbati
SQ = "*a"
NEG = -1e9


# ------------------------------------------------------------------ battute
FIN = [(-20, -12), (-12, -7), (-7, -4), (-4, -2), (-2, -0.7), (-0.7, 0.8), (0.8, 2), (2, 3.4), (3.4, 5), (5, 7), (7, 10), (10, 15), (15, 25)]


def caratteristiche(sc, G):
    t = np.arange(sc.shape[2]) * 0.2
    c = candidati(t, sc[0].max(0), soglia=-5.0, sopp=2.0)
    N = sc.shape[2]
    F = []
    for lato in (0, 1):
        f = [np.full(len(c), lato), sc[0, lato, c], sc[0, 1 - lato, c]]
        for k in (0, 1):
            for l in (lato, 1 - lato):
                v = sc[k, l]
                for a, b in FIN:
                    i = np.clip(c[:, None] + np.arange(int(a * 5), int(b * 5)), 0, N - 1)
                    f.append(v[i].max(1))
        d = np.diff(c, prepend=c[0] - 500, append=c[-1] + 500) * 0.2
        f += [d[:-1], d[1:]]
        F.append(np.column_stack([np.column_stack(f), np.asarray(G[lato])[c]]))
    return t[c], np.stack(F)


def log_intervallo(g):
    """Log della densità dell'intervallo fra due battute dello stesso set (mediana 27 s, coda lunga per tempi e cambi)."""
    x = np.log(np.minimum(np.maximum(g, 1e-3), 400.0) / 27.0)
    return np.where(g < 7.0, NEG, np.logaddexp(np.log(0.9) - 0.5 * (x / 0.38) ** 2, np.log(0.1) - 0.5 * ((x - 0.9) / 0.6) ** 2))


class Campo:
    def __init__(self, t, e):
        """t = secondi dei candidati, e[0]/e[1] = log-quota di una battuta dalla metà vicina / lontana."""
        self.t, self.e = t, e
        C = len(t)
        self.prec = np.arange(C)[:, None] - np.arange(1, VICINI + 1)[None, :]
        ok = self.prec >= 0
        self.prec = np.maximum(self.prec, 0)
        self.tr = np.where(ok, log_intervallo(self.t[:, None] - self.t[self.prec]), NEG)


    def set(self, entra, A, B, vicina, primo, quinto, cambio, fissi=None):
        """entra[c] = meglio prima della prima battuta in c. vicina = squadra (0/1) nella metà vicina all'inizio.
        Ritorna (fine[c], ricostruisci(c) → [(candidato, squadra)])."""
        N, C = A + B, len(self.t)
        def em(s, a, b):
            v = vicina if not (quinto and cambio and max(a, b) >= 8) else 1 - vicina
            return self.e[0] if s == v else self.e[1]
        al = np.full((A + 1, 2, C), NEG)
        for s in ((primo,) if primo is not None else (0, 1)):
            al[0, s] = entra + em(s, 0, 0)
        def vincola(k):                                   # battute confermate a mano: {scambio: (candidato, squadra[, punti casa])}
            if fissi and k in fissi:
                c, s, *pc = fissi[k]                       # pc = punti della casa, se noti
                v = al[pc[0] if pc else slice(None), s, c].copy()
                al[:] = NEG
                al[pc[0] if pc else slice(None), s, c] = v
        vincola(0)
        storia = []
        for k in range(N - 1):
            chi = al.argmax(1)
            be = np.take_along_axis(al, chi[:, None], 1)[:, 0]
            nu, da = np.full_like(al, NEG), np.zeros((A + 1, C), np.int32)
            for a in range(max(0, k - B), min(A, k) + 1):
                v = be[a][self.prec] + self.tr
                j = v.argmax(1)
                da[a] = self.prec[np.arange(C), j]
                p = v[np.arange(C), j]
                b = k - a
                if a + 1 <= A and not (a + 1 == A and A > B):
                    nu[a + 1, 0] = p + em(0, a + 1, b)
                if b + 1 <= B and not (b + 1 == B and B > A):
                    nu[a, 1] = np.maximum(nu[a, 1], p + em(1, a, b + 1))
            storia.append((chi, da))
            al = nu
            vincola(k + 1)
        a_fin = A - 1 if A > B else A
        fine = al[a_fin].max(0)
        def ricostruisci(c):
            a, s, out = a_fin, int(al[a_fin, :, c].argmax()), []
            out.append((c, s))
            for chi, da in reversed(storia):
                if s == 0:
                    a -= 1
                c = int(da[a, c]); s = int(chi[a, c])
                out.append((c, s))
            return out[::-1]
        return fine, ricostruisci


def risolvi(campo, finali, cambio=True, noto=None, fissi=None):
    """La sequenza di `sequenza_battute`, senza il punteggio."""
    return sequenza_battute(campo, finali, cambio, noto, fissi)[0]


def sequenza_battute(campo, finali, cambio=True, noto=None, fissi=None):
    """(sequenza, punteggio). finali = [(casa, ospite), ...]. noto = (squadra vicina all'inizio, prima battuta, vicina nel 5°, prima battuta
    nel 5°), None dove non si sa; fissi = {set da 0: {scambio: (candidato, squadra[, punti casa])}}. Ritorna per ogni set la lista
    (secondo, squadra 0/1) delle battute. Stato fra un set e l'altro = (squadra vicina, prima battuta): di solito si
    scambiano tutte e due, ma non sempre (ECCEZIONE)."""
    C = len(campo.t)
    noto, fissi = noto or (None,) * 4, fissi or {}
    G = campo.t[:, None] - campo.t[None, :]                 # pausa fra i set: di solito 1,5-5 minuti, più corta se il video è tagliato
    x = np.log(np.maximum(G, 1.0) / 150.0)
    pausa = np.where(G < PAUSA, NEG, -0.5 * (x / 0.6) ** 2)
    passi, prima = [], None                                  # per set: {(vicina, prima battuta): (fine, ricostruisci, da, stato prima)}
    for i, (A, B) in enumerate(finali):
        quinto, qui = i == 4, {}
        if prima is not None:
            usc = {}
            for st, (fine, *_) in prima.items():
                v = fine[None, :] + pausa
                j = v.argmax(1)
                usc[st] = (v[np.arange(C), j], j)
        for o in (0, 1):
            for f in (0, 1):
                n = (noto[0], noto[1]) if i == 0 else (noto[2], noto[3]) if quinto else (None, None)
                if (n[0] is not None and n[0] != o) or (n[1] is not None and n[1] != f):
                    continue
                if prima is None:
                    entra, j, da = np.zeros(C), None, None
                else:
                    lista = []
                    for (o0, f0), (v, jj) in usc.items():
                        c = 0.0
                        if (o0 == o) == cambio and not (quinto and cambio):
                            c += ECCEZIONE
                        if f0 == f and not quinto:
                            c += ECCEZIONE
                        lista.append((v + c, jj, (o0, f0)))
                    M = np.stack([q[0] for q in lista])
                    w = M.argmax(0)
                    entra, j = M[w, np.arange(C)], np.stack([q[1] for q in lista])[w, np.arange(C)]
                    da = [lista[k][2] for k in w]
                fine, ric = campo.set(entra, A, B, o, f, quinto, cambio, fissi.get(i))
                qui[o, f] = (fine, ric, j, da)
        passi.append(qui)
        prima = qui
    st = max(prima, key=lambda q: prima[q][0].max())
    c = int(prima[st][0].argmax())
    punteggio = float(prima[st][0][c])
    if punteggio < NEG / 2:
        raise ValueError("Nessuna sequenza di battute rispetta i punteggi: controllare risultati dei set e punteggi segnati (il video deve contenere tutta la partita)")
    out = []
    for i in range(len(passi) - 1, -1, -1):
        _, ric, j, da = passi[i][st]
        q = ric(c)
        out.append([(float(campo.t[x]), s) for x, s in q])
        if i:
            c, st = int(j[q[0][0]]), da[q[0][0]]
    return out[::-1], punteggio


def cambio_di_campo(campo, finali, noto=None, fissi=None):
    """True = cambio regolamentare, False = le squadre restano nella stessa metà (amichevoli): l'ipotesi che spiega meglio
    il video. Senza cambio solo se supera l'altra di almeno un'eccezione."""
    return sequenza_battute(campo, finali, True, noto, fissi)[1] - sequenza_battute(campo, finali, False, noto, fissi)[1] > ECCEZIONE


def lati(R, e, t, cambio):
    """Squadra nella metà vicina per ogni set (da 0) e, nel 5°, dopo l'8: dal punteggio delle battute ricostruite."""
    out = []
    for i, pr in enumerate(R):
        v, a, b = [0.0, 0.0], 0, 0
        for k, (tt, s) in enumerate(pr):
            if k:
                a, b = a + (s == 0), b + (s == 1)
            j = int(np.abs(t - tt).argmin())
            d = (e[0, j] - e[1, j]) * (1 if s == 0 else -1)          # > 0: la casa è nella metà vicina
            v[int(i == 4 and cambio and max(a, b) >= 8)] += d
        out.append(v)
    if cambio:
        p = sum(v[0] * (1 if i % 2 == 0 else -1) for i, v in enumerate(out[:4]))
        r = [((p > 0) == (i % 2 == 0), None) for i in range(min(4, len(out)))]
        if len(out) > 4:
            q = out[4][0] - out[4][1] > 0
            r.append((q, not q))
    else:
        r = [(sum(v[0] + v[1] for v in out) > 0,) * 2] * len(out)
    return r


# ------------------------------------------------------------------ attacchi
def candidati_attacco(sc):
    """Istanti (indici ogni 0,2 s) di tutta la partita in cui può esserci un attacco o una free ball."""
    return candidati(np.arange(sc.shape[2]) * 0.2, sc[1].max(0), soglia=-4.0, sopp=0.9)


def scambi_di(R, e, t, cambio, finali):
    """Dalla sequenza delle battute: [(secondo, fine, chi batte, chi vince, casa nella metà vicina, set, scambio, sicurezza)]."""
    L = lati(R, e, t, cambio)
    piatte = [(tt, s, i, k) for i, pr in enumerate(R) for k, (tt, s) in enumerate(pr)]
    out = []
    for q, (tb, sb, i, k) in enumerate(piatte):
        ult = q + 1 == len(piatte)
        fine = min(tb + 40.0 if ult else piatte[q + 1][0] - 4.0, tb + 75.0)
        vince = piatte[q + 1][1] if not ult and piatte[q + 1][2] == i else int(finali[i][1] > finali[i][0])
        a = sum(1 for x in R[i][1:k + 1] if x[1] == 0)
        out.append((tb, fine, sb, vince, bool(L[i][1] if i == 4 and cambio and max(a, k - a) >= 8 else L[i][0]), i, k))
    return out


def carat_attacchi(sc, ca, Ga, scambio):
    """(secondi, caratteristiche [squadra][candidato]) degli attacchi possibili di uno scambio. Ga = caratteristiche [metà][candidato]."""
    tb, fine, sb, vince, casa_vicina = scambio[:5]
    N = sc.shape[2]
    q = np.flatnonzero((ca * 0.2 > tb + 1.0) & (ca * 0.2 < fine))
    cc = ca[q]
    F = []
    for s in (0, 1):
        l = 0 if (s == 0) == casa_vicina else 1
        f = [np.full(len(cc), s != sb), cc * 0.2 - tb, fine - cc * 0.2, np.full(len(cc), fine - tb), np.full(len(cc), s == vince), np.full(len(cc), l)]
        for k in (1, 0):
            for ll in (l, 1 - l):
                for x0, x1 in FIN[2:11]:
                    f.append(sc[k, ll][np.clip(cc[:, None] + np.arange(int(x0 * 5), int(x1 * 5)), 0, N - 1)].max(1) if len(cc) else np.zeros(0))
        F.append(np.column_stack([np.column_stack(f), Ga[l][q]]))
    return cc * 0.2, np.stack(F).astype(np.float32)


def sequenza(t, e, sb, vince, tb, soglia):
    """Azioni più probabili dello scambio: [(secondo, squadra)]."""
    if not len(t):
        return []
    C = len(t)
    b, da = np.full((2, C), -1e9), np.full((2, C, 2), -1)
    lp = {True: np.log(0.2), False: np.log(0.8)}                  # stessa squadra di prima / l'altra
    for j in range(C):
        for s in (0, 1):
            m, w = (np.log(0.85) if s != sb else np.log(0.15)), (-1, -1)
            for i in range(j):
                if t[j] - t[i] < 1.8:
                    break
                for r in (0, 1):
                    v = b[r, i] + lp[r == s]
                    if v > m:
                        m, w = v, (r, i)
            b[s, j], da[s, j] = m + e[s, j] - soglia + 0.7, w
    f = b + np.array([[np.log(0.7 if vince == s else 0.3)] for s in (0, 1)])
    s, j = np.unravel_index(f.argmax(), f.shape)
    if f[s, j] < -1.5:
        return []
    out = []
    while j >= 0:
        out.append((t[j], int(s)))
        s, j = da[s, j]
    return out[::-1]



# ------------------------------------------------------------------ una partita
def _modello(nome):
    import lightgbm as lgb
    return lgb.Booster(model_file=os.path.join(HERE, "modelli", nome + "_lgbm.txt"))


def _valuta(m, X):
    return m.predict(np.asarray(X), raw_score=True) if len(X) else np.zeros(0)


def percorso(name):
    return os.path.join(HERE, "dati", f"bozza_{name}.npz")


def pronta(name):
    """Le caratteristiche ci sono e sono più recenti dell'analisi del video e dei modelli."""
    from verita import partite
    p = percorso(name)
    if not os.path.exists(p):
        return False
    dip = [os.path.join(HERE, "dati", f"{x}_{name}.npz") for x in ("persone", "palla", "segnali")]
    dip += [partite()[name].get("calibrazione") or ""] + [os.path.join(HERE, "modelli", m + "_lgbm.txt") for m in MODELLI]
    return all(os.path.getmtime(f) <= os.path.getmtime(p) for f in dip if os.path.exists(f))


def griglia(p):
    """Caratteristiche ogni 0,2 s su tutto il video, senza scout: [0] = azione nella metà vicina, [1] = lontana."""
    t = np.arange(0.0, float(p.pt[-1]), 0.2)
    p.near_team = {0: "*"}
    return np.stack([np.concatenate([p.features_batch(t[i:i + 4000], s, 0).astype(np.float32) for i in range(0, len(t), 4000)]) for s in SQ])


def prepara(name, log=print):
    from azioni import Partita
    if pronta(name):
        return
    log("avanzamento 5", flush=True)
    p = Partita(name)
    log("avanzamento 35", flush=True)
    G = griglia(p)
    log("avanzamento 75", flush=True)
    sc = np.stack([[_valuta(m, G[k]) for k in (0, 1)] for m in (_modello("bozza_battute"), _modello("bozza_attacchi"))]).astype(np.float32)
    T, X = caratteristiche(sc, G)
    m = _modello("bozza_battute2")
    e = np.stack([_valuta(m, X[l]) for l in (0, 1)])
    ca = candidati_attacco(sc)
    tmp = percorso(name) + ".tmp.npz"
    np.savez_compressed(tmp, sc=sc, t=T, e=e, ca=ca, Ga=G[:, ca])
    percorsi.sostituisci(tmp, percorso(name))
    log("avanzamento 100", flush=True)


def vincoli(t, e, punti, finali):
    """Battute indicate a mano → (t, e, fissi). Si aggancia il candidato migliore entro 4 s; se manca se ne aggiunge uno."""
    scelti = []
    for i, x in punti:
        k, s = x["casa"] + x["ospite"], SQ.index(x["batte"])
        if x["casa"] > finali[i][0] or x["ospite"] > finali[i][1] or k >= sum(finali[i]):
            raise ValueError(f"Set {i + 1}: punteggio {x['casa']}-{x['ospite']} oltre il risultato del set")
        d = np.abs(t - x["t"])
        v = np.where(d <= 4.0, e.max(0) - (d / 1.5) ** 2, NEG)
        j = int(v.argmax())
        if not len(t) or d[j] > 4.0 or e[:, j].max() < SPERANZA:
            j = int(np.searchsorted(t, x["t"]))
            t, e = np.insert(t, j, x["t"]), np.insert(e, j, 0.0, axis=1)
        scelti.append((i, k, float(t[j]), s, x["casa"]))
    fissi = {}
    for i, k, tt, s, a in scelti:
        fissi.setdefault(i, {})[k] = (int(np.abs(t - tt).argmin()), s, a)
    return t, e, fissi


def battute(t, e, finali, cambio, punti=(), prima=None, prove=PROVE):
    """(sequenza per set, sicurezza 0-1 per scambio, cambio di campo usato). cambio = False se si sa che non c'è, altrimenti
    si decide dal video. Sicurezza = quota di ricostruzioni disturbate con la stessa battuta nello stesso scambio."""
    ok = e.max(0) > SPERANZA
    t, e, fissi = vincoli(t[ok], e[:, ok], punti, finali)
    noto = (None, None if prima is None else SQ.index(prima), None, None)
    campo = Campo(t, e)
    cambio = cambio is not False and cambio_di_campo(campo, finali, noto, fissi)
    R = risolvi(campo, finali, cambio, noto, fissi)
    conta, rng = [np.zeros(len(q)) for q in R], np.random.default_rng(0)
    for _ in range(prove):
        for c, q, v in zip(conta, R, risolvi(Campo(t, e + rng.normal(0, RUMORE, e.shape)), finali, cambio, noto, fissi)):
            c += [abs(x[0] - y[0]) <= 2.5 and x[1] == y[1] for x, y in zip(q, v)]
    return R, [c / max(prove, 1) for c in conta], cambio


def crea(name, dati):
    """Bozza di una partita: {"set": [{"ris", "scambi": [{"t", "batte", "vince", "sicuro", "azioni": [{"t", "sq"}]}]}], "punti": quelli usati}."""
    Z = np.load(percorso(name))
    sc, t, e = Z["sc"], Z["t"], Z["e"]
    finali = [tuple(int(v) for v in s["ris"]) for s in dati["set"]]
    punti = [(i, x) for i, s in enumerate(dati["set"]) for x in s.get("punti") or []]
    R, sicuro, cambio = battute(t, e, finali, dati.get("cambio"), punti, dati.get("prima"))
    S = scambi_di(R, e, t, cambio, finali)
    ca, Ga, X = Z["ca"], Z["Ga"], []
    for x in S:
        X.append(carat_attacchi(sc, ca, Ga, x))
    m = _modello("bozza_attacchi2")
    n = np.cumsum([0] + [len(x[0]) for x in X])
    E = np.stack([_valuta(m, np.concatenate([x[1][s] for x in X])) for s in (0, 1)])
    out = [{"ris": list(f), "scambi": []} for f in finali]
    for q, (tb, _, sb, vince, _, i, k) in enumerate(S):
        az = sequenza(X[q][0], E[:, n[q]:n[q + 1]], sb, vince, tb, SOGLIA_ATTACCHI)
        out[i]["scambi"].append({"t": round(max(float(tb) - ANTICIPO_S, 0.0), 1), "batte": SQ[sb], "vince": SQ[vince], "sicuro": round(float(sicuro[i][k]), 2),
                                 "azioni": [{"t": round(float(a), 1), "sq": SQ[s]} for a, s in az]})
    return {"set": out, "punti": [s.get("punti") or [] for s in dati["set"]]}


def main():
    cmd, name = sys.argv[1:3]
    if cmd == "prepara":
        prepara(name)
        return
    dati, uscita = sys.argv[3:5]
    with open(dati, encoding="utf-8") as f:
        d = json.load(f)
    try:
        r = crea(name, d)
    except ValueError as err:
        r = {"errore": str(err)}
    with open(uscita + ".tmp", "w", encoding="utf-8") as f:
        json.dump(r, f)
    percorsi.sostituisci(uscita + ".tmp", uscita)                      # SpikeLabs può starlo leggendo


if __name__ == "__main__":
    main()
