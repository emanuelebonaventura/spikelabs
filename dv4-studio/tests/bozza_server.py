"""Scout automatico dal video, lato server: dati ricavati da uno scout, controllo dei dati, dove si scrive la bozza.
Lavora in una cartella temporanea; non avvia il motore. uso: python tests/bozza_server.py"""
import os
import sys
import tempfile

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.dirname(HERE))
import studio  # noqa: E402  (per primo: mette nel path la cartella del motore)
import bozza_partita as bp  # noqa: E402
import dvw_scrivi  # noqa: E402


def riga(codice, n=1, casa=(1, 2, 3, 4, 5, 6), osp=(11, 12, 13, 14, 15, 16)):
    f = [""] * 26
    f[0], f[7], f[8] = codice, "20.30.00", str(n)
    f[14:26] = [str(x) for x in (*casa, *osp)]
    return f


RIGHE = [riga("*P01>LUp"), riga("*z1>LUp"), riga("aP11>LUp"), riga("az1>LUp"), riga("a11SH-"), riga("ap00:01"), riga("aT"),
         riga("*c03:09"), riga("*P09"), riga("*p25:01"), riga("**1set", 2)]

# ---- dati ricavati da uno scout
P = bp.proposta(RIGHE)
assert len(P) == 1 and P[0]["ris"] == [25, 1] and P[0]["batte"] == "a" and P[0]["pal"] == {"*": 1, "a": 11}
assert P[0]["form"]["*"] == [1, 2, 3, 4, 5, 6]
assert [(e["tipo"], e["sq"], e["casa"], e["ospite"]) for e in P[0]["eventi"]] == [("T", "a", 0, 1), ("C", "*", 0, 1), ("P", "*", 0, 1)]
assert bp.proposta([]) == []

# ---- controllo dei dati
buono = {"set": [{"ris": [25, 21], "punti": [{"t": 10, "casa": 0, "ospite": 0, "batte": "*"}, {"t": 90, "casa": 3, "ospite": 2, "batte": "a"}]}]}
bp.controlla(buono)
for male in ({"set": []}, {"set": [{"ris": [25, 24]}]}, {"set": [{"ris": [12, 3]}]},
             {"set": [{"ris": [25, 21], "punti": [{"t": 10, "casa": 26, "ospite": 0, "batte": "*"}]}]},
             {"set": [{"ris": [25, 21], "punti": [{"t": 10, "casa": 9, "ospite": 2, "batte": "*"}, {"t": 90, "casa": 3, "ospite": 2, "batte": "a"}]}]}):
    try:
        bp.controlla(male)
    except ValueError:
        continue
    raise AssertionError(f"dati sbagliati accettati: {male}")

# ---- motore: la sequenza rispetta le regole e il cambio di campo si riconosce dal video
import numpy as np  # noqa: E402
import bozza  # noqa: E402


def partita_finta(finali, cambio, seme=0):
    """Battute ogni 25-35 s con la metà del campo giusta, più candidati falsi: (t, e, sequenza vera)."""
    rng, t, righe, vera = np.random.default_rng(seme), 100.0, [], []
    for i, (a, b) in enumerate(finali):
        esiti = list(rng.permutation([0] * a + [1] * b))
        ultimo = esiti.index(int(b > a))                               # l'ultimo punto è di chi vince il set
        esiti.append(esiti.pop(ultimo))
        batte, vicina = i % 2, i % 2 if cambio else 0
        vera.append([])
        for vince in esiti:
            righe.append((t, 2.0 if batte == vicina else -4.0, -4.0 if batte == vicina else 2.0))
            righe.append((t + 12, -3.0, -3.0))
            vera[-1].append((t, batte))
            batte, t = int(vince), t + rng.uniform(25, 35)
        t += 180
    T = np.array(righe)
    return T[:, 0], T[:, 1:].T, vera


for cambio in (True, False):
    finali = [(25, 20), (22, 25), (25, 18)]
    t, e, vera = partita_finta(finali, cambio)
    R, _, usato = bozza.battute(t, e, finali, None, prove=0)
    assert usato == cambio, f"cambio di campo: {usato} invece di {cambio}"
    assert R == vera, "sequenza di battute diversa da quella vera"
assert bozza.battute(*partita_finta([(25, 20)], False)[:2], [(25, 20)], False, prove=0)[2] is False

# ---- dove si scrive: mai sopra uno scout con codici, mai sopra una bozza modificata
studio._bozza_motore = lambda path, dest: None
with tempfile.TemporaryDirectory(prefix="sl_bozza_") as d:
    sq = {"codice": "AAA", "nome": "Casa", "giocatori": []}
    base = {"meta": {"data": "01/01/2027"}, "squadre": {"*": sq, "a": {**sq, "codice": "BBB", "nome": "Ospite"}}, "combinazioni": [], "chiamate": [],
            "video": "", "righe": []}
    vuota, piena = (os.path.join(d, "scout", n, f"&{n}.dvw") for n in ("vuota", "piena"))
    for f, righe in ((vuota, []), (piena, RIGHE)):
        os.makedirs(os.path.dirname(f))
        dvw_scrivi.scrivi(f, {**base, "righe": righe})
    prima = open(piena, "rb").read()
    assert studio.bozza_scrivi(vuota, RIGHE)["file"] == vuota and len(dvw_scrivi.leggi(vuota)["righe"]) == len(RIGHE)
    a = studio.bozza_scrivi(piena, RIGHE[:6])["file"]
    assert os.path.relpath(a, d) == os.path.join("scout", "piena - automatico", "&piena - automatico.dvw"), a
    assert studio.bozza_scrivi(piena, RIGHE)["file"] == a and len(dvw_scrivi.leggi(a)["righe"]) == len(RIGHE), "bozza non toccata: si riscrive"
    dvw_scrivi.scrivi(a, {**dvw_scrivi.leggi(a), "righe": RIGHE[:5]}, base=a)          # completata dall'utente
    sua = open(a, "rb").read()
    b = studio.bozza_scrivi(piena, RIGHE)["file"]
    assert b != a and open(a, "rb").read() == sua, "bozza modificata riscritta"
    assert open(piena, "rb").read() == prima, "scout di partenza modificato"
# ---- come su Windows: la sostituzione fallisce mentre un'altra lettura tiene aperto il file; salvataggi insieme, nessun campo perso
from concurrent.futures import ThreadPoolExecutor  # noqa: E402
vero, giri = os.replace, []


def occupato(a, b):
    giri.append(b)
    if len(giri) % 3:
        raise PermissionError(13, "file in uso", b)
    return vero(a, b)


with tempfile.TemporaryDirectory(prefix="sl_bozza_") as d:
    f = os.path.join(d, "scout", "x", "&x.dvw")
    os.makedirs(os.path.dirname(f))
    os.replace = occupato
    try:
        bp.salva(f, file="destinazione", versione="1")
        with ThreadPoolExecutor(8) as ex:
            list(ex.map(lambda i: bp.salva(f, dati={"set": [], "n": i}), range(24)))
    finally:
        os.replace = vero
    x = bp.leggi(f)
    assert x["file"] == "destinazione" and x["versione"] == "1" and "n" in x["dati"], x
print("OK bozza_server.py")
