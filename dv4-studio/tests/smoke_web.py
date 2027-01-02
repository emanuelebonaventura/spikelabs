"""Smoke test automatico del server SpikeLabs:
  1. HTTP/1.1 Keep-Alive + raffica concorrente (verifica coda socket e stabilità server)
  2. Tutte le API GET principali (200 OK + JSON valido) e gestione 404 pulita
  3. Tutti gli asset locali (<script>/<link>) referenziati dalle pagine HTML
  4. Apertura reale di tutte le 13 pagine in Chrome headless (via CDP): zero eccezioni JS,
     zero risorse /web/* fallite, zero errori HTTP 5xx, DOM renderizzato.

Usa sempre porte effimere (0): non tocca mai un'istanza attiva su 8765 o 8780.
"""
import base64
import concurrent.futures
import http.client
import json
import os
import re
import shutil
import socket
import struct
import subprocess
import sys
import tempfile
import threading
import time
import urllib.request

HERE = os.path.dirname(os.path.abspath(__file__))
STUDIO = os.path.dirname(HERE)
sys.path.insert(0, STUDIO)

_DIARIO_TMP = None
if not os.environ.get("SPIKELABS_DIARIO"):
    _DIARIO_TMP = tempfile.mkdtemp(prefix="sl_smoke_diario_")
    os.environ["SPIKELABS_DIARIO"] = _DIARIO_TMP

import studio  # noqa: E402

NO_WINDOW = subprocess.CREATE_NO_WINDOW if os.name == "nt" else 0

APIS = [
    "/api/ping",
    "/api/home",
    "/api/stagioni",
    "/api/pc",
    "/api/preferenze",
    "/api/impostazioni",
    "/api/tasti",
    "/api/panchina",
    "/api/overlay",
    "/api/modello",
    "/api/motore/elenco",
    "/api/aggiornamenti/stato",
    "/api/diario",
]

PAGES = [
    "/",
    "/analisi",
    "/montaggi",
    "/correzione",
    "/bozza",
    "/motore",
    "/squadre",
    "/combinazioni",
    "/posizioni",
    "/video",
    "/preferenze",
    "/preferenze#aggiornamenti",
    "/overlay?prova",
]


def _free_port():
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


class _CDP:
    def __init__(self, ws_url):
        rest = ws_url[5:]
        host_port, path = rest.split("/", 1)
        host, port = host_port.split(":")
        self.sock = socket.create_connection((host, int(port)), timeout=15)
        key = base64.b64encode(os.urandom(16)).decode()
        self.sock.sendall((
            f"GET /{path} HTTP/1.1\r\nHost: {host_port}\r\nUpgrade: websocket\r\n"
            f"Connection: Upgrade\r\nSec-WebSocket-Key: {key}\r\nSec-WebSocket-Version: 13\r\n\r\n"
        ).encode())
        buf = b""
        while b"\r\n\r\n" not in buf:
            buf += self.sock.recv(4096)
        assert b"101 " in buf.split(b"\r\n", 1)[0]
        self.extra = buf.split(b"\r\n\r\n", 1)[1]
        self.mid = 0
        self.events = []
        self.lock = threading.Lock()
        self.pending = {}
        self.alive = True
        threading.Thread(target=self._reader, daemon=True).start()

    def _recv_exact(self, n):
        out = bytearray()
        if self.extra:
            take = min(n, len(self.extra))
            out += self.extra[:take]
            self.extra = self.extra[take:]
        while len(out) < n:
            chunk = self.sock.recv(n - len(out))
            if not chunk:
                raise EOFError("ws closed")
            out += chunk
        return bytes(out)

    def _send(self, text):
        data = text.encode("utf-8")
        mask = os.urandom(4)
        hdr = bytearray([0x81])
        n = len(data)
        if n < 126:
            hdr.append(0x80 | n)
        elif n < 65536:
            hdr.append(0x80 | 126)
            hdr += struct.pack("!H", n)
        else:
            hdr.append(0x80 | 127)
            hdr += struct.pack("!Q", n)
        hdr += mask
        self.sock.sendall(bytes(hdr) + bytes(b ^ mask[i & 3] for i, b in enumerate(data)))

    def _reader(self):
        try:
            while self.alive:
                h = self._recv_exact(2)
                op, ln, masked = h[0] & 0x0F, h[1] & 0x7F, bool(h[1] & 0x80)
                if ln == 126:
                    ln = struct.unpack("!H", self._recv_exact(2))[0]
                elif ln == 127:
                    ln = struct.unpack("!Q", self._recv_exact(8))[0]
                mask = self._recv_exact(4) if masked else None
                payload = self._recv_exact(ln)
                if mask:
                    payload = bytes(b ^ mask[i & 3] for i, b in enumerate(payload))
                if op == 8:
                    break
                if op == 9:
                    self.sock.sendall(b"\x8a\x00")
                    continue
                if op != 1:
                    continue
                msg = json.loads(payload.decode("utf-8", "replace"))
                if "id" in msg:
                    with self.lock:
                        slot = self.pending.get(msg["id"])
                    if slot:
                        slot["res"] = msg
                        slot["ev"].set()
                else:
                    with self.lock:
                        self.events.append(msg)
        except Exception:
            pass
        finally:
            self.alive = False

    def call(self, method, params=None, timeout=15):
        with self.lock:
            self.mid += 1
            i = self.mid
            slot = {"ev": threading.Event(), "res": None}
            self.pending[i] = slot
        self._send(json.dumps({"id": i, "method": method, "params": params or {}}))
        if not slot["ev"].wait(timeout):
            raise TimeoutError(f"CDP timeout: {method}")
        with self.lock:
            self.pending.pop(i, None)
        res = slot["res"]
        if "error" in res:
            raise RuntimeError(f"CDP error {method}: {res['error']}")
        return res.get("result", {})

    def eval(self, expr):
        r = self.call("Runtime.evaluate", {"expression": expr, "returnByValue": True})
        if "exceptionDetails" in r:
            raise RuntimeError(str(r["exceptionDetails"]))
        return r.get("result", {}).get("value")

    def pop_events(self):
        with self.lock:
            evs = list(self.events)
            self.events.clear()
        return evs

    def close(self):
        self.alive = False
        try:
            self.sock.close()
        except Exception:
            pass


