"""Lavorazione dei video: unione di più parti in un file solo e cattura dal vivo.

Due cose, tutte e due con ffmpeg (quello di imageio-ffmpeg, lo stesso dei montaggi):

1. UNIONE. Una partita ripresa in più file (la telecamera spezza il filmato) diventa un
   file solo. Se le parti sono uguali fra loro (stesso codec, stessa misura, stessi fps)
   si attaccano **senza riconvertire** (`-c copy`): nessun fotogramma perso, pochi secondi.
   Se si chiede un'altra risoluzione o altri fps si riconverte, e in quel caso si contano
   i fotogrammi in entrata e in uscita per dire se ne sono rimasti per strada.
   L'audio si toglie sempre (decisione dell'utente 2026-10-12).

2. CATTURA. Registra da una telecamera USB (o da una scheda di acquisizione: per Windows
   sono tutte e due periferiche DirectShow) mentre si rileva. Il file nasce in MP4
   frammentato, così resta buono anche se il PC si spegne a metà; alla fine si richiude
   in un MP4 normale con `-c copy`. Durante la registrazione una seconda uscita di ffmpeg
   manda fotogrammi JPEG al server, che la pagina mostra come anteprima.

Chi rileva dal vivo prende il tempo di ogni codice da qui (secondi dall'inizio della
registrazione), così a fine partita lo scout è già sincronizzato col file.
"""
import glob
import json
import os
import re
import shutil
import subprocess
import threading
import time

import montaggio
import sistema
import telefono

NO_WINDOW = subprocess.CREATE_NO_WINDOW if os.name == "nt" else 0
# unione delle parti a registrazione finita: sotto il normale (la cattura e la diretta restano a priorità normale)
SOTTOFONDO = sistema.SOTTOFONDO

# risoluzioni e fps proposti dalla pagina (altezza, etichetta)
RISOLUZIONI = [("originale", 0), ("1080p (1920x1080)", 1080), ("720p (1280x720)", 720), ("480p (854x480)", 480)]
FPS = ["originale", "30", "60"]

SCHERMO = "__schermo__"          # sorgente finta: lo schermo di questo PC, per provare senza telecamera
TOLLERANZA_OROLOGIO = 15.0      # s: oltre, l'orologio del telefono non torna con l'arrivo dei fotogrammi e non si usa

# Profili HLS della Panchina: fps limitati a 25/30 anche se il telefono riprende a 60 fps,
# così non si carica la CPU del portatile e si dimezza la banda in upload sulle reti da palestra.
HLS_PROFILI = {
    480:  {"altezza": 480,  "fps": 25, "br": "900k",  "maxrate": "1050k", "bufsize": "2100k"},
    720:  {"altezza": 720,  "fps": 30, "br": "1800k", "maxrate": "2000k", "bufsize": "3600k"},
    1080: {"altezza": 1080, "fps": 30, "br": "3500k", "maxrate": "3800k", "bufsize": "7000k"},
}
_HW_CACHE = {}


def _diario(tipo, **dati):
    try:
        import diario
        diario.evento(tipo, **dati)
    except Exception:
        pass


# Processi rimasti da un SpikeLabs chiuso male (crash, chiusura forzata durante una registrazione): ffmpeg della
# registrazione e del ricevitore del telefono continuano a tenere le porte UDP 9710/9711/9713 e la registrazione
# seguente non parte ("Error number -10048", porta in uso) finché non si riavvia il PC. Trovato il 2026-11-27
# nella prova della Panchina. Si riconoscono dalla riga di comando, mai dai processi figli di questo server.
_ORFANI = ("udp://127.0.0.1:9711", "udp://127.0.0.1:9713", "srt://0.0.0.0:9710", "--url http://127.0.0.1:8780")


def chiudi_processi_orfani():
    """Chiude ffmpeg/cloudflared di SpikeLabs rimasti senza il loro server: il processo che li ha avviati non esiste
    più (o non è più un python). Quelli di un altro SpikeLabs acceso (es. i test) non si toccano. Restituisce i PID."""
    if os.name != "nt":
        return _chiudi_orfani_linux()
    filtro = " -or ".join(f"$_.CommandLine -like '*{m}*'" for m in _ORFANI)
    ps = ("$t = Get-CimInstance Win32_Process; $n = @{}; $t | ForEach-Object { $n[[int]$_.ProcessId] = [string]$_.Name }; "
          "$t | Where-Object { ($_.Name -like 'ffmpeg*' -or $_.Name -like 'cloudflared*') -and "
          f"({filtro}) -and -not ([string]$n[[int]$_.ParentProcessId] -like 'python*') }} | "
          "ForEach-Object { $_.ProcessId }")
    try:
        r = subprocess.run(["powershell", "-NoProfile", "-NonInteractive", "-Command", ps], capture_output=True,
                           text=True, timeout=20, creationflags=NO_WINDOW)
    except (OSError, subprocess.SubprocessError):
        return []
    pids = [int(x) for x in r.stdout.split() if x.strip().isdigit() and int(x) != os.getpid()]
    for pid in pids:
        subprocess.run(["taskkill", "/F", "/PID", str(pid)], capture_output=True, creationflags=NO_WINDOW)
    if pids:
        _diario("processi-orfani-chiusi", pid=pids)
    return pids


def _chiudi_orfani_linux():
    """Come sopra, con psutil: su Linux un processo rimasto solo passa a init/systemd, quindi il padre non è un python."""
    try:
        import psutil
    except ImportError:
        return []
    pids = []
    for p in psutil.process_iter(["name", "cmdline"]):
        try:
            if not (p.info["name"] or "").startswith(("ffmpeg", "cloudflared")):
                continue
            riga = " ".join(p.info["cmdline"] or [])
            padre = p.parent()
            if any(m in riga for m in _ORFANI) and not (padre and padre.name().startswith("python")):
                p.kill()
                pids.append(p.pid)
        except psutil.Error:
            pass
    if pids:
        _diario("processi-orfani-chiusi", pid=pids)
    return pids


def hls_profilo(qualita):
    q = int(qualita or 720)
    if q <= 540:
        return HLS_PROFILI[480]
    if q >= 1080:
        return HLS_PROFILI[1080]
    return HLS_PROFILI[720]


def _hw_encoder(ff):
    """Cerca un encoder H.264 hardware funzionante su questo PC (Intel QSV, NVIDIA NVENC, AMD AMF)
    verificando anche che tagli davvero i segmenti HLS ogni 2 s. Ripiega su libx264 superfast."""
    if ff in _HW_CACHE:
        return _HW_CACHE[ff]
    import tempfile
    candidati = [
        ("h264_qsv",   ["-c:v", "h264_qsv",   "-preset", "veryfast", "-bf", "0", "-forced_idr", "1"]),
        ("h264_nvenc", ["-c:v", "h264_nvenc", "-preset", "p1", "-tune", "ll", "-bf", "0", "-forced-idr", "1"]),
        ("h264_amf",   ["-c:v", "h264_amf",   "-quality", "speed", "-usage", "transcoding", "-header_insertion_mode", "gop"]),
    ]
    tmp = tempfile.mkdtemp(prefix="sl_hw_")
    try:
        for nome, arg in candidati:
            d = os.path.join(tmp, nome)
            os.makedirs(d, exist_ok=True)
            cmd = [ff, "-hide_banner", "-loglevel", "error", "-f", "lavfi",
                   "-i", "color=c=black:s=640x360:r=25:d=4",
                   "-vf", "format=yuv420p"] + arg + [
                   "-b:v", "900k", "-maxrate", "1050k", "-bufsize", "2100k",
                   "-fps_mode", "cfr", "-g", "50", "-force_key_frames", "expr:gte(t,n_forced*2)",
                   "-f", "hls", "-hls_time", "2", "-hls_list_size", "0", "-hls_playlist_type", "event",
                   "-hls_flags", "independent_segments",
                   "-hls_segment_filename", os.path.join(d, "live%05d.ts"), os.path.join(d, "live.m3u8")]
            try:
                r = subprocess.run(cmd, capture_output=True, timeout=5, creationflags=NO_WINDOW)
                segs = [f for f in os.listdir(d) if f.endswith(".ts")]
                if r.returncode == 0 and len(segs) >= 2:
                    _HW_CACHE[ff] = (nome, arg)
                    return _HW_CACHE[ff]
            except (OSError, subprocess.SubprocessError):
                pass
    finally:
        shutil.rmtree(tmp, ignore_errors=True)
    _HW_CACHE[ff] = ("libx264", ["-c:v", "libx264", "-preset", "superfast", "-tune", "zerolatency", "-bf", "0", "-sc_threshold", "0"])
    return _HW_CACHE[ff]


