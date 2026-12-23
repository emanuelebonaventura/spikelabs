"""Protezione dei salvataggi, su copie in una cartella temporanea (server effimero, zero file dell'utente):
  - due pagine sulla stessa partita: la seconda riceve 409 e il file non cambia; con `sovrascrivi` scrive e la versione
    sostituita resta fra le precedenti; stesso controllo per Post-scout (file corretto + registro) e Montaggi;
  - versioni: prima copia .bak mai riscritta, una ogni 10 minuti, ultime 20 più una al giorno, ripristino;
  - salvataggi insieme di scout, corretto e montaggio: nessuna modifica persa;
  - file tenuto aperto per un momento da un'altra lettura: il salvataggio ritenta e riesce;
  - caratteri fuori da cp1252: lettera più vicina, byte non definiti invariati, "?" jolly solo in Camera0=;
  - Host estraneo rifiutato anche in lettura.
"""
import datetime
import http.client
import json
import os
import shutil
import sys
import tempfile
import threading

HERE = os.path.dirname(os.path.abspath(__file__))
STUDIO = os.path.dirname(HERE)
ROOT = os.path.dirname(STUDIO)
sys.path.insert(0, STUDIO)
sys.path.insert(0, os.path.join(ROOT, "dv4-vision-tracker"))
tmp = tempfile.mkdtemp(prefix="sl_test_salva_")
os.environ["SPIKELABS_DIARIO"] = os.path.join(tmp, "diario")
os.environ["SPIKELABS_PREFERENZE"] = os.path.join(tmp, "pref.json")

import dvw_scrivi  # noqa: E402
import salvataggi  # noqa: E402
import studio  # noqa: E402
import testo_dvw  # noqa: E402

D = {"n": 0}
srv = studio.ThreadingHTTPServer(("127.0.0.1", 0), studio.Handler)
PORTA = srv.server_port


def chiama(perc, body=None, host=None):
    c = http.client.HTTPConnection("127.0.0.1", PORTA, timeout=20)
    c.request("POST" if body is not None else "GET", perc, None if body is None else json.dumps(body),
              {"Host": host or f"127.0.0.1:{PORTA}", "Content-Type": "application/json"})
    r = c.getresponse()
    t = r.read()
    c.close()
    return r.status, json.loads(t) if t[:1] in (b"{", b"[") else t


def q(p):
    return studio.urllib.parse.quote(p)


def partita(righe=40):
    """Partita sintetica nella sua cartella, scritta dallo stesso codice che crea quelle vere."""
    D["n"] += 1
    nome = f"&01-01-2026 AAA vs BBB{D['n']}"
    d = os.path.join(tmp, "p", nome.lstrip("&"))
    os.makedirs(d)
    sq = lambda c: {"codice": c, "nome": "Squadra " + c, "allenatore": "", "assistente": "", "giocatori": [  # noqa: E731
        {"numero": n, "cognome": f"Cognome{n}", "nome": f"Nome{n}", "codice": f"{c}{n}", "ruolo": 2, "libero": False} for n in range(1, 13)]}
    R = []
    for k in range(righe):
        f = [""] * 26
        sk = "SRA"[k % 3]
        f[0] = f"{'*' if k % 2 else 'a'}{k % 12 + 1:02d}{sk}H+"
        f[7], f[8], f[9], f[10], f[12] = "10.00.00", "1", "1", "1", str(100 + k)
        for j in range(12):
            f[14 + j] = str(j % 6 + 1)
        R.append(f)
    p = os.path.join(d, nome + ".dvw")
    dvw_scrivi.scrivi(p, {"meta": {"data": "01/01/2026", "ora": "10.00.00"}, "squadre": {"*": sq("AAA"), "a": sq("BBB" + str(D["n"]))},
                          "combinazioni": [], "chiamate": [], "video": "", "righe": R, "durate": {}, "autore": "AAA"})
    return p


def leggi(p):
    with open(p, "rb") as f:
        return f.read()


