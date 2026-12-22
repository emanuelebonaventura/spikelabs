"""Scrittura dei file delle partite: lucchetto per partita, controllo delle sovrascritture, versioni precedenti.

- lock(path): un lucchetto per PARTITA (scout, corretto e sync insieme, rientrante): il salvataggio dello scout
  scrive anche negli altri due file (propaga.py), quindi un lucchetto per file non basta.
- versione(path…): impronta del contenuto. La pagina la riceve all'apertura e la rimanda al salvataggio; se il file
  nel frattempo è cambiato si solleva Conflitto (HTTP 409) e non si scrive niente.
- conserva(path): prima di sovrascrivere, copia del file com'è. La prima copia in assoluto è <nome>.dvw.bak e non si
  tocca più; le altre stanno in .spikelabs/versioni/, con estensione .bak così condivisione, rilascio e copia delle
  stagioni le saltano già.
- scrivi_byte(path, dati): file temporaneo accanto, scaricato su disco (fsync), poi sostituzione.
"""
import contextlib
import datetime
import hashlib
import os
import re
import shutil
import tempfile
import threading
import time

import percorsi  # noqa: E402  (cartella del motore già nel path)

VERSIONI = "versioni"
INTERVALLO_S = 600          # in rilevazione si salva a ogni codice: una versione ogni 10 minuti, non una per codice
TIENI = 20                  # le ultime versioni, sempre
TIENI_GIORNI = 30           # più l'ultima di ogni giorno, per questi giorni
_FMT = "%Y%m%d-%H%M%S-%f"
_RX = re.compile(r"^(?P<file>.+\.dvw)\.(?P<t>\d{8}-\d{6}-\d{6})(?:\.(?P<motivo>[a-z-]+))?\.bak$", re.I)

_guardia = threading.Lock()
_locks = {}


class Conflitto(Exception):
    """Il file è cambiato dopo l'apertura nella pagina che ora vuole salvare."""

    def __init__(self, path, attuale):
        self.path, self.attuale = path, attuale
        super().__init__("La partita è stata modificata in un'altra finestra dopo l'apertura in questa: nessun file sovrascritto")


def lock(path):
    chiave = os.path.normcase(os.path.abspath(percorsi.base_scout(path)))
    with _guardia:
        return _locks.setdefault(chiave, threading.RLock())


def versione(*paths):
    """Impronta del contenuto dei file (un file che manca conta come vuoto)."""
    h = hashlib.sha1()
    for p in paths:
        try:
            with open(p, "rb") as f:
                h.update(f.read())
        except FileNotFoundError:
            pass
        h.update(b"\0|\0")
    return h.hexdigest()[:20]


def controlla(body, attuale, path):
    """Conflitto se la pagina ha aperto una versione diversa da quella sul disco (`sovrascrivi` = scelta dell'utente)."""
    if body.get("versione") and body["versione"] != attuale and not body.get("sovrascrivi"):
        raise Conflitto(path, attuale)


def sostituisci(tmp, path):
    """os.replace con qualche tentativo: su Windows fallisce se antivirus o un'altra lettura tengono aperto il file."""
    for k in range(6):
        try:
            return os.replace(tmp, path)
        except PermissionError:
            if k == 5:
                raise
            time.sleep(0.05 * (k + 1))


def scrivi_byte(path, dati):
    d = os.path.dirname(os.path.abspath(path))
    os.makedirs(d, exist_ok=True)
    fd, tmp = tempfile.mkstemp(prefix=".spikelabs_", suffix=".tmp", dir=d)
    try:
        with os.fdopen(fd, "wb") as f:
            f.write(dati)
            f.flush()
            os.fsync(f.fileno())
        sostituisci(tmp, path)
    except BaseException:
        with contextlib.suppress(OSError):
            os.remove(tmp)
        raise


# ------------------------------------------------------------------ versioni precedenti
def _cartella(path, crea=False):
    d = os.path.dirname(os.path.abspath(path))
    if os.path.basename(d) != percorsi.NASCOSTA:
        d = os.path.join(d, percorsi.NASCOSTA)
    if crea and not os.path.isdir(d):
        os.makedirs(d, exist_ok=True)
        percorsi._nascondi(d)
    d = os.path.join(d, VERSIONI)
    if crea:
        os.makedirs(d, exist_ok=True)
    return d


