"""Scrittura e lettura di un .dvw completo per la rilevazione di SpikeLabs.

Sezioni come le scrive DataVolley 4 (verificate sui file dell'utente, fine riga CRLF, testo cp1252):
  [3DATAVOLLEYSCOUT] [3MATCH] [3TEAMS] [3MORE] [3COMMENTS] [3SET] [3PLAYERS-H] [3PLAYERS-V]
  [3ATTACKCOMBINATION] [3SETTERCALL] [3WINNINGSYMBOLS] [3RESERVE] [3VIDEO] [3SCOUT]
Le righe di [3SCOUT] arrivano già pronte dal motore (web/scout-engine.js): 26 campi.

partita (dizionario):
  meta:       data "29/11/2025", ora "18.00.00", annata "2025/2026", competizione, fase, giornata, tipo, numero, commenti,
              arbitri, spettatori, incasso, citta, impianto, scoutman ([3MORE])
  squadre:    {"*": squadra, "a": squadra}  squadra = {codice, nome, allenatore, assistente, colore, giocatori:[...]}
  combinazioni, chiamate:  come in stagioni.py
  video:      percorso del video ("" se la rilevazione è senza video)
  righe:      [[26 campi], ...]
  durate:     {set: minuti}
"""
import collections
import datetime
import json
import os
import re

from stagioni import riga_chiamata, riga_combinazione

ENC = "cp1252"
WINNING = "=~~~#~~~=~~~~~~~=/~~#~~~=/~~#~~~=~~~~~~~=~~~~~~~=~~~~~~~"
GENERATORE = ("Data Volley", "Release 4.03.22", "Professional")
# [3MORE], prima riga: arbitri;spettatori;incasso;città;impianto;scoutman;poi in esadecimale arbitri, città, impianto, scoutman
MORE = ("arbitri", "spettatori", "incasso", "citta", "impianto", "scoutman")
MORE_HEX = ((6, 0), (7, 3), (8, 4), (9, 5))
# [3MATCH], prima riga: campo di ogni dato della partita
MATCH = (("data", 0), ("ora", 1), ("annata", 2), ("competizione", 3), ("fase", 4), ("tipo", 5), ("giornata", 6), ("numero", 7))


def hexs(s):
    """Testo come lo salva DV4: "2" + esadecimale dei byte ANSI."""
    return chr(15) + "2" + (s or "").encode(ENC, "replace").hex().upper()   # DV4 ci mette davanti il carattere 0x0F


def _set_info(righe):
    """Per set: parziali a 8/16/21, punteggio finale, formazioni iniziali, giocatori entrati."""
    info = {}
    for f in righe:
        code = f[0]
        s = int(f[8]) if str(f[8]).isdigit() else None
        m = re.match(r"^([*a])p(\d+):(\d+)", code)
        if s and m:
            d = info.setdefault(s, {"parziali": {}, "finale": None, "start": {}, "entrati": {"*": set(), "a": set()}})
            h, a = int(m.group(2)), int(m.group(3))
            for soglia in ((5, 10, 12) if s == 5 else (8, 16, 21)):   # nel tie-break DV4 li prende a 5/10/12
                if soglia not in d["parziali"] and max(h, a) >= soglia:
                    d["parziali"][soglia] = (h, a)
            d["finale"] = (h, a)
        if s and code.endswith(">LUp") and code[1] == "P":
            d = info.setdefault(s, {"parziali": {}, "finale": None, "start": {}, "entrati": {"*": set(), "a": set()}})
            for i in range(6):
                for team, off in (("*", 14), ("a", 20)):
                    v = str(f[off + i]).strip()
                    if v.isdigit():
                        d["start"].setdefault(team, {})[int(v)] = i + 1
        m = re.match(r"^([*a])(\d\d)[SREABDF]", code)       # chi ha toccato palla nel set (per i liberi)
        if s and m:
            d = info.setdefault(s, {"parziali": {}, "finale": None, "start": {}, "entrati": {"*": set(), "a": set()}})
            d.setdefault("tocchi", {"*": set(), "a": set()})[m.group(1)].add(int(m.group(2)))
        m = re.match(r"^([*a])c(\d+):(\d+)", code)
        if s and m:
            d = info.setdefault(s, {"parziali": {}, "finale": None, "start": {}, "entrati": {"*": set(), "a": set()}})
            d["entrati"][m.group(1)].add(int(m.group(3)))
    return info