def test_due_pagine():
    p = partita()
    _, a = chiama("/api/scout/apri?path=" + q(p))
    _, b = chiama("/api/scout/apri?path=" + q(p))
    a["righe"][3][12] = "777"
    st, r = chiama("/api/scout/salva", {"path": p, "partita": a, "versione": a["versione"]})
    assert st == 200 and r["versione"] != a["versione"], (st, r)
    a["righe"][4][12] = "778"                                         # la stessa pagina continua con la versione nuova
    st, r = chiama("/api/scout/salva", {"path": p, "partita": a, "versione": r["versione"]})
    assert st == 200, (st, r)
    prima = leggi(p)
    b["righe"][8][12] = "888"
    st, r = chiama("/api/scout/salva", {"path": p, "partita": b, "versione": b["versione"]})
    assert st == 409 and r["conflitto"] and leggi(p) == prima, "la seconda pagina ha sovrascritto la prima"
    st, r = chiama("/api/partita/scarta", {"path": p, "partita": b})
    assert st == 200 and leggi(p) == prima and b";888;" in salvataggi.contenuto(p, r["id"])[0], "modifiche scartate non conservate"
    st, r = chiama("/api/scout/salva", {"path": p, "partita": b, "versione": b["versione"], "sovrascrivi": True})
    assert st == 200 and dvw_scrivi.leggi(p)["righe"][8][12] == "888"
    v = next(x for x in salvataggi.elenco(p) if x["motivo"] == "sostituita")
    assert leggi(v["path"]) == prima, "la versione sostituita non è fra le precedenti"
    st, r = chiama("/api/scout/dati", {"path": p, "versione": b["versione"], "meta": {"citta": "Bronte"}})
    assert st == 409, st


def test_correzione():
    p = partita()
    _, a = chiama("/api/correzione/apri?path=" + q(p))
    _, b = chiama("/api/correzione/apri?path=" + q(p))
    st, r = chiama("/api/correzione/salva", {"path": p, "partita": a, "registro": {"A": {"0": {"t": "c"}}}, "versione": a["versione"]})
    assert st == 200, r
    st, _ = chiama("/api/correzione/salva", {"path": p, "partita": b, "registro": {}, "versione": b["versione"]})
    assert st == 409, "file corretto creato da un'altra pagina: sovrascritto"
    # stessi codici, registro diverso: è un conflitto anche quello
    st, r2 = chiama("/api/correzione/salva", {"path": p, "partita": a, "registro": {"A": {"0": {"t": "c", "comb": "c"}}}, "versione": r["versione"]})
    assert st == 200, r2
    st, _ = chiama("/api/correzione/salva", {"path": p, "partita": a, "registro": {}, "versione": r["versione"]})
    assert st == 409, "registro sovrascritto"
    # lo scout salvato altrove si propaga nel corretto: la pagina del Post-scout deve accorgersene
    s = dvw_scrivi.leggi(p)
    s["righe"][5][12] = "999"
    chiama("/api/scout/salva", {"path": p, "partita": s})
    _, v = chiama("/api/partita/versione?tipo=correzione&path=" + q(p))
    assert v["versione"] != r2["versione"]


def test_montaggi():
    p = partita()
    _, m = chiama("/api/montaggio?path=" + q(p))
    s = dvw_scrivi.leggi(p)
    s["righe"].insert(0, list(s["righe"][0]))                         # riga in più: gli indici della pagina non valgono più
    chiama("/api/scout/salva", {"path": p, "partita": s})
    prima = leggi(p)
    riga = next(a["riga"] for a in m["azioni"])
    st, _ = chiama("/api/montaggio/tempo", {"path": p, "versione": m["versione"], "changes": {riga: 5}})
    assert st == 409 and leggi(p) == prima, "timecode scritto sulla riga sbagliata"
    st, r = chiama("/api/montaggio/sposta", {"path": p, "secondi": 2})
    assert st == 200 and r["righe"] == len(s["righe"]), r


