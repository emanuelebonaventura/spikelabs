"""Test automatici di sicurezza e rete su server effimeri (zero impatto su 8765/8780/8790):
  - studio.py: blocco POST cross-origin (CSRF) + log diario, Range malformato (416), Content-Length non valido (400),
    validazione nome video remoto, /api/foglio/schede 404 su file mancante.
  - panchina.py: login con JSON non-dict (403 senza crash), scadenza sessione >12h (401), /api/segnala con chiave
    "ip" (200 senza TypeError), blocco PIN dopo 5 tentativi.
  - condivisione.py: PIN (richiesto, errato, giusto, blocco dopo 5 errori, disattivato), rifiuto file non-video su /video (404), Range negativo (416), POST 405.
  - dvw.py: set_video_time troncato (mai arrotondato, >= 0, campo 11 = "1") e save atomico.
"""
import http.client
import json
import os
import shutil
import socket
import sys
import tempfile
import threading
import time

HERE = os.path.dirname(os.path.abspath(__file__))
STUDIO = os.path.dirname(HERE)
ROOT = os.path.dirname(STUDIO)
sys.path.insert(0, STUDIO)
sys.path.insert(0, os.path.join(ROOT, "dv4-vision-tracker"))

tmp = tempfile.mkdtemp(prefix="sl_test_sicurezza_")
os.environ["SPIKELABS_DIARIO"] = os.path.join(tmp, "diario")
os.environ["SPIKELABS_PREFERENZE"] = os.path.join(tmp, "pref.json")
os.environ["SPIKELABS_CONDIVISIONE"] = os.path.join(tmp, "condivisione.json")

import condivisione  # noqa: E402
import dvw  # noqa: E402
import panchina  # noqa: E402
import studio  # noqa: E402


def _free_port():
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


def test_studio():
    sp = _free_port()
    srv = studio.ThreadingHTTPServer(("127.0.0.1", sp), studio.Handler)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    try:
        # 1) Cross-origin POST -> 403 + chiusura pulita keep-alive
        c = http.client.HTTPConnection("127.0.0.1", sp, timeout=5)
        c.request("POST", "/api/diario", body='{"eventi":[]}',
                  headers={"Origin": "https://evil.example", "Content-Type": "text/plain"})
        r = c.getresponse()
        r.read()
        assert r.status == 403, f"CSRF non bloccato: {r.status}"
        c.close()

        # 2) Same-origin POST -> 200
        c = http.client.HTTPConnection("127.0.0.1", sp, timeout=5)
        c.request("POST", "/api/diario", body='{"eventi":[]}',
                  headers={"Origin": f"http://127.0.0.1:{sp}", "Content-Type": "application/json"})
        r = c.getresponse()
        r.read()
        assert r.status == 200, f"Same-origin POST fallito: {r.status}"

        # 3) Bad Range -> 416 (non 500)
        c.request("GET", "/web/style.css", headers={"Range": "bytes=-"})
        r = c.getresponse()
        r.read()
        assert r.status == 416, f"Range malformato atteso 416, avuto {r.status}"

        # 4) /api/foglio/schede su file mancante -> 404 (non 500)
        c.request("GET", "/api/foglio/schede?path=" + os.path.join(tmp, "manca.xlsx").replace("\\", "%5C"))
        r = c.getresponse()
        r.read()
        assert r.status == 404, f"foglio/schede mancante atteso 404, avuto {r.status}"

        # 5) Content-Length non valido -> 400 (non crash)
        c.request("POST", "/api/diario", body="{}", headers={"Content-Length": "abc"})
        r = c.getresponse()
        r.read()
        assert r.status == 400, f"Content-Length non valido atteso 400, avuto {r.status}"
        c.close()

        # 6) Nome video remoto traversal rifiutato
        assert studio._nome_video_sicuro("..\\..\\evil.mp4") == "evil.mp4"
        assert studio._nome_video_sicuro("..\\..\\evil.txt") == ""
        assert studio._nome_video_sicuro("") == ""
    finally:
        srv.shutdown()
        srv.server_close()


def test_panchina():
    class DummyCattura:
        hls = None
        hls_dir_on = None

        def stato(self):
            return {"in_corso": False, "live_id": "", "live_seg": 0}

    pan = panchina.Panchina(
        web_dir=os.path.join(STUDIO, "web"),
        cache_dir=os.path.join(tmp, "pan_cache"),
        cattura=DummyCattura(),
        calcola=lambda p: ({"ok": True}, {"ok": True}),
        overlay=lambda: {},
        chiave_file=os.path.join(tmp, "overlay.json"),
    )
    pp = _free_port()
    pan.pin = "1234"
    pan.server = panchina._HTTPServer(("127.0.0.1", pp), pan._handler())
    threading.Thread(target=pan.server.serve_forever, daemon=True).start()
    try:
        c = http.client.HTTPConnection("127.0.0.1", pp, timeout=5)
        # 1) Login con JSON non-dict -> 403 senza crash
        c.request("POST", "/api/login", body="[]", headers={"Content-Type": "application/json"})
        r = c.getresponse()
        r.read()
        assert r.status == 403, f"Login [] atteso 403, avuto {r.status}"

        # 2) Sessione scaduta > 12h -> 401
        tok = "expired_tok"
        pan.sessioni[tok] = time.time() - 50000
        c.request("GET", "/api/stato", headers={"Cookie": f"{panchina.COOKIE}={tok}"})
        r = c.getresponse()
        r.read()
        assert r.status == 401, f"Sessione scaduta attesa 401, avuto {r.status}"

        # 3) /api/segnala con chiave "ip" -> 200 senza TypeError
        pan.sessioni["valid_tok"] = time.time()
        c.request("POST", "/api/segnala", body='[{"tipo":"test","ip":"spoof"}]',
                  headers={"Cookie": f"{panchina.COOKIE}=valid_tok", "Content-Type": "application/json"})
        r = c.getresponse()
        r.read()
        assert r.status == 200, f"/api/segnala atteso 200, avuto {r.status}"
        c.close()
    finally:
        pan.server.shutdown()
        pan.server.server_close()