def _da_zero(p):
    meta, sq = p.get("meta", {}), p["squadre"]
    righe = p.get("righe", [])
    info = _set_info(righe)
    now = datetime.datetime.now().strftime("%d/%m/%Y %H.%M.%S")
    nome = p.get("autore") or sq["*"].get("nome", "")
    L = ["[3DATAVOLLEYSCOUT]", "FILEFORMAT: 2.0", f"GENERATOR-DAY: {meta.get('creato', now)}", "GENERATOR-IDP: DVW",
         f"GENERATOR-PRG: {GENERATORE[0]}", f"GENERATOR-REL: {GENERATORE[1]}", f"GENERATOR-VER: {GENERATORE[2]}",
         f"GENERATOR-NAM: {nome}", f"LASTCHANGE-DAY: {now}", "LASTCHANGE-IDP: DVW", f"LASTCHANGE-PRG: {GENERATORE[0]}",
         f"LASTCHANGE-REL: {GENERATORE[1]}", f"LASTCHANGE-VER: {GENERATORE[2]}", "LASTCHANGE-NAM: SpikeLabs"]
    comp, fase = meta.get("competizione", ""), meta.get("fase", "")
    # come DV4 4.03.22: campo 5 = tipo d'incontro ("Interno"), 7 = numero dell'incontro, testi anche in
    # esadecimale (vuoti = chr(15)+"2"); seconda riga: data in giorni dal 30/12/1899 e 52515 (fisso in tutti
    # i file di DV4 visti, 23 su 23)
    tipo, numero = meta.get("tipo", ""), meta.get("numero", "")
    try:
        seriale = str((datetime.datetime.strptime(meta.get("data", ""), "%d/%m/%Y") - datetime.datetime(1899, 12, 30)).days)
    except ValueError:
        seriale = ""
    L += ["[3MATCH]",
          f"{meta.get('data', '')};{meta.get('ora', '')};{meta.get('annata', '')};{comp};{fase};{tipo};{meta.get('giornata', '')};{numero};1252;1;Z;0;"
          f"{hexs(comp) if comp else ''};{hexs(fase) if fase else ''};{hexs(tipo) if tipo else ''};",   # vuoti: DV4 non scrive niente
          f";;{seriale};;;;L;L;;52515;"]
    vinti = {"*": 0, "a": 0}
    for s, d in info.items():
        if d["finale"] and _set_chiuso(righe, s):
            h, a = d["finale"]
            vinti["*" if h > a else "a"] += 1
    L.append("[3TEAMS]")
    for t in ("*", "a"):
        x = sq[t]
        L.append(f"{x.get('codice', '')};{x.get('nome', '')};{vinti[t]};{x.get('allenatore', '')};{x.get('assistente', '')};"
                 f"{x.get('colore', 16777215 if t == 'a' else 32896)};{hexs(x.get('nome'))};{hexs(x.get('allenatore'))};{hexs(x.get('assistente'))};")
    mo = [str(meta.get(k) or "") for k in MORE]
    L += ["[3MORE]", ";".join(mo + [hexs(mo[j]) for _, j in MORE_HEX]) + ";", ";0;0;", "[3COMMENTS]", meta.get("commenti") or "no comments", "[3SET]"]
    for s in range(1, 6):
        d = info.get(s)
        if not d or not d["finale"]:
            L.append("True;;;;;;")
            continue
        parz = [f"{d['parziali'][k][0]:<2}-{d['parziali'][k][1]}" if k in d["parziali"] else "" for k in ((5, 10, 12) if s == 5 else (8, 16, 21))]
        h, a = d["finale"]
        L.append(f"True;{';'.join(parz)};{h}-{a};{p.get('durate', {}).get(str(s), '')};")
    idx = 0
    for t, sec, lead in (("*", "3PLAYERS-H", "0"), ("a", "3PLAYERS-V", "1")):
        L.append(f"[{sec}]")
        for g in sq[t].get("giocatori", []):
            idx += 1
            n = g.get("numero")
            pos = []
            for s in range(1, 6):
                d = info.get(s, {})
                if n in d.get("start", {}).get(t, {}):
                    pos.append(str(d["start"][t][n]))
                elif n in d.get("entrati", {}).get(t, set()) or (g.get("libero") and n in d.get("tocchi", {}).get(t, set())):
                    pos.append("*")              # entrato in quel set; il libero se ha toccato palla (come DV4: 355 su 356)
                else:
                    pos.append("")
            L.append(";".join([lead, str(n), str(idx), *pos, g.get("codice", ""), g.get("cognome", ""), g.get("nome", ""),
                               g.get("soprannome", ""), "L" if g.get("libero") else ("C" if g.get("capitano") else ""), str(g.get("ruolo") or ""),
                               "True" if g.get("straniero") else "False", "", "", hexs(g.get("cognome")), hexs(g.get("nome")),
                               "", "", "", ""]))
    L.append("[3ATTACKCOMBINATION]")
    L += [riga_combinazione(c) for c in p.get("combinazioni", [])]
    L.append("[3SETTERCALL]")
    L += [riga_chiamata(c, con_note=False) for c in p.get("chiamate", [])]
    L += ["[3WINNINGSYMBOLS]", WINNING, "[3RESERVE]", "[3VIDEO]"]
    if p.get("video"):
        L.append(f"Camera0={p['video']}")
    L.append("[3SCOUT]")
    for f in righe:
        f = [str(x) for x in f] + [""] * (26 - len(f))
        L.append(";".join(f[:26]) + ";")
    return "\r\n".join(L) + "\r\n"


