"""SpikeLabs: revisione degli spezzoni video dello scout (.dvw) — server locale + interfaccia web.

Avvio:  pythonw studio.py   (apre una finestra di Chrome in modalità app su http://127.0.0.1:8765)
        python studio.py --no-window   (solo server, per sviluppo)

Regole (vedi CLAUDE.md):
  - il .dvw ORIGINALE non si tocca mai: le correzioni vanno in "<nome> - sync.dvw"
    (creato copiando l'originale se manca); al primo salvataggio si tiene una copia .bak;
  - si riscrive solo il campo del tempo video delle righe cambiate (dvw.Match.set_video_time);
  - i video che il browser non legge (XVID/AVI) vengono convertiti una volta in MP4 H.264
    mantenendo i tempi originali (-fps_mode passthrough), in cache/video/.
"""
import argparse
import contextlib
import functools
import datetime
import hashlib
import json
import mimetypes
import os
import re
import shutil
import signal
import socket
import subprocess
import sys
import threading
import time
import urllib.parse
import webbrowser
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

HERE = os.path.dirname(os.path.abspath(__file__))
TRACKER = os.path.join(os.path.dirname(HERE), "dv4-vision-tracker")
DATI = os.path.join(TRACKER, "dati")
PARTITE_JSON = os.path.join(DATI, "partite.json")
WEB = os.path.join(HERE, "web")
sys.path.insert(0, TRACKER)
import percorsi  # noqa: E402
import sistema  # noqa: E402
# cache dei video convertiti: di questo PC, fuori dalla cartella che va su Drive (percorsi.LOCALE);
# la vecchia dv4-studio/cache vale finché c'è (si sposta a server spento)
CACHE = os.path.join(percorsi.LOCALE, "cache")
if not os.path.isdir(CACHE) and os.path.isdir(os.path.join(HERE, "cache")):
    CACHE = os.path.join(HERE, "cache")
VENV_PY = percorsi.python_exe()
PORT = 8765
NO_WINDOW = sistema.NASCOSTO
# lavori in sottofondo (motore, addestramento, conversioni): priorità sotto il normale (BELOW_NORMAL_PRIORITY_CLASS,
# ereditata dai loro ffmpeg) perché, con il PC carico, Chrome (Rilevazione, Post-scout) e la registrazione vengano
# prima; senza contesa vanno alla stessa velocità
SOTTOFONDO = sistema.SOTTOFONDO               # su Linux la priorità la dà sistema.basso(comando)

sys.path.insert(0, TRACKER)
from dvw import Match  # noqa: E402

sys.path.insert(0, HERE)
import dvw_scrivi  # noqa: E402
import salvataggi  # noqa: E402
import testo_dvw  # noqa: E402
import propaga  # noqa: E402
import squadra_partita  # noqa: E402
import bozza_partita  # noqa: E402
import montaggio  # noqa: E402
import stagioni  # noqa: E402
import converti  # noqa: E402
import tabellino  # noqa: E402
import video  # noqa: E402
import telefono  # noqa: E402
# HLS locale della registrazione dalla telecamera: diretta e differita nella Rilevazione (720p, poco peso)
video.CATTURA.hls_def = {"dir": os.path.join(CACHE, "live", "hls"), "altezza": 720, "br": "1800k", "seg": 1}
import panchina  # noqa: E402
import posizioni  # noqa: E402
import diario  # noqa: E402
import foglio_gara  # noqa: E402
import condivisione  # noqa: E402
from aggiornamenti import (aggiornamenti_config, aggiornamenti_installa, aggiornamenti_lavoro,  # noqa: E402
                           aggiornamenti_pubblica, aggiornamenti_stato, aggiornamenti_verifica)
from impostazioni import (alias_leggi, alias_salva, grafica_leggi, grafica_salva, impostazioni_leggi,  # noqa: E402
                          impostazioni_salva, mappe_elimina, mappe_leggi, mappe_salva, preferenze_leggi,
                          preferenze_salva, read_json, tasti_dv4, tasti_leggi, tasti_salva)
import backup  # noqa: E402
import collections  # noqa: E402

_last_ping = time.time()
_jobs = {}            # nome → {"tipo", "stato", "avanzamento", "messaggio"}
_lock = threading.Lock()


# --------------------------------------------------------------------- partite
# Un elenco Partite chiamava load_partite() ~32 volte (partite.json letto e risolto ogni volta, ~900 controlli su
# disco). Dentro `with partite_condivise():` (elenchi in sola lettura: home_list, motore_elenco) il thread legge e
# risolve una volta sola e condivide lo stesso dizionario; fuori, ogni chiamata rilegge come sempre (chi modifica
# il risultato non tocca quello degli altri).
_partite_tl = threading.local()


@contextlib.contextmanager
def partite_condivise():
    fuori = getattr(_partite_tl, "dati", None) is None
    if fuori:
        _partite_tl.dati = False                             # si legge alla prima chiamata
    try:
        yield
    finally:
        if fuori:
            _partite_tl.dati = None


def con_partite_condivise(f):
    @functools.wraps(f)
    def g(*a, **k):
        with partite_condivise():
            return f(*a, **k)
    return g


def load_partite():
    memo = getattr(_partite_tl, "dati", None)
    if memo:
        return memo
    with open(PARTITE_JSON, encoding="utf-8") as f:
        data = json.load(f)
    out = {}
    for name, info in data.items():
        if name.startswith("_") or not isinstance(info, dict):
            continue
        out[name] = percorsi.risolvi(info, DATI)            # video per nome e calibrazione su questo PC
    if memo is False:
        _partite_tl.dati = out
    return out


def sync_path(dvw, crea=False):
    """File sync della partita: in .spikelabs (percorsi.sync_di), lo stesso che scrive sincronizza.output_path."""
    return percorsi.sync_di(dvw, crea)


# ----------------------------------------------------------------------- video
_codec_cache = {}
CODEC_JSON = os.path.join(CACHE, "codec.json")
try:
    with open(CODEC_JSON, encoding="utf-8") as _f:
        _codec_disk = json.load(_f)
except (OSError, ValueError):
    _codec_disk = {}


def ffmpeg():
    try:
        import imageio_ffmpeg
        return imageio_ffmpeg.get_ffmpeg_exe()
    except ImportError:
        return shutil.which("ffmpeg")


def codec_of(path):
    if path in _codec_cache:
        return _codec_cache[path]
    # su disco, per non rileggere ogni video a ogni avvio (chiave: percorso + dimensione + data)
    key = f"{path}|{os.path.getsize(path)}|{int(os.path.getmtime(path))}" if os.path.exists(path) else None
    if key and key in _codec_disk:
        _codec_cache[path], _codec_cache[path + "#dur"] = _codec_disk[key]
        return _codec_cache[path]
    ff = ffmpeg()
    if not ff or not key:
        # non si ricorda: un video non raggiungibile in quel momento restava "da convertire" fino al
        # riavvio, e la conversione partiva senza durata (2026-10-21: avanzamento fermo al 99%)
        return None
    r = subprocess.run([ff, "-hide_banner", "-i", path], capture_output=True, text=True, errors="ignore",
                       creationflags=NO_WINDOW)
    m = re.search(r"Video: (\w+)", r.stderr)
    codec = m.group(1) if m else None
    if not codec:
        return None                                    # file illeggibile adesso (es. in copia): si riprova la volta dopo
    d = re.search(r"Duration: (\d+):(\d+):([\d.]+)", r.stderr)
    _codec_cache[path + "#dur"] = int(d.group(1)) * 3600 + int(d.group(2)) * 60 + float(d.group(3)) if d else None
    _codec_cache[path] = codec
    _codec_disk[key] = [codec, _codec_cache.get(path + "#dur")]
    os.makedirs(CACHE, exist_ok=True)
    with open(CODEC_JSON, "w", encoding="utf-8") as f:
        json.dump(_codec_disk, f)
    return codec


def web_video(name, info):
    """(percorso da servire, serve conversione?)"""
    src = info.get("video")
    if not src or not os.path.exists(src):
        return None, False
    if codec_of(src) == "h264" and src.lower().endswith((".mp4", ".mov", ".m4v")):
        return src, False
    conv = os.path.join(CACHE, "video", f"{name}.mp4")
    return (conv, False) if os.path.exists(conv) else (None, True)


def start_conversion(name, info):
    with _lock:
        if _jobs.get(name, {}).get("stato") == "in corso":
            return
        _jobs[name] = {"tipo": "conversione", "stato": "in corso", "avanzamento": 0, "messaggio": "avvio…"}

    def run():
        # un errore prima di ffmpeg lasciava il lavoro "in corso" a 0 per sempre (2026-10-19: venv senza ffmpeg)
        try:
            converti()
        except Exception as e:
            with _lock:
                _jobs[name].update(stato="errore", avanzamento=0, messaggio=f"conversione non riuscita: {e}")

    def converti():
        if not ffmpeg():
            raise RuntimeError("ffmpeg non trovato nell'installazione di Python")
        src = info["video"]
        codec_of(src)
        dur = _codec_cache.get(src + "#dur")          # None: durata non letta, si dicono solo i minuti fatti
        os.makedirs(os.path.join(CACHE, "video"), exist_ok=True)
        tmp = os.path.join(CACHE, "video", f"{name}.part.mp4")
        out = os.path.join(CACHE, "video", f"{name}.mp4")
        # passthrough: ogni fotogramma tiene il suo tempo originale (negli AVI con fotogrammi
        # mancanti il conteggio non coincide con l'orologio del video, che è quello di DV4)
        cmd = [ffmpeg(), "-hide_banner", "-y", "-i", src, "-map", "0:v:0", "-an", "-c:v", "libx264", "-preset", "veryfast",
               "-crf", "23", "-pix_fmt", "yuv420p", "-fps_mode", "passthrough", "-movflags", "+faststart", tmp]
        p = subprocess.Popen(sistema.basso(cmd), stderr=subprocess.PIPE, text=True, errors="ignore", creationflags=SOTTOFONDO)
        for line in p.stderr:
            m = re.search(r"time=(\d+):(\d+):([\d.]+)", line)
            if m:
                t = int(m.group(1)) * 3600 + int(m.group(2)) * 60 + float(m.group(3))
                with _lock:
                    if dur:
                        _jobs[name].update(avanzamento=min(99, int(100 * t / dur)), messaggio=f"{t / 60:.0f}/{dur / 60:.0f} min")
                    else:
                        _jobs[name].update(messaggio=f"{t / 60:.0f} min convertiti")
        ok = p.wait() == 0 and os.path.exists(tmp)
        if ok:
            os.replace(tmp, out)
        with _lock:
            _jobs[name].update(stato="fatto" if ok else "errore", avanzamento=100 if ok else 0,
                               messaggio="video pronto" if ok else "conversione non riuscita")

    threading.Thread(target=run, daemon=True).start()


def start_sync(name, dopo=None, mancanti=False):
    """Sincronizzazione nel motore; mancanti=True = solo la ricerca degli attacchi non scritti (sync invariato)."""
    tipo = "mancanti" if mancanti else "sincronizzazione"
    with _lock:
        cur = _jobs.get(name) or {}
        if cur.get("stato") == "in corso" and cur.get("tipo") in ("sincronizzazione", "mancanti"):
            return
        _jobs[name] = {"tipo": tipo, "stato": "in corso", "avanzamento": 2,
                       "messaggio": "Avvio ricerca attacchi non scritti…" if mancanti else "Avvio sincronizzazione…"}

    def run():
        p = subprocess.Popen(sistema.basso([VENV_PY, "-u", os.path.join(TRACKER, "sincronizza.py"), name] + (["--mancanti"] if mancanti else [])), cwd=TRACKER,
                             stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, errors="ignore",
                             creationflags=SOTTOFONDO, env={**os.environ, "PYTHONIOENCODING": "utf-8"})
        last = ""
        for line in p.stdout:
            s = line.strip()
            if not s:
                continue
            last = s
            low = s.lower()
            m = re.search(r"(\d+)/(\d+) scambi", s)
            mn = re.search(r"attacchi non scritti: (\d+)/(\d+)", s)
            with _lock:
                cur_p = _jobs[name].get("avanzamento", 0)
                if mn:
                    pct = int(30 + 65 * int(mn.group(1)) / max(int(mn.group(2)), 1)) if mancanti else 96
                    _jobs[name]["avanzamento"] = max(cur_p, min(96, pct))
                    _jobs[name]["messaggio"] = f"Ricerca attacchi non scritti: {mn.group(1)}/{mn.group(2)} scambi"
                elif m:
                    tot = max(int(m.group(2)), 1)
                    pct = int(25 + 70 * int(m.group(1)) / tot)
                    _jobs[name]["avanzamento"] = max(cur_p, min(95, pct))
                    _jobs[name]["messaggio"] = f"Stima timecode: {m.group(1)}/{m.group(2)} scambi"
                elif "caricamento modello" in low:
                    _jobs[name]["avanzamento"] = max(cur_p, 5)
                    _jobs[name]["messaggio"] = "Caricamento modello e dati della partita…"
                elif "calcolo tracce" in low:
                    _jobs[name]["avanzamento"] = max(cur_p, 10)
                    _jobs[name]["messaggio"] = "Calcolo tracce e salti dei giocatori…"
                elif "ricerca battute nel video (1/2)" in low:
                    _jobs[name]["avanzamento"] = max(cur_p, 20)
                    _jobs[name]["messaggio"] = "Ricerca battute nel video (1/2)…"
                elif "ricerca battute nel video (2/2)" in low:
                    _jobs[name]["avanzamento"] = max(cur_p, 35)
                    _jobs[name]["messaggio"] = "Ricerca battute nel video (2/2)…"
                elif "riallineamento delle battute" in low:
                    _jobs[name]["avanzamento"] = max(cur_p, 15)
                    _jobs[name]["messaggio"] = "Riallineamento delle battute nel video…"
                elif "controllo dei lati" in low:
                    _jobs[name]["avanzamento"] = max(cur_p, 20)
                    _jobs[name]["messaggio"] = "Controllo dei lati del campo…"
                elif "salvataggio file sync" in low:
                    _jobs[name]["avanzamento"] = max(cur_p, 97)
                    _jobs[name]["messaggio"] = "Salvataggio file sync…"
                else:
                    _jobs[name]["messaggio"] = last[-120:]
        ok = p.wait() == 0
        msg = ("Ricerca attacchi non scritti completata" if mancanti else "File sync pronto") if ok else last[-200:]
        if ok and dopo:
            try:
                msg = dopo() or msg
            except Exception as e:  # noqa: BLE001
                ok, msg = False, f"Sincronizzazione eseguita, copia nella stagione non riuscita: {e}"
        with _lock:
            _jobs[name].update(stato="fatto" if ok else "errore", avanzamento=100 if ok else 0, messaggio=msg)

    threading.Thread(target=run, daemon=True).start()


# ------------------------------------------------------------------------ scout
def players(m):
    out = {}
    for sec, team in (("3PLAYERS-H", "*"), ("3PLAYERS-V", "a")):
        for line in m.section_lines(sec):
            f = line.split(";")
            if len(f) > 10 and f[1].strip().isdigit():
                out[f"{team}{int(f[1]):02d}"] = (f[9].strip().title() + " " + f[10].strip()[:1] + ".").strip()
    return out


def side_files(path):
    root = os.path.splitext(path)[0]
    return percorsi.accessorio(root + ".stime.json", crea=True), percorsi.accessorio(root + ".revisione.json", crea=True)


def tracker_name(path):
    """La partita di DV4 Sync (partite.json) a cui appartiene questo .dvw, se c'è."""
    n = os.path.normcase(os.path.abspath(path))
    for name, info in load_partite().items():
        for k in ("dvw", "dvw_non_sync"):
            v = info.get(k)
            if v and n in (os.path.normcase(v), os.path.normcase(sync_path(v))):
                return name
    return None


def cartella_partita(path):
    """La cartella della partita di un .dvw (per i file in .spikelabs, quella che la contiene)."""
    d = os.path.dirname(os.path.abspath(path))
    return os.path.dirname(d) if os.path.basename(d).lower() == ".spikelabs" else d


def dvw_video_scritto(path):
    """Il percorso del video com'è scritto nel .dvw ([3VIDEO] Camera0=...), senza cercarlo."""
    try:
        with open(path, encoding="cp1252", errors="replace") as f:
            txt = f.read().split("[3SCOUT]")[0]
        sec = txt.split("[3VIDEO]")[1] if "[3VIDEO]" in txt else ""
        for l in sec.splitlines():
            if "=" in l:
                return l.split("=", 1)[1].strip()
    except OSError:
        pass
    return ""


def dvw_video(path):
    """Il video del .dvw su questo PC: percorso scritto, poi stesso nome nella cartella della partita e nelle cartelle
    dei video. Se non si trova, il percorso scritto."""
    return percorsi.trova_video(dvw_video_scritto(path), cartella_partita(path))


def video_for(path):
    """{url, conversione, conv:{tipo, chiave}, file} del video di una partita (da DV4 Sync o dal .dvw)."""
    name = tracker_name(path)
    if name:
        info = load_partite()[name]
        v, conv = web_video(name, info)
        return {"url": "/video/" + urllib.parse.quote(name) if v else None, "conversione": conv,
                "conv": {"tipo": "partita", "chiave": name}, "file": info.get("video")}
    vp = dvw_video(path)
    v, conv = media_video(vp)
    return {"url": "/media?path=" + urllib.parse.quote(vp) if v else None, "conversione": conv,
            "conv": {"tipo": "file", "chiave": media_key(vp) if vp else None, "path": vp}, "file": vp}


# ------------------------------------------------------------------ video di un file qualsiasi
def media_key(path):
    import hashlib
    return "f_" + hashlib.sha1(os.path.abspath(path).lower().encode("utf-8")).hexdigest()[:12]


def media_video(path):
    """(percorso da servire, serve conversione?) per un video qualsiasi (rilevazione con video)."""
    path = percorsi.trova_video(path)                  # su un altro PC: lo stesso file nelle cartelle dei video
    if not path or not os.path.exists(path):
        return None, False
    # lo stesso video di una partita di DV4 Sync (partita importata nella stagione): si usa la sua
    # conversione, se c'è già, invece di rifarla (un XVID sono 10-15 minuti)
    n = os.path.normcase(os.path.abspath(path))
    for name, info in load_partite().items():
        if info.get("video") and os.path.normcase(os.path.abspath(info["video"])) == n:
            v, conv = web_video(name, info)
            if v:
                return v, conv
    return web_video(media_key(path), {"video": path})


def tracker_per_file(path):
    """La partita di DV4 Sync con lo stesso nome di file (per una partita importata nella stagione):
    serve solo a "Genera sincronizzazione", che parte dall'analisi video fatta in DV4 Sync."""
    base = os.path.basename(path)
    if base.lower().endswith(" - sync.dvw"):
        base = base[:-len(" - sync.dvw")] + ".dvw"
    for name, info in load_partite().items():
        for k in ("dvw", "dvw_non_sync"):
            if info.get(k) and os.path.basename(info[k]).lower() == base.lower():
                return name
    return None


def sincronizza_file(path):
    """"Genera sincronizzazione" per una partita della stagione: la stima dei tempi la fa DV4 Sync
    (serve la sua analisi video), poi il risultato si copia accanto al file della stagione come
    "<nome> - sync.dvw", con lo stesso video. Solo se la versione sync non c'è ancora: rigenerarla
    sopra a una esistente perderebbe le correzioni fatte a mano."""
    base = percorsi.base_scout(path) if path.lower().endswith(" - sync.dvw") else path
    name = tracker_name(base) or tracker_per_file(base)
    if not name:
        raise ValueError("Analisi video della partita non eseguita")
    dest = sync_path(base, crea=True)
    info = load_partite()[name]
    fuori_stagione = os.path.normcase(os.path.abspath(info["dvw"])) == os.path.normcase(os.path.abspath(base))
    if os.path.exists(dest) and not fuori_stagione:
        raise ValueError("File sync già presente: la rigenerazione sovrascriverebbe le correzioni")

    def copia():
        src = sync_path(info["dvw"])
        shutil.copyfile(src, dest)
        for a, b in zip(side_files(src), side_files(dest)):
            if os.path.exists(a) and a != b:
                shutil.copyfile(a, b)
        vp = dvw_video(base)
        if vp:
            collega_video(dest, vp)
        if os.path.exists(percorsi.bak(dest)):
            os.remove(percorsi.bak(dest))              # file nuovo: il .bak di collega_video non serve
        return "file sync generato: " + os.path.basename(dest)

    start_sync(name, None if fuori_stagione else copia)
    return {"ok": True, "chiave": name, "file": dest}


# ------------------------------------------------- analisi video (il motore, prima "DV4 Sync")
# Richiesta dell'utente 2026-10-15: un solo programma. Ogni partita della stagione si calibra, si
# analizza (giocatori, palla, movimento) e si sincronizza da qui, senza aggiungerla prima in DV4 Sync.
# Il motore lavora sulle partite di dv4-vision-tracker/dati/partite.json: una partita della stagione ci
# viene scritta al primo "Analizza" o "Calibra" (chiave sl_…, dvw = il file della stagione), così il
# "<nome> - sync.dvw" del motore nasce direttamente accanto al file della stagione.
PASSI = (("persone", "Giocatori"), ("palla", "Palla"), ("segnali", "Movimento"))


def _base_dvw(path):
    return percorsi.base_scout(path) if path.lower().endswith(" - sync.dvw") else path


def _amichevole(path):
    testo = os.path.basename(path).lower()
    try:
        testo += " ".join(Match(path).section_lines("3MATCH")).lower()
    except Exception:  # noqa: BLE001
        pass
    return "amichevol" in testo


def _video_motore(info, base):
    """Il video su cui lavora il motore: quello di partite.json se c'è ancora, se no quello collegato
    nel .dvw (Santa Teresa: il video è stato spostato da Amichevoli in Aquila Video)."""
    for v in ((info or {}).get("video"), dvw_video(base)):
        if v and os.path.exists(v):
            return v
    return (info or {}).get("video") or dvw_video(base)


def motore_nome(path, crea=False):
    """La partita del motore per questo .dvw della stagione; con crea=True la aggiunge a partite.json
    (o, se c'era già ma il suo video è stato spostato, ci scrive il video collegato nel .dvw)."""
    base = _base_dvw(path)
    name = tracker_name(base) or tracker_per_file(base)
    if name and crea:
        info = load_partite()[name]
        vp = _video_motore(info, base)
        if vp != info.get("video") and os.path.exists(vp):
            cal = info.get("calibrazione")
            _imposta_partita(name, video=vp, calibrazione=percorsi.relativo(cal if cal and os.path.exists(cal) else percorsi.trova_calibrazione(None, vp)))
    if name or not crea:
        return name
    vp = dvw_video(base)
    if not vp or not os.path.exists(vp):
        raise ValueError("Video non collegato alla partita")
    slug = re.sub(r"[^a-z0-9]+", "_", os.path.splitext(os.path.basename(base))[0].lower()).strip("_")[:40]
    name = "sl_" + slug + "_" + hashlib.md5(os.path.normcase(os.path.abspath(base)).encode()).hexdigest()[:6]
    titolo = " – ".join(Match(base).teams)
    with _lock:
        with open(PARTITE_JSON, encoding="utf-8") as f:
            data = json.load(f)
        data[name] = {"descrizione": "Partita di SpikeLabs: " + titolo, "dvw": percorsi.relativo(os.path.abspath(base)), "video": vp,
                      "calibrazione": percorsi.relativo(percorsi.trova_calibrazione(None, vp)),
                      "battute_vere": [], "alzate_vere": [],
                      # amichevoli: di solito non si cambia campo (Santa Teresa, JON-TIE); ufficiali: ogni set
                      "cambio_campo": False if _amichevole(base) else None,
                      "addestramento": False, "nota_addestramento": "aggiunta da SpikeLabs", "titolo": titolo}
        tmp = PARTITE_JSON + ".tmp"
        with open(tmp, "w", encoding="utf-8") as f:
            json.dump(data, f, ensure_ascii=False, indent=2)
        os.replace(tmp, PARTITE_JSON)
    return name