# ------------------------------------------------------------------ lettura dei file
def _esegui(cmd):
    return subprocess.run(cmd, capture_output=True, text=True, errors="ignore", creationflags=NO_WINDOW)


def info(ff, path):
    """Quello che serve sapere di un file video, letto dall'uscita di `ffmpeg -i`."""
    d = {"path": path, "nome": os.path.basename(path), "esiste": os.path.exists(path),
         "dimensione": 0, "durata": None, "larghezza": 0, "altezza": 0, "fps": None,
         "codec": "", "audio": False}
    if not d["esiste"]:
        return d
    d["dimensione"] = os.path.getsize(path)
    err = _esegui([ff, "-hide_banner", "-i", path]).stderr
    m = re.search(r"Duration: (\d+):(\d+):([\d.]+)", err)
    if m:
        d["durata"] = int(m.group(1)) * 3600 + int(m.group(2)) * 60 + float(m.group(3))
    v = re.search(r"Stream #\d+:\d+.*?: Video: (\w+)[^\n]*", err)
    if v:
        riga = v.group(0)
        d["codec"] = v.group(1)
        s = re.search(r"(?<![\d.])(\d{2,5})x(\d{2,5})(?![\d.])", riga)
        if s:
            d["larghezza"], d["altezza"] = int(s.group(1)), int(s.group(2))
        f = re.search(r"([\d.]+) fps", riga) or re.search(r"([\d.]+) tbr", riga)
        if f:
            d["fps"] = round(float(f.group(1)), 3)
    d["audio"] = bool(re.search(r"Stream #\d+:\d+.*?: Audio: ", err))
    return d


def _durata(ff, path):
    return info(ff, path).get("durata") or 0


def hms(s):
    s = int(s or 0)
    return f"{s // 3600}:{s // 60 % 60:02d}:{s % 60:02d}"


# ------------------------------------------------------------------ unione delle parti
def piano(parti, altezza=0, fps="originale"):
    """Come si uniscono queste parti: 'copia' (niente riconversione) o 'riconverti', e perché."""
    buone = [p for p in parti if p.get("esiste")]
    if len(buone) < 1:
        return {"modo": "errore", "perche": "nessun file"}
    misure = {(p["larghezza"], p["altezza"]) for p in buone}
    codec = {p["codec"] for p in buone}
    effe = {p["fps"] for p in buone}
    uguali = len(misure) == 1 and len(codec) == 1 and len(effe) == 1
    if not uguali:
        diff = ([("misure", len(misure) > 1), ("codec", len(codec) > 1), ("fps", len(effe) > 1)])
        nomi = [n for n, v in diff if v]
        perche = "le parti hanno " + (" e ".join(nomi) if len(nomi) < 3 else "misure, codec e fps") + " diversi"
        return {"modo": "riconverti", "perche": perche, "misure_diverse": len(misure) > 1}
    if altezza and altezza != buone[0]["altezza"]:
        return {"modo": "riconverti", "perche": f"vuoi {altezza}p invece di {buone[0]['altezza']}p", "misure_diverse": False}
    if fps != "originale" and abs(float(fps) - (buone[0]["fps"] or 0)) > 0.02:
        return {"modo": "riconverti", "perche": f"vuoi {fps} fps invece di {buone[0]['fps']}", "misure_diverse": False}
    if codec and list(codec)[0] not in ("h264", "hevc"):
        return {"modo": "riconverti", "perche": f"il codec {list(codec)[0]} non si vede nel browser", "misure_diverse": False}
    return {"modo": "copia", "perche": "le parti sono identiche fra loro", "misure_diverse": False}


def _lista_concat(parti, dove):
    lista = os.path.join(dove, "parti.txt")
    with open(lista, "w", encoding="utf-8") as f:
        for p in parti:
            f.write("file '" + p["path"].replace("\\", "/").replace("'", "'\\''") + "'\n")
    return lista


