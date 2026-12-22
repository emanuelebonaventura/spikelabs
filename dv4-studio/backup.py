"""Copia di sicurezza giornaliera di quello che non si può rifare: stagioni (partite, file corretti, registri, squadre,
analisi e montaggi salvati), impostazioni, calibrazioni e partite del motore. Senza video, cache e versioni precedenti.

Un file SpikeLabs-<PC>-AAAA-MM-GG.zip al giorno, riscritto durante la giornata se qualcosa è cambiato (controllo ogni
30 minuti e all'uscita). Restano le ultime 30 copie e l'ultima di ogni mese per un anno.
Cartella predefinita: un altro disco fisico di questo PC; senza, OneDrive se è in uso; senza, il disco stesso
(segnalato: non protegge dal guasto del disco). La scelta sta in %LOCALAPPDATA%\\SpikeLabs\\backup.json.
"""
import contextlib
import ctypes
import datetime
import hashlib
import json
import os
import re
import shutil
import socket
import threading
import time
import zipfile

import percorsi  # noqa: E402  (cartella del motore già nel path)
import stagioni

HERE = os.path.dirname(os.path.abspath(__file__))
CONF = os.environ.get("SPIKELABS_BACKUP") or os.path.join(percorsi.LOCALE, "backup.json")      # variabile solo per le prove
CARTELLA = "SpikeLabs-backup"
CONTROLLO_S = 1800
GIORNI, MESI = 30, 12
MAX_BYTE = 50 * 1024 * 1024
VIDEO_EXT = (".mp4", ".avi", ".mov", ".mkv", ".m4v", ".mts", ".m2ts", ".ts", ".wmv", ".mpg", ".mpeg")
SALTA_EXT = VIDEO_EXT + (".tmp", ".part")
IMPOSTAZIONI = ("preferenze.json", "impostazioni.json", "tasti.json", "montaggi.json", "conversioni.json", "squadre-alias.json")
LEGGIMI = """Copia di sicurezza di SpikeLabs.

stagioni\\       partite (.dvw), file corretti, registri, squadre, analisi e montaggi salvati
impostazioni\\   preferenze, tasti e impostazioni
motore\\         partite, calibrazioni e scout di addestramento del motore video

Ripristino di una partita: estrarre la sua cartella da stagioni\\<stagione>\\scout\\ nella stessa posizione dentro
dv4-studio\\stagioni\\. Le partite .dvw si aprono anche con DataVolley 4. I video non sono compresi.
"""
_lock = threading.Lock()
_errore = {"testo": ""}


def _conf():
    try:
        with open(CONF, encoding="utf-8") as f:
            return json.load(f)
    except (OSError, ValueError):
        return {}


def _scrivi_conf(**kw):
    c = {**_conf(), **kw}
    os.makedirs(os.path.dirname(CONF), exist_ok=True)
    with open(CONF + ".tmp", "w", encoding="utf-8") as f:
        json.dump(c, f, ensure_ascii=False, indent=1)
    os.replace(CONF + ".tmp", CONF)
    return c


# ------------------------------------------------------------------ dove
def disco_fisico(path):
    """Numero del disco fisico su cui sta `path` (None se non si riesce a leggere)."""
    unita = os.path.splitdrive(os.path.abspath(path))[0]
    if os.name != "nt" or not re.fullmatch(r"[A-Za-z]:", unita):
        return None
    k = ctypes.WinDLL("kernel32", use_last_error=True)
    k.CreateFileW.restype = ctypes.c_void_p
    h = k.CreateFileW("\\\\.\\" + unita, 0, 3, None, 3, 0, None)
    if h in (None, ctypes.c_void_p(-1).value):
        return None
    try:
        out, letti = (ctypes.c_uint32 * 3)(), ctypes.c_uint32()       # STORAGE_DEVICE_NUMBER: tipo, disco, partizione
        ok = k.DeviceIoControl(ctypes.c_void_p(h), 0x2D1080, None, 0, out, 12, ctypes.byref(letti), None)
        return out[1] if ok else None
    finally:
        k.CloseHandle(ctypes.c_void_p(h))


def _onedrive():
    d = os.environ.get("OneDrive") or ""
    try:
        return d if d and any(f.lower() != "desktop.ini" for f in os.listdir(d)) else ""
    except OSError:
        return ""


def predefinita():
    qui, altri = disco_fisico(stagioni.ROOT), []
    if os.name == "nt" and qui is not None:
        for n in range(26):
            r = chr(65 + n) + ":\\"
            if ctypes.windll.kernel32.GetDriveTypeW(r) != 3:                   # 3 = disco fisso
                continue
            d = disco_fisico(r)
            with contextlib.suppress(OSError):
                libero = shutil.disk_usage(r).free
                if d is not None and d != qui and libero > 5e9:
                    altri.append((libero, r))
    base = max(altri)[1] if altri else _onedrive() or percorsi.LOCALE
    return os.path.join(base, CARTELLA)


def _stesso_disco(cartella):
    od = _onedrive()
    if od and os.path.normcase(os.path.abspath(cartella)).startswith(os.path.normcase(od) + os.sep):
        return False
    a, b = disco_fisico(cartella), disco_fisico(stagioni.ROOT)
    return a is not None and a == b


