"""Partite da un PC all'altro in rete locale.

Sul PC che ha le partite si accende la condivisione: un secondo server HTTP, separato da quello dell'app, su
0.0.0.0:8790, **in sola lettura** e solo per indirizzi di rete locale (10/8, 172.16/12, 192.168/16, 169.254/16).
Serve un PIN di 6 cifre, creato da solo alla prima accensione e mostrato nella stessa finestra: sull'altro PC si scrive
una volta e resta ricordato (per nome del PC). Cinque PIN errati bloccano quell'indirizzo per 5 minuti. La richiesta del
PIN si può togliere. Senza PIN risponde solo /ciao (nome del PC). Il PIN viaggia in chiaro nella rete locale.
Non scrive niente e non dà accesso ad altri file del PC: solo l'elenco delle stagioni, l'elenco delle partite di
una stagione, i file della cartella di ogni partita (scout, file corretto, stime del motore, registri) e il video
collegato alla partita. Si spegne da Partite → Importa partite → Da un altro PC.

L'altro PC (quello che riceve) cerca i PC con la condivisione accesa provando la porta 8790 su tutta la sua rete
(/24; il broadcast spesso non passa né Wi-Fi né firewall), oppure si scrive l'indirizzo a mano; poi confronta le
partite con le sue e copia quelle scelte nella stessa sottocartella della sua stagione.

Unità di copia = la cartella della partita (scout/<sottocartella>/<partita>/, con .spikelabs dentro), tranne i
video e le copie .bak; il video collegato si copia a parte (a scelta), nella cartella della partita, e la riga
Camera0= dei .dvw copiati si riscrive con il percorso di questo PC. Il confronto usa un'impronta dei file in cui,
per i .dvw, la riga Camera0= non conta (cambia da un PC all'altro).
"""
import hashlib
import ipaddress
import json
import os
import re
import secrets
import socket
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

PORTA = 8790
VIDEO_EXT = (".mp4", ".avi", ".mov", ".mkv", ".m4v", ".mts", ".m2ts", ".ts", ".wmv", ".mpg", ".mpeg")
SALTA_EXT = (".bak", ".tmp", ".part")
LOCALE = os.path.join(os.environ.get("LOCALAPPDATA") or os.path.expanduser("~"), "SpikeLabs")
CONF = os.environ.get("SPIKELABS_CONDIVISIONE") or os.path.join(LOCALE, "condivisione.json")      # variabile solo per le prove
PIN_ERRORI, PIN_BLOCCO_S = 5, 300
PIN_RX = re.compile(r"\d{6}")
REGOLA_FW = "SpikeLabs - Condivisione partite (TCP 8790)"


def privato(ip):
    try:
        a = ipaddress.ip_address(ip.split("%")[0])
    except ValueError:
        return False
    if a.version == 6 and a.ipv4_mapped:
        a = a.ipv4_mapped
    return a.is_private or a.is_link_local or a.is_loopback


# ------------------------------------------------------------------ file di una partita
_impronte = {}


def impronta(p):
    """sha1 del file; per i .dvw senza la riga Camera0= (il video ha un percorso diverso su ogni PC)."""
    st = os.stat(p)
    k = (os.path.normcase(p), st.st_size, st.st_mtime_ns)
    if k in _impronte:
        return _impronte[k]
    h = hashlib.sha1()
    with open(p, "rb") as f:
        if p.lower().endswith(".dvw"):
            for riga in f.read().splitlines():
                if not riga.startswith(b"Camera0="):
                    h.update(riga.rstrip(b"\r") + b"\n")
        else:
            for b in iter(lambda: f.read(1 << 20), b""):
                h.update(b)
    _impronte[k] = h.hexdigest()
    return _impronte[k]


def file_partita(scout, radice, percorsi):
    """File da copiare di una partita, come [(percorso assoluto, relativo a scout/ con "/")]."""
    out = []
    d = os.path.dirname(os.path.abspath(scout))

    def tieni(p):
        n = p.lower()
        return not n.endswith(VIDEO_EXT) and not n.endswith(SALTA_EXT) and not os.path.basename(n).startswith("~")

    if percorsi.in_cartella_partita(scout):
        for cart, sotto, files in os.walk(d):
            sotto[:] = [s for s in sotto if not s.startswith(".spikelabs-")]      # pezzi temporanei dei montaggi
            for f in files:
                p = os.path.join(cart, f)
                if tieni(p):
                    out.append(p)
    else:                                      # partita non ancora nella sua cartella: file con lo stesso nome
        stem = os.path.splitext(os.path.basename(scout))[0]
        for cart in (d, os.path.join(d, percorsi.NASCOSTA)):
            if os.path.isdir(cart):
                for f in os.listdir(cart):
                    p = os.path.join(cart, f)
                    if os.path.isfile(p) and f.startswith(stem) and tieni(p):
                        out.append(p)
    return [(p, os.path.relpath(p, radice).replace(os.sep, "/")) for p in sorted(out)]