def test_file_in_lettura():
    """Un'altra pagina (o l'antivirus) tiene aperto il file per un momento: ogni salvataggio aspetta e riesce."""
    p = partita()

    def con_file_aperto(perc, body):
        f = open(p, "rb")  # noqa: SIM115
        threading.Timer(0.25, f.close).start()
        st, r = chiama(perc, body)
        assert st == 200, (perc, st, r)
    _, m = chiama("/api/montaggio?path=" + q(p))
    con_file_aperto("/api/montaggio/tempo", {"path": p, "versione": m["versione"], "changes": {m["azioni"][0]["riga"]: 7}})
    _, x = chiama("/api/scout/apri?path=" + q(p))
    x["righe"][1][12] = "8"
    con_file_aperto("/api/scout/salva", {"path": p, "partita": x, "versione": x["versione"]})
    assert [r[12] for r in dvw_scrivi.leggi(p)["righe"][:2]] == ["7", "8"]


def test_insieme():
    """Rilevazione, Post-scout e Montaggi che salvano insieme la stessa partita: ognuno riprova sul conflitto."""
    p = partita(60)
    chiama("/api/correzione/salva", {"path": p, "partita": dvw_scrivi.leggi(p), "registro": {}})
    esiti = {"conflitti": 0}

    def scout(k0):
        for k in range(k0, 30, 3):
            while True:
                _, x = chiama("/api/scout/apri?path=" + q(p))
                x["righe"][k][12] = str(1000 + k)
                st, _ = chiama("/api/scout/salva", {"path": p, "partita": x, "versione": x["versione"]})
                if st == 200:
                    break
                assert st == 409, st
                esiti["conflitti"] += 1

    def tempo():
        for k in range(30, 45):
            while True:
                _, m = chiama("/api/montaggio?path=" + q(p))
                riga = {a["t"]: a["riga"] for a in m["azioni"]}[100 + k]
                st, _ = chiama("/api/montaggio/tempo", {"path": p, "versione": m["versione"], "changes": {riga: 1000 + k}})
                if st == 200:
                    break
                assert st == 409, st
                esiti["conflitti"] += 1
    errori = []

    def guarda(f, *a):
        try:
            f(*a)
        except Exception as e:  # noqa: BLE001
            errori.append(repr(e))
    T = [threading.Thread(target=guarda, args=a) for a in ((scout, 0), (scout, 1), (scout, 2), (tempo,))]
    [t.start() for t in T]
    [t.join() for t in T]
    assert not errori, errori
    for f in (p, studio.corretto_path(p)):
        tempi = [r[12] for r in dvw_scrivi.leggi(f)["righe"]]
        assert tempi[:45] == [str(1000 + k) for k in range(45)], (os.path.basename(f), tempi[:45])
    return esiti["conflitti"]


def test_versioni():
    p = partita()
    orig = leggi(p)
    for k in range(3):
        x = dvw_scrivi.leggi(p)
        x["righe"][k][12] = str(500 + k)
        chiama("/api/scout/salva", {"path": p, "partita": x})
    v = salvataggi.elenco(p)
    assert [x["id"] for x in v][-1] == "originale" and leggi(v[-1]["path"]) == orig, "copia originale riscritta"
    assert len(v) == 2, f"attesa una versione ogni 10 minuti, trovate {len(v) - 1}"
    # 40 versioni nello stesso giorno e una al giorno per 40 giorni: restano 20 + una per i giorni entro 30
    d = salvataggi._cartella(p)
    ora = datetime.datetime.now()
    base = os.path.basename(p)
    for f in os.listdir(d):
        os.remove(os.path.join(d, f))
    for k in range(40):
        for t in (ora - datetime.timedelta(seconds=700 + k), ora - datetime.timedelta(days=k + 1)):
            with open(os.path.join(d, f"{base}.{t.strftime(salvataggi._FMT)}.bak"), "wb") as f:
                f.write(orig)
    salvataggi.conserva(p, forza=True)
    L = salvataggi._elenco_file(p)
    assert len({t.date() for t, _, _ in L}) == 30 and 48 <= len(L) <= 50, (len(L), len({t.date() for t, _, _ in L}))
    # ripristino: torna il file scelto, quello di adesso resta fra le versioni, il corretto segue
    chiama("/api/correzione/salva", {"path": p, "partita": dvw_scrivi.leggi(p), "registro": {}})
    adesso = leggi(p)
    st, r = chiama("/api/partita/ripristina", {"path": p, "id": "originale"})
    assert st == 200 and leggi(p) == orig, r
    assert leggi(next(x for x in salvataggi.elenco(p) if x["motivo"] == "ripristino")["path"]) == adesso
    assert [x[12] for x in dvw_scrivi.leggi(studio.corretto_path(p))["righe"]] == [x[12] for x in dvw_scrivi.leggi(p)["righe"]]
    st, _ = chiama("/api/partita/ripristina", {"path": p, "id": "..\\..\\x.bak"})
    assert st == 500 and leggi(p) == orig
    _, e = chiama("/api/partita/versioni?path=" + q(p))
    assert e["attuali"]["Scout"]["codici"] == 40 and {x["tipo"] for x in e["versioni"]} == {"Scout", "File corretto"}, e["attuali"]


