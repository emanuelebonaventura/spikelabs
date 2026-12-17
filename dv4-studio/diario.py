"""Diario di funzionamento di SpikeLabs (richiesta dell'utente 2026-11-15: "un logger in generale per vedere
se ci sono bug e cose che rallentano la rilevazione, così ti posso dare dei dati quando succede qualcosa").

Un file JSON Lines al giorno in %LOCALAPPDATA%\\SpikeLabs\\diario\\diario-AAAA-MM-GG.jsonl, una riga per evento:
  {"t": "2026-11-15 15:32:10.412", "fonte": "server" | "pagina", "tipo": ..., "pagina": ..., ...}
Tipi del server: avvio, richiesta-lenta, errore (con traceback), eccezione (fili e processo), stato (ogni 5 min:
memoria, CPU, fili), uscita. Tipi della pagina: vedi web/comune.js (Diario).
Più server.log = tutto quello che il server scrive su stdout/stderr (con pythonw andava perso).
Si tengono GIORNI giorni; "pacchetto" fa uno zip degli ultimi giorni da mandare (anche dall'altro PC)."""
import datetime
import json
import os
import platform
import sys
import threading
import time
import traceback
import zipfile

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, "..", "dv4-vision-tracker"))
import percorsi  # noqa: E402

DIR = os.environ.get("SPIKELABS_DIARIO") or os.path.join(percorsi.LOCALE, "diario")
GIORNI = 14
LENTA_S = 1.0                     # richiesta del server oltre questa durata = "richiesta-lenta"
_lock = threading.Lock()
_avvio = time.time()
_conteggi = {}                    # tipo → quanti oggi (per lo stato)


def _ora():
    return datetime.datetime.now().strftime("%Y-%m-%d %H:%M:%S.%f")[:-3]


def file_di(giorno=None):
    return os.path.join(DIR, f"diario-{(giorno or datetime.date.today()).isoformat()}.jsonl")


def scrivi(ev, fonte="server"):
    """Aggiunge un evento. Non solleva mai: il diario non deve rompere quello che osserva."""
    try:
        r = {"t": ev.pop("t", None) or _ora(), "fonte": fonte, **ev}
        riga = json.dumps(r, ensure_ascii=False, default=str)
        if len(riga) > 20000:
            riga = json.dumps({"t": r["t"], "fonte": fonte, "tipo": r.get("tipo"), "troncato": riga[:20000]},
                              ensure_ascii=False)
        with _lock:
            os.makedirs(DIR, exist_ok=True)
            with open(file_di(), "a", encoding="utf-8") as f:
                f.write(riga + "\n")
            _conteggi[r.get("tipo")] = _conteggi.get(r.get("tipo"), 0) + 1
    except Exception:  # noqa: BLE001
        pass


def evento(tipo, fonte="server", **dati):
    """Scorciatoia per i moduli (panchina.py, video.py): evento con tipo e campi liberi."""
    scrivi({"tipo": tipo, **dati}, fonte)


def errore(dove, exc, **extra):
    scrivi({"tipo": "errore", "dove": dove, "errore": f"{type(exc).__name__}: {exc}",
            "traceback": "".join(traceback.format_exception(type(exc), exc, exc.__traceback__))[-6000:], **extra})


def pulisci():
    lim = datetime.date.today() - datetime.timedelta(days=GIORNI)
    try:
        for n in os.listdir(DIR):
            for pre in ("diario-", "server-"):
                if n.startswith(pre):
                    try:
                        if datetime.date.fromisoformat(n[len(pre):len(pre) + 10]) < lim:
                            os.remove(os.path.join(DIR, n))
                    except ValueError:
                        pass
    except OSError:
        pass


class _Tee:
    """stdout/stderr anche in server-AAAA-MM-GG.log (con pythonw sys.stdout è None e tutto andava perso)."""
    def __init__(self, orig):
        self.orig = orig

    def write(self, s):
        try:
            if self.orig:
                self.orig.write(s)
        except Exception:  # noqa: BLE001
            pass
        try:
            with _lock:
                os.makedirs(DIR, exist_ok=True)
                with open(os.path.join(DIR, f"server-{datetime.date.today().isoformat()}.log"), "a",
                          encoding="utf-8") as f:
                    f.write(s)
        except Exception:  # noqa: BLE001
            pass
        return len(s)

    def flush(self):
        try:
            if self.orig:
                self.orig.flush()
        except Exception:  # noqa: BLE001
            pass


_proc = None          # psutil.Process del server: cpu_percent(None) misura dall'ultima chiamata sullo stesso oggetto


def _risorse():
    global _proc
    r = {"fili": threading.active_count(), "attivo_da_min": round((time.time() - _avvio) / 60, 1)}
    try:
        import psutil
        if _proc is None:
            _proc = psutil.Process()
            _proc.cpu_percent(None)
        p = _proc
        r.update(memoria_mb=round(p.memory_info().rss / 2**20), cpu_proc=p.cpu_percent(None),
                 cpu_pc=psutil.cpu_percent(None), ram_libera_mb=round(psutil.virtual_memory().available / 2**20))
        figli = p.children(recursive=True)
        if figli:
            r["processi_figli"] = sorted({c.name() for c in figli if c.is_running()})
    except Exception:  # noqa: BLE001
        pass
    return r


_carico = {"ultimo": 0.0}
CARICO_OGNI = 60          # al massimo una fotografia del carico al minuto