def rel_sicuro(radice, rel):
    """Percorso assoluto di `rel` dentro `radice`, o None se esce dalla cartella."""
    if not rel or "\\" in rel or rel.startswith("/") or ":" in rel:
        return None
    p = os.path.abspath(os.path.join(radice, *rel.split("/")))
    r = os.path.abspath(radice)
    return p if p.startswith(r + os.sep) else None


# ------------------------------------------------------------------ server (PC che dà le partite)
class Condivisione:
    """`dati` = funzioni di studio.py: stagioni() → [nomi], partite(stagione) → [dict], radice(stagione) → cartella
    scout/, video(stagione, rel scout) → percorso del video o ""."""

    def __init__(self, dati):
        self.dati = dati
        self.srv = None
        self.lock = threading.Lock()
        self.errore = ""
        self.errori_pin = {}                  # indirizzo → (PIN errati, fine del blocco)
        self.richieste = {}          # ip → ultima richiesta

    def attiva(self):
        with self.lock:
            if self.srv:
                return self.stato()
            try:
                srv = ThreadingHTTPServer(("0.0.0.0", PORTA), self._handler())
            except OSError as e:
                self.errore = f"Porta {PORTA} non disponibile: {e}"
                raise RuntimeError(self.errore) from e
            srv.daemon_threads = True
            self.srv, self.errore = srv, ""
            threading.Thread(target=srv.serve_forever, daemon=True).start()
        if not PIN_RX.fullmatch(str(_leggi_conf().get("pin", ""))):
            nuovo_pin()
        _scrivi_conf({"attiva": True})
        return self.stato()

    def disattiva(self, ricorda=True):
        with self.lock:
            srv, self.srv = self.srv, None
        if srv:
            srv.shutdown()
            srv.server_close()
        if ricorda:
            _scrivi_conf({"attiva": False})
        return self.stato()

    def stato(self):
        adesso = time.time()
        with self.lock:
            collegati = sorted(ip for ip, t in self.richieste.items() if adesso - t < 60)
        return {"attiva": self.srv is not None, "porta": PORTA, "nome": socket.gethostname(),
                "indirizzi": indirizzi(), "errore": self.errore, "collegati": collegati,
                "pin": str(_leggi_conf().get("pin", "")), "richiedi_pin": richiede_pin()}

    def _pin_ok(self, ip, scritto):
        """(codice HTTP, motivo) se la richiesta non passa, None se passa. Il motivo si legge anche dalle versioni di
        SpikeLabs che non conoscono il PIN (lo mostrano come errore HTTP)."""
        if not richiede_pin():
            return None
        adesso, atteso = time.time(), str(_leggi_conf().get("pin", ""))
        with self.lock:
            n, fino = self.errori_pin.get(ip, (0, 0.0))
            if fino > adesso:
                return 429, "Troppi PIN errati - riprovare fra qualche minuto"
            if not scritto:
                return 401, "PIN richiesto - se il campo PIN non compare aggiornare SpikeLabs su questo PC"
            if PIN_RX.fullmatch(atteso) and secrets.compare_digest(scritto.encode(), atteso.encode()):
                self.errori_pin.pop(ip, None)
                return None
            n = 1 if fino else n + 1                       # blocco scaduto: si ricomincia a contare
            self.errori_pin[ip] = (n, adesso + PIN_BLOCCO_S if n >= PIN_ERRORI else 0.0)
            return 401, "PIN errato"

    def _handler(self):
        cond = self

        class H(BaseHTTPRequestHandler):
            protocol_version = "HTTP/1.1"

            def log_message(self, *a):
                pass

            def _json(self, obj, code=200, motivo=None):
                b = json.dumps(obj, ensure_ascii=False).encode("utf-8")
                self.send_response(code, motivo)
                self.send_header("Content-Type", "application/json; charset=utf-8")
                self.send_header("Content-Length", str(len(b)))
                self.end_headers()
                self.wfile.write(b)

            def _file(self, p):
                size = os.path.getsize(p)
                da, a = 0, max(0, size - 1)
                rng = (self.headers.get("Range") or "").strip()
                parziale = False
                if rng:
                    m = re.fullmatch(r"bytes=(\d*)-(\d*)", rng)
                    if not m or (not m.group(1) and not m.group(2)):
                        self.send_response(416)
                        self.send_header("Content-Range", f"bytes */{size}")
                        self.send_header("Content-Length", "0")
                        self.end_headers()
                        return
                    if m.group(1):
                        da = int(m.group(1))
                        a = min(int(m.group(2)), size - 1) if m.group(2) else size - 1
                    else:
                        suf = int(m.group(2))
                        if suf <= 0:
                            self.send_response(416)
                            self.send_header("Content-Range", f"bytes */{size}")
                            self.send_header("Content-Length", "0")
                            self.end_headers()
                            return
                        da = max(0, size - suf)
                        a = size - 1
                    if size == 0 or da < 0 or da >= size or da > a:
                        self.send_response(416)
                        self.send_header("Content-Range", f"bytes */{size}")
                        self.send_header("Content-Length", "0")
                        self.end_headers()
                        return
                    parziale = True
                self.send_response(206 if parziale else 200)
                self.send_header("Content-Type", "application/octet-stream")
                self.send_header("Accept-Ranges", "bytes")
                self.send_header("Content-Length", str(0 if size == 0 else a - da + 1))
                self.send_header("X-Mtime", str(os.path.getmtime(p)))
                if parziale:
                    self.send_header("Content-Range", f"bytes {da}-{a}/{size}")
                self.end_headers()
                if size == 0:
                    return
                with open(p, "rb") as f:
                    f.seek(da)
                    resto = a - da + 1
                    while resto > 0:
                        b = f.read(min(1 << 20, resto))
                        if not b:
                            break
                        self.wfile.write(b)
                        resto -= len(b)

            def do_GET(self):
                ip = self.client_address[0]
                if not privato(ip):
                    return self._json({"errore": "solo rete locale"}, 403)
                with cond.lock:
                    cond.richieste[ip] = time.time()
                u = urllib.parse.urlparse(self.path)
                q = {k: v[0] for k, v in urllib.parse.parse_qs(u.query).items()}
                try:
                    if u.path == "/ciao":
                        return self._json({"app": "SpikeLabs", "nome": socket.gethostname(), "porta": PORTA, "pin": richiede_pin()})
                    no = cond._pin_ok(ip, (self.headers.get("X-SpikeLabs-PIN") or "").strip())
                    if no:
                        return self._json({"errore": no[1], "pin": True}, *no)
                    if u.path == "/stagioni":
                        return self._json({"stagioni": cond.dati["stagioni"]()})
                    st = q.get("stagione", "")
                    if st not in cond.dati["stagioni"]():
                        return self._json({"errore": "stagione non trovata"}, 404)
                    if u.path == "/partite":
                        return self._json({"partite": cond.dati["partite"](st)})
                    radice = cond.dati["radice"](st)
                    if u.path == "/file":
                        p = rel_sicuro(radice, q.get("rel", ""))
                        if not p or not os.path.isfile(p) or p.lower().endswith(VIDEO_EXT + SALTA_EXT):
                            return self._json({"errore": "file non trovato"}, 404)
                        return self._file(p)
                    if u.path == "/video":
                        scout = rel_sicuro(radice, q.get("partita", ""))
                        v = cond.dati["video"](st, scout) if scout and os.path.isfile(scout) else ""
                        if not v or not os.path.isfile(v) or not v.lower().endswith(VIDEO_EXT):
                            return self._json({"errore": "video non trovato"}, 404)
                        return self._file(v)
                    return self._json({"errore": "non trovato"}, 404)
                except (BrokenPipeError, ConnectionResetError, ConnectionAbortedError, TimeoutError):
                    self.close_connection = True
                except Exception as e:                      # noqa: BLE001
                    try:
                        self._json({"errore": str(e)}, 500)
                    except OSError:
                        self.close_connection = True

            def do_POST(self):
                try:
                    n = int(self.headers.get("Content-Length") or 0)
                except ValueError:
                    n = 0
                if n > 0:
                    self.rfile.read(min(n, 65536))
                self.close_connection = True
                self._json({"errore": "sola lettura"}, 405)

        return H