# ------------------------------------------------------------------ salvare un file che c'è già
def _sezioni(text):
    """{nome: [righe]} nell'ordine del file; le righe vuote in fondo a una sezione non contano."""
    out, cur = collections.OrderedDict(), None
    for l in text.replace("\r\n", "\n").split("\n"):
        if l.startswith("[3") and l.endswith("]"):
            cur = l[1:-1]
            out[cur] = []
        elif cur is not None:
            out[cur].append(l)
    for k in out:
        while out[k] and out[k][-1] == "":
            out[k].pop()
    return out


def _per_set(righe_scout):
    g = collections.defaultdict(list)
    for l in righe_scout:
        f = l.split(";")
        g[f[8].strip() if len(f) > 8 else ""].append(l.rstrip(";"))
    return g


def _json(x):
    return json.dumps(x, sort_keys=True, ensure_ascii=False)


def componi(p, base=None):
    """Il .dvw della partita. Se base è un file che c'è già (per esempio una partita di DV4 aperta in
    Rilevazione) si riparte dalle sue righe e si cambia solo quello che SpikeLabs gestisce: righe di scout,
    set, posizioni di partenza dei giocatori, set vinti, video, e i dati della partita se li hai cambiati.
    Tutto il resto (arbitri, spettatori, città, impianto, scoutman, tipo e numero dell'incontro, simboli
    vincenti, codici dei giocatori, sezioni che non conosciamo) resta com'era, byte per byte."""
    nuovo = _da_zero(p)
    if not base or not os.path.exists(base):
        return nuovo
    with open(base, encoding=ENC, errors="replace", newline="") as f:
        orig = f.read()
    O, N = _sezioni(orig), _sezioni(nuovo)
    prima = leggi(base)                                # come l'aveva letto la pagina
    so, sn = _per_set(O.get("3SCOUT", [])), _per_set(N.get("3SCOUT", []))

    def uguale(s):                                     # set con le righe di scout invariate
        return so.get(s) == sn.get(s)
    out = collections.OrderedDict()
    # indice progressivo dei giocatori (campo 3, unico fra le due squadre): i giocatori aggiunti continuano da qui
    idx_max = [max([int(l.split(";")[2]) for k in ("3PLAYERS-H", "3PLAYERS-V") for l in O.get(k, [])
                    if l.count(";") > 2 and l.split(";")[2].strip().isdigit()] or [0])]
    for nome, righe in O.items():
        nr = N.get(nome, [])
        if nome == "3DATAVOLLEYSCOUT":
            adesso = datetime.datetime.now().strftime("%d/%m/%Y %H.%M.%S")
            out[nome] = [f"LASTCHANGE-DAY: {adesso}" if l.startswith("LASTCHANGE-DAY:") else
                         "LASTCHANGE-NAM: SpikeLabs" if l.startswith("LASTCHANGE-NAM:") else l for l in righe]
        elif nome == "3MATCH":
            r = list(righe)
            m, mp = p.get("meta", {}), prima["meta"]
            # solo i dati presenti in meta e cambiati; gli altri campi restano com'erano
            diversi = [(k, j) for k, j in MATCH if k in m and (m.get(k) or "") != (mp.get(k) or "")]
            if r and diversi:
                f = r[0].split(";")
                f += [""] * (14 - len(f))
                for k, j in diversi:
                    f[j] = str(m.get(k) or "")
                for h, j in ((12, 3), (13, 4), (14, 5)):   # testo anche in esadecimale, se il file lo usa
                    if any(j == x for _, x in diversi) and h < len(f) and (f[h].startswith(chr(15)) or not f[h]):
                        f[h] = hexs(f[j]) if f[j] else ""
                r[0] = ";".join(f)
            out[nome] = r
        elif nome == "3MORE":
            r = list(righe)
            m, mp = p.get("meta", {}), prima["meta"]
            diversi = [(k, j) for j, k in enumerate(MORE) if k in m and str(m.get(k) or "") != str(mp.get(k) or "")]
            if diversi:
                if not r:
                    r = [""]
                f = r[0].split(";")
                f += [""] * (7 - len(f))
                for k, j in diversi:
                    f[j] = str(m.get(k) or "")
                for h, j in MORE_HEX:                      # esadecimale solo se il file lo usa
                    if h < len(f) and f[h].startswith(chr(15)):
                        f[h] = hexs(f[j])
                r[0] = ";".join(f)
            out[nome] = r
        elif nome == "3TEAMS":
            r = list(righe)
            for i, t in enumerate(("*", "a")):
                if i >= len(r) or i >= len(nr):
                    continue
                f, fn = r[i].split(";"), nr[i].split(";")
                f[2] = fn[2]                               # set vinti
                x, xp = p["squadre"][t], prima["squadre"][t]
                for j, k in ((0, "codice"), (1, "nome"), (3, "allenatore"), (4, "assistente")):
                    if (x.get(k) or "") != (xp.get(k) or "") and j < len(f):
                        f[j] = x.get(k) or ""
                        h = {1: 6, 3: 7, 4: 8}.get(j)
                        if h and h < len(f) and f[h].startswith(chr(15)):
                            f[h] = hexs(f[j])
                if x.get("colore") is not None and x.get("colore") != xp.get("colore") and len(f) > 5:
                    f[5] = str(x["colore"])
                r[i] = ";".join(f)
            out[nome] = r
        elif nome == "3COMMENTS":
            out[nome] = righe if (p.get("meta", {}).get("commenti") or "") == (prima["meta"].get("commenti") or "") else nr
        elif nome == "3SET":
            # un set resta com'era se le sue righe di scout non sono cambiate
            out[nome] = [righe[i] if i < len(righe) and uguale(str(i + 1)) else (nr[i] if i < len(nr) else righe[i])
                         for i in range(max(len(righe), len(nr)))]
        elif nome in ("3PLAYERS-H", "3PLAYERS-V") and _rosa_cambiata(p, prima, "*" if nome == "3PLAYERS-H" else "a"):
            out[nome] = _rosa_nuova(p["squadre"]["*" if nome == "3PLAYERS-H" else "a"]["giocatori"], righe, nr, uguale,
                                    idx_max)
        elif nome in ("3PLAYERS-H", "3PLAYERS-V"):
            per_num = {l.split(";")[1]: l for l in righe if l.count(";") > 2}
            r, usati = [], set()
            for l in nr:
                fn = l.split(";")
                vecchia = per_num.get(fn[1])
                if vecchia is None:
                    r.append(l)                            # giocatore aggiunto in SpikeLabs
                    continue
                usati.add(fn[1])
                f = vecchia.split(";")
                for s in range(1, 6):                      # posizioni nei set: cambiano solo i set cambiati
                    if 2 + s < len(f) and not uguale(str(s)):
                        f[2 + s] = fn[2 + s]
                r.append(";".join(f))
            r += [l for l in righe if l.count(";") > 2 and l.split(";")[1] not in usati]
            out[nome] = r
        elif nome == "3ATTACKCOMBINATION":
            out[nome] = righe if _json(p.get("combinazioni", [])) == _json(prima["combinazioni"]) else nr
        elif nome == "3SETTERCALL":
            out[nome] = righe if _json(p.get("chiamate", [])) == _json(prima["chiamate"]) else nr
        elif nome == "3VIDEO":
            out[nome] = righe if (p.get("video") or "") == (prima.get("video") or "") else nr
        elif nome == "3SCOUT":
            out[nome] = nr
        else:                                              # [3MORE], [3WINNINGSYMBOLS], [3RESERVE] e le altre
            out[nome] = righe
    # sezioni nuove (per esempio [3VIDEO] quando colleghi un video a un file che non l'aveva): prima di [3SCOUT]
    for nome, nr in N.items():
        if nome not in out and (nome != "3VIDEO" or p.get("video")):
            sc = out.pop("3SCOUT", None)
            out[nome] = nr
            if sc is not None:
                out["3SCOUT"] = sc
    testo = []
    for nome, righe in out.items():
        testo.append(f"[{nome}]")
        testo += righe
    # fine riga del file di partenza: i .dvw di DV4 sono CRLF, alcuni programmi dei colleghi scrivono solo LF
    # (JON-CUS del 16/11): si tiene quello che c'era, così il file cambia solo dove cambiano i dati
    eol = "\n" if "\r\n" not in orig and "\n" in orig else "\r\n"
    return eol.join(testo) + eol


