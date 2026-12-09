"""Test unitari automatici per motore CV/ML (`pannello`, `battute`, `sincronizza`) e moduli `.dvw`
(`converti`, `propaga`, `stagioni`, `riordina`) su file temporanei isolati.
"""
import os
import shutil
import sys
import tempfile
import types
import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
STUDIO = os.path.dirname(HERE)
ROOT = os.path.dirname(STUDIO)
sys.path.insert(0, STUDIO)
sys.path.insert(0, os.path.join(ROOT, "dv4-vision-tracker"))

import battute  # noqa: E402
import converti  # noqa: E402
import pannello  # noqa: E402
import propaga  # noqa: E402
import riordina  # noqa: E402
import stagioni  # noqa: E402

tmp = tempfile.mkdtemp(prefix="sl_test_motore_")


def test_pannello():
    old_log = pannello.LOG_DIR
    pannello.LOG_DIR = tmp
    try:
        # 0/0 min (video < 30s) non deve sollevare ZeroDivisionError
        with open(os.path.join(tmp, "persone_t0.txt"), "w", encoding="utf-8") as f:
            f.write("  0/0 min (5 s)\n")
        st, pct, _ = pannello.step_status("persone", "t0", {})
        assert st == "incorso" and pct == 0.0, (st, pct)

        # Crash in analisi unificata deve segnalare "errore" anche sul secondo passo (palla)
        with open(os.path.join(tmp, "palla_t1.txt"), "w", encoding="utf-8") as f:
            f.write("avvio analisi unificata…\n")
        with open(os.path.join(tmp, "unificato_t1.err"), "w", encoding="utf-8") as f:
            f.write("Traceback (most recent call last):\nRuntimeError: boom\n")
        st, _, _ = pannello.step_status("palla", "t1", {})
        assert st == "errore", f"Atteso errore su passo 2 unificato, avuto {st}"
    finally:
        pannello.LOG_DIR = old_log


def test_battute_zero_candidati():
    dummy_row = types.SimpleNamespace(index=0, code="*05SH-")
    dummy_s = types.SimpleNamespace(video_time=10, team="*", row=dummy_row)
    dummy_ra = types.SimpleNamespace(serve=dummy_s, touches=[dummy_s], set=1, number=1)
    dummy_p = types.SimpleNamespace(
        m=types.SimpleNamespace(rallies=[dummy_ra]),
        pt=np.array([0.0, 200.0]),
        cambio_campo=False,
        side_key=lambda ra: ra.set,
    )
    old_punt = battute.punteggi
    battute.punteggi = lambda p, model, rs, fine, log=print: (
        np.array([0.0, 2.0, 4.0]),
        np.array([-5.0, -5.0, -5.0]),
        np.array([-5.0, -5.0, -5.0]),
    )
    try:
        res = battute.riallinea(dummy_p, None, log=lambda *a: None)
        assert res == {}, f"Atteso dict vuoto su 0 candidati, avuto {res}"
    finally:
        battute.punteggi = old_punt


def test_converti():
    dvw_in = os.path.join(tmp, "in.dvw")
    dvw_out = os.path.join(tmp, "out.dvw")
    with open(dvw_in, "w", encoding="cp1252", newline="\r\n") as f:
        f.write("[3ATTACKCOMBINATION]\nX5;4;L;T;Tesa;;0;;F;\n[3SETTERCALL]\nK1;1;Fast;;0;;;;;\n"
                "[3SCOUT]\n*02AT#X5;;;;;;;20.00.00;1;0;0;;;;;\n*02ST#X5;;;;;;;20.00.00;1;0;0;;;;;\n")
    st = {
        "combinazioni": [{"codice": "A", "zona": 4, "lato": "L", "tipo": "T", "descrizione": "A",
                          "note": "", "colore": 0, "punto": "", "attaccante": "F"}],
        "chiamate": [],
    }
    converti.converti(st, dvw_in, dvw_out, {"X5": "A"}, adatta=False)
    with open(dvw_out, encoding="cp1252") as f:
        sc = [l.split(";")[0] for l in f.read().splitlines() if l.startswith("*")]
    assert sc == ["*02AT#A", "*02ST#X5"], f"Conversione errata: {sc}"


def test_stagioni_e_riordina():
    assert stagioni.slug("..") == "Stagione"
    assert stagioni.slug(".") == "Stagione"
    assert stagioni.slug("  Serie B 2026  ") == "Serie B 2026"
    for ext in (".posizioni.json", ".partita.json", ".telefono.json", ".mancanti.json"):
        assert ext in riordina.ACCESSORI, f"Accessorio mancante in riordina: {ext}"


def test_propaga_delta_lungo():
    p_dest = os.path.join(tmp, "dest.dvw")
    with open(p_dest, "w", encoding="cp1252", newline="\r\n") as f:
        f.write("[3SCOUT]\n*02AT#X5;;;;;;;;;;;;;;;\n")
    v = [["*02AT#X5"] + [""] * 15]
    w = [["*02AT#X5" + "X" * 25] + [""] * 15]
    res = propaga.propaga(v, w, p_dest)
    assert res["modificate"] == 1, res


if __name__ == "__main__":
    try:
        test_pannello()
        test_battute_zero_candidati()
        test_converti()
        test_stagioni_e_riordina()
        test_propaga_delta_lungo()
        print("OK  motore_e_dvw (pannello, battute, converti, stagioni, riordina, propaga)")
    finally:
        shutil.rmtree(tmp, ignore_errors=True)