def _registro(path):
    """Registro del Post-scout che accompagna un file corretto ("" per gli altri file)."""
    return percorsi.accessorio(path[:-4] + ".correzione.json") if path.lower().endswith(" - corretto.dvw") else ""


def _elenco_file(path):
    """[(istante, motivo, nome del file)] delle versioni di `path`, dalla più recente."""
    d, base, out = _cartella(path), os.path.normcase(os.path.basename(path)), []
    if not os.path.isdir(d):
        return out
    for f in os.listdir(d):
        m = _RX.match(f)
        if m and m["motivo"] != "registro" and os.path.normcase(m["file"]) == base:
            out.append((datetime.datetime.strptime(m["t"], _FMT), m["motivo"] or "", f))
    return sorted(out, reverse=True)


def _togli_vecchie(path, adesso):
    d, giorni = _cartella(path), set()
    for k, (t, _motivo, f) in enumerate(_elenco_file(path)):
        nuovo_giorno = t.date() not in giorni
        giorni.add(t.date())
        if k < TIENI or (nuovo_giorno and (adesso - t).days < TIENI_GIORNI):
            continue
        for x in (f, f[:-4] + ".registro.bak"):
            with contextlib.suppress(OSError):
                os.remove(os.path.join(d, x))


def conserva(path, motivo="", forza=False, dati=None, registro=None):
    """Copia di `path` com'è adesso, prima di sovrascriverlo. forza = anche se l'ultima versione è recente (operazioni
    su tutta la partita). dati/registro = contenuto da conservare al posto del file (modifiche scartate da una pagina)."""
    if dati is None:
        if not os.path.exists(path):
            return None
        if not os.path.exists(percorsi.bak(path)):
            shutil.copyfile(path, percorsi.bak(path))
        if path.lower().endswith(" - sync.dvw"):            # stime del motore: si rigenerano
            return None
    ultime, adesso = _elenco_file(path), datetime.datetime.now()
    if ultime and not forza and 0 <= (adesso - ultime[0][0]).total_seconds() < INTERVALLO_S:
        return None
    if dati is None:
        with open(path, "rb") as f:
            dati = f.read()
        rp = _registro(path)
        if rp and os.path.exists(rp):
            with open(rp, "rb") as f:
                registro = f.read()
    d = _cartella(path, crea=True)
    nome = f"{os.path.basename(path)}.{adesso.strftime(_FMT)}{'.' + motivo if motivo else ''}"
    if registro:
        scrivi_byte(os.path.join(d, nome + ".registro.bak"), registro)
    scrivi_byte(os.path.join(d, nome + ".bak"), dati)
    _togli_vecchie(path, adesso)
    return nome + ".bak"


def elenco(path):
    """Versioni di un file della partita: [{id, quando, motivo, byte}], la copia originale (.bak) in fondo."""
    d, out = _cartella(path), []
    for t, motivo, f in _elenco_file(path):
        out.append({"id": f, "quando": t.strftime("%d/%m/%Y %H:%M"), "motivo": motivo, "path": os.path.join(d, f)})
    b = percorsi.accessorio(path + ".bak")
    if os.path.exists(b):
        out.append({"id": "originale", "motivo": "originale", "path": b,
                    "quando": datetime.datetime.fromtimestamp(os.path.getmtime(b)).strftime("%d/%m/%Y %H:%M")})
    return out


def contenuto(path, ident):
    """(byte del .dvw, byte del registro o None) della versione `ident` di `path`; l'id deve essere nell'elenco."""
    v = next((x for x in elenco(path) if x["id"] == ident), None)
    if v is None:
        raise ValueError("Versione non trovata")
    with open(v["path"], "rb") as f:
        dvw = f.read()
    rp = v["path"][:-4] + ".registro.bak"
    if ident == "originale" or not os.path.exists(rp):
        return dvw, None
    with open(rp, "rb") as f:
        return dvw, f.read()
