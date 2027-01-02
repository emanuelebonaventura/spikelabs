"""Panchina: server web pubblico, in sola lettura, con la partita in corso di rilevazione
(richiesta dell'utente 2026-10-13: punteggio, formazioni, numeri, tabellino, ultime azioni con il replay,
distribuzione del palleggiatore, video dal vivo se c'è una registrazione).

Regole di sicurezza:
  - è un SECONDO server, su un'altra porta, separato dall'app: l'app legge e scrive file del PC e non va
    mai esposta. Qui ci sono solo la pagina della panchina, i dati della partita in corso (in memoria, li
    manda la Rilevazione) e i segmenti HLS della registrazione dal vivo; nessun percorso arriva dalla richiesta;
  - di serie ascolta solo su 127.0.0.1 dietro il tunnel di Cloudflare (con --protocol http2 su TCP 443,
    molto più stabile di QUIC/UDP su hotspot 4G/5G e Wi-Fi da palestra). Se l'utente attiva "Rete locale",
    ascolta anche sulla LAN con lo stesso identico PIN;
  - accesso con PIN: cookie di sessione casuale, HttpOnly; dopo 5 PIN sbagliati da uno stesso indirizzo,
    blocco di 5 minuti; fermando la panchina le sessioni scadono;
  - eccezione: l'overlay del punteggio per OBS su un altro PC (/overlay, /api/overlay) si apre con una chiave
    casuale nell'indirizzo invece del PIN (la sorgente Browser di OBS non può scriverlo); dà solo il punteggio.
"""
from collections import deque
import gzip
import json
import os
import platform
import re
import secrets
import shutil
import socket
import subprocess
import sys
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

sys.path.insert(0, os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "dv4-vision-tracker"))
import sistema  # noqa: E402

PORTA = 8780
NO_WINDOW = subprocess.CREATE_NO_WINDOW if os.name == "nt" else 0
COOKIE = "sl_panchina"
URL_TUNNEL = re.compile(r"https://[a-z0-9-]+\.trycloudflare\.com")
HOST_TUNNEL = re.compile(r"^[a-z0-9-]+\.trycloudflare\.com$")
# Tunnel rapido chiesto da SpikeLabs (la stessa richiesta che cloudflared fa con --url): le credenziali restano in
# cache/panchina/tunnel.json finché l'utente non chiede un indirizzo nuovo, così dopo una caduta, Riavvia tunnel,
# Ferma/Avvia o un riavvio dell'app il tunnel torna sullo stesso indirizzo e il tablet riprende da solo.
API_TUNNEL_RAPIDO = "https://api.trycloudflare.com/tunnel"
CREDENZIALI_RIFIUTATE = re.compile(r"(?i)unauthorized|tunnel not found|invalid tunnel secret|tunnel.*(deleted|does not exist)")
RIAPERTURA_ATTESE = (2, 5, 10, 20, 30)   # s fra un'uscita di cloudflared e la riapertura, poi resta 30
# cloudflared acceso ma indirizzo che non risponde dall'esterno: riavvio automatico (stesse credenziali, stesso
# indirizzo) dopo AUTORIAVVIO_FALLITI controlli falliti di fila, al massimo AUTORIAVVIO_MAX volte in
# AUTORIAVVIO_FINESTRA secondi e mai a meno di AUTORIAVVIO_INTERVALLO secondi dal precedente
AUTORIAVVIO_FALLITI = 3
AUTORIAVVIO_MAX = 3
AUTORIAVVIO_FINESTRA = 1800
AUTORIAVVIO_INTERVALLO = 120
HLS_FILE = re.compile(r"^live([0-9a-f]{6}_)?(\d{0,6})\.(m3u8|ts)$")


class _HTTPServer(ThreadingHTTPServer):
    # porta esclusiva su Windows (SO_REUSEADDR permetteva due server sulla stessa porta)
    allow_reuse_address = os.name != "nt"
    daemon_threads = True

    def server_bind(self):
        if os.name == "nt" and hasattr(socket, "SO_EXCLUSIVEADDRUSE"):
            self.socket.setsockopt(socket.SOL_SOCKET, socket.SO_EXCLUSIVEADDRUSE, 1)
        super().server_bind()
    request_queue_size = 128

    def handle_error(self, request, client_address):
        # chiusure improvvise di connessioni HTTP/1.1 Keep-Alive da browser/cloudflared: normali, niente traceback nei log
        exc = sys.exc_info()[1]
        if isinstance(exc, (ConnectionResetError, ConnectionAbortedError, BrokenPipeError, TimeoutError, socket.timeout)):
            return
        super().handle_error(request, client_address)


def _diario(tipo, **dati):
    try:
        import diario
        diario.evento(tipo, **dati)
    except Exception:
        pass


def _qualita_valida(q):
    v = int(q or 720)
    if v <= 540:
        return 480
    if v >= 1080:
        return 1080
    return 720


def _indirizzi_lan():
    try:
        import telefono
        ips = [ip for ip in telefono.indirizzi() if ip and not ip.startswith("127.")]
        if ips:
            return ips
    except Exception:
        pass
    return sistema.indirizzi_ipv4()