def _imposta_partita(name, **campi):
    with _lock:
        with open(PARTITE_JSON, encoding="utf-8") as f:
            data = json.load(f)
        # i file dentro la cartella di SpikeLabs con il percorso relativo (vale su tutti e due i PC)
        data[name].update({k: (percorsi.relativo(v) if k in ("dvw", "dvw_verita", "dvw_non_sync", "calibrazione") and isinstance(v, str) else v)
                           for k, v in campi.items()})
        tmp = PARTITE_JSON + ".tmp"
        with open(tmp, "w", encoding="utf-8") as f:
            json.dump(data, f, ensure_ascii=False, indent=2)
        os.replace(tmp, PARTITE_JSON)


_QUOTA_BATT = {}


def quota_battute(path):
    """Quota di scambi con la ricezione a più di 1 s dalla battuta nello scout (battute.quota_non_allineate),
    con cache per data di modifica. Sopra il 20% la sincronizzazione ritrova le battute nel video."""
    try:
        if not path or not os.path.exists(path):
            return None
        k = (os.path.normcase(os.path.abspath(path)), os.path.getmtime(path))
        if k not in _QUOTA_BATT:
            import battute
            _QUOTA_BATT[k] = round(battute.quota_non_allineate(Match(path)), 3)
        return _QUOTA_BATT[k]
    except Exception:
        return None


def motore_stato(path):
    """Calibrazione, passi dell'analisi (con avanzamento) e sincronizzazione di una partita della stagione."""
    import pannello
    base = _base_dvw(path)
    name = motore_nome(base)
    info = load_partite().get(name) if name else None
    vp = _video_motore(info, base)
    cal = (info or {}).get("calibrazione")
    if not (cal and os.path.exists(cal)) and vp:
        cal = percorsi.trova_calibrazione(cal, vp)
    cal_ok, errore = bool(cal and os.path.exists(cal)), None
    if cal_ok:
        try:
            with open(cal, encoding="utf-8") as f:
                errore = json.load(f).get("rms_error_px")
        except (OSError, ValueError):
            cal_ok = False
    passi = []
    for k, titolo in PASSI:
        if info:
            stato, pct, testo = pannello.step_status(k, name, info)
        else:
            stato, pct, testo = ("bloccato", 0, "serve la calibrazione") if k == "segnali" and not cal_ok else ("dafare", 0, "da fare")
        passi.append({"chiave": k, "titolo": titolo, "stato": stato, "pct": round(pct), "testo": testo})
    sp = sync_path(base)
    with _lock:
        lavoro = dict(_jobs[name]) if name in _jobs else None
    return {"chiave": name, "video": vp, "video_ok": bool(vp and os.path.exists(vp)),
            "calibrazione": {"fatta": cal_ok, "errore": errore}, "passi": passi,
            "analizzata": cal_ok and all(p["stato"] == "fatto" for p in passi),
            "sync": sp if os.path.exists(sp) else None, "lavoro": lavoro,
            "cambio_campo": info.get("cambio_campo") if info else (False if _amichevole(base) else None),
            "battute": info.get("battute") if info else None, "quota_battute": quota_battute(base),
            "insegna": bool(info and info.get("alzate_vere") and info.get("addestramento", True)),
            "insegna_da": (info.get("dvw_verita") or info.get("dvw")) if info else None,
            "corretto": corretto_path(base) if os.path.exists(corretto_path(base)) else None,
            "modello": modello_stato(),
            "nel_motore": bool(info) and os.path.normcase(os.path.abspath(info["dvw"])) == os.path.normcase(os.path.abspath(base))}


# ------------------------------------------------------------------ scout automatico dal video (pagina /bozza)
def _bozza_file(name, ext):
    return os.path.join(TRACKER, "dati", f"bozza_{name}.{ext}")


def bozza_stato(path):
    """Analisi del video, lavoro in corso e ultima ricostruzione (motore, bozza.py)."""
    st = motore_stato(path)
    name = st["chiave"]
    with _lock:
        lavoro = dict(_jobs.get(f"bozza {name}") or {}) or None
    return {"motore": {k: st[k] for k in ("video_ok", "calibrazione", "passi", "analizzata", "cambio_campo")}, "lavoro": lavoro,
            "risultato": read_json(_bozza_file(name, "json"), None) if name else None}


def bozza_dati(path):
    p = dvw_scrivi.leggi(path)
    d = bozza_partita.leggi(path)
    info = read_json(os.path.join(TRACKER, "modelli", "bozza_info.json"), {})
    return {"path": path, "meta": p["meta"], "squadre": p["squadre"], "combinazioni": p["combinazioni"], "chiamate": p["chiamate"],
            "video": video_for(path), "scout": bool(p["righe"]), "proposta": bozza_partita.proposta(p["righe"]),
            "dati": d.get("dati"), "file": d.get("file") if d.get("file") and os.path.exists(d["file"]) else None,
            "ruoli": info.get("ruoli") or {}, **bozza_stato(path)}


def bozza_crea(path, dati):
    """Lavoro in sottofondo: passi dell'analisi che mancano, caratteristiche della partita (una volta), ricostruzione."""
    import pannello
    bozza_partita.controlla(dati)
    st = motore_stato(path)
    if not st["video_ok"]:
        raise ValueError("Video non collegato alla partita")
    if not st["calibrazione"]["fatta"]:
        raise ValueError("Calibrazione del campo richiesta")
    if not os.path.exists(os.path.join(TRACKER, "modelli", "bozza_info.json")):
        raise ValueError("Modelli dello scout automatico non installati: aggiornare SpikeLabs")
    bozza_partita.salva(path, dati=dati)
    name = motore_nome(path, crea=True)
    chiave = f"bozza {name}"
    with _lock:
        gia = (_jobs.get(chiave) or {}).get("stato") == "in corso"
        if not gia:
            _jobs[chiave] = {"tipo": "bozza", "stato": "in corso", "avanzamento": 0, "messaggio": "Avvio…"}
    if gia:
        raise ValueError("Ricostruzione già in corso")

    def segna(**campi):
        with _lock:
            _jobs[chiave].update(campi)

    def motore(*args):
        p = subprocess.Popen(sistema.basso([VENV_PY, "-u", os.path.join(TRACKER, "bozza.py"), *args]), cwd=TRACKER,
                             stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, encoding="utf-8", errors="ignore",
                             creationflags=SOTTOFONDO, env={**os.environ, "PYTHONIOENCODING": "utf-8"})
        ultima = ""
        for riga in p.stdout:
            ultima = riga.strip() or ultima
            m = re.match(r"avanzamento (\d+)", ultima)
            if m:
                segna(avanzamento=int(m.group(1)))
        if p.wait():
            raise RuntimeError(ultima or "motore interrotto")

    def run():
        try:
            if not st["analizzata"]:
                motore_avvia(path)
                while True:
                    info = load_partite()[name]
                    passi = [pannello.step_status(k, name, info) for k, _ in PASSI]
                    if any(p[0] in ("errore", "dafare", "bloccato") for p in passi):
                        raise RuntimeError("analisi del video interrotta")
                    if all(p[0] == "fatto" for p in passi):
                        break
                    segna(avanzamento=round(min(p[1] for p in passi)), messaggio="Analisi del video")
                    time.sleep(3)
            segna(avanzamento=0, messaggio="Ricerca di battute e attacchi in tutto il video")
            motore("prepara", name)
            segna(avanzamento=100, messaggio="Ricostruzione della partita")
            with open(_bozza_file(name, "in.json"), "w", encoding="utf-8") as f:
                json.dump({**dati, "cambio": load_partite()[name].get("cambio_campo"), "prima": dati["set"][0].get("batte")}, f)
            motore("crea", name, _bozza_file(name, "in.json"), _bozza_file(name, "json"))
            segna(stato="fatto", messaggio="")
        except Exception as e:  # noqa: BLE001
            segna(stato="errore", messaggio=str(e))
    threading.Thread(target=run, daemon=True).start()
    return bozza_stato(path)


def _bozza_motore(path, dest):
    """La bozza in un file suo usa l'analisi del video già fatta per la partita di partenza."""
    import pannello
    da, a = motore_nome(path), motore_nome(dest, crea=True)
    if not da or da == a:
        return
    info = load_partite()[da]
    _imposta_partita(a, calibrazione=info.get("calibrazione"), cambio_campo=info.get("cambio_campo"))
    for k, _ in PASSI:
        x, y = (os.path.join(pannello.HERE, "dati", f"{k}_{n}.npz") for n in (da, a))
        if os.path.exists(x) and not os.path.exists(y):
            try:
                os.link(x, y)
            except OSError:
                shutil.copy2(x, y)


def bozza_scrivi(path, righe):
    """Scrive la bozza. Dove: nel file della bozza già creata, se dopo nessuno l'ha modificato; nella partita stessa, se è
    vuota; se no in una partita nuova "<nome> - automatico". Uno scout con codici non si tocca mai."""
    d = bozza_partita.leggi(path)
    dest = d.get("file")
    if not (dest and os.path.exists(dest) and salvataggi.versione(dest) == d.get("versione")):
        dest = path if bozza_partita.vuota(path) else None
    if not dest:
        cart = cartella_partita(path)
        nome = os.path.splitext(os.path.basename(path))[0] + " - automatico.dvw"
        sua = os.path.basename(cart).lower() == percorsi.nome_partita(os.path.basename(path)).lower()
        dest = posto_partita(os.path.dirname(cart) if sua else cart, nome)
    with salvataggi.lock(dest):
        esiste = os.path.exists(dest)
        if esiste:
            salvataggi.conserva(dest)
        dvw_scrivi.scrivi(dest, {**dvw_scrivi.leggi(dest if esiste else path), "righe": righe}, base=dest if esiste else None)
        versione = salvataggi.versione(dest)
    bozza_partita.salva(path, file=dest, versione=versione)
    if dest != path:
        _bozza_motore(path, dest)
    return {"file": dest, "nuovo": not esiste}


# ------------------------------------------------------------- modello (insegna e riaddestra)
# Richiesta dell'utente 2026-10-15: "c'è un modo per aggiornare il modello sui nuovi dati?". Una partita
# insegna al modello se i tempi dei suoi attacchi sono giusti: lo scout dell'utente (sincronizzato a mano)
# oppure il "- corretto" della Correzione, che allora fa da verità (dvw_verita in partite.json).
MODELLO_INFO = os.path.join(TRACKER, "modelli", "azioni_info.json")


def modello_stato():
    info = read_json(MODELLO_INFO, {})
    with _lock:
        lavoro = dict(_jobs["_modello"]) if "_modello" in _jobs else None
    insegnano = [n for n, i in load_partite().items() if i.get("alzate_vere") and i.get("addestramento", True)]
    return {"partite": info.get("partite", []), "attacchi": info.get("attacchi"), "creato": info.get("creato"),
            "insegnano": insegnano, "lavoro": lavoro}


def verita_postscout(base, cp):
    """Quali attacchi di una partita corretta in Post-scout sono veri per l'addestramento (2026-10-15: l'utente corregge
    solo la sua squadra, l'altra resta col file del collega). Squadra corretta = quella con la combinazione confermata
    su almeno metà degli attacchi; scambi validi = quelli in cui ogni attacco di quella squadra ha il timecode validato
    (A/B o F12 nel registro, oppure scout uguale alla stima del motore)."""
    reg = read_json(registro_path(cp), {}).get("A", {})
    mot = (tempi_motore(base) or {}).get("tempi") or []
    att = [(ra, t) for ra in Match(cp).rallies for t in ra.touches if t.skill == "A"]
    squadre = ""
    for team in "*a":
        n = [k for k, (_, t) in enumerate(att) if t.team == team]
        if n and sum(reg.get(str(k), {}).get("comb") in ("c", "a") for k in n) >= len(n) / 2:
            squadre += team
    if not squadre:
        return {"squadre_verita": "*a"}
    # anche gli scambi senza attacchi della squadra servono (esempi di "nessun attacco"): fuori solo quelli non validati
    ok, ko = {(ra.set, ra.number) for ra in Match(cp).rallies if ra.set}, set()
    for k, (ra, t) in enumerate(att):
        if t.team not in squadre:
            continue
        m = mot[k][0] if k < len(mot) and len(mot) == len(att) else None
        v = reg.get(str(k), {}).get("t") in ("c", "a") or (m is not None and m == t.video_time)
        (ok if v else ko).add((ra.set, ra.number))
    return {"squadre_verita": squadre, "scambi_verita": sorted(ok - ko)}


def motore_insegna(path, usa):
    name = motore_nome(path, crea=True)
    info = load_partite()[name]
    base = _base_dvw(path)
    cp = corretto_path(base)
    campi = {"addestramento": bool(usa)}
    if usa:
        if os.path.exists(cp):
            campi["dvw_verita"] = cp
            campi.update(verita_postscout(base, cp))
        if not info.get("alzate_vere"):      # le partite vecchie hanno già i set verificati (Santa Teresa: 1-3)
            campi["alzate_vere"] = sorted({ra.set for ra in Match(cp if os.path.exists(cp) else base).rallies if ra.set})
        campi.pop("nota_addestramento", None)
    _imposta_partita(name, **campi)
    return motore_stato(path)


def modello_addestra():
    with _lock:
        if (_jobs.get("_modello") or {}).get("stato") == "in corso":
            return modello_stato()
        _jobs["_modello"] = {"tipo": "modello", "stato": "in corso", "avanzamento": 0, "messaggio": "Preparazione dei dati…"}
    modello_copia_attuale()                    # il modello in uso resta fra le versioni (si può ripristinare)

    def run():
        p = subprocess.Popen(sistema.basso([VENV_PY, "-u", os.path.join(TRACKER, "sincronizza.py"), "--addestra"]), cwd=TRACKER,
                             stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, errors="ignore",
                             creationflags=SOTTOFONDO, env={**os.environ, "PYTHONIOENCODING": "utf-8"})
        last = ""
        for line in p.stdout:
            last = line.strip() or last
            m = re.search(r"\((\d+)/(\d+) partite\)", line)
            with _lock:
                if m:
                    _jobs["_modello"]["avanzamento"] = int(90 * int(m.group(1)) / int(m.group(2)))
                _jobs["_modello"]["messaggio"] = last[-140:]
        ok = p.wait() == 0
        with _lock:
            _jobs["_modello"].update(stato="fatto" if ok else "errore", avanzamento=100 if ok else 0,
                                     messaggio="modello aggiornato" if ok else last[-200:])

    threading.Thread(target=run, daemon=True).start()
    return modello_stato()


def analisi_breve(st):
    """Una parola per la colonna "Analisi video" della schermata Partite."""
    if not st["video_ok"]:
        return {"stato": "novideo"}
    corso = [p for p in st["passi"] if p["stato"] == "incorso"]
    if corso or (st["lavoro"] or {}).get("stato") == "in corso":
        return {"stato": "incorso", "pct": min(p["pct"] for p in corso) if corso else (st["lavoro"] or {}).get("avanzamento", 0)}
    if any(p["stato"] == "errore" for p in st["passi"]):
        return {"stato": "errore"}
    if st["analizzata"]:
        return {"stato": "pronta"}
    if not st["calibrazione"]["fatta"]:
        return {"stato": "dacalibrare"}
    return {"stato": "dafare"}


def motore_avvia(path, cambio_campo="non cambiare"):
    """Lancia i passi dell'analisi che mancano (in parallelo, staccati: continuano a SpikeLabs chiuso)."""
    import pannello
    name = motore_nome(path, crea=True)
    if cambio_campo != "non cambiare":
        _imposta_partita(name, cambio_campo=cambio_campo)
    info = load_partite()[name]
    avviati = [k for k, _ in PASSI if pannello.step_status(k, name, info)[0] in ("dafare", "errore")]
    if avviati:
        pannello.launch_unificato(avviati, name)
    return {"avviati": avviati, **motore_stato(path)}


def motore_prepara(path):
    """Passo 1 "Prepara" del Post-scout (2026-10-15): un solo comando, lo fa il programma. Lancia i passi
    dell'analisi che mancano e, quando sono finiti, la sincronizzazione dei tempi. Serve la calibrazione."""
    st = motore_stato(path)
    if not st["video_ok"]:
        raise ValueError("Video non collegato alla partita")
    if not st["calibrazione"]["fatta"]:
        raise ValueError("Calibrazione del campo richiesta")
    if st["sync"] and st["analizzata"]:
        return st
    # analisi già completata: avvia direttamente la sincronizzazione così _jobs[name] è subito "in corso"
    if st["analizzata"]:
        motore_sincronizza(path)
        return motore_stato(path)
    motore_avvia(path)
    name = motore_nome(path)
    with _lock:
        cur = _jobs.get(name) or {}
        if cur.get("stato") == "in corso" and cur.get("tipo") in ("preparazione", "sincronizzazione"):
            return motore_stato(path)
        _jobs[name] = {"tipo": "preparazione", "stato": "in corso", "avanzamento": 0, "messaggio": "Analisi del video in corso…"}

    def attendi():
        import pannello
        for _ in range(12 * 60 * 4):                 # al massimo 4 ore (controllo ogni 5 s)
            info = load_partite()[name]
            stati = [pannello.step_status(k, name, info)[0] for k, _ in PASSI]
            if "errore" in stati:
                with _lock:
                    _jobs[name].update(stato="errore", messaggio="Errore nell'analisi del video")
                return
            if all(s == "fatto" for s in stati):
                break
            time.sleep(5)
        else:
            return
        with _lock:
            _jobs[name].update(messaggio="Avvio sincronizzazione…")
        try:
            motore_sincronizza(path)
        except Exception as e:  # noqa: BLE001
            with _lock:
                _jobs[name] = {"tipo": "sincronizzazione", "stato": "errore", "avanzamento": 0, "messaggio": str(e)}

    threading.Thread(target=attendi, daemon=True).start()
    return motore_stato(path)


def motore_calibra(path):
    name = motore_nome(path, crea=True)
    info = load_partite()[name]
    py = VENV_PY.replace("python.exe", "pythonw.exe")
    subprocess.Popen([py if os.path.exists(py) else VENV_PY, os.path.join(TRACKER, "1_calibrate_court.py"),
                      "--video", info["video"], "--output", info["calibrazione"]], cwd=TRACKER)
    return {"ok": True}


# ------------------------------------------------- calibrazione nel browser e partite del motore
# Richiesta dell'utente 2026-11-11: "portare DV4 Sync dentro SpikeLabs, proprio come interfaccia". La
# calibrazione (prima la finestra Tk di 1_calibrate_court.py) è la pagina /calibrazione; l'elenco delle partite
# del motore, l'addestramento e il modello (prima l'app DV4 Sync) sono la pagina /motore.
def _chiave_di(body_o_q):
    """La partita del motore: da `chiave`, oppure da `path` di un .dvw della stagione (creata se manca)."""
    if body_o_q.get("chiave"):
        if body_o_q["chiave"] not in load_partite():
            raise ValueError("Partita non presente nell'elenco del motore")
        return body_o_q["chiave"]
    return motore_nome(body_o_q["path"], crea=True)


def _calibra_ctx(chiave):
    info = load_partite()[chiave]
    vp = info.get("video")
    if not vp or not os.path.exists(vp):
        raise ValueError("Video della partita non trovato su questo PC")
    cal = info.get("calibrazione")
    if not (cal and os.path.exists(cal)):
        cal = percorsi.trova_calibrazione(cal, vp)
    uscita = cal if cal and os.path.exists(cal) else percorsi.calibrazione_di(vp)
    return info, vp, uscita


def calibra_apri(body):
    import calibra_web
    chiave = _chiave_di(body)
    info, vp, uscita = _calibra_ctx(chiave)
    return {"chiave": chiave, "titolo": info.get("titolo") or info.get("descrizione") or chiave, "video": vp,
            "file": uscita, "linee": calibra_web.linee(), **calibra_web.info_video(vp),
            "salvata": calibra_web.leggi(uscita)}


def calibra_salva(body):
    import calibra_web
    chiave = _chiave_di(body)
    _, vp, uscita = _calibra_ctx(chiave)
    r = calibra_web.salva(vp, uscita, body.get("punti"), body.get("t", 1.0), body.get("obiettivo", True))
    _imposta_partita(chiave, calibrazione=uscita)
    return r


def _sets_di(dvw):
    try:
        return sorted({ra.set for ra in Match(dvw).rallies if ra.set})
    except Exception:  # noqa: BLE001
        return []


@con_partite_condivise
def motore_elenco():
    """Tutte le partite del motore (dati/partite.json): stagione o addestramento, stato di calibrazione, analisi,
    sincronizzazione e ruolo nell'addestramento, con il modello in uso."""
    import pannello
    mod = read_json(MODELLO_INFO, {})
    nel_modello = set(mod.get("partite", []))
    stag = os.path.normcase(stagioni.ROOT)
    out = []
    for name, info in load_partite().items():
        dvw = info.get("dvw") or ""
        vp = info.get("video") or ""
        cal = info.get("calibrazione")
        if not (cal and os.path.exists(cal)) and vp:
            cal = percorsi.trova_calibrazione(cal, vp)
        errore = None
        if cal and os.path.exists(cal):
            errore = (read_json(cal, {}) or {}).get("rms_error_px")
        passi = []
        for k, titolo in PASSI:
            st, pct, testo = pannello.step_status(k, name, info)
            passi.append({"chiave": k, "titolo": titolo, "stato": st, "pct": round(pct), "testo": testo})
        sp = sync_path(dvw) if dvw else ""
        posto = "stagione" if os.path.normcase(os.path.abspath(dvw)).startswith(stag) else "addestramento"
        stagione = os.path.relpath(dvw, stagioni.ROOT).split(os.sep)[0] if posto == "stagione" else None
        with _lock:
            lavoro = dict(_jobs[name]) if name in _jobs else None
        insegna = bool(info.get("alzate_vere")) and info.get("addestramento", True)
        out.append({
            "chiave": name, "titolo": info.get("titolo") or info.get("descrizione") or name,
            "descrizione": info.get("descrizione", ""), "posto": posto, "stagione": stagione,
            "dvw": dvw, "dvw_ok": bool(dvw and os.path.exists(dvw)), "verita": info.get("dvw_verita"),
            "video": vp, "video_ok": bool(vp and os.path.exists(vp)),
            "calibrazione": {"fatta": errore is not None, "errore": errore},
            "passi": passi, "analizzata": errore is not None and all(p["stato"] == "fatto" for p in passi),
            "sync": sp if sp and os.path.exists(sp) else None, "lavoro": lavoro,
            "insegna": insegna, "set_veri": info.get("alzate_vere") or [],
            "squadre_verita": info.get("squadre_verita"), "scambi_verita": len(info.get("scambi_verita") or []) or None,
            "nel_modello": name in nel_modello, "cambio_campo": info.get("cambio_campo"),
            "battute": info.get("battute"), "quota_battute": quota_battute(dvw),
        })
    out.sort(key=lambda x: (x["posto"] != "stagione", x["titolo"].lower()))
    return {"partite": out, "modello": {**modello_stato(), "versioni": modello_versioni()}}


def _partita_json(fn):
    """Modifica di dati/partite.json sotto lock, con copia .bak prima."""
    with _lock:
        with open(PARTITE_JSON, encoding="utf-8") as f:
            data = json.load(f)
        shutil.copyfile(PARTITE_JSON, percorsi.bak(PARTITE_JSON))
        r = fn(data)
        tmp = PARTITE_JSON + ".tmp"
        with open(tmp, "w", encoding="utf-8") as f:
            json.dump(data, f, ensure_ascii=False, indent=2)
        os.replace(tmp, PARTITE_JSON)
    return r


