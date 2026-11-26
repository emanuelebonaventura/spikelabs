"""Modifica di una squadra della partita aperta in Rilevazione (richiesta dell'utente 2026-10-25: "modificare per
intero la squadra e lo scout si deve aggiornare di conseguenza").

Si cambiano nome, codice, allenatore, assistente e la rosa: giocatori aggiunti o tolti, numero di maglia, cognome,
nome, ruolo, libero, capitano. Cambiando un numero si rinumerano tutti i riferimenti della squadra nelle righe di
scout, insieme (così 7 <-> 12 non si sovrappongono):
  - codici dei giocatori [*a]NN<fondamentale> (posizioni 1-2 del codice);
  - righe del palleggiatore [*a]P.. (anche >LUp di inizio set), cambi [*a]cNN:NN, cartellini >CARTELLINO … [*a]NN;
  - formazione in campo nei campi 14-19 (casa) e 20-25 (ospite).
Le altre righe (punti, rotazioni z, time-out, $$&, fine set) non hanno numeri di maglia. La cifra dei "giocatori a
muro" nel codice è un conteggio, non un numero di maglia. La sezione giocatori la rifà dvw_scrivi.componi.

Un giocatore tolto che ha riferimenti nella partita si toglie solo indicando a chi passano (riassegna).
La stessa modifica vale per "<nome> - corretto.dvw" e "<nome> - sync.dvw" della partita (regola dell'utente: una
modifica dell'utente vale in tutti i file); il registro del Post-scout e i file .revisione/.stime sono per ordine o
indice di riga, che non cambiano.
"""
import os
import re
import shutil

import percorsi  # noqa: E402  (cartella del motore già nel path)

import dvw_scrivi

OFF = {"*": 14, "a": 20}
RE_COD = re.compile(r"^([*a])(\d\d)([SREABDF].*)$")
RE_P = re.compile(r"^([*a])P(\d+)(.*)$")
RE_C = re.compile(r"^([*a])c(\d+):(\d+)(.*)$")
RE_CART = re.compile(r"^(>CARTELLINO \S+ )([*a])(\d\d)$")


def _num(n, largo):
    return str(n).zfill(2) if largo >= 2 else str(n)


def rinumera_righe(righe, team, m):
    """Copia delle righe (liste di campi) con i numeri della squadra `team` cambiati secondo m {vecchio: nuovo}."""
    out = []
    for f in righe:
        f = list(f)
        c = f[0] if f else ""
        x = RE_COD.match(c)
        if x and x.group(1) == team and int(x.group(2)) in m:
            c = f"{team}{m[int(x.group(2))]:02d}{x.group(3)}"
        elif (x := RE_P.match(c)) and x.group(1) == team and int(x.group(2)) in m:
            c = f"{team}P{_num(m[int(x.group(2))], len(x.group(2)))}{x.group(3)}"
        elif (x := RE_C.match(c)) and x.group(1) == team:
            a, b = int(x.group(2)), int(x.group(3))
            c = f"{team}c{_num(m.get(a, a), len(x.group(2)))}:{_num(m.get(b, b), len(x.group(3)))}{x.group(4)}"
        elif (x := RE_CART.match(c)) and x.group(2) == team and int(x.group(3)) in m:
            c = f"{x.group(1)}{team}{m[int(x.group(3))]:02d}"
        if f:
            f[0] = c
        o = OFF[team]
        for j in range(o, min(o + 6, len(f))):
            v = str(f[j]).strip()
            if v.isdigit() and int(v) in m:
                f[j] = str(m[int(v)])
        out.append(f)
    return out


def riferimenti(righe, team):
    """{numero: {"codici": n, "campo": n, "altro": n}} per la squadra: quante righe usano ogni numero."""
    ref = {}

    def add(n, k):
        ref.setdefault(n, {"codici": 0, "campo": 0, "altro": 0})[k] += 1
    for f in righe:
        c = f[0] if f else ""
        x = RE_COD.match(c)
        if x and x.group(1) == team:
            add(int(x.group(2)), "codici")
        elif (x := RE_P.match(c)) and x.group(1) == team:
            add(int(x.group(2)), "altro")
        elif (x := RE_C.match(c)) and x.group(1) == team:
            add(int(x.group(2)), "altro"); add(int(x.group(3)), "altro")
        elif (x := RE_CART.match(c)) and x.group(2) == team:
            add(int(x.group(3)), "altro")
        o = OFF[team]
        visti = set()
        for j in range(o, min(o + 6, len(f))):
            v = str(f[j]).strip()
            if v.isdigit() and int(v) not in visti:
                visti.add(int(v)); add(int(v), "campo")
    return ref


