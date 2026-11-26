"""Telefono Android come telecamera (app SpikeLabs Camera).

Il telefono riprende, codifica in H.264 e manda un flusso SRT al PC, via cavo USB (tethering USB, che
tiene anche la carica) o via Wi-Fi: per SpikeLabs è la stessa cosa, cambia solo l'indirizzo.
Sul telefono non resta niente: la registrazione esiste solo qui (decisione dell'utente 2026-10-24).

Due processi ffmpeg separati, perché il telefono può staccarsi e riattaccarsi a metà partita:

1. RICEVITORE (questo modulo), acceso finché la sorgente Telefono serve: ascolta SRT su 0.0.0.0:9710
   (cifrato con la password del QR), rimanda il flusso così com'è (`-c copy`) in MPEG-TS su
   udp://127.0.0.1:9711 e intanto fa i fotogrammi dell'anteprima. Se il telefono si stacca ffmpeg
   finisce e il ricevitore riparte da solo, in attesa del telefono.
2. REGISTRAZIONE (`video.Cattura`), la stessa delle telecamere USB: legge udp://127.0.0.1:9711.

Tempi dei fotogrammi: l'app mette come PTS il timestamp del sensore della camera (orologio monotono del
telefono, continua anche se l'app si riavvia o il flusso si riattacca) e il ricevitore lo passa così com'è
(`-copyts`). Un buco del flusso è quindi un salto in avanti dei tempi, che la registrazione riempie con
l'ultimo fotogramma (`-fps_mode cfr`): la durata del file resta uguale al tempo passato e i timecode dei
codici non si spostano. I tempi d'arrivo invece no: misurato con un telefono finto a 60 fps, prendere l'ora
d'arrivo (`-use_wallclock_as_timestamps`) perdeva 73 fotogrammi su ~1000 per l'irregolarità dei pacchetti.
Un buco più lungo di `BUCO_MAX` (o un riavvio del telefono, tempi all'indietro) si chiude invece di riempirlo.

Ricerca del PC: con il tethering USB l'indirizzo del PC sulla rete del cavo cambia a ogni collegamento, quindi
quello scritto nel QR non basta. Finché il ricevitore è acceso il PC si annuncia ogni secondo in broadcast UDP
(porta 9712) su ogni sua scheda di rete: `SPIKELABS1 <nome del PC> <porta SRT>`. L'app tiene gli annunci con il
nome del PC del QR, prende l'indirizzo da cui arrivano e preferisce quello della rete del cavo.

Timecode dei codici: un fotogramma arriva sul PC `latenza SRT + codifica + code` dopo che è stato ripreso, e
questo ritardo cambia durante la partita (AQ26 – PAL27 del 24/10: circa 2 s in più nel set 4, con i codici
calcolati dall'arrivo dei fotogrammi più una latenza fissa di 0,7 s). Dall'app 1.2 il ritardo non conta più:
l'app risponde agli annunci con l'ora del suo orologio dei fotogrammi (lo stesso dei PTS), il PC misura
l'andata e ritorno e sa a che ora del PC è stato ripreso ogni fotogramma (`ora_flusso`); la registrazione
legge il PTS del primo fotogramma del file e il timecode di un codice è `ora_flusso() − PTS iniziale`.
"""
import collections
import json
import os
import re
import secrets
import select
import socket
import string
import subprocess
import threading
import time
import urllib.parse
import urllib.request

NO_WINDOW = subprocess.CREATE_NO_WINDOW if os.name == "nt" else 0
ID = "__telefono__"                  # periferica finta nell'elenco delle telecamere
LOCALE = os.path.join(os.environ.get("LOCALAPPDATA") or os.path.expanduser("~"), "SpikeLabs")
CONF = os.path.join(LOCALE, "telefono.json")
PORTA_RELAY = 9711                   # solo su questo PC (127.0.0.1): la registrazione (copia, senza ricodifica)
PORTA_RELAY2 = 9713                  # stessa copia per la diretta della Panchina, ricodificata in un processo a parte
PORTA_ANNUNCIO = 9712               # broadcast UDP con cui il PC si fa trovare dall'app
BUCO_MAX = 600                       # secondi: un buco del flusso fino a 10 minuti resta nel file come tempo
OROLOGIO_FINESTRA = 60.0             # secondi di risposte dell'app su cui si allineano gli orologi
DEF = {"porta": 9710, "chiave": "", "latenza_ms": 200, "riserva": True}
COMANDO_VALIDITA = 60.0             # secondi in cui un comando resta negli annunci (un'app riaperta non lo riprende)
# app prima della 1.2 (senza orologio): latenza fissa misurata col moto g86, cavo e Wi-Fi
COMPENSO_VECCHIA_APP = 0.7