def carico_pc(motivo):
    """La pagina ha segnalato un tasto lento o una pagina ferma: fotografia di chi usa il PC (CPU di tutti i processi
    misurata su 1 s, i 6 più pesanti), in un filo a parte. Evento "carico-pc" con il motivo: dice se il lag veniva da
    Chrome, dal motore, da ffmpeg o da un programma esterno."""
    ora = time.monotonic()
    if ora - _carico["ultimo"] < CARICO_OGNI:
        return
    _carico["ultimo"] = ora

    def foto():
        try:
            import psutil
            procs = list(psutil.process_iter(["name", "pid"]))
            for p in procs:
                try:
                    p.cpu_percent(None)
                except Exception:  # noqa: BLE001
                    pass
            psutil.cpu_percent(None)
            time.sleep(1.0)
            cpu_pc = psutil.cpu_percent(None)
            righe = []
            for p in procs:
                try:
                    nm = p.info["name"] or ""
                    if nm == "System Idle Process":
                        continue
                    righe.append((p.cpu_percent(None), nm, p.info["pid"], p.memory_info().rss))
                except Exception:  # noqa: BLE001
                    pass
            righe.sort(reverse=True)
            n = psutil.cpu_count() or 1
            scrivi({"tipo": "carico-pc", "motivo": motivo, "cpu_pc": cpu_pc,
                    "ram_libera_mb": round(psutil.virtual_memory().available / 2**20),
                    "processi": [{"nome": nm, "pid": pid, "cpu": round(c / n, 1), "mb": round(m / 2**20)}
                                 for c, nm, pid, m in righe[:6]]})
        except Exception:  # noqa: BLE001
            pass
    threading.Thread(target=foto, daemon=True, name="diario-carico").start()


def _giro_stato(stato_extra):
    while True:
        time.sleep(300)
        ev = {"tipo": "stato", **_risorse()}
        try:
            ev.update(stato_extra() or {})
        except Exception:  # noqa: BLE001
            pass
        scrivi(ev)


def avvia(porta, stato_extra=lambda: {}):
    """Da chiamare all'avvio del server: tee di stdout/stderr, eccezioni dei fili, riga di avvio, stato ogni 5 min."""
    pulisci()
    sys.stdout, sys.stderr = _Tee(sys.stdout), _Tee(sys.stderr)

    def hook_filo(a):
        errore(f"filo {a.thread.name if a.thread else '?'}", a.exc_value or a.exc_type())
    threading.excepthook = hook_filo
    vecchio = sys.excepthook

    def hook(t, v, tb):
        errore("processo", v)
        vecchio(t, v, tb)
    sys.excepthook = hook
    scrivi({"tipo": "avvio", "porta": porta, "python": sys.version.split()[0], "eseguibile": sys.executable,
            "windows": platform.platform(), "pc": os.environ.get("COMPUTERNAME", ""), **_risorse()})
    threading.Thread(target=_giro_stato, args=(stato_extra,), daemon=True, name="diario-stato").start()


def stato():
    oggi = file_di()
    eventi = 0
    tipi = {}
    try:
        with open(oggi, encoding="utf-8") as f:
            for riga in f:
                eventi += 1
                try:
                    t = json.loads(riga).get("tipo")
                    tipi[t] = tipi.get(t, 0) + 1
                except ValueError:
                    pass
    except OSError:
        pass
    return {"cartella": DIR, "file": oggi, "eventi_oggi": eventi, "tipi_oggi": tipi}


def ultimi(n=50, tipo=None, giorno=None):
    """Restituisce gli ultimi `n` eventi (1..500) del diario del giorno, filtrabili per `tipo`."""
    n = max(1, min(500, int(n or 50)))
    out = []
    try:
        with open(file_di(giorno), encoding="utf-8", errors="replace") as f:
            for riga in f:
                try:
                    ev = json.loads(riga)
                except ValueError:
                    continue
                if tipo and ev.get("tipo") != tipo:
                    continue
                out.append(ev)
    except OSError:
        pass
    return {"file": file_di(giorno), "totale": len(out), "eventi": out[-n:]}


def pacchetto(giorni=3, dest=None):
    """Zip dei file del diario degli ultimi `giorni` (e di impostazioni / tasti / preferenze) in Download."""
    dest = dest or os.path.join(os.path.expanduser("~"), "Downloads")
    nome = os.path.join(dest, f"SpikeLabs diagnostica {datetime.datetime.now():%Y-%m-%d %H.%M}.zip")
    lim = datetime.date.today() - datetime.timedelta(days=giorni - 1)
    n = 0
    with zipfile.ZipFile(nome, "w", zipfile.ZIP_DEFLATED) as z:
        for f in sorted(os.listdir(DIR)) if os.path.isdir(DIR) else []:
            for pre in ("diario-", "server-"):
                if f.startswith(pre):
                    try:
                        if datetime.date.fromisoformat(f[len(pre):len(pre) + 10]) >= lim:
                            z.write(os.path.join(DIR, f), f)
                            n += 1
                    except ValueError:
                        pass
        for f in ("impostazioni.json", "tasti.json", "preferenze.json"):
            p = os.path.join(HERE, f)
            if os.path.exists(p):
                z.write(p, "config/" + f)
        z.writestr("sistema.json", json.dumps({"creato": _ora(), "pc": os.environ.get("COMPUTERNAME", ""),
                                               "windows": platform.platform(), **_risorse()},
                                              ensure_ascii=False, indent=1))
    return {"ok": True, "file": nome, "file_diario": n}
