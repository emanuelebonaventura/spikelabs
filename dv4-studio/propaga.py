"""Le modifiche fatte dall'utente allo scout si riportano negli altri file della partita.

Regola dell'utente (2026-10-15): "se modifico qualcosa io significa che è SEMPRE GIUSTO in qualsiasi dei file".
Quando si salva lo scout (Rilevazione, Montaggi), le differenze fra lo scout di prima e quello nuovo vanno nel
"<nome> - corretto.dvw" (Post-scout) e nel "<nome> - sync.dvw" (motore):
  - riga modificata: nel file di destinazione cambiano SOLO i campi cambiati nello scout; nel codice, solo i
    caratteri cambiati (posizioni fisse del codice normalizzato), così il lavoro del Post-scout sugli altri campi
    resta (es. X5 messo nel corretto + valutazione cambiata nello scout = X5 con la valutazione nuova);
  - riga aggiunta o tolta nello scout: aggiunta o tolta anche nella destinazione, nello stesso punto;
  - righe della destinazione che nello scout non ci sono (alzate aggiunte dal Post-scout) restano.
Lo scout non si modifica mai in automatico. Solo la sezione [3SCOUT].

Abbinamento righe scout → destinazione: SequenceMatcher sulle "firme" delle righe (righe di punto, rotazione,
cambio, fine set = testo intero, sono le ancore; codici = squadra + fondamentale + set), perché nel corretto il
giocatore, la combinazione e i tempi possono essere diversi.

Registro del Post-scout (<corretto>.correzione.json, chiave = ordine dell'attacco o della battuta): si
riallinea se cambiano attacchi o battute, e i campi riportati dallo scout risultano confermati ("c").
"""
import difflib
import json
import os
import re
import shutil

import percorsi  # noqa: E402  (cartella del motore già nel path)

ENC = "latin-1"
T_VIDEO = 12
_COD = re.compile(r"^[*a]\d\d[SREABDF]")


def leggi(path):
    """(righe del file con i fine riga, indici delle righe di scout, campi di ogni riga di scout)"""
    with open(path, "rb") as f:
        lines = f.read().decode(ENC).splitlines(keepends=True)
    start = None
    for i, l in enumerate(lines):
        if l.strip() == "[3SCOUT]":
            start = i + 1
            break
    if start is None:
        return lines, [], []
    idx = [i for i in range(start, len(lines)) if lines[i].rstrip("\r\n").count(";") >= T_VIDEO]
    return lines, idx, [lines[i].rstrip("\r\n").split(";") for i in idx]


def righe(path):
    return leggi(path)[2] if os.path.exists(path) else []


def firma(f):
    c = f[0]
    if _COD.match(c):
        return c[0] + c[3] + "|" + (f[8] if len(f) > 8 else "")
    return c


def _unisci_codice(dest, vecchio, nuovo):
    """Nel codice della destinazione cambiano solo le posizioni cambiate fra vecchio e nuovo scout."""
    if not (_COD.match(dest) and _COD.match(vecchio) and _COD.match(nuovo)):
        return nuovo
    n = max(len(dest), len(vecchio), len(nuovo))
    d, v, w = (x.ljust(n, "~") for x in (dest, vecchio, nuovo))
    out = "".join(w[k] if v[k] != w[k] else d[k] for k in range(n))
    return out.rstrip("~")


def _mappa(src, dst):
    """indice riga in src → indice riga in dst (stessa firma, nello stesso ordine)."""
    sm = difflib.SequenceMatcher(None, [firma(f) for f in src], [firma(f) for f in dst], autojunk=False)
    m = {}
    for tag, a0, a1, b0, b1 in sm.get_opcodes():
        if tag == "equal":
            for k in range(a1 - a0):
                m[a0 + k] = b0 + k
        elif tag == "replace":
            # stesse firme in ordine dentro il blocco (es. giocatore cambiato non conta: la firma non lo usa)
            sub = difflib.SequenceMatcher(None, [firma(f) for f in src[a0:a1]], [firma(f) for f in dst[b0:b1]], autojunk=False)
            for t2, c0, c1, d0, d1 in sub.get_opcodes():
                if t2 == "equal":
                    for k in range(c1 - c0):
                        m[a0 + c0 + k] = b0 + d0 + k
    return m


