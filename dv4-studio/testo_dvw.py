"""Testo dei .dvw e dei .sq: ANSI cp1252, come li scrive DataVolley 4.

Gestore d'errore "dvw" per open()/encode()/decode(), al posto di "replace":
- lettura: i cinque byte che cp1252 non definisce (81 8D 8F 90 9D) restano se stessi, così riscrivendo il file tornano
  uguali invece di diventare "?";
- scrittura: una lettera che cp1252 non ha diventa la più vicina (Đorđević → Dordevic, Łódź → Lódz); "?" solo dove
  non ce n'è una (altri alfabeti).
La riga Camera0= fa eccezione: nel percorso del video un carattere che non ci sta deve restare "?", perché
percorsi.trova_video lo tratta come jolly quando cerca il file.
"""
import codecs
import unicodedata

ENC = "cp1252"
_LETTERE = str.maketrans({"Đ": "D", "đ": "d", "Ł": "L", "ł": "l", "Ħ": "H", "ħ": "h", "ı": "i", "Ŧ": "T", "ŧ": "t",
                          "Ŋ": "N", "ŋ": "n", "ĸ": "k", "ẞ": "SS", "Ə": "E", "ə": "e", "−": "-", "‐": "-", "‑": "-",
                          "―": "-", "′": "'", "″": '"', "ʼ": "'", "ʻ": "'"})


def _vicina(c):
    s = "".join(x for x in unicodedata.normalize("NFKD", c.translate(_LETTERE)) if not unicodedata.combining(x))
    try:
        s.encode(ENC)
    except UnicodeEncodeError:
        return "?"
    # un segno combinante isolato sparisce; separatore di campo e fine riga non devono nascere da qui
    return "?" if any(x in s for x in ";\r\n") else s


def _gestore(e):
    if isinstance(e, UnicodeDecodeError):
        return "".join(chr(b) for b in e.object[e.start:e.end]), e.end
    if isinstance(e, UnicodeEncodeError):
        c = e.object[e.start]
        return (bytes([ord(c)]) if 0x80 <= ord(c) <= 0x9F else _vicina(c)), e.start + 1
    raise e


codecs.register_error("dvw", _gestore)


def codifica(testo):
    """Testo di un .dvw → byte (la riga Camera0= con "?" jolly)."""
    if "Camera0=" not in testo:
        return testo.encode(ENC, "dvw")
    return b"".join(r.encode(ENC, "replace" if r.startswith("Camera0=") else "dvw") for r in testo.splitlines(keepends=True))


def adattato(testo):
    """Come il testo risulta nel file."""
    return (testo or "").encode(ENC, "dvw").decode(ENC, "dvw")


def adattati(*testi):
    """[[scritto dall'utente, nel file]] dei testi che il formato non può contenere così come sono."""
    out = []
    for t in testi:
        if isinstance(t, str) and adattato(t) != t and [t, adattato(t)] not in out:
            out.append([t, adattato(t)])
    return out
