"""Stagioni, squadre, combinazioni d'attacco e chiamate del palleggiatore di SpikeLabs.

Una stagione è una cartella  stagioni/<nome>/  con
    stagione.json   squadre (con giocatori), combinazioni, chiamate, tabelle, opzioni
    scout/          le partite rilevate (.dvw)
Come in DataVolley 4 (manuale cap. 2.3): squadre, tabelle e scout sono legati alla stagione.

Importazioni:
    da una Season di DV4  (C:\\Data Project\\Data Volley 4\\Seasons\\<nome>): CombAtt.cfg, CallSetter.cfg,
                          tabelle .cfg e archivio squadre Paradox (TSq.DB + TDSq.db)
    da un file .dvw       squadre e giocatori delle due formazioni, combinazioni e chiamate allegate

Formati DV4 (uguali nei .cfg e nelle sezioni [3ATTACKCOMBINATION] / [3SETTERCALL] del .dvw):
    combinazione  codice;zona;lato(L/R/C);tipo(Q/M/T/U/H/O/N);descrizione;note;colore;punto;attaccante;seconda linea;
    chiamata      codice;;descrizione;note;colore;punto1;punto2;punto3;area (punti separati da virgola);colore area;
    punto = RRCC su una griglia 100x100 della squadra che esegue: rete alla riga 50, proprio fondo ~10,
            fondo avversario ~90, colonne 10 (sinistra) .. 90 (destra). colore = TColor di Delphi (0xBBGGRR).
"""
import copy
import json
import os
import re
import shutil
import subprocess
import sys

import testo_dvw  # noqa: F401  (gestore d'errore "dvw")
from paradox import dv_text, read_table

sys.path.insert(0, os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "dv4-vision-tracker"))
import sistema  # noqa: E402

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.join(HERE, "stagioni")
DV4_SEASONS = r"C:\Data Project\Data Volley 4\Seasons"
DV4_DEFAULT = r"C:\Data Project\Data Volley 4\Data\Default"
ENC = "cp1252"

RUOLI = {0: "—", 1: "Libero", 2: "Schiacciatore", 3: "Opposto", 4: "Centrale", 5: "Palleggiatore"}
TIPI = {"H": "Alta", "M": "Mezza", "Q": "Veloce", "T": "Tesa", "U": "Super", "N": "Fast", "O": "Altro"}
ATTACCANTI = {"F": "Front (posto 4 / 5)", "B": "Back (posto 2 / 1)", "C": "Centro (posto 3)", "P": "Pipe (posto 6)",
              "S": "Palleggiatore", "-": "—"}


def slug(nome):
    s = re.sub(r'[<>:"/\\|?*]+', "_", str(nome or "")).strip(" .")
    return s if s and s not in (".", "..") else "Stagione"


# ------------------------------------------------------------------ righe .cfg / .dvw
def parse_combinazione(line):
    f = line.rstrip("\r\n").split(";")
    if len(f) < 9 or not f[0].strip():
        return None
    return {"codice": f[0].strip(), "zona": int(f[1]) if f[1].strip().isdigit() else None, "lato": f[2].strip(),
            "tipo": f[3].strip(), "descrizione": f[4].strip(), "note": f[5].strip(),
            "colore": int(f[6]) if f[6].strip().lstrip("-").isdigit() else 0,
            "punto": f[7].strip(), "attaccante": f[8].strip() or "-", "seconda_linea": (f[9].strip() == "1") if len(f) > 9 else False}


def riga_combinazione(c):
    return ";".join([c["codice"], str(c.get("zona") or ""), c.get("lato", ""), c.get("tipo", ""), c.get("descrizione", ""),
                     c.get("note", ""), str(c.get("colore", 0)), c.get("punto", ""), c.get("attaccante", "-"),
                     "1" if c.get("seconda_linea") else "", ""])


def parse_chiamata(line):
    f = line.rstrip("\r\n").split(";")
    if len(f) < 8 or not f[0].strip():
        return None
    area = [p for p in (f[8].split(",") if len(f) > 8 else []) if p.strip()]
    return {"codice": f[0].strip(), "descrizione": f[2].strip(), "note": f[3].strip(),
            "colore": int(f[4]) if f[4].strip().lstrip("-").isdigit() else 0,
            "punti": [p for p in f[5:8] if p.strip() and p.strip() != "0000"],
            "area": area, "colore_area": int(f[9]) if len(f) > 9 and f[9].strip().isdigit() else 12632256}