class Panchina:
    def __init__(self, web_dir, cache_dir, cattura, calcola, overlay=None, chiave_file=None):
        self.web = web_dir
        self.dir = os.path.join(cache_dir, "panchina")
        self.hls_dir = os.path.join(self.dir, "hls")
        self.cattura = cattura            # video.Cattura: per il flusso HLS della registrazione dal vivo
        self.calcola = calcola            # payload della Rilevazione → vista (dizionario) e tabellino
        self.lock = threading.Lock()
        self._ciclo = threading.Lock()    # avvia() e ferma() uno alla volta
        self.porta = PORTA
        self.server = None
        self._chiusura = None             # filo che chiude il server fermato (la porta si libera alla fine)
        self._calc_stop = None            # Event del calcolatore della sessione in corso
        self._calc_lock = threading.Lock()   # un calcolo alla volta (scrive cache/panchina/live.dvw)
        self._autoriavvii = deque()       # istanti (monotonic) dei riavvii automatici del tunnel
        self._autoriavvio_limite = False
        self.pin = ""
        self.qualita = 720
        self.lan = False                  # True = ascolta anche sulla rete locale (0.0.0.0) con lo stesso PIN
        self.sessioni = {}                # token → ultimo accesso
        self.errori = {}                  # indirizzo → [tentativi sbagliati, bloccato fino a]
        self.segnala = {}                 # indirizzo → istanti delle segnalazioni del tablet (limite al minuto)
        self.tunnel = None
        self.tunnel_exe = ""
        self.url = ""
        self.tunnel_stato = ""            # in avvio / attivo / lento / riconnessione / non raggiungibile / errore / fermo
        self.tunnel_conn = 0              # connessioni registrate al bordo Cloudflare (di solito 4)
        self.tunnel_errore = ""           # ultimo errore o disconnessione vista nei log o nel ping
        self.pubblicato = False           # l'indirizzo del tunnel ha risposto almeno una volta
        self.tunnel_log = deque(maxlen=40)
        self.ping_ok = None               # esito dell'ultimo controllo reale da esterno (<url>/api/ping)
        self.ping_ms = None               # latenza (ms) dell'ultimo controllo reale
        self.ping_falliti = 0
        self.ping_quando = 0.0
        self._salute_stop = threading.Event()
        self.rapido = None                # {"id", "hostname", "file"}: credenziali del tunnel (anche in tunnel.json)
        self.uscite = 0                   # uscite di cloudflared di fila senza connessioni registrate
        self._apertura = False            # una richiesta di tunnel nuovo è in corso
        self.payload = None
        self.vista = None
        self.tabellino = None
        self.versione = 0
        self.ricalcola = threading.Event()
        self.avviata = 0.0
        self.overlay = overlay            # () → {"v", "stato"}: il punteggio che la Rilevazione manda all'overlay
        self.chiave_file = chiave_file    # chiave dell'overlay, di questo PC: resta uguale fra un avvio e l'altro
        self.chiave = self._leggi_chiave()

    # ------------------------------------------------------------ comandi dall'app
    def avvia(self, pin, qualita, cloudflared, lan=False):
        pin = str(pin or "").strip()
        if not re.fullmatch(r"\d{4,8}", pin):
            raise ValueError("il PIN deve avere da 4 a 8 cifre")
        q = _qualita_valida(qualita)
        lan = bool(lan)
        with self._ciclo:
            vecchio_srv = None
            with self.lock:
                cambiato = pin != self.pin
                cambia_bind = (self.server is not None) and (lan != self.lan)
                self.pin, self.qualita, self.lan = pin, q, lan
                self.tunnel_exe = cloudflared or self.tunnel_exe
                if cambiato:
                    self.sessioni.clear()
                self.errori.clear()
                if cambia_bind:
                    vecchio_srv, self.server = self.server, None
            if vecchio_srv is not None:
                try:
                    vecchio_srv.shutdown()
                    vecchio_srv.server_close()
                except OSError:
                    pass
            os.makedirs(self.dir, exist_ok=True)
            if self.server is None:
                ch = self._chiusura                 # Ferma appena premuto: su Windows la porta è esclusiva
                if ch is not None:
                    ch.join(timeout=5)
                host = "0.0.0.0" if lan else "127.0.0.1"
                srv = _HTTPServer((host, self.porta), self._handler())
                self.server = srv
                threading.Thread(target=srv.serve_forever, daemon=True).start()
                if self._calc_stop is None or self._calc_stop.is_set():
                    stop = self._calc_stop = threading.Event()
                    threading.Thread(target=self._calcolatore, args=(stop,), name="panchina-calcolatore", daemon=True).start()
                if not cambia_bind:
                    self.avviata = time.time()
            # il video dal vivo: la prossima registrazione (o quella che parte adesso) scrive anche l'HLS
            self.cattura.hls = {"dir": self.hls_dir, "altezza": self.qualita}
            if (self.tunnel is None or self.tunnel.poll() is not None) and not self._apertura:
                self._tunnel(cloudflared)
        return self.stato()

    def dir_video(self):
        """Cartella da cui il tablet prende il video. Di norma quella della Panchina; con la webcam (o lo schermo) e la
        Panchina accesa a registrazione già in corso, la diretta a 720p che la registrazione scrive comunque per la
        Rilevazione (l'utente 2026-11-27: "e se uso webcam che facciamo"). Mai la copia del telefono (1080p60 a
        16 Mbit/s, troppo per il tablet): dal telefono la Panchina ha la sua ricodifica (video.Cattura.hls)."""
        c = self.cattura
        d = c.hls_dir_on
        if (d and d != self.hls_dir and c.proc is not None and c.proc.poll() is None and c.hls_on
                and c.hls_encoder not in ("", "copy") and os.path.exists(os.path.join(d, "live.m3u8"))):
            return d
        return self.hls_dir

    def riavvia_tunnel(self, cloudflared="", nuovo=False, auto=False):
        """Riavvia solo cloudflared mantenendo acceso il server locale e i dati della partita.
        L'indirizzo resta lo stesso; nuovo=True scarta le credenziali e ne chiede uno nuovo.
        auto=True: chiamato dal controllo di salute (l'evento nel diario lo scrive lui)."""
        with self.lock:
            if self.server is None or self._apertura:
                return self.stato()
            tun = self.tunnel
            exe = cloudflared or self.tunnel_exe or None
            self.tunnel = None
            if nuovo:
                self._scarta_credenziali()
            if self.rapido is None and not os.path.exists(self._file_credenziali()):
                self.url = ""
                self.pubblicato = False
            self.tunnel_conn = 0
            self.tunnel_errore = ""
            self.ping_ok = None
            self.ping_ms = None
            self.ping_falliti = 0
            self.ping_quando = 0.0
        self._salute_stop.set()
        if tun is not None and tun.poll() is None:
            try:
                tun.terminate()
                tun.wait(timeout=3)
            except Exception:
                try:
                    tun.kill()
                except Exception:
                    pass
        if not auto:
            _diario("panchina-tunnel-riavvio")
        self._tunnel(exe)
        return self.stato()

    def ferma(self):
        with self._ciclo:
            with self.lock:
                srv, tun = self.server, self.tunnel
                self.server, self.tunnel, self.url, self.tunnel_stato = None, None, "", ""
                self.tunnel_conn, self.tunnel_errore = 0, ""
                self.ping_ok, self.ping_ms, self.ping_falliti, self.ping_quando = None, None, 0, 0.0
                self.sessioni.clear()
                self.uscite, self.pubblicato = 0, False   # le credenziali restano: al prossimo Avvia stesso indirizzo
                self._autoriavvii.clear()
                self._autoriavvio_limite = False
                if self._calc_stop is not None:
                    self._calc_stop.set()
            self._salute_stop.set()
            self.cattura.hls = None
            if tun is not None and tun.poll() is None:
                tun.terminate()
                try:
                    tun.wait(timeout=3)
                except Exception:
                    try:
                        tun.kill()
                    except Exception:
                        pass
            if srv is not None:
                def chiudi():
                    try:
                        srv.shutdown()
                        srv.server_close()
                    except OSError:
                        pass
                self._chiusura = threading.Thread(target=chiudi, daemon=True)
                self._chiusura.start()
        return self.stato()

    def _leggi_chiave(self):
        try:
            with open(self.chiave_file, encoding="utf-8") as f:
                k = json.load(f).get("chiave", "")
            if re.fullmatch(r"[A-Za-z0-9_-]{16,64}", k):
                return k
        except (OSError, ValueError, TypeError, AttributeError):
            pass
        return self.nuova_chiave()

    def nuova_chiave(self):
        """Chiave nuova: l'indirizzo dell'overlay di prima smette di funzionare."""
        k = secrets.token_urlsafe(16)
        if self.chiave_file:
            os.makedirs(os.path.dirname(self.chiave_file), exist_ok=True)
            with open(self.chiave_file, "w", encoding="utf-8") as f:
                json.dump({"chiave": k}, f)
        self.chiave = k
        return k

    def stato(self):
        cat = self.cattura.stato()
        ora = time.time()
        # indirizzi della rete locale letti fuori dal lock: i fili HTTP della Panchina non aspettano la rete
        ips = _indirizzi_lan() if (self.server is not None and self.lan) else []
        with self.lock:
            attiva = self.server is not None
            lan = self.lan
            res = {
                "attiva": attiva, "pin": self.pin, "qualita": self.qualita, "lan": lan,
                # l'indirizzo (e il QR) solo quando risponde: un tablet che lo apre prima si ricorda "non esiste"
                "url": self.url if self.pubblicato else "", "locale": f"http://127.0.0.1:{self.porta}",
                "lan_urls": [f"http://{ip}:{self.porta}" for ip in ips] if (attiva and lan) else [],
                "tunnel": self.tunnel_stato, "tunnel_conn": self.tunnel_conn,
                "tunnel_errore": self.tunnel_errore, "protocollo": "http2",
                "ping_ok": self.ping_ok, "ping_ms": self.ping_ms,
                "ping_quando": round(ora - self.ping_quando, 1) if self.ping_quando else None,
                "spettatori": sum(1 for t in self.sessioni.values() if ora - t < 30),
                "video": bool(cat["in_corso"] and os.path.exists(os.path.join(self.dir_video(), "live.m3u8"))),
                "hls": cat.get("hls"),
                "registrazione": bool(cat["in_corso"]),
                "partita": bool(self.payload), "versione": self.versione,
                "overlay_url": f"{self.url}/overlay?k={self.chiave}" if self.url and self.pubblicato else "",
            }
        return res

    def aggiorna(self, payload):
        """La Rilevazione manda lo stato a ogni codice: si ricalcola in un filo a parte, al massimo una volta al secondo."""
        with self.lock:
            self.payload = payload
        self.ricalcola.set()

    # ------------------------------------------------------------ calcolo della vista
    def _calcolatore(self, stop):
        """Un filo per sessione della Panchina (stop = Event di quella sessione, messo da ferma()); i calcoli vanno
        comunque uno alla volta (_calc_lock), perché scrivono tutti cache/panchina/live.dvw."""
        while not stop.is_set():
            if not self.ricalcola.wait(timeout=1.0):
                continue
            if stop.is_set():
                return
            self.ricalcola.clear()
            with self.lock:
                p = self.payload
            if not p:
                continue
            with self._calc_lock:
                if stop.is_set():
                    self.ricalcola.set()                # lo prende il calcolatore della sessione nuova
                    return
                try:
                    vista, tab = self.calcola(p)
                except Exception as e:                   # noqa: BLE001 — la panchina non deve cadere
                    vista, tab = {"errore": str(e)}, None
                with self.lock:
                    self.versione += 1
                    vista["versione"] = self.versione
                    self.vista, self.tabellino = vista, tab
            stop.wait(1.0)

    # ------------------------------------------------------------ tunnel e controllo reale
    def _tunnel(self, exe):
        if exe == "":                       # "" = tunnel non voluto (prove); None = non trovato, si scarica
            self.tunnel_stato = "cloudflared non trovato"
            return
        if not exe:
            # 2026-11-28: sul portatile cloudflared.exe non era mai arrivato (aggiornamento bloccato) e la Panchina
            # restava senza tunnel. Ora si scarica da solo dalla release ufficiale di Cloudflare, firma verificata.
            if getattr(self, "_scarico_cf", False):
                return
            self._scarico_cf = True
            self.tunnel_stato = "download di cloudflared…"

            def scarica():
                try:
                    nuovo = scarica_cloudflared(lambda msg: setattr(self, "tunnel_stato", msg))
                    with self.lock:
                        self.tunnel_exe = nuovo
                        acceso = self.server is not None
                    if acceso:
                        self._tunnel(nuovo)
                except Exception as e:  # noqa: BLE001
                    self.tunnel_stato = f"cloudflared non trovato ({e})"
                    _diario("panchina-cloudflared-download", errore=str(e)[:200])
                finally:
                    self._scarico_cf = False
            threading.Thread(target=scarica, daemon=True).start()
            return
        with self.lock:
            if self._apertura:
                return
            self._apertura = True
            self.tunnel_stato = "in avvio"
        threading.Thread(target=self._apri_tunnel, args=(exe,), daemon=True).start()

    def _file_credenziali(self):
        return os.path.join(self.dir, "tunnel.json")

    def _scarta_credenziali(self):
        """Il prossimo tunnel avrà un indirizzo nuovo (chiamata con self.lock preso)."""
        self.rapido = None
        self.url = ""
        self.pubblicato = False
        try:
            os.remove(self._file_credenziali())
        except OSError:
            pass

    def _credenziali(self):
        """Credenziali del tunnel di questa sessione; se mancano ne chiede uno nuovo a Cloudflare.
        None = Cloudflare non le ha date: si apre il tunnel con --url (indirizzo nuovo a ogni riapertura)."""
        rap = self.rapido
        if rap and os.path.exists(rap["file"]):
            return rap
        f = self._file_credenziali()
        try:                                    # quelle salvate (anche da prima di un riavvio dell'app)
            with open(f, encoding="utf-8") as fh:
                d = json.load(fh)
            host = str(d.get("Hostname") or "")
            if HOST_TUNNEL.match(host) and d.get("TunnelID") and d.get("TunnelSecret") and d.get("AccountTag"):
                rap = {"id": str(d["TunnelID"]), "hostname": host, "file": f}
                with self.lock:
                    self.rapido = rap
                return rap
        except (OSError, ValueError, AttributeError):
            pass
        try:
            req = urllib.request.Request(API_TUNNEL_RAPIDO, data=b"", method="POST",
                                         headers={"User-Agent": "cloudflared", "Content-Type": "application/json"})
            with urllib.request.urlopen(req, timeout=15) as r:
                d = json.load(r)
            res = d.get("result") or {}
            host = str(res.get("hostname") or "")
            if not (HOST_TUNNEL.match(host) and res.get("id") and res.get("secret") and res.get("account_tag")):
                raise ValueError("risposta inattesa da Cloudflare")
            os.makedirs(self.dir, exist_ok=True)
            with open(f, "w", encoding="utf-8") as fh:     # cloudflared ignora il campo Hostname
                json.dump({"AccountTag": res["account_tag"], "TunnelSecret": res["secret"], "TunnelID": res["id"],
                           "Hostname": host}, fh)
            rap = {"id": str(res["id"]), "hostname": host, "file": f}
            with self.lock:
                self.rapido = rap
            _diario("panchina-tunnel-nuovo", indirizzo=host)
            return rap
        except Exception as e:  # noqa: BLE001 — si ripiega sul tunnel con --url
            _diario("panchina-tunnel-credenziali", errore=str(e)[:200])
            return None

    def _apri_tunnel(self, exe):
        try:
            rap = self._credenziali()
            with self.lock:
                if self.server is None:                 # Panchina fermata nel frattempo
                    return
                self._salute_stop = threading.Event()
                url = f"https://{rap['hostname']}" if rap else ""
                if not url or url != self.url:
                    self.pubblicato = False
                self.url = url
                self.tunnel_stato = "riconnessione" if self.pubblicato else "in avvio"
                self.tunnel_conn = 0
                self.tunnel_errore = ""
                self.ping_ok = None
                self.ping_ms = None
                self.ping_falliti = 0
                self.ping_quando = 0.0
                stop_ev = self._salute_stop
                # --protocol http2: usa TCP 443 invece di QUIC/UDP 7844, molto più stabile su hotspot 4G/5G e Wi-Fi da palestra
                cmd = [exe, "tunnel", "--no-autoupdate", "--protocol", "http2", "--url", f"http://127.0.0.1:{self.porta}"]
                if rap:
                    cmd += ["--credentials-file", rap["file"], "run", rap["id"]]
                p = subprocess.Popen(cmd, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE,
                                     stderr=subprocess.STDOUT, creationflags=NO_WINDOW)
                self.tunnel = p
        except Exception as e:  # noqa: BLE001
            self.tunnel_stato = "errore: " + str(e)[:140]
            _diario("panchina-tunnel-avvio", errore=str(e)[:200])
            return
        finally:
            self._apertura = False
        if rap:
            threading.Thread(target=self._salute_tunnel, args=(p, url, stop_ev), daemon=True).start()
        threading.Thread(target=self._leggi_tunnel, args=(p, exe, rap), daemon=True).start()

    def _leggi_tunnel(self, p, exe, rap):
        """Log di cloudflared → stato. Se cloudflared si chiude da solo lo si riapre (stesse credenziali, stesso indirizzo)."""
        salute_avviata = bool(rap)
        registrate = 0
        for riga in iter(p.stdout.readline, b""):
            t = riga.decode("utf-8", "replace").strip()
            if not t:
                continue
            self.tunnel_log.append(t[-240:])
            m = None if rap else URL_TUNNEL.search(t)
            if m and not self.url:
                with self.lock:
                    self.url = m.group(0)
                    self.tunnel_stato = "in pubblicazione"     # il QR si mostra quando l'indirizzo risponde
                    self.pubblicato = False
                if not salute_avviata:
                    salute_avviata = True
                    threading.Thread(target=self._salute_tunnel, args=(p, self.url, self._salute_stop), daemon=True).start()
            elif "Registered tunnel connection" in t:
                registrate += 1
                with self.lock:
                    self.tunnel_conn += 1
                    self.tunnel_errore = ""
                    self.uscite = 0
                    if self.url and self.pubblicato and self.tunnel_stato in ("in avvio", "riconnessione", "non raggiungibile"):
                        self.tunnel_stato = "attivo"
            elif rap and "ERR" in t and CREDENZIALI_RIFIUTATE.search(t):
                # Cloudflare non riconosce più il tunnel: si riapre con un indirizzo nuovo
                with self.lock:
                    if self.rapido is rap:
                        self._scarta_credenziali()
                    self.tunnel_errore = t[-180:]
                _diario("panchina-tunnel-rifiutato", errore=t[-180:])
                p.terminate()
            elif ("Unregistered tunnel connection" in t or "Connection terminated" in t
                  or "Lost connection" in t or "Failed to dial" in t or "ERR " in t):
                sceso_a_zero = False
                with self.lock:
                    if "Unregistered tunnel connection" in t or "Connection terminated" in t:
                        self.tunnel_conn = max(0, self.tunnel_conn - 1)
                    self.tunnel_errore = t[-180:]
                    if not self.url:
                        self.tunnel_stato = "errore: " + t[-140:]
                    elif self.tunnel_conn == 0:
                        self.tunnel_stato = "riconnessione"
                        sceso_a_zero = True
                if sceso_a_zero:
                    _diario("panchina-tunnel-caduto", errore=t[-180:])
        p.wait()
        with self.lock:
            if self.tunnel is not p:                    # fermata o riavviata dall'utente
                return
            self.tunnel_conn = 0
            if not registrate:
                self.uscite += 1
            attesa = RIAPERTURA_ATTESE[min(self.uscite, len(RIAPERTURA_ATTESE) - 1)]
            self.tunnel_stato = "riconnessione"
        _diario("panchina-tunnel-fermo", codice=p.poll(), riapertura_s=attesa)
        self._salute_stop.set()
        time.sleep(attesa)
        with self.lock:
            if self.tunnel is not p or self.server is None:
                return
            self.tunnel = None
            stesso = self.rapido is rap and rap is not None
        _diario("panchina-tunnel-riapertura", stesso_indirizzo=stesso)
        self._tunnel(exe)

    def _salute_tunnel(self, p, url, stop_ev):
        """Verifica periodica dall'esterno (<url>/api/ping): misura la latenza reale del tunnel
        e segnala subito quando Cloudflare risulta aperto sul PC ma i tablet non lo raggiungono."""
        if stop_ev.wait(3.0):
            return
        while not stop_ev.is_set() and self.tunnel is p and p.poll() is None:
            t0 = time.monotonic()
            ok, ms, err = _ping_tunnel(url)
            log_ev, attesa, auto, falliti = None, 15.0, None, 0
            with self.lock:
                if self.tunnel is not p:
                    return
                self.ping_quando = time.time()
                prec = self.tunnel_stato
                if not ok and err == NON_PUBBLICATO and not self.pubblicato:
                    self.tunnel_stato, self.tunnel_errore = "in pubblicazione", ""
                    attesa = 3.0
                elif ok:
                    self.pubblicato = True
                    self.ping_ok, self.ping_ms, self.ping_falliti = True, ms, 0
                    self.tunnel_errore = ""
                    self.tunnel_stato = "lento" if ms >= 1500 else "attivo"
                    if prec in ("riconnessione", "non raggiungibile"):
                        log_ev = ("panchina-tunnel-ripreso", {"ms": ms})
                    elif self.tunnel_stato == "lento" and prec != "lento":
                        log_ev = ("panchina-tunnel-lento", {"ms": ms})
                else:
                    self.ping_ok = False
                    self.ping_falliti += 1
                    self.tunnel_errore = err
                    self.tunnel_stato = "riconnessione" if self.ping_falliti == 1 else "non raggiungibile"
                    if self.ping_falliti == 2:
                        log_ev = ("panchina-tunnel-ko", {"errore": err})
                    # cloudflared vivo ma indirizzo irraggiungibile: riavvio solo con l'indirizzo fisso (credenziali)
                    # e solo se il PC ha Internet (senza, riavviare non serve)
                    if (self.ping_falliti >= AUTORIAVVIO_FALLITI and self.pubblicato and self.rapido is not None
                            and "questo PC" not in (err or "")):
                        auto = self._autoriavvio(time.monotonic())
                    falliti = self.ping_falliti
            if log_ev:
                _diario(log_ev[0], **log_ev[1])
            if auto == "via":
                _diario("panchina-tunnel-autorestart", ping_falliti=falliti, errore=err)
                self.riavvia_tunnel(auto=True)
                return
            if auto == "limite":
                _diario("panchina-tunnel-autorestart-limite", riavvii=AUTORIAVVIO_MAX, finestra_s=AUTORIAVVIO_FINESTRA)
            n = self.stato().get("spettatori", 0)
            if n != getattr(self, "_spett_log", 0):
                _diario("panchina-spettatori", prima=getattr(self, "_spett_log", 0), adesso=n)
                self._spett_log = n
            if stop_ev.wait(3.0 if not self.pubblicato else 15.0):
                return

    def _autoriavvio(self, ora):
        """Con self.lock preso. "via" = riavviare adesso; "limite" = massimo raggiunto (detto una volta); None = aspettare."""
        q = self._autoriavvii
        while q and ora - q[0] > AUTORIAVVIO_FINESTRA:
            q.popleft()
        if q and ora - q[-1] < AUTORIAVVIO_INTERVALLO:
            return None
        if len(q) >= AUTORIAVVIO_MAX:
            if self._autoriavvio_limite:
                return None
            self._autoriavvio_limite = True
            return "limite"
        q.append(ora)
        self._autoriavvio_limite = False
        return "via"

    # ------------------------------------------------------------ server HTTP
    def _handler(self):
        pan = self

        class H(BaseHTTPRequestHandler):
            protocol_version = "HTTP/1.1"

            def setup(self):
                super().setup()
                try:
                    self.request.settimeout(15)
                except OSError:
                    pass

            def log_message(self, *a):
                pass

            def _ip(self):
                # CF-Connecting-IP è affidabile solo quando la connessione locale arriva da cloudflared (127.0.0.1)
                if self.client_address[0] == "127.0.0.1":
                    cf = (self.headers.get("CF-Connecting-IP") or "").strip()
                    if cf:
                        return cf
                return self.client_address[0]

            def _token(self):
                for parte in (self.headers.get("Cookie") or "").split(";"):
                    k, _, v = parte.strip().partition("=")
                    if k == COOKIE:
                        return v
                return ""

            def _ok(self):
                t = self._token()
                ora = time.time()
                with pan.lock:
                    if len(pan.sessioni) > 256:
                        scad = [k for k, v in pan.sessioni.items() if ora - v > 43200]
                        for k in scad:
                            pan.sessioni.pop(k, None)
                    if t and t in pan.sessioni:
                        if ora - pan.sessioni[t] > 43200:
                            pan.sessioni.pop(t, None)
                            return False
                        pan.sessioni[t] = ora
                        return True
                return False

            def _manda(self, code, body, ctype, extra=None, compress=False, cache="no-store"):
                headers = dict(extra or {})
                if compress and len(body) > 512 and "gzip" in (self.headers.get("Accept-Encoding") or ""):
                    body = gzip.compress(body, compresslevel=5)
                    headers["Content-Encoding"] = "gzip"
                    headers["Vary"] = "Accept-Encoding"
                self.send_response(code)
                self.send_header("Content-Type", ctype)
                self.send_header("Content-Length", str(len(body)))
                self.send_header("Cache-Control", cache)
                self.send_header("X-Content-Type-Options", "nosniff")
                self.send_header("Referrer-Policy", "no-referrer")
                for k, v in headers.items():
                    self.send_header(k, v)
                self.end_headers()
                if self.command != "HEAD":
                    try:
                        self.wfile.write(body)
                    except (ConnectionResetError, ConnectionAbortedError, BrokenPipeError, TimeoutError, socket.timeout, OSError):
                        self.close_connection = True

            def _json(self, obj, code=200, extra=None, compress=False):
                self._manda(code, json.dumps(obj, ensure_ascii=False).encode("utf-8"),
                            "application/json; charset=utf-8", extra, compress=compress)

            def _web(self, nome, ctype, cache="no-store"):
                with open(os.path.join(pan.web, nome), "rb") as f:
                    self._manda(200, f.read(), ctype, compress=True, cache=cache)

            def do_GET(self):
                u = self.path.split("?", 1)[0]
                q = self.path.split("?", 1)[1] if "?" in self.path else ""
                try:
                    # senza PIN: solo la pagina (che chiede il PIN) e i suoi asset statici
                    if u in ("/", "/index.html"):
                        return self._web("panchina.html", "text/html; charset=utf-8")
                    if u == "/web/panchina.js":
                        return self._web("panchina.js", "text/javascript; charset=utf-8")
                    if u == "/web/panchina.css":
                        return self._web("panchina.css", "text/css; charset=utf-8")
                    if u == "/web/style.css":
                        return self._web("style.css", "text/css; charset=utf-8")
                    if u == "/web/lib/hls.min.js":
                        return self._web(os.path.join("lib", "hls.min.js"), "text/javascript; charset=utf-8",
                                         cache="public, max-age=86400")
                    if u == "/api/ping":
                        return self._json({"ok": True})
                    if u in ("/overlay", "/api/overlay"):
                        qp = dict(urllib.parse.parse_qsl(q))
                        k = qp.get("k", "")
                        if not (pan.overlay and k and secrets.compare_digest(k, pan.chiave)):
                            return self._json({"errore": "chiave dell'overlay non valida"}, 401)
                        if u == "/overlay":
                            return self._web("overlay.html", "text/html; charset=utf-8")
                        ov = pan.overlay()
                        if qp.get("v") and qp["v"].isdigit() and int(qp["v"]) == ov.get("v"):
                            return self._json({"v": ov["v"], "uguale": True})
                        return self._json(ov, compress=True)
                    if not self._ok():
                        return self._json({"errore": "PIN richiesto"}, 401)
                    if u == "/api/stato":
                        m = re.search(r"(?:^|&)v=(\d+)", q)
                        with pan.lock:
                            v = pan.vista
                        vid = pan.stato()["video"]
                        # secondi della registrazione da cui comincia il video del tablet: i replay usano i tempi
                        # della registrazione, il video conta da quando è partita la sua ricodifica
                        voff = (pan.cattura.stato() or {}).get("live_offset") or 0
                        if v is None:
                            return self._json({"vuota": True, "video": vid, "video_off": voff})
                        if m and int(m.group(1)) == v.get("versione"):
                            return self._json({"uguale": True, "video": vid, "video_off": voff})
                        return self._json({**v, "video": vid, "video_off": voff}, compress=True)
                    if u == "/api/tabellino":
                        with pan.lock:
                            t = pan.tabellino
                        return self._json(t, compress=True) if t else self._json({"errore": "nessuna partita in corso"}, 404)
                    if u == "/tabellino":
                        return self._web("tabellino.html", "text/html; charset=utf-8")
                    for nome, ctype in (("tabellino.js", "text/javascript"), ("tabellino.css", "text/css"), ("comune.js", "text/javascript")):
                        if u == "/web/" + nome:
                            return self._web(nome, ctype + "; charset=utf-8")
                    if u.startswith("/hls/"):
                        nome = u[5:]
                        if not HLS_FILE.match(nome):
                            return self._json({"errore": "non trovato"}, 404)
                        p = os.path.join(pan.dir_video(), nome)
                        try:
                            with open(p, "rb") as f:
                                body = f.read()
                        except FileNotFoundError:             # pezzo tolto (registrazione nuova, cambio di cartella)
                            return self._json({"errore": "non trovato"}, 404)
                        if nome.endswith(".m3u8"):
                            return self._manda(200, body, "application/vnd.apple.mpegurl", compress=True, cache="no-store")
                        return self._manda(200, body, "video/mp2t", compress=False, cache="public, max-age=3600, immutable")
                    return self._json({"errore": "non trovato"}, 404)
                except (OSError, ValueError) as e:
                    return self._json({"errore": str(e)}, 500)

            do_HEAD = do_GET

            def do_POST(self):
                # In HTTP/1.1 Keep-Alive bisogna sempre svuotare il corpo della POST prima di rispondere
                # (es. POST /api/diario dall'iframe Tabellino), altrimenti i byte rimasti sul socket avvelenano
                # la richiesta successiva con HTTP 400!
                try:
                    cl = int(self.headers.get("Content-Length") or 0)
                except ValueError:
                    cl = 0
                if cl < 0 or cl > 65536:
                    self.close_connection = True
                    return self._json({"errore": "richiesta troppo grande"}, 413, {"Connection": "close"})
                raw = self.rfile.read(cl) if cl > 0 else b""
                try:
                    if self.path == "/api/segnala":
                        # il tablet racconta i suoi buchi di connessione quando torna in linea (lato tablet del diario)
                        if not self._ok():
                            return self._json({"errore": "PIN richiesto"}, 401)
                        ip, ora = self._ip(), time.time()
                        with pan.lock:
                            if len(pan.segnala) > 512:
                                for k in [k for k, v in pan.segnala.items() if not v or ora - v[-1] >= 60]:
                                    pan.segnala.pop(k, None)
                            L = [t for t in pan.segnala.get(ip, []) if ora - t < 60]
                            if len(L) >= 20:
                                return self._json({"ok": False}, 429)
                            pan.segnala[ip] = L + [ora]
                        try:
                            evs = json.loads(raw[:16000] or b"[]")
                        except ValueError:
                            evs = []
                        for e in (evs if isinstance(evs, list) else [evs])[:20]:
                            if isinstance(e, dict):
                                campi = {str(k)[:30]: (v if isinstance(v, (int, float, bool)) or v is None else str(v)[:200])
                                         for k, v in list(e.items())[:15] if k not in ("tipo", "t", "fonte", "ip")}
                                _diario("panchina-tablet-" + re.sub(r"[^a-z-]", "", str(e.get("tipo", "evento")))[:30],
                                        fonte="panchina", ip=ip, **campi)
                        return self._json({"ok": True})
                    if self.path != "/api/login":
                        return self._json({"errore": "non trovato"}, 404)
                    ip, ora = self._ip(), time.time()
                    try:
                        dati_in = json.loads(raw[:2000] or b"{}")
                    except ValueError:
                        dati_in = {}
                    pin = str(dati_in.get("pin", "")) if isinstance(dati_in, dict) else ""
                    bloccato_min = 0
                    with pan.lock:
                        if len(pan.errori) > 512:
                            for k in [k for k, v in pan.errori.items() if v[1] <= ora and v[0] == 0]:
                                pan.errori.pop(k, None)
                        e = pan.errori.get(ip)
                        if e and e[1] > ora:
                            bloccato_min = int(e[1] - ora) // 60 + 1
                        else:
                            giusto = bool(pan.pin) and secrets.compare_digest(pin, pan.pin)
                            if not giusto:
                                cur = pan.errori.setdefault(ip, [0, 0.0])
                                cur[0] += 1
                                if cur[0] >= 5:
                                    cur[0], cur[1] = 0, ora + 300
                                    _diario("panchina-blocco-pin", fonte="panchina", ip=ip)
                            else:
                                pan.errori.pop(ip, None)
                                tok = secrets.token_urlsafe(24)
                                pan.sessioni[tok] = ora
                    if bloccato_min:
                        return self._json({"errore": f"Troppi tentativi: accesso bloccato per {bloccato_min} minuti"}, 429)
                    if not giusto:
                        time.sleep(0.6)
                        return self._json({"errore": "PIN sbagliato"}, 403)
                    https = (self.headers.get("X-Forwarded-Proto") == "https") or (
                        self.client_address[0] == "127.0.0.1" and bool(self.headers.get("CF-Connecting-IP")))
                    cookie = f"{COOKIE}={tok}; Path=/; HttpOnly; SameSite=Lax; Max-Age=43200" + ("; Secure" if https else "")
                    return self._json({"ok": True}, 200, {"Set-Cookie": cookie})
                except Exception as exc:  # noqa: BLE001
                    _diario("panchina-post-errore", fonte="panchina", percorso=self.path, errore=f"{type(exc).__name__}: {exc}")
                    return self._json({"errore": "errore interno"}, 500)

        return H


