"""File di configurazione accanto a studio.py: tasti, impostazioni della rilevazione, preferenze, squadre con più nomi,
grafica dei montaggi, mappe di conversione. Ognuno con la copia .bak prima di riscrivere."""
import json
import os
import re
import shutil
import threading
import time

import salvataggi
import stagioni

HERE = os.path.dirname(os.path.abspath(__file__))


def read_json(path, default):
    try:
        with open(path, encoding="utf-8") as f:
            return json.load(f)
    except (OSError, ValueError):
        return default


def scrivi_json(path, dati):
    if os.path.exists(path):
        shutil.copyfile(path, path + ".bak")
    salvataggi.scrivi_byte(path, json.dumps(dati, ensure_ascii=False, indent=1).encode("utf-8"))


# ------------------------------------------------------------- layout dei tasti
TASTI_JSON = os.path.join(HERE, "tasti.json")
# nome della funzione in DV4 (Data/TTasti.DB) → id della funzione in SpikeLabs
TASTI_DV4 = {
    "=": "val-uguale", "-": "val-meno", "/": "val-slash", "+": "val-piu", "#": "val-punto", "!": "val-ex",
    "a": "pre-osp", "*": "pre-casa",
    "fine azione sx": "fine-sx", "fine azione dx": "fine-dx",
    "rotaz sx +": "rot-sx+", "rotaz sx -": "rot-sx-", "rotaz dx +": "rot-dx+", "rotaz dx -": "rot-dx-",
    "difesalibero sx": "lib-dif-sx", "difesalibero dx": "lib-dif-dx",
    "dig libero 2 lft": "lib2-dif-sx", "dig libero 2 rgt": "lib2-dif-dx",
}


def tasti_dv4():
    r"""Legge il layout dei tasti di DataVolley 4 (tabella Paradox Data\TTasti.DB)."""
    path = os.path.join(os.path.dirname(stagioni.DV4_SEASONS), "Data", "TTasti.DB")
    if not os.path.exists(path):
        return {"trovati": False, "layout": {}, "non_importate": []}
    import paradox
    layout, fuori = {}, []
    for r in paradox.read_table(path):
        f = re.sub(r"\s+", " ", str(r.get("Funzione") or "")).strip()
        k = (r.get("Tasto") or "").strip()
        if not k:
            continue
        fid = TASTI_DV4.get(f) if f in ("=", "-", "/", "+", "#", "!", "a", "*") else TASTI_DV4.get(f.lower())
        if fid:
            layout[k] = fid
        else:
            fuori.append(f)                       # funzioni di DV4 che SpikeLabs non ha (es. Punti sx +)
    return {"trovati": True, "layout": layout, "non_importate": sorted(set(fuori))}


def tasti_leggi():
    return read_json(TASTI_JSON, {}).get("layout", {})


def tasti_salva(layout):
    scrivi_json(TASTI_JSON, {"layout": layout})
    return {"tasti": len(layout)}


# ------------------------------------------------- impostazioni della rilevazione
# Come la rilevazione aiuta lo scoutman (battuta proposta, alzata/difese/muro automatici, tempi e
# direzioni collegate...): un file solo per questo PC, come tasti.json. Se manca valgono i predefiniti,
# che stanno in web/scout.js (IMPOSTAZIONI_DEF).
IMPOSTAZIONI_JSON = os.path.join(HERE, "impostazioni.json")


def impostazioni_leggi():
    return read_json(IMPOSTAZIONI_JSON, {})


def impostazioni_salva(valori):
    scrivi_json(IMPOSTAZIONI_JSON, valori)
    return {"impostazioni": len(valori)}


# Preferenze generali dell'utente (pagina Preferenze, richiesta del 2026-11-12): le scelte che prima
# stavano nel browser (localStorage) o fisse nel codice. Elenco e valori predefiniti in web/comune.js
# (PREF_SCHEMA); qui solo i valori cambiati. Accanto a studio.py, quindi viaggia con la cartella.
PREFERENZE_JSON = os.environ.get("SPIKELABS_PREFERENZE") or os.path.join(HERE, "preferenze.json")   # variabile solo per le prove
_PREF_LOCK = threading.Lock()


def preferenze_leggi():
    return read_json(PREFERENZE_JSON, {})


def preferenze_salva(valori, tutte=False):
    """valori = {chiave: valore}; None = torna al predefinito. tutte = sostituisce il file."""
    with _PREF_LOCK:
        cur = {} if tutte else preferenze_leggi()
        for k, v in (valori or {}).items():
            if v is None:
                cur.pop(k, None)
            else:
                cur[k] = v
        scrivi_json(PREFERENZE_JSON, cur)
        return {"valori": cur}


# ------------------------------------------------- stessa squadra con nomi diversi
# Nelle stagioni la stessa squadra può avere nomi diversi ("Aquila Bronte Volley" / "Aquila Volley Bronte"):
# l'utente sceglie quali unire e con che nome; le analisi le contano come una squadra sola.
ALIAS_JSON = os.path.join(HERE, "squadre-alias.json")


def alias_leggi():
    return read_json(ALIAS_JSON, {})


def alias_salva(alias):
    scrivi_json(ALIAS_JSON, alias)
    return {"alias": len(alias)}


# ------------------------------------------------- impostazioni dei montaggi di questo PC
# montaggi.json accanto a studio.py: solo la sovraimpressione. I montaggi salvati stanno nella
# cartella della stagione (vedi "analisi e montaggi salvati").
RICERCHE_JSON = os.path.join(HERE, "montaggi.json")


def montaggi_salva(chiave, valore):
    """Riscrive una voce di montaggi.json (ricerche o grafica) lasciando le altre come sono."""
    tutto = read_json(RICERCHE_JSON, {})
    tutto[chiave] = valore
    scrivi_json(RICERCHE_JSON, tutto)


# impostazioni della sovraimpressione (logo o nome, cartello iniziale, cosa mostrare sugli spezzoni)
def grafica_leggi():
    return read_json(RICERCHE_JSON, {}).get("grafica", {})


def grafica_salva(g):
    montaggi_salva("grafica", g)
    return {"ok": True}


# mappe di conversione salvate (come la "struttura di conversione" di DV4, manuale 12.2):
# si tengono per riusarle col prossimo file dello stesso scoutman.
CONVERSIONI_JSON = os.path.join(HERE, "conversioni.json")


def mappe_leggi():
    return read_json(CONVERSIONI_JSON, {}).get("mappe", [])


def mappe_scrivi(mappe):
    scrivi_json(CONVERSIONI_JSON, {"mappe": mappe})


def mappe_salva(body):
    nome = (body.get("nome") or "").strip()
    if not nome:
        raise ValueError("Nome della mappa obbligatorio")
    mappe = [m for m in mappe_leggi() if m.get("nome") != nome]
    mappe.append({"nome": nome, "stagione": body.get("stagione", ""), "da_file": body.get("da_file", ""),
                  "quando": time.strftime("%Y-%m-%d %H:%M"),
                  "combinazioni": body.get("combinazioni", {}), "chiamate": body.get("chiamate", {})})
    mappe.sort(key=lambda m: m["nome"].lower())
    mappe_scrivi(mappe)
    return {"ok": True, "mappe": mappe}


def mappe_elimina(nome):
    mappe = [m for m in mappe_leggi() if m.get("nome") != nome]
    mappe_scrivi(mappe)
    return {"ok": True, "mappe": mappe}