# ------------------------------------------------------------------ rosa modificata (Rilevazione → Modifica squadra)
def _proiezione(giocatori):
    return [(int(g.get("numero") or 0), g.get("cognome") or "", g.get("nome") or "", g.get("codice") or "", int(g.get("ruolo") or 0),
             bool(g.get("libero")), bool(g.get("capitano")), bool(g.get("straniero")), g.get("soprannome") or "")
            for g in giocatori or []]


def _rosa_cambiata(p, prima, t):
    """La rosa della squadra t è diversa da quella del file (numeri, cognomi, ruoli, giocatori aggiunti o tolti)?
    Se no la sezione dei giocatori resta com'era (salvataggio normale della Rilevazione, byte per byte)."""
    return _proiezione(p["squadre"][t].get("giocatori")) != _proiezione(prima["squadre"][t].get("giocatori"))


def _rosa_nuova(giocatori, righe, nr, uguale, idx_max):
    """Sezione dei giocatori rifatta dalla rosa nuova. Ogni giocatore riparte dalla sua riga del file (trovata con
    "n0" = numero nel file prima della modifica, se no con il numero): i campi che SpikeLabs non gestisce
    (codici FIVB, campi in fondo) restano; cambiano numero, codice, cognome, nome, soprannome, L/C, ruolo,
    straniero, testi in esadecimale e le posizioni nei set cambiati. I giocatori tolti spariscono."""
    per_num = {l.split(";")[1].strip(): l for l in righe if l.count(";") > 2}
    nuove = {l.split(";")[1].strip(): l for l in nr if l.count(";") > 2}
    lead = (righe[0].split(";")[0] if righe and righe[0].count(";") > 2 else (nr[0].split(";")[0] if nr else "0"))
    out = []
    for g in giocatori:
        n = str(int(g["numero"]))
        fn = nuove.get(n, "").split(";")
        n0 = g.get("n0", g["numero"])
        vecchia = per_num.get(str(int(n0))) if n0 is not None and n0 != "" else None
        if vecchia is None:
            idx_max[0] += 1
            f = fn if len(fn) > 18 else [lead, n, "", "", "", "", "", "", "", "", "", "", "", "", "False", "", "", "", "", "", "", "", ""]
            f[2] = str(idx_max[0])
        else:
            f = vecchia.split(";")
            f += [""] * (19 - len(f))
            for s in range(1, 6):
                if len(fn) > 2 + s and not uguale(str(s)):
                    f[2 + s] = fn[2 + s]
        f[1] = n
        f[8], f[9], f[10], f[11] = g.get("codice") or "", g.get("cognome") or "", g.get("nome") or "", g.get("soprannome") or ""
        f[12] = "L" if g.get("libero") else ("C" if g.get("capitano") else "")
        f[13] = str(g.get("ruolo") or "")
        f[14] = "True" if g.get("straniero") else "False"
        f[17], f[18] = hexs(g.get("cognome")), hexs(g.get("nome"))
        out.append(";".join(f))
    return out


