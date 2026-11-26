"""Quanto ci prende la Correzione di SpikeLabs su un file vero di un collega, corretto dall'utente.

Rifà in Python la logica delle proposte di dv4-studio/web/correzione.js (contesto, LIV, dist, combina)
e la misura sugli attacchi che l'utente ha corretto in "<nome> - corretto.dvw":
combinazione, base (chiamata dell'alzata), campi che si ricavano dalla combinazione, tempi, zone.

Storico = i 9 file sincronizzati dell'utente (dati/partite.json) + i suoi scout della stagione in SpikeLabs.

Uso:
    python ricerca/correzione_misura.py ["<scout del collega>" "<corretto>"]
"""
import glob
import json
import os
import re
import sys
from collections import Counter, defaultdict

HERE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
STAG = os.path.join(os.path.dirname(HERE), "dv4-studio", "stagioni", "Serie B 2026", "scout")
SECONDA = {"1": "9", "6": "8", "5": "7"}
COD = re.compile(r"^([*a])(\d\d)([SREABDF])")


def righe(path):
    out, on = [], False
    for l in open(path, encoding="latin-1").read().splitlines():
        if l.startswith("[3SCOUT]"):
            on = True
            continue
        if on and l.startswith("[3"):
            break
        if on:
            f = l.split(";")
            out.append(f + [""] * (27 - len(f)))
    return out


def codice(s):
    """come ScoutEngine.parseNormalized, quanto serve qui"""
    m = COD.match(s)
    if not m:
        return None
    s = s.ljust(15, "~")
    g = lambda i, j: s[i:j].replace("~", "")
    return {"team": m.group(1), "player": int(m.group(2)), "skill": m.group(3), "type": g(4, 5), "eval": g(5, 6),
            "combo": g(6, 8).upper(), "target": g(8, 9), "start": g(9, 10), "end": g(10, 11), "sub": g(11, 12),
            "est": g(12, 13), "raw": s}


lineup = lambda f, t: [int(x) if x.strip().isdigit() else 0 for x in (f[14:20] if t == "*" else f[20:26])]
spos = lambda f, t: int(f[9 if t == "*" else 10]) if f[9 if t == "*" else 10].strip().isdigit() else 0
tempo = lambda f: int(f[12]) if f[12].strip().isdigit() else None


def ruolo(f, t, num, pall=None):
    L = lineup(f, t)
    if num not in L:
        return "x"
    s = spos(f, t)
    if pall:                                  # come spos() di correzione.js: il palleggiatore della rosa
        k = [i + 1 for i, n in enumerate(L) if n in pall]
        if len(k) == 1:
            s = k[0]
    return str(((L.index(num) + 1 - s) % 6 + 6) % 6) if s else "x"


def scambi(rows):
    out, cur = [], []
    for i, f in enumerate(rows):
        s = f[0]
        if re.match(r"^[*a]p\d", s) or re.match(r"^\*\*\d+set", s):
            if cur:
                out.append(cur)
            cur = []
            continue
        c = codice(s)
        if c:
            cur.append({"i": i, "f": f, "c": c})
    if cur:
        out.append(cur)
    return out


def contesto(sc, pall=None):
    S0 = next((x for x in sc if x["c"]["skill"] == "S"), None)
    server = S0["c"]["team"] if S0 else None
    rq = {x["c"]["team"]: x["c"]["eval"] for x in sc if x["c"]["skill"] == "R"}
    att, primo = [], True
    for k, x in enumerate(sc):
        c = x["c"]
        if c["skill"] != "A":
            continue
        fase = "p" if c["team"] == server else ("r" if primo else "s")
        primo = False
        e = None
        for y in reversed(sc[:k]):
            if y["c"]["team"] != c["team"] or y["c"]["skill"] == "A":
                break
            if y["c"]["skill"] == "E":
                e = y
                break
        att.append({"x": x, "e": e, "fase": fase, "rq": rq.get(c["team"], ""), "t": c["team"],
                    "z": SECONDA.get(c["start"], c["start"]), "ruolo": ruolo(x["f"], c["team"], c["player"], pall),
                    "rot": str(spos((e or x)["f"], c["team"])), "serve_t": tempo(S0["f"]) if S0 else None})
    return att