def test_caratteri():
    p = partita()
    x = dvw_scrivi.leggi(p)
    x["squadre"]["*"]["giocatori"][0].update(cognome="Šešelj Łódź", nome="Đorđević")
    x["video"] = "D:\\Łódź⧸gara.mp4"
    chiama("/api/scout/salva", {"path": p, "partita": x})
    y = dvw_scrivi.leggi(p)
    g = y["squadre"]["*"]["giocatori"][0]
    assert (g["cognome"], g["nome"]) == ("Šešelj Lódz", "Dordevic"), g
    assert y["video"] == "D:\\?ód??gara.mp4", y["video"]               # jolly di percorsi.trova_video
    assert testo_dvw.adattati("Łódź", "Forlì") == [["Łódź", "Lódz"]]
    assert "\u037e;".encode("cp1252", "dvw") == b"?;", "separatore di campo nato da un altro carattere"
    b = leggi(p).replace(b"Cognome2;", b"Cogn\x81\x8d\x8f\x90\x9d;")
    with open(p, "wb") as f:
        f.write(b)
    x = dvw_scrivi.leggi(p)
    x["righe"][2][12] = "321"
    chiama("/api/scout/salva", {"path": p, "partita": x})
    assert b"Cogn\x81\x8d\x8f\x90\x9d;" in leggi(p), "byte non definiti in cp1252 persi"


def test_video_accanto():
    """Video spostato: si trova con lo stesso nome nella cartella della partita; se manca, il controllo prima
    dell'esportazione dei montaggi dice quale file e quale percorso."""
    p = partita()
    x = dvw_scrivi.leggi(p)
    scritto = "Z:\\non\\esiste\\gara di prova.mp4"
    x["video"] = scritto
    chiama("/api/scout/salva", {"path": p, "partita": x})
    prima = leggi(p)
    st, r = chiama("/api/montaggio/video", {"paths": [p, p]})
    assert st == 200 and r["mancanti"] == [{"path": p, "file": os.path.basename(p), "da_convertire": False, "video": scritto}], r
    accanto = os.path.join(os.path.dirname(p), "gara di prova.mp4")
    with open(accanto, "wb") as f:
        f.write(b"x")
    assert studio.dvw_video(p) == accanto and studio.dvw_video_scritto(p) == scritto
    assert studio.info_dvw(p)["video_ok"]
    _, r = chiama("/api/montaggio/video", {"paths": [p]})
    assert r["mancanti"][0]["da_convertire"], r                        # trovato, ma non è un video riproducibile
    assert studio.percorsi.trova_video("Z:\\x\\gara ?i prova.mp4", os.path.dirname(p)) == accanto
    assert leggi(p) == prima, "la ricerca del video non scrive nel .dvw"


def test_host():
    for perc in ("/api/preferenze", "/", "/api/stagioni"):
        assert chiama(perc, host="sito-estraneo.example")[0] == 403, perc
        assert chiama(perc, host=f"localhost:{PORTA}")[0] == 200, perc


if __name__ == "__main__":
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    try:
        test_due_pagine()
        test_correzione()
        test_montaggi()
        test_file_in_lettura()
        n = test_insieme()
        test_versioni()
        test_caratteri()
        test_video_accanto()
        test_host()
        print(f"OK  salva_e_versioni (conflitti fra pagine, versioni, 45 modifiche insieme con {n} conflitti e nessuna persa, caratteri, Host)")
    finally:
        srv.shutdown()
        srv.server_close()
        shutil.rmtree(tmp, ignore_errors=True)
