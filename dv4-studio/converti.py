"""Converte un .dvw nelle combinazioni e nelle basi di una stagione di SpikeLabs.

Perché serve (richiesta dell'utente 2026-10-12): una partita rilevata con un'altra
impostazione usa altri codici per le stesse cose — nel suo file `XX` è "super z4", che
nella stagione si chiama `C5` "super in posto 4". Finché i due mondi convivono, nei
Montaggi i filtri per combinazione sono un minestrone. Qui si riscrive il file con i
codici della stagione, così le partite si possono mescolare e filtrare insieme.

Come funziona:
  - `analizza` dice quali combinazioni e basi il file usa davvero (contando i tocchi nello
    scout) e per ognuna propone quella della stagione che le somiglia di più;
  - `converti` scrive un file nuovo: l'originale non si tocca mai. Cambia solo i due
    caratteri della combinazione dentro i codici (e, se si vuole, tipo e zona di partenza,
    che in DataVolley fanno parte del significato della combinazione) e sostituisce le
    sezioni [3ATTACKCOMBINATION] e [3SETTERCALL] con le tabelle della stagione.

Il resto del file (intestazioni, giocatori, tempi, coordinate, orari) resta identico:
si lavora sul testo riga per riga, non si ricompone il .dvw da capo.
"""
import difflib
import os
import re

from stagioni import riga_chiamata, riga_combinazione

ENC = "cp1252"
# posizioni fisse nel codice normalizzato: squadra(1) numero(2) fondamentale(1) tipo(1)
# valutazione(1) combinazione(2) attaccante(1) partenza(1) arrivo(1) sottozona(1) ...
I_TIPO, I_COMBO, I_PARTENZA = 4, 6, 9
RE_CODICE = re.compile(r"^[*a]\d\d[SREABDF]")


def _norm(s):
    return " ".join(str(s or "").lower().split())


def leggi_sezioni(path):
    with open(path, encoding=ENC, errors="replace") as f:
        testo = f.read()
    return testo


def _sezione(testo, nome):
    i = testo.find("[" + nome + "]")
    if i < 0:
        return None, None
    j = testo.find("\n[3", i + 1)
    return i, (len(testo) if j < 0 else j + 1)


def usi(path):
    """Quante volte ogni combinazione e ogni base compaiono nello scout del file."""
    testo = leggi_sezioni(path)
    i, _ = _sezione(testo, "3SCOUT")
    scout = testo[i:] if i is not None else ""
    comb, call = {}, {}
    for riga in scout.splitlines()[1:]:
        cod = riga.split(";")[0]
        if not RE_CODICE.match(cod):
            continue
        k = cod[I_COMBO:I_COMBO + 2].replace("~", "").strip()
        if not k:
            continue
        (call if k[0] == "K" else comb)[k.upper()] = (call if k[0] == "K" else comb).get(k.upper(), 0) + 1
    return comb, call


def proposta(c, scelte):
    """La combinazione della stagione che somiglia di più a quella del file.
    Prima si guarda il significato (tipo di palla, zona, attaccante servito, seconda
    linea), poi la descrizione; il codice uguale conta solo se anche il senso coincide."""
    def simile(s):
        return difflib.SequenceMatcher(None, _norm(s.get("descrizione")), _norm(c.get("descrizione"))).ratio()

    stesso_senso = [s for s in scelte
                    if s.get("tipo") == c.get("tipo") and s.get("zona") == c.get("zona")
                    and (s.get("attaccante") or "-") == (c.get("attaccante") or "-")
                    and bool(s.get("seconda_linea")) == bool(c.get("seconda_linea"))]
    uguale = next((s for s in stesso_senso if s["codice"].upper() == c["codice"].upper()), None)
    if uguale:
        return uguale["codice"], "alta", "stesso codice e stesso significato"
    if stesso_senso:
        best = max(stesso_senso, key=simile)
        r = simile(best)
        return best["codice"], ("alta" if r > 0.55 else "media"), f"stesso tipo, zona e attaccante servito ({r:.0%} di somiglianza nel nome)"
    quasi = [s for s in scelte if s.get("tipo") == c.get("tipo")
             and (s.get("attaccante") or "-") == (c.get("attaccante") or "-")]
    if quasi:
        best = max(quasi, key=simile)
        return best["codice"], "bassa", "stesso tipo e attaccante servito, ma zona diversa"
    return "", "nessuna", "nessuna corrispondenza nella stagione"


def proposta_base(c, scelte):
    stesso = next((s for s in scelte if s["codice"].upper() == c["codice"].upper()), None)
    if stesso:
        return stesso["codice"], "alta", "stesso codice"
    if not scelte:
        return "", "nessuna", "la stagione non ha basi"
    best = max(scelte, key=lambda s: difflib.SequenceMatcher(None, _norm(s.get("descrizione")), _norm(c.get("descrizione"))).ratio())
    r = difflib.SequenceMatcher(None, _norm(best.get("descrizione")), _norm(c.get("descrizione"))).ratio()
    return (best["codice"], "media" if r > 0.5 else "bassa", f"{r:.0%} di somiglianza nel nome")


