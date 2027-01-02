"""Foglio Gara: le immagini delle analisi salvate incollate nel file Excel dell'utente.

Richiesta dell'utente 2026-11-12: "attualmente io faccio gli screen alle esportazioni e li copio nel mio excel di
analisi [...] voglio automatizzare il processo di copia" e "a me serve solo copiare le immagini [...] dire cosa va e
dove va". Il file Excel resta suo: si cambiano solo le immagini nei riquadri indicati.

Come:
1. la pagina Analisi in "modo foglio" (/analisi?fg=<token>) applica ogni analisi salvata ai file scelti, con la
   squadra (e il giocatore, per i coni) del riquadro, e la disegna con l'aspetto della stampa (fondo bianco);
2. Chrome senza finestra (DevTools Protocol) fotografa ogni riquadro (cattura());
3. Excel stesso (COM, foglio_gara.ps1) toglie le immagini vecchie nell'area e mette le nuove, adattate all'area.
"""
import base64
import json
import os
import re
import secrets
import shutil
import socket
import struct
import subprocess
import tempfile
import threading
import time
import urllib.request
import zipfile

QUI = os.path.dirname(os.path.abspath(__file__))
PORTA = 8765                                 # la imposta studio.main()
SPEC = {}                                    # token → cosa disegnare (letto dalla pagina)
STATO = {"stato": "fermo", "messaggio": "", "errore": "", "risultato": None}
_LOCK = threading.Lock()


# ------------------------------------------------------------------ file Excel: schede e immagini già presenti
def _col(n):
    s = ""
    n += 1
    while n:
        n, r = divmod(n - 1, 26)
        s = chr(65 + r) + s
    return s


def schede(path):
    """Nomi delle schede e, per ognuna, le aree delle immagini già incollate (es. A6:X20), per proporre i riquadri."""
    if not path or not os.path.isfile(path):
        raise FileNotFoundError(f"File Excel non trovato: {path}")
    with zipfile.ZipFile(path) as z:
        n = set(z.namelist())
        ss = []
        if "xl/sharedStrings.xml" in n:
            for si in re.findall(r"<si>(.*?)</si>", z.read("xl/sharedStrings.xml").decode("utf-8", "replace"), re.S):
                ss.append(re.sub(r"<[^>]+>", "", si))
        wb = z.read("xl/workbook.xml").decode("utf-8", "replace")
        rels = z.read("xl/_rels/workbook.xml.rels").decode("utf-8", "replace")
        out = []
        for nome, rid in re.findall(r'<sheet [^>]*?name="([^"]+)"[^>]*?r:id="([^"]+)"', wb):
            nome = (nome.replace("&amp;", "&").replace("&apos;", "'").replace("&quot;", '"').replace("&lt;", "<").replace("&gt;", ">"))
            t = re.search(r'<Relationship [^>]*Id="%s"[^>]*Target="([^"]+)"' % re.escape(rid), rels) or \
                re.search(r'<Relationship [^>]*Target="([^"]+)"[^>]*Id="%s"' % re.escape(rid), rels)
            aree, testo, righe, ultima = [], [], {}, 0
            if t:
                sh = "xl/" + t.group(1).replace("/xl/", "").lstrip("/")
                if sh in n:                    # testi delle prime righe (intestazione: es. "11 DIPASQUALE")
                    xml = z.read(sh).decode("utf-8", "replace")
                    dm = re.search(r'<dimension ref="[A-Z]+\d+:[A-Z]+(\d+)"', xml)
                    ultima = int(dm.group(1)) if dm else 0
                    for rr, attr, dentro in re.findall(r'<c r="[A-Z]+(\d+)"([^>]*?)(?:/>|>(.*?)</c>)', xml, re.S):
                        tipo = (re.search(r'\bt="(\w+)"', attr) or [None, ""])[1]
                        v = (re.search(r"<v>([^<]*)</v>", dentro or "") or [None, ""])[1]
                        if tipo == "inlineStr":
                            v = re.sub(r"<[^>]+>", "", dentro or "")
                        val = ss[int(v)] if tipo == "s" and v.isdigit() and int(v) < len(ss) else v
                        val = val.replace("&amp;", "&").replace("&apos;", "'").replace("&quot;", '"').replace("&lt;", "<").replace("&gt;", ">")
                        if int(rr) <= 8:
                            testo.append(val)
                        if int(rr) <= 200 and val.strip():           # testi per riga: intestazioni sopra i riquadri
                            righe[int(rr)] = (righe.get(int(rr), "") + "  " + val).strip()
                srel = sh.replace("worksheets/", "worksheets/_rels/") + ".rels"
                if srel in n:
                    d = re.search(r'Target="\.\./drawings/(drawing\d+\.xml)"', z.read(srel).decode("utf-8", "replace"))
                    if d and "xl/drawings/" + d.group(1) in n:
                        s = z.read("xl/drawings/" + d.group(1)).decode("utf-8", "replace")
                        for blk in re.findall(r"<xdr:twoCellAnchor.*?</xdr:twoCellAnchor>", s, re.S):
                            if "<xdr:pic>" not in blk:
                                continue
                            fr = re.search(r"<xdr:from><xdr:col>(\d+)</xdr:col>.*?<xdr:row>(\d+)</xdr:row>", blk, re.S)
                            to = re.search(r"<xdr:to><xdr:col>(\d+)</xdr:col>.*?<xdr:row>(\d+)</xdr:row>", blk, re.S)
                            if fr and to:
                                c0, r0, c1, r1 = int(fr.group(1)), int(fr.group(2)), int(to.group(1)), int(to.group(2))
                                if (c1 - c0) >= 4 and (r1 - r0) >= 4:             # il logo e le icone piccole no
                                    aree.append(f"{_col(c0)}{r0 + 1}:{_col(c1)}{r1 + 1}")
            aree.sort(key=lambda a: (int(re.sub(r"[A-Z]+", "", a.split(":")[0])), a))   # dall'alto in basso
            out.append({"nome": nome, "immagini": aree, "testo": " · ".join(x for x in testo if x), "righe": righe, "ultima": ultima})
        return out