NON_PUBBLICATO = "Indirizzo non ancora pubblicato da Cloudflare (di solito 10-60 s dopo l'avvio)"


def _ping_tunnel(url):
    """(ok, ms, errore) del controllo dall'esterno <url>/api/ping. Un indirizzo trycloudflare appena nato può non
    essere ancora nel DNS quando il PC lo cerca, e Windows ricorda il "non esiste" per minuti: il controllo dava
    "[Errno 11001] getaddrinfo failed" anche con i tablet collegati (l'utente 2026-11-28). In quel caso si passa
    direttamente da Cloudflare: connessione a un suo indirizzo con il nome del tunnel (SNI e Host)."""
    t0 = time.monotonic()
    try:
        req = urllib.request.Request(url + "/api/ping", headers={"User-Agent": "SpikeLabs-Check"})
        with urllib.request.urlopen(req, timeout=6) as r:
            ok = r.status == 200
            r.read(64)
        return ok, int(round((time.monotonic() - t0) * 1000)), ""
    except urllib.error.URLError as e:
        if not isinstance(getattr(e, "reason", None), socket.gaierror):
            return False, None, _errore_leggibile(e)
    except Exception as e:  # noqa: BLE001
        return False, None, _errore_leggibile(e)
    host = urllib.parse.urlparse(url).hostname or ""
    # misurato 2026-11-28: indirizzo nuovo noto al DNS di Cloudflare dopo ~12 s, a quello di Windows dopo ~69 s
    try:
        r = urllib.request.Request(f"https://1.1.1.1/dns-query?name={host}&type=A",
                                   headers={"accept": "application/dns-json", "User-Agent": "SpikeLabs-Check"})
        with urllib.request.urlopen(r, timeout=5) as risp:
            ips = [a["data"] for a in json.load(risp).get("Answer", []) if a.get("type") == 1]
    except Exception:  # noqa: BLE001
        return False, None, "Internet non raggiungibile da questo PC"
    if not ips:
        return False, None, NON_PUBBLICATO
    ip = ips[0]
    t0 = time.monotonic()
    try:
        import ssl
        with socket.create_connection((ip, 443), timeout=6) as so:
            with ssl.create_default_context().wrap_socket(so, server_hostname=host) as ss:
                ss.settimeout(6)
                ss.sendall(f"GET /api/ping HTTP/1.1\r\nHost: {host}\r\nUser-Agent: SpikeLabs-Check\r\n"
                           "Connection: close\r\n\r\n".encode())
                riga = ss.recv(64).split(b"\r\n", 1)[0].decode("ascii", "ignore")
        if " 200 " in riga + " ":
            return True, int(round((time.monotonic() - t0) * 1000)), ""
        return False, None, f"Tunnel raggiungibile ma risposta inattesa ({riga[:40]})"
    except Exception as e:  # noqa: BLE001
        return False, None, _errore_leggibile(e)