def analizza(st, path, combos_file, calls_file):
    """Il piano della conversione: cosa usa il file e cosa diventerebbe nella stagione."""
    u_comb, u_call = usi(path)
    scelte_c, scelte_k = st.get("combinazioni", []), st.get("chiamate", [])

    def riga(c, usate, prop):
        cod, sic, perche = prop
        dest = next((s for s in (scelte_c if c["codice"][0] != "K" else scelte_k)
                     if s["codice"].upper() == cod.upper()), None)
        return {"codice": c["codice"], "descrizione": c.get("descrizione", ""), "tipo": c.get("tipo", ""),
                "zona": c.get("zona"), "attaccante": c.get("attaccante", ""), "usi": usate,
                "proposta": cod, "sicurezza": sic, "perche": perche,
                "proposta_descrizione": dest.get("descrizione", "") if dest else ""}

    comb = [riga(c, u_comb.get(c["codice"].upper(), 0), proposta(c, scelte_c)) for c in combos_file]
    call = [riga(c, u_call.get(c["codice"].upper(), 0), proposta_base(c, scelte_k)) for c in calls_file]
    comb.sort(key=lambda x: (-x["usi"], x["codice"]))
    call.sort(key=lambda x: (-x["usi"], x["codice"]))
    return {"combinazioni": comb, "chiamate": call,
            "scelte": {"combinazioni": [{"codice": s["codice"], "descrizione": s.get("descrizione", ""),
                                         "tipo": s.get("tipo", ""), "zona": s.get("zona"),
                                         "attaccante": s.get("attaccante", "")} for s in scelte_c],
                       "chiamate": [{"codice": s["codice"], "descrizione": s.get("descrizione", "")} for s in scelte_k]},
            "usati": {"combinazioni": sum(u_comb.values()), "chiamate": sum(u_call.values())}}


def converti(st, path, out, mappa, adatta=True):
    """Scrive `out` con i codici della stagione. `mappa`: {codice del file: codice della
    stagione}; un valore vuoto vuol dire "lascia com'è". `adatta`: porta anche il tipo di
    palla e la zona di partenza a quelli della combinazione scelta."""
    testo = leggi_sezioni(path)
    crlf = "\r\n" if "\r\n" in testo else "\n"
    per_codice = {s["codice"].upper(): s for s in st.get("combinazioni", [])}
    per_base = {s["codice"].upper(): s for s in st.get("chiamate", [])}
    mappa = {k.upper(): (v or "").upper() for k, v in (mappa or {}).items()}

    i, j = _sezione(testo, "3SCOUT")
    if i is None:
        raise ValueError("il file non ha la sezione [3SCOUT]")
    testa, scout = testo[:i], testo[i:]
    u_comb, u_call = usi(path)

    cambi, tocchi, adattati = {}, 0, 0
    fuori = []
    righe = scout.split(crlf)
    for n, riga in enumerate(righe):
        if not RE_CODICE.match(riga.split(";")[0]):
            continue
        campi = riga.split(";")
        cod = campi[0]
        fond = cod[3] if len(cod) > 3 else ""
        if fond not in ("A", "E"):
            continue
        vecchio = cod[I_COMBO:I_COMBO + 2].replace("~", "").strip().upper()
        if not vecchio or vecchio not in mappa or not mappa[vecchio] or mappa[vecchio] == vecchio:
            continue
        if (fond == "E") != vecchio.startswith("K"):
            continue
        nuovo = mappa[vecchio][:2]
        c = list(cod)
        c[I_COMBO:I_COMBO + 2] = list(nuovo.ljust(2, "~"))
        s = per_base.get(nuovo) if fond == "E" else per_codice.get(nuovo)
        if adatta and s and fond == "A":
            if s.get("tipo") and c[I_TIPO] != s["tipo"]:
                c[I_TIPO] = s["tipo"]
                adattati += 1
            if s.get("zona") and len(c) > I_PARTENZA and c[I_PARTENZA] not in ("", "~"):
                if c[I_PARTENZA] != str(s["zona"]):
                    c[I_PARTENZA] = str(s["zona"])
                    adattati += 1
        campi[0] = "".join(c).rstrip("~")
        righe[n] = ";".join(campi)
        cambi[vecchio] = cambi.get(vecchio, 0) + 1
        tocchi += 1
    scout = crlf.join(righe)

    # le tabelle: quelle della stagione prendono il posto di quelle del file
    for nome, chiave, componi in (("3ATTACKCOMBINATION", "combinazioni", riga_combinazione),
                                  ("3SETTERCALL", "chiamate", lambda x: riga_chiamata(x, con_note=False))):
        a, b = _sezione(testa, nome)
        if a is None:
            continue
        corpo = crlf.join(componi(x) for x in st.get(chiave, []))
        testa = testa[:a] + "[" + nome + "]" + crlf + (corpo + crlf if corpo else "") + testa[b:]

    tutti = dict(u_comb)
    tutti.update(u_call)
    for k, n in sorted(tutti.items(), key=lambda x: -x[1]):
        if n and not mappa.get(k):
            fuori.append({"codice": k, "usi": n})

    tmp = out + ".tmp"
    with open(tmp, "w", encoding=ENC, errors="replace", newline="") as f:
        f.write(testa + scout)
    os.replace(tmp, out)
    return {"out": out, "nome": os.path.basename(out), "tocchi": tocchi, "adattati": adattati,
            "cambi": cambi, "non_convertiti": fuori}
