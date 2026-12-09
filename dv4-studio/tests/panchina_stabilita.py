"""Stabilità della Panchina (panchina.py) su porte effimere: mai 8765/8780, cache e diario in una cartella temporanea.
  1. Ferma/Avvia di fila (anche con aggiornamenti in arrivo): un solo filo `panchina-calcolatore`, mai due calcoli
     insieme, nessun errore di porta occupata.
  2. /hls/: pezzo presente 200, pezzo tolto 404 (non 500).
  3. Riavvio automatico del tunnel: dopo 3 controlli falliti con indirizzo fisso; mai se il PC è senza Internet;
     non più di 3 in 30 minuti, almeno 120 s fra uno e l'altro; eventi nel diario.
  4. Chrome headless sulla pagina vera: PIN, /api/stato, /api/tabellino, tabellone e squadra di riferimento
     dalle Preferenze (vista calcolata da studio.panchina_vista su una partita vera).
"""
import http.client
import json
import os
import shutil
import subprocess
import sys
import tempfile
import threading
import time
import urllib.request

HERE = os.path.dirname(os.path.abspath(__file__))
STUDIO = os.path.dirname(HERE)
ROOT = os.path.dirname(STUDIO)
sys.path.insert(0, STUDIO)
sys.path.insert(0, HERE)
sys.path.insert(0, os.path.join(ROOT, "dv4-vision-tracker"))

tmp = tempfile.mkdtemp(prefix="sl_test_panchina_")
os.environ["SPIKELABS_DIARIO"] = os.path.join(tmp, "diario")
os.environ["SPIKELABS_PREFERENZE"] = os.path.join(tmp, "pref.json")

import dvw_scrivi  # noqa: E402
import panchina  # noqa: E402
import studio  # noqa: E402
from smoke_web import NO_WINDOW, _CDP, _free_port  # noqa: E402

PARTITA = os.path.join(ROOT, "dv4-vision-tracker", "dati", "addestramento", "santateresa",
                       "&1_Ami01 Aquila B vs JONICA V.dvw")


class FintaCattura:
    hls = None
    hls_dir_on = None
    proc = None

    def stato(self):
        return {"in_corso": False, "live_id": "", "live_seg": 0}


def nuova(calcola, nome):
    pan = panchina.Panchina(os.path.join(STUDIO, "web"), os.path.join(tmp, nome), FintaCattura(), calcola,
                            overlay=lambda: {}, chiave_file=os.path.join(tmp, nome + "-overlay.json"))
    pan.porta = _free_port()
    return pan


def calcolatori():
    return [t for t in threading.enumerate() if t.name == "panchina-calcolatore" and t.is_alive()]


def diario_eventi():
    out = []
    d = os.environ["SPIKELABS_DIARIO"]
    for f in os.listdir(d) if os.path.isdir(d) else []:
        if f.endswith(".jsonl"):
            with open(os.path.join(d, f), encoding="utf-8") as fh:
                out += [json.loads(x).get("tipo") for x in fh if x.strip()]
    return out


def test_ciclo():
    stato = {"dentro": 0, "max": 0, "n": 0}
    lk = threading.Lock()

    def calcola(p):
        with lk:
            stato["dentro"] += 1
            stato["max"] = max(stato["max"], stato["dentro"])
        time.sleep(0.15)
        with lk:
            stato["dentro"] -= 1
            stato["n"] += 1
        return {"ok": True}, {"ok": True}

    pan = nuova(calcola, "ciclo")
    fine = threading.Event()

    def manda():
        i = 0
        while not fine.is_set():
            pan.aggiorna({"i": i})
            i += 1
            time.sleep(0.02)
    th = threading.Thread(target=manda, daemon=True)
    th.start()
    try:
        for _ in range(6):                      # Ferma e Avvia a pochi millisecondi: prima due calcolatori
            pan.avvia("1234", 720, "")
            time.sleep(0.05)
            pan.ferma()
            pan.avvia("1234", 720, "")
            time.sleep(0.3)
        time.sleep(2.5)                          # i fili delle sessioni chiuse hanno avuto il tempo di uscire
        n = len(calcolatori())
        assert n == 1, f"calcolatori attivi {n}, atteso 1"
        assert stato["max"] == 1, f"calcoli contemporanei {stato['max']}, atteso 1"
        assert stato["n"] > 0, "nessun calcolo eseguito"
        assert pan.vista and pan.vista.get("ok"), "vista non aggiornata"
        # avvio con PIN uguale e cambio LAN → server rifatto, calcolatore lo stesso
        pan.avvia("1234", 720, "", lan=False)
        time.sleep(1.2)
        assert len(calcolatori()) == 1
    finally:
        fine.set()
        pan.ferma()
    time.sleep(1.5)
    assert not calcolatori(), "calcolatore ancora attivo dopo Ferma"