def test_http_and_apis(port):
    # 1. HTTP/1.1 Keep-Alive + 14 GET APIs
    conn = http.client.HTTPConnection("127.0.0.1", port, timeout=10)
    for api in APIS:
        conn.request("GET", api)
        r = conn.getresponse()
        body = r.read()
        assert r.status == 200, f"{api}: HTTP {r.status}"
        assert r.version == 11, f"{api}: atteso HTTP/1.1, avuto {r.version}"
        json.loads(body)

    # 2. 404 pulito per calibrazione/video assente (non 500!)
    conn.request("GET", "/api/calibra/anteprima?chiave=__inesistente__")
    r = conn.getresponse()
    r.read()
    assert r.status == 404, f"/api/calibra/anteprima mancante: atteso 404, avuto {r.status}"

    # 3. Tutte le pagine HTML + asset locali /web/*
    assets = set()
    rx_asset = re.compile(r'(?:src|href)="(/web/[^"?]+)')
    for p in PAGES:
        path = p.split("#", 1)[0]
        conn.request("GET", path)
        r = conn.getresponse()
        html = r.read().decode("utf-8", "replace")
        assert r.status == 200, f"{path}: HTTP {r.status}"
        for m in rx_asset.findall(html):
            assets.add(m)
    for a in sorted(assets):
        conn.request("GET", a)
        r = conn.getresponse()
        r.read()
        assert r.status == 200, f"Asset {a}: HTTP {r.status}"
    conn.close()

    # 4. Raffica concorrente (25 richieste simultanee)
    def one(i):
        c = http.client.HTTPConnection("127.0.0.1", port, timeout=10)
        c.request("GET", "/web/style.css" if i % 2 else "/api/ping")
        resp = c.getresponse()
        resp.read()
        c.close()
        return resp.status

    with concurrent.futures.ThreadPoolExecutor(max_workers=25) as ex:
        codes = list(ex.map(one, range(25)))
    assert all(c == 200 for c in codes), f"Raffica concorrente fallita: {codes}"
    return len(APIS), len(assets)