def _chiave():
    """Password SRT (AES-128): 10-79 caratteri; solo lettere e cifre, così entra pulita nel QR."""
    return "".join(secrets.choice(string.ascii_letters + string.digits) for _ in range(20))


def indirizzi():
    """Indirizzi IPv4 di questo PC. Con il tethering USB compare una scheda in più (la rete del cavo):
    si rileggono a ogni richiesta, perché nasce quando si collega il telefono."""
    out = []
    try:
        for x in socket.getaddrinfo(socket.gethostname(), None, socket.AF_INET):
            ip = x[4][0]
            if ip not in out and not ip.startswith(("127.", "169.254.")):
                out.append(ip)
    except OSError:
        pass
    return out


RE_TETHER = re.compile(r"Remote NDIS|RNDIS|UsbNcm", re.I)
SCRIPT_RETE = os.path.join(os.path.dirname(os.path.abspath(__file__)), "rete_telefono.ps1")


def valuta_rete(d):
    """Dai dati di rete_telefono.ps1: c'è il tether, e Internet passa dal cavo invece che dall'altra rete?"""
    schede = d.get("schede") or []
    tether = {s["indice"] for s in schede if RE_TETHER.search(s.get("descrizione") or "")}
    percorsi = d.get("percorsi") or []
    del_cavo = [p["metrica"] for p in percorsi if p["indice"] in tether]
    altri = [p["metrica"] for p in percorsi if p["indice"] not in tether]
    return {"installata": bool(d.get("installata")), "tether": bool(tether),
            "altra_rete": any(s["indice"] not in tether for s in schede),
            "internet_altra": bool(altri),
            "cavo_prioritario": bool(del_cavo) and (not altri or min(del_cavo) <= min(altri))}


# Profili del firewall di Windows: bit della regola (0 = tutti) e categoria della rete collegata
PROFILI_FW = {1: "dominio", 2: "privata", 4: "pubblica"}
CATEGORIA_FW = {"DomainAuthenticated": 1, "Private": 2, "Public": 4}


def valuta_firewall(fw):
    """Il video del telefono entra in ffmpeg sulla porta UDP 9710. La regola di Windows vale per il percorso
    dell'eseguibile: su un altro PC o con un venv nuovo non c'è, e chiudendo la finestra "Consenti accesso"
    Windows crea regole di blocco, che vincono sulle regole che consentono (provato in palestra: pannello fermo
    su "in attesa del telefono")."""
    if not fw or not fw.get("programma"):
        return None
    regole = [r for r in fw.get("regole") or [] if r.get("attiva")]
    attivi = {CATEGORIA_FW.get(x["nome"].replace("Domain", "DomainAuthenticated"), 0): x["attivo"]
              for x in fw.get("profili") or []}

    def copre(r, b):
        return not r.get("profilo") or (r["profilo"] & b)

    aperto, bloccati = {}, []
    for b in PROFILI_FW:
        blocco = any(r["azione"] == "Block" and copre(r, b) for r in regole)
        consente = any(r["azione"] == "Allow" and copre(r, b) for r in regole)
        aperto[b] = attivi.get(b) is False or (consente and not blocco)
        if blocco and attivi.get(b) is not False:
            bloccati.append(PROFILI_FW[b])
    reti = [x for x in fw.get("reti") or [] if x.get("categoria") in CATEGORIA_FW]
    ora = [x for x in reti if not aperto[CATEGORIA_FW[x["categoria"]]]]
    return {"ok": all(aperto.values()), "chiusi": [PROFILI_FW[b] for b in PROFILI_FW if not aperto[b]],
            "bloccati": bloccati, "nostra": any(r.get("nostra") for r in regole),
            "reti_chiuse": [f'{x["scheda"]} ({PROFILI_FW[CATEGORIA_FW[x["categoria"]]]})' for x in ora],
            "programma": fw["programma"], "esiste": bool(fw.get("esiste"))}