def riga_chiamata(c, con_note=True):
    pts = (c.get("punti") or []) + ["0000"] * 3
    return ";".join([c["codice"], "", c.get("descrizione", ""), c.get("note", "") if con_note else "", str(c.get("colore", 0)),
                     *pts[:3], ("".join(p + "," for p in c.get("area", []))),
                     # il colore della zona si scrive se c'è la zona o se non è quello predefinito (DV4 lo tiene anche senza zona)
                     str(c.get("colore_area", 12632256)) if c.get("area") or c.get("colore_area", 12632256) != 12632256 else "", ""])


def read_lines(path):
    try:
        with open(path, encoding=ENC) as f:
            return f.read().splitlines()
    except OSError:
        return []


# ------------------------------------------------------------------ stagione
# Predefiniti di SpikeLabs per una stagione nuova (vengono con il software, non dipendono da DataVolley 4 installato):
# combinazioni, chiamate, tabelle e opzioni della stagione Serie B 2026 dell'utente (decisione del 2026-10-16).
PREDEFINITI = os.path.join(os.path.dirname(os.path.abspath(__file__)), "predefiniti", "stagione.json")


def nuova(nome, base=None):
    """Stagione vuota con le combinazioni, chiamate e tabelle predefinite di SpikeLabs (predefiniti/stagione.json);
    con `base` (cartella Data di una Season di DV4) quelle di DV4; se mancano i predefiniti, quelle di DV4 installato."""
    st = {"nome": nome, "squadre": {}, "combinazioni": [], "chiamate": [], "tabelle": {}, "opzioni": {"tipo_default": "H"}}
    if base is None and os.path.exists(PREDEFINITI):
        with open(PREDEFINITI, encoding="utf-8") as f:
            pred = json.load(f)
        for k in ("combinazioni", "chiamate", "tabelle", "opzioni"):
            if pred.get(k):
                st[k] = copy.deepcopy(pred[k])
        return st
    src = base or DV4_DEFAULT
    st["combinazioni"] = [c for c in map(parse_combinazione, read_lines(os.path.join(src, "CombAtt.cfg"))) if c]
    st["chiamate"] = [c for c in map(parse_chiamata, read_lines(os.path.join(src, "CallSetter.cfg"))) if c]
    for t in ("CodComposti", "EffPunti", "PesiVot", "Efficiency"):
        lines = read_lines(os.path.join(src, t + ".cfg"))
        if lines:
            st["tabelle"][t] = lines
    return st


def importa_dv4(season_dir, nome=None):
    """Stagione completa da una Season di DataVolley 4."""
    data = os.path.join(season_dir, "Data")
    st = nuova(nome or os.path.basename(season_dir.rstrip("\\/")), data)
    st["origine"] = season_dir
    teams = {}
    tsq = next((os.path.join(data, f) for f in os.listdir(data) if f.lower() == "tsq.db"), None)
    tdsq = next((os.path.join(data, f) for f in os.listdir(data) if f.lower() == "tdsq.db"), None)
    if tsq:
        by_prog = {}
        for r in read_table(tsq):
            code = (r.get("CodiceSq") or "").strip()
            if not code:
                continue
            teams[code] = {"codice": code, "nome": dv_text(r.get("Descrizione")), "allenatore": dv_text(r.get("Allenatore")),
                           "assistente": dv_text(r.get("Assistente")), "giocatori": []}
            by_prog[r.get("Prog")] = code
        if tdsq:
            for r in read_table(tdsq):
                code = by_prog.get(r.get("ProgSq"))
                if not code:
                    continue
                ruolo = int(r["IDRuolo"]) if str(r.get("IDRuolo") or "").strip().isdigit() else 0
                teams[code]["giocatori"].append({
                    "numero": r.get("Pet"), "cognome": dv_text(r.get("Nome")), "nome": dv_text(r.get("NomeVero")),
                    "codice": (r.get("CodiceAtl") or "").strip(), "ruolo": ruolo,
                    "libero": ruolo == 1 or (r.get("Id") or "").strip().upper() == "L",
                    "soprannome": dv_text(r.get("Nickname")), "straniero": bool(r.get("Straniero"))})
        for t in teams.values():
            t["giocatori"].sort(key=lambda g: (g["numero"] is None, g["numero"] or 0))
    st["squadre"] = teams
    return st