def motore_azione(body):
    """Azioni della pagina /motore su una partita: analizza, sincronizza, includi, escludi, rimuovi, cambio campo."""
    import pannello
    chiave, az = body["chiave"], body["azione"]
    P = load_partite()
    if chiave not in P:
        raise ValueError("Partita non presente nell'elenco del motore")
    info = P[chiave]
    dvw = info.get("dvw") or ""
    in_stagione = os.path.normcase(os.path.abspath(dvw)).startswith(os.path.normcase(stagioni.ROOT))
    if az == "analizza":
        if "cambio_campo" in body:
            _imposta_partita(chiave, cambio_campo=body["cambio_campo"])
            info = load_partite()[chiave]
        mancanti = [k for k, _ in PASSI if pannello.step_status(k, chiave, info)[0] in ("dafare", "errore")]
        if mancanti:
            pannello.launch_unificato(mancanti, chiave)
    elif az == "sincronizza":
        start_sync(chiave)
    elif az == "cambio_campo":
        _imposta_partita(chiave, cambio_campo=body.get("valore"))
    elif az == "battute":
        _imposta_partita(chiave, battute=body.get("valore"))
    elif az in ("includi", "escludi"):
        if in_stagione and os.path.exists(dvw):
            motore_insegna(dvw, az == "includi")       # verità dal "- corretto" se c'è (Post-scout)
        else:
            campi = {"addestramento": az == "includi"}
            if az == "includi" and not info.get("alzate_vere"):
                campi["alzate_vere"] = _sets_di(info.get("dvw_verita") or dvw)
            _imposta_partita(chiave, **campi)
    elif az == "set_veri":
        _imposta_partita(chiave, alzate_vere=sorted(int(s) for s in body.get("set", [])))
    elif az == "rimuovi":
        _partita_json(lambda d: d.pop(chiave, None))
    else:
        raise ValueError("Azione sconosciuta")
    return motore_elenco()


def motore_aggiungi(body):
    """Partita di addestramento (come "Aggiungi partita" di DV4 Sync): scout con i timecode verificati e video.
    Lo scout si copia in dati/addestramento/<chiave>/ (decisione del 2026-10-19: tutti i file di addestramento
    in un posto); il video resta dov'è."""
    dvw, vp = body["dvw"], body["video"]
    if not os.path.exists(dvw):
        raise ValueError("File .dvw non trovato")
    if not os.path.exists(vp):
        raise ValueError("Video non trovato")
    m = Match(dvw)
    titolo = " – ".join(t.title() for t in m.teams)
    slug = re.sub(r"[^a-z0-9]+", "_", os.path.splitext(os.path.basename(dvw))[0].lower()).strip("_")[:40] or "partita"
    P = load_partite()
    name, k = slug, 2
    while name in P:
        name, k = f"{slug}_{k}", k + 1
    cart = os.path.join(DATI, "addestramento", name)
    os.makedirs(cart, exist_ok=True)
    dest = os.path.join(cart, os.path.basename(dvw))
    shutil.copyfile(dvw, dest)
    sets = sorted({ra.set for ra in m.rallies if ra.set})
    insegna = body.get("ruolo", "insegna") == "insegna"
    voce = {"titolo": titolo, "descrizione": "Partita di addestramento: " + titolo,
            "dvw": percorsi.relativo(dest), "video": vp,
            "calibrazione": percorsi.relativo(percorsi.trova_calibrazione(None, vp)),
            "battute_vere": sets, "alzate_vere": sets if insegna else [],
            "cambio_campo": body.get("cambio_campo"), "addestramento": insegna}
    _partita_json(lambda d: d.__setitem__(name, voce))
    return {"chiave": name, **motore_elenco()}


def motore_info_dvw(path):
    """Anteprima per la finestra "Aggiungi partita": squadre, set, scambi, timecode e video collegato."""
    m = Match(path)
    tocchi = [t for r in m.rallies for t in r.touches]
    vp = dvw_video(path)
    return {"squadre": list(m.teams), "set": sorted({r.set for r in m.rallies if r.set}), "scambi": len(m.rallies),
            "timecode": sum(1 for t in tocchi if t.video_time is not None), "codici": len(tocchi),
            "attacchi": sum(1 for t in tocchi if t.skill == "A"),
            "video": vp if vp and os.path.exists(vp) else None}


MODELLO_TXT = os.path.join(TRACKER, "modelli", "azioni_lgbm.txt")


def modello_versioni():
    """Copie dei modelli precedenti (azioni_lgbm.<data>.txt + azioni_info.<data>.json)."""
    out = []
    cart = os.path.dirname(MODELLO_TXT)
    for f in sorted(os.listdir(cart), reverse=True):
        m = re.fullmatch(r"azioni_lgbm\.(\d{4}-\d{2}-\d{2}(?:_\d{4})?)\.txt", f)
        if not m:
            continue
        info = read_json(os.path.join(cart, f"azioni_info.{m.group(1)}.json"), {})
        out.append({"versione": m.group(1), "creato": info.get("creato"), "partite": len(info.get("partite", [])),
                    "attacchi": info.get("attacchi")})
    return out


def modello_copia_attuale():
    """Prima di riaddestrare: copia del modello in uso con la sua data (se non c'è già)."""
    info = read_json(MODELLO_INFO, {})
    if not (info and os.path.exists(MODELLO_TXT)):
        return
    v = (info.get("creato") or "")[:16].replace("T", "_").replace(":", "")
    if not v:
        return
    v = v[:10] if not os.path.exists(MODELLO_TXT.replace(".txt", f".{v[:10]}.txt")) else v
    cart = os.path.dirname(MODELLO_TXT)
    dst = os.path.join(cart, f"azioni_lgbm.{v}.txt")
    if not os.path.exists(dst):
        shutil.copyfile(MODELLO_TXT, dst)
        shutil.copyfile(MODELLO_INFO, os.path.join(cart, f"azioni_info.{v}.json"))


def modello_ripristina(versione):
    if not re.fullmatch(r"\d{4}-\d{2}-\d{2}(?:_\d{4})?", versione or ""):
        raise ValueError("Versione non valida")
    cart = os.path.dirname(MODELLO_TXT)
    src_t, src_i = os.path.join(cart, f"azioni_lgbm.{versione}.txt"), os.path.join(cart, f"azioni_info.{versione}.json")
    if not (os.path.exists(src_t) and os.path.exists(src_i)):
        raise ValueError("Versione non trovata")
    with _lock:
        if (_jobs.get("_modello") or {}).get("stato") == "in corso":
            raise ValueError("Addestramento in corso")
    modello_copia_attuale()
    shutil.copyfile(src_t, MODELLO_TXT)
    shutil.copyfile(src_i, MODELLO_INFO)
    return motore_elenco()


def motore_sincronizza(path, cambio_campo="non cambiare", battute="non cambiare"):
    """Stima i tempi di attacchi e free ball. Per le partite aggiunte da SpikeLabs il motore scrive
    direttamente "<nome> - sync.dvw" accanto al file della stagione e tiene i tempi già verificati o
    corretti a mano (sincronizza.correzioni_utente); per quelle analizzate in DV4 Sync vale sincronizza_file."""
    st = motore_stato(path)
    if not st["analizzata"]:
        raise ValueError("Calibrazione e analisi del video richieste")
    if cambio_campo != "non cambiare":
        _imposta_partita(st["chiave"], cambio_campo=cambio_campo)
    if battute != "non cambiare" and st["chiave"]:
        _imposta_partita(st["chiave"], battute=battute)
    if not st["nel_motore"]:
        return sincronizza_file(_base_dvw(path))
    start_sync(st["chiave"])
    return {"ok": True, "chiave": st["chiave"], "file": sync_path(_base_dvw(path))}


def motore_mancanti(path):
    """Ricerca degli scambi con un probabile attacco non scritto (motore, `sincronizza.py --mancanti`): il file sync
    non cambia, il risultato va in "<nome> - sync.mancanti.json" (.spikelabs) e il Post-scout lo legge."""
    st = motore_stato(path)
    if not st["analizzata"] or not st["nel_motore"]:
        raise ValueError("Analisi video della partita richiesta (Partite → Analisi video)")
    start_sync(st["chiave"], mancanti=True)
    return {"ok": True, "chiave": st["chiave"]}


def collega_video(path, vp, bak=True):
    """Scrive Camera0=<video> nella sezione [3VIDEO] del .dvw, cambiando solo quella riga
    (o aggiungendo la sezione prima di [3SCOUT]). Copia .bak prima, se non c'è già."""
    with open(path, encoding="cp1252", errors="dvw", newline="") as f:
        txt = f.read()
    nl = "\r\n" if "\r\n" in txt else "\n"
    riga = "Camera0=" + vp
    if "[3VIDEO]" in txt:
        testa, coda = txt.split("[3VIDEO]", 1)
        corpo, sep, resto = coda.partition("[3")
        righe = [l for l in corpo.split(nl) if l.strip() and not l.startswith("Camera0=")]
        txt = testa + "[3VIDEO]" + nl + nl.join([riga] + righe) + nl + sep + resto
    else:
        txt = txt.replace("[3SCOUT]", "[3VIDEO]" + nl + riga + nl + "[3SCOUT]", 1)
    with salvataggi.lock(path):
        if bak:
            salvataggi.conserva(path)
        salvataggi.scrivi_byte(path, testo_dvw.codifica(txt))


# ------------------------------------------------------------------ partite fra PC in rete locale (condivisione.py)
def _cond_radice(stagione):
    return os.path.join(stagioni.path_of(stagione), "scout")


def _cond_video(stagione, scout):
    v = dvw_video(scout)
    return v if v and os.path.isfile(v) and v.lower().endswith(condivisione.VIDEO_EXT) else ""


def _nome_video_sicuro(nome):
    """Restituisce il solo nome file se è un video valido (niente percorsi relativi o traversal)."""
    if not isinstance(nome, str):
        return ""
    base = os.path.basename(nome.replace("\\", "/")).strip()
    if not base or base in (".", "..") or "/" in base or "\\" in base or ":" in base:
        return ""
    if not base.lower().endswith(condivisione.VIDEO_EXT):
        return ""
    return base


def _cond_partite(stagione):
    """Partite di una stagione per l'altro PC: file della cartella della partita con impronta, video, intestazione."""
    radice, out = _cond_radice(stagione), []
    for p in file_stagione(stagione):
        try:
            inf = info_dvw(p)
        except Exception:  # noqa: BLE001
            inf = {}
        v = _cond_video(stagione, p)
        out.append({
            "partita": os.path.relpath(p, radice).replace(os.sep, "/"),
            "cartella": percorsi.cartella_utente(p, radice),
            "files": [{"rel": rel, "byte": os.path.getsize(a), "mod": os.path.getmtime(a), "h": condivisione.impronta(a)}
                      for a, rel in condivisione.file_partita(p, radice, percorsi)],
            "video": {"nome": os.path.basename(v), "byte": os.path.getsize(v), "mod": os.path.getmtime(v)} if v else None,
            **{k: inf.get(k, "") for k in ("data", "ora", "casa", "ospite", "set_casa", "set_ospite", "competizione", "fase")},
        })
    return out


CONDIVISIONE = condivisione.Condivisione({
    "stagioni": stagioni.elenco, "partite": _cond_partite, "radice": _cond_radice, "video": _cond_video})


# PowerShell impiega 0,7-3 s: la risposta vale COND_FW_TTL secondi; dopo "Consenti nel firewall" si rilegge
# sempre per COND_FW_DOPO secondi (la finestra di amministratore di Windows finisce quando vuole)
COND_FW_TTL = 60
COND_FW_DOPO = 30
_cond_fw = {"v": None, "quando": None, "diretta_fino": 0.0}


def _cond_firewall(forza=False):
    """Regola in entrata TCP 8790 presente e attiva (None se non si riesce a leggere)."""
    ora = time.monotonic()
    c = _cond_fw
    if (not forza and ora >= c["diretta_fino"] and c["quando"] is not None and ora - c["quando"] < COND_FW_TTL):
        return c["v"]
    v = _cond_firewall_leggi()
    if v is not None:
        c["v"], c["quando"] = v, time.monotonic()
    return v


def _cond_firewall_leggi():
    if not sistema.WINDOWS:                # nessuna regola da leggere: la pagina non mostra avvisi
        return None
    cmd = (f"(Get-NetFirewallRule -DisplayName '{condivisione.REGOLA_FW}' -ErrorAction SilentlyContinue"
           " | Where-Object { $_.Enabled -eq 'True' } | Measure-Object).Count")
    try:
        r = subprocess.run(["powershell.exe", "-NoProfile", "-NonInteractive", "-Command", cmd],
                           capture_output=True, text=True, timeout=15, creationflags=NO_WINDOW)
        return r.stdout.strip() not in ("", "0")
    except (OSError, subprocess.SubprocessError):
        return None


def _cond_firewall_configura():
    if not sistema.WINDOWS:
        raise ValueError(f"Configurazione automatica disponibile solo su Windows: su Linux aprire la porta TCP {condivisione.PORTA} nel firewall")
    import ctypes
    _cond_fw["quando"] = None
    _cond_fw["diretta_fino"] = time.monotonic() + COND_FW_DOPO
    cmd = (f"Remove-NetFirewallRule -DisplayName '{condivisione.REGOLA_FW}' -ErrorAction SilentlyContinue; "
           f"New-NetFirewallRule -DisplayName '{condivisione.REGOLA_FW}' -Direction Inbound -Protocol TCP "
           f"-LocalPort {condivisione.PORTA} -Action Allow -Profile Any -RemoteAddress LocalSubnet")
    arg = f'-NoProfile -NonInteractive -WindowStyle Hidden -Command "{cmd}"'
    return ctypes.windll.shell32.ShellExecuteW(None, "runas", "powershell.exe", arg, None, 0) > 32


def _cond_confronta(remote, locale):
    """Stato di ogni partita dell'altro PC rispetto alla stagione `locale` di questo PC."""
    radice = _cond_radice(locale)
    for x in remote:
        dest = condivisione.rel_sicuro(radice, x["partita"])
        x["dest"] = dest or ""
        if not dest:
            x["stato"] = "non valida"
            continue
        if not os.path.isfile(dest):
            x["stato"] = "nuova"
        else:
            loc = {rel: (os.path.getmtime(a), condivisione.impronta(a))
                   for a, rel in condivisione.file_partita(dest, radice, percorsi)}
            rem = {f["rel"]: (f["mod"], f["h"]) for f in x["files"]}
            diversi = [r for r in set(loc) | set(rem) if loc.get(r, (0, None))[1] != rem.get(r, (0, None))[1]]
            la = any(r in rem and (r not in loc or rem[r][0] > loc[r][0] + 1) for r in diversi)
            qui = any(r in loc and (r not in rem or loc[r][0] > rem[r][0] + 1) for r in diversi)
            x["diversi"] = len(diversi)
            x["stato"] = ("uguale" if not diversi else "aggiornata" if la and not qui
                          else "piu_recente_qui" if qui and not la else "modificata")
        v = x.get("video")
        if not v:
            x["video_stato"] = "assente"
        else:
            vnome = _nome_video_sicuro(v.get("nome"))
            if not vnome:
                x["video_stato"] = "assente"
                continue
            v["nome"] = vnome
            vl = dvw_video(dest) if os.path.isfile(dest) else ""
            accanto = condivisione.rel_sicuro(os.path.dirname(dest), vnome) or ""
            trovato = next((c for c in (vl, accanto, percorsi.trova_video(vnome))
                            if c and os.path.isfile(c) and os.path.getsize(c) == v["byte"]), "")
            x["video_stato"] = "presente" if trovato else "da_copiare"
            x["video_qui"] = trovato
    return remote


def cond_importa(body):
    """Copia dall'altro PC le partite scelte nella stagione `locale` (lavoro in background)."""
    ip, st, locale = body["ip"], body["stagione"], body["locale"]
    if not condivisione.privato(ip):
        raise ValueError("Indirizzo non consentito (solo rete locale)")
    if locale not in stagioni.elenco():
        raise ValueError("Stagione di destinazione non trovata")
    scelte = set(body.get("partite") or [])
    if not scelte:
        raise ValueError("Nessuna partita selezionata")
    con_video = bool(body.get("video"))
    remote = condivisione.chiedi(ip, "/partite?stagione=" + urllib.parse.quote(st), timeout=60)["partite"]
    remote = _cond_confronta([x for x in remote if x["partita"] in scelte], locale)
    radice = _cond_radice(locale)
    chiave = f"rete:{ip}:{int(time.time())}"
    with _lock:
        _jobs[chiave] = {"tipo": "rete", "stato": "in corso", "avanzamento": 0, "messaggio": "avvio…"}

    def agg(**kw):
        with _lock:
            _jobs[chiave].update(**kw)

    def run():
        piano = []                                  # (url, destinazione, byte, mtime, partita)
        for x in remote:
            if not x.get("dest"):
                continue
            for f in x["files"]:
                d = condivisione.rel_sicuro(radice, f["rel"])
                if not d or (os.path.isfile(d) and condivisione.impronta(d) == f["h"]):
                    continue
                piano.append(("/file?stagione=" + urllib.parse.quote(st) + "&rel=" + urllib.parse.quote(f["rel"]),
                              d, f["byte"], f["mod"], x))
            if con_video and x.get("video_stato") == "da_copiare":
                vnome = _nome_video_sicuro((x.get("video") or {}).get("nome"))
                d = condivisione.rel_sicuro(os.path.dirname(x["dest"]), vnome) if vnome else None
                if not d:
                    continue
                piano.append(("/video?stagione=" + urllib.parse.quote(st) + "&partita=" + urllib.parse.quote(x["partita"]),
                              d, x["video"]["byte"], x["video"]["mod"], x))
                x["video_qui"] = d
        tot = sum(p[2] for p in piano) or 1
        fatto = [0]
        t0 = [0.0]

        def avanza(n):
            fatto[0] += n
            if time.time() - t0[0] > 0.5:
                t0[0] = time.time()
                agg(avanzamento=min(99, int(100 * fatto[0] / tot)),
                    messaggio=f"{fatto[0] / 1e6:,.0f} di {tot / 1e6:,.0f} MB".replace(",", "."))
        try:
            for url, d, _b, mt, _x in piano:
                if d.lower().endswith(".dvw"):
                    with salvataggi.lock(d):
                        salvataggi.conserva(d, "copia-da-pc", forza=True)     # versione di questo PC, se era diversa
                        condivisione.scarica(ip, url, d, avanza, mt)
                    continue
                if os.path.isfile(d) and not d.lower().endswith(condivisione.VIDEO_EXT):
                    shutil.copy2(d, percorsi.bak(d))
                condivisione.scarica(ip, url, d, avanza, mt)
            # video copiato o già su questo PC: Camera0= dei .dvw della partita con il percorso di questo PC
            for x in remote:
                v = x.get("video_qui")
                if not v or not os.path.isfile(v) or not x.get("dest"):
                    continue
                for f in x["files"]:
                    d = condivisione.rel_sicuro(radice, f["rel"])
                    if d and d.lower().endswith(".dvw") and os.path.isfile(d) and \
                            os.path.normcase(dvw_video_scritto(d)) != os.path.normcase(v):
                        mt = os.path.getmtime(d)
                        collega_video(d, v, bak=False)     # il file è appena arrivato: niente copia
                        os.utime(d, (mt, mt))
            condivisione.ricorda_pc(ip)
            n = len({p[4]["partita"] for p in piano})
            agg(stato="fatto", avanzamento=100,
                messaggio=f"{len(remote)} partite: {n} copiate o aggiornate, {len(remote) - n} già uguali")
        except Exception as e:                      # noqa: BLE001
            agg(stato="errore", avanzamento=0, messaggio=f"{e}")

    threading.Thread(target=run, daemon=True).start()
    return {"chiave": chiave, "partite": len(remote)}


def cond_api(body):
    az = body.get("azione", "")
    if az == "attiva":
        return CONDIVISIONE.attiva()
    if az == "disattiva":
        return CONDIVISIONE.disattiva()
    if az == "nuovo-pin":
        condivisione.nuovo_pin()
        return CONDIVISIONE.stato()
    if az == "richiedi-pin":
        condivisione.imposta_richiesta(body.get("valore"))
        return CONDIVISIONE.stato()
    if az == "firewall":
        return {"ok": _cond_firewall_configura()}
    if az == "cerca":
        return {"pc": condivisione.cerca()}
    if az == "stagioni":
        ip, pin = body["ip"].strip(), str(body.get("pin") or "").strip()
        if not condivisione.privato(ip):
            raise ValueError("Indirizzo non consentito (solo rete locale)")
        try:
            d = condivisione.chiedi(ip, "/ciao", timeout=4)
        except (OSError, ValueError) as e:
            raise ValueError(f"{ip}: nessun SpikeLabs con la condivisione accesa ({e})") from e
        if pin:
            condivisione.ricorda_pin(ip, pin)
        try:
            st = condivisione.chiedi(ip, "/stagioni")["stagioni"]
        except condivisione.PinRichiesto as e:
            condivisione.ricorda_pin(ip, "")                # sbagliato o cambiato sull'altro PC
            return {"nome": d.get("nome", ip), "pin": True, "motivo": str(e) if pin else ""}
        return {"nome": d.get("nome", ip), "stagioni": st, "locali": stagioni.elenco()}
    if az == "elenco":
        r = condivisione.chiedi(body["ip"], "/partite?stagione=" + urllib.parse.quote(body["stagione"]), timeout=60)
        return {"partite": _cond_confronta(r["partite"], body["locale"])}
    if az == "importa":
        return cond_importa(body)
    raise ValueError("azione sconosciuta")


# ------------------------------------------------------------------ questo PC (due PC, percorsi.py)
def pc_stato():
    """Cartelle dei video di questo PC e quali video delle stagioni non si trovano (Camera0= dei .dvw)."""
    trovati, mancanti, per_nome = 0, [], 0
    for st in stagioni.elenco():
        nome = st["nome"] if isinstance(st, dict) else st
        for p in file_stagione(nome):
            try:
                with open(p, encoding="cp1252", errors="replace") as f:
                    testa = f.read(200000).split("[3SCOUT]")[0]
            except OSError:
                continue
            sec = testa.split("[3VIDEO]")[1] if "[3VIDEO]" in testa else ""
            cam = next((l.split("=", 1)[1].strip() for l in sec.splitlines() if l.startswith("Camera0=")), "")
            if not cam:
                continue
            v, per = percorsi.video_trovato(cam)
            if v and os.path.exists(v):
                trovati += 1
                per_nome += per
            else:
                mancanti.append({"stagione": nome, "partita": os.path.basename(p), "video": os.path.basename(cam.replace("\\", "/"))})
    return {"cartelle_video": percorsi.cartelle_video(), "locale": percorsi.LOCALE, "pc": os.environ.get("COMPUTERNAME", ""),
            "trovati": trovati, "per_nome": per_nome, "mancanti": mancanti}


# ------------------------------------------------------------------ finestre di scelta file
# Ultima cartella usata per ogni tipo di file (di questo PC): la finestra riparte da lì invece che da Documenti.
CARTELLE_RECENTI = os.path.join(percorsi.LOCALE, "cartelle_recenti.json")
FAMIGLIA = {"video": "video", "video-multi": "video", "salva-file-video": "video", "salva-video": "montaggio",
            "dvw": "dvw", "dvw-multi": "dvw", "salva-dvw": "dvw", "immagine": "immagine", "sq-multi": "sq", "xlsx": "xlsx"}
DEF_CARTELLA = {"video": "~/Videos", "montaggio": "~/Videos"}


def _recenti():
    try:
        with open(CARTELLE_RECENTI, encoding="utf-8") as f:
            return json.load(f)
    except (OSError, ValueError):
        return {}


def _ricorda(fam, scelto):
    cart = scelto if os.path.isdir(scelto) else os.path.dirname(scelto)
    if not cart:
        return
    d = _recenti()
    d[fam] = cart
    try:
        os.makedirs(percorsi.LOCALE, exist_ok=True)
        with open(CARTELLE_RECENTI, "w", encoding="utf-8") as f:
            json.dump(d, f, ensure_ascii=False, indent=1)
    except OSError:
        pass