def rete_stato(ff=None):
    """Lo stato si rilegge solo quando il pannello del telefono lo chiede: PowerShell impiega circa un secondo.
    Con `ff` (ffmpeg in uso) anche le regole del firewall per quel programma (lettura senza privilegi)."""
    cmd = ["powershell.exe", "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass",
           "-File", SCRIPT_RETE, "-Azione", "stato"]
    if ff:
        cmd += ["-Ffmpeg", os.path.abspath(ff)]
    r = subprocess.run(cmd, capture_output=True, text=True, errors="ignore", creationflags=NO_WINDOW, timeout=20)
    if r.returncode:
        raise RuntimeError("Lettura della rete non riuscita: " + r.stderr.strip()[-200:])
    d = json.loads(r.stdout)
    out = valuta_rete(d)
    out["firewall"] = valuta_firewall(d.get("firewall"))
    return out


def _come_admin(arg):
    """Serve l'amministratore: Windows chiede la conferma all'utente. False se non la concede."""
    import ctypes
    arg = f'-NoProfile -NonInteractive -WindowStyle Hidden -ExecutionPolicy Bypass -File "{SCRIPT_RETE}" ' + arg
    return ctypes.windll.shell32.ShellExecuteW(None, "runas", "powershell.exe", arg, None, 0) > 32


def rete_configura(rimuovi=False):
    return _come_admin("-Azione " + ("rimuovi" if rimuovi else "installa"))


def firewall_configura(ff):
    """Regola in entrata UDP 9710 per l'ffmpeg in uso, su tutti i profili (anche le reti pubbliche delle
    palestre), e regole di blocco dello stesso programma disattivate."""
    if not ff or not os.path.isfile(ff):
        return False
    return _come_admin(f'-Azione firewall -Ffmpeg "{os.path.abspath(ff)}"')


def vicini(ips):
    """Dispositivi nella stessa rete del PC (tabella ARP di Windows, voci dinamiche). In molte reti Wi-Fi il
    broadcast non arriva al telefono (misurato 2026-10-29: 255.255.255.255 e 192.168.1.255 no, invio diretto sì):
    l'annuncio va anche a questi indirizzi finché l'app non risponde."""
    try:
        out = subprocess.run(["arp", "-a"], capture_output=True, text=True, errors="ignore",
                             creationflags=NO_WINDOW, timeout=3).stdout
    except (OSError, subprocess.SubprocessError):
        return []
    reti = {ip.rsplit(".", 1)[0] for ip in ips}
    trovati = []
    for ip, mac in re.findall(r"(\d+\.\d+\.\d+\.\d+)\s+([0-9a-f]{2}(?:-[0-9a-f]{2}){5})", out, re.I):
        if ip.rsplit(".", 1)[0] in reti and ip not in ips and not ip.endswith(".255")                 and not mac.lower().startswith(("ff-ff", "01-00-5e")) and ip not in trovati:
            trovati.append(ip)
    return trovati[:40]