def squadre_da_dvw(path):
    """[(squadra, combinazioni, chiamate)] dalle sezioni di un .dvw."""
    with open(path, encoding=ENC, errors="dvw") as f:
        lines = f.read().splitlines()
    sec, cur = {}, None
    for l in lines:
        if l.startswith("[3") and l.endswith("]"):
            cur = l[1:-1]
            sec[cur] = []
        elif cur:
            sec[cur].append(l)
    out = []
    for i, key in enumerate(("3PLAYERS-H", "3PLAYERS-V")):
        t = sec.get("3TEAMS", [])[i].split(";") if len(sec.get("3TEAMS", [])) > i else []
        if len(t) < 2:
            continue
        team = {"codice": t[0].strip(), "nome": t[1].strip(), "allenatore": t[3].strip() if len(t) > 3 else "",
                "assistente": t[4].strip() if len(t) > 4 else "", "giocatori": []}
        for l in sec.get(key, []):
            f = l.split(";")
            if len(f) < 14 or not f[1].strip().isdigit():
                continue
            ruolo = int(f[13]) if f[13].strip().isdigit() else 0
            team["giocatori"].append({"numero": int(f[1]), "cognome": f[9].strip(), "nome": f[10].strip(),
                                      "codice": f[8].strip(), "ruolo": ruolo, "libero": f[12].strip().upper() == "L" or ruolo == 1,
                                      "capitano": f[12].strip().upper() == "C",
                                      "soprannome": f[11].strip(), "straniero": f[14].strip() == "True" if len(f) > 14 else False})
        out.append(team)
    combos = [c for c in map(parse_combinazione, sec.get("3ATTACKCOMBINATION", [])) if c]
    calls = [c for c in map(parse_chiamata, sec.get("3SETTERCALL", [])) if c]
    return out, combos, calls


# --------------------------------------------------- file squadra di DV4 (.sq)
# Ricavato dal file vero LET27.sq esportato dall'utente (2026-10-12): testo cp1252, campi separati da TAB,
# righe CRLF. Riga 1 "DV-Team-2"; riga 2 la squadra: codice, nome, allenatore, assistente, sigla, codepage
# (1252), poi nome/allenatore/assistente/sigla ripetuti in esadecimale (chr(15) + "2" + hex, come nei .dvw)
# e un campo vuoto. Poi un giocatore per riga, 18 campi = la tabella TDSq.db di DV4 senza i contatori:
# 0 numero, 1 codice (TRA-GAB), 2 cognome, 3 nascita, 4 altezza, 5 ?, 6 Id (L = libero), 7 ?, 8 nome,
# 9 ruolo (1 libero, 2 schiacciatore, 3 opposto, 4 centrale, 5 palleggiatore), 10-11 ?, 12 straniero
# (True/False), 13 ?, 14 cognome in hex, 15 nome in hex, 16-17 vuoti. I campi che SpikeLabs non usa si
# conservano in "sq_extra", cosi' un .sq importato e riesportato resta uguale.
SQ_EXTRA = (3, 4, 5, 7, 10, 11, 12, 13, 16, 17)


def _hex_dv(t):
    return chr(15) + "2" + (t or "").encode(ENC, "dvw").hex().upper()


def leggi_sq(path):
    with open(path, "rb") as f:
        righe = f.read().decode(ENC, "dvw").split("\r\n")
    if not righe or not righe[0].startswith("DV-Team"):
        raise ValueError("Non è un file squadra di DataVolley (.sq)")
    t = righe[1].split("\t") + [""] * 11
    team = {"codice": t[0].strip(), "nome": t[1].strip(), "allenatore": t[2].strip(), "assistente": t[3].strip(),
            "sigla": t[4].strip(), "colore": 32896, "giocatori": []}
    for r in righe[2:]:
        f = r.split("\t")
        if len(f) < 10 or not f[0].strip().isdigit():
            continue
        f += [""] * (18 - len(f))
        ruolo = int(f[9]) if f[9].strip().isdigit() else 0
        g = {"numero": int(f[0]), "codice": f[1].strip(), "cognome": f[2].strip(), "nome": f[8].strip(), "ruolo": ruolo,
             "libero": f[6].strip().upper() == "L" or ruolo == 1, "capitano": False, "soprannome": "",
             "straniero": f[12].strip() == "True"}
        extra = {str(k): f[k] for k in SQ_EXTRA if f[k] != ""}
        if extra:
            g["sq_extra"] = extra
        team["giocatori"].append(g)
    return team