def scegli(tipo, iniziale=""):
    """Apre la finestra di Windows per scegliere un file (il server gira sul PC dell'utente).
    Cartella di partenza: quella di `iniziale` se esiste (es. accanto alla partita), se no l'ultima usata per
    quel tipo di file, se no la predefinita."""
    import tkinter as tk
    from tkinter import filedialog
    fam = FAMIGLIA.get(tipo, "cartella")
    cart = iniziale if iniziale and os.path.isdir(iniziale) else os.path.dirname(iniziale or "")
    if not (cart and os.path.isdir(cart)):
        cart = _recenti().get(fam, "")
    if not (cart and os.path.isdir(cart)):
        cart = os.path.expanduser(DEF_CARTELLA.get(fam, "~"))
    nome = os.path.basename(iniziale) if iniziale and not os.path.isdir(iniziale) else ""
    root = tk.Tk()
    root.withdraw()
    root.attributes("-topmost", True)
    kw = {"initialdir": cart}
    if tipo == "video":
        p = filedialog.askopenfilename(title="Video della partita", filetypes=(("Video", "*.mp4 *.MP4 *.mov *.mkv *.avi *.AVI *.m4v"), ("Tutti", "*.*")), **kw)
    elif tipo == "dvw":
        p = filedialog.askopenfilename(title="Scout DataVolley (.dvw)", filetypes=(("DataVolley", "*.dvw"), ("Tutti", "*.*")), **kw)
    elif tipo == "salva-video":
        p = filedialog.asksaveasfilename(title="Salva il montaggio", defaultextension=".mp4", initialfile=nome or "montaggio.mp4",
                                         filetypes=(("Video MP4", "*.mp4"),), **kw)
    elif tipo == "immagine":
        p = filedialog.askopenfilename(title="Logo", filetypes=(("Immagini", "*.png *.jpg *.jpeg *.webp *.gif *.bmp"), ("Tutti", "*.*")), **kw)
    elif tipo == "video-multi":
        p = filedialog.askopenfilenames(title="Parti del video da unire",
                                        filetypes=(("Video", "*.mp4 *.MP4 *.mov *.MOV *.mkv *.avi *.AVI *.m4v *.mts *.MTS *.m2ts"), ("Tutti", "*.*")), **kw)
    elif tipo == "salva-dvw":
        p = filedialog.asksaveasfilename(title="Dove salvare la partita convertita", defaultextension=".dvw", initialfile=nome or "partita.dvw",
                                         filetypes=(("DataVolley", "*.dvw"),), **kw)
    elif tipo == "salva-file-video":
        p = filedialog.asksaveasfilename(title="Dove salvare il video", defaultextension=".mp4", initialfile=nome or "partita.mp4",
                                         filetypes=(("Video MP4", "*.mp4"),), **kw)
    elif tipo == "sq-multi":
        p = filedialog.askopenfilenames(title="Squadre di DataVolley (.sq)", filetypes=(("Squadra DataVolley", "*.sq"), ("Tutti", "*.*")), **kw)
    elif tipo == "dvw-multi":
        p = filedialog.askopenfilenames(title="Partite da importare (.dvw)", filetypes=(("DataVolley", "*.dvw"),), **kw)
    elif tipo == "xlsx":
        p = filedialog.askopenfilename(title="Foglio Gara (Excel)", filetypes=(("Excel", "*.xlsx *.xlsm"), ("Tutti", "*.*")), **kw)
    else:
        p = filedialog.askdirectory(title="Cartella", **kw)
    root.destroy()
    if isinstance(p, (tuple, list)):
        ps = [os.path.normpath(x) for x in p]
        if ps:
            _ricorda(fam, ps[0])
        return ps
    if not p:
        return [] if tipo.endswith("-multi") else ""
    p = os.path.normpath(p)
    _ricorda(fam, p)
    return p


# ------------------------------------------------------------------ schermata iniziale (elenco partite)
# parte di info_dvw che dipende solo dal .dvw: per (percorso, data in ns, dimensione)
_info_cache = {}
_info_lock = threading.Lock()


def _info_dvw_file(path):
    st = os.stat(path)
    chiave = (os.path.normcase(os.path.abspath(path)), st.st_mtime_ns, st.st_size)
    with _info_lock:
        x = _info_cache.get(chiave[0])
        if x and x[0] == chiave:
            return x[1]
    with open(path, encoding="cp1252", errors="replace") as f:
        txt = f.read()
    head, _, scout = txt.partition("[3SCOUT]")
    sec, cur = {}, None
    for l in head.splitlines():
        if l.startswith("[3") and l.endswith("]"):
            cur = l[1:-1]
            sec[cur] = []
        elif cur:
            sec[cur].append(l)
    m = (sec.get("3MATCH") or [""])[0].split(";")
    teams = [l.split(";") for l in sec.get("3TEAMS", [])[:2]]
    sets = []
    for l in sec.get("3SET", []):
        f = l.split(";")
        if len(f) > 4 and f[4].strip():
            sets.append(f[4].strip().replace(" ", ""))
    righe = [l for l in scout.splitlines() if l.strip()]
    codici = sum(1 for l in righe if len(l) > 3 and l[0] in "*a" and l[1:3].isdigit())
    tempi = sum(1 for l in righe if len(l.split(";")) > 12 and l.split(";")[12].strip() and l[0] in "*a" and l[1:3].isdigit())
    x = {"data": m[0] if m else "", "ora": m[1] if len(m) > 1 else "",
         "annata": m[2] if len(m) > 2 else "", "competizione": m[3] if len(m) > 3 else "", "fase": m[4] if len(m) > 4 else "",
         "giornata": m[6] if len(m) > 6 else "",
         "casa": teams[0][1] if teams else "", "ospite": teams[1][1] if len(teams) > 1 else "",
         "set_casa": teams[0][2] if teams and len(teams[0]) > 2 else "", "set_ospite": teams[1][2] if len(teams) > 1 and len(teams[1]) > 2 else "",
         "parziali": sets, "codici": codici, "con_tempo": tempi,
         "camera": next((l.split("=", 1)[1].strip() for l in sec.get("3VIDEO", []) if "=" in l), "")}
    with _info_lock:
        _info_cache[chiave[0]] = (chiave, x)
    return x


def info_dvw(path):
    """Riepilogo di un .dvw per l'elenco: data, squadre, set, punteggi, competizione, video, sincronizzazione.
    Quello che sta nel .dvw viene da _info_dvw_file (cache); video, sync, corretto e tracker si guardano ogni volta."""
    x = dict(_info_dvw_file(path))
    x["parziali"] = list(x["parziali"])
    vp = percorsi.trova_video(x.pop("camera"), cartella_partita(path))
    sp = sync_path(path)
    rev = read_json(side_files(sp)[1], {}) if os.path.exists(sp) else {}
    stime = read_json(side_files(sp)[0], {}).get("righe", {}) if os.path.exists(sp) else {}
    return {"path": path, "file": os.path.basename(path), **x,
            "video": vp, "video_ok": bool(vp) and os.path.exists(vp),
            "sync": sp if os.path.exists(sp) and os.path.normcase(sp) != os.path.normcase(path) else "",
            "controllate": sum(1 for v in rev.values() if v == "ok"), "stimate": len(stime),
            "corretto": corretto_path(path) if os.path.exists(corretto_path(path)) else "",
            "tracker": tracker_name(path), "modificato": os.path.getmtime(path)}


def file_stagione(nome):
    """Le partite di una stagione: i .dvw nella cartella scout/ della stagione e nelle sue sottocartelle
    (decisione dell'utente 2026-10-13: ogni menu lavora solo sulla stagione scelta, mai su altre cartelle del PC).
    Il "<nome> - sync.dvw" non è una partita: è la versione sincronizzata del file accanto."""
    d = os.path.join(stagioni.path_of(nome), "scout")
    out = []
    for cart, sotto, files in os.walk(d):
        sotto[:] = sorted(s for s in sotto if not s.startswith("."))     # .spikelabs-montaggio e simili
        for f in sorted(files):
            if f.lower().endswith(".dvw") and not f.lower().endswith((" - sync.dvw", " - corretto.dvw")):
                out.append(os.path.join(cart, f))
    return out


def posizione(path):
    """Dove sta un file: stagione, sottocartella dentro scout/ e nome (None se non è in una stagione)."""
    p = os.path.normcase(os.path.abspath(path))
    root = os.path.normcase(os.path.abspath(stagioni.ROOT))
    if not p.startswith(root + os.sep):
        return None
    parti = os.path.relpath(os.path.abspath(path), stagioni.ROOT).split(os.sep)
    nome = read_json(os.path.join(stagioni.ROOT, parti[0], "stagione.json"), {}).get("nome", parti[0])
    if len(parti) > 2 and parti[1].lower() == "scout":
        cartella = percorsi.cartella_utente(path, os.path.join(stagioni.ROOT, parti[0], "scout"))
    else:
        cartella = os.sep.join(parti[1:-1])
    return {"stagione": nome, "cartella": cartella, "file": parti[-1]}


def stato_partita_path(p, crea=False):
    """Stato della partita scelto a mano (richiesta dell'utente 2026-11-23): .spikelabs/<nome>.partita.json,
    {"completata": true, "quando": "..."}; vale per tutta la partita (scout, file corretto e file sync)."""
    return percorsi.accessorio(os.path.splitext(p)[0] + ".partita.json", crea=crea)


def segna_completata(p, completata):
    if not os.path.isfile(p):
        raise ValueError("File non trovato")
    dst = stato_partita_path(p, crea=True)
    d = read_json(dst, {})
    d["completata"] = bool(completata)
    d["quando"] = time.strftime("%Y-%m-%dT%H:%M:%S")
    tmp = dst + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(d, f, ensure_ascii=False, indent=1)
    os.replace(tmp, dst)
    return d


@con_partite_condivise
def home_list(stagione):
    out = []
    d = os.path.join(stagioni.path_of(stagione), "scout")
    for p in file_stagione(stagione):
        try:
            x = info_dvw(p)
        except Exception as e:  # noqa: BLE001
            x = {"path": p, "file": os.path.basename(p), "errore": str(e), "modificato": os.path.getmtime(p)}
        x["cartella"] = percorsi.cartella_utente(p, d)
        try:
            x["analisi"] = analisi_breve(motore_stato(p))
        except Exception:  # noqa: BLE001
            x["analisi"] = None
        # post-scout: quanti attacchi hanno la combinazione confermata nella Correzione
        if x.get("corretto"):
            reg = read_json(registro_path(x["corretto"]), {})
            x["post_confermati"] = sum(1 for r in (reg.get("A") or {}).values() if "c" in r.values())
            x["post_fine"] = bool(reg.get("fine"))
        sp = read_json(stato_partita_path(p), {})
        x["completata"] = bool(sp.get("completata"))
        x["completata_il"] = sp.get("quando", "") if x["completata"] else ""
        out.append(x)

    def key(x):
        dt = x.get("data", "")
        try:
            g, mth, a = dt.split("/")
            return f"{a}{mth}{g}"
        except ValueError:
            return ""
    return sorted(out, key=key, reverse=True)


def posto_partita(d, nome):
    """Dove va un .dvw nuovo nella stagione: scout/<sottocartella>/<partita>/<file> (richiesta dell'utente
    2026-10-28: una cartella per partita, con dentro scout, file corretto, file sync e video)."""
    while True:
        dst = os.path.join(d, percorsi.nome_partita(nome), nome)
        if not os.path.exists(os.path.dirname(dst)):
            os.makedirs(os.path.dirname(dst))
            return dst
        base, k = nome[:-4], 2
        m = re.match(r"^(.*) \((\d+)\)$", base)
        if m:
            base, k = m.group(1), int(m.group(2)) + 1
        nome = f"{base} ({k}).dvw"


def home_importa(stagione, paths, cartella=""):
    d = os.path.join(stagioni.path_of(stagione), "scout")
    if cartella.strip().strip("\\/"):
        d = os.path.join(d, cartella.strip().strip("\\/"))
    os.makedirs(d, exist_ok=True)
    fatti = []
    for p in paths:
        dst = posto_partita(d, os.path.basename(p))
        shutil.copyfile(p, dst)
        fatti.append(dst)
    return fatti


def dv4sync_elenco(stagione):
    """Le partite di DV4 Sync, per portarle nella stagione (si importa lo scout dell'utente, con il video collegato)."""
    gia = {os.path.basename(p).lower() for p in file_stagione(stagione)} if stagione else set()
    out = []
    for name, info in load_partite().items():
        p = info.get("dvw")
        if not p or not os.path.exists(p):
            continue
        try:
            x = info_dvw(p)
        except Exception:  # noqa: BLE001
            continue
        out.append({"nome": name, "titolo": info.get("titolo") or name, "file": os.path.basename(p), "cartella": os.path.dirname(p),
                    "data": x["data"], "casa": x["casa"], "ospite": x["ospite"], "codici": x["codici"], "con_tempo": x["con_tempo"],
                    "video": info.get("video") or "", "video_ok": bool(info.get("video")) and os.path.exists(info["video"]),
                    "gia": os.path.basename(p).lower() in gia})
    return out


def importa_dv4sync(stagione, nomi, cartella=""):
    """Copia nella stagione (scout/<cartella>) lo scout delle partite di DV4 Sync scelte e ci scrive
    il percorso vero del video ([3VIDEO]), che nei vecchi file punta spesso a cartelle che non ci sono più.
    Le stime del programma (il "- sync" di DV4 Sync) non si copiano: si generano dalla Revisione."""
    d = os.path.join(stagioni.path_of(stagione), "scout", cartella.strip().strip("\\/")) if cartella.strip() else os.path.join(stagioni.path_of(stagione), "scout")
    os.makedirs(d, exist_ok=True)
    partite = load_partite()
    fatti = []
    for name in nomi:
        info = partite.get(name)
        if not info or not os.path.exists(info.get("dvw", "")):
            continue
        if any(os.path.basename(x).lower() == os.path.basename(info["dvw"]).lower() for x in file_stagione(stagione)):
            continue
        dst = posto_partita(d, os.path.basename(info["dvw"]))
        shutil.copyfile(info["dvw"], dst)
        if info.get("video") and os.path.exists(info["video"]):
            collega_video(dst, info["video"])
            if os.path.exists(percorsi.bak(dst)):
                os.remove(percorsi.bak(dst))
        fatti.append(dst)
    return fatti


# ------------------------------------------------------------------ analisi e montaggi salvati
# Stanno nella cartella della stagione (stagioni/<nome>/analisi.json, montaggi.json): come le partite,
# appartengono alla stagione. Le partite scelte si salvano relative a scout/ (None = tutte quelle della squadra).
SALVATI = {"analisi": "analisi.json", "montaggi": "montaggi.json", "fogli": "fogli-gara.json",   # fogli: Foglio Gara (foglio_gara.py)
           "ruoli": "montaggi-ruoli.json"}                                                       # ruoli: Montaggi per ruolo


def _bak_copia(p):
    """copia di sicurezza di un file dell'utente (es. il Foglio Gara) in .spikelabs accanto al file"""
    shutil.copyfile(p, percorsi.bak(p))


def salvati_path(tipo, stagione):
    return os.path.join(stagioni.path_of(stagione), SALVATI[tipo])


def salvati_leggi(tipo, stagione):
    return read_json(salvati_path(tipo, stagione), {}).get(tipo, [])


def salvati_scrivi(tipo, stagione, voci):
    p = salvati_path(tipo, stagione)
    if os.path.exists(p):
        shutil.copyfile(p, percorsi.bak(p))
    with open(p, "w", encoding="utf-8") as f:
        json.dump({tipo: voci}, f, ensure_ascii=False, indent=1)


def salvati_azione(body):
    tipo, stagione, azione = body["tipo"], body["stagione"], body.get("azione", "salva")
    if tipo not in SALVATI:
        raise ValueError("tipo sconosciuto")
    voci = salvati_leggi(tipo, stagione)
    if azione == "elimina":
        voci = [v for v in voci if v.get("id") != body["id"]]
        salvati_scrivi(tipo, stagione, voci)
        return {"ok": True}
    if azione == "rinomina":
        nome = (body.get("nome") or "").strip()
        if not nome:
            raise ValueError("Nome obbligatorio")
        for v in voci:
            if v.get("id") == body["id"]:
                v["nome"] = nome
        salvati_scrivi(tipo, stagione, voci)
        return {"ok": True}
    v = dict(body["voce"])
    v["nome"] = (v.get("nome") or "").strip()
    if not v["nome"]:
        raise ValueError("Nome obbligatorio")
    v["quando"] = time.strftime("%Y-%m-%d %H:%M")
    if not v.get("id"):
        v["id"] = time.strftime("%Y%m%d%H%M%S") + f"{int(time.time() * 1000) % 1000:03d}"
        v["creata"] = v["quando"]
        voci.append(v)
    else:
        voci = [v if x.get("id") == v["id"] else x for x in voci]
        if not any(x.get("id") == v["id"] for x in voci):
            voci.append(v)
    salvati_scrivi(tipo, stagione, voci)
    return {"ok": True, "voce": v}


def tabelle_dvw(body):
    """Che differenza c'e' fra le combinazioni e le chiamate di uno o piu' .dvw e quelle
    della stagione. Le partite si aprono lo stesso: serve a decidere se portarle dentro."""
    st = stagioni.carica(body["stagione"])
    combos, calls, files = {}, {}, []
    for path in body.get("paths") or [body["path"]]:
        _, cb, ch = stagioni.squadre_da_dvw(path)
        files.append({"path": path, "nome": os.path.basename(path), "combinazioni": len(cb), "chiamate": len(ch)})
        for c in cb:
            combos.setdefault(c["codice"].upper(), c)
        for c in ch:
            calls.setdefault(c["codice"].upper(), c)
    d = stagioni.confronta_tabelle(st, list(combos.values()), list(calls.values()))
    d["files"] = files
    d["stagione"] = st["nome"]
    return d


def importa_tabelle(body):
    st = stagioni.carica(body["stagione"])
    combos, calls = {}, {}
    for path in body.get("paths") or [body["path"]]:
        _, cb, ch = stagioni.squadre_da_dvw(path)
        for c in cb:
            combos.setdefault(c["codice"].upper(), c)
        for c in ch:
            calls.setdefault(c["codice"].upper(), c)
    n = stagioni.unisci_tabelle(st, list(combos.values()), list(calls.values()), body.get("modo", "aggiungi"))
    stagioni.salva(st)
    return {"ok": True, **n}


def converti_piano(body):
    """Che cosa diventerebbe la partita se la si traducesse nelle combinazioni della stagione."""
    st = stagioni.carica(body["stagione"])
    path = body["path"]
    _, cb, ch = stagioni.squadre_da_dvw(path)
    d = converti.analizza(st, path, cb, ch)
    # partita già nella stagione: si converte il file stesso, niente doppioni (richiesta dell'utente 2026-11-16:
    # "quando converti devi sostituire la partita, non fare un doppione che non capisco poi quale è")
    pos = posizione(path)
    if pos and pos.get("stagione") == st["nome"]:
        d["out"] = path
        d["altre"] = [v["file"] for v in versioni(path)["versioni"] if os.path.normcase(v["path"]) != os.path.normcase(path)]
    else:
        base = os.path.splitext(os.path.basename(path))[0]
        nome_out = base + " - " + st["nome"] + ".dvw"
        d["out"] = os.path.join(stagioni.path_of(st["nome"]), "scout", percorsi.nome_partita(nome_out), nome_out)
        d["altre"] = []
    d["stagione"] = st["nome"]
    d["file"] = os.path.basename(path)
    # le mappe salvate: quante delle combinazioni che questa partita usa sono gia' decise
    usati = {r["codice"].upper() for r in d["combinazioni"] if r["usi"]} | {r["codice"].upper() for r in d["chiamate"] if r["usi"]}
    d["mappe"] = []
    for m in mappe_leggi():
        coperti = {k.upper() for k in list(m.get("combinazioni", {})) + list(m.get("chiamate", {}))} & usati
        d["mappe"].append({**m, "copre": len(coperti), "su": len(usati)})
    d["mappe"].sort(key=lambda m: (-m["copre"], m["nome"].lower()))
    return d


def converti_fai(body):
    st = stagioni.carica(body["stagione"])
    out = body["out"]
    os.makedirs(os.path.dirname(out) or ".", exist_ok=True)
    mappa, adatta = body.get("mappa", {}), bool(body.get("adatta", True))
    with salvataggi.lock(out):
        salvataggi.conserva(out, "conversione", forza=True)
        r = converti.converti(st, body["path"], out, mappa, adatta)
    # conversione sul posto: anche le altre versioni della stessa partita (file corretto, file sync),
    # così scout e versioni usano gli stessi codici
    r["altre"] = []
    if os.path.normcase(os.path.abspath(out)) == os.path.normcase(os.path.abspath(body["path"])):
        for v in versioni(out)["versioni"]:
            if os.path.normcase(v["path"]) == os.path.normcase(out):
                continue
            with salvataggi.lock(v["path"]):
                salvataggi.conserva(v["path"], "conversione", forza=True)
                rv = converti.converti(st, v["path"], v["path"], mappa, adatta)
            r["altre"].append({"file": v["file"], "etichetta": v["etichetta"], "tocchi": rv["tocchi"]})
    return r


def home_togli(path):
    """Sposta la partita (con i file collegati) nel cestino della stagione: non si cancella niente."""
    d = os.path.dirname(path)
    pos = posizione(path)                 # anche dalle sottocartelle di scout/: il cestino è uno per stagione
    cest = os.path.join(stagioni.path_of(pos["stagione"]), "cestino") if pos else os.path.join(os.path.dirname(d), "cestino")
    os.makedirs(cest, exist_ok=True)
    root = path[:-4]
    if percorsi.in_cartella_partita(path) and not [f for f in os.listdir(d) if f.lower().endswith(".dvw")
                                                     and percorsi.nome_partita(f) != percorsi.nome_partita(path)]:
        # cartella della partita: si sposta tutta (video registrato e .spikelabs compresi)
        dst, k = os.path.join(cest, os.path.basename(d)), 2
        while os.path.exists(dst):
            dst, k = os.path.join(cest, f"{os.path.basename(d)} ({k})"), k + 1
        shutil.move(d, dst)
        return cest
    for cart in (d, os.path.join(d, percorsi.NASCOSTA)):
        if not os.path.isdir(cart):
            continue
        for f in os.listdir(cart):
            full = os.path.join(cart, f)
            if os.path.isfile(full) and (full == path or f.startswith((os.path.basename(root) + " - sync", os.path.basename(root) + " - corretto"))
                                         or f.startswith(os.path.basename(path) + ".")):
                shutil.move(full, os.path.join(cest, f))
    return cest


# ------------------------------------------------------------------ rilevazione
def scout_elenco(nome):
    d = os.path.join(stagioni.path_of(nome), "scout")
    out = []
    for p in file_stagione(nome):
        f = os.path.basename(p)
        try:
            x = dvw_scrivi.leggi(p)
            titolo = f"{x['squadre']['*'].get('nome', '?')} – {x['squadre']['a'].get('nome', '?')}"
            data = x["meta"].get("data", "")
        except Exception:  # noqa: BLE001
            titolo, data = f, ""
        cart = percorsi.cartella_utente(p, d)
        out.append({"path": p, "file": f, "cartella": cart, "titolo": titolo, "data": data, "modificato": os.path.getmtime(p)})
    return sorted(out, key=lambda x: -x["modificato"])


def scout_nuova(body):
    st = stagioni.carica(body["stagione"])
    casa, osp = dict(st["squadre"][body["casa"]]), dict(st["squadre"][body["ospite"]])
    meta = body.get("meta", {})
    # colore scelto nella creazione: va nel .dvw ([3TEAMS] campo 6) e resta come proposta per la squadra nella stagione
    colori = body.get("colori") or {}
    cambiati = False
    for t, sq in (("*", casa), ("a", osp)):
        c = colori.get(t)
        if isinstance(c, int) and 0 <= c <= 0xFFFFFF:
            sq["colore"] = c
            if st["squadre"][sq["codice"]].get("colore") != c:
                st["squadre"][sq["codice"]]["colore"] = c
                cambiati = True
    if cambiati:
        stagioni.salva(st)
    data = (meta.get("data") or "").replace("/", "-")
    nome = f"&{data} {casa['codice']} vs {osp['codice']}.dvw"
    path = posto_partita(os.path.join(stagioni.path_of(st["nome"]), "scout"), nome)
    partita = {"meta": meta, "squadre": {"*": casa, "a": osp}, "combinazioni": st["combinazioni"], "chiamate": st["chiamate"],
               "video": body.get("video", ""), "righe": [], "autore": casa.get("nome", "")}
    dvw_scrivi.scrivi(path, partita)
    return path