def _leggi_conf():
    try:
        with open(CONF, encoding="utf-8") as f:
            return json.load(f)
    except (OSError, ValueError):
        return {}


def _scrivi_conf(d):
    c = _leggi_conf()
    c.update(d)
    os.makedirs(LOCALE, exist_ok=True)
    with open(CONF + ".tmp", "w", encoding="utf-8") as f:
        json.dump(c, f, ensure_ascii=False, indent=1)
    os.replace(CONF + ".tmp", CONF)


def richiede_pin():
    return bool(_leggi_conf().get("richiedi_pin", True))


def nuovo_pin():
    _scrivi_conf({"pin": f"{secrets.randbelow(10 ** 6):06d}"})


def imposta_richiesta(si):
    _scrivi_conf({"richiedi_pin": bool(si)})


def era_attiva():
    return bool(_leggi_conf().get("attiva"))


def ricorda_pc(ip):
    c = _leggi_conf()
    L = [x for x in c.get("recenti", []) if x != ip]
    _scrivi_conf({"recenti": ([ip] + L)[:8]})


def indirizzi():
    """IPv4 di rete locale di questo PC."""
    out = []
    try:
        for info in socket.getaddrinfo(socket.gethostname(), None, socket.AF_INET):
            ip = info[4][0]
            if privato(ip) and not ip.startswith("127.") and ip not in out:
                out.append(ip)
    except OSError:
        pass
    try:                                       # scheda con la strada verso fuori (anche se il nome non la dà)
        s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        s.connect(("192.0.2.1", 9))
        ip = s.getsockname()[0]
        s.close()
        if privato(ip) and ip not in out:
            out.insert(0, ip)
    except OSError:
        pass
    return out