def _set_chiuso(righe, s):
    return any(str(f[0]).startswith(f"**{s}set") for f in righe)


def scrivi(path, partita, base=None):
    text = componi(partita, base)
    with open(path, "wb") as f:
        f.write(text.encode(ENC, "replace"))
    return path


def leggi(path):
    """Il contrario: un .dvw (anche scritto da DV4) → dizionario per riprendere la rilevazione."""
    from stagioni import squadre_da_dvw
    with open(path, encoding=ENC, errors="replace") as f:
        lines = f.read().splitlines()
    sec, cur = {}, None
    for l in lines:
        if l.startswith("[3") and l.endswith("]"):
            cur = l[1:-1]
            sec[cur] = []
        elif cur:
            sec[cur].append(l)
    teams, combos, calls = squadre_da_dvw(path)
    m = (sec.get("3MATCH") or [""])[0].split(";")
    meta = {"data": m[0] if m else "", "ora": m[1] if len(m) > 1 else "", "annata": m[2] if len(m) > 2 else "",
            "competizione": m[3] if len(m) > 3 else "", "fase": m[4] if len(m) > 4 else "", "giornata": m[6] if len(m) > 6 else "",
            "tipo": m[5] if len(m) > 5 else "", "numero": m[7] if len(m) > 7 else "",
            "commenti": "\n".join(x for x in sec.get("3COMMENTS", []) if x != "no comments")}
    mo = (sec.get("3MORE") or [""])[0].split(";")
    meta.update({k: mo[j].strip() if len(mo) > j else "" for j, k in enumerate(MORE)})
    video = next((l.split("=", 1)[1] for l in sec.get("3VIDEO", []) if "=" in l), "")
    righe = [l.split(";")[:26] for l in sec.get("3SCOUT", []) if l.strip()]
    durate = {}
    for i, l in enumerate(sec.get("3SET", [])[:5], 1):
        f = l.split(";")
        if len(f) > 5 and f[5].strip():
            durate[str(i)] = f[5].strip()
    for t, x in zip(("*", "a"), teams):
        tl = sec.get("3TEAMS", [])
        f = tl[0 if t == "*" else 1].split(";") if len(tl) > (0 if t == "*" else 1) else []
        x["colore"] = int(f[5]) if len(f) > 5 and f[5].strip().isdigit() else None
    return {"meta": meta, "squadre": {"*": teams[0] if teams else {}, "a": teams[1] if len(teams) > 1 else {}},
            "combinazioni": combos, "chiamate": calls, "video": video, "righe": righe, "durate": durate}


if __name__ == "__main__":
    # verifica: leggo un .dvw di DV4 e lo riscrivo; le righe di scout devono restare identiche
    import sys
    src = sys.argv[1]
    p = leggi(src)
    out = componi(p)
    orig = open(src, encoding=ENC, errors="replace").read().split("[3SCOUT]")[1].strip().splitlines()
    new = out.split("[3SCOUT]")[1].strip().splitlines()
    same = sum(a.rstrip(";") == b.rstrip(";") for a, b in zip(orig, new))
    print(f"righe di scout identiche: {same}/{len(orig)}")
    o_head = open(src, encoding=ENC, errors="replace").read().split("[3ATTACKCOMBINATION]")[0]
    for secname in ("[3SET]", "[3PLAYERS-H]", "[3TEAMS]"):
        a = o_head.split(secname)[1].split("[3")[0].strip().splitlines()[:3]
        b = out.split(secname)[1].split("[3")[0].strip().splitlines()[:3]
        print(secname, "\n  DV4: ", a, "\n  noi: ", b)