DATI_PARTITA = ("data", "ora", "annata", "competizione", "fase", "giornata", "tipo", "numero",
                "arbitri", "spettatori", "incasso", "citta", "impianto", "scoutman")


def scout_dati(body):
    """Dati della partita ([3MATCH], [3MORE]) e colori delle squadre ([3TEAMS] campo 6) modificati dopo la
    creazione: si scrivono nel file aperto e negli altri file della stessa partita (scout, corretto, sync),
    solo le righe cambiate."""
    path = body["path"]
    meta = {k: str(v if v is not None else "").strip() for k, v in (body.get("meta") or {}).items() if k in DATI_PARTITA}
    if "data" in meta and not re.match(r"^\d\d/\d\d/\d{4}$", meta["data"]):
        raise ValueError("Data non valida: gg/mm/aaaa")
    if "ora" in meta and meta["ora"] and not re.match(r"^\d\d\.\d\d\.\d\d$", meta["ora"]):
        raise ValueError("Ora non valida: hh.mm.ss")
    colori = {t: c for t, c in (body.get("colori") or {}).items() if t in ("*", "a") and isinstance(c, int) and 0 <= c <= 0xFFFFFF}
    file = squadra_partita.collegati(path)
    if os.path.normcase(path) not in map(os.path.normcase, file):
        file.insert(0, path)
    with salvataggi.lock(path):
        salvataggi.controlla(body, salvataggi.versione(path), path)
        for dest in file:
            p = dvw_scrivi.leggi(dest)
            p["meta"] = {**p["meta"], **meta}
            p["squadre"] = {t: (dict(x, colore=colori[t]) if t in colori else x) for t, x in p["squadre"].items()}
            squadra_partita._scrivi(dest, p, "dati")
        return {"file": [os.path.basename(x) for x in file], "versione": salvataggi.versione(path),
                "adattati": testo_dvw.adattati(*meta.values())}


_salva_attivi = {}


def con_lucchetto(f):
    """Tutta l'operazione su body["path"] sotto il lucchetto della partita (lettura compresa)."""
    @functools.wraps(f)
    def g(body):
        with salvataggi.lock(body["path"]):
            return f(body)
    return g


def _salva_traccia_inizio(dove, target):
    chiave = os.path.normcase(os.path.abspath(target))
    with _lock:
        n = _salva_attivi.get(chiave, 0) + 1
        _salva_attivi[chiave] = n
    if n > 1:
        diario.evento("salvataggio-concorrente", "server", dove=dove, path=target, attivi=n)
    return chiave


def _salva_traccia_fine(chiave):
    with _lock:
        n = _salva_attivi.get(chiave, 1) - 1
        if n <= 0:
            _salva_attivi.pop(chiave, None)
        else:
            _salva_attivi[chiave] = n


def scout_salva(body):
    path = body["path"]
    t0 = time.perf_counter()
    chiave = _salva_traccia_inizio("scout_salva", path)
    try:
        with salvataggi.lock(path):
            salvataggi.controlla(body, salvataggi.versione(path), path)
            salvataggi.conserva(path, "sostituita" if body.get("sovrascrivi") else "", forza=bool(body.get("sovrascrivi")))
            prima = propaga.righe(path)
            # il file che c'è già fa da base: si cambia solo quello che SpikeLabs gestisce, il resto resta com'era
            dvw_scrivi.scrivi(path, body["partita"], base=path if os.path.exists(path) else None)
            # le modifiche allo scout valgono anche per il file corretto e il file sync (propaga.py)
            esito = {"salvato": path, "righe": len(body["partita"].get("righe", [])), "propagato": propaga.dopo_salvataggio(path, prima),
                     "versione": salvataggi.versione(path)}
        diario.evento("salvataggio", "server", dove="scout_salva", path=os.path.basename(path),
                      righe=esito["righe"], durata_ms=round((time.perf_counter() - t0) * 1000))
        return esito
    except salvataggi.Conflitto:
        raise                                               # non è un errore: decide l'utente nella pagina
    except Exception as e:
        diario.evento("salvataggio-errore", "server", dove="scout_salva", path=os.path.basename(path),
                      errore=f"{type(e).__name__}: {e}", durata_ms=round((time.perf_counter() - t0) * 1000))
        raise
    finally:
        _salva_traccia_fine(chiave)


def scout_squadra(body):
    """Modifica squadra della Rilevazione: rosa e dati della squadra, rinumerazione dei riferimenti nello scout e
    negli altri file della partita (squadra_partita.py); facoltativo, la stessa squadra nella stagione."""
    path, team = body["path"], body["team"]
    vecchio_cod = (dvw_scrivi.leggi(path)["squadre"][team].get("codice") or "").strip()
    st = None
    if body.get("stagione") and not body.get("prova"):
        st = squadra_partita.aggiorna_stagione(stagioni.carica(body["stagione"]), vecchio_cod, body["squadra"])
    with salvataggi.lock(path):
        esito = squadra_partita.applica(path, team, body["squadra"], body.get("riassegna"), bool(body.get("prova")))
    esito["adattati"] = testo_dvw.adattati(*(v for x in [body["squadra"], *(body["squadra"].get("giocatori") or [])]
                                             for k, v in x.items() if k in ("nome", "cognome", "codice", "allenatore", "assistente", "soprannome")))
    if st is not None:
        stagioni.salva(st)
        esito["stagione"] = st["nome"]
    return esito


# ------------------------------------------------------------------ versioni precedenti (salvataggi.py)
def _riassunto(dati):
    """Codici e ultimo punteggio di un .dvw, per riconoscere una versione nell'elenco."""
    righe = dati.decode("latin-1").partition("[3SCOUT]")[2].splitlines()
    codici = sum(1 for r in righe if re.match(r"[*a]\d\d[SREABDF]", r))
    punti = [r for r in righe if re.match(r"[*a]p\d+:\d+;", r)]
    if not punti:
        return {"codici": codici, "punteggio": ""}
    f = punti[-1].split(";")
    casa, osp = f[0][2:].split(":")
    return {"codici": codici, "punteggio": f"{f[8] + '° set ' if len(f) > 8 and f[8] else ''}{int(casa)}-{int(osp)}"}


def partita_versioni(path):
    """Versioni precedenti dello scout e del file corretto di una partita, dalla più recente."""
    base = percorsi.base_scout(path)
    out = []
    for tipo, p in (("Scout", base), ("File corretto", corretto_path(base))):
        for v in salvataggi.elenco(p):
            with open(v["path"], "rb") as f:
                out.append({**_riassunto(f.read()), "id": v["id"], "quando": v["quando"], "motivo": v["motivo"], "tipo": tipo, "path": p})
    return {"versioni": out, "attuali": {t: _riassunto(open(p, "rb").read()) for t, p in
                                         (("Scout", base), ("File corretto", corretto_path(base))) if os.path.exists(p)}}


def partita_scarta(body):
    """Modifiche non salvate che una pagina abbandona dopo un conflitto: restano fra le versioni precedenti."""
    path = body["path"]
    with salvataggi.lock(path):
        base = path if os.path.exists(path) else percorsi.base_scout(path)
        dati = testo_dvw.codifica(dvw_scrivi.componi(body["partita"], base))
        reg = json.dumps(body["registro"], ensure_ascii=False).encode("utf-8") if body.get("registro") else None
        return {"id": salvataggi.conserva(path, "scartata", forza=True, dati=dati, registro=reg)}


def partita_ripristina(body):
    """Rimette una versione precedente. Il file com'è adesso diventa a sua volta una versione; per lo scout le
    differenze valgono anche per il file corretto e il file sync, come in ogni modifica dell'utente."""
    path = body["path"]
    with salvataggi.lock(path):
        dvw, registro = salvataggi.contenuto(path, body["id"])
        salvataggi.conserva(path, "ripristino", forza=True)
        prima = propaga.righe(path)
        salvataggi.scrivi_byte(path, dvw)
        if registro is not None and path.lower().endswith(" - corretto.dvw"):
            salvataggi.scrivi_byte(registro_path(path), registro)
        esito = {"ripristinato": path, "propagato": propaga.dopo_salvataggio(path, prima)}
    diario.evento("ripristino-versione", "server", path=os.path.basename(path), versione=body["id"])
    return esito


def backup_azione(body):
    az = body.get("azione", "")
    if az == "esegui":
        if backup.esegui() is None:
            raise ValueError("Nessuna partita nelle stagioni: copia non eseguita")
        return backup.stato()
    if az == "attivo":
        return backup.configura(attivo=body.get("valore"))
    if az == "cartella":
        p = scegli("cartella-backup", backup.stato()["cartella"])
        return backup.configura(cartella=p) if p else backup.stato()
    if az == "apri":
        d = backup.stato()["cartella"]
        if not os.path.isdir(d):
            raise ValueError("Cartella non ancora creata: nessuna copia eseguita")
        sistema.apri(d)
        return {"ok": True}
    raise ValueError("azione sconosciuta")


# ------------------------------------------------------------------ correzione
"""Correzione dei file di altri programmi (richiesta dell'utente 2026-10-13): alzate, basi, combinazioni,
arrivi, direzioni e colpo H/P/T da completare. Il lavoro va in "<nome> - corretto.dvw" accanto allo scout
(decisione dell'utente), lo scout non si tocca. Cosa è stato confermato sta in "<nome> - corretto.correzione.json":
i campi pieni non bastano, perché quei programmi scrivono M e H fissi su tutti gli attacchi."""


def versioni(path):
    """I file della stessa partita nella stessa cartella: scout, file corretto (Post-scout), file sync (motore e
    revisione). Ogni pagina mostra quale è aperto e lascia scegliere (richiesta dell'utente 2026-10-15)."""
    base = percorsi.base_scout(path)
    root, ext = os.path.splitext(base)
    out = []
    for tipo, etichetta, p in (("scout", "Scout", base), ("corretto", "File corretto", root + " - corretto" + ext),
                               ("sync", "File sync", sync_path(base))):
        if os.path.exists(p):
            out.append({"tipo": tipo, "etichetta": etichetta, "path": p, "file": os.path.basename(p),
                        "modificato": time.strftime("%d/%m/%Y %H:%M", time.localtime(os.path.getmtime(p)))})
    return {"aperto": path, "versioni": out}


def corretto_path(path):
    root, ext = os.path.splitext(percorsi.base_scout(path))
    return f"{root} - corretto{ext}"


def registro_path(cp):
    return percorsi.accessorio(os.path.splitext(cp)[0] + ".correzione.json", crea=True)


_storico_cache = {}


def _righe_scout(p):
    """Solo le righe di scout che servono alle proposte (codici dei giocatori e punti), con la cache."""
    try:
        mt = os.path.getmtime(p)
    except OSError:
        return []
    c = _storico_cache.get(p)
    if c and c[0] == mt:
        return c[1]
    with open(p, encoding="cp1252", errors="replace") as f:
        scout = f.read().partition("[3SCOUT]")[2]
    out = [l for l in scout.splitlines() if re.match(r"^[*a](\d\d[SREABDF]|p\d)", l)]
    _storico_cache[p] = (mt, out)
    return out


def correzione_storico(path):
    """Le partite da cui imparare le proposte: quelle della stagione del file (tranne la partita stessa)
    e quelle di DV4 Sync (le partite dell'utente rilevate in DataVolley, con combinazioni e basi)."""
    pos = posizione(path)
    io = os.path.normcase(corretto_path(path))
    files, visti = [], set()
    cand = file_stagione(pos["stagione"]) if pos else []
    try:
        cand += [info["dvw"] for info in load_partite().values() if info.get("dvw")]
    except (OSError, ValueError):
        pass
    for p in cand:
        cp = os.path.normcase(corretto_path(p))
        if cp == io or not os.path.exists(p):
            continue
        k = os.path.basename(cp)                       # la stessa partita in due posti conta una volta
        if k in visti:
            continue
        visti.add(k)
        # il lavoro di Post-scout insegna alle altre partite: se c'è il "- corretto" (combinazioni, basi e arrivi
        # completati dall'utente) si impara da quello invece che dallo scout del collega
        src = corretto_path(p) if os.path.exists(corretto_path(p)) else p
        files.append({"file": os.path.basename(src), "righe": _righe_scout(src)})
    return files


def tempi_motore(base):
    """Tempi degli attacchi nel "<nome> - sync.dvw" (stima del motore, più i tempi già verificati),
    nell'ordine del file, con la sicurezza della stima: la Correzione li propone accanto ai suoi."""
    sp = sync_path(base)
    if not os.path.exists(sp):
        return None
    stime = read_json(percorsi.accessorio(os.path.splitext(sp)[0] + ".stime.json"), {}).get("righe", {})
    tempi = [[t.video_time, stime.get(str(t.row.index), {}).get("livello")]
             for ra in Match(sp).rallies for t in ra.touches if t.skill == "A"]
    # nel file sync un tempo senza livello di stima e uguale allo scout è una copia dello scout (set non stimato dal
    # motore, es. il set 4 di Aquila – Santa Teresa): non è una proposta del motore (2026-10-15)
    if os.path.exists(base):
        sc = [t.video_time for ra in Match(base).rallies for t in ra.touches if t.skill == "A"]
        if len(sc) == len(tempi):
            tempi = [[None, None] if lv is None and tv == sc[k] else [tv, lv] for k, (tv, lv) in enumerate(tempi)]
    # battute riallineate dal motore (scout dei colleghi con la S lontana dalla ricezione, 2026-11-16): solo quelle
    # che hanno una stima nel registro; le altre sono la battuta dello scout copiata
    battute = [[t.video_time, stime[str(t.row.index)].get("livello")] if str(t.row.index) in stime else [None, None]
               for ra in Match(sp).rallies for t in ra.touches if t.skill == "S"]
    # palla alta o veloce vista nel video (palla_alta.scrivi): logaritmo di rapporto, > 0 = alta; None = non calcolata
    palla = read_json(percorsi.accessorio(os.path.splitext(sp)[0] + ".palla.json"), {}).get("righe", {})
    if palla:
        att = [t.row for ra in Match(sp).rallies for t in ra.touches if t.skill == "A"]
        v = [palla.get(str(r.index)) for r in att]
        tempi = [[*x, y[0] if y and y[1] == r.code[:4] else None] for x, y, r in zip(tempi, v, att)]
    # righe di scout del file sync: la pagina ne ricava set, punteggio, squadra e giocatore di ogni attacco e battuta
    # e li abbina a quelli del file aperto per scambio (non per ordine): inserire o togliere un attacco non sposta
    # le stime degli altri
    righe = dvw_scrivi.leggi(sp)["righe"]
    # scambi con un probabile attacco non scritto (sincronizza.cerca_mancanti): set, punteggio prima, istante, squadra
    mp = percorsi.accessorio(os.path.splitext(sp)[0] + ".mancanti.json")
    mancanti = read_json(mp, {}).get("scambi") if os.path.exists(mp) else None
    return {"file": sp, "tempi": tempi, "battute": battute, "righe": righe, "mancanti": mancanti}


def versione_correzione(cp, base):
    """Impronta di quello che il Post-scout ha aperto: file corretto (o scout, se non c'è ancora) e registro."""
    return salvataggi.versione(cp if os.path.exists(cp) else base, registro_path(cp))


def correzione_apri(path):
    cp = corretto_path(path)
    base = path if not path.lower().endswith(" - corretto.dvw") else cp[:-len(" - corretto.dvw")] + ".dvw"
    src = cp if os.path.exists(cp) else base
    ver, registro = versione_correzione(cp, base), read_json(registro_path(cp), {})
    x = dvw_scrivi.leggi(src)
    pos = posizione(base)
    st = None
    if pos:
        try:
            st = stagioni.carica(pos["stagione"])
        except Exception:                               # noqa: BLE001
            st = None
    vid = video_for(src)
    x.update(path=base, aperto=src, salva_in=cp, esiste=os.path.exists(cp), dove=pos,
             stagione=pos["stagione"] if pos else "",
             tab_combinazioni=st["combinazioni"] if st else x["combinazioni"],
             tab_chiamate=st["chiamate"] if st else x["chiamate"],
             video_url=vid["url"], conversione=vid["conversione"], conv=vid["conv"],
             versione=ver, registro=registro, storico=correzione_storico(base),
             motore=tempi_motore(base))
    return x


def correzione_salva(body):
    path = body["path"]
    cp = corretto_path(path)
    t0 = time.perf_counter()
    chiave = _salva_traccia_inizio("correzione_salva", cp)
    try:
        with salvataggi.lock(cp):
            salvataggi.controlla(body, versione_correzione(cp, path), cp)
            salvataggi.conserva(cp, "sostituita" if body.get("sovrascrivi") else "", forza=bool(body.get("sovrascrivi")))
            # senza file corretto si parte dallo scout: il resto del file resta com'era
            dvw_scrivi.scrivi(cp, body["partita"], base=cp if os.path.exists(cp) else path)
            salvataggi.scrivi_byte(registro_path(cp), json.dumps(body.get("registro", {}), ensure_ascii=False).encode("utf-8"))
            nuova = versione_correzione(cp, path)
        diario.evento("salvataggio", "server", dove="correzione_salva", path=os.path.basename(cp),
                      righe=len(body["partita"].get("righe", [])), durata_ms=round((time.perf_counter() - t0) * 1000))
        return {"salvato": cp, "versione": nuova}
    except salvataggi.Conflitto:
        raise
    except Exception as e:
        diario.evento("salvataggio-errore", "server", dove="correzione_salva", path=os.path.basename(cp),
                      errore=f"{type(e).__name__}: {e}", durata_ms=round((time.perf_counter() - t0) * 1000))
        raise
    finally:
        _salva_traccia_fine(chiave)


# ------------------------------------------------------------------ posizioni in ricezione e difesa
"""Pagina /posizioni (richiesta dell'utente 2026-11-03): l'utente sceglie nel video l'istante del colpo d'attacco
(o poco prima della battuta) e riceve il campo con i giocatori della squadra che difende o riceve. Il lavoro si
salva in "<nome>.posizioni.json" nella cartella nascosta della partita: {"colori": {sq: tinta del libero}, "azioni": {id: …}}."""


def _posizioni_partita(path):
    base = _base_dvw(path)
    name = motore_nome(base)
    if not name or not os.path.exists(os.path.join(DATI, f"persone_{name}.npz")):
        raise ValueError("Analisi video della partita non eseguita: Partite → Analisi video")
    info = load_partite()[name]
    cp = corretto_path(base)
    src = cp if os.path.exists(cp) else base
    stime = percorsi.accessorio(os.path.splitext(sync_path(base))[0] + ".stime.json")
    reg = percorsi.accessorio(os.path.splitext(base)[0] + ".posizioni.json", crea=True)
    return base, src, name, info["calibrazione"], dvw_video(base), stime, reg


def posizioni_apri(path):
    base, src, name, cal, vp, stime, reg = _posizioni_partita(path)
    x = dvw_scrivi.leggi(src)
    vid = video_for(base)
    out = posizioni.azioni(src, name, cal, stime)
    out.update(path=base, aperto=src, squadre={k: {"nome": v.get("nome", ""), "codice": v.get("codice", "")} for k, v in x["squadre"].items()},
               giocatori={k: {str(g.get("numero")): g.get("cognome", "") for g in v.get("giocatori", [])} for k, v in x["squadre"].items()},
               rosa={k: {str(g.get("numero")): {"ruolo": int(g.get("ruolo") or 0), "L": bool(g.get("libero"))} for g in v.get("giocatori", [])}
                     for k, v in x["squadre"].items()},
               video_url=vid["url"], conversione=vid["conversione"], registro=read_json(reg, {}))
    return out


def posizioni_elenco(stagione):
    """Partite della stagione per la pagina Posizioni: analisi video fatta o no, posizioni già scelte."""
    out = []
    for x in scout_elenco(stagione):
        p = x["path"]
        name = motore_nome(p)
        analisi = bool(name and os.path.exists(os.path.join(DATI, f"persone_{name}.npz")))
        reg = percorsi.accessorio(os.path.splitext(p)[0] + ".posizioni.json")
        r = read_json(reg, {}) if reg and os.path.exists(reg) else {}
        az = list(r.get("azioni", {}).values())
        x.update(analisi=analisi, ricezioni=sum(1 for v in az if v.get("tipo") == "ricezione"),
                 difese=sum(1 for v in az if v.get("tipo") == "difesa"), liberi=len(r.get("colori", {})),
                 video=bool(dvw_video(p)))
        out.append(x)
    return sorted(out, key=lambda x: x["data"][6:10] + x["data"][3:5] + x["data"][0:2] if len(x["data"]) >= 10 else "", reverse=True)


def posizioni_stime(body):
    """Stime delle posizioni all'istante proposto, per le azioni chieste dalla pagina ({id, t})."""
    base, src, name, cal, vp, stime, reg = _posizioni_partita(body["path"])
    tinta = read_json(reg, {}).get("colori", {}).get(body["sq"])
    vv = percorsi.trova_video(vp) if vp else None
    return posizioni.stime(name, cal, vv, [(a["id"], float(a["t"])) for a in body["azioni"]], tinta)


def posizioni_campo(path, t, sq):
    base, src, name, cal, vp, stime, reg = _posizioni_partita(path)
    tinta = read_json(reg, {}).get("colori", {}).get(sq)
    return posizioni.campo(name, cal, vp, float(t), tinta)


def posizioni_salva(body):
    base, src, name, cal, vp, stime, reg = _posizioni_partita(body["path"])
    with _lock:
        r = read_json(reg, {})
        r.setdefault("azioni", {})
        if body.get("voce") is None:
            r["azioni"].pop(body["id"], None)
        else:
            r["azioni"][body["id"]] = body["voce"]
        lib = body.get("libero")                        # clic sul libero: se ne impara la tinta per la squadra
        if lib:
            tinta = posizioni.tinta_di(vp, float(lib["t"]), lib["box"])
            if tinta:
                r.setdefault("colori", {})[lib["sq"]] = tinta
        tmp = reg + ".tmp"
        with open(tmp, "w", encoding="utf-8") as f:
            json.dump(r, f, ensure_ascii=False)
        os.replace(tmp, reg)
    return {"registro": r}


# ------------------------------------------------------------------ panchina
"""La pagina pubblica della panchina (panchina.py): qui si calcola cosa mostra, dalla partita che la Rilevazione
manda a ogni codice. Niente percorsi di file nella vista: va su internet."""
SKILL_IT = {"S": "Battuta", "R": "Ricezione", "E": "Alzata", "A": "Attacco", "B": "Muro", "D": "Difesa", "F": "Free ball"}


def _descrivi(code, nomi, combos, calls):
    m = re.match(r"^([*a])(\d\d)([SREABDF])(.)?(.)?(..)?", code or "")
    if not m:
        return None
    team, num, sk = m.group(1), m.group(2), m.group(3)
    val = (m.group(5) or "").replace("~", "")
    cb = (m.group(6) or "").replace("~", "")
    extra = ""
    if sk == "A" and cb:
        extra = f"{cb} {combos.get(cb.upper(), '')}".strip()
    elif sk == "E" and cb.startswith("K"):
        extra = f"{cb} {calls.get(cb.upper(), '')}".strip()
    return {"sq": team, "num": int(num), "nome": nomi.get(f"{team}{num}", ""), "fond": SKILL_IT[sk], "f": sk, "val": val, "extra": extra}


def _categoria(a):
    """Distribuzione del palleggiatore, come le basi di DV4: F (posto 4 e dietro da 5), C (centro),
    B (posto 2 e dietro da 1), P (pipe), S (attacca il palleggiatore)."""
    if a.get("palleggiatore") not in (None, "") and str(a.get("giocatore")) == str(a.get("palleggiatore")):
        return "S"
    return {"4": "F", "7": "F", "5": "F", "3": "C", "2": "B", "9": "B", "1": "B", "8": "P", "6": "P"}.get(str(a.get("partenza") or ""), "")