def scrivi_sq(team, path):
    """Scrive la squadra nel formato .sq di DV4 (copia .bak se il file c'e' gia')."""
    sigla = team.get("sigla") or team.get("codice", "")
    testa = [team.get("codice", ""), team.get("nome", ""), team.get("allenatore", ""), team.get("assistente", ""), sigla, "1252",
             _hex_dv(team.get("nome", "")), _hex_dv(team.get("allenatore", "")), _hex_dv(team.get("assistente", "")), _hex_dv(sigla), ""]
    righe = ["DV-Team-2", "\t".join(testa)]
    for g in sorted(team.get("giocatori", []), key=lambda g: (g.get("numero") is None, g.get("numero") or 0)):
        f = [""] * 18
        f[0] = str(g.get("numero") if g.get("numero") is not None else "")
        f[1] = g.get("codice", "")
        f[2] = g.get("cognome", "")
        f[6] = "L" if g.get("libero") else ""
        f[8] = g.get("nome", "")
        f[9] = str(g.get("ruolo") or "")
        f[12] = "True" if g.get("straniero") else ""
        for k, v in (g.get("sq_extra") or {}).items():
            if int(k) == 12 and g.get("straniero"):
                continue
            f[int(k)] = v
        f[14] = _hex_dv(g.get("cognome", ""))
        f[15] = _hex_dv(g.get("nome", ""))
        righe.append("\t".join(f))
    dati = ("\r\n".join(righe) + "\r\n").encode(ENC, "dvw")
    if os.path.exists(path):
        shutil.copyfile(path, path + ".bak")
    with open(path, "wb") as f:
        f.write(dati)
    return path


def squadre_da_file(path):
    """Le squadre di un .dvw (le due della partita) o di un .sq (una)."""
    if path.lower().endswith(".sq"):
        return [leggi_sq(path)]
    return squadre_da_dvw(path)[0]


def confronta_squadre_dvw(st, path):
    """Le squadre di un .dvw contro quelle della stagione: per ognuna se c'e' gia' (stesso codice,
    o stesso nome con un altro codice) e che differenze ci sono nei giocatori."""
    teams = squadre_da_file(path)
    out = []
    for t in teams:
        gia = st["squadre"].get(t["codice"])
        if not gia:                                  # stesso nome con un altro codice
            gia = next((x for x in st["squadre"].values() if _uguale(x.get("nome", ""), t["nome"])), None)
        voce = {"codice": t["codice"], "nome": t["nome"], "giocatori": len(t["giocatori"]),
                "esiste": bool(gia), "codice_stagione": gia["codice"] if gia else "", "nuovi": [], "diversi": [], "solo_stagione": 0}
        if gia:
            per_num = {g.get("numero"): g for g in gia.get("giocatori", [])}
            nums = set()
            for g in t["giocatori"]:
                nums.add(g["numero"])
                h = per_num.get(g["numero"])
                if not h:
                    voce["nuovi"].append(f'{g["numero"]} {g["cognome"]}')
                elif not _uguale(h.get("cognome", ""), g["cognome"]):
                    voce["diversi"].append(f'{g["numero"]}: {h.get("cognome", "")} → {g["cognome"]}')
            voce["solo_stagione"] = len([n for n in per_num if n not in nums])
        out.append(voce)
    return out


def importa_squadre_dvw(st, path, scelte):
    """Porta nella stagione le squadre di un .dvw. scelte = {codice nel file: modo}:
    "salta", "nuova" (squadra nuova), "sostituisci" (prende quella del file), "unisci" (aggiunge solo i
    giocatori che mancano, il resto della squadra della stagione resta com'e')."""
    teams = squadre_da_file(path)
    fatto = []
    for t in teams:
        modo = (scelte or {}).get(t["codice"], "sostituisci")
        if modo == "salta" or not t["codice"]:
            continue
        gia_cod = next((x["codice"] for x in st["squadre"].values() if x["codice"] == t["codice"]), None) \
            or next((x["codice"] for x in st["squadre"].values() if _uguale(x.get("nome", ""), t["nome"])), None)
        if modo == "unisci" and gia_cod:
            gia = st["squadre"][gia_cod]
            nums = {g.get("numero") for g in gia.get("giocatori", [])}
            nuovi = [g for g in t["giocatori"] if g["numero"] not in nums]
            gia["giocatori"] = sorted(gia.get("giocatori", []) + nuovi, key=lambda g: (g.get("numero") is None, g.get("numero") or 0))
            fatto.append({"codice": gia_cod, "modo": "unisci", "giocatori": len(nuovi)})
        else:
            cod = gia_cod if (modo == "sostituisci" and gia_cod) else t["codice"]
            st["squadre"][cod] = {**t, "codice": cod, "colore": (st["squadre"].get(cod) or {}).get("colore", t.get("colore", 32896))}
            fatto.append({"codice": cod, "modo": modo if gia_cod else "nuova", "giocatori": len(t["giocatori"])})
    return fatto