class Telefono:
    def __init__(self):
        self.lock = threading.Lock()
        self.ff = ""
        self.attivo = False
        self.proc = None
        self.giro = None
        self.fotogramma = b""
        self.t_foto = 0.0            # quando è arrivato l'ultimo fotogramma
        self.formato = {}            # {"larghezza", "altezza", "fps", "codec"} letto dal flusso
        self.bitrate = ""
        self.errore = ""
        self.collegamenti = 0        # quante volte il telefono si è collegato da quando è attivo
        self.t_coll = 0.0
        self.conta = None             # (ora, fotogrammi) per misurare la cadenza
        self.log = collections.deque(maxlen=40)   # ultime righe del ricevitore, per capire i problemi
        self.orologio = collections.deque()       # (arrivo, andata e ritorno, ora PC − ora flusso, base) dalle risposte
        # comandi per l'app (1.4), negli annunci come `nome=valore/versione`: l'app applica ogni versione una volta
        # sola, così un cambio fatto sul telefono non viene ripreso ogni mezzo secondo
        self.comando = {}            # nome → (valore, versione = istante in ms)
        self.app = {}                # stato riferito dall'app nelle risposte: fps, scuro, disp, rec, recs, libero, http
        self.t_app = 0.0
        self.ip_app = ""             # indirizzo del telefono da cui arrivano le risposte (server delle registrazioni)
        self.conf = self._leggi()

    # ---- configurazione (di questo PC: il telefono ricorda la password, quindi resta la stessa)
    def _leggi(self):
        c = dict(DEF)
        try:
            with open(CONF, encoding="utf-8") as f:
                c.update(json.load(f))
        except (OSError, ValueError):
            pass
        if not c.get("chiave"):
            c["chiave"] = _chiave()
            self._scrivi(c)
        return c

    def _scrivi(self, c):
        os.makedirs(LOCALE, exist_ok=True)
        tmp = CONF + ".tmp"
        with open(tmp, "w", encoding="utf-8") as f:
            json.dump(c, f, indent=1)
        os.replace(tmp, CONF)

    def imposta(self, **kw):
        with self.lock:
            self.conf.pop("compenso", None)          # tolta il 2026-10-25: ora i tempi vengono dall'orologio
            if kw.get("nuova_chiave"):
                self.conf["chiave"] = _chiave()
            if "riserva" in kw:
                self.conf["riserva"] = bool(kw["riserva"])
            self._scrivi(self.conf)
            riavvia = kw.get("nuova_chiave") and self.proc is not None
        if riavvia:
            self._chiudi_proc()      # il giro lo riapre con la password nuova
        return self.stato()

    # ---- stato
    def collegato(self):
        return self.attivo and time.time() - self.t_foto < 2.5

    def qr(self):
        """Testo del QR letto dall'app: indirizzi del PC (l'app prova quello nella sua rete), porta e password."""
        q = {"h": ",".join(indirizzi()), "p": self.conf["porta"], "k": self.conf["chiave"],
             "l": self.conf["latenza_ms"], "n": socket.gethostname()}
        return "spikelabs-camera://srt?" + "&".join(f"{k}={v}" for k, v in q.items())

    def stato(self):
        s = self._stato()
        s["orologio"] = self.stato_orologio()
        s["app"] = self.stato_app()
        return s

    def _stato(self):
        with self.lock:
            return {"attivo": self.attivo, "collegato": self.collegato(), "formato": dict(self.formato),
                    "bitrate": self.bitrate, "errore": self.errore, "collegamenti": self.collegamenti,
                    "da": round(time.time() - self.t_coll) if self.collegato() and self.t_coll else 0,
                    "porta": self.conf["porta"], "indirizzi": indirizzi(), "qr": self.qr(),
                    "latenza_ms": self.conf["latenza_ms"], "riserva": self.conf.get("riserva", True),
                    "anteprima": bool(self.fotogramma) and time.time() - self.t_foto < 5}

    def fps(self):
        return self.formato.get("fps") or 0

    def comanda(self, fps=None, scuro=None, rec=None, cam=None, zoom=None):
        """Comandi al telefono dal PC: fps (30/60), schermo scuro, registrazione sul telefono (rec: "1" da sola,
        "R" copia di riserva, "0" ferma, "0R" ferma solo la copia di riserva), obiettivo (cam: "P" principale,
        "G" grandangolo) e zoom digitale (1-4, app 1.6). Valgono dal prossimo annuncio."""
        v = int(time.time() * 1000)
        with self.lock:
            if fps is not None:
                self.comando["fps"] = (str(int(fps)), v)
            if cam is not None:
                self.comando["cam"] = (str(cam), v)
            if zoom is not None:
                self.comando["zoom"] = (f"{float(zoom):.2f}", v)
            if scuro is not None:
                self.comando["scuro"] = ("1" if scuro else "0", v)
            if rec is not None:
                self.comando["rec"] = (str(rec), v)
        return self.stato()

    # ---- copia di riserva sul telefono durante le registrazioni del PC
    def riserva_avvia(self):
        if self.conf.get("riserva", True) and self.stato_app():
            self.comanda(rec="R")

    def riserva_ferma(self):
        self.comanda(rec="0R")

    # ---- registrazioni sul telefono (server HTTP dell'app 1.4)
    def _url(self, perc):
        with self.lock:
            ip, app, k = self.ip_app, dict(self.app), self.conf["chiave"]
        if not ip or not app.get("http"):
            raise RuntimeError("Telefono non collegato o app precedente alla 1.4")
        sep = "&" if "?" in perc else "?"
        return f"http://{ip}:{app['http']}{perc}{sep}k={urllib.parse.quote(k)}"

    def registrazioni(self):
        with urllib.request.urlopen(self._url("/elenco"), timeout=5) as r:
            return json.loads(r.read().decode("utf-8"))

    def elimina_registrazione(self, nome):
        with urllib.request.urlopen(self._url("/elimina/" + urllib.parse.quote(nome)), timeout=5) as r:
            return json.loads(r.read().decode("utf-8"))

    def scarica(self, nome, dest, avanza=None):
        """Scarica una registrazione (.ts) in `dest`, riprendendo da dove era arrivato se il file c'è già."""
        da = os.path.getsize(dest) if os.path.exists(dest) else 0
        req = urllib.request.Request(self._url("/file/" + urllib.parse.quote(nome)),
                                     headers={"Range": f"bytes={da}-"} if da else {})
        with urllib.request.urlopen(req, timeout=15) as r:
            if da and r.status != 206:
                da = 0
            tot = da + int(r.headers.get("Content-Length") or 0)
            with open(dest, "ab" if da else "wb") as f:
                fatto = da
                while True:
                    b = r.read(1 << 20)
                    if not b:
                        break
                    f.write(b)
                    fatto += len(b)
                    if avanza:
                        avanza(fatto, tot)
        if tot and os.path.getsize(dest) < tot:
            raise RuntimeError("Scaricamento incompleto")

    def stato_app(self):
        """Stato del telefono riferito dall'app (dalla 1.3; None con un'app precedente o senza risposte da 3 s)."""
        with self.lock:
            return dict(self.app) if self.app and time.time() - self.t_app < 3 else None

    # ---- ricevitore
    def attiva(self, ff):
        with self.lock:
            self.ff = ff
            self.attivo = True
            if not (self.giro and self.giro.is_alive()):
                self.errore = ""
                self.giro = threading.Thread(target=self._giro, daemon=True)
                self.giro.start()
                threading.Thread(target=self._annuncia, daemon=True).start()
        return self.stato()

    def disattiva(self):
        with self.lock:
            self.attivo = False
        self._chiudi_proc()
        with self.lock:
            self.fotogramma, self.formato, self.bitrate = b"", {}, ""
        return self.stato()

    def _chiudi_proc(self):
        with self.lock:
            p = self.proc
        if p is not None and p.poll() is None:
            p.terminate()
            try:
                p.wait(timeout=3)
            except subprocess.TimeoutExpired:
                p.kill()

    def _giro(self):
        while True:
            with self.lock:
                if not self.attivo:
                    return
                ff, c = self.ff, dict(self.conf)
            url = (f"srt://0.0.0.0:{c['porta']}?mode=listener&transtype=live&pbkeylen=16"
                   f"&passphrase={c['chiave']}&latency={int(c['latenza_ms']) * 1000}"
                   # telefono staccato riconosciuto in 1,5 s (di serie 5): prima il ricevitore non accetta il ricollegamento
                   "&peer_idle_timeout=1500000")
            cmd = [ff, "-hide_banner", "-nostdin", "-stats_period", "0.5",
                   # analisi breve del flusso: il collegamento risulta in circa 1 s invece di 5
                   "-probesize", "500000", "-analyzeduration", "1000000", "-i", url,
                   # -muxdelay 0: senza, il muxer MPEG-TS sposta tutti i tempi di 0,7 s (misurato 2026-10-25)
                   # e il PTS iniziale letto dalla registrazione non sarebbe più quello del telefono
                   "-map", "0:v:0", "-c", "copy", "-copyts", "-muxdelay", "0", "-muxpreload", "0",
                   "-f", "mpegts", f"udp://127.0.0.1:{PORTA_RELAY}?pkt_size=1316",
                   "-map", "0:v:0", "-c", "copy", "-copyts", "-muxdelay", "0", "-muxpreload", "0",
                   "-f", "mpegts", f"udp://127.0.0.1:{PORTA_RELAY2}?pkt_size=1316",
                   "-map", "0:v:0", "-vf", "fps=12,scale=960:-2", "-q:v", "6", "-f", "mjpeg", "pipe:1"]
            try:
                p = subprocess.Popen(cmd, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                                     creationflags=NO_WINDOW, bufsize=0)
            except OSError as e:
                with self.lock:
                    self.errore, self.attivo = f"ricevitore non avviato: {e}", False
                return
            with self.lock:
                self.proc = p
                self.formato = {}            # si rilegge dal nuovo flusso (il telefono può aver cambiato fps)
                self.conta = None
            threading.Thread(target=self._leggi_foto, args=(p,), daemon=True).start()
            self._leggi_stato(p)
            p.wait()
            with self.lock:
                self.proc = None
                self.bitrate = ""
            time.sleep(0.5)          # il telefono si è staccato (o la porta è occupata): si riascolta

    def _annuncia(self):
        """Ogni mezzo secondo, da ogni indirizzo del PC (anche la rete del cavo, appena compare). L'annuncio ha
        un numero progressivo: l'app 1.2 risponde subito, allo stesso socket, con l'ora del suo orologio dei
        fotogrammi (vedi `ora_flusso`). Le risposte a un broadcast passano il firewall di Windows senza regole."""
        socks, seq, inviati = {}, 0, {}
        diretti, t_diretti = [], 0.0
        telefoni = {}            # indirizzo → ultima risposta: l'annuncio va anche lì direttamente
        try:
            while True:
                with self.lock:
                    if not self.attivo:
                        return
                    porta = self.conf["porta"]
                    c = {k: x for k, x in self.comando.items() if time.time() * 1000 - x[1] < COMANDO_VALIDITA * 1000}
                ips = indirizzi()
                with self.lock:
                    risponde = bool(self.orologio) and time.time() - self.orologio[-1][0] < 5
                for d in [d for d, t in telefoni.items() if time.time() - t > 30]:
                    telefoni.pop(d)
                if risponde:
                    diretti = list(telefoni)
                elif time.time() - t_diretti > 10:
                    diretti, t_diretti = list(dict.fromkeys(list(telefoni) + vicini(ips))), time.time()
                for ip in list(socks):
                    if ip not in ips:
                        socks.pop(ip).close()
                seq += 1
                msg = f"SPIKELABS1 {socket.gethostname()} {porta} {seq}" + "".join(
                    f" {k}={val}/{ver}" for k, (val, ver) in c.items())
                msg = msg.encode()
                for ip in ips:
                    try:
                        so = socks.get(ip)
                        if so is None:
                            so = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
                            so.setsockopt(socket.SOL_SOCKET, socket.SO_BROADCAST, 1)
                            so.bind((ip, 0))
                            so.setblocking(False)
                            socks[ip] = so
                        so.sendto(msg, ("255.255.255.255", PORTA_ANNUNCIO))
                        rete = ip.rsplit(".", 1)[0] + "."
                        for d in diretti:
                            if d.startswith(rete):
                                so.sendto(msg, (d, PORTA_ANNUNCIO))
                    except OSError:
                        socks.pop(ip, None)
                inviati[seq] = time.time()
                inviati.pop(seq - 20, None)
                fine = time.time() + 0.5
                while socks and time.time() < fine:
                    pronti, _, _ = select.select(list(socks.values()), [], [], max(0.0, fine - time.time()))
                    for so in pronti:
                        try:
                            dati, da = so.recvfrom(256)
                        except OSError:
                            continue
                        if self._risposta(dati, inviati, time.time()):
                            telefoni[da[0]] = time.time()
                            with self.lock:
                                self.ip_app = da[0]
                if not socks:
                    time.sleep(0.5)
        finally:
            for so in socks.values():
                so.close()

    def _risposta(self, dati, inviati, arrivo):
        """`SPIKELABS-T <seq> <base> <ts_us> [fps=60 scuro=1 disp=30,60]`: ts_us = ora dell'orologio dei fotogrammi
        del telefono quando ha risposto, già nella scala dei PTS del flusso (secondi × 10⁶); base cambia se il
        telefono riparte da zero. Dall'app 1.3 seguono le impostazioni attuali del telefono."""
        parti = dati.decode("ascii", "ignore").split()
        if len(parti) < 4 or parti[0] != "SPIKELABS-T":
            return False
        extra = dict(x.split("=", 1) for x in parti[4:] if "=" in x)
        if extra:
            try:
                app = {"fps": int(extra.get("fps") or 0), "scuro": extra.get("scuro") == "1",
                       "spento": extra.get("schermo") == "0", "rec": extra.get("rec") or "",
                       "recs": int(extra.get("recs") or 0), "libero": float(extra.get("libero") or 0),
                       "http": int(extra.get("http") or 0), "recerr": extra.get("recerr") == "1",
                       "disp": [int(x) for x in (extra.get("disp") or "").split(",") if x.isdigit()],
                       # app 1.6: obiettivo (P/G), obiettivi disponibili, zoom attuale e massimo
                       "cam": extra.get("cam") or "", "cams": [x for x in (extra.get("cams") or "").split(",") if x],
                       "zoom": float(extra.get("zoom") or 1), "zmax": float(extra.get("zmax") or 1)}
            except ValueError:
                app = None
            if app:
                with self.lock:
                    self.app, self.t_app = app, arrivo
        try:
            seq, base, ts = int(parti[1]), parti[2], int(parti[3]) / 1e6
        except ValueError:
            return False
        invio = inviati.get(seq)
        if invio is None:
            return True
        rtt = arrivo - invio
        with self.lock:
            if self.orologio and self.orologio[-1][3] != base:
                self.orologio.clear()          # orologio del telefono ripartito: le misure di prima non valgono
            # il telefono ha letto l'orologio a metà fra invio e arrivo, a meno di rtt/2
            self.orologio.append((arrivo, rtt, (invio + arrivo) / 2 - ts, base))
            while self.orologio and self.orologio[0][0] < arrivo - OROLOGIO_FINESTRA:
                self.orologio.popleft()
        return True

    def ora_flusso(self):
        """Ora attuale del PC espressa nella scala dei PTS del flusso del telefono (secondi), o None se l'app non
        risponde agli annunci (versione prima della 1.2) o non risponde da più di 10 s. Si usano le misure con
        l'andata e ritorno più breve (cavo: pochi millesimi), quindi l'errore è al massimo qualche millesimo."""
        with self.lock:
            m = list(self.orologio)
        if not m or time.time() - m[-1][0] > 10:
            return None
        rtt_min = min(x[1] for x in m)
        buone = sorted(x[2] for x in m if x[1] <= rtt_min + 0.004)
        return time.time() - buone[len(buone) // 2]

    def base_orologio(self):
        """Base dell'orologio del telefono (cambia se riparte da zero): serve ad allineare la copia di riserva."""
        with self.lock:
            return self.orologio[-1][3] if self.orologio else None

    def stato_orologio(self):
        with self.lock:
            m = list(self.orologio)
        if not m or time.time() - m[-1][0] > 10:
            return {"ok": False}
        return {"ok": True, "rtt_ms": round(min(x[1] for x in m) * 1000, 1), "misure": len(m)}

    def _leggi_foto(self, p):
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
                        if time.time() - self.t_foto > 2.5:
                            self.collegamenti += 1
                            self.t_coll = time.time()
                        self.fotogramma, self.t_foto = buf[a:b + 2], time.time()
                    buf = buf[b + 2:]
                if len(buf) > 4 << 20:
                    buf = b""
        except (OSError, ValueError):
            pass

    def _leggi_stato(self, p):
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

    def _riga(self, r):
        with self.lock:
            if not r.startswith("frame="):
                self.log.append(time.strftime("%H:%M:%S ") + r[:200])
            # a 60 fps ffmpeg scrive spesso solo la cadenza stimata ("59 tbr", senza "fps"): vale anche quella
            m = re.search(r"Stream #0:\d+.*?Video: (\w+).*?, (\d{2,5})x(\d{2,5}).*?([\d.]+) (?:fps|tbr)", r)
            if m and "Input" not in r and "->" not in r:
                f = float(m.group(4))
                self.formato = {"codec": m.group(1), "larghezza": int(m.group(2)), "altezza": int(m.group(3)),
                                "fps": 60 if 45 <= f <= 65 else 30}   # valori strani: 30 finché non si misura
                self.errore = ""
            # cadenza vera = fotogrammi arrivati in 2 s (la stima di ffmpeg non basta: col moto g86 a 30 fps
            # diceva "120 tbr", a 60 "59 tbr"); prevale su quella letta dall'intestazione del flusso
            n = re.match(r"frame=\s*(\d+)", r)
            if n:
                ora, cont = time.time(), int(n.group(1))
                if not self.conta or cont < self.conta[1]:
                    self.conta = (ora, cont)
                elif ora - self.conta[0] >= 2 and self.formato:
                    f = (cont - self.conta[1]) / (ora - self.conta[0])
                    if f > 5:
                        self.formato["fps"] = 60 if f >= 45 else 30
                    self.conta = (ora, cont)
            b = re.search(r"bitrate=\s*([\d.]+\w+bits/s)", r)
            if b and r.startswith(("frame=", "size=")):
                self.bitrate = b.group(1)
            if "Address already in use" in r or "bind" in r.lower() and "fail" in r.lower():
                self.errore = f"porta {self.conf['porta']} già in uso"


TELEFONO = Telefono()