def _controlla_righe(righe, team):
    """Dopo la rinumerazione: nessuna formazione con lo stesso numero due volte (succede riassegnando i codici di un
    giocatore tolto a uno che era in campo insieme a lui)."""
    o = OFF[team]
    for f in righe:
        L = [str(x).strip() for x in f[o:o + 6]]
        L = [x for x in L if x]
        if len(L) != len(set(L)):
            raise ValueError(f"Set {f[8] if len(f) > 8 else '?'}, riga {f[0]}: il numero {next(x for x in L if L.count(x) > 1)} "
                             f"risulterebbe due volte nella formazione in campo")
        x = RE_C.match(f[0] if f else "")
        if x and x.group(1) == team and int(x.group(2)) == int(x.group(3)):
            raise ValueError(f"Set {f[8]}: il cambio {f[0]} risulterebbe con lo stesso giocatore in uscita e in entrata")


def piano(path, team, nuova, riassegna=None):
    """Controlli e mappa dei numeri. nuova = squadra con giocatori [{n0 (numero nel file, None = aggiunto), numero,
    cognome, nome, codice, ruolo, libero, capitano, straniero}]. Ritorna (mappa, partita letta, righe nuove)."""
    if team not in ("*", "a"):
        raise ValueError("Squadra non valida")
    p = dvw_scrivi.leggi(path)
    vecchia = p["squadre"][team]
    if not (nuova.get("nome") or "").strip():
        raise ValueError("Nome della squadra obbligatorio")
    if not (nuova.get("codice") or "").strip():
        raise ValueError("Codice della squadra obbligatorio")
    altra = p["squadre"]["a" if team == "*" else "*"]
    if (nuova["codice"].strip().upper() == (altra.get("codice") or "").strip().upper()):
        raise ValueError(f"Il codice {nuova['codice']} è già della squadra avversaria")
    gio = nuova.get("giocatori") or []
    numeri = []
    for g in gio:
        try:
            n = int(g.get("numero"))
        except (TypeError, ValueError):
            raise ValueError(f"Numero di maglia non valido per {g.get('cognome') or 'un giocatore'}")
        if not 0 <= n <= 99:
            raise ValueError(f"Numero di maglia {n} fuori intervallo (0-99)")
        if not (g.get("cognome") or "").strip():
            raise ValueError(f"Cognome mancante per il numero {n}")
        g["numero"] = n
        numeri.append(n)
    doppi = sorted({n for n in numeri if numeri.count(n) > 1})
    if doppi:
        raise ValueError("Numeri di maglia ripetuti: " + ", ".join(map(str, doppi)))
    vecchi = {int(g["numero"]) for g in vecchia.get("giocatori", [])}
    m, tenuti = {}, set()
    for g in gio:
        n0 = g.get("n0")
        if n0 is None or n0 == "":
            continue
        n0 = int(n0)
        if n0 not in vecchi or n0 in tenuti:
            raise ValueError(f"Giocatore {g['cognome']}: riferimento al numero {n0} non valido")
        tenuti.add(n0)
        if n0 != g["numero"]:
            m[n0] = g["numero"]
    ref = riferimenti(p["righe"], team)
    riassegna = {int(k): int(v) for k, v in (riassegna or {}).items()}
    for n0 in sorted(vecchi - tenuti):
        if n0 in riassegna:
            if riassegna[n0] not in numeri:
                raise ValueError(f"Riferimenti del {n0}: il numero {riassegna[n0]} non è nella rosa")
            m[n0] = riassegna[n0]
        elif n0 in ref:
            r = ref[n0]
            raise ValueError(f"Il {n0} ha {r['codici']} codici e {r['campo']} righe in campo nella partita: "
                             f"indicare a quale giocatore passano i suoi riferimenti")
    # un numero che c'è nel file e non è nella rosa nuova (numero fuori rosa già usato nei codici) resta com'è:
    # se coincide con un numero nuovo i riferimenti si mescolerebbero
    fuori = {n for n in ref if n not in vecchi and n not in m}
    arrivi = set(m.values())
    for n in sorted(fuori):
        if n in arrivi:
            raise ValueError(f"Il numero {n} compare già nella partita (fuori rosa): non può essere assegnato a un altro giocatore")
    righe = rinumera_righe(p["righe"], team, m) if m else p["righe"]
    _controlla_righe(righe, team)
    return m, p, righe