def _modifiche(vecchie, nuove):
    """[('mod', i_vecchia, i_nuova) | ('del', i_vecchia, None) | ('ins', i_vecchia_dopo_cui, i_nuova)]"""
    out = []
    sm = difflib.SequenceMatcher(None, [";".join(f) for f in vecchie], [";".join(f) for f in nuove], autojunk=False)
    for tag, a0, a1, b0, b1 in sm.get_opcodes():
        if tag == "equal":
            continue
        if tag == "delete":
            out += [("del", a, None) for a in range(a0, a1)]
        elif tag == "insert":
            out += [("ins", a0 - 1, b) for b in range(b0, b1)]
        else:
            sub = difflib.SequenceMatcher(None, [firma(f) for f in vecchie[a0:a1]], [firma(f) for f in nuove[b0:b1]], autojunk=False)
            ultimo = a0 - 1
            for t2, c0, c1, d0, d1 in sub.get_opcodes():
                if t2 == "equal":
                    out += [("mod", a0 + c0 + k, b0 + d0 + k) for k in range(c1 - c0)]
                    ultimo = a0 + c1 - 1
                else:
                    out += [("del", a0 + k, None) for k in range(c0, c1)]
                    out += [("ins", ultimo if c1 == c0 else a0 + c1 - 1, b0 + k) for k in range(d0, d1)]
                    if c1 > c0:
                        ultimo = a0 + c1 - 1
    return out


def _skill(f):
    c = f[0]
    return c[3] if _COD.match(c) else ""


def propaga(vecchie, nuove, dest, registro=None, delta_tempi=False):
    """Riporta in `dest` le differenze fra `vecchie` e `nuove` (righe di scout dello scout). Ritorna un riepilogo."""
    if not os.path.exists(dest) or vecchie == nuove:
        return None
    lines, idx, D = leggi(dest)
    if not idx:
        return None
    mods = _modifiche(vecchie, nuove)
    if not mods:
        return None
    mp = _mappa(vecchie, D)
    righe_d = [list(f) for f in D]
    ident = list(range(len(D)))               # identità delle righe di destinazione (per il registro)
    tolte, inserite, cambiate, persi = set(), {}, {}, 0
    for tipo, a, b in mods:
        if tipo == "mod":
            j = mp.get(a)
            if j is None:
                persi += 1
                continue
            v, w, d = vecchie[a], nuove[b], righe_d[j]
            n = max(len(v), len(w), len(d))
            v, w = v + [""] * (n - len(v)), w + [""] * (n - len(w))
            d += [""] * (n - len(d))
            campi = set()
            for k in range(n):
                if v[k] != w[k]:
                    if k == 0:
                        d[k] = _unisci_codice(d[k], v[k], w[k])
                    elif k == T_VIDEO and delta_tempi and d[k].lstrip("-").isdigit() and v[k].lstrip("-").isdigit() and w[k].lstrip("-").isdigit():
                        # "Sposta tutta la partita": stesso spostamento, così i timecode decisi nel Post-scout restano
                        d[k] = str(max(0, int(d[k]) + int(w[k]) - int(v[k])))
                    else:
                        d[k] = w[k]
                    campi.add(k)
            # prima del cambio (per capire quali caratteri del codice sono cambiati)
            cambiate.setdefault(j, set()).update(campi | ({("c", p) for p in range(max(len(v[0]), len(w[0])))
                                                             if (v[0] + "~" * 20)[p] != (w[0] + "~" * 20)[p]}))
        elif tipo == "del":
            j = mp.get(a)
            if j is None:
                persi += 1
                continue
            tolte.add(j)
        else:  # ins: dopo la riga vecchia a (−1 = in testa)
            j = mp.get(a, -1) if a >= 0 else -1
            if a >= 0 and a not in mp:
                # la riga di riferimento manca nella destinazione: la prima precedente che c'è
                k = a
                while k >= 0 and k not in mp:
                    k -= 1
                j = mp.get(k, -1)
            inserite.setdefault(j, []).append(list(nuove[b]))
    # nuova lista di righe di scout della destinazione, con le identità (None = inserita)
    nuova, ids = [], []
    for r in inserite.get(-1, []):
        nuova.append(r); ids.append(None)
    for j, f in enumerate(righe_d):
        if j not in tolte:
            nuova.append(f); ids.append(j)
        for r in inserite.get(j, []):
            nuova.append(r); ids.append(None)
    # riscrittura: le righe di scout si sostituiscono in blocco, il resto del file resta byte per byte
    fine = lines[idx[0]][len(lines[idx[0]].rstrip("\r\n")):] or "\r\n"
    testo = [";".join(f) + fine for f in nuova]
    out = lines[:idx[0]] + testo + lines[idx[-1] + 1:]
    if not os.path.exists(percorsi.bak(dest)):
        shutil.copyfile(dest, percorsi.bak(dest))
    tmp = dest + ".tmp"
    with open(tmp, "wb") as f:
        f.write("".join(out).encode(ENC))
    os.replace(tmp, dest)
    if registro and os.path.exists(registro):
        _registro(registro, righe_d, nuova, ids, cambiate)
    return {"file": os.path.basename(dest), "modificate": len(cambiate), "tolte": len(tolte),
            "aggiunte": sum(len(v) for v in inserite.values()), "non_trovate": persi}


