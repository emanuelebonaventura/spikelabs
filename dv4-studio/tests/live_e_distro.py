"""Test automatici per Panchina (HTTP/1.1, gzip, PIN, cache .ts, overlay, LAN),
video.hls_profilo e distro.elenco_programma (modelli inclusi, file personali esclusi)."""
import gzip
import http.client
import json
import os
import shutil
import sys
import tempfile

import numpy as np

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


RETI = "dv4-vision-tracker/modelli/azioni_reti.npz"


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
        # le analisi video delle partite non si distribuiscono; l'unico .npz ammesso è il modello delle reti
        assert not rel.endswith(".npz") or rel == RETI, f"File .npz finito nel pacchetto: {rel}"
        if rel.startswith("dv4-studio/stagioni/"):
            assert distro._e_stagione(rel), f"File non permesso dentro stagioni/: {rel}"
        assert os.path.basename(rel) not in (
            "montaggi.json", "conversioni.json", "squadre-alias.json",
        ), f"File locale non previsto nel pacchetto: {rel}"
    if RETI in el:
        with np.load(os.path.join(ROOT, *RETI.split("/"))) as z:
            estranei = [k for k in z.files if k != "partite" and not k.startswith(("istanti/", "sequenza/"))]
        assert not estranei, f"Nel file delle reti ci sono dati che non sono pesi: {estranei}"
    for cfg in ("tasti.json", "impostazioni.json", "preferenze.json"):
        if os.path.isfile(os.path.join(STUDIO, cfg)):
            assert f"dv4-studio/{cfg}" in el, f"Configurazione mancante dal pacchetto: {cfg}"
    stag_dir = os.path.join(STUDIO, "stagioni")
    if os.path.isdir(stag_dir):
        for n in os.listdir(stag_dir):
            if os.path.isfile(os.path.join(stag_dir, n, "stagione.json")):
                assert f"dv4-studio/stagioni/{n}/stagione.json" in el, f"Stagione mancante dal pacchetto: {n}"
    print(f"OK  distro.elenco_programma ({len(el)} file)")


