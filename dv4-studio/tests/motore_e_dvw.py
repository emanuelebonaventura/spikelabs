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

import azioni  # noqa: E402
import battute  # noqa: E402
import converti  # noqa: E402
import pannello  # noqa: E402
import propaga  # noqa: E402
import rete_azioni  # noqa: E402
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


def test_tempi_attacchi():
    """Scelta dei secondi: i momenti segnalati dal modello, in ordine, con la probabilità entro 1 s."""
    tocco = lambda team, skill, ev="#": types.SimpleNamespace(team=team, skill=skill, eval=ev, video_time=None)
    veri = {"a": [103.0], "*": [107.0]}
    p = types.SimpleNamespace(first_mu=3.0, clock={}, side_key=lambda ra: 1,
                              features_batch=lambda t, team, s: np.column_stack([t, np.full(len(t), team == "a")]))
    ra = types.SimpleNamespace(set=1, number=1, serve=types.SimpleNamespace(video_time=100),
                               touches=[tocco("*", "S"), tocco("a", "R"), tocco("a", "A", "-"), tocco("*", "D"), tocco("*", "A")])

    def modello(X, forza=8.0):
        return np.array([forza if any(v <= t + 1e-6 < v + 1 for v in veri["a" if a else "*"]) else -4.0 for t, a in X])

    r = azioni.tempi_probabili(p, ra, modello)
    assert [t for t, _ in r] == [103, 107] and all(q > 0.95 for _, q in r), r
    assert azioni.place(p, ra, modello) == [103.5, 107.5]
    piatto = azioni.tempi_probabili(p, ra, lambda X: np.zeros(len(X)))      # il video non dice niente
    assert piatto[0][0] < piatto[1][0] and piatto[1][1] < 0.85, piatto
    # le reti si sommano: da sole bastano a spostare la scelta quando gli alberi non dicono niente
    con = azioni.tempi_probabili(p, ra, lambda X: np.zeros(len(X)), lambda X, dalla: modello(X, 20.0))
    assert [t for t, _ in con] == [103, 107], con


def test_reti_attacchi():
    """File delle reti: senza file o con altre feature si torna a solo LightGBM; il punteggio non dipende dal resto."""
    vecchio, rng = rete_azioni.PESI, np.random.default_rng(0)
    rete_azioni.PESI = os.path.join(tmp, "reti.npz")
    try:
        assert rete_azioni.carica(5) is None
        C, P = rete_azioni.CANALI, {"mu": np.zeros(5), "sd": np.ones(5)}
        P |= {"inp.weight": rng.normal(size=(C, 6, 1)) / 10, "inp.bias": np.zeros(C), "o.weight": rng.normal(size=(1, C, 1)) / 10, "o.bias": np.zeros(1)}
        for i in range(len(rete_azioni.DILATAZIONI)):
            P |= {f"b.{i}.weight": rng.normal(size=(C, C, 3)) / 10, f"b.{i}.bias": np.zeros(C), f"n.{i}.weight": np.ones(C), f"n.{i}.bias": np.zeros(C)}
        np.savez(rete_azioni.PESI, **{f"{n}/{k}": np.asarray(v, np.float32) for n in ("istanti", "sequenza") for k, v in P.items()})
        assert rete_azioni.carica(6) is None
        y = rete_azioni.carica(5)(rng.normal(size=(40, 5)), np.arange(40) * 0.2)
        assert y.shape == (40,) and np.isfinite(y).all()
    finally:
        rete_azioni.PESI = vecchio


if __name__ == "__main__":
    try:
        test_pannello()
        test_battute_zero_candidati()
        test_converti()
        test_stagioni_e_riordina()
        test_propaga_delta_lungo()
        test_tempi_attacchi()
        test_reti_attacchi()
        print("OK  motore_e_dvw (pannello, battute, tempi degli attacchi, converti, stagioni, riordina, propaga)")
    finally:
        shutil.rmtree(tmp, ignore_errors=True)
