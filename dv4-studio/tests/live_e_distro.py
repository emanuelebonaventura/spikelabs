"""Test automatici per Panchina (HTTP/1.1, gzip, PIN, cache .ts, overlay, LAN),
video.hls_profilo e distro.elenco_programma (modelli inclusi, file personali esclusi)."""
import gzip
import http.client
import json
import os
import shutil
import sys
import tempfile

HERE = os.path.dirname(os.path.abspath(__file__))
STUDIO = os.path.dirname(HERE)
ROOT = os.path.dirname(STUDIO)
sys.path.insert(0, STUDIO)
sys.path.insert(0, os.path.join(ROOT, "strumenti"))

import panchina
import video
import distro


def test_hls_profili():
    assert video.hls_profilo(480)["fps"] == 25
    assert video.hls_profilo(480)["altezza"] == 480
    assert video.hls_profilo(720)["fps"] == 30
    assert video.hls_profilo(720)["altezza"] == 720
    assert video.hls_profilo(1080)["fps"] == 30
    assert video.hls_profilo(1080)["altezza"] == 1080
    assert video.hls_profilo(360)["altezza"] == 480
    print("OK  video.hls_profilo")


def test_distro_elenco():
    el = distro.elenco_programma(ROOT)
    assert "SpikeLabs.bat" in el
    assert "dv4-studio/studio.py" in el
    assert "dv4-studio/web/lib/hls.min.js" in el
    assert "dv4-studio/web/lib/qrcode.js" in el
    assert "dv4-vision-tracker/modelli/azioni_lgbm.txt" in el
    assert "dv4-vision-tracker/modelli/battute_lgbm.txt" in el
    assert "strumenti/verifica.py" in el
    for rel in el:
        assert not rel.endswith(".dvw"), f"File .dvw finito nel pacchetto: {rel}"
        assert not rel.endswith(".bak"), f"File .bak finito nel pacchetto: {rel}"
        assert not rel.endswith(".npz"), f"File .npz finito nel pacchetto: {rel}"
        assert not rel.startswith("dv4-studio/stagioni/"), f"Stagione finita nel pacchetto: {rel}"
        assert os.path.basename(rel) not in (
            "tasti.json", "impostazioni.json", "preferenze.json",
            "montaggi.json", "conversioni.json", "squadre-alias.json",
        ), f"File personale nel pacchetto: {rel}"
    print(f"OK  distro.elenco_programma ({len(el)} file)")


def test_panchina_locale():
    tmp = tempfile.mkdtemp(prefix="sl_ut_")
    pan = None
    orig_port = panchina.PORTA
    try:
        hls_dir = os.path.join(tmp, "panchina", "hls")
        os.makedirs(hls_dir, exist_ok=True)
        with open(os.path.join(hls_dir, "live.m3u8"), "w", encoding="utf-8") as f:
            f.write("#EXTM3U\n#EXT-X-VERSION:3\n#EXT-X-TARGETDURATION:2\n")
            for i in range(120):
                f.write(f"#EXTINF:2.000,\nlive{i:05d}.ts\n")
        with open(os.path.join(hls_dir, "live00000.ts"), "wb") as f:
            f.write(b"\x47" * 2048)

        class FakeCat:
            hls = None
            hls_on = True
            hls_dir_on = hls_dir
            def stato(self):
                return {"in_corso": True, "hls": {"attivo": True, "encoder": "test", "altezza": 480, "fps": 25, "speed": 1.0, "lento": False, "errore": ""}}

        panchina.PORTA = 8782
        pan = panchina.Panchina(
            os.path.join(STUDIO, "web"), tmp, FakeCat(),
            lambda p: ({"ok": True}, None),
            overlay=lambda: {"v": 9, "stato": {"set": 2}},
            chiave_file=os.path.join(tmp, "ov.json"),
        )
        st = pan.avvia("4321", 480, "", lan=False)
        assert st["attiva"] and st["qualita"] == 480 and not st["lan"]

        conn = http.client.HTTPConnection("127.0.0.1", 8782, timeout=5)
        # 401 senza PIN
        conn.request("GET", "/api/stato")
        r = conn.getresponse()
        r.read()
        assert r.status == 401 and r.version == 11

        # asset locale hls.min.js gzippato e cacheabile
        conn.request("GET", "/web/lib/hls.min.js", headers={"Accept-Encoding": "gzip"})
        r = conn.getresponse()
        b = r.read()
        assert r.status == 200 and r.getheader("Content-Encoding") == "gzip"
        assert "max-age=86400" in (r.getheader("Cache-Control") or "")
        assert len(gzip.decompress(b)) > len(b)

        # login PIN errato -> 403, PIN giusto -> 200 + cookie
        conn.request("POST", "/api/login", body=b'{"pin":"0000"}', headers={"Content-Type": "application/json"})
        r = conn.getresponse()
        r.read()
        assert r.status == 403

        conn.request("POST", "/api/login", body=b'{"pin":"4321"}', headers={"Content-Type": "application/json"})
        r = conn.getresponse()
        r.read()
        assert r.status == 200
        cookie = r.getheader("Set-Cookie").split(";")[0]

        # m3u8 gzippato + no-store
        conn.request("GET", "/hls/live.m3u8", headers={"Cookie": cookie, "Accept-Encoding": "gzip"})
        r = conn.getresponse()
        b = r.read()
        assert r.status == 200 and r.getheader("Content-Encoding") == "gzip"
        assert r.getheader("Cache-Control") == "no-store"

        # segmento .ts non compresso + immutable
        conn.request("GET", "/hls/live00000.ts", headers={"Cookie": cookie, "Accept-Encoding": "gzip"})
        r = conn.getresponse()
        b = r.read()
        assert r.status == 200 and r.getheader("Content-Encoding") is None
        assert "immutable" in (r.getheader("Cache-Control") or "")
        assert len(b) == 2048

        # overlay versione invariata
        conn.request("GET", f"/api/overlay?k={pan.chiave}&v=9")
        r = conn.getresponse()
        assert json.loads(r.read()) == {"v": 9, "uguale": True}
        conn.close()
        print("OK  panchina (HTTP/1.1, PIN, gzip, cache .ts, overlay)")
    finally:
        panchina.PORTA = orig_port
        if pan is not None:
            pan.ferma()
        shutil.rmtree(tmp, ignore_errors=True)


if __name__ == "__main__":
    test_hls_profili()
    test_distro_elenco()
    test_panchina_locale()
    print("TUTTI I TEST LIVE/DISTRO OK")