def test_hls_404():
    pan = nuova(lambda p: ({}, {}), "hls")
    os.makedirs(pan.hls_dir, exist_ok=True)
    seg = os.path.join(pan.hls_dir, "live00001.ts")
    with open(seg, "wb") as f:
        f.write(b"\x47" * 188)
    pan.avvia("1234", 720, "")
    try:
        pan.sessioni["tok"] = time.time()
        c = http.client.HTTPConnection("127.0.0.1", pan.porta, timeout=5)
        h = {"Cookie": f"{panchina.COOKIE}=tok"}
        c.request("GET", "/hls/live00001.ts", headers=h)
        r = c.getresponse()
        r.read()
        assert r.status == 200, f"pezzo presente: {r.status}"
        os.remove(seg)
        c.request("GET", "/hls/live00001.ts", headers=h)
        r = c.getresponse()
        r.read()
        assert r.status == 404, f"pezzo tolto: atteso 404, avuto {r.status}"
        c.close()
    finally:
        pan.ferma()


class FintoStop:
    """Event del controllo di salute che non aspetta mai; si ferma dopo `giri` attese."""

    def __init__(self, giri):
        self.giri = giri

    def wait(self, t=None):
        self.giri -= 1
        return self.giri < 0

    def is_set(self):
        return self.giri < 0


class FintoProc:
    def poll(self):
        return None


def test_autoriavvio():
    pan = nuova(lambda p: ({}, {}), "auto")
    # regole del limite (tempo finto)
    seq = [pan._autoriavvio(t) for t in (0, 30, 130, 260, 400, 500)]
    assert seq == ["via", None, "via", "via", "limite", None], seq
    assert pan._autoriavvio(260 + panchina.AUTORIAVVIO_FINESTRA + 1) == "via"

    riavvii = []
    pan.riavvia_tunnel = lambda *a, **k: riavvii.append(k)
    vero_ping = panchina._ping_tunnel

    def prova(errore, giri):
        pan._autoriavvii.clear()
        pan._autoriavvio_limite = False
        p = FintoProc()
        with pan.lock:
            pan.tunnel, pan.pubblicato, pan.ping_falliti = p, True, 0
            pan.rapido = {"id": "x", "hostname": "prova.trycloudflare.com", "file": "x"}
        panchina._ping_tunnel = lambda url: (False, None, errore)
        pan._salute_tunnel(p, "https://prova.trycloudflare.com", FintoStop(giri))
        return pan.ping_falliti
    try:
        falliti = prova("HTTP Error 530: ", 10)
        assert riavvii == [{"auto": True}], riavvii
        assert falliti == panchina.AUTORIAVVIO_FALLITI, falliti
        riavvii.clear()
        prova("Internet non raggiungibile da questo PC", 10)
        assert not riavvii, "riavvio con il PC senza Internet"
    finally:
        panchina._ping_tunnel = vero_ping
    ev = diario_eventi()
    assert "panchina-tunnel-autorestart" in ev, ev
    assert "panchina-tunnel-ko" in ev, ev