def _errore_leggibile(e):
    t = str(getattr(e, "reason", e))
    if "11001" in t or "getaddrinfo" in t or "name resolution" in t or "Name or service not known" in t:
        return "Indirizzo del tunnel non trovato dal DNS (Internet assente o indirizzo appena creato)"
    if "timed out" in t.lower():
        return "Il tunnel non risponde (tempo scaduto): connessione lenta o assente"
    if "10051" in t or "10065" in t or "unreachable" in t.lower():
        return "Rete non raggiungibile: questo PC è senza Internet"
    return t[:160]


CLOUDFLARED_FILE = {"nt": "cloudflared-windows-amd64.exe"}.get(os.name) or (
    "cloudflared-linux-arm64" if platform.machine() in ("aarch64", "arm64") else "cloudflared-linux-amd64")
CLOUDFLARED_URL = "https://github.com/cloudflare/cloudflared/releases/latest/download/" + CLOUDFLARED_FILE
CLOUDFLARED_API = "https://api.github.com/repos/cloudflare/cloudflared/releases/latest"
CLOUDFLARED_NOME = "cloudflared.exe" if os.name == "nt" else "cloudflared"


def scarica_cloudflared(stato=None):
    """Scarica cloudflared (Windows: dv4-studio/bin, Linux: dati di questo PC) dalla release ufficiale e lo controlla prima di usarlo: su Windows la firma
    Authenticode di Cloudflare, su Linux l'impronta SHA-256 pubblicata da GitHub. Restituisce il percorso."""
    dest_dir = os.path.join(os.path.dirname(os.path.abspath(__file__)) if os.name == "nt" else sistema.cartella_locale(), "bin")
    os.makedirs(dest_dir, exist_ok=True)
    dest = os.path.join(dest_dir, CLOUDFLARED_NOME)
    tmp = dest + ".download"
    req = urllib.request.Request(CLOUDFLARED_URL, headers={"User-Agent": "SpikeLabs"})
    try:
        _scarica_in(req, tmp, stato)
    except BaseException:
        try:
            os.remove(tmp)
        except OSError:
            pass
        raise
    _verifica_firma_cf(tmp)
    os.replace(tmp, dest)
    _diario("panchina-cloudflared-scaricato", byte=os.path.getsize(dest))
    return dest