# ------------------------------------------------------------------ Chrome senza finestra (DevTools Protocol)
class _WS:
    """Client WebSocket minimo (RFC 6455) per il DevTools Protocol: testo, frammenti, ping."""

    def __init__(self, url):
        m = re.match(r"ws://([^:/]+):(\d+)(/.*)", url)
        self.s = socket.create_connection((m.group(1), int(m.group(2))), timeout=60)
        key = base64.b64encode(os.urandom(16)).decode()
        self.s.sendall((f"GET {m.group(3)} HTTP/1.1\r\nHost: {m.group(1)}:{m.group(2)}\r\nUpgrade: websocket\r\n"
                        f"Connection: Upgrade\r\nSec-WebSocket-Key: {key}\r\nSec-WebSocket-Version: 13\r\n\r\n").encode())
        h = b""
        while b"\r\n\r\n" not in h:
            c = self.s.recv(1)
            if not c:
                raise OSError("DevTools: connessione chiusa")
            h += c
        if b" 101 " not in h.split(b"\r\n")[0]:
            raise OSError("DevTools: handshake rifiutato")
        self.n = 0

    def _leggi(self, k):
        b = b""
        while len(b) < k:
            c = self.s.recv(k - len(b))
            if not c:
                raise OSError("DevTools: connessione chiusa")
            b += c
        return b

    def _manda(self, op, dati):
        mk = os.urandom(4)
        L = len(dati)
        h = bytes([0x80 | op])
        h += bytes([0x80 | L]) if L < 126 else (bytes([0x80 | 126]) + struct.pack(">H", L) if L < 65536 else bytes([0x80 | 127]) + struct.pack(">Q", L))
        self.s.sendall(h + mk + bytes(b ^ mk[i % 4] for i, b in enumerate(dati)))

    def ricevi(self):
        msg = b""
        while True:
            b0, b1 = self._leggi(2)
            op, L = b0 & 0x0F, b1 & 0x7F
            if L == 126:
                L = struct.unpack(">H", self._leggi(2))[0]
            elif L == 127:
                L = struct.unpack(">Q", self._leggi(8))[0]
            mk = self._leggi(4) if b1 & 0x80 else None
            p = self._leggi(L)
            if mk:
                p = bytes(b ^ mk[i % 4] for i, b in enumerate(p))
            if op == 9:
                self._manda(10, p)
                continue
            if op == 8:
                raise OSError("DevTools: chiuso")
            msg += p
            if b0 & 0x80:
                return json.loads(msg.decode("utf-8"))

    def cmd(self, metodo, **params):
        self.n += 1
        self._manda(1, json.dumps({"id": self.n, "method": metodo, "params": params}).encode())
        while True:
            r = self.ricevi()
            if r.get("id") == self.n:
                if "error" in r:
                    raise OSError(f"DevTools {metodo}: {r['error'].get('message')}")
                return r.get("result", {})