def panchina_vista(p):
    d = os.path.join(CACHE, "panchina")
    os.makedirs(d, exist_ok=True)
    tmp = os.path.join(d, "live.dvw")
    dvw_scrivi.scrivi(tmp, p["partita"])
    m = Match(tmp)
    nomi = players(m)
    tab = tabellino_dati(tmp)
    tab["path"] = ""
    tab["partita"]["file"] = ""
    az = montaggio.azioni(m, nomi)
    par = p["partita"]
    combos = {c["codice"].upper(): c.get("descrizione", "") for c in par.get("combinazioni", [])}
    calls = {c["codice"].upper(): c.get("descrizione", "") for c in par.get("chiamate", [])}
    st = p.get("stato", {})
    rec = bool(p.get("rec"))
    squadre = {t: {"nome": par["squadre"][t].get("nome", ""), "codice": par["squadre"][t].get("codice", "")} for t in ("*", "a")}
    form = {}
    for t in ("*", "a"):
        L = (st.get("lineup") or {}).get(t) or []
        form[t] = [{"pos": i + 1, "num": n, "nome": nomi.get(f"{t}{int(n):02d}", "") if n else "",
                    "pal": bool(n) and n == (st.get("setter") or {}).get(t)} for i, n in enumerate(L)]
    # ultimi scambi, dal più recente
    scambi = collections.OrderedDict()
    for a in az:
        scambi.setdefault((a["set"], a["scambio"]), []).append(a)
    ultimi = []
    chiavi = list(scambi)
    parz = p.get("parziali", [])
    sc = st.get("score") or {}

    def dopo_di(i):
        """punteggio dopo lo scambio: quello prima dello scambio dopo, se è nello stesso set; se no il finale
        del set, o il punteggio attuale per l'ultimo scambio"""
        s = chiavi[i][0]
        if i + 1 < len(chiavi) and chiavi[i + 1][0] == s:
            return tuple(int(x) for x in str(scambi[chiavi[i + 1]][0]["punteggio"] or "0-0").split("-"))
        if i + 1 == len(chiavi) and st.get("set") == s and not st.get("finished") and int(sc.get("*", 0)) + int(sc.get("a", 0)) > 0:
            return int(sc.get("*", 0)), int(sc.get("a", 0))
        if 0 < s <= len(parz):
            return int(parz[s - 1].get("*", 0)), int(parz[s - 1].get("a", 0))
        return None
    for i in range(len(chiavi) - 1, max(-1, len(chiavi) - 21), -1):
        s, n = chiavi[i]
        L = scambi[chiavi[i]]
        h0, v0 = (int(x) for x in str(L[0]["punteggio"] or "0-0").split("-"))
        d = dopo_di(i) or (h0, v0)
        h, v = d
        vince = "*" if h > h0 else "a" if v > v0 else None
        cod = []
        for a in L:
            x = _descrivi(a["codice"], nomi, combos, calls)
            if x:
                x["t"] = a["t"] if rec else None
                cod.append(x)
        # replay: dalla battuta fino al fine azione (riga del punto, che prende il tempo quando si preme il tasto)
        ultimi.append({"set": s, "prima": L[0]["punteggio"], "dopo": f"{h}-{v}", "vince": vince, "codici": cod,
                       "t": next((c["t"] for c in cod if c["t"] is not None), None),
                       "fine": L[0].get("t_fine") if rec else None})
    in_corso = [x for x in (_descrivi(c, nomi, combos, calls) for c in p.get("in_corso", [])) if x]
    dist = {"*": [], "a": []}
    for a in az:
        if a["fondamentale"] != "A":
            continue
        z = str(a.get("partenza") or "")
        dist[a["squadra"]].append({"rot": a.get("rotazione") or "", "cat": _categoria(a), "z": {"1": "9", "6": "8", "5": "7"}.get(z, z),
                                   "fase": a.get("fase_att") or "",
                                   "ric": a.get("ricezione") or "", "val": a.get("valutazione") or "", "set": a["set"]})
    # squadra di riferimento (Preferenze → Generale, predefinita come in comune.js): il tablet la usa in miaSquadra()
    mia = preferenze_leggi().get("mia.squadra")
    vista = {"squadre": squadre, "mia_squadra": "Aquila" if mia is None else str(mia), "stato":{k: st.get(k) for k in ("set", "score", "setsWon", "serving", "finished", "subs", "timeouts")},
             "parziali": p.get("parziali", []), "formazioni": form, "in_corso": in_corso, "scambi": ultimi,
             "numeri": {t: {"squadra": tab["squadra"].get(t, {}), "fasi": tab["fasi"].get(t, {}), "rotazioni": tab["rotazioni"].get(t, {}),
                            "giocatori": [{"num": g["numero"], "nome": g["nome"], "tot": g.get("tot", {}), **{k: g.get(k) for k in [str(x) for x in tab["set"]]}}
                                          for g in tab["giocatori"].get(t, [])]} for t in ("*", "a")},
             "set_giocati": tab["set"], "distribuzione": dist, "data": par.get("meta", {}).get("data", ""), "aggiornato": time.strftime("%H:%M:%S")}
    return vista, tab


def panchina_comando(body):
    a = body.get("azione")
    if a == "avvia":
        st = PANCHINA.avvia(body.get("pin"), body.get("qualita", 720), panchina.cloudflared_exe(HERE) or None,
                            lan=bool(body.get("lan", False)))
    elif a == "ferma":
        st = PANCHINA.ferma()
    elif a == "riavvia-tunnel":
        st = PANCHINA.riavvia_tunnel(panchina.cloudflared_exe(HERE) or None)
    elif a == "nuovo-indirizzo":
        st = PANCHINA.riavvia_tunnel(panchina.cloudflared_exe(HERE) or None, nuovo=True)
    elif a == "overlay-chiave":
        PANCHINA.nuova_chiave()
        st = PANCHINA.stato()
    elif a == "aggiorna":
        if PANCHINA.server is not None:
            PANCHINA.aggiorna(body["payload"])
        st = {"ok": True}
    else:
        raise ValueError("azione sconosciuta")
    return st



# Overlay per OBS (richiesta dell'utente 2026-10-24: "un overlay OBS durante la rilevazione con il punteggio delle due
# squadre, per la diretta"). La Rilevazione manda punteggio e impostazioni a ogni cambio; la pagina /overlay (sorgente
# Browser di OBS, sfondo trasparente) li legge. Solo in memoria: il server ascolta su 127.0.0.1, OBS sta su questo PC.
OVERLAY = {"v": 0, "stato": None}
_overlay_lock = threading.Lock()


def overlay_aggiorna(body):
    with _overlay_lock:
        OVERLAY["stato"] = body.get("stato")
        OVERLAY["v"] += 1
        return {"v": OVERLAY["v"]}



def overlay_leggi():
    with _overlay_lock:
        return dict(OVERLAY)


PANCHINA = panchina.Panchina(WEB, CACHE, video.CATTURA, panchina_vista, overlay_leggi,
                             os.path.join(percorsi.LOCALE, "overlay.json"))


# ------------------------------------------------------------------ tabellino
def tabellino_dati(path):
    """Tabellino della partita (tutta e per set) più i dati di testa dell'incontro,
    nello stesso ordine del tabellino stampato da DV4."""
    m = Match(path)
    t = tabellino.calcola(m, players(m))
    info = info_dvw(path)
    t["partita"] = {k: info[k] for k in ("data", "ora", "casa", "ospite", "set_casa", "set_ospite",
                                         "parziali", "competizione", "fase", "giornata", "file")}
    # [3MATCH]: data;ora;annata;competizione;fase;impianto;giornata;…
    mm = (m.section_lines("3MATCH") or [""])[0].split(";")
    t["partita"]["annata"] = mm[2] if len(mm) > 2 else ""
    t["partita"]["impianto"] = mm[5] if len(mm) > 5 else ""
    # [3TEAMS]: codice;nome;set vinti;allenatore;assistente;colore;…
    t["panchina"] = {}
    for team, l in zip(("*", "a"), m.section_lines("3TEAMS")[:2]):
        f = l.split(";")
        t["panchina"][team] = {"allenatore": f[3] if len(f) > 3 else "", "assistente": f[4] if len(f) > 4 else ""}
    # [3SET]: giocato;parziale a 8;a 16;a 21;finale;durata in minuti
    t["set_dati"] = []
    for i, l in enumerate(m.section_lines("3SET")):
        f = l.split(";")
        if len(f) < 6 or not f[4].strip():
            continue
        t["set_dati"].append({"n": i + 1, "p8": f[1].strip(), "p16": f[2].strip(), "p21": f[3].strip(),
                              "finale": f[4].strip(), "durata": f[5].strip()})
    # L (libero) / C (capitano): campo 12 delle righe dei giocatori
    flag = {}
    for sec, team in (("3PLAYERS-H", "*"), ("3PLAYERS-V", "a")):
        for l in m.section_lines(sec):
            f = l.split(";")
            if len(f) > 12 and f[1].strip().isdigit():
                flag[f"{team}{int(f[1]):02d}"] = f[12].strip()[:1]
    # rosa intera (anche chi non ha giocato) e, per ogni set, la colonna dei giocatori del file:
    # numero = posizione di partenza, "*" = entrato dalla panchina (liberi compresi), vuoto = non in campo
    nomi = players(m)
    for team, sec in (("*", "3PLAYERS-H"), ("a", "3PLAYERS-V")):
        per = {g["numero"]: g for g in t["giocatori"][team]}
        for l in m.section_lines(sec):
            f = l.split(";")
            if len(f) < 8 or not f[1].strip().isdigit():
                continue
            n = int(f[1])
            g = per.get(n)
            if g is None:
                g = {"numero": n, "nome": nomi.get(f"{team}{n:02d}", ""), "parte": {}}
                for s in t["set"] + ["tot"]:
                    g[str(s)] = dict(tabellino._vuoto(), vp=0)
                t["giocatori"][team].append(g)
                per[n] = g
            for s in t["set"]:
                v = f[2 + s].strip() if 2 + s < len(f) else ""
                if v == "*" or v.isdigit():
                    g["parte"][s] = int(v) if v.isdigit() else "*"
        t["giocatori"][team].sort(key=lambda g: g["numero"])
    for team in ("*", "a"):
        for g in t["giocatori"][team]:
            g["ruolo"] = flag.get(f"{team}{g['numero']:02d}", "")
    t["path"] = path
    return t


# ------------------------------------------------------------------ montaggi video
def montaggio_dati(path):
    """Le azioni di una partita e il suo video, per la pagina dei montaggi."""
    ver = salvataggi.versione(path)              # prima della lettura: se cambia in mezzo, al salvataggio si vede
    m = Match(path)
    vid = video_for(path)
    # sigle delle squadre (LET26…) e nomi di combinazioni e chiamate (X5 → "Spinta in posto 4"),
    # per la sovraimpressione: vengono dalle sezioni del .dvw stesso
    try:
        sq, combos, calls = stagioni.squadre_da_dvw(path)
    except Exception:                               # noqa: BLE001
        sq, combos, calls = [], [], []
    # ruolo dei giocatori (campo 13 di 3PLAYERS: 1 libero, 2 schiacciatore, 3 opposto, 4 centrale, 5 palleggiatore)
    ruoli = {}
    for sec, team in (("3PLAYERS-H", "*"), ("3PLAYERS-V", "a")):
        for l in m.section_lines(sec):
            f = l.split(";")
            if len(f) > 13 and f[1].strip().isdigit() and f[13].strip().isdigit():
                ruoli[f"{team}{int(f[1]):02d}"] = int(f[13])
    return {"path": path, "versione": ver, "titolo": " - ".join(m.teams), "squadre": m.teams, "giocatori": players(m), "ruoli": ruoli,
            "sigle": [t.get("codice", "") for t in sq],
            "combinazioni": {c["codice"].upper(): c["descrizione"] for c in combos if c.get("descrizione")},
            "chiamate": {c["codice"].upper(): c["descrizione"] for c in calls if c.get("descrizione")},
            "tab_combinazioni": combos, "tab_chiamate": calls,          # complete, per i disegni delle analisi
            "video_url": vid["url"], "video_file": vid["file"], "conversione": vid["conversione"], "conv": vid["conv"],
            "azioni": montaggio.azioni(m, players(m))}


def montaggio_sorgente(path):
    """Il file video da tagliare: quello convertito se c'e, altrimenti l'originale."""
    name = tracker_name(path)
    if name:
        v, conv = web_video(name, load_partite()[name])
        return v, conv
    return media_video(dvw_video(path))


def montaggio_video_mancanti(body):
    """Dei file in `paths`, quelli il cui video non si può montare: controllo della pagina prima dell'esportazione."""
    out = []
    for p in dict.fromkeys(body.get("paths") or []):
        src, conv = montaggio_sorgente(p)
        if not src:
            out.append({"path": p, "file": os.path.basename(p), "da_convertire": conv,
                        "video": video_for(p)["file"] or ""})
    return {"mancanti": out}


def montaggio_esporta(body):
    """clip: [{path, inizio, fine, testo}] — anche di partite diverse (montaggio su più video); altezza: 720 o 1080."""
    clip = body.get("clip", [])
    if not clip:
        raise ValueError("Nessuno spezzone da montare")
    sorgenti = {}
    fuori = []
    for c in clip:
        if c.get("cartello"):                       # cartello di un blocco: immagine ferma, nessun video
            continue
        p = c.get("path") or body.get("path")
        if p not in sorgenti:
            src, conv = montaggio_sorgente(p)
            sorgenti[p] = src
            if not src:
                fuori.append((os.path.basename(p), "video da convertire" if conv else "video mancante"))
        c["sorgente"] = sorgenti[p]
    if fuori:
        raise ValueError("; ".join(f"{n}: {m}" for n, m in fuori))
    out = body["out"]
    chiave = "montaggio:" + os.path.normcase(os.path.abspath(out))     # percorso intero: stessi nomi in cartelle diverse
    montaggio.avvia(_jobs, _lock, chiave, ffmpeg(), clip, out, body.get("cartello"), body.get("altezza") or 720)
    return {"chiave": chiave, "out": out, "spezzoni": sum(1 for c in clip if not c.get("cartello")),
            "video": len(set(sorgenti.values()))}


def telefono_scarica(body):
    """Scarica una registrazione del telefono (.ts) e la trasforma in MP4 senza ricodificare; accanto, nella
    cartella .spikelabs, i dati per i timecode (ora d'inizio, PTS del primo fotogramma). Lavoro in background."""
    nome, out = body["nome"], body["out"]
    if not out.lower().endswith(".mp4"):
        out += ".mp4"
    reg = next((x for x in telefono.TELEFONO.registrazioni().get("registrazioni", []) if x.get("nome") == nome), None)
    if reg is None:
        raise ValueError("Registrazione non trovata sul telefono")
    chiave = "telefono:" + nome
    with _lock:
        _jobs[chiave] = {"tipo": "telefono", "stato": "in corso", "avanzamento": 0, "messaggio": "avvio…"}

    def agg(**kw):
        with _lock:
            _jobs[chiave].update(**kw)

    def run():
        tmp = out + ".ts.part"
        try:
            telefono.TELEFONO.scarica(nome, tmp, lambda f, t: agg(
                avanzamento=int(90 * f / t) if t else 0, messaggio=f"{f / 1e6:.0f} di {t / 1e6:.0f} MB"))
            agg(avanzamento=92, messaggio="conversione in MP4 (senza ricodifica)")
            r = subprocess.run([ffmpeg(), "-hide_banner", "-nostdin", "-y", "-i", tmp, "-map", "0:v:0", "-c", "copy",
                                "-avoid_negative_ts", "make_zero", "-movflags", "+faststart", out],
                               stdin=subprocess.DEVNULL, capture_output=True, text=True, errors="ignore",
                               creationflags=NO_WINDOW)
            if r.returncode != 0 or not os.path.exists(out):
                raise RuntimeError("conversione in MP4: " + r.stderr.strip()[-200:])
            os.remove(tmp)
            video.scrivi_meta_telefono(out, {"inizio_ms": reg.get("inizio_ms"), "pts0_us": reg.get("pts0_us"),
                                             "base": reg.get("base"), "fps": reg.get("fps"),
                                             "origine": reg.get("motivo") or "telefono", "file_telefono": nome})
            agg(stato="fatto", avanzamento=100, messaggio=out)
        except Exception as e:                      # noqa: BLE001
            agg(stato="errore", avanzamento=0, messaggio=f"{e} (lo scaricamento riprende da dove si è fermato)")

    threading.Thread(target=run, daemon=True).start()
    return {"chiave": chiave, "out": out}


def _secondi_orario(o):
    """'07.40.34' → secondi dalla mezzanotte, o None."""
    p = str(o).strip().split(".")
    if len(p) != 3 or not all(x.isdigit() for x in p):
        return None
    return int(p[0]) * 3600 + int(p[1]) * 60 + int(p[2])


@con_lucchetto
def timecode_telefono(body):
    """Timecode dei codici per un video registrato sul telefono, appena collegato alla partita:
    - copia di riserva di una registrazione fatta sul PC (stesso orologio del telefono): timecode spostati della
      differenza fra l'inizio dei due file (modo "allinea");
    - registrazione fatta dal telefono da solo: timecode = orario del codice (campo 7) − ora d'inizio del video
      (modo "orario"; orologi di PC e telefono sincronizzati via rete: precisione circa 1 s).
    Senza `conferma` dice solo cosa farebbe."""
    path, vid, prima = body["path"], body.get("video") or dvw_video(body["path"]), body.get("prima") or ""
    meta = video.leggi_meta_telefono(vid) if vid else None
    if not meta:
        return {"modo": ""}
    m = Match(path)
    righe = [r for r in m.rows if _secondi_orario(r.fields[7]) is not None]
    con_tc = [r for r in m.rows if r.video_time is not None]
    mp = video.leggi_meta_telefono(prima) if prima else None
    if (mp and mp.get("origine") == "pc" and mp.get("pts0_us") and meta.get("pts0_us", -1) > 0
            and mp.get("base") is not None and str(mp.get("base")) == str(meta.get("base")) and con_tc):
        dt = (mp["pts0_us"] - meta["pts0_us"]) / 1e6
        if not body.get("conferma"):
            return {"modo": "allinea", "secondi": round(dt, 2), "righe": len(con_tc)}
        n = _sposta_file(path, dt)
        return {"modo": "allinea", "secondi": round(dt, 2), "righe": n, "fatto": True}
    if not meta.get("inizio_ms") or not righe:
        return {"modo": ""}
    inizio = datetime.datetime.fromtimestamp(meta["inizio_ms"] / 1000)
    s0 = inizio.hour * 3600 + inizio.minute * 60 + inizio.second + inizio.microsecond / 1e6
    durata = (video.info(ffmpeg(), vid) or {}).get("durata") or 0
    calc = []
    for r in righe:
        t = _secondi_orario(r.fields[7]) - s0
        if t < -43200:
            t += 86400                                   # partita a cavallo della mezzanotte
        calc.append((r, t))
    dentro = [(r, t) for r, t in calc if 0 <= t <= (durata or 1e9) + 5]
    if not body.get("conferma"):
        return {"modo": "orario", "inizio": inizio.strftime("%H:%M:%S"), "righe": len(dentro),
                "fuori": len(calc) - len(dentro), "gia": len(con_tc)}
    salvataggi.conserva(path, "timecode", forza=True)
    for r, t in dentro:
        m.set_video_time(r, max(0, int(t)))
    m.save(path)
    return {"modo": "orario", "righe": len(dentro), "fatto": True}


def montaggio_tempo(body):
    """changes: {riga: secondi}. Nei Montaggi si lavora a file (decisione dell'utente): il tempo
    si scrive nel .dvw aperto, dopo averne fatto la copia .bak; cambia solo il campo del tempo."""
    path = body["path"]
    with salvataggi.lock(path):
        salvataggi.controlla(body, salvataggi.versione(path), path)       # le righe sono per posizione nel file
        salvataggi.conserva(path)
        prima = propaga.righe(path)
        m = Match(path)
        by_index = {r.index: r for r in m.rows}
        n = 0
        for k, v in body.get("changes", {}).items():
            r = by_index.get(int(k))
            if r is not None and r.video_time != (None if v is None else max(0, int(v))):
                m.set_video_time(r, v)
                n += 1
        m.save(path)
        return {"salvato": path, "righe_cambiate": n, "propagato": propaga.dopo_salvataggio(path, prima),
                "versione": salvataggi.versione(path)}


def _sposta_file(path, dt):
    """Sposta di dt secondi tutti i tempi video di un .dvw (con copia .bak prima). Ritorna le righe spostate."""
    with salvataggi.lock(path):
        salvataggi.conserva(path, "timecode", forza=True)
        m = Match(path)
        n = 0
        for r in m.rows:
            t = r.video_time
            if t is None:
                continue
            m.set_video_time(r, max(0, int(t + dt)))
            n += 1
        m.save(path)
        return n


def _sposta_stime(sync_path, dt):
    """Il motore considera "corretti a mano" i tempi del file sync diversi da quelli che aveva scritto
    (`scritto` in .stime.json): spostando in blocco il file si sposta anche quello, se no alla rigenerazione
    tutti i tempi spostati verrebbero tenuti al posto delle stime (trovato 2026-10-25 su AQ26 – PAL27)."""
    p = percorsi.accessorio(sync_path[:-4] + ".stime.json")
    if not os.path.exists(p):
        return
    d = read_json(p, {})
    for v in (d.get("righe") or {}).values():
        if isinstance(v.get("scritto"), (int, float)):
            v["scritto"] = max(0, int(v["scritto"] + dt))
    salvataggi.scrivi_byte(p, json.dumps(d).encode("utf-8"))


@con_lucchetto
def montaggio_sposta(body):
    """Sposta di N secondi TUTTI i tempi video del file aperto (con copia .bak prima). Se è lo scout, lo stesso
    spostamento va nel file corretto e nel file sync (regola dell'utente: le sue modifiche valgono in tutti i file),
    righe aggiunte dal Post-scout comprese, e nei timecode dello scout conservati nel registro (t0)."""
    path, dt = body["path"], float(body["secondi"])
    salvataggi.controlla(body, salvataggi.versione(path), path)
    n = _sposta_file(path, dt)
    propagato = []
    low = path.lower()
    if not low.endswith((" - corretto.dvw", " - sync.dvw")):
        root = path[:-4]
        for dest in (root + " - corretto.dvw", sync_path(path)):
            if not os.path.exists(dest):
                continue
            try:
                k = _sposta_file(dest, dt)
                if dest.endswith(" - sync.dvw"):
                    _sposta_stime(dest, dt)
                rp = registro_path(dest) if dest.endswith(" - corretto.dvw") else None
                if rp and os.path.exists(rp):
                    reg = read_json(rp, {})
                    sp = lambda v: v if v in (None, "") else str(max(0, int(int(v) + dt))) if isinstance(v, str) else max(0, int(v + dt))
                    for r in reg.get("A", {}).values():
                        t0 = r.get("t0")
                        if t0:
                            t0["a"] = sp(t0.get("a"))
                            if "e" in t0:
                                t0["e"] = sp(t0["e"])
                            t0["d"] = [sp(x) for x in t0.get("d", [])]
                    salvataggi.scrivi_byte(rp, json.dumps(reg, ensure_ascii=False).encode("utf-8"))
                propagato.append({"file": os.path.basename(dest), "modificate": k, "tolte": 0, "aggiunte": 0, "non_trovate": 0})
            except Exception as e:                       # noqa: BLE001
                propagato.append({"file": os.path.basename(dest), "errore": str(e)})
    return {"salvato": path, "righe": n, "secondi": dt, "propagato": propagato, "versione": salvataggi.versione(path)}