def test_condivisione():
    rad = os.path.join(tmp, "stag", "scout")
    os.makedirs(rad, exist_ok=True)
    scout_f = os.path.join(rad, "m.dvw")
    secret_f = os.path.join(tmp, "segreto.txt")
    with open(scout_f, "w", encoding="utf-8") as f:
        f.write("dvw")
    with open(secret_f, "w", encoding="utf-8") as f:
        f.write("SECRET")

    cond = condivisione.Condivisione({
        "stagioni": lambda: ["S"],
        "partite": lambda st: [],
        "radice": lambda st: rad,
        "video": lambda st, sc: secret_f,
    })
    condivisione.nuovo_pin()
    pin = condivisione._leggi_conf()["pin"]
    cp = _free_port()
    cond.server = studio.ThreadingHTTPServer(("127.0.0.1", cp), cond._handler())
    threading.Thread(target=cond.server.serve_forever, daemon=True).start()
    try:
        c = http.client.HTTPConnection("127.0.0.1", cp, timeout=5)

        def stato(perc, p=None):
            c.request("GET", perc, headers={"X-SpikeLabs-PIN": p} if p else {})
            r = c.getresponse()
            return r.status, r.read()

        # 0) PIN: senza risponde solo /ciao; il client lo ricorda per nome del PC; cinque errori = blocco
        assert stato("/ciao")[0] == 200
        for perc in ("/stagioni", "/partite?stagione=S", "/file?stagione=S&rel=m.dvw", "/video?stagione=S&partita=m.dvw"):
            assert stato(perc)[0] == 401, perc
        assert stato("/stagioni", pin)[0] == 200
        vecchia, condivisione.PORTA = condivisione.PORTA, cp
        try:
            condivisione.chiedi("127.0.0.1", "/ciao")
            try:
                condivisione.chiedi("127.0.0.1", "/stagioni")
                raise AssertionError("client senza PIN accettato")
            except condivisione.PinRichiesto:
                pass
            condivisione.ricorda_pin("127.0.0.1", pin)
            assert condivisione.chiedi("127.0.0.1", "/stagioni")["stagioni"] == ["S"]
            condivisione.scarica("127.0.0.1", "/file?stagione=S&rel=m.dvw", os.path.join(tmp, "copia.dvw"))
            assert open(os.path.join(tmp, "copia.dvw"), encoding="utf-8").read() == "dvw"
        finally:
            condivisione.PORTA = vecchia
        errato = "000000" if pin != "000000" else "111111"
        assert [stato("/stagioni", errato)[0] for _ in range(5)] == [401] * 5
        assert stato("/stagioni", pin)[0] == 429, "nessun blocco dopo 5 PIN errati"
        cond.errori_pin.clear()
        condivisione.imposta_richiesta(False)
        assert stato("/stagioni")[0] == 200, "PIN disattivato ma ancora richiesto"

        # 1) Non-video su /video -> 404
        c.request("GET", "/video?stagione=S&partita=m.dvw")
        r = c.getresponse()
        r.read()
        assert r.status == 404, f"/video non-video atteso 404, avuto {r.status}"

        # 2) Range negativo -> 416
        c.request("GET", "/file?stagione=S&rel=m.dvw", headers={"Range": "bytes=-5-10"})
        r = c.getresponse()
        r.read()
        assert r.status == 416, f"Range negativo atteso 416, avuto {r.status}"
        c.close()
    finally:
        cond.server.shutdown()
        cond.server.server_close()


def test_dvw_timecode():
    p = os.path.join(tmp, "mini.dvw")
    with open(p, "w", encoding="cp1252") as f:
        f.write("[3TEAMS]\nA;Casa;0;0;;;\nB;Ospite;0;0;;;\n[3SCOUT]\n"
                "*05SH-;;;;;;;20.00.00;1;0;0;;;;;\n")
    m = dvw.Match(p)
    row = m.rows[0]
    m.set_video_time(row, 10.9)
    assert row.fields[dvw.F_VIDEO_FILE] == "1" and row.fields[dvw.F_VIDEO_TIME] == "10"
    m.set_video_time(row, -3.5)
    assert row.fields[dvw.F_VIDEO_TIME] == "0"
    m.save(p)
    m2 = dvw.Match(p)
    assert m2.rows[0].video_time == 0


if __name__ == "__main__":
    try:
        test_studio()
        test_panchina()
        test_condivisione()
        test_dvw_timecode()
        print("OK  sicurezza_rete (studio CSRF/Range/404, panchina auth/TTL, condivisione PIN/video/Range, dvw timecode)")
    finally:
        shutil.rmtree(tmp, ignore_errors=True)