def _registro(path, prima, dopo, ids, cambiate):
    """Riallinea le chiavi (ordine di attacchi e battute) e segna confermati i campi riportati dallo scout."""
    with open(path, encoding="utf-8") as f:
        reg = json.load(f)
    for sk, chiave in (("A", "A"), ("S", "S")):
        vecchio = [j for j, f in enumerate(prima) if _skill(f) == sk]
        pos = {j: n for n, j in enumerate(vecchio)}
        nuovo_reg = {}
        n = 0
        for k, f in enumerate(dopo):
            if _skill(f) != sk:
                continue
            j = ids[k]
            r = dict(reg.get(chiave, {}).get(str(pos[j]), {})) if j is not None and j in pos else {}
            ch = cambiate.get(j, set()) if j is not None else set()
            if j is None:
                # attacco o battuta aggiunti nello scout: confermati i campi che l'utente ha scritto
                cod = (f[0] + "~" * 13)
                if sk == "A":
                    if cod[6:8].strip("~"): r["comb"] = "c"
                    if cod[10].strip("~") or f[6:7] and f[6]: r["arr"] = "c"
                    if cod[12].strip("~"): r["est"] = "c"
                    if len(f) > T_VIDEO and f[T_VIDEO]: r["t"] = "c"
                elif cod[10].strip("~"):
                    r["arr"] = "c"
            elif ch:
                c = {p for x, p in [y for y in ch if isinstance(y, tuple)]}
                if sk == "A":
                    if c & {6, 7}:
                        r["comb"] = "c"
                    if c & {10, 11} or ch & {4, 5, 6}:
                        r["arr"] = "c"
                    if 12 in c:
                        r["est"] = "c"
                    if T_VIDEO in ch:
                        r["t"] = "c"
                        r.pop("t0", None)
                elif c & {10, 11} or ch & {4, 5, 6}:
                    r["arr"] = "c"
            if r:
                nuovo_reg[str(n)] = r
            n += 1
        reg[chiave] = nuovo_reg
    # le chiavi sono già riallineate qui: le firme salvate dal Post-scout (file prima della modifica) non valgono più
    reg.pop("firme", None)
    # base dell'alzata cambiata nello scout → confermata sull'attacco che segue
    att = [k for k, f in enumerate(dopo) if _skill(f) == "A"]
    for k, f in enumerate(dopo):
        j = ids[k]
        if _skill(f) == "E" and j is not None and any(isinstance(y, tuple) and y[1] in (6, 7) for y in cambiate.get(j, ())):
            seg = next((n for n, a in enumerate(att) if a > k), None)
            if seg is not None:
                reg["A"].setdefault(str(seg), {})["base"] = "c"
    tmp = path + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(reg, f, ensure_ascii=False)
    os.replace(tmp, path)


def dopo_salvataggio(path, vecchie, delta_tempi=False):
    """Da chiamare dopo aver scritto lo scout `path` (vecchie = righe di scout prima del salvataggio).
    Ritorna l'elenco dei file aggiornati."""
    low = path.lower()
    if low.endswith((" - corretto.dvw", " - sync.dvw")) or not vecchie:
        return []
    nuove = righe(path)
    root = path[:-4]
    out = []
    for dest, reg in ((root + " - corretto.dvw", percorsi.accessorio(root + " - corretto.correzione.json")), (percorsi.sync_di(path), None)):
        try:
            r = propaga(vecchie, nuove, dest, reg, delta_tempi)
        except Exception as e:                                  # noqa: BLE001 — lo scout è già salvato: si segnala
            r = {"file": os.path.basename(dest), "errore": str(e)}
        if r:
            out.append(r)
    return out
