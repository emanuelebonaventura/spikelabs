"""Percorsi di SpikeLabs che devono funzionare su più PC (l'utente 2026-10-16: "avrò due PC con cui lavorare,
mi serve che sia trasportabile").

- RADICE: la cartella che contiene dv4-studio e dv4-vision-tracker. Può stare su Google Drive: dentro ci sono
  programma, stagioni, modello e materiale del motore (dati/*.npz, dati/calibrazioni).
- LOCALE: %LOCALAPPDATA%\\SpikeLabs (Linux: ~/.local/share/SpikeLabs), solo di questo PC e fuori da Drive: Python (venv), cache dei video convertiti,
  pc.json con le cartelle dei video di questo PC.
- I video non viaggiano: ogni PC ha la sua copia, anche in cartelle diverse. Un percorso di video che su questo PC
  non esiste (Camera0= del .dvw, partite.json) si ritrova per NOME DEL FILE nelle cartelle dei video di questo PC.
  Il .dvw non si riscrive, così i due PC non si contendono il percorso.
- Le calibrazioni stanno in dati/calibrazioni/<nome del video>.calibration.json, così il modello si riaddestra
  su tutti e due i PC anche senza i video. Restano valide quelle vecchie accanto al video.
"""
import json
import os
import sys
import threading
import time

import sistema

HERE = os.path.dirname(os.path.abspath(__file__))
RADICE = os.path.dirname(HERE)
DATI = os.path.join(HERE, "dati")
CALIBRAZIONI = os.path.join(DATI, "calibrazioni")
LOCALE = sistema.cartella_locale()
PC_JSON = os.path.join(LOCALE, "pc.json")
os.makedirs(CALIBRAZIONI, exist_ok=True)
VIDEO_EXT = (".mp4", ".avi", ".mkv", ".mov", ".mts", ".m4v", ".wmv", ".mpg", ".mpeg")


def python_exe(finestra=False):
    """Il Python di SpikeLabs su questo PC: quello installato in LOCALE (Installa SpikeLabs.bat), se no il .venv
    vecchio accanto al motore, se no quello che sta girando. finestra=True → pythonw.exe (Windows)."""
    for v in (os.path.join(LOCALE, "venv"), os.path.join(HERE, ".venv")):
        py, sp = sistema.python_di(v, finestra), sistema.pacchetti_di(v)
        # solo un'installazione completa (2026-10-19: un venv a metà, senza ffmpeg e lightgbm, bloccava tutto)
        if os.path.exists(py) and all(
                os.path.isdir(os.path.join(sp, m)) for m in ("imageio_ffmpeg", "lightgbm", "cv2")):
            return py
    exe = sys.executable
    alt = os.path.join(os.path.dirname(exe), os.path.basename(sistema.python_di("", finestra)))
    return alt if os.path.exists(alt) else exe


# ------------------------------------------------------------------ impostazioni di questo PC
def leggi_pc():
    try:
        with open(PC_JSON, encoding="utf-8") as f:
            return json.load(f)
    except (OSError, ValueError):
        return {}


def scrivi_pc(dati):
    os.makedirs(LOCALE, exist_ok=True)
    tmp = PC_JSON + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(dati, f, ensure_ascii=False, indent=2)
    os.replace(tmp, PC_JSON)
    _indice.update(t=0)


def cartelle_video():
    return [c for c in leggi_pc().get("cartelle_video", []) if c]


def imposta_cartelle_video(cartelle):
    d = leggi_pc()
    d["cartelle_video"] = [os.path.normpath(c) for c in cartelle if c and c.strip()]
    scrivi_pc(d)


# ------------------------------------------------------------------ video per nome
_indice = {"t": 0, "mappa": {}}
_lock = threading.Lock()


def _costruisci():
    mappa = {}
    for c in cartelle_video():
        for root, dirs, files in os.walk(c):
            dirs[:] = [d for d in dirs if not d.startswith(".")]
            for f in files:
                if f.lower().endswith(VIDEO_EXT):
                    mappa.setdefault(f.lower(), os.path.join(root, f))
    _indice.update(t=time.time(), mappa=mappa)