def rose_stagione(nome):
    """{nome della squadra nei file: ["4 PAGANO", …]}: i giocatori (numero e cognome) di ogni nome di squadra
    nelle partite della stagione, per proporre di unire i nomi della stessa squadra (2026-10-21: "PALERMO" e
    "BUILDUP VOLO PALERMO", nomi diversi e stessa rosa)."""
    out = {}
    for p in file_stagione(nome):
        try:
            sq = dvw_scrivi.leggi(p)["squadre"]
        except Exception:  # noqa: BLE001
            continue
        for t in sq.values():
            r = out.setdefault(t.get("nome", ""), set())
            r.update(f"{g.get('numero')} {str(g.get('cognome', '')).strip().upper()}" for g in t.get("giocatori", []))
    return {k: sorted(v) for k, v in out.items() if k}


# ------------------------------------------------------------------ video (unione e cattura)
def video_info(paths):
    """Riepilogo delle parti da unire, più il piano: si copiano o vanno riconvertite?"""
    ff = ffmpeg()
    parti = [video.info(ff, p) for p in paths]
    return {"parti": parti, "risoluzioni": video.RISOLUZIONI, "fps": video.FPS}


def video_piano(body):
    ff = ffmpeg()
    parti = [video.info(ff, p) for p in body.get("paths", [])]
    return {"piano": video.piano(parti, int(body.get("altezza") or 0), body.get("fps", "originale")),
            "durata": sum(p.get("durata") or 0 for p in parti)}


def video_unisci(body):
    """Unisce le parti in background, come le conversioni e i montaggi."""
    ff = ffmpeg()
    parti = [video.info(ff, p) for p in body.get("paths", [])]
    if len([p for p in parti if p["esiste"]]) < 2:
        raise ValueError("Almeno due file esistenti richiesti")
    out = body["out"]
    if any(os.path.normcase(os.path.abspath(p["path"])) == os.path.normcase(os.path.abspath(out)) for p in parti):
        raise ValueError("Il file di destinazione coincide con una delle parti")
    chiave = "unione:" + os.path.basename(out)
    with _lock:
        _jobs[chiave] = {"tipo": "unione video", "stato": "in corso", "avanzamento": 0, "messaggio": "avvio…"}

    def agg(pct, msg):
        with _lock:
            _jobs[chiave].update(avanzamento=pct, messaggio=msg)

    def run():
        try:
            r = video.unisci(ff, parti, out, int(body.get("altezza") or 0), body.get("fps", "originale"),
                             int(body.get("qualita", 20)), agg)
            with _lock:
                if r.get("ok"):
                    _jobs[chiave].update(stato="fatto", avanzamento=100, messaggio=out, risultato=r)
                else:
                    _jobs[chiave].update(stato="errore", avanzamento=0, messaggio=r.get("errore", "non riuscito"))
        except Exception as e:  # noqa: BLE001
            with _lock:
                _jobs[chiave].update(stato="errore", avanzamento=0, messaggio=f"{type(e).__name__}: {e}")

    threading.Thread(target=run, daemon=True).start()
    return {"chiave": chiave, "out": out, "parti": len(parti)}


def _cattura_job(messaggio):
    """Finché c'è una registrazione (anche solo programmata) resta fra i lavori: "Esci da SpikeLabs"
    la rifiuta finché non è fermata."""
    with _lock:
        _jobs["cattura"] = {"tipo": "cattura", "stato": "in corso", "avanzamento": 0, "messaggio": messaggio}


def cattura_avvia(body):
    r = video.CATTURA.avvia(ffmpeg(), body)
    if r.get("ok"):
        _cattura_job(os.path.basename(r["file"]))
    return r


def cattura_programma(body):
    if body.get("periferica") == telefono.ID:
        telefono.TELEFONO.attiva(ffmpeg())          # il telefono si collega prima dell'ora di inizio
    r = video.CATTURA.programma(ffmpeg(), body)
    if r.get("ok"):
        _cattura_job("programmata: " + time.strftime("%H:%M", time.localtime(r["inizio"])))
    return r


def cattura_ferma():
    r = video.CATTURA.ferma(ffmpeg())
    video.CATTURA.annulla()
    with _lock:
        _jobs.pop("cattura", None)
    return r


def cattura_annulla():
    r = video.CATTURA.annulla()
    if not video.CATTURA.stato()["in_corso"]:
        with _lock:
            _jobs.pop("cattura", None)
    return r


# ----------------------------------------------------------------------- server
class _StudioServer(ThreadingHTTPServer):
    # Su Windows SO_REUSEADDR lascia aprire un secondo server sulla stessa porta: due SpikeLabs (codice vecchio e
    # nuovo) si dividevano le richieste a caso, script e API rotti (2026-11-26). Qui la porta è esclusiva.
    allow_reuse_address = os.name != "nt"
    daemon_threads = True

    def server_bind(self):
        if os.name == "nt" and hasattr(socket, "SO_EXCLUSIVEADDRUSE"):
            self.socket.setsockopt(socket.SOL_SOCKET, socket.SO_EXCLUSIVEADDRUSE, 1)
        super().server_bind()
    # default Python = 5: Chrome apre 6-8 connessioni insieme al cambio pagina (CSS+JS) e Windows rifiutava le ultime!
    request_queue_size = 128

    def handle_error(self, request, client_address):
        exc = sys.exc_info()[1]
        if isinstance(exc, (ConnectionResetError, ConnectionAbortedError, BrokenPipeError, TimeoutError, socket.timeout)):
            return
        super().handle_error(request, client_address)


class Handler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def setup(self):
        super().setup()
        try:
            self.request.settimeout(30)
        except OSError:
            pass

    def log_message(self, *a):
        pass

    def _json(self, obj, code=200):
        body = json.dumps(obj, ensure_ascii=False).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        try:
            self.wfile.write(body)
        except (ConnectionResetError, ConnectionAbortedError, BrokenPipeError, TimeoutError, socket.timeout, OSError):
            pass

    def _mjpeg(self, fonte):
        """Flusso MJPEG (multipart/x-mixed-replace) per l'anteprima: ogni fotogramma nuovo appena c'è, finché la
        pagina resta aperta. `fonte()` dà l'ultimo JPEG; senza immagini per 10 s il flusso finisce."""
        self.close_connection = True
        self.send_response(200)
        self.send_header("Content-Type", "multipart/x-mixed-replace; boundary=fotogramma")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Connection", "close")
        self.end_headers()
        ultimo, t_ultimo = None, time.time()
        try:
            while True:
                img = fonte()
                if img and img is not ultimo:
                    self.wfile.write(b"--fotogramma\r\nContent-Type: image/jpeg\r\nContent-Length: "
                                     + str(len(img)).encode() + b"\r\n\r\n" + img + b"\r\n")
                    self.wfile.flush()
                    ultimo, t_ultimo = img, time.time()
                elif time.time() - t_ultimo > 10:
                    return
                time.sleep(0.02)
        except (ConnectionResetError, ConnectionAbortedError, BrokenPipeError, OSError):
            return

    def _file(self, path, ctype=None):
        size = os.path.getsize(path)
        ctype = ctype or mimetypes.guess_type(path)[0] or "application/octet-stream"
        rng = self.headers.get("Range")
        start, end = 0, max(0, size - 1)
        parziale = False
        if rng:
            m = re.fullmatch(r"bytes=(\d*)-(\d*)", rng.strip())
            if not m or (not m.group(1) and not m.group(2)):
                self.send_response(416)
                self.send_header("Content-Range", f"bytes */{size}")
                self.send_header("Content-Length", "0")
                self.end_headers()
                return
            if m.group(1):
                start = int(m.group(1))
                end = int(m.group(2)) if m.group(2) else size - 1
            else:
                suffix = int(m.group(2))
                if suffix <= 0:
                    self.send_response(416)
                    self.send_header("Content-Range", f"bytes */{size}")
                    self.send_header("Content-Length", "0")
                    self.end_headers()
                    return
                start = max(0, size - suffix)
                end = size - 1
            end = min(end, size - 1)
            if size == 0 or start < 0 or start >= size or start > end:
                self.send_response(416)
                self.send_header("Content-Range", f"bytes */{size}")
                self.send_header("Content-Length", "0")
                self.end_headers()
                return
            parziale = True
            self.send_response(206)
            self.send_header("Content-Range", f"bytes {start}-{end}/{size}")
        else:
            self.send_response(200)
        self.send_header("Content-Type", ctype)
        self.send_header("Accept-Ranges", "bytes")
        self.send_header("Content-Length", str(0 if size == 0 else end - start + 1))
        # pagine, script e stili dell'app: sempre la versione su disco (senza doppio header Cache-Control)
        self.send_header("Cache-Control", "no-store" if ctype.startswith(("text/", "application/javascript")) else "max-age=3600")
        self.end_headers()
        if size == 0:
            return
        with open(path, "rb") as f:
            f.seek(start)
            left = end - start + 1
            try:
                while left > 0:
                    chunk = f.read(min(1 << 20, left))
                    if not chunk:
                        break
                    self.wfile.write(chunk)
                    left -= len(chunk)
            except (ConnectionResetError, ConnectionAbortedError, BrokenPipeError, TimeoutError):
                pass

    # richieste che durano per natura (video, flussi): non contano come lente
    _LUNGHE = ("/media", "/video/", "/live/", ".mjpg", "/api/scegli", "/api/foglio/crea", "/api/esci",
               "/api/aggiornamenti/stato", "/api/aggiornamenti/verifica")

    def _misura(self, metodo, fn):
        t0 = time.perf_counter()
        self._codice = 200
        try:
            return fn()
        finally:
            d = time.perf_counter() - t0
            percorso = self.path.split("?")[0]
            if d >= diario.LENTA_S and not any(x in percorso for x in self._LUNGHE):
                diario.scrivi({"tipo": "richiesta-lenta", "metodo": metodo, "percorso": percorso,
                               "durata_ms": round(d * 1000), "codice": self._codice})
            if 400 <= self._codice < 500 and percorso.startswith("/api/"):
                diario.scrivi({"tipo": "http-errore", "metodo": metodo, "percorso": percorso,
                               "durata_ms": round(d * 1000), "codice": self._codice})

    def send_response(self, code, message=None):
        self._codice = code
        super().send_response(code, message)

    def do_GET(self):
        return self._misura("GET", self._get)

    def do_POST(self):
        return self._misura("POST", self._post)

    def _get(self):
        global _last_ping
        u = urllib.parse.urlparse(self.path)
        q = dict(urllib.parse.parse_qsl(u.query))
        ok_host, motivo = self._host_ok()
        if not ok_host:
            self.close_connection = True
            diario.evento("csrf-bloccato", "server", percorso=u.path, motivo=motivo)
            return self._json({"errore": "origine non consentita"}, 403)
        try:
            if u.path in ("/", "/index.html", "/home"):
                return self._file(os.path.join(WEB, "home.html"), "text/html; charset=utf-8")
            if u.path == "/revisione":
                # unita alla Correzione (richiesta dell'utente 2026-10-15: "voglio una sola schermata")
                p = q.get("path", "")
                dest = "/correzione" + ("?path=" + urllib.parse.quote(_base_dvw(p)) if p else "")
                self.send_response(302)
                self.send_header("Location", dest)
                self.send_header("Content-Length", "0")
                self.end_headers()
                return None
            if u.path == "/api/diario":
                return self._json(diario.stato())
            if u.path == "/api/diario/eventi":
                return self._json(diario.ultimi(q.get("n", 50), q.get("tipo")))
            if u.path == "/api/condivisione":
                st = CONDIVISIONE.stato()
                if q.get("fw"):
                    st["firewall"] = _cond_firewall(bool(q.get("forza")))
                return self._json(st)
            if u.path == "/api/home":
                return self._json(home_list(q.get("stagione", "")))
            if u.path == "/api/motore/stato":
                return self._json(motore_stato(q["path"]))
            if u.path == "/api/modello":
                return self._json(modello_stato())
            if u.path == "/api/dv4sync/elenco":
                return self._json(dv4sync_elenco(q.get("stagione", "")))
            if u.path == "/api/salvati":
                return self._json({"voci": salvati_leggi(q["tipo"], q["stagione"])})
            if u.path == "/api/foglio/schede":
                try:
                    return self._json({"schede": foglio_gara.schede(q["path"])})
                except FileNotFoundError:
                    return self._json({"errore": "File Excel non trovato"}, 404)
            if u.path == "/api/foglio/spec":
                sp = foglio_gara.SPEC.get(q.get("t", ""))
                if not sp:
                    return self._json({"error": "richiesta scaduta"}, 404)
                return self._json(sp)
            if u.path == "/api/foglio/stato":
                return self._json(foglio_gara.STATO)
            if u.path.startswith("/web/"):
                web_abs = os.path.abspath(WEB)
                p = os.path.abspath(os.path.join(web_abs, u.path[5:].lstrip("/\\")))
                if os.path.commonpath([p, web_abs]) == web_abs and os.path.isfile(p):
                    return self._file(p)
                return self._json({"errore": "non trovato"}, 404)
            if u.path == "/api/ping":
                _last_ping = time.time()
                return self._json({"ok": True})
            if u.path in ("/scout", "/squadre", "/combinazioni", "/analisi"):
                return self._file(os.path.join(WEB, u.path[1:] + ".html"), "text/html; charset=utf-8")
            if u.path == "/api/stagioni":
                return self._json({"stagioni": stagioni.elenco(), "dv4": stagioni.dv4_seasons(),
                                   "ruoli": stagioni.RUOLI, "tipi": stagioni.TIPI, "attaccanti": stagioni.ATTACCANTI})
            if u.path == "/api/stagione":
                return self._json(stagioni.carica(q["nome"]))
            if u.path == "/api/pc":
                return self._json(pc_stato())
            if u.path == "/api/scout/elenco":
                return self._json(scout_elenco(q["stagione"]))
            if u.path == "/api/scout/apri":
                ver = salvataggi.versione(q["path"])
                x = dvw_scrivi.leggi(q["path"])
                if x.get("video"):
                    x["video"] = percorsi.trova_video(x["video"], cartella_partita(q["path"]))
                v, conv = media_video(x.get("video"))
                x.update(path=q["path"], versione=ver, video_ok=bool(v), video_conversione=conv)
                return self._json(x)
            if u.path == "/api/partita/versione":
                p = q["path"]
                cp = corretto_path(p)
                return self._json({"versione": versione_correzione(cp, p) if q.get("tipo") == "correzione" else salvataggi.versione(p)})
            if u.path == "/api/partita/versioni":
                return self._json(partita_versioni(q["path"]))
            if u.path == "/media":
                v, _ = media_video(q.get("path", ""))
                if not v:
                    return self._json({"errore": "video da convertire o mancante"}, 409)
                return self._file(v, "video/mp4")
            if u.path == "/bozza":
                return self._file(os.path.join(WEB, "bozza.html"), "text/html; charset=utf-8")
            if u.path == "/api/bozza/dati":
                return self._json(bozza_dati(q["path"]))
            if u.path == "/api/bozza/stato":
                return self._json(bozza_stato(q["path"]))
            if u.path == "/montaggi":
                return self._file(os.path.join(WEB, "montaggi.html"), "text/html; charset=utf-8")
            if u.path == "/correzione":
                return self._file(os.path.join(WEB, "correzione.html"), "text/html; charset=utf-8")
            if u.path == "/preferenze":
                return self._file(os.path.join(WEB, "preferenze.html"), "text/html; charset=utf-8")
            if u.path == "/api/preferenze":
                return self._json({"valori": preferenze_leggi()})
            if u.path == "/api/backup":
                return self._json(backup.stato())
            if u.path == "/api/aggiornamenti/stato":
                return self._json(aggiornamenti_stato(q.get("controlla") == "1"))
            if u.path == "/api/aggiornamenti/lavoro":
                return self._json(aggiornamenti_lavoro())
            if u.path == "/overlay":
                return self._file(os.path.join(WEB, "overlay.html"), "text/html; charset=utf-8")
            if u.path == "/api/overlay":
                with _overlay_lock:
                    return self._json(dict(OVERLAY))
            if u.path == "/api/panchina":
                return self._json({**PANCHINA.stato(), "cloudflared": bool(panchina.cloudflared_exe(HERE)) or not str(PANCHINA.tunnel_stato or "").startswith("cloudflared non trovato")})
            if u.path == "/api/correzione/apri":
                return self._json(correzione_apri(q["path"]))
            if u.path == "/posizioni":
                return self._file(os.path.join(WEB, "posizioni.html"), "text/html; charset=utf-8")
            if u.path == "/calibrazione":
                return self._file(os.path.join(WEB, "calibrazione.html"), "text/html; charset=utf-8")
            if u.path == "/motore":
                return self._file(os.path.join(WEB, "motore.html"), "text/html; charset=utf-8")
            if u.path == "/api/motore/elenco":
                return self._json(motore_elenco())
            if u.path == "/api/motore/info-dvw":
                return self._json(motore_info_dvw(q["path"]))
            if u.path in ("/api/calibra/fotogramma", "/api/calibra/anteprima"):
                import calibra_web
                try:
                    info, vp, uscita = _calibra_ctx(q["chiave"])
                except (KeyError, ValueError) as e:
                    return self._json({"errore": str(e)}, 404)
                if u.path.endswith("anteprima"):
                    if not os.path.exists(uscita):
                        return self._json({"errore": "calibrazione assente"}, 404)
                    img = calibra_web.anteprima(vp, uscita, os.path.join(CACHE, "calibrazioni"))
                else:
                    img = calibra_web.jpeg(calibra_web.fotogramma(vp, float(q.get("t", 1))), 92)
                self.send_response(200)
                self.send_header("Content-Type", "image/jpeg")
                self.send_header("Content-Length", str(len(img)))
                self.send_header("Cache-Control", "no-store")
                self.end_headers()
                self.wfile.write(img)
                return None
            if u.path == "/api/posizioni/apri":
                return self._json(posizioni_apri(q["path"]))
            if u.path == "/api/posizioni/elenco":
                return self._json(posizioni_elenco(q["stagione"]))
            if u.path == "/api/posizioni/campo":
                return self._json(posizioni_campo(q["path"], q["t"], q["sq"]))
            if u.path == "/tabellino":
                return self._file(os.path.join(WEB, "tabellino.html"), "text/html; charset=utf-8")
            if u.path == "/api/versioni":
                return self._json(versioni(q["path"]))
            if u.path == "/api/tabellino":
                return self._json(tabellino_dati(q["path"]))
            if u.path == "/api/montaggio":
                return self._json(montaggio_dati(q["path"]))
            if u.path == "/api/tasti":
                return self._json({"layout": tasti_leggi()})
            if u.path == "/api/impostazioni":
                return self._json({"valori": impostazioni_leggi()})
            if u.path == "/api/alias-squadre":
                return self._json({"alias": alias_leggi(),
                                   "rose": rose_stagione(q["stagione"]) if q.get("stagione") else {}})
            if u.path == "/api/conversioni":
                return self._json({"mappe": mappe_leggi()})
            if u.path == "/api/montaggio/grafica":
                return self._json({"grafica": grafica_leggi()})
            if u.path == "/api/montaggio/logo":         # solo il logo scelto nelle impostazioni
                logo = grafica_leggi().get("logo", "")
                if not logo or not os.path.isfile(logo) or not logo.lower().endswith((".png", ".jpg", ".jpeg", ".webp", ".gif", ".svg", ".bmp")):
                    return self._json({"errore": "nessun logo"}, 404)
                return self._file(logo)
            if u.path == "/api/tasti/dv4":
                return self._json(tasti_dv4())
            if u.path == "/video":
                return self._file(os.path.join(WEB, "video.html"), "text/html; charset=utf-8")
            if u.path == "/api/video/periferiche":
                return self._json(video.periferiche(ffmpeg()))
            if u.path == "/api/video/opzioni":
                return self._json({"opzioni": video.opzioni(ffmpeg(), q.get("periferica", ""))})
            if u.path == "/api/video/cattura":
                st = video.CATTURA.stato()
                if not st["in_corso"] and not st["programmata"]:
                    with _lock:
                        _jobs.pop("cattura", None)       # finita da sola all'ora di fine
                return self._json(st)
            if u.path.startswith("/live/"):
                # HLS della registrazione in corso, per la visione in diretta nella Rilevazione
                nome = u.path[6:]
                d = video.CATTURA.hls_dir_on
                if not d or not re.fullmatch(r"live([0-9a-f]{6}_)?(\d{5})?\.(ts|m3u8)", nome) or not os.path.exists(os.path.join(d, nome)):
                    return self._json({"errore": "non trovato"}, 404)
                with open(os.path.join(d, nome), "rb") as f:
                    body = f.read()
                self.send_response(200)
                self.send_header("Content-Type", "application/vnd.apple.mpegurl" if nome.endswith(".m3u8") else "video/mp2t")
                self.send_header("Content-Length", str(len(body)))
                self.send_header("Cache-Control", "no-store")
                self.end_headers()
                try:
                    self.wfile.write(body)
                except OSError:
                    pass
                return
            if u.path == "/api/video/anteprima":
                return self._json(video.CATTURA.anteprima_stato())
            if u.path == "/api/video/anteprima.mjpg":
                return self._mjpeg(video.CATTURA.anteprima_foto)
            if u.path == "/api/telefono/anteprima.mjpg":
                return self._mjpeg(lambda: telefono.TELEFONO.fotogramma)
            if u.path == "/api/telefono/rete":
                return self._json(telefono.rete_stato(ffmpeg(), forza=bool(q.get("forza"))))
            if u.path == "/api/telefono":
                st = telefono.TELEFONO.stato()
                if q.get("log"):
                    st["log"] = list(telefono.TELEFONO.log)
                return self._json(st)
            if u.path in ("/api/video/anteprima.jpg", "/api/telefono/anteprima.jpg"):
                # webcam: fotogramma della registrazione se c'è, se no dell'anteprima senza registrare
                img = video.CATTURA.anteprima_foto() if u.path.startswith("/api/video") else telefono.TELEFONO.fotogramma
                if not img:
                    return self._json({"errore": "nessun fotogramma"}, 404)
                self.send_response(200)
                self.send_header("Content-Type", "image/jpeg")
                self.send_header("Content-Length", str(len(img)))
                self.send_header("Cache-Control", "no-store")
                self.end_headers()
                try:
                    self.wfile.write(img)
                except (ConnectionResetError, ConnectionAbortedError, BrokenPipeError, TimeoutError):
                    pass
                return None
            if u.path == "/api/lavori":
                with _lock:
                    return self._json(dict(_jobs))
            if u.path.startswith("/video/"):
                name = urllib.parse.unquote(u.path[7:])
                vid, _ = web_video(name, load_partite()[name])
                if not vid:
                    return self._json({"errore": "video da convertire"}, 409)
                return self._file(vid, "video/mp4")
            return self._json({"errore": "non trovato"}, 404)
        except salvataggi.Conflitto as e:
            diario.evento("salvataggio-conflitto", "server", percorso=u.path, path=os.path.basename(e.path))
            return self._json({"errore": str(e), "conflitto": True, "versione": e.attuale}, 409)
        except Exception as e:  # noqa: BLE001
            diario.errore(self.command + " " + self.path.split("?")[0], e)
            return self._json({"errore": f"{type(e).__name__}: {e}"}, 500)

    def _host_ok(self):
        """Solo il nome di questo PC: un altro nome che punta a 127.0.0.1 (DNS rebinding) leggerebbe i dati."""
        porta = self.server.server_port
        host = (self.headers.get("Host") or "").strip().lower()
        if host and host not in (f"127.0.0.1:{porta}", f"localhost:{porta}", "127.0.0.1", "localhost"):
            return False, f"Host non consentito: {host}"
        return True, ""

    def _origine_locale_ok(self):
        """Blocca richieste POST cross-site (CSRF da altri siti aperti nel browser) e Host esterni."""
        porta = self.server.server_port
        ok, motivo = self._host_ok()
        if not ok:
            return False, motivo
        sec = (self.headers.get("Sec-Fetch-Site") or "").strip().lower()
        if sec and sec not in ("same-origin", "none"):
            return False, f"Sec-Fetch-Site non consentito: {sec}"
        origin = (self.headers.get("Origin") or "").strip().lower()
        if origin and origin not in (f"http://127.0.0.1:{porta}", f"http://localhost:{porta}"):
            return False, f"Origin non consentito: {origin}"
        return True, ""

    def _post(self):
        u = urllib.parse.urlparse(self.path)
        ok_orig, motivo = self._origine_locale_ok()
        if not ok_orig:
            self.close_connection = True
            diario.evento("csrf-bloccato", "server", percorso=u.path, motivo=motivo)
            return self._json({"errore": "origine non consentita"}, 403)
        try:
            n = int(self.headers.get("Content-Length") or 0)
        except ValueError:
            self.close_connection = True
            return self._json({"errore": "Content-Length non valido"}, 400)
        if n < 0 or n > 64 * 1024 * 1024:
            self.close_connection = True
            return self._json({"errore": "richiesta troppo grande"}, 413)
        try:
            body = json.loads(self.rfile.read(n) or b"{}")
        except ValueError as e:
            return self._json({"errore": f"richiesta non valida: {e}"}, 400)
        if not isinstance(body, dict):
            return self._json({"errore": "richiesta non valida: atteso oggetto JSON"}, 400)
        try:
            if u.path == "/api/diario":
                for ev in (body.get("eventi") or [])[:500]:
                    if isinstance(ev, dict):
                        diario.scrivi(ev, "pagina")
                        lento = ev.get("tipo") == "input-lento" and (ev.get("durata_ms") or 0) >= 500
                        if lento or ev.get("tipo") == "pagina-ferma":
                            diario.carico_pc(f"{ev.get('pagina', '')} {ev.get('tipo')}")
                return self._json({"ok": True})
            if u.path == "/api/diario/pacchetto":
                return self._json(diario.pacchetto(int(body.get("giorni") or 3)))
            if u.path == "/api/diario/apri":
                os.makedirs(diario.DIR, exist_ok=True)
                sistema.apri(diario.DIR)
                return self._json({"ok": True})
            if u.path == "/api/overlay":
                return self._json(overlay_aggiorna(body))
            if u.path == "/api/panchina":
                return self._json(panchina_comando(body))
            if u.path == "/api/correzione/salva":
                return self._json(correzione_salva(body))
            if u.path == "/api/posizioni/stime":
                return self._json(posizioni_stime(body))
            if u.path == "/api/posizioni/salva":
                return self._json(posizioni_salva(body))
            if u.path == "/api/converti":
                start_conversion(body["name"], load_partite()[body["name"]])
                return self._json({"ok": True})
            if u.path == "/api/motore/avvia":
                return self._json(motore_avvia(body["path"], body.get("cambio_campo", "non cambiare")))
            if u.path == "/api/bozza/salva":
                bozza_partita.salva(body["path"], dati=body["dati"])
                return self._json({"ok": True})
            if u.path == "/api/bozza/crea":
                try:
                    return self._json(bozza_crea(body["path"], body["dati"]))
                except ValueError as e:
                    return self._json({"errore": str(e)}, 400)
            if u.path == "/api/bozza/scrivi":
                return self._json(bozza_scrivi(body["path"], body["righe"]))
            if u.path == "/api/calibra/apri":
                return self._json(calibra_apri(body))
            if u.path == "/api/calibra/calcola":
                import calibra_web
                _, vp, _ = _calibra_ctx(_chiave_di(body))
                return self._json(calibra_web.calcola(vp, body.get("punti"), body.get("obiettivo", True),
                                                      body.get("t"), body.get("alto", False)))
            if u.path == "/api/calibra/salva":
                return self._json(calibra_salva(body))
            if u.path == "/api/motore/azione":
                return self._json(motore_azione(body))
            if u.path == "/api/motore/aggiungi":
                return self._json(motore_aggiungi(body))
            if u.path == "/api/modello/ripristina":
                return self._json(modello_ripristina(body.get("versione")))
            if u.path == "/api/motore/calibra":
                return self._json(motore_calibra(body["path"]))
            if u.path == "/api/motore/prepara":
                return self._json(motore_prepara(body["path"]))
            if u.path == "/api/motore/insegna":
                return self._json(motore_insegna(body["path"], body.get("usa", True)))
            if u.path == "/api/modello/addestra":
                return self._json(modello_addestra())
            if u.path == "/api/motore/mancanti":
                return self._json(motore_mancanti(body["path"]))
            if u.path == "/api/motore/sincronizza":
                return self._json(motore_sincronizza(body["path"], body.get("cambio_campo", "non cambiare"),
                                                          body.get("battute", "non cambiare")))
            if u.path == "/api/home/importa":
                return self._json({"importati": home_importa(body["stagione"], body["paths"], body.get("cartella", ""))})
            if u.path == "/api/home/importa-dv4sync":
                return self._json({"importati": importa_dv4sync(body["stagione"], body.get("nomi", []), body.get("cartella", ""))})
            if u.path == "/api/salvati":
                return self._json(salvati_azione(body))
            if u.path == "/api/foglio/crea":
                return self._json(foglio_gara.avvia(body, _bak_copia))
            if u.path == "/api/stagione/tabelle-dvw":
                return self._json(tabelle_dvw(body))
            if u.path == "/api/stagione/importa-tabelle":
                return self._json(importa_tabelle(body))
            if u.path == "/api/stagione/converti-piano":
                return self._json(converti_piano(body))
            if u.path == "/api/conversioni":
                if body.get("azione") == "elimina":
                    return self._json(mappe_elimina(body["nome"]))
                return self._json(mappe_salva(body))
            if u.path == "/api/stagione/converti":
                return self._json(converti_fai(body))
            if u.path == "/api/home/completata":
                return self._json(segna_completata(body["path"], body.get("completata", True)))
            if u.path == "/api/home/togli":
                return self._json({"cestino": home_togli(body["path"])})
            if u.path == "/api/apri-cartella":
                subprocess.Popen(["explorer", "/select,", os.path.normpath(body["path"])])
                return self._json({"ok": True})
            if u.path == "/api/pc":
                percorsi.imposta_cartelle_video(body.get("cartelle_video", []))
                return self._json(pc_stato())
            if u.path == "/api/esci":
                if body.get("azione") == "stato":
                    return self._json(esci_stato())
                try:
                    return self._json(esci())
                except ValueError as e:
                    return self._json({"errore": str(e)}, 400)
            if u.path == "/api/scegli":
                return self._json({"path": scegli(body.get("tipo", "dvw"), body.get("iniziale", ""))})
            if u.path == "/api/stagioni/importa":
                src = os.path.join(stagioni.DV4_SEASONS, body["dv4"])
                st = stagioni.importa_dv4(src, body.get("nome") or body["dv4"])
                stagioni.salva(st)
                n = 0
                if body.get("partite", True) and os.path.isdir(os.path.join(src, "Scout")):
                    gia = {os.path.basename(x) for x in file_stagione(st["nome"])}
                    nuove = [os.path.join(src, "Scout", f) for f in os.listdir(os.path.join(src, "Scout"))
                             if f.lower().endswith(".dvw") and f not in gia]
                    n = len(home_importa(st["nome"], nuove))
                return self._json({"nome": st["nome"], "squadre": len(st["squadre"]), "partite": n})
            if u.path == "/api/stagioni/nuova":
                if body["nome"] in stagioni.elenco():
                    return self._json({"errore": "esiste già una stagione con questo nome"}, 400)
                st = stagioni.nuova(body["nome"])
                stagioni.salva(st)
                return self._json({"nome": st["nome"]})
            if u.path == "/api/stagioni/elimina":
                # anteprima (conta i file) oppure eliminazione: tutta la cartella nel Cestino di Windows
                if body.get("conferma") != body.get("nome"):
                    return self._json(stagioni.contenuto(body["nome"]))
                try:
                    stagioni.elimina(body["nome"])
                except ValueError as e:
                    return self._json({"errore": str(e)}, 400)
                return self._json({"ok": True})
            if u.path == "/api/stagioni/clona":
                nome = (body.get("nome") or "").strip()
                if not nome:
                    return self._json({"errore": "Nome obbligatorio"}, 400)
                try:
                    st = stagioni.clona(body["da"], nome, body.get("squadre", True), body.get("partite", False), body.get("salvati", True))
                except ValueError as e:
                    return self._json({"errore": str(e)}, 400)
                d = os.path.join(stagioni.path_of(st["nome"]), "scout")
                n = sum(1 for _, _, fs in os.walk(d) for f in fs if f.lower().endswith(".dvw")) if os.path.isdir(d) else 0
                return self._json({"nome": st["nome"], "squadre": len(st["squadre"]), "file": n})
            if u.path == "/api/stagione":
                st = body["stagione"]
                if body.get("vecchio_nome") and body["vecchio_nome"] != st["nome"]:
                    stagioni.rinomina(body["vecchio_nome"], st["nome"])
                stagioni.salva(st)
                return self._json({"ok": True})
            if u.path == "/api/stagione/squadre-dvw":
                # anteprima: le squadre del file e cosa c'e' gia' nella stagione
                st = stagioni.carica(body["nome"])
                return self._json({"squadre": stagioni.confronta_squadre_dvw(st, body["path"])})
            if u.path == "/api/stagione/esporta-sq":
                # una o piu' squadre della stagione in file .sq (uno per squadra) nella cartella scelta
                st = stagioni.carica(body["nome"])
                fatti = []
                for c in body.get("codici", []):
                    t = st["squadre"].get(c)
                    if t:
                        nome = re.sub(r'[\\/:*?"<>|]', "_", c) + ".sq"
                        fatti.append(stagioni.scrivi_sq(t, os.path.join(body["cartella"], nome)))
                return self._json({"file": fatti})
            if u.path == "/api/stagione/importa-dvw":
                st = stagioni.carica(body["nome"])
                fatto = stagioni.importa_squadre_dvw(st, body["path"], body.get("scelte"))
                stagioni.salva(st)
                return self._json({"squadre": [f["codice"] for f in fatto], "fatto": fatto})
            if u.path == "/api/scout/nuova":
                return self._json({"path": scout_nuova(body)})
            if u.path == "/api/partita/scarta":
                return self._json(partita_scarta(body))
            if u.path == "/api/partita/ripristina":
                return self._json(partita_ripristina(body))
            if u.path == "/api/scout/salva":
                return self._json(scout_salva(body))
            if u.path == "/api/scout/timecode-telefono":
                return self._json(timecode_telefono(body))
            if u.path == "/api/scout/dati":
                try:
                    return self._json(scout_dati(body))
                except ValueError as e:
                    return self._json({"errore": str(e)}, 400)
            if u.path == "/api/scout/squadra":
                try:
                    return self._json(scout_squadra(body))
                except ValueError as e:
                    return self._json({"errore": str(e)}, 400)
            if u.path == "/api/montaggio/video":
                return self._json(montaggio_video_mancanti(body))
            if u.path == "/api/montaggio/esporta":
                return self._json(montaggio_esporta(body))
            if u.path == "/api/montaggio/sposta":
                return self._json(montaggio_sposta(body))
            if u.path == "/api/montaggio/tempo":
                return self._json(montaggio_tempo(body))
            if u.path == "/api/tasti":
                return self._json(tasti_salva(body.get("layout", {})))
            if u.path == "/api/impostazioni":
                return self._json(impostazioni_salva(body.get("valori", {})))
            if u.path == "/api/preferenze":
                return self._json(preferenze_salva(body.get("valori", {}), bool(body.get("tutte"))))
            if u.path == "/api/aggiornamenti/config":
                return self._json(aggiornamenti_config(body))
            if u.path == "/api/aggiornamenti/verifica":
                return self._json(aggiornamenti_verifica())
            if u.path == "/api/aggiornamenti/pubblica":
                return self._json(aggiornamenti_pubblica(body))
            if u.path == "/api/aggiornamenti/installa":
                return self._json(aggiornamenti_installa(esci_stato()["registrazione"], spegni))
            if u.path == "/api/aggiornamenti/ripristina":
                return self._json(aggiornamenti_installa(esci_stato()["registrazione"], spegni, ripristina=True))
            if u.path == "/api/alias-squadre":
                return self._json(alias_salva(body.get("alias", {})))
            if u.path == "/api/montaggio/grafica":
                return self._json(grafica_salva(body.get("grafica", {})))
            if u.path == "/api/video/info":
                return self._json(video_info(body.get("paths", [])))
            if u.path == "/api/video/piano":
                return self._json(video_piano(body))
            if u.path == "/api/video/unisci":
                return self._json(video_unisci(body))
            if u.path == "/api/video/cattura":
                azione = body.get("azione", "avvia")
                if azione == "ferma":
                    return self._json(cattura_ferma())
                if azione == "programma":
                    return self._json(cattura_programma(body))
                if azione == "annulla":
                    return self._json(cattura_annulla())
                if azione == "adesso":
                    return self._json(video.CATTURA.adesso())
                return self._json(cattura_avvia(body))
            if u.path == "/api/video/anteprima":
                if body.get("azione") == "ferma":
                    video.CATTURA.anteprima_ferma()
                    return self._json({"ok": True})
                return self._json(video.CATTURA.anteprima_avvia(ffmpeg(), body.get("cfg") or {}))
            if u.path == "/api/backup":
                try:
                    return self._json(backup_azione(body))
                except (ValueError, OSError) as e:
                    return self._json({"errore": str(e)}, 400)
            if u.path == "/api/condivisione":
                try:
                    return self._json(cond_api(body))
                except (ValueError, RuntimeError, OSError) as e:
                    return self._json({"errore": str(e)})
            if u.path == "/api/telefono":
                T, azione = telefono.TELEFONO, body.get("azione", "")
                if azione == "configura-rete":
                    return self._json({"ok": telefono.rete_configura(bool(body.get("rimuovi")))})
                if azione == "configura-firewall":
                    return self._json({"ok": telefono.firewall_configura(ffmpeg())})
                if azione == "attiva":
                    return self._json(T.attiva(ffmpeg()))
                if azione == "disattiva":
                    st, prog = video.CATTURA.stato(), video.CATTURA.prog
                    if (st["in_corso"] and st["sorgente"] == telefono.ID) or (
                            prog and prog["cfg"].get("periferica") == telefono.ID):
                        return self._json({"ok": False, "errore": "registrazione dal telefono in corso o programmata"})
                    return self._json(T.disattiva())
                if azione == "imposta":
                    return self._json(T.imposta(**{k: body[k] for k in ("nuova_chiave",) if k in body}))
                if azione == "rec":
                    return self._json(T.comanda(rec="1" if body.get("on") else "0"))
                if azione == "riserva":
                    return self._json(T.imposta(riserva=bool(body.get("on"))))
                if azione == "registrazioni":
                    try:
                        return self._json(T.registrazioni())
                    except Exception as e:                       # noqa: BLE001
                        return self._json({"errore": f"Elenco non disponibile: {e}"})
                if azione == "elimina":
                    try:
                        return self._json(T.elimina_registrazione(body["nome"]))
                    except Exception as e:                       # noqa: BLE001
                        return self._json({"ok": False, "errore": f"Eliminazione non riuscita: {e}"})
                if azione == "scarica":
                    return self._json(telefono_scarica(body))
                if azione == "comanda":
                    fps = body.get("fps")
                    if fps is not None:
                        if int(fps) not in (30, 60):
                            return self._json({"ok": False, "errore": "fps non validi: 30 o 60"})
                        st = video.CATTURA.stato()
                        if st["in_corso"] and st["sorgente"] == telefono.ID:
                            return self._json({"ok": False, "errore": "Cambio fps non consentito durante la registrazione dal telefono"})
                    cam, zoom = body.get("cam"), body.get("zoom")
                    if cam is not None:
                        if cam not in ("P", "G"):
                            return self._json({"ok": False, "errore": "Obiettivo non valido: P o G"})
                        st = video.CATTURA.stato()
                        if st["in_corso"] and st["sorgente"] == telefono.ID:
                            return self._json({"ok": False, "errore": "Cambio obiettivo non consentito durante la registrazione dal telefono"})
                    if zoom is not None and not 1 <= float(zoom) <= 10:
                        return self._json({"ok": False, "errore": "Zoom non valido"})
                    return self._json(T.comanda(fps=fps, scuro=body.get("scuro"), cam=cam, zoom=zoom))
                return self._json({"errore": "azione sconosciuta"}, 400)
            if u.path == "/api/converti-file":
                path = body["path"]
                start_conversion(media_key(path), {"video": path})
                return self._json({"ok": True, "chiave": media_key(path)})
            return self._json({"errore": "non trovato"}, 404)
        except salvataggi.Conflitto as e:
            diario.evento("salvataggio-conflitto", "server", percorso=u.path, path=os.path.basename(e.path))
            return self._json({"errore": str(e), "conflitto": True, "versione": e.attuale}, 409)
        except Exception as e:  # noqa: BLE001
            diario.errore(self.command + " " + self.path.split("?")[0], e)
            return self._json({"errore": f"{type(e).__name__}: {e}"}, 500)