def test_chrome():
    chrome = studio.chrome_exe()
    if not chrome or not os.path.exists(PARTITA):
        return "saltato"
    studio.CACHE = os.path.join(tmp, "cache")      # live.dvw della prova fuori dalla cache vera
    studio.preferenze_salva({"mia.squadra": "jonica"})
    pan = nuova(studio.panchina_vista, "chrome")
    partita = dvw_scrivi.leggi(PARTITA)
    pan.avvia("4321", 720, "")
    pan.aggiorna({"partita": partita, "parziali": [], "in_corso": [], "rec": False,
                  "stato": {"set": 1, "score": {"*": 0, "a": 0}, "setsWon": {"*": 0, "a": 0}, "serving": "*",
                            "finished": False, "subs": {"*": 0, "a": 0}, "timeouts": {"*": 0, "a": 0},
                            "lineup": {"*": [], "a": []}, "setter": {"*": 0, "a": 0}}})
    t0 = time.monotonic()
    while not pan.vista and time.monotonic() - t0 < 20:
        time.sleep(0.2)
    assert pan.vista and "errore" not in pan.vista, pan.vista
    assert pan.vista.get("mia_squadra") == "jonica"
    prof = tempfile.mkdtemp(prefix="sl_pan_ch_")
    cdp_port = _free_port()
    proc = cdp = None
    try:
        proc = subprocess.Popen([chrome, "--headless=new", "--disable-gpu", "--no-sandbox",
                                 f"--remote-debugging-port={cdp_port}", f"--user-data-dir={prof}",
                                 "--window-size=1024,768", "about:blank"],
                                stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, creationflags=NO_WINDOW)
        ws = None
        for _ in range(50):
            try:
                with urllib.request.urlopen(f"http://127.0.0.1:{cdp_port}/json/list", timeout=1) as r:
                    ws = next((t["webSocketDebuggerUrl"] for t in json.loads(r.read())
                               if t.get("type") == "page" and t.get("webSocketDebuggerUrl")), None)
                if ws:
                    break
            except Exception:  # noqa: BLE001
                time.sleep(0.2)
        assert ws, "Chrome CDP non raggiungibile"
        cdp = _CDP(ws)
        cdp.call("Runtime.enable")
        cdp.call("Page.enable")
        cdp.call("Page.navigate", {"url": f"http://127.0.0.1:{pan.porta}/"})

        def attendi(expr, s=10):
            t1 = time.monotonic()
            while time.monotonic() - t1 < s:
                try:
                    v = cdp.eval(expr)
                    if v:
                        return v
                except Exception:  # noqa: BLE001
                    pass
                time.sleep(0.15)
            raise AssertionError("attesa scaduta: " + expr)
        attendi("!document.querySelector('#login').classList.contains('hidden')")
        # PIN sbagliato: messaggio, nessun accesso
        cdp.eval("document.querySelector('#pin').value='0000'; document.querySelector('#b-pin').click(); 1")
        attendi("document.querySelector('#pin-msg').textContent.length > 0")
        cdp.eval("document.querySelector('#pin').value='4321'; document.querySelector('#b-pin').click(); 1")
        attendi("document.querySelector('#login').classList.contains('hidden')")
        attendi("document.querySelector('#tabellone').innerText.includes('JONICA')")
        def promessa(expr):
            r = cdp.call("Runtime.evaluate", {"expression": expr, "awaitPromise": True, "returnByValue": True})
            return r.get("result", {}).get("value")
        stato = promessa("fetch('/api/stato',{credentials:'same-origin'}).then(r=>r.status)")
        assert stato == 200, f"/api/stato: {stato}"
        tab = promessa("fetch('/api/tabellino',{credentials:'same-origin'}).then(r=>r.ok?r.json():null)"
                       ".then(j=>j&&j.giocatori?Object.keys(j.giocatori).length:0)")
        assert tab == 2, f"tabellino: squadre {tab}"
        mia = cdp.eval("miaSquadra(S.v)")
        assert mia == "a", f"miaSquadra: atteso 'a' (JONICA ospite), avuto {mia!r}"
        # filtro delle ultime azioni: Punti della squadra in panchina = solo scambi vinti da lei
        filtro = cdp.eval("(() => { const b = [...document.querySelectorAll('#ra-filtro button')]; b[2].click();"
                          " const w = [...document.querySelectorAll('#scambi .pn-ra .w')];"
                          " return [b.length, b[2].textContent, w.length, w.every(e => e.classList.contains('away'))]; })()")
        assert filtro[0] == 4 and "JONICA" in filtro[1] and filtro[3], f"filtro azioni: {filtro}"
        # Solo dati ricordato: dopo il clic il lettore non c'è e la scelta resta nel browser
        sd = cdp.eval("document.querySelector('#b-voff').click(); [S.vidOff, localStorage.getItem('pn.soloDati'), !!S.hls]")
        assert sd == [True, "1", False], f"Solo dati: {sd}"
        cdp.eval("document.querySelector('#b-voff').click(); localStorage.removeItem('pn.soloDati'); 1")
        # Tabellino: caricato all'apertura della scheda, tolto all'uscita
        cdp.eval("document.querySelector('#nav button[data-v=\"tabellino\"]').click(); 1")
        attendi("tabellinoOk()")
        cdp.eval("document.querySelector('#nav button[data-v=\"partita\"]').click(); 1")
        assert cdp.eval("document.querySelector('#tab-frame').getAttribute('src')") == "about:blank"
        eccezioni = [e for e in cdp.pop_events() if e.get("method") == "Runtime.exceptionThrown"]
        assert not eccezioni, eccezioni[:2]
        return "Chrome OK"
    finally:
        if cdp:
            cdp.close()
        if proc and proc.poll() is None:
            proc.terminate()
            try:
                proc.wait(timeout=4)
            except Exception:  # noqa: BLE001
                proc.kill()
        pan.ferma()
        shutil.rmtree(prof, ignore_errors=True)


if __name__ == "__main__":
    try:
        test_ciclo()
        test_hls_404()
        test_autoriavvio()
        ch = test_chrome()
        print(f"OK  panchina_stabilita (ciclo Ferma/Avvia, /hls 404, riavvio automatico del tunnel, {ch})")
    finally:
        time.sleep(0.3)
        shutil.rmtree(tmp, ignore_errors=True)
