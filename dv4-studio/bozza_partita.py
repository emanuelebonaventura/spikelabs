"""Scout automatico dal video: dati inseriti nella pagina /bozza e proposta ricavata da uno scout già scritto.

Dati (in .spikelabs/<partita>.bozza.json):
    {"dati": {"set": [{"ris": [25, 21], "batte": "*"|None,
                       "form": {"*": [P1..P6], "a": [...]}, "pal": {"*": 5, "a": 7},
                       "punti": [{"t": 512.0, "casa": 8, "ospite": 5, "batte": "*"}],
                       "eventi": [{"tipo": "C"|"T"|"P", "sq": "*", "casa": 8, "ospite": 5, "esce": 4, "entra": 12, "n": 5}]}],
              "scelte": [{"t": 530.0, "sq": "a", "n": 14}]},
     "file": <bozza scritta>, "versione": <versione del file appena scritto>}
Il file della bozza si riscrive solo se dopo la creazione nessuno lo ha modificato (versione uguale).
"""
import json
import os
import re
import threading

import dvw_scrivi
import percorsi

VUOTO = {"ris": [0, 0], "batte": None, "form": {"*": [0] * 6, "a": [0] * 6}, "pal": {"*": 0, "a": 0}, "punti": [], "eventi": []}

_lock = threading.Lock()


def _file(path, crea=False):
    return percorsi.accessorio(os.path.splitext(path)[0] + ".bozza.json", crea=crea)


def leggi(path):
    try:
        with open(_file(path), encoding="utf-8") as f:
            return json.load(f)
    except (OSError, ValueError):
        return {}


def salva(path, **campi):
    with _lock:                                              # salvataggio automatico e ricostruzione possono scrivere insieme
        d = {**leggi(path), **campi}
        p = _file(path, crea=True)
        with open(p + ".tmp", "w", encoding="utf-8") as f:
            json.dump(d, f, ensure_ascii=False)
        percorsi.sostituisci(p + ".tmp", p)
    return d


def _n(x):
    return int(x) if str(x).strip().isdigit() else 0


def proposta(righe):
    """I dati della bozza che uno scout già scritto contiene: risultati, formazioni, palleggiatori, cambi e time-out."""
    out, cur, num = [], None, None
    for r in righe:
        c, f = r[0], list(r) + [""] * 26
        if re.match(r"^\*\*\dset", c):
            cur = num = None
            continue
        if _n(f[8]) and (cur is None or _n(f[8]) != num):
            num = _n(f[8])
            cur = json.loads(json.dumps(VUOTO))
            out.append(cur)
        if cur is None:
            continue
        ca, os_ = cur["ris"]
        q = {"casa": ca, "ospite": os_}
        m = re.match(r"^([*a])(P|p|c|T|z)?(\d\d?)?(?::(\d\d?))?", c)
        sq, tipo = (m.group(1), m.group(2)) if m else (None, None)
        if c.endswith(">LUp") and tipo == "P":
            cur["pal"][sq] = _n(m.group(3))
            cur["form"] = {"*": [_n(x) for x in f[14:20]], "a": [_n(x) for x in f[20:26]]}
        elif tipo == "p" and m.group(4):
            cur["ris"] = [_n(m.group(3)), _n(m.group(4))]
        elif tipo == "c" and m.group(4):
            cur["eventi"].append({"tipo": "C", "sq": sq, **q, "esce": _n(m.group(3)), "entra": _n(m.group(4))})
        elif tipo == "T":
            cur["eventi"].append({"tipo": "T", "sq": sq, **q})
        elif tipo == "P" and m.group(3):
            cur["eventi"].append({"tipo": "P", "sq": sq, **q, "n": _n(m.group(3))})
        elif cur["batte"] is None and re.match(r"^[*a]\d\dS", c):
            cur["batte"] = sq
    return [s for s in out if sum(s["ris"])]


def controlla(dati):
    """Errore da mostrare nella pagina, se i dati obbligatori mancano o non tornano."""
    sets = dati.get("set") or []
    if not sets:
        raise ValueError("Risultati dei set mancanti")
    for i, s in enumerate(sets):
        a, b = (_n(x) for x in s["ris"])
        if max(a, b) < 15 or abs(a - b) < 2:                   # 15 anche fuori dal quinto: amichevoli
            raise ValueError(f"Set {i + 1}: risultato {a}-{b} non valido")
        for p in s.get("punti") or []:
            if p["casa"] > a or p["ospite"] > b or p["casa"] + p["ospite"] >= a + b:
                raise ValueError(f"Set {i + 1}: punteggio {p['casa']}-{p['ospite']} oltre il risultato {a}-{b}")
        q = sorted(s.get("punti") or [], key=lambda p: p["t"])
        for x, y in zip(q, q[1:]):
            if y["casa"] < x["casa"] or y["ospite"] < x["ospite"]:
                raise ValueError(f"Set {i + 1}: punteggi non in ordine ({x['casa']}-{x['ospite']} prima di {y['casa']}-{y['ospite']})")


def vuota(path):
    return not dvw_scrivi.leggi(path).get("righe")