def edge_exe():
    r"""Dove sta Edge su questo PC. Le installazioni nuove lo mettono in
    Program Files (x86)\Microsoft\EdgeCore\<versione>\msedge.exe, non più solo in
    Microsoft\Edge\Application: se non lo si trova la finestra non si apre."""
    if not sistema.WINDOWS:
        return ""
    fissi = [r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe",
             r"C:\Program Files\Microsoft\Edge\Application\msedge.exe"]
    for exe in fissi:
        if os.path.exists(exe):
            return exe
    import glob
    cand = []
    for base in (r"C:\Program Files (x86)\Microsoft\EdgeCore", r"C:\Program Files\Microsoft\EdgeCore"):
        cand += glob.glob(os.path.join(base, "*", "msedge.exe"))
    if cand:                                  # la versione più nuova
        return sorted(cand)[-1]
    try:                                      # ultimo tentativo: il registro di Windows
        import winreg
        with winreg.OpenKey(winreg.HKEY_LOCAL_MACHINE,
                            r"SOFTWARE\Microsoft\Windows\CurrentVersion\App Paths\msedge.exe") as k:
            exe = winreg.QueryValue(k, None)
            if exe and os.path.exists(exe):
                return exe
    except OSError:
        pass
    return shutil.which("msedge")


def chrome_exe():
    r"""Dove sta Chrome (scelta dell'utente: la finestra si apre in Chrome, Edge solo
    se Chrome manca). Prima la versione normale, poi Beta, Dev e Canary: su questo PC
    c'è solo Chrome Beta, in Program Files\Google\Chrome Beta\Application. Linux: sistema.browser()."""
    if not sistema.WINDOWS:
        return sistema.browser()
    local = os.environ.get("LOCALAPPDATA", "")
    for canale in ("Chrome", "Chrome Beta", "Chrome Dev", "Chrome SxS"):
        for base in (r"C:\Program Files\Google", r"C:\Program Files (x86)\Google",
                     os.path.join(local, "Google")):
            exe = os.path.join(base, canale, "Application", "chrome.exe")
            if os.path.exists(exe):
                return exe
    try:                                      # ultimo tentativo: il registro di Windows
        import winreg
        for radice in (winreg.HKEY_CURRENT_USER, winreg.HKEY_LOCAL_MACHINE):
            try:
                with winreg.OpenKey(radice, r"SOFTWARE\Microsoft\Windows\CurrentVersion\App Paths\chrome.exe") as k:
                    exe = winreg.QueryValue(k, None)
                    if exe and os.path.exists(exe):
                        return exe
            except OSError:
                pass
    except ImportError:
        pass
    return shutil.which("chrome")


def open_window(url):
    exe = chrome_exe() or edge_exe()
    if exe:
        subprocess.Popen([exe, f"--app={url}", "--window-size=1600,950", "--autoplay-policy=no-user-gesture-required"])
        return
    webbrowser.open(url)


# Il server non si spegne mai da solo (decisione dell'utente 2026-10-28: col portatile in standby la pagina
# smetteva di dare segnali e il vecchio controllo lo spegneva dopo 2 minuti). Si chiude con "Esci da SpikeLabs".
SERVER = None


def esci_stato():
    """Cosa si interrompe uscendo: lavori in corso, registrazione, Panchina."""
    cat = video.CATTURA.stato()
    lavori = [j.get("messaggio") or j.get("tipo") for k, j in _jobs.items()
              if j.get("stato") == "in corso" and k != "cattura"]
    return {"registrazione": bool(cat.get("in_corso") or cat.get("in_attesa") or cat.get("programmata")
                                  or cat.get("chiusura")),
            "lavori": lavori, "panchina": bool(PANCHINA.stato().get("attiva"))}


def spegni():
    """Arresto del server mezzo secondo dopo, così la pagina riceve la risposta."""
    threading.Thread(target=lambda: (time.sleep(0.5), SERVER.shutdown()), daemon=True).start()


def esci():
    """Spegne il server dopo aver risposto alla pagina (la chiusura pulita è nel finally di main)."""
    st = esci_stato()
    if st["registrazione"]:
        if video.CATTURA.stato().get("chiusura"):
            raise ValueError("Salvataggio della registrazione in corso: attendere la fine prima di uscire")
        raise ValueError("Registrazione in corso o programmata: fermarla prima di uscire")
    spegni()
    return {"ok": True}


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--no-window", action="store_true")
    ap.add_argument("--port", type=int, default=PORT)
    ap.add_argument("--partita", help="apre direttamente questa partita (nome in partite.json)")
    a = ap.parse_args()
    foglio_gara.PORTA = a.port
    foglio_gara.CHROME = chrome_exe
    url = f"http://127.0.0.1:{a.port}/" + (f"?partita={urllib.parse.quote(a.partita)}" if a.partita else "")
    try:
        srv = _StudioServer(("127.0.0.1", a.port), Handler)
    except OSError:
        # già in esecuzione: basta aprire la finestra
        if not a.no_window:
            open_window(url)
        return
    def lavori():
        with _lock:
            out = {"lavori": sorted(_jobs)}
        try:
            p = PANCHINA.stato()
            if p.get("attiva"):
                h = p.get("hls") or {}
                out["panchina"] = {"tunnel": p.get("tunnel"), "ping_ms": p.get("ping_ms"), "conn": p.get("tunnel_conn"),
                                   "spettatori": p.get("spettatori"), "video": p.get("video"),
                                   "hls_speed": h.get("speed") if isinstance(h, dict) else None,
                                   "hls_errore": (h.get("errore") or "")[:120] if isinstance(h, dict) else ""}
        except Exception:  # noqa: BLE001
            pass
        return out
    diario.avvia(a.port, lavori)
    # ffmpeg/cloudflared rimasti da un avvio precedente chiuso male tengono le porte del telefono: si chiudono
    threading.Thread(target=video.chiudi_processi_orfani, daemon=True).start()
    try:                                   # una cartella per partita, backup e registri in .spikelabs (riordina.py)
        import riordina
        r = riordina.riordina()
        if r["spostati"]:
            print(f"riordino della cartella scout: {r['spostati']} file, {r['motore']} percorsi del motore", flush=True)
    except Exception as e:  # noqa: BLE001
        print("riordino della cartella scout non riuscito:", e, flush=True)
    global SERVER
    SERVER = srv
    if condivisione.era_attiva():           # condivisione delle partite in rete accesa all'ultima uscita
        try:
            CONDIVISIONE.attiva()
        except RuntimeError as e:
            print("condivisione in rete non avviata:", e, flush=True)

    if a.port == PORT:                      # i server di prova non scrivono copie di sicurezza
        backup.avvia(diario.evento)
    if not a.no_window:
        open_window(url)
    if os.name != "nt":                     # chiusura da fuori (fine sessione, spegnimento): si passa dal finally qui sotto
        signal.signal(signal.SIGTERM, lambda *_: sys.exit(0))
    try:
        srv.serve_forever()
    finally:
        try:
            srv.server_close()
        except OSError:
            pass
        if a.port == PORT:
            backup.esegui(solo_se_serve=True)
        diario.scrivi({"tipo": "uscita"})
        telefono.TELEFONO.disattiva()        # il ricevitore del telefono non resta in ascolto a server spento
        PANCHINA.ferma()                     # e il tunnel della Panchina (cloudflared) non resta aperto da solo
        video.CATTURA.anteprima_ferma()       # e la webcam dell'anteprima si libera
        CONDIVISIONE.disattiva(ricorda=False)


if __name__ == "__main__":
    main()