def _scarica_in(req, tmp, stato):
    with urllib.request.urlopen(req, timeout=60) as r, open(tmp, "wb") as f:
        tot = int(r.headers.get("Content-Length") or 0)
        fatto, t0 = 0, 0.0
        while True:
            b = r.read(1 << 18)
            if not b:
                break
            f.write(b)
            fatto += len(b)
            if stato and tot and time.monotonic() - t0 > 0.5:
                t0 = time.monotonic()
                stato(f"download di cloudflared {fatto * 100 // tot}%")


def _verifica_firma_cf(tmp):
    if os.name == "nt":
        qtmp = tmp.replace("'", "''")
        ps = (f"$s = Get-AuthenticodeSignature -LiteralPath '{qtmp}'; "
              "\"$($s.Status)|$($s.SignerCertificate.Subject)\"")
        out = subprocess.run(["powershell", "-NoProfile", "-NonInteractive", "-Command", ps], capture_output=True,
                             text=True, timeout=60, creationflags=NO_WINDOW).stdout.strip()
        if not (out.startswith("Valid|") and "O=Cloudflare" in out):
            os.remove(tmp)
            raise RuntimeError(f"firma di cloudflared non valida: {out[:120]}")
        return
    import hashlib
    try:
        req = urllib.request.Request(CLOUDFLARED_API, headers={"User-Agent": "SpikeLabs"})
        with urllib.request.urlopen(req, timeout=30) as r:
            attesa = next((a.get("digest") or "" for a in json.load(r)["assets"] if a["name"] == CLOUDFLARED_FILE), "")
        with open(tmp, "rb") as f:
            trovata = "sha256:" + hashlib.file_digest(f, "sha256").hexdigest()
    except (OSError, ValueError, KeyError) as e:
        os.remove(tmp)
        raise RuntimeError(f"impronta di cloudflared non verificabile: {e}") from e
    if attesa != trovata:
        os.remove(tmp)
        raise RuntimeError("impronta di cloudflared diversa da quella pubblicata")
    os.chmod(tmp, 0o755)


def cloudflared_exe(here):
    """cloudflared: nella cartella bin/ dell'app, oppure installato nel PC."""
    if os.name != "nt":
        p = os.path.join(sistema.cartella_locale(), "bin", CLOUDFLARED_NOME)
        return p if os.access(p, os.X_OK) else shutil.which("cloudflared") or ""
    for p in (os.path.join(here, "bin", "cloudflared.exe"),
              os.path.join(os.environ.get("ProgramFiles(x86)", r"C:\Program Files (x86)"), "cloudflared", "cloudflared.exe"),
              os.path.join(os.environ.get("ProgramFiles", r"C:\Program Files"), "cloudflared", "cloudflared.exe")):
        if os.path.exists(p):
            return p
    return shutil.which("cloudflared") or ""