# --------------------------------------------------- tabelle di un .dvw contro quelle della stagione
# Ogni .dvw porta dentro le SUE combinazioni e chiamate (sezioni [3ATTACKCOMBINATION] e
# [3SETTERCALL]): una partita rilevata con un'altra impostazione si apre lo stesso, perche'
# rilevazione, montaggi e grafica leggono le tabelle del file. Queste funzioni servono per
# dire all'utente in che cosa le due tabelle sono diverse, e per portarle nella stagione.
CAMPI_COMBO = ("descrizione", "tipo", "zona", "lato", "attaccante", "seconda_linea")
CAMPI_CALL = ("descrizione",)


def _uguale(a, b):
    """Maiuscole e spazi non fanno differenza: "Rigore" e "rigore" sono la stessa cosa."""
    if isinstance(a, str) or isinstance(b, str):
        return " ".join(str(a or "").split()).lower() == " ".join(str(b or "").split()).lower()
    return (a or "") == (b or "")


def _confronta(nostre, loro, campi):
    mie = {c["codice"].upper(): c for c in nostre}
    viste = set()
    out = {"nuove": [], "diverse": [], "uguali": [], "solo_stagione": []}
    for c in loro:
        k = c["codice"].upper()
        viste.add(k)
        if k not in mie:
            out["nuove"].append(c)
        elif any(not _uguale(mie[k].get(x), c.get(x)) for x in campi):
            out["diverse"].append({"codice": c["codice"], "stagione": mie[k], "file": c})
        else:
            out["uguali"].append(c)
    out["solo_stagione"] = [c for k, c in mie.items() if k not in viste]
    return out


def confronta_tabelle(st, combos, calls):
    return {"combinazioni": _confronta(st.get("combinazioni", []), combos, CAMPI_COMBO),
            "chiamate": _confronta(st.get("chiamate", []), calls, CAMPI_CALL)}


def unisci_tabelle(st, combos, calls, modo="aggiungi"):
    """modo "aggiungi": entrano solo i codici che nella stagione non ci sono.
    modo "sostituisci": vincono quelli del file, gli altri della stagione restano."""
    conteggio = {"combinazioni": 0, "chiamate": 0}
    for chiave, nuove, campi in (("combinazioni", combos, CAMPI_COMBO), ("chiamate", calls, CAMPI_CALL)):
        attuali = list(st.get(chiave, []))
        indice = {c["codice"].upper(): i for i, c in enumerate(attuali)}
        for c in nuove:
            k = c["codice"].upper()
            if k not in indice:
                attuali.append(c)
                conteggio[chiave] += 1
            # si sostituisce solo quello che il confronto ha mostrato come diverso, se no si
            # riscriverebbero disegni e colori che l'utente ha sistemato nella stagione
            elif modo == "sostituisci" and any(not _uguale(attuali[indice[k]].get(x), c.get(x)) for x in campi):
                attuali[indice[k]] = c
                conteggio[chiave] += 1
        st[chiave] = attuali
    return conteggio


def elenco():
    os.makedirs(ROOT, exist_ok=True)
    return sorted(d for d in os.listdir(ROOT) if os.path.isfile(os.path.join(ROOT, d, "stagione.json")))


def path_of(nome):
    return os.path.join(ROOT, slug(nome))


def carica(nome):
    with open(os.path.join(path_of(nome), "stagione.json"), encoding="utf-8") as f:
        return json.load(f)


def salva(st):
    d = path_of(st["nome"])
    os.makedirs(os.path.join(d, "scout"), exist_ok=True)
    tmp = os.path.join(d, "stagione.json.tmp")
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(st, f, ensure_ascii=False, indent=1)
    os.replace(tmp, os.path.join(d, "stagione.json"))
    return d


def rinomina(vecchio, nuovo):
    st = carica(vecchio)
    if slug(nuovo) != slug(vecchio):
        shutil.move(path_of(vecchio), path_of(nuovo))
    st["nome"] = nuovo
    salva(st)
    return st