def _squadra_file(vecchia, nuova):
    sq = dict(vecchia)
    for k in ("codice", "nome", "allenatore", "assistente"):
        if k in nuova:
            sq[k] = (nuova.get(k) or "").strip()
    if nuova.get("colore") is not None:
        sq["colore"] = nuova["colore"]
    gio = []
    for g in nuova.get("giocatori") or []:
        x = {k: g.get(k) for k in ("n0", "numero", "cognome", "nome", "codice", "ruolo", "libero", "capitano", "straniero", "soprannome")}
        x["cognome"] = (x["cognome"] or "").strip()
        x["nome"] = (x["nome"] or "").strip()
        x["ruolo"] = int(x["ruolo"] or 0)
        x["libero"] = bool(x["libero"]) or x["ruolo"] == 1
        x["capitano"] = bool(x["capitano"]) and not x["libero"]
        x["straniero"] = bool(x["straniero"])
        x["soprannome"] = x["soprannome"] or ""
        x["codice"] = (x["codice"] or "").strip()
        gio.append(x)
    sq["giocatori"] = sorted(gio, key=lambda g: g["numero"])
    return sq


def _scrivi(dest, p):
    if not os.path.exists(percorsi.bak(dest)):
        shutil.copyfile(dest, percorsi.bak(dest))
    tmp = dest + ".tmp"
    dvw_scrivi.scrivi(tmp, p, base=dest)
    os.replace(tmp, dest)


def collegati(path):
    root = path[:-4]
    for suf in (" - corretto", " - sync"):
        if root.endswith(suf):
            root = root[:-len(suf)]
    return [x for x in (root + ".dvw", root + " - corretto.dvw", root + " - sync.dvw") if os.path.exists(x)]


def applica(path, team, nuova, riassegna=None, prova=False):
    """Scrive la squadra modificata nel file aperto e negli altri file della stessa partita. prova = solo controlli."""
    m, p, righe = piano(path, team, nuova, riassegna)
    file = collegati(path)
    if os.path.normcase(path) not in map(os.path.normcase, file):
        file.insert(0, path)
    lavori = []
    for dest in file:                                # prima i controlli su tutti i file, poi si scrive
        if os.path.normcase(dest) == os.path.normcase(path):
            pd, rd = p, righe
        else:
            pd = dvw_scrivi.leggi(dest)
            rd = rinumera_righe(pd["righe"], team, m) if m else pd["righe"]
            _controlla_righe(rd, team)
        lavori.append((dest, pd, rd))
    sq = _squadra_file(p["squadre"][team], nuova)
    cambiate = {}
    for dest, pd, rd in lavori:
        cambiate[os.path.basename(dest)] = sum(1 for a, b in zip(pd["righe"], rd) if a != b)
    if prova:
        return {"mappa": m, "righe": cambiate, "file": [os.path.basename(x) for x, _, _ in lavori]}
    for dest, pd, rd in lavori:
        q = dict(pd)
        q["squadre"] = dict(pd["squadre"])
        q["squadre"][team] = dict(sq, colore=pd["squadre"][team].get("colore") if nuova.get("colore") is None else nuova["colore"])
        q["righe"] = rd
        _scrivi(dest, q)
    return {"mappa": m, "righe": cambiate, "file": [os.path.basename(x) for x, _, _ in lavori]}


def aggiorna_stagione(st, codice_vecchio, nuova):
    """La squadra nella stagione (stesso codice di prima) prende nome, codice, staff e rosa della partita.
    I campi dei giocatori che la partita non ha (es. note) restano, abbinati per numero di prima."""
    sq = st["squadre"].get(codice_vecchio)
    if sq is None:
        raise ValueError(f"Squadra {codice_vecchio} assente nella stagione")
    nuovo_cod = (nuova.get("codice") or codice_vecchio).strip()
    if nuovo_cod != codice_vecchio and nuovo_cod in st["squadre"]:
        raise ValueError(f"Nella stagione il codice {nuovo_cod} è già in uso per {st['squadre'][nuovo_cod].get('nome')}")
    per_num = {int(g["numero"]): g for g in sq.get("giocatori", [])}
    gio = []
    for g in sorted(nuova.get("giocatori") or [], key=lambda g: int(g["numero"])):
        base = dict(per_num.get(int(g["n0"]), {})) if g.get("n0") not in (None, "") else {}
        base.update({k: g.get(k) for k in ("numero", "cognome", "nome", "codice", "ruolo", "libero", "straniero", "soprannome")})
        base["numero"] = int(base["numero"])
        if g.get("capitano"):
            base["capitano"] = True
        else:
            base.pop("capitano", None)
        gio.append(base)
    x = dict(sq)
    for k in ("nome", "allenatore", "assistente"):
        if k in nuova:
            x[k] = (nuova.get(k) or "").strip()
    x["codice"] = nuovo_cod
    x["giocatori"] = gio
    if nuovo_cod != codice_vecchio:
        st["squadre"] = {(nuovo_cod if k == codice_vecchio else k): (x if k == codice_vecchio else v) for k, v in st["squadre"].items()}
    else:
        st["squadre"][codice_vecchio] = x
    return st