CHROME = None                                # studio.chrome_exe (lo stesso Chrome della finestra dell'app)


def chrome_exe():
    return CHROME() if CHROME else shutil.which("chrome")


def cattura(token, cartella, avanza=lambda m: None, larghezza=1240):
    """Apre /analisi?fg=token in Chrome senza finestra, aspetta che la pagina abbia disegnato i riquadri e salva un PNG
    per riquadro in `cartella`. Ritorna {id: (png, larghezza, altezza)}."""
    exe = chrome_exe()
    if not exe:
        raise RuntimeError("Chrome non trovato: serve per creare le immagini")
    prof = tempfile.mkdtemp(prefix="spikelabs-fg-")
    p = subprocess.Popen([exe, "--headless=new", "--remote-debugging-port=0", f"--user-data-dir={prof}", "--no-first-run",
                          "--no-default-browser-check", "--disable-extensions", "--hide-scrollbars", "--mute-audio", "about:blank"],
                         stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
    try:
        porta = None
        for _ in range(150):
            f = os.path.join(prof, "DevToolsActivePort")
            if os.path.exists(f):
                with open(f) as fh:
                    r = fh.read().split()
                if r:
                    porta = int(r[0])
                    break
            time.sleep(0.1)
        if not porta:
            raise RuntimeError("Chrome senza finestra non si è avviato")
        pagine = json.loads(urllib.request.urlopen(f"http://127.0.0.1:{porta}/json/list", timeout=10).read())
        ws = _WS(next(x for x in pagine if x.get("type") == "page")["webSocketDebuggerUrl"])
        ws.cmd("Emulation.setDeviceMetricsOverride", width=larghezza + 40, height=1000, deviceScaleFactor=2, mobile=False)
        ws.cmd("Page.enable")
        ws.cmd("Page.navigate", url=f"http://127.0.0.1:{PORTA}/analisi?fg={token}")
        avanza("disegno delle analisi")
        fine = time.time() + 180
        stato = None
        while time.time() < fine:
            time.sleep(0.5)
            r = ws.cmd("Runtime.evaluate", expression="window.__fg ? JSON.stringify(window.__fg) : ''", returnByValue=True)
            v = (r.get("result") or {}).get("value") or ""
            if v:
                stato = json.loads(v)
                if stato.get("errore"):
                    raise RuntimeError(stato["errore"])
                if stato.get("fatto"):
                    break
                if stato.get("msg"):
                    avanza(stato["msg"])
        if not stato or not stato.get("fatto"):
            raise RuntimeError("Le analisi non sono state disegnate entro 3 minuti")
        out = {}
        for b in stato["box"]:
            r = ws.cmd("Page.captureScreenshot", format="png", captureBeyondViewport=True,
                       clip={"x": b["x"], "y": b["y"], "width": b["w"], "height": b["h"], "scale": 1})
            f = os.path.join(cartella, f"{b['id']}.png")
            with open(f, "wb") as fh:
                fh.write(base64.b64decode(r["data"]))
            out[b["id"]] = (f, b["w"], b["h"], bool(b.get("vuoto")))
        return out
    finally:
        try:
            p.kill()
            p.wait(5)
        except Exception:  # noqa: BLE001
            pass
        shutil.rmtree(prof, ignore_errors=True)


# ------------------------------------------------------------------ Excel (COM)
def misura(xlsx, posti):
    """Larghezza e altezza (punti) delle aree in Excel, per disegnare le immagini con le stesse proporzioni."""
    return _excel(xlsx, posti, True)["misure"]


def incolla(xlsx, posti):
    return _excel(xlsx, posti, False)


def _excel(xlsx, posti, solo_misure):
    """posti: [{scheda, area, png, w, h}]. Usa Excel: il file aperto in Excel si aggiorna lì (senza salvare),
    se no si apre, si cambia e si salva. Ritorna il risultato dello script."""
    if os.name != "nt":
        raise RuntimeError("Il Foglio Gara usa Microsoft Excel: disponibile solo su Windows")
    with tempfile.NamedTemporaryFile("w", suffix=".json", delete=False, encoding="utf-8") as f:
        json.dump({"file": xlsx, "posti": posti}, f, ensure_ascii=False)
        dati = f.name
    try:
        cmd = ["powershell", "-NoProfile", "-ExecutionPolicy", "Bypass", "-File", os.path.join(QUI, "foglio_gara.ps1"), "-Dati", dati]
        r = subprocess.run(cmd + (["-Misura"] if solo_misure else []),
                           capture_output=True, text=True, encoding="utf-8", errors="replace", timeout=300,
                           creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
        righe = [x for x in (r.stdout or "").splitlines() if x.strip().startswith("{")]
        if not righe:
            raise RuntimeError(("Excel: " + (r.stderr or r.stdout or "nessuna risposta").strip())[:600])
        res = json.loads(righe[-1])
        if res.get("errore"):
            raise RuntimeError(res["errore"])
        return res
    finally:
        os.remove(dati)


# ------------------------------------------------------------------ lavoro completo
def avvia(body, bak):
    """body: {stagione, file, squadra, files, posti: [{scheda, area, analisi, parte, giocatore}]}. Gira in un filo."""
    xlsx = body.get("file") or ""
    if not xlsx.lower().endswith((".xlsx", ".xlsm")) or not os.path.exists(xlsx):
        raise ValueError("File Excel non trovato")
    posti = [p for p in body.get("posti") or [] if p.get("scheda") and p.get("area") and p.get("analisi")]
    if not posti:
        raise ValueError("Nessun riquadro completo (scheda, celle, analisi)")
    for p in posti:
        if not re.fullmatch(r"\$?[A-Za-z]{1,3}\$?\d{1,5}(:\$?[A-Za-z]{1,3}\$?\d{1,5})?", p["area"].strip()):
            raise ValueError(f"Celle non valide: {p['area']} (esempio A6:X20)")
    if not body.get("files"):
        raise ValueError("Nessuna partita selezionata")
    with _LOCK:
        if STATO["stato"] == "in corso":
            raise ValueError("Un Foglio Gara è già in preparazione")
        STATO.update(stato="in corso", messaggio="avvio", errore="", risultato=None)
    token = secrets.token_urlsafe(12)
    for p in posti:
        p["area"] = p["area"].strip().replace("$", "").upper()
    SPEC[token] = {"stagione": body["stagione"], "squadra": body.get("squadra") or "", "files": body["files"],
                   "posti": [{"id": f"p{i}", "analisi": p["analisi"], "parte": p.get("parte") or "tutto",
                              "giocatore": p.get("giocatore") or ""} for i, p in enumerate(posti)]}

    def lavora():
        cart = tempfile.mkdtemp(prefix="spikelabs-fg-img-")
        try:
            STATO["messaggio"] = "misura dei riquadri in Excel"
            try:
                mis = misura(xlsx, [{"scheda": p["scheda"], "area": p["area"]} for p in posti])
                for q, (w, h) in zip(SPEC[token]["posti"], mis):
                    q["ar"] = round(w / h, 4) if h else 0
            except Exception as e:  # noqa: BLE001
                if "Scheda non trovata" in str(e):
                    raise
            img = cattura(token, cart, lambda m: STATO.update(messaggio=m))
            STATO["messaggio"] = "inserimento in Excel"
            lista = []
            vuoti = 0
            for i, p in enumerate(posti):
                f, w, h, vuoto = img[f"p{i}"]
                if vuoto:                  # nessun campo (es. seconda riga di un giocatore con 3 combinazioni): area invariata
                    vuoti += 1
                    continue
                lista.append({"scheda": p["scheda"], "area": p["area"], "png": f, "w": w, "h": h})
            try:
                bak(xlsx)
            except OSError:
                pass
            res = incolla(xlsx, lista) if lista else {"ok": True, "inseriti": 0, "tolte": 0, "aperto": False}
            res["vuoti"] = vuoti
            STATO.update(stato="fatto", messaggio="", risultato=res)
        except Exception as e:  # noqa: BLE001
            STATO.update(stato="errore", errore=str(e), messaggio="")
        finally:
            SPEC.pop(token, None)
            shutil.rmtree(cart, ignore_errors=True)

    threading.Thread(target=lavora, daemon=True).start()
    return {"ok": True}