def test_distro_stagioni_sicurezza():
    tmp = tempfile.mkdtemp(prefix="sl_st_")
    old_bk = distro.BACKUP
    try:
        inst = os.path.join(tmp, "inst")
        distro.BACKUP = os.path.join(tmp, "bk")
        st_old = os.path.join(inst, "dv4-studio", "stagioni", "Locale", "stagione.json")
        st_cur = os.path.join(inst, "dv4-studio", "stagioni", "Serie B", "stagione.json")
        dvw = os.path.join(inst, "dv4-studio", "stagioni", "Serie B", "scout", "partita.dvw")
        os.makedirs(os.path.dirname(st_old), exist_ok=True)
        os.makedirs(os.path.dirname(dvw), exist_ok=True)
        distro.scrivi_json(st_old, {"nome": "Locale", "squadre": {"L1": {"nome": "Loc"}}})
        distro.scrivi_json(st_cur, {"nome": "Serie B", "squadre": {"A": {"nome": "Vecchia"}}})
        with open(dvw, "w", encoding="utf-8") as f:
            f.write("dvw-intatto")

        installato = {
            "versione": "2026.11.26-1000",
            "file": {
                "dv4-studio/stagioni/Locale/stagione.json": {"h": distro.impronta(st_old), "n": os.path.getsize(st_old)},
                "dv4-studio/stagioni/Serie B/stagione.json": {"h": distro.impronta(st_cur), "n": os.path.getsize(st_cur)},
            },
        }
        nuovo_cur = json.dumps({"nome": "Serie B", "squadre": {"A": {"nome": "Nuova"}, "B": {"nome": "Aggiunta"}}}).encode("utf-8")
        nuovo_new = json.dumps({"nome": "Coppa", "squadre": {"C": {"nome": "CoppaTeam"}}}).encode("utf-8")
        blobs = {
            "dv4-studio/stagioni/Serie B/stagione.json": nuovo_cur,
            "dv4-studio/stagioni/Coppa/stagione.json": nuovo_new,
        }
        import hashlib
        man = {
            "versione": "2026.11.26-1100",
            "file": {
                k: {"h": hashlib.sha256(v).hexdigest(), "n": len(v), "pack": "codice"}
                for k, v in blobs.items()
            },
        }
        copia, togli, mod, _ = distro.da_installare(inst, man, installato)
        assert set(copia) == set(blobs.keys())
        assert togli == [], f"Stagione locale messa in togli: {togli}"

        def scrivi(lista):
            for r in lista:
                p = os.path.join(inst, *r.split("/"))
                os.makedirs(os.path.dirname(p), exist_ok=True)
                with open(p, "wb") as f:
                    f.write(blobs[r])

        distro._applica_piano(inst, man, installato, copia, togli, mod, scrivi)
        assert os.path.isfile(st_old), "Stagione locale rimossa!"
        assert open(dvw, encoding="utf-8").read() == "dvw-intatto", "File .dvw toccato!"
        assert "B" in distro.leggi_json(st_cur)["squadre"]
        assert os.path.isdir(os.path.join(inst, "dv4-studio", "stagioni", "Coppa", "scout"))

        # Modifica locale di preferenze.json / stagione.json dopo l'aggiornamento:
        # NON deve innescare un loop di aggiornamento sulla stessa release, ma una nuova release si'
        pref = os.path.join(inst, "dv4-studio", "preferenze.json")
        pref_rem = b'{"scout.videoMuto": true}'
        with open(pref, "wb") as f:
            f.write(b'{"scout.videoMuto": true, "locale": 1}')
        man2 = {
            "versione": "2026.11.26-1100",
            "file": {
                **man["file"],
                "dv4-studio/preferenze.json": {"h": hashlib.sha256(pref_rem).hexdigest(), "n": len(pref_rem), "pack": "codice"},
            },
        }
        inst2 = {"versione": "2026.11.26-1100", "file": dict(man2["file"])}
        # Modifica locale anche su stagione.json
        with open(st_cur, "w", encoding="utf-8") as f:
            f.write('{"nome": "Serie B", "squadre": {"LOCAL": {}}}')
        c2, t2, _, _ = distro.da_installare(inst, man2, inst2)
        assert c2 == [] and t2 == [], f"Loop aggiornamento su file dati modificati localmente: {c2}, {t2}"

        # Nuova release con preferenze.json cambiato: deve risultare da aggiornare
        pref_rem2 = b'{"scout.videoMuto": false}'
        man3 = {
            "versione": "2026.11.26-1200",
            "file": {
                **man2["file"],
                "dv4-studio/preferenze.json": {"h": hashlib.sha256(pref_rem2).hexdigest(), "n": len(pref_rem2), "pack": "codice"},
            },
        }
        c3, _, _, _ = distro.da_installare(inst, man3, inst2)
        assert c3 == ["dv4-studio/preferenze.json"], f"Nuova versione preferenze non rilevata: {c3}"

        # Nuova release con stagione e preferenze cambiate mentre anche questo PC le ha modificate:
        # vince il locale (squadra LOCAL, chiave "locale"), dalla release arriva solo ciò che manca
        st_rem = ('{"nome": "Serie B", "squadre": {"A": {"giocatori": [{"numero": 1}, {"numero": 9}]},'
                  ' "LOCAL": {"nome": "remoto"}}, "combinazioni": [{"codice": "X5"}]}').encode()
        rel_st = "dv4-studio/stagioni/Serie B/stagione.json"
        blobs[rel_st], blobs["dv4-studio/preferenze.json"] = st_rem, pref_rem2
        with open(st_cur, "w", encoding="utf-8") as f:
            f.write('{"nome": "Serie B", "squadre": {"LOCAL": {"nome": "mio"}, "A": {"giocatori": [{"numero": 1, "cognome": "Mio"}]}}}')
        man4 = {"versione": "2026.11.26-1300", "file": {
            **man3["file"], rel_st: {"h": hashlib.sha256(st_rem).hexdigest(), "n": len(st_rem), "pack": "codice"}}}
        c4, t4, m4, _ = distro.da_installare(inst, man4, inst2)
        assert set(c4) == {rel_st, "dv4-studio/preferenze.json"}, c4
        msg = distro._applica_piano(inst, man4, inst2, c4, t4, m4, scrivi)
        s = distro.leggi_json(st_cur)
        assert s["squadre"]["LOCAL"]["nome"] == "mio", "Squadra modificata sul PC sovrascritta!"
        assert [g.get("cognome") for g in s["squadre"]["A"]["giocatori"]] == ["Mio", None], s["squadre"]["A"]
        assert s["combinazioni"] == [{"codice": "X5"}]
        pr = distro.leggi_json(pref)
        assert pr["locale"] == 1 and pr["scout.videoMuto"] is True, pr
        assert "mantenute" in msg, msg
        # una release dopo, senza altre modifiche locali: niente da fare sui file dati
        inst4 = distro.leggi_json(os.path.join(inst, "versione.json"))
        c5, _, _, _ = distro.da_installare(inst, man4, inst4)
        assert c5 == [], c5

        print("OK  distro stagioni e dati sync (niente loop locale, aggiorna su nuova release)")
    finally:
        distro.BACKUP = old_bk
        shutil.rmtree(tmp, ignore_errors=True)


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

        # POST 404 con corpo su Keep-Alive (es. /api/diario dall'iframe Tabellino) NON deve avvelenare la GET successiva
        conn.request("POST", "/api/diario", body=b'{"eventi":[{"tipo":"apertura"}]}',
                     headers={"Cookie": cookie, "Content-Type": "application/json"})
        r = conn.getresponse()
        r.read()
        assert r.status == 404
        conn.request("GET", "/api/stato?v=0", headers={"Cookie": cookie})
        r = conn.getresponse()
        r.read()
        assert r.status == 200, f"Socket Keep-Alive avvelenato dopo POST 404: HTTP {r.status}"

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
    test_distro_stagioni_sicurezza()
    test_panchina_locale()
    print("TUTTI I TEST LIVE/DISTRO OK")