def unisci(ff, parti, out, altezza=0, fps="originale", qualita=20, aggiorna=None):
    """Attacca le parti (nell'ordine dato) in un file solo. Torna il riepilogo con gli
    stacchi di ogni parte e il controllo della durata."""
    def avanza(pc, msg):
        if aggiorna:
            aggiorna(max(0, min(99, int(pc))), msg)

    parti = [p for p in parti if p.get("esiste")]
    tot = sum(p.get("durata") or 0 for p in parti)
    pia = piano(parti, altezza, fps)
    lavoro = os.path.join(os.path.dirname(out) or ".", ".spikelabs-unione")
    os.makedirs(lavoro, exist_ok=True)
    tmp = os.path.join(lavoro, "unito.mp4")
    try:
        if pia["modo"] == "copia":
            avanza(2, "attacco le parti senza riconvertire…")
            cmd = [ff, "-hide_banner", "-y", "-f", "concat", "-safe", "0", "-i", _lista_concat(parti, lavoro),
                   "-map", "0:v:0", "-an", "-c:v", "copy", "-movflags", "+faststart", tmp]
        elif pia.get("misure_diverse"):
            # parti di misura diversa: ognuna portata alla stessa misura e poi attaccate (filtro concat)
            h = altezza or max(p["altezza"] for p in parti)
            w = (h * 16 // 9) // 2 * 2
            # parti con fps diversi: senza una cadenza unica i tempi del file unito ballano
            if fps == "originale" and len({p["fps"] for p in parti}) > 1:
                fps = str(round(max(p["fps"] or 0 for p in parti)))
            cmd = [ff, "-hide_banner", "-y"]
            for p in parti:
                cmd += ["-i", p["path"]]
            cat = ""
            for i in range(len(parti)):
                cat += f"[{i}:v]{montaggio.adatta(w, h)}[v{i}];"
            # la cadenza si uniforma DOPO aver attaccato le parti: così si arrotonda una
            # volta sola e la durata totale resta quella della somma delle parti
            cat += "".join(f"[v{i}]" for i in range(len(parti))) + f"concat=n={len(parti)}:v=1:a=0[vc];"
            cat += f"[vc]fps={fps}[v]" if fps != "originale" else "[vc]null[v]"
            cmd += ["-filter_complex", cat, "-map", "[v]", "-an", "-c:v", "libx264", "-preset", "veryfast",
                    "-crf", str(qualita), "-pix_fmt", "yuv420p", "-movflags", "+faststart", tmp]
            avanza(2, f"riconverto a {w}x{h}…")
        else:
            cmd = [ff, "-hide_banner", "-y", "-f", "concat", "-safe", "0", "-i", _lista_concat(parti, lavoro),
                   "-map", "0:v:0", "-an"]
            if altezza:
                cmd += ["-vf", f"scale=-2:{altezza}:flags=lanczos"]
            cmd += ["-c:v", "libx264", "-preset", "veryfast", "-crf", str(qualita), "-pix_fmt", "yuv420p"]
            # fps scelto = cadenza fissa; "originale" = ogni fotogramma tiene il suo tempo
            cmd += (["-r", fps] if fps != "originale" else ["-fps_mode", "passthrough"])
            cmd += ["-movflags", "+faststart", tmp]
            avanza(2, "riconverto…")

        p = subprocess.Popen(sistema.basso(cmd), stderr=subprocess.PIPE, text=True, errors="ignore", creationflags=SOTTOFONDO)
        coda = []
        for riga in p.stderr:
            coda = (coda + [riga.strip()])[-12:]
            m = re.search(r"time=(\d+):(\d+):([\d.]+)", riga)
            if m and tot:
                t = int(m.group(1)) * 3600 + int(m.group(2)) * 60 + float(m.group(3))
                avanza(100 * t / tot, f"{hms(t)} di {hms(tot)}")
        if p.wait() != 0 or not os.path.exists(tmp):
            return {"ok": False, "errore": "Unione dei file non riuscita (ffmpeg)", "dettaglio": "\n".join(coda)}

        avanza(99, "controllo il risultato…")
        fatto = info(ff, tmp)
        os.replace(tmp, out)
        fatto["path"], fatto["nome"] = out, os.path.basename(out)
        stacchi, t = [], 0.0
        for x in parti:
            stacchi.append({"nome": x["nome"], "inizio": round(t, 3), "durata": x.get("durata") or 0})
            t += x.get("durata") or 0
        scarto = (fatto.get("durata") or 0) - tot
        return {"ok": True, "modo": pia["modo"], "perche": pia["perche"], "file": fatto,
                "parti": stacchi, "durata_attesa": round(tot, 3), "durata_vera": round(fatto.get("durata") or 0, 3),
                "scarto": round(scarto, 3),
                "fotogrammi_scarto": round(scarto * (fatto.get("fps") or 0))}
    finally:
        for f in ("parti.txt", "unito.mp4"):
            try:
                os.remove(os.path.join(lavoro, f))
            except OSError:
                pass
        try:
            os.rmdir(lavoro)
        except OSError:
            pass


# ------------------------------------------------------------------ periferiche di cattura
def _telecamere_v4l2(ff):
    """Telecamere su Linux (Video4Linux). Una webcam crea più /dev/video*: contano solo quelli che danno immagini.
    L'id è il collegamento stabile /dev/v4l/by-id, che non cambia con l'ordine in cui si attaccano."""
    stabili = {os.path.realpath(x): x for x in glob.glob("/dev/v4l/by-id/*")}
    out = []
    for d in sorted(glob.glob("/dev/video*"), key=lambda x: (len(x), x)):
        if "fps" not in _formati_v4l2(ff, d) and not re.search(r"\d+x\d+", _formati_v4l2(ff, d)):
            continue
        try:
            with open(f"/sys/class/video4linux/{os.path.basename(d)}/name", encoding="utf-8") as f:
                nome = f.read().strip()
        except OSError:
            nome = d
        out.append({"nome": nome or d, "id": stabili.get(d, d)})
    return out


def _formati_v4l2(ff, dev):
    return _esegui([ff, "-hide_banner", "-f", "v4l2", "-list_formats", "all", "-i", dev]).stderr


def _opzioni_v4l2(ff, dev):
    """Modalità di una telecamera v4l2. ffmpeg elenca formati e misure ma non i fotogrammi al secondo: si propongono
    30 e, in MJPEG, anche 60; se la telecamera non li regge il driver usa i suoi."""
    out = []
    for riga in _formati_v4l2(ff, dev).splitlines():
        m = re.search(r"(Raw|Compressed)\s*:\s*(\S+)\s*:.*?:\s*(.+)$", riga)
        if not m:
            continue
        compresso, fmt = m.group(1) == "Compressed", m.group(2)
        for w, h in {(int(a), int(b)) for a, b in re.findall(r"(\d+)x(\d+)", m.group(3))}:
            for fps in ((30.0, 60.0) if compresso else (30.0,)):
                out.append({"etichetta": f"{w}x{h} @{fps:g} ({fmt})", "tipo": "vcodec" if compresso else "pixel_format",
                            "formato": fmt, "larghezza": w, "altezza": h, "fps": fps})
    return out


def periferiche(ff):
    """Telecamere e microfoni collegati (DirectShow). Il nome alternativo @device_… è
    più solido del nome visibile, che può avere virgolette e accenti."""
    video, audio, ultimo = [], [], None
    if sistema.WINDOWS:
        err = _esegui([ff, "-hide_banner", "-list_devices", "true", "-f", "dshow", "-i", "dummy"]).stderr
    else:
        err, video = "", _telecamere_v4l2(ff)
    for riga in err.splitlines():
        m = re.search(r'"([^"]+)"\s*\((video|audio)\)', riga)
        if m:
            ultimo = {"nome": m.group(1), "id": m.group(1)}
            (video if m.group(2) == "video" else audio).append(ultimo)
            continue
        m = re.search(r'Alternative name\s+"([^"]+)"', riga)
        if m and ultimo:
            ultimo["id"] = m.group(1)
            ultimo = None
    video.append({"nome": "Telefono Android (SpikeLabs Camera)", "id": telefono.ID})
    video.append({"nome": "Schermo di questo PC (per provare)", "id": SCHERMO})
    return {"video": video, "audio": audio}


def opzioni(ff, id_periferica):
    """Le modalità della telecamera: misura, fps e formato, come il "Video Input" di DV4."""
    if id_periferica == SCHERMO:
        return [{"etichetta": "schermo intero @25", "formato": "", "larghezza": 0, "altezza": 0, "fps": 25}]
    if id_periferica == telefono.ID:
        # risoluzione e fps (30 o 60) si scelgono sull'app: qui solo quello che arriva
        f = telefono.TELEFONO.formato
        et = (f"{f['larghezza']}x{f['altezza']} @{f['fps']} · scelto sul telefono" if f
              else "formato scelto sul telefono (1080p · 30 o 60 fps)")
        return [{"etichetta": et, "formato": "", "larghezza": 0, "altezza": 0, "fps": 0, "predefinita": True}]
    viste, out = set(), []
    if sistema.WINDOWS:
        err = _esegui([ff, "-hide_banner", "-list_options", "true", "-f", "dshow",
                       "-i", "video=" + id_periferica]).stderr
    else:
        err, out = "", _opzioni_v4l2(ff, id_periferica)
    for riga in err.splitlines():
        m = re.search(r"(vcodec|pixel_format)=(\S+).*?max s=(\d+)x(\d+) fps=([\d.]+)", riga)
        if not m:
            continue
        tipo, fmt, w, h, f = m.group(1), m.group(2), int(m.group(3)), int(m.group(4)), float(m.group(5))
        chiave = (fmt, w, h, round(f))
        if chiave in viste:
            continue
        viste.add(chiave)
        out.append({"etichetta": f"{w}x{h} @{f:g} ({fmt})", "tipo": tipo, "formato": fmt,
                    "larghezza": w, "altezza": h, "fps": f})
    out.sort(key=lambda x: (-x["larghezza"] * x["altezza"], -x["fps"]))
    # predefinita: Full HD a 30 fps (decisione dell'utente 2026-10-16: il 4K sul portatile va a scatti), meglio in
    # MJPEG (la telecamera comprime, il cavo USB regge); se non c'è, la più vicina sotto 1080p con almeno 25 fps
    def voto(o):
        return (o["altezza"] == 1080 and abs(o["fps"] - 30) < 1, o.get("tipo") == "vcodec",
                o["altezza"] <= 1080 and o["fps"] >= 25, o["altezza"] if o["altezza"] <= 1080 else 0, -abs(o["fps"] - 30))
    if out:
        best = max(out, key=voto)
        best["predefinita"] = True
        best["etichetta"] += " · predefinito"
    return out


# ------------------------------------------------------------------ cattura dal vivo
# immagini dell'anteprima (prima e durante la registrazione): abbastanza grandi e fluide per sistemare l'inquadratura
ANTEPRIMA_VF = "fps=12,scale=960:-2"


def _ingresso(cfg):
    """Argomenti di ffmpeg per aprire la webcam (DirectShow) o lo schermo con la modalità scelta."""
    dev, fmt = cfg.get("periferica", ""), cfg.get("formato", "")
    w, h, fps = int(cfg.get("larghezza") or 0), int(cfg.get("altezza") or 0), cfg.get("fps") or ""
    if not sistema.WINDOWS:
        if dev == SCHERMO:                                # X11 (o XWayland); su Wayland puro lo schermo resta nero
            return ["-f", "x11grab", "-framerate", str(fps or 25), "-i", os.environ.get("DISPLAY") or ":0"]
        return (["-f", "v4l2", "-thread_queue_size", "512"] + (["-input_format", fmt] if fmt else [])
                + (["-video_size", f"{w}x{h}"] if w and h else []) + (["-framerate", str(fps)] if fps else []) + ["-i", dev])
    if dev == SCHERMO:
        return ["-f", "gdigrab", "-framerate", str(fps or 25), "-i", "desktop"]
    cmd = ["-f", "dshow", "-rtbufsize", "512M"]
    if fmt and cfg.get("tipo") == "vcodec":
        cmd += ["-vcodec", fmt]
    elif fmt:
        cmd += ["-pixel_format", fmt]
    if w and h:
        cmd += ["-video_size", f"{w}x{h}"]
    if fps:
        cmd += ["-framerate", str(fps)]
    return cmd + ["-i", "video=" + dev]


def meta_telefono_path(video):
    """Dati di un video legati al telefono (inizio, PTS del primo fotogramma, base dell'orologio)."""
    import percorsi
    return percorsi.accessorio(os.path.splitext(video)[0] + ".telefono.json", crea=True)


def scrivi_meta_telefono(video, d):
    try:
        with open(meta_telefono_path(video), "w", encoding="utf-8") as f:
            json.dump(d, f)
    except OSError:
        pass


def leggi_meta_telefono(video):
    try:
        with open(meta_telefono_path(video), encoding="utf-8") as f:
            return json.load(f)
    except (OSError, ValueError):
        return None


class Cattura:
    """Una registrazione alla volta. Tiene il processo ffmpeg, l'ultimo fotogramma per
    l'anteprima e l'orologio da cui la rilevazione prende i tempi."""

    def __init__(self):
        self.lock = threading.Lock()
        self.proc = None
        self.file = ""
        self.tmp = ""
        self.t0 = 0.0                 # quando è partito ffmpeg
        self.t0_video = 0.0           # quando è stato preso il primo fotogramma (origine dei tempi)
        self.risinc = 0               # quante volte il video è rimasto indietro e si è rimesso in pari
        self.fine = 0.0
        self.fotogramma = b""         # ultimo JPEG dell'anteprima
        self.messaggio = ""
        self.persi = 0                # fotogrammi scartati da ffmpeg (drop=)
        self.ripetuti = 0             # fotogrammi ripetuti perché non arriva niente (dup=): buchi del flusso
        self.errore = ""
        self.partita = ""             # .dvw aperto in rilevazione quando si è premuto Registra
        self.prog = None              # registrazione programmata: {"inizio": ts, "fine": ts|None, "cfg": {...}}
        self.fine_ts = 0.0            # quando fermarsi da sola (durata o ora di fine)
        self.ultima = None            # com'è andata l'ultima registrazione finita da sola
        self.chiusura = None          # allo stop: copia del .rec.mp4 nel file finale (avanzamento per la pagina)
        self.ff = ""
        self.sorveglia = None
        self._hls = None              # {"dir", "altezza"}: la panchina vuole anche il flusso HLS (lo imposta panchina.py)
        self.hls_copia_dir = ""       # dal telefono senza Panchina: la diretta locale in copia dentro la registrazione
        self.hls_on = False           # la registrazione in corso scrive l'HLS
        # HLS locale per la visione in diretta (anche in differita) nella Rilevazione: lo imposta studio.py.
        # Se la panchina è accesa si usa il suo (stesso flusso, una codifica sola in più).
        self.hls_def = None
        self.hls_t0 = None            # tempi del telefono del primo pezzo della diretta ricodificata
        self.hls_gen = 0              # cambia a ogni nuova diretta (registrazione o ricodifica riavviata)
        self.hls_in0 = None           # tempi del telefono del primo pacchetto letto dalla ricodifica
        self.hls_dir_on = ""          # cartella dell'HLS della registrazione in corso
        # anteprima senza registrare (per sistemare l'inquadratura): un ffmpeg a parte che apre la webcam e dà solo
        # immagini; si spegne da solo se nessuno la guarda per 15 s, e la registrazione la ferma prima di partire
        self.ant_proc = None
        self.ant_cfg = None
        self.ant_foto = b""
        self.ant_t_foto = 0.0
        self.ant_visto = 0.0
        self.ant_errore = ""
        self.compenso = 0.0           # app del telefono prima della 1.2: latenza fissa aggiunta al timecode
        self.start_flusso = None      # dal telefono: PTS (s) del primo pacchetto letto dalla registrazione ("start:")
        self.start_file = None        # secondi scartati all'inizio del file (fino al primo fotogramma chiave)
        self.sorgente = ""            # periferica della registrazione in corso
        self.proc2 = None             # dal telefono con la Panchina: la ricodifica della diretta, a parte
        self.dentro = None            # (secondi scritti nel file, quando): per l'arretrato
        self.hls_speed = None         # velocità della ricodifica HLS (es. 1.0 = tempo reale, <0.9 = PC in ritardo)
        self.hls_encoder = ""         # encoder usato per l'HLS (h264_qsv / h264_nvenc / h264_amf / libx264)
        self.hls_errore = ""          # eventuale errore della ricodifica HLS (proc2)
        self.hls_alt = 0              # altezza profilo HLS in corso
        self.hls_fps = 0              # fps profilo HLS in corso
        self.hls_lento_da = 0.0       # da quando speed < 0.9x
        self._hls_lento_log = False
        self._scarto_log = False
        self._op_lock = threading.Lock()  # serializza avvia/ferma contro race TOCTOU e doppi ffmpeg

    # ---- stato
    def stato(self):
        d = self._stato()
        d["chiusura"] = self.stato_chiusura()
        return d

    def _stato(self):
        """`secondi` è la posizione dentro il video, non il tempo passato dal clic su
        Registra: la telecamera ci mette un po' ad aprirsi e, se il PC arranca, il video
        resta indietro. È da qui che la rilevazione prende i tempi dei codici."""
        with self.lock:
            on = self.proc is not None and self.proc.poll() is None
            zero = self.t0_video or self.t0
            ora = time.time()
            secondi, da_orologio, scarto_oro = ora - zero + self.compenso, False, None
            if on and self.sorgente == telefono.ID and self.start_flusso is not None and self.start_file is not None:
                # app 1.2: ora del PC nella scala dei PTS del telefono − PTS del tempo 0 del file = posizione esatta
                # nel file del fotogramma ripreso adesso, qualunque sia il ritardo con cui arriva
                adesso = telefono.TELEFONO.ora_flusso()
                if adesso is not None:
                    tel = adesso - self.start_flusso - self.start_file
                    scarto_oro = round(tel - secondi, 2)
                    # l'orologio del telefono vale solo se è vicino alla stima dall'arrivo dei fotogrammi: il 31/10
                    # l'app leggeva un orologio diverso da quello dei PTS (elapsedRealtime contro nanoTime) e i
                    # timecode erano spostati di 35 giorni, costanti per tutta la partita
                    if abs(tel - secondi) <= TOLLERANZA_OROLOGIO:
                        secondi, da_orologio = tel, True
                    elif not self._scarto_log:
                        self._scarto_log = True
                        threading.Thread(target=_diario, args=("telefono-orologio-scarto",),
                                         kwargs={"scarto": scarto_oro, "stima": round(secondi, 2)}, daemon=True).start()
            hls_vivo = bool(on and self.hls_on and (self.proc2 is None or self.proc2.poll() is None))
            hls_lento = bool(hls_vivo and self.hls_lento_da and (ora - self.hls_lento_da >= 6.0))
            return {"in_corso": on, "file": self.file, "secondi": round(secondi, 2) if on else 0,
                    "sorgente": self.sorgente, "orologio_telefono": da_orologio,
                    # orologio del telefono − stima dall'arrivo dei fotogrammi (s): oltre TOLLERANZA_OROLOGIO non si usa
                    "scarto_orologio": scarto_oro,
                    "avviato": bool(self.t0_video), "ritardo": round(self.t0_video - self.t0, 2) if self.t0_video else 0,
                    "risincronizzazioni": self.risinc,
                    # secondi di video arrivati ma non ancora scritti (PC che non regge): allo stop si perderebbero
                    "arretrato": round(max(0.0, (self.dentro[1] - zero) - self.dentro[0]), 1) if on and self.dentro and self.t0_video else 0, "messaggio": self.messaggio, "persi": self.persi, "ripetuti": self.ripetuti,
                    "errore": self.errore, "partita": self.partita, "anteprima": bool(self.fotogramma or (on and self.sorgente == telefono.ID and telefono.TELEFONO.fotogramma)),
                    "live": bool(on and self.hls_on and self.hls_dir_on
                                 and os.path.exists(os.path.join(self.hls_dir_on, "live.m3u8"))),
                    # secondi del file in cui comincia la diretta (dal telefono la ricodifica parte dopo il file)
                    "live_id": self.hls_gen,
                    "live_seg": int((self._hls or self.hls_def or {}).get("seg") or 2) if on else 2,
                    # None = ricodifica appena (ri)partita, inizio non ancora misurato: il lettore aspetta
                    "live_offset": (round(self.hls_t0 - self.start_flusso, 2)
                                    if self.hls_t0 is not None and self.start_flusso is not None else None)
                                   if on and self.proc2 is not None else 0,
                    "hls": {"attivo": hls_vivo, "encoder": self.hls_encoder, "altezza": self.hls_alt, "fps": self.hls_fps,
                            "speed": self.hls_speed, "lento": hls_lento, "errore": self.hls_errore} if (on and self.hls_on) else None,
                    # programmazione: manca = secondi all'avvio, resta = secondi allo stop automatico
                    "programmata": bool(self.prog),
                    "manca": round(self.prog["inizio"] - ora, 1) if self.prog else 0,
                    "inizio": self.prog["inizio"] if self.prog else 0,
                    "resta": round(self.fine_ts - ora, 1) if (on and self.fine_ts) else 0,
                    "fine_prevista": self.fine_ts if self.fine_ts else 0,
                    "ultima": self.ultima}

    # ---- avvio
    def avvia(self, ff, cfg):
        """cfg: periferica, formato, tipo, larghezza, altezza, fps, qualita, file, partita
        e, se si vuole che si fermi da sola, `fine_ts` (orologio del PC) oppure `durata_min`."""
        with self._op_lock:
            return self._avvia_interno(ff, cfg)

    def _avvia_interno(self, ff, cfg):
        with self.lock:
            if self.proc is not None and self.proc.poll() is None:
                return {"ok": False, "errore": "Registrazione già in corso"}
        out = cfg["file"]
        os.makedirs(os.path.dirname(out) or ".", exist_ok=True)
        tmp = os.path.splitext(out)[0] + ".rec.mp4"
        dev, fmt = cfg.get("periferica", ""), cfg.get("formato", "")
        w, h, fps = int(cfg.get("larghezza") or 0), int(cfg.get("altezza") or 0), cfg.get("fps") or ""

        cmd = [ff, "-hide_banner", "-stats_period", "0.2"]
        compenso = 0.0
        if dev == telefono.ID:
            # il flusso arriva dal ricevitore SRT (telefono.py) su UDP locale con i tempi del sensore del telefono:
            # se il telefono si stacca il buco resta un buco di tempo e i timecode non si spostano
            T = telefono.TELEFONO
            T.attiva(ff)
            if not T.collegato():
                return {"ok": False, "attendi": True, "errore": "Telefono non collegato: aprire SpikeLabs Camera e inquadrare il QR"}
            fps = T.fps() or 30
            compenso = telefono.COMPENSO_VECCHIA_APP
            cmd += ["-dts_delta_threshold", str(telefono.BUCO_MAX), "-analyzeduration", "1000000", "-f", "mpegts",
                    "-i", f"udp://127.0.0.1:{telefono.PORTA_RELAY}?fifo_size=1000000&overrun_nonfatal=1"]
        else:
            # la webcam non si apre due volte: l'anteprima la lascia alla registrazione
            self.anteprima_ferma()
            cmd += _ingresso(cfg)
        tel = dev == telefono.ID
        frag = ["-movflags", "+frag_keyframe+empty_moov+default_base_moof", "-f", "mp4", tmp]
        if tel:
            # 1) il file dal telefono: il flusso H.264 arriva già codificato e si COPIA (bug trovato dall'utente
            # 2026-10-24: ricodificandolo, su un portatile lento il video restava indietro di 31 s accodato
            # nel buffer UDP e allo stop la coda si perdeva). Un buco del flusso resta un salto dei tempi nel
            # file: la durata resta uguale al tempo passato e i lettori tengono fermo l'ultimo fotogramma.
            # -copyinkf: si tengono anche i fotogrammi prima del primo chiave, così il file comincia dal primo
            # pacchetto letto ("start:") e il timecode dall'orologio del telefono combacia (senza, misurato 0,68 s)
            cmd += ["-map", "0:v:0", "-an", "-c:v", "copy", "-copyinkf"] + frag
        else:
            # 1) il file: MP4 frammentato, resta buono anche se la registrazione si interrompe male.
            # Le misure dispari (capita con lo schermo) non vanno in yuv420p: si arrotondano a pari.
            cmd += ["-map", "0:v:0", "-an", "-vf", "scale=trunc(iw/2)*2:trunc(ih/2)*2",
                    "-c:v", "libx264", "-preset", "veryfast", "-tune", "zerolatency",
                    "-crf", str(cfg.get("qualita", 21)), "-pix_fmt", "yuv420p",
                    # cadenza fissa: se il PC arranca i fotogrammi vengono ripetuti invece che
                    # saltati, così la durata del video resta uguale al tempo passato davvero.
                    # Senza una modalità scelta non si forza niente: la cadenza la dà la telecamera.
                    "-fps_mode", "cfr"]
            if fps:
                cmd += ["-r", str(fps), "-g", str(max(2, int(float(fps) * 2)))]
            else:
                cmd += ["-g", "50"]
            cmd += frag
        # 2) per la panchina (se è accesa): HLS 480p/720p/1080p a 25-30 fps (anche se il telefono gira a 60),
        # segmenti da 2 s, playlist "event" con tutta la partita per i replay. Usa encoder hardware se disponibile.
        hls = self.hls or self.hls_def
        extra = None
        hls_enc, hls_alt, hls_fps = "", 0, 0
        copia_dir = ""
        if hls:
            shutil.rmtree(hls["dir"], ignore_errors=True)
            os.makedirs(hls["dir"], exist_ok=True)
            # dal telefono anche la diretta della Rilevazione (senza Panchina) è ricodificata a 720p 30 fps in un
            # processo a parte: prima era la copia del flusso, 1080p60 a 16 Mbit/s, pesante da guardare sul
            # portatile (l'utente 2026-11-28: "i video li registro a 60 ma la panchina e il visualizzatore dentro la
            # rilevazione dovrebbero ricevere 30"). Con la Panchina accesa la Rilevazione guarda la sua diretta.
            hls_enc, hls_alt, hls_fps, codifica = self._codifica_hls(ff, hls)
            if tel:
                extra = self._cmd_hls_telefono(ff, codifica)
            else:
                cmd += codifica
        # 3) l'anteprima: pochi fotogrammi al secondo, piccoli, su pipe (dal telefono la fa già il ricevitore)
        if not tel:
            cmd += ["-map", "0:v:0", "-an", "-vf", ANTEPRIMA_VF, "-q:v", "6", "-f", "mjpeg", "pipe:1"]

        p = subprocess.Popen(cmd, stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                             creationflags=NO_WINDOW, bufsize=0)
        p2 = subprocess.Popen(extra, stdin=subprocess.PIPE, stdout=subprocess.DEVNULL, stderr=subprocess.PIPE,
                              creationflags=NO_WINDOW) if extra else None
        with self.lock:
            self.proc, self.proc2, self.file, self.tmp = p, p2, out, tmp
            self.hls_gen += 1         # diretta nuova: il lettore della Rilevazione si ricarica
            self.t0, self.t0_video, self.risinc, self.fine = time.time(), 0.0, 0, 0.0
            self.fotogramma, self.messaggio, self.persi, self.errore = b"", "avvio…", 0, ""
            self.ripetuti, self.dentro, self.start_flusso, self.start_file = 0, None, None, None
            self.hls_speed, self.hls_encoder, self.hls_errore = None, hls_enc, ""
            self.hls_alt, self.hls_fps, self.hls_lento_da = hls_alt, hls_fps, 0.0
            self._hls_lento_log, self._scarto_log = False, False
            self.partita = cfg.get("partita", "")
            self.ff, self.prog, self.ultima = ff, None, None
            self.hls_on = bool(hls)
            self.hls_dir_on = hls["dir"] if hls else ""
            self.hls_copia_dir = copia_dir
            self.compenso, self.sorgente = compenso, dev
            durata = float(cfg.get("durata_min") or 0)
            self.fine_ts = (float(cfg["fine_ts"]) if cfg.get("fine_ts")
                            else (self.t0 + durata * 60 if durata else 0.0))
        self._sorveglia_avvia()
        if tel:
            threading.Thread(target=self._inizio_file, args=(p, ff, tmp), daemon=True).start()
        if p2 is not None:
            threading.Thread(target=self._leggi_hls, args=(p2,), daemon=True).start()
            threading.Thread(target=self._inizio_hls, args=(p2, hls["dir"], ff), daemon=True).start()
        threading.Thread(target=self._leggi_anteprima, args=(p,), daemon=True).start()
        threading.Thread(target=self._leggi_stato, args=(p,), daemon=True).start()
        time.sleep(1.2)                       # il tempo di accorgersi se la periferica non si apre
        if p.poll() is not None:
            with self.lock:
                err = self.errore or self.messaggio or "Apertura della periferica non riuscita"
                self.proc = None
            if p2 is not None and p2.poll() is None:
                p2.kill()
            # porta occupata da un ffmpeg rimasto da un avvio chiuso male: si chiude e si riprova una volta
            if ("10048" in err or "in use" in err.lower()) and not cfg.get("_riprova"):
                if chiudi_processi_orfani():
                    time.sleep(0.5)
                    return self.avvia(ff, dict(cfg, _riprova=True))
            return {"ok": False, "errore": err}
        if tel:
            telefono.TELEFONO.riserva_avvia()      # copia di riserva sul telefono (se attiva nel pannello)
        return {"ok": True, "file": out}

    def _inizio_hls(self, p2, d, ff):
        """Istante (tempi del telefono) da cui parte la diretta ricodificata: il lettore conta da lì, il file dal
        primo pacchetto della registrazione. La differenza va al riquadro della diretta (`live_offset`): prima il
        ritardo mostrato era gonfiato di quanto la ricodifica partiva dopo la registrazione (l'utente 2026-11-28:
        "il ritardo che misuro è di 10 s, nella schermata 28 s")."""
        with self.lock:
            if self.proc2 is p2:
                self.hls_t0 = None
                self.hls_in0 = None
        for _ in range(60):
            if p2.poll() is not None:
                return
            time.sleep(1)
            try:
                with open(os.path.join(d, "live.m3u8"), encoding="utf-8") as f:
                    seg = next((x.strip() for x in f if x.strip().endswith(".ts")), "")
            except OSError:
                continue
            if not seg:
                continue
            m = re.search(r"start: (-?[\d.]+)", _esegui([ff, "-hide_banner", "-i", os.path.join(d, seg)]).stderr or "")
            if m:
                # ffmpeg fa partire i tempi della diretta dal primo pacchetto letto (hls_in0, tempi del telefono):
                # il primo pezzo comincia `start` secondi dopo (il primo fotogramma chiave)
                for _ in range(10):
                    with self.lock:
                        if self.proc2 is not p2:
                            return
                        if self.hls_in0 is not None:
                            self.hls_t0 = self.hls_in0 + float(m.group(1))
                            return
                    time.sleep(0.5)
                return

    def _inizio_file(self, p, ff, tmp):
        """Dal telefono il flusso si copia, e il file comincia dal primo fotogramma chiave: i fotogrammi prima
        (fino a 1 s) si scartano. Appena il file in scrittura ha il primo frammento si legge da dove comincia
        (misurato 2026-10-25: 0,68 s dopo il primo pacchetto; alla chiusura il file riparte da 0 lì)."""
        for _ in range(60):
            if p.poll() is not None:
                return
            time.sleep(1)
            if not os.path.exists(tmp) or os.path.getsize(tmp) == 0:
                continue
            m = re.search(r"start: (-?[\d.]+)", _esegui([ff, "-hide_banner", "-i", tmp]).stderr or "")
            if m:
                with self.lock:
                    if self.proc is p:
                        self.start_file = max(0.0, float(m.group(1)))
                return

    def _leggi_anteprima(self, p):
        """Lo stdout è un flusso MJPEG: si taglia sui marcatori di inizio/fine immagine."""
        buf = b""
        try:
            while True:
                pezzo = p.stdout.read(16384)
                if not pezzo:
                    break
                buf += pezzo
                while True:
                    a = buf.find(b"\xff\xd8")
                    b = buf.find(b"\xff\xd9", a + 2) if a >= 0 else -1
                    if a < 0 or b < 0:
                        break
                    with self.lock:
                        self.fotogramma = buf[a:b + 2]
                    buf = buf[b + 2:]
                if len(buf) > 4 << 20:
                    buf = b""
        except (OSError, ValueError):
            pass

    # ---- video della Panchina a registrazione in corso
    @property
    def hls(self):
        return self._hls

    @hls.setter
    def hls(self, val):
        """panchina.py accende, cambia qualità o spegne la Panchina. Dal telefono la ricodifica per la Panchina è un
        processo a parte (proc2): si avvia o si ferma subito anche a registrazione in corso, senza toccare il file.
        Prima valeva solo per la registrazione seguente (l'utente 2026-11-27: "non mi piace sto limite")."""
        self._hls = val
        try:
            self._hls_aggiorna()
        except Exception as e:  # noqa: BLE001
            _diario("panchina-hls-errore", errore=f"aggiornamento: {e}")

    def _hls_aggiorna(self):
        with self.lock:
            p, p2, ff = self.proc, self.proc2, self.ff
            attiva = p is not None and p.poll() is None and self.sorgente == telefono.ID
            hls = self._hls or self.hls_def        # Panchina spenta: la diretta 720p30 della Rilevazione
            uguale = (hls and p2 is not None and p2.poll() is None and self.hls_dir_on == hls["dir"]
                      and self.hls_alt == hls_profilo(hls.get("altezza"))["altezza"])
        if not attiva or uguale or not ff:
            return
        if p2 is not None:
            self._ferma_p2(p2)
        if not hls:
            with self.lock:
                self.proc2 = None
                self.hls_on = bool(self.hls_copia_dir)
                self.hls_dir_on = self.hls_copia_dir
                self.hls_speed, self.hls_errore = None, ""
                self.hls_encoder = "copy" if self.hls_copia_dir else ""
                self.hls_alt = self.hls_fps = 0
            return
        shutil.rmtree(hls["dir"], ignore_errors=True)
        os.makedirs(hls["dir"], exist_ok=True)
        enc, alt, fps, codifica = self._codifica_hls(ff, hls)
        nuovo = subprocess.Popen(self._cmd_hls_telefono(ff, codifica), stdin=subprocess.PIPE, stdout=subprocess.DEVNULL,
                                 stderr=subprocess.PIPE, creationflags=NO_WINDOW)
        with self.lock:
            if self.proc is not p or p.poll() is not None:      # la registrazione è finita nel frattempo
                altro = True
            else:
                altro = False
                self.proc2 = nuovo
                self.hls_gen += 1     # la diretta cambia cartella (Panchina accesa/spenta): il lettore si ricarica
                self.hls_on, self.hls_dir_on = True, hls["dir"]
                self.hls_speed, self.hls_encoder, self.hls_errore = None, enc, ""
                self.hls_alt, self.hls_fps, self.hls_lento_da = alt, fps, 0.0
                self._hls_lento_log = False
        if altro:
            nuovo.kill()
            return
        threading.Thread(target=self._leggi_hls, args=(nuovo,), daemon=True).start()
        threading.Thread(target=self._inizio_hls, args=(nuovo, hls["dir"], ff), daemon=True).start()
        _diario("panchina-hls-avviato", durante_registrazione=True, encoder=enc, altezza=alt)

    @staticmethod
    def _ferma_p2(p2):
        if p2.poll() is not None:
            return
        try:
            p2.stdin.write(b"q")
            p2.stdin.flush()
            p2.wait(timeout=3)
        except Exception:
            p2.kill()

    @staticmethod
    def _uscita_hls(d, seg=2):
        # nome dei pezzi diverso a ogni avvio (live<id>_00000.ts): il tablet li tiene in cache come "immutabili" e,
        # con gli stessi nomi, dopo un cambio di qualità o una registrazione nuova mostrava i pezzi vecchi (2026-11-27)
        sid = f"{int(time.time() * 10) % 0xFFFFFF:06x}"
        return ["-f", "hls", "-hls_time", str(seg), "-hls_list_size", "0", "-hls_playlist_type", "event",
                "-hls_flags", "independent_segments+temp_file",
                "-hls_segment_filename", os.path.join(d, f"live{sid}_%05d.ts"), os.path.join(d, "live.m3u8")]

    def _codifica_hls(self, ff, hls):
        """Argomenti della ricodifica per la Panchina: (encoder, altezza, fps, argomenti)."""
        prof = hls_profilo(hls.get("altezza"))
        alt, fps = prof["altezza"], prof["fps"]
        br = hls.get("br") or prof["br"]
        maxr = prof["maxrate"] if not hls.get("br") else br
        bufs = prof["bufsize"] if not hls.get("br") else br
        enc, enc_arg = _hw_encoder(ff)
        # pezzi da 1 s per la diretta della Rilevazione (hls_def, ritardo ~3 s), da 2 s per la Panchina (Internet)
        seg = int(hls.get("seg") or 2)
        # fps prima di scale: scarta i fotogrammi in eccesso (60 → 25/30) prima del ridimensionamento
        return enc, alt, fps, (["-map", "0:v:0", "-an", "-vf", f"fps={fps},scale=-2:{alt},format=yuv420p"]
                               + enc_arg
                               + ["-b:v", br, "-maxrate", maxr, "-bufsize", bufs,
                                  "-fps_mode", "cfr", "-g", str(fps * seg),
                                  "-force_key_frames", f"expr:gte(t,n_forced*{seg})"]
                               + self._uscita_hls(hls["dir"], seg))

    @staticmethod
    def _cmd_hls_telefono(ff, codifica):
        # Panchina (va ridotta per l'hotspot): ricodifica in un processo a parte che legge la seconda copia
        # del ricevitore; se il PC non ce la fa resta indietro solo la diretta, mai il file
        return [ff, "-hide_banner", "-stats_period", "2", "-dts_delta_threshold", str(telefono.BUCO_MAX),
                "-analyzeduration", "1000000", "-f", "mpegts",
                "-i", f"udp://127.0.0.1:{telefono.PORTA_RELAY2}?fifo_size=250000&overrun_nonfatal=1",
                "-muxdelay", "0", "-muxpreload", "0"] + codifica

    def _leggi_hls(self, p2):
        """Controlla la ricodifica HLS della Panchina (proc2): misura la velocità (speed=Nx)
        e intercetta eventuali errori o uscite premature invece di scartare stderr."""
        resto = ""
        try:
            while True:
                pezzo = p2.stderr.read(1024)
                if not pezzo:
                    break
                righe = re.split(r"[\r\n]", resto + pezzo.decode("utf-8", "ignore"))
                resto = righe.pop()
                for r in (x.strip() for x in righe):
                    if not r:
                        continue
                    st = re.search(r"Duration: .*?start: (-?[\d.]+)", r)
                    if st:
                        with self.lock:
                            if self.proc2 is p2 and self.hls_in0 is None:
                                self.hls_in0 = float(st.group(1))
                    sp = re.search(r"speed=\s*([\d.]+)x", r)
                    if sp:
                        v = round(float(sp.group(1)), 2)
                        ora = time.time()
                        logga = False
                        with self.lock:
                            if self.proc2 is not p2:
                                return
                            self.hls_speed = v
                            if v < 0.9:
                                if not self.hls_lento_da:
                                    self.hls_lento_da = ora
                                elif ora - self.hls_lento_da >= 10.0 and not self._hls_lento_log:
                                    self._hls_lento_log = True
                                    logga = True
                            else:
                                self.hls_lento_da = 0.0
                        if logga:
                            _diario("panchina-hls-lento", speed=v, encoder=self.hls_encoder, altezza=self.hls_alt)
                    elif r.startswith("[h264 @") or any(k in r for k in ("decode_slice_header", "no frame!", "non-existing PPS",
                                                                          "concealing", "co located POCs")):
                        # il decodificatore che si aggancia al flusso a metà (prima del primo fotogramma chiave):
                        # avvisi innocui, non errori della diretta (coloravano di rosso il pulsante Panchina)
                        continue
                    elif any(k in r for k in ("Error", "error", "Failed", "failed", "Invalid")):
                        with self.lock:
                            if self.proc2 is p2:
                                self.hls_errore = r[:200]
        except (OSError, ValueError):
            pass
        rc = p2.wait()
        with self.lock:
            # se proc2 muore mentre la registrazione principale è ancora attiva, lo segnaliamo
            if self.proc2 is p2 and self.proc is not None and self.proc.poll() is None:
                if not self.hls_errore:
                    self.hls_errore = f"Codifica diretta interrotta (uscita {rc})"
                err = self.hls_errore
            else:
                err = ""
        if err:
            _diario("panchina-hls-errore", errore=err, encoder=self.hls_encoder, altezza=self.hls_alt)

    def _leggi_stato(self, p):
        """L'avanzamento di ffmpeg arriva separato da \r, non da a capo. Da `time=` si
        ricava l'origine dei tempi: il momento in cui è stato preso il primo fotogramma."""
        resto = ""
        while True:
            pezzo = p.stderr.read(1024)
            if not pezzo:
                break
            righe = re.split(r"[\r\n]", resto + pezzo.decode("utf-8", "ignore"))
            resto = righe.pop()
            for r in (x.strip() for x in righe):
                if r:
                    self._riga(r)
        if resto.strip():
            self._riga(resto.strip())

    def _riga(self, r):
        st = re.search(r"Duration: .*?start: (-?[\d.]+)", r)
        if st and self.start_flusso is None and self.sorgente == telefono.ID:
            with self.lock:
                self.start_flusso = float(st.group(1))
        t = re.search(r"time=(\d+):(\d+):([\d.]+)", r)
        drop = re.search(r"drop=\s*(\d+)", r)
        dup = re.search(r"dup=\s*(\d+)", r)
        with self.lock:
            if drop:
                self.persi = int(drop.group(1))
            if dup:
                self.ripetuti = int(dup.group(1))
            if t:
                dentro = int(t.group(1)) * 3600 + int(t.group(2)) * 60 + float(t.group(3))
                zero = time.time() - dentro
                self.dentro = (dentro, time.time())
                # l'avanzamento arriva con un po' di ritardo, quindi "zero" risulta sempre
                # un filo tardi: tenendo il più piccolo ci si avvicina al momento vero del
                # primo fotogramma. Se invece cresce di molto il video è rimasto indietro davvero.
                if not self.t0_video or zero < self.t0_video:
                    self.t0_video = zero
                elif zero - self.t0_video > 0.5 and self.sorgente != telefono.ID:
                    self.t0_video = zero
                    self.risinc += 1
            if r.startswith(("frame=", "size=")):
                self.messaggio = r[:120]
            elif r.startswith("[h264 @") or any(k in r for k in ("decode_slice_header", "no frame!", "non-existing PPS")):
                pass        # aggancio a metà flusso (telefono): il decodificatore si rimette al primo fotogramma chiave
            elif "Error" in r or "error" in r or "Could not" in r or "No such" in r:
                self.errore = r[:200]

    # ---- anteprima senza registrare
    def anteprima_avvia(self, ff, cfg):
        """Apre la webcam (o lo schermo) solo per l'anteprima. Con una registrazione in corso non serve: c'è già."""
        with self.lock:
            if self.proc is not None and self.proc.poll() is None:
                return {"ok": True, "registrazione": True}
            stessa = self.ant_proc is not None and self.ant_proc.poll() is None and self.ant_cfg == cfg
        if stessa:
            self.ant_visto = time.time()
            return {"ok": True}
        self.anteprima_ferma()
        cmd = [ff, "-hide_banner", "-loglevel", "error"] + _ingresso(cfg) + [
            "-map", "0:v:0", "-an", "-vf", ANTEPRIMA_VF, "-q:v", "6", "-f", "mjpeg", "pipe:1"]
        p = subprocess.Popen(cmd, stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                             creationflags=NO_WINDOW, bufsize=0)
        with self.lock:
            self.ant_proc, self.ant_cfg, self.ant_foto, self.ant_errore = p, dict(cfg), b"", ""
            self.ant_visto = time.time()
        threading.Thread(target=self._ant_leggi, args=(p,), daemon=True).start()
        threading.Thread(target=self._ant_errori, args=(p,), daemon=True).start()
        time.sleep(1.0)
        if p.poll() is not None:
            with self.lock:
                self.ant_proc = None
            return {"ok": False, "errore": self.ant_errore or "la periferica non si è aperta (in uso da un'altra app?)"}
        return {"ok": True}

    def anteprima_ferma(self):
        with self.lock:
            p, self.ant_proc, self.ant_cfg = self.ant_proc, None, None
        if p is not None and p.poll() is None:
            try:
                p.stdin.write(b"q")
                p.stdin.flush()
                p.wait(timeout=3)
            except Exception:
                p.kill()

    def anteprima_foto(self):
        """Ultimo fotogramma da mostrare: della registrazione se c'è, se no dell'anteprima (e la tiene accesa)."""
        with self.lock:
            if self.proc is not None and self.proc.poll() is None:
                return telefono.TELEFONO.fotogramma if self.sorgente == telefono.ID else self.fotogramma
            self.ant_visto = time.time()
            return self.ant_foto if time.time() - self.ant_t_foto < 5 else b""

    def anteprima_stato(self):
        with self.lock:
            return {"attiva": self.ant_proc is not None and self.ant_proc.poll() is None,
                    "immagine": bool(self.ant_foto) and time.time() - self.ant_t_foto < 5, "errore": self.ant_errore}

    def _ant_leggi(self, p):
        buf = b""
        try:
            while True:
                pezzo = p.stdout.read(16384)
                if not pezzo:
                    break
                buf += pezzo
                while True:
                    a = buf.find(b"\xff\xd8")
                    b = buf.find(b"\xff\xd9", a + 2) if a >= 0 else -1
                    if a < 0 or b < 0:
                        break
                    with self.lock:
                        self.ant_foto, self.ant_t_foto = buf[a:b + 2], time.time()
                        nessuno = time.time() - self.ant_visto > 15
                    buf = buf[b + 2:]
                    if nessuno:                    # pagina chiusa: la webcam si libera
                        threading.Thread(target=self.anteprima_ferma, daemon=True).start()
                        return
                if len(buf) > 8 << 20:
                    buf = b""
        except (OSError, ValueError):
            pass

    def _ant_errori(self, p):
        try:
            for riga in p.stderr:
                t = riga.decode("utf-8", "ignore").strip()
                if t:
                    with self.lock:
                        self.ant_errore = t[:200]
        except (OSError, ValueError):
            pass

    # ---- stop
    def ferma(self, ff):
        with self._op_lock:
            return self._ferma_interno(ff)

    def _ferma_interno(self, ff):
        with self.lock:
            p, tmp, out = self.proc, self.tmp, self.file
            secondi = time.time() - (self.t0_video or self.t0) if p else 0
            persi, risinc, ripetuti = self.persi, self.risinc, self.ripetuti
        if p is None:
            return {"ok": False, "errore": "Nessuna registrazione in corso"}
        if self.sorgente == telefono.ID:
            # dal telefono gli ultimi fotogrammi arrivano con la latenza del collegamento (~0,7 s): si aspettano
            time.sleep(1.3)
            telefono.TELEFONO.riserva_ferma()
        try:
            p.stdin.write(b"q")               # chiusura pulita: ffmpeg scrive la coda del file
            p.stdin.flush()
        except OSError:
            pass
        try:
            p.wait(timeout=10)
        except subprocess.TimeoutExpired:
            p.terminate()
            try:
                p.wait(timeout=5)
            except subprocess.TimeoutExpired:
                p.kill()
        with self.lock:
            self.proc, p2 = None, self.proc2
            self.proc2 = None
            self.fine = time.time()
            self.fine_ts = 0.0
        if p2 is not None and p2.poll() is None:
            try:
                p2.stdin.write(b"q")
                p2.stdin.flush()
                p2.wait(timeout=3)
            except Exception:
                p2.kill()
        if not os.path.exists(tmp):
            return {"ok": False, "errore": "File della registrazione non trovato"}
        # da MP4 frammentato (<nome>.rec.mp4, quello che si scrive durante la registrazione) a MP4 normale:
        # nessuna riconversione, solo una copia con l'indice. Senza +faststart: spostare l'indice in testa
        # vuol dire riscrivere tutto il file una seconda volta (misurato su 4 GB: 6,5 s contro 3,3 s; il 28/11
        # sul portatile 15 GB ≈ 2 minuti senza nessun messaggio). Con l'indice in fondo il video si apre lo
        # stesso nel browser (richiesta a pezzi) e in DataVolley. L'avanzamento va in stato()["chiusura"].
        ok = self._chiudi_file(ff, tmp, out)
        if not ok or not os.path.exists(out):
            try:
                if os.path.exists(out):
                    os.remove(out)
            except OSError:
                pass
            os.replace(tmp, out)              # meglio il frammentato che niente
        else:
            try:
                os.remove(tmp)
            except OSError:
                pass
        with self.lock:
            self.chiusura = None
        d = info(ff, out)
        if self.sorgente == telefono.ID and self.start_flusso is not None:
            # dove comincia il file nell'orologio del telefono: con la copia di riserva si allineano i timecode
            scrivi_meta_telefono(out, {"pts0_us": int(round(self.start_flusso * 1e6)),
                                       "base": telefono.TELEFONO.base_orologio(), "origine": "pc"})
        scarto = (d.get("durata") or 0) - secondi
        return {"ok": True, "file": out, "durata": d.get("durata"), "secondi": round(secondi, 2),
                "persi": persi, "ripetuti": ripetuti, "risincronizzazioni": risinc, "scarto": round(scarto, 2), "info": d}

    def _chiudi_file(self, ff, tmp, out):
        """Copia il frammentato nel file finale seguendo i byte scritti (`-progress`): la pagina mostra la barra."""
        try:
            totale = os.path.getsize(tmp)
        except OSError:
            totale = 0
        t0 = time.time()
        with self.lock:
            self.chiusura = {"file": out, "totale": totale, "fatto": 0, "t0": t0}
        cmd = [ff, "-hide_banner", "-nostdin", "-nostats", "-loglevel", "error", "-progress", "pipe:1", "-y",
               "-i", tmp, "-c", "copy", "-copyinkf", out]
        try:
            p = subprocess.Popen(cmd, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
                                 stdin=subprocess.DEVNULL, creationflags=NO_WINDOW)
        except OSError:
            return False
        for riga in p.stdout:
            t = riga.decode("ascii", "ignore").strip()
            if t.startswith("total_size="):
                try:
                    fatto = int(t.split("=", 1)[1])
                except ValueError:
                    continue
                with self.lock:
                    if self.chiusura:
                        self.chiusura["fatto"] = fatto
        return p.wait() == 0

    def stato_chiusura(self):
        with self.lock:
            c = dict(self.chiusura) if self.chiusura else None
        if not c:
            return None
        tot, fatto = c["totale"] or 0, min(c["fatto"], c["totale"] or c["fatto"])
        passati = time.time() - c["t0"]
        perc = fatto / tot if tot else 0.0
        resta = passati * (1 - perc) / perc if perc > 0.02 else None
        return {"file": c["file"], "nome": os.path.basename(c["file"]), "totale": tot, "fatto": fatto,
                "perc": round(perc * 100, 1), "passati": round(passati, 1),
                "resta": round(resta) if resta is not None else None}

    # ---- registrazione programmata (come "Avvia Programmazione" di DV4)
    def programma(self, ff, cfg):
        """Parte da sola all'ora detta e, se c'è `fine_ts`, si ferma da sola.
        Gli orari arrivano dalla pagina già come orologio del PC (secondi), così il
        conto dei giorni (stasera? domani?) si fa in un posto solo e si vede scritto."""
        ora = time.time()
        inizio = float(cfg.get("inizio_ts") or 0)
        fine = float(cfg.get("fine_ts") or 0)
        if inizio <= ora:
            return {"ok": False, "errore": "Ora di inizio già passata"}
        if fine and fine <= inizio + 5:
            return {"ok": False, "errore": "Ora di fine precedente all'ora di inizio"}
        with self.lock:
            if self.proc is not None and self.proc.poll() is None:
                return {"ok": False, "errore": "Registrazione già in corso"}
            self.ff = ff
            self.prog = {"inizio": inizio, "fine": fine, "cfg": dict(cfg)}
            self.partita = cfg.get("partita", "")
            self.file, self.errore, self.ultima = cfg.get("file", ""), "", None
        self._sorveglia_avvia()
        return {"ok": True, "inizio": inizio, "fine": fine, "file": cfg.get("file", "")}

    def annulla(self):
        with self.lock:
            cera = bool(self.prog)
            self.prog = None
        return {"ok": cera, "errore": "" if cera else "non c'era nessuna registrazione programmata"}

    def adesso(self):
        """Il conto alla rovescia va a zero e si parte subito (come [Avvia adesso] di DV4)."""
        with self.lock:
            if not self.prog:
                return {"ok": False, "errore": "Nessuna registrazione programmata"}
            self.prog["inizio"] = time.time()
        return {"ok": True}

    def _sorveglia_avvia(self):
        """Un solo filo di controllo: fa partire la registrazione programmata quando è ora
        e la ferma all'ora di fine. Finisce da solo quando non c'è più niente da sorvegliare."""
        with self.lock:
            if self.sorveglia and self.sorveglia.is_alive():
                return
            self.sorveglia = threading.Thread(target=self._sorveglia_giro, daemon=True)
            t = self.sorveglia
        t.start()

    def _sorveglia_giro(self):
        while True:
            time.sleep(0.4)
            with self.lock:
                prog, fine_ts, ff = self.prog, self.fine_ts, self.ff
                attiva = self.proc is not None and self.proc.poll() is None
            if prog and not attiva and time.time() >= prog["inizio"]:
                cfg = dict(prog["cfg"])
                if prog["fine"]:
                    cfg["fine_ts"] = prog["fine"]
                r = self.avvia(ff, cfg)
                if r.get("attendi"):          # telefono non ancora collegato: si riprova al giro dopo
                    with self.lock:
                        self.errore = r["errore"]
                    time.sleep(1)
                    continue
                if not r.get("ok"):
                    with self.lock:
                        self.prog, self.errore = None, r.get("errore", "non è partita")
                continue
            if attiva and fine_ts and time.time() >= fine_ts:
                r = self.ferma(ff)
                with self.lock:
                    self.ultima = r
                continue
            if not prog and not attiva:
                return


CATTURA = Cattura()