def trova_video(path, accanto=None):
    """Il video su questo PC: il percorso scritto se esiste, se no lo stesso nome di file nella cartella `accanto`
    (quella della partita) e poi nelle cartelle dei video (l'indice si rifà al massimo ogni 20 s quando un nome non
    si trova). Se non c'è, il percorso com'era."""
    if not path:
        return path
    path = sistema.nativo(path, RADICE)
    if os.path.exists(path):
        return path
    nome = os.path.basename(path.replace("\\", "/")).lower()
    if not nome:
        return path
    if accanto:
        v = os.path.join(accanto, os.path.basename(path.replace("\\", "/")))
        if os.path.isfile(v):
            return v
        v = _jolly_in(accanto, nome) if "?" in nome else None
        if v:
            return v
    if "?" in nome:
        v = _con_jolly(path, nome)
        if v:
            return v
    with _lock:
        v = _indice["mappa"].get(nome)
        if (not v or not os.path.exists(v)) and time.time() - _indice["t"] > 20:
            _costruisci()
            v = _indice["mappa"].get(nome)
    return v if v and os.path.exists(v) else path


def _schema_jolly(nome):
    return "".join("[" + c + "]" if c in "[]*" else c for c in nome)


def _jolly_in(cartella, nome):
    """Il primo file della cartella che corrisponde al nome con '?' (nome in minuscolo), o None."""
    import fnmatch
    try:
        for f in os.listdir(cartella):
            if fnmatch.fnmatchcase(f.lower(), _schema_jolly(nome)):
                return os.path.join(cartella, f)
    except OSError:
        pass
    return None


def _con_jolly(path, nome):
    """Il .dvw è in cp1252: i caratteri che non ci stanno (es. '⧸' dei video scaricati da YouTube, 2026-11-09)
    diventano '?'. Qui '?' vale un carattere qualsiasi: prima nella cartella scritta, poi nelle cartelle dei video."""
    import fnmatch
    schema = _schema_jolly(nome)
    v = _jolly_in(os.path.dirname(os.path.normpath(path)), nome)
    if v:
        return v
    with _lock:
        if time.time() - _indice["t"] > 20:
            _costruisci()
        for k, v in _indice["mappa"].items():
            if fnmatch.fnmatchcase(k, schema) and os.path.exists(v):
                return v
    return None


def video_trovato(path):
    """(percorso su questo PC, True se trovato con la ricerca per nome)."""
    v = trova_video(path)
    return v, bool(v and path and os.path.exists(v) and os.path.normcase(v) != os.path.normcase(path))


# ------------------------------------------------------------------ calibrazioni
def calibrazione_di(video):
    """Dove sta (o andrà) la calibrazione di un video: dati/calibrazioni/<nome del video>.calibration.json."""
    stem = os.path.splitext(os.path.basename((video or "").replace("\\", "/")))[0]
    return os.path.join(CALIBRAZIONI, stem + ".calibration.json")


def trova_calibrazione(scritta, video):
    """La calibrazione su questo PC: quella scritta in partite.json se c'è, se no quella con il nome del video in
    dati/calibrazioni, se no quella accanto al video. Se non c'è da nessuna parte, dove va creata."""
    cand = [scritta]
    if video:
        cand += [calibrazione_di(video), os.path.splitext(video)[0] + ".calibration.json"]
        v = trova_video(video)
        if v != video:
            cand.append(os.path.splitext(v)[0] + ".calibration.json")
    for c in cand:
        if c and os.path.exists(c):
            return c
    return calibrazione_di(video) if video else scritta


# ------------------------------------------------------------------ percorsi in partite.json
def relativo(path):
    """Per partite.json: relativo a dati/ se il file sta dentro RADICE, se no com'è (i video si ritrovano per nome)."""
    if not path:
        return path
    a = os.path.abspath(path)
    try:
        if os.path.commonpath([os.path.normcase(a), os.path.normcase(RADICE)]) == os.path.normcase(RADICE):
            return os.path.relpath(a, DATI)
    except ValueError:                       # dischi diversi
        pass
    return path


def risolvi(info, base=DATI):
    """Una voce di partite.json con i percorsi di questo PC (dvw relativi a dati/, video per nome, calibrazione)."""
    p = dict(info)
    for k in ("dvw", "dvw_non_sync", "dvw_verita", "video", "calibrazione"):
        if isinstance(p.get(k), str) and p[k]:
            p[k] = os.path.normpath(os.path.join(base, sistema.nativo(p[k], RADICE)))
    if p.get("video"):
        p["video"] = trova_video(p["video"])
    if p.get("video") or p.get("calibrazione"):
        p["calibrazione"] = trova_calibrazione(p.get("calibrazione"), p.get("video"))
    return p