# ------------------------------------------------------------------ client (PC che riceve)
class PinRichiesto(ValueError):
    """L'altro PC chiede il PIN, o quello mandato non è giusto."""


_nomi = {}                                      # indirizzo → nome del PC (da /ciao): il PIN va solo al PC per cui è stato scritto


def _richiesta(ip, perc, **testate):
    pin = _leggi_conf().get("pin_noti", {}).get(_nomi.get(ip, ""), "")
    return urllib.request.Request(f"http://{ip}:{PORTA}{perc}", headers={**testate, **({"X-SpikeLabs-PIN": pin} if pin else {})})


def _errore_http(e):
    try:
        d = json.loads(e.read().decode("utf-8"))
    except (OSError, ValueError):
        d = {}
    if d.get("pin"):
        return PinRichiesto(d.get("errore") or "PIN richiesto")
    return RuntimeError(d.get("errore") or f"Errore {e.code} dall'altro PC")


def chiedi(ip, perc, timeout=8):
    try:
        with urllib.request.urlopen(_richiesta(ip, perc), timeout=timeout) as r:
            d = json.loads(r.read().decode("utf-8"))
    except urllib.error.HTTPError as e:
        raise _errore_http(e) from e
    if perc == "/ciao" and d.get("nome"):
        _nomi[ip] = str(d["nome"])
    return d


def ricorda_pin(ip, pin):
    """PIN dell'altro PC, ricordato per nome ("" = dimentica)."""
    nome, noti = _nomi.get(ip, ""), dict(_leggi_conf().get("pin_noti", {}))
    if nome:
        noti.pop(nome, None)
        _scrivi_conf({"pin_noti": {**noti, **({nome: pin} if pin else {})}})


def _prova(ip):
    try:
        s = socket.create_connection((ip, PORTA), timeout=0.35)
        s.close()
    except OSError:
        return None
    try:
        d = chiedi(ip, "/ciao", timeout=2)
        if d.get("app") == "SpikeLabs":
            return {"ip": ip, "nome": d.get("nome", ip)}
    except (OSError, ValueError):
        pass
    return None


def cerca():
    """PC con la condivisione accesa: prima quelli usati di recente, poi tutta la /24 di ogni scheda di rete."""
    miei = set(indirizzi())
    cand = list(_leggi_conf().get("recenti", []))
    for ip in miei:
        if ip.startswith("169.254."):
            continue
        rete = ip.rsplit(".", 1)[0]
        cand += [f"{rete}.{i}" for i in range(1, 255)]
    visti, ordinati = set(), []
    for ip in cand:
        if ip not in visti and ip not in miei:
            visti.add(ip)
            ordinati.append(ip)
    with ThreadPoolExecutor(max_workers=96) as ex:
        trovati = [x for x in ex.map(_prova, ordinati) if x]
    return trovati


def scarica(ip, perc, dest, avanza=None, mtime=None):
    """Scarica in `dest` passando da un file .part (ripreso se c'è), poi lo mette al posto giusto."""
    part = dest + ".part"
    da = os.path.getsize(part) if os.path.exists(part) else 0
    req = _richiesta(ip, perc, **({"Range": f"bytes={da}-"} if da else {}))
    try:
        r = urllib.request.urlopen(req, timeout=20)
    except urllib.error.HTTPError as e:
        if e.code == 416 and da:
            os.remove(part)
            return scarica(ip, perc, dest, avanza, mtime)
        raise _errore_http(e) from e
    with r:
        if da and r.status != 206:
            da = 0
        tot = da + int(r.headers.get("Content-Length") or 0)
        mt = mtime if mtime is not None else float(r.headers.get("X-Mtime") or time.time())
        os.makedirs(os.path.dirname(dest), exist_ok=True)
        fatto = da
        with open(part, "ab" if da else "wb") as f:
            while True:
                b = r.read(1 << 20)
                if not b:
                    break
                f.write(b)
                fatto += len(b)
                if avanza:
                    avanza(len(b))
    if tot and os.path.getsize(part) < tot:
        raise RuntimeError("Copia incompleta (collegamento interrotto: riprova, riprende da dove si è fermata)")
    os.replace(part, dest)
    os.utime(dest, (mt, mt))