def clona(da, nome, squadre=True, partite=False, salvati=True):
    """Copia della stagione `da` con un altro nome. Combinazioni, chiamate, tabelle e opzioni si copiano sempre;
    squadre, partite (cartella scout con le sottocartelle, versioni sync e revisioni, senza i .bak) e
    analisi/montaggi salvati a scelta. Il cestino non si copia."""
    if slug(nome) in elenco():
        raise ValueError("esiste già una stagione con questo nome")
    st = carica(da)
    st["nome"] = nome
    st.pop("origine", None)
    if not squadre:
        st["squadre"] = {}
    src, dst = path_of(da), path_of(nome)
    os.makedirs(dst)
    try:
        if partite and os.path.isdir(os.path.join(src, "scout")):
            shutil.copytree(os.path.join(src, "scout"), os.path.join(dst, "scout"), ignore=shutil.ignore_patterns("*.bak"))
        if salvati:
            for f in ("analisi.json", "montaggi.json", "fogli-gara.json", "montaggi-ruoli.json"):
                if os.path.isfile(os.path.join(src, f)):
                    shutil.copy2(os.path.join(src, f), os.path.join(dst, f))
        salva(st)
    except Exception:
        shutil.rmtree(dst, ignore_errors=True)
        raise
    return st


def contenuto(nome):
    """Quanti file ha la stagione: partite (.dvw, sottocartelle e cestino compresi) e file in tutto."""
    d = path_of(nome)
    dvw = n = 0
    for _, _, fs in os.walk(d):
        n += len(fs)
        dvw += sum(1 for f in fs if f.lower().endswith(".dvw"))
    return {"dvw": dvw, "file": n, "cartella": d}


def elimina(nome):
    """Sposta tutta la cartella della stagione nel Cestino del sistema (si recupera da lì).
    I video collegati alle partite stanno fuori dalla stagione e non si toccano."""
    d = path_of(nome)
    if nome not in elenco() or os.path.dirname(os.path.abspath(d)) != os.path.abspath(ROOT):
        raise ValueError("stagione non trovata")
    if os.name != "nt":
        try:
            sistema.nel_cestino(os.path.abspath(d))
        except (RuntimeError, OSError, subprocess.SubprocessError) as e:
            raise ValueError(f"Stagione non eliminata: {e}") from e
        return d
    import ctypes
    from ctypes import wintypes

    class SHFILEOPSTRUCTW(ctypes.Structure):
        _fields_ = [("hwnd", wintypes.HWND), ("wFunc", wintypes.UINT), ("pFrom", wintypes.LPCWSTR),
                    ("pTo", wintypes.LPCWSTR), ("fFlags", ctypes.c_uint16), ("fAnyOperationsAborted", wintypes.BOOL),
                    ("hNameMappings", ctypes.c_void_p), ("lpszProgressTitle", wintypes.LPCWSTR)]
    FO_DELETE, FOF_SILENT, FOF_NOCONFIRMATION, FOF_ALLOWUNDO, FOF_NOERRORUI = 3, 0x4, 0x10, 0x40, 0x400
    op = SHFILEOPSTRUCTW(None, FO_DELETE, os.path.abspath(d) + "\0", None,
                         FOF_SILENT | FOF_NOCONFIRMATION | FOF_ALLOWUNDO | FOF_NOERRORUI, False, None, None)
    r = ctypes.windll.shell32.SHFileOperationW(ctypes.byref(op))
    if r != 0 or op.fAnyOperationsAborted or os.path.exists(d):
        raise ValueError(f"Spostamento della stagione nel Cestino non riuscito (codice {r}): un file potrebbe essere aperto")
    return d


def dv4_seasons():
    try:
        return sorted(d for d in os.listdir(DV4_SEASONS) if os.path.isdir(os.path.join(DV4_SEASONS, d, "Data")))
    except OSError:
        return []


if __name__ == "__main__":
    import sys
    st = importa_dv4(os.path.join(DV4_SEASONS, sys.argv[1] if len(sys.argv) > 1 else "Serie B 2026"))
    print(st["nome"], len(st["squadre"]), "squadre,", len(st["combinazioni"]), "combinazioni,", len(st["chiamate"]), "chiamate")
    for t in st["squadre"].values():
        print(" ", t["codice"], t["nome"], len(t["giocatori"]), "giocatori:",
              ", ".join(f'{g["numero"]} {g["cognome"]} ({RUOLI.get(g["ruolo"], "?")[:3]})' for g in t["giocatori"][:5]), "…")