# ------------------------------------------------------------------ file accessori delle partite
# Richiesta dell'utente 2026-10-28 ("nella cartella scout si crea un casino"): copie .bak e registri (.stime.json,
# .revisione.json, .correzione.json) non stanno più accanto ai .dvw ma nella sottocartella nascosta ".spikelabs"
# della stessa cartella. In lettura vale anche il posto vecchio, accanto al file (partite di prima, DV4 Sync).
NASCOSTA = ".spikelabs"


def _nascondi(cartella):
    if not sistema.WINDOWS:                              # il punto davanti al nome basta
        return
    try:
        import ctypes
        ctypes.windll.kernel32.SetFileAttributesW(cartella, 0x2)      # FILE_ATTRIBUTE_HIDDEN
    except Exception:  # noqa: BLE001
        pass


def accessorio(path, crea=False):
    """Posto di un file accessorio (es. "<dir>/x - sync.stime.json" → "<dir>/.spikelabs/x - sync.stime.json").
    Se c'è solo quello vecchio accanto al .dvw e non si deve scrivere, si legge quello."""
    d, f = os.path.split(path)
    if os.path.basename(d) == NASCOSTA:                   # già dentro (es. il .stime.json del file sync nascosto)
        if crea and not os.path.isdir(d):
            os.makedirs(d, exist_ok=True)
            _nascondi(d)
        return path
    nuovo = os.path.join(d, NASCOSTA, f)
    if crea:
        if not os.path.isdir(os.path.join(d, NASCOSTA)):
            os.makedirs(os.path.join(d, NASCOSTA), exist_ok=True)
            _nascondi(os.path.join(d, NASCOSTA))
        if not os.path.exists(nuovo) and os.path.exists(path):
            os.replace(path, nuovo)                       # si porta dentro il vecchio, così non ne restano due
        return nuovo
    return nuovo if os.path.exists(nuovo) or not os.path.exists(path) else path


def base_scout(path):
    """Lo scout di una versione della partita: "<dir>/<nome> - corretto.dvw" o "<dir>/.spikelabs/<nome> - sync.dvw"
    → "<dir>/<nome>.dvw"."""
    d, f = os.path.split(path)
    if os.path.basename(d) == NASCOSTA:
        d = os.path.dirname(d)
    root, ext = os.path.splitext(f)
    for suf in (" - corretto", " - sync"):
        if root.endswith(suf):
            root = root[:-len(suf)]
    return os.path.join(d, root + (ext or ".dvw"))


def sync_di(path, crea=False):
    """File sync di una partita (stima dei timecode del motore). Serve solo al programma, quindi sta nella cartella
    nascosta: "<dir>/.spikelabs/<nome> - sync.dvw" (decisione dell'utente 2026-11-29). In lettura vale ancora quello
    vecchio accanto allo scout; con crea=True quello vecchio si sposta dentro."""
    b = base_scout(path)
    root, ext = os.path.splitext(b)
    return accessorio(root + " - sync" + ext, crea)


def bak(path):
    """Posto della copia .bak di un file (si crea la cartella)."""
    return accessorio(path + ".bak", crea=True)


def nome_partita(dvw):
    """Nome della cartella di una partita: il nome dello scout senza "&", " - sync", " - corretto"."""
    root = os.path.splitext(os.path.basename(dvw))[0]
    for suf in (" - corretto", " - sync"):
        if root.endswith(suf):
            root = root[:-len(suf)]
    return root.lstrip("&").strip() or root


def in_cartella_partita(dvw):
    """Vero se il .dvw sta nella cartella della sua partita (scout/<sottocartella>/<partita>/<file>)."""
    return os.path.basename(os.path.dirname(os.path.abspath(dvw))) == nome_partita(dvw)


def cartella_utente(dvw, scout):
    """Sottocartella scelta dall'utente dentro scout/ (Andata, Amichevoli…), senza la cartella della partita."""
    d = os.path.dirname(os.path.abspath(dvw))
    if in_cartella_partita(dvw):
        d = os.path.dirname(d)
    rel = os.path.relpath(d, os.path.abspath(scout))
    return "" if rel in (".", "") else rel


def sostituisci(tmp, path):
    """os.replace con qualche tentativo: su Windows fallisce se antivirus o un'altra lettura tengono aperto il file."""
    for k in range(6):
        try:
            return os.replace(tmp, path)
        except PermissionError:
            if k == 5:
                raise
            time.sleep(0.05 * (k + 1))