LIV_COMB = [["z", "ruolo", "fase", "rq"], ["z", "ruolo", "fase"], ["z", "ruolo"], ["z"], ["ruolo", "fase"]]
LIV_CALL = [["nxt", "rot", "rq"], ["nxt", "rq"], ["nxt"], ["rot", "rq"], ["rq"]]


class Tab:
    def __init__(self, liv):
        self.liv, self.t = liv, [defaultdict(Counter) for _ in liv]

    def add(self, x, y):
        for L, T in zip(self.liv, self.t):
            T["|".join(str(x.get(a, "")) for a in L)][y] += 1

    def prop(self, x, mn=5):
        for L, T in zip(self.liv, self.t):
            m = T.get("|".join(str(x.get(a, "")) for a in L))
            if m and sum(m.values()) >= mn:
                n = sum(m.values())
                return [(v, k / n) for v, k in m.most_common(3)]
        return []


def storico():
    partite = json.load(open(os.path.join(HERE, "dati", "partite.json"), encoding="utf-8"))
    files = [os.path.normpath(os.path.join(HERE, "dati", p["dvw"])) for k, p in partite.items()
             if isinstance(p, dict) and os.path.exists(os.path.normpath(os.path.join(HERE, "dati", p["dvw"])))]
    for f in glob.glob(os.path.join(STAG, "*.dvw")):
        if "JON-TIE" in f or "PAP-JON" in f or "corretto" in f:
            continue
        files.append(f)
    return files