# ------------------------------------------------------------------ cosa
def _file():
    """[(percorso, nome nello zip)] di tutto quello che va nella copia."""
    out = []

    def cartella(radice, dentro, solo=None):
        for cart, sotto, files in os.walk(radice):
            sotto[:] = sorted(s for s in sotto if s != "versioni" and not s.startswith(".spikelabs-"))
            for f in sorted(files):
                p = os.path.join(cart, f)
                n = f.lower()
                if n.endswith(SALTA_EXT) or (solo and not n.endswith(solo)):
                    continue
                with contextlib.suppress(OSError):
                    if os.path.getsize(p) <= MAX_BYTE:
                        out.append((p, dentro + "/" + os.path.relpath(p, radice).replace(os.sep, "/")))
    cartella(stagioni.ROOT, "stagioni")
    for f in IMPOSTAZIONI:
        if os.path.isfile(os.path.join(HERE, f)):
            out.append((os.path.join(HERE, f), "impostazioni/" + f))
    if os.path.isfile(os.path.join(percorsi.DATI, "partite.json")):
        out.append((os.path.join(percorsi.DATI, "partite.json"), "motore/partite.json"))
    for s in ("calibrazioni", "addestramento"):
        cartella(os.path.join(percorsi.DATI, s), "motore/" + s, (".json", ".dvw"))
    return out


def _firma(files):
    h = hashlib.sha1()
    for p, n in files:
        with contextlib.suppress(OSError):
            st = os.stat(p)
            h.update(f"{n}|{st.st_size}|{st.st_mtime_ns}\n".encode())
    return h.hexdigest()


def _prefisso():
    return f"SpikeLabs-{re.sub(r'[^A-Za-z0-9_-]', '_', socket.gethostname())}-"


def copie(cartella):
    """Copie di questo PC nella cartella, dalla più recente: [(data, percorso)]."""
    pre, out = _prefisso(), []
    with contextlib.suppress(OSError):
        for f in os.listdir(cartella):
            m = re.fullmatch(re.escape(pre) + r"(\d{4}-\d\d-\d\d)\.zip", f)
            if m:
                out.append((datetime.date.fromisoformat(m[1]), os.path.join(cartella, f)))
    return sorted(out, reverse=True)


def _togli_vecchie(cartella):
    mesi = set()
    for k, (g, p) in enumerate(copie(cartella)):
        nuovo_mese = (g.year, g.month) not in mesi
        mesi.add((g.year, g.month))
        if k >= GIORNI and not (nuovo_mese and len(mesi) <= MESI):
            with contextlib.suppress(OSError):
                os.remove(p)


def esegui(solo_se_serve=False):
    """Scrive la copia di oggi. solo_se_serve = niente se la copia attiva è spenta o non è cambiato nulla dall'ultima."""
    with _lock:
        c = _conf()
        if solo_se_serve and not c.get("attivo", True):
            return None
        try:
            files = _file()
            partite = sum(1 for _, n in files if n.startswith("stagioni/") and n.lower().endswith(".dvw") and "/.spikelabs/" not in n)
            if not partite:
                return None                                       # stagioni vuote o non raggiungibili: le copie buone restano
            cart = c.get("cartella") or predefinita()
            radice = os.path.splitdrive(os.path.abspath(cart))[0] + os.sep
            if not os.path.isdir(radice):
                raise OSError(f"disco {radice} non collegato")
            firma = _firma(files)
            dest = os.path.join(cart, f"{_prefisso()}{datetime.date.today().isoformat()}.zip")
            ultime = copie(cart)
            if solo_se_serve and c.get("firma") == firma and ultime:
                _errore["testo"] = ""
                return None
            os.makedirs(cart, exist_ok=True)
            tmp = dest + ".tmp"
            with zipfile.ZipFile(tmp, "w", zipfile.ZIP_DEFLATED, compresslevel=6) as z:
                z.writestr("LEGGIMI.txt", LEGGIMI)
                for p, n in files:
                    with contextlib.suppress(FileNotFoundError):  # tolto mentre si copia (temporanei, partita spostata)
                        z.write(p, n)
            with zipfile.ZipFile(tmp) as z:
                rotto = z.testzip()
            if rotto:
                raise OSError(f"copia non leggibile: {rotto}")
            os.replace(tmp, dest)
            _togli_vecchie(cart)
            _scrivi_conf(cartella=cart, firma=firma, quando=time.strftime("%d/%m/%Y %H:%M"), partite=partite)
            _errore["testo"] = ""
            return {"file": dest, "byte": os.path.getsize(dest), "partite": partite}
        except Exception as e:  # noqa: BLE001
            _errore["testo"] = str(e)
            if not solo_se_serve:
                raise
            return {"errore": str(e)}


def stato():
    c = _conf()
    cart = c.get("cartella") or predefinita()
    L = copie(cart)
    giorni = (datetime.date.today() - L[0][0]).days if L else None
    return {"attivo": c.get("attivo", True), "cartella": cart, "stesso_disco": _stesso_disco(cart), "quando": c.get("quando", ""),
            "partite": c.get("partite", 0), "copie": len(L), "byte": os.path.getsize(L[0][1]) if L else 0,
            "prima": L[-1][0].strftime("%d/%m/%Y") if L else "", "giorni": giorni, "errore": _errore["testo"]}


def configura(attivo=None, cartella=None):
    if attivo is not None:
        _scrivi_conf(attivo=bool(attivo))
    if cartella:
        cartella = os.path.abspath(cartella)
        d = os.path.normcase(cartella) + os.sep
        if d.startswith(os.path.normcase(os.path.abspath(stagioni.ROOT)) + os.sep):
            raise ValueError("Cartella dentro le stagioni: scegliere un altro disco o un'altra cartella")
        _scrivi_conf(cartella=cartella, firma="")
    return stato()


def avvia(evento):
    """Controllo periodico in sottofondo (solo sul server dell'utente, non su quelli di prova)."""
    def giro():
        time.sleep(45)                                            # prima l'apertura dell'app
        while True:
            r = esegui(solo_se_serve=True)
            if r:
                evento("backup-errore" if r.get("errore") else "backup", "server", **r)
            time.sleep(CONTROLLO_S)
    threading.Thread(target=giro, daemon=True, name="backup").start()