def test_chrome_pages(port):
    chrome = studio.chrome_exe()
    if not chrome:
        return None
    tmp = tempfile.mkdtemp(prefix="sl_smoke_ch_")
    cdp_port = _free_port()
    proc = None
    cdp = None
    try:
        proc = subprocess.Popen(
            [
                chrome, "--headless=new", "--disable-gpu", "--no-sandbox",
                f"--remote-debugging-port={cdp_port}",
                f"--user-data-dir={tmp}",
                "--window-size=1280,800",
                "about:blank",
            ],
            stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
            creationflags=NO_WINDOW,
        )
        ws_url = None
        for _ in range(40):
            try:
                with urllib.request.urlopen(f"http://127.0.0.1:{cdp_port}/json/list", timeout=1) as r:
                    for t in json.loads(r.read()):
                        if t.get("type") == "page" and t.get("webSocketDebuggerUrl"):
                            ws_url = t["webSocketDebuggerUrl"]
                            break
                if ws_url:
                    break
            except Exception:
                time.sleep(0.2)
        assert ws_url, "Chrome CDP non raggiungibile"
        cdp = _CDP(ws_url)
        cdp.call("Network.enable")
        cdp.call("Runtime.enable")
        cdp.call("Page.enable")

        errori = []
        for p in PAGES:
            cdp.pop_events()
            url = f"http://127.0.0.1:{port}{p}"
            cdp.call("Page.navigate", {"url": url})
            # Attendi readyState === "complete" (fino a 5s) + 0.35s per fetch iniziali
            t0 = time.monotonic()
            while time.monotonic() - t0 < 5.0:
                try:
                    if cdp.eval("document.readyState") == "complete":
                        break
                except Exception:
                    pass
                time.sleep(0.1)
            time.sleep(0.35)

            evs = cdp.pop_events()
            req_urls = {}
            for ev in evs:
                m = ev.get("method", "")
                par = ev.get("params", {})
                if m == "Network.requestWillBeSent":
                    req_urls[par.get("requestId")] = par.get("request", {}).get("url", "")
                elif m == "Network.responseReceived":
                    u = par.get("response", {}).get("url", "")
                    st = par.get("response", {}).get("status", 200)
                    if st >= 500:
                        errori.append(f"{p}: HTTP {st} su {u}")
                    elif st >= 400 and ("/web/" in u or u == url):
                        errori.append(f"{p}: risorsa {st} su {u}")
                elif m == "Network.loadingFailed":
                    if par.get("canceled"):
                        continue
                    u = req_urls.get(par.get("requestId"), "")
                    if "/web/" in u or u == url:
                        errori.append(f"{p}: risorsa fallita ({par.get('errorText')}) su {u}")
                elif m == "Runtime.exceptionThrown":
                    ex = par.get("exceptionDetails", {})
                    desc = (ex.get("exception") or {}).get("description") or ex.get("text") or "JS error"
                    errori.append(f"{p}: {desc.splitlines()[0][:160]}")

            txt_len = cdp.eval("(document.body && document.body.innerText || '').trim().length") or 0
            if txt_len == 0 and not p.startswith("/overlay"):
                errori.append(f"{p}: pagina vuota")

        assert not errori, "Errori browser:\n  " + "\n  ".join(errori[:10])
        return len(PAGES)
    finally:
        if cdp:
            cdp.close()
        if proc and proc.poll() is None:
            proc.terminate()
            try:
                proc.wait(timeout=4)
            except Exception:
                proc.kill()
        shutil.rmtree(tmp, ignore_errors=True)


def main():
    srv = studio._StudioServer(("127.0.0.1", 0), studio.Handler)
    port = srv.server_address[1]
    t = threading.Thread(target=srv.serve_forever, daemon=True)
    t.start()
    try:
        n_api, n_ass = test_http_and_apis(port)
        n_ch = test_chrome_pages(port)
        ch_txt = f"{n_ch}/{len(PAGES)} pagine Chrome OK" if n_ch is not None else "Chrome non trovato (solo HTTP)"
        print(f"OK  smoke_web ({n_api} API, {n_ass} asset, 25 conc., {ch_txt})")
    finally:
        srv.shutdown()
        srv.server_close()
        studio.telefono.TELEFONO.disattiva()     # aperto dalle pagine: altrimenti i suoi ffmpeg restano accesi
        if _DIARIO_TMP:
            shutil.rmtree(_DIARIO_TMP, ignore_errors=True)


if __name__ == "__main__":
    main()