def main():
    a_path = sys.argv[1] if len(sys.argv) > 2 else os.path.join(STAG, "&00_JON-TIE.dvw.bak")
    b_path = sys.argv[2] if len(sys.argv) > 2 else os.path.join(STAG, "&00_JON-TIE - corretto.dvw")
    comb, call = Tab(LIV_COMB), Tab(LIV_CALL)
    dati_comb = defaultdict(Counter)            # combinazione -> tipo, partenza, obiettivo dell'alzata, colpo
    fs = storico()
    for p in fs:
        for sc in scambi(righe(p)):
            for a in contesto(sc):
                c = a["x"]["c"]
                if a["z"] and re.match(r"^[A-Z0-9]{2}$", c["combo"]):
                    comb.add(a, c["combo"])
                    dati_comb[c["combo"]][("tipo", c["type"])] += 1
                    dati_comb[c["combo"]][("partenza", c["start"])] += 1
                    dati_comb[c["combo"]][("colpo", c["est"])] += 1
                    if a["e"] and a["e"]["c"]["combo"].startswith("K"):
                        call.add({"nxt": c["combo"], "rot": a["rot"], "rq": a["rq"]}, a["e"]["c"]["combo"])
    print(f"storico: {len(fs)} file dell'utente")

    A, B = scambi(righe(a_path)), scambi(righe(b_path))
    att_a = [x for sc in A for x in contesto(sc)]
    pall = {"*": set(), "a": set()}
    att_b = [x for sc in B for x in contesto(sc)]
    assert len(att_a) == len(att_b)
    # attacchi corretti = quelli con la combinazione aggiunta dall'utente
    coppie = [(x, y) for x, y in zip(att_a, att_b) if y["x"]["c"]["combo"] and not x["x"]["c"]["combo"]]
    print(f"attacchi corretti dall'utente: {len(coppie)}\n")

    def quota(lista):
        return f"{100 * sum(lista) / max(len(lista), 1):.0f}%"

    # 1) combinazione
    r1, r3, conf = [], [], []
    r1z, r3z = [], []
    for x, y in coppie:
        vero = y["x"]["c"]["combo"]
        p = comb.prop(x)
        r1.append(bool(p) and p[0][0] == vero)
        r3.append(vero in [v for v, _ in p])
        if p and p[0][1] >= 0.9:
            conf.append(p[0][0] == vero)
        pz = comb.prop({**x, "z": y["z"], "ruolo": ruolo(y["x"]["f"], y["t"], y["x"]["c"]["player"])})
        r1z.append(bool(pz) and pz[0][0] == vero)
        r3z.append(vero in [v for v, _ in pz])
    print("COMBINAZIONE (proposte di SpikeLabs, zona del collega)")
    print(f"  giusta al primo colpo {quota(r1)}, fra le prime 3 {quota(r3)}; fiducia >= 90%: {len(conf)} attacchi, giusti {quota(conf)}")
    print(f"  con la zona di partenza corretta dall'utente: primo colpo {quota(r1z)}, prime 3 {quota(r3z)}")
    print("  combinazioni scelte dall'utente:", Counter(y["x"]["c"]["combo"] for _, y in coppie).most_common(12))

    # 2) campi che seguono dalla combinazione (stile dell'utente nello storico)
    print("\nCAMPI CHE SI RICAVANO DALLA COMBINAZIONE (valore più usato nello storico, sulla combinazione giusta)")
    for campo, k in (("tipo di palla", "tipo"), ("zona di partenza", "partenza"), ("colpo H/P/T", "colpo")):
        ok = []
        for _, y in coppie:
            c = y["x"]["c"]
            d = Counter({v: n for (kk, v), n in dati_comb[c["combo"]].items() if kk == k})
            if d:
                ok.append(d.most_common(1)[0][0] == {"tipo": c["type"], "partenza": c["start"], "colpo": c["est"]}[k])
        print(f"  {campo:17s} giusto {quota(ok)} su {len(ok)}")

    # 3) base
    b1, b3, nb = [], [], 0
    for x, y in coppie:
        e = y["e"]
        if not (e and e["c"]["combo"].startswith("K")):
            continue
        nb += 1
        p = call.prop({"nxt": y["x"]["c"]["combo"], "rot": x["rot"], "rq": x["rq"]})
        b1.append(bool(p) and p[0][0] == e["c"]["combo"])
        b3.append(e["c"]["combo"] in [v for v, _ in p])
    print(f"\nBASE (chiamata dell'alzata, data la combinazione giusta): {nb} alzate, primo colpo {quota(b1)}, prime 3 {quota(b3)}")
    print("  basi scelte:", Counter(y["e"]["c"]["combo"] for _, y in coppie if y["e"] and y["e"]["c"]["combo"].startswith("K")).most_common(8))

    # 4) zone
    zs = Counter((x["x"]["c"]["start"], y["x"]["c"]["start"]) for x, y in coppie if x["x"]["c"]["start"] != y["x"]["c"]["start"])
    print("\nZONA DI PARTENZA cambiata (collega -> utente):", zs.most_common(10))
    za = Counter()
    for x, y in coppie:
        u, v = x["x"]["c"]["end"], y["x"]["c"]["end"]
        za["vuota nel collega" if not u else ("uguale" if u == v else "diversa")] += 1
    print("ZONA D'ARRIVO:", dict(za))

    # 5) tempi
    print("\nTEMPI degli attacchi (utente - collega), per posizione nello scambio e fase:")
    d = defaultdict(Counter)
    for x, y in coppie:
        ta, tb = tempo(x["x"]["f"]), tempo(y["x"]["f"])
        if ta is not None and tb is not None:
            d[x["fase"]][tb - ta] += 1
    for fase, c in d.items():
        print(f"  fase {fase}: {sorted(c.items())}")
    dd = defaultdict(Counter)
    for x, y in coppie:
        if x["fase"] == "r" and x["serve_t"] is not None:
            dd["collega"][tempo(x["x"]["f"]) - x["serve_t"]] += 1
            dd["utente"][tempo(y["x"]["f"]) - y["serve_t"]] += 1
    for k, c in dd.items():
        print(f"  primo attacco dopo ricezione, attacco - battuta, {k}: {sorted(c.items())}")


if __name__ == "__main__":
    main()
