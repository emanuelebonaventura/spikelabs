"""Suite di verifica unificata di SpikeLabs (sintassi Python/JS, test automatici, zero CDN).

Viene eseguita automaticamente da `distro.py crea` prima di pubblicare un aggiornamento su GitHub,
così non esce mai una versione con errori di sintassi o regressioni.

uso:
  python strumenti/verifica.py          stampa riepilogo umano (codice uscita 0 = tutto OK)
  python strumenti/verifica.py --json   stampa il risultato in JSON
"""
import json
import os
import py_compile
import re
import shutil
import subprocess
import sys
import time
from concurrent.futures import ThreadPoolExecutor

STRUMENTI = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(STRUMENTI)
STUDIO = os.path.join(ROOT, "dv4-studio")
MOTORE = os.path.join(ROOT, "dv4-vision-tracker")
WEB = os.path.join(STUDIO, "web")
TESTS = os.path.join(STUDIO, "tests")
IN_PARALLELO = 4
NO_WINDOW = subprocess.CREATE_NO_WINDOW if os.name == "nt" else 0


def _esegui(cmd, cwd=ROOT, timeout=60):
    t0 = time.monotonic()
    try:
        r = subprocess.run(cmd, cwd=cwd, capture_output=True, text=True, errors="replace",
                           timeout=timeout, creationflags=NO_WINDOW)
        return r.returncode == 0, round(time.monotonic() - t0, 2), (r.stdout + "\n" + r.stderr).strip()
    except subprocess.TimeoutExpired:
        return False, round(time.monotonic() - t0, 2), f"timeout dopo {timeout}s"


def controllo_py():
    t0 = time.monotonic()
    errori, n = [], 0
    for base in (STUDIO, MOTORE, STRUMENTI):
        if not os.path.isdir(base):
            continue
        for fn in sorted(os.listdir(base)):
            if not fn.endswith(".py"):
                continue
            p = os.path.join(base, fn)
            n += 1
            try:
                py_compile.compile(p, doraise=True)
            except py_compile.PyCompileError as e:
                errori.append(f"{os.path.relpath(p, ROOT)}: {e.msg}")
    dt = round(time.monotonic() - t0, 2)
    return {"nome": f"Sintassi Python ({n} file)", "ok": not errori, "s": dt,
            "dettaglio": "\n".join(errori[:10]) if errori else f"{n}/{n} OK"}


def controllo_js():
    node = shutil.which("node")
    if not node:
        return {"nome": "Sintassi JavaScript", "ok": False, "s": 0.0, "dettaglio": "node non trovato nel PATH"}
    t0 = time.monotonic()
    errori, n = [], 0
    for fn in sorted(os.listdir(WEB)):
        if not fn.endswith(".js"):
            continue
        p = os.path.join(WEB, fn)
        n += 1
        ok, _, out = _esegui([node, "--check", p], timeout=15)
        if not ok:
            errori.append(f"{fn}: {out[-300:]}")
    dt = round(time.monotonic() - t0, 2)
    return {"nome": f"Sintassi JavaScript ({n} file)", "ok": not errori, "s": dt,
            "dettaglio": "\n".join(errori[:10]) if errori else f"{n}/{n} OK"}


def controllo_cdn():
    t0 = time.monotonic()
    rx = re.compile(r"cdn\.jsdelivr\.net|unpkg\.com|cdnjs\.cloudflare\.com|fonts\.googleapis\.com|esm\.sh|ajax\.googleapis\.com", re.I)
    trovati = []
    for fn in sorted(os.listdir(WEB)):
        if not fn.endswith((".html", ".js", ".css")):
            continue
        with open(os.path.join(WEB, fn), encoding="utf-8", errors="ignore") as f:
            for i, line in enumerate(f, 1):
                if rx.search(line):
                    trovati.append(f"{fn}:{i}")
    return {"nome": "Dipendenze offline (zero CDN)", "ok": not trovati, "s": round(time.monotonic() - t0, 2),
            "dettaglio": ", ".join(trovati) if trovati else "0 riferimenti CDN"}


def esegui():
    """Controlli di sintassi, poi i test: ognuno è un processo a sé con porte e cartelle proprie, quindi girano a
    gruppi di IN_PARALLELO; i risultati restano nell'ordine scritto qui."""
    passi = [controllo_py(), controllo_js(), controllo_cdn()]
    lavori, node = [], shutil.which("node")
    if node:
        # replay e riprendi: motore contro partite di DV4 (dati non nel repository: senza, risultano "SALTATO")
        for t in ("parse.js", "arrivo_base.js", "colpo_muro.js", "annulla.js", "orario_codici.js", "replay.js", "riprendi.js", "analisi_gioco.js", "lettore.js", "bozza.js"):
            lavori.append((t, [node, os.path.join(TESTS, t)], STUDIO, 20))
    # compatibilita_dv4: i .dvw aperti e salvati restano identici a quelli di DV4; tabellino: 165 numeri uguali a DV4
    for t, to in (("live_e_distro.py", 30), ("distro_delta.py", 60), ("sicurezza_rete.py", 30), ("salva_e_versioni.py", 60), ("montaggio_video.py", 60),
                  ("copie_sicurezza.py", 60), ("panchina_stabilita.py", 60), ("motore_e_dvw.py", 30), ("bozza_server.py", 30),
                  ("compatibilita_dv4.py", 120), ("tabellino.py", 60), ("smoke_web.py", 60)):
        lavori.append((t, [sys.executable, os.path.join(TESTS, t)], ROOT, to))

    def prova(lavoro):
        nome, cmd, cwd, to = lavoro
        ok, dt, out = _esegui(cmd, cwd=cwd, timeout=to)
        ultima = [x for x in out.splitlines() if x.strip()]
        return {"nome": f"Test {nome}", "ok": ok, "s": dt, "dettaglio": (ultima[-1] if ultima else "") if ok else out[-500:]}
    t0 = time.monotonic()
    with ThreadPoolExecutor(max_workers=IN_PARALLELO) as ex:
        passi += list(ex.map(prova, [x for x in lavori if os.path.isfile(x[1][1])]))
    durata = round(sum(p["s"] for p in passi[:3]) + time.monotonic() - t0, 2)
    ok_tot = all(p["ok"] for p in passi)
    return {"ok": ok_tot, "passi": passi, "durata": durata}


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    res = esegui()
    if "--json" in sys.argv:
        print(json.dumps(res, ensure_ascii=False, indent=2))
    else:
        for p in res["passi"]:
            mark = "OK " if p["ok"] else "KO "
            print(f"[{mark}] {p['nome']} ({p['s']}s) — {p['dettaglio']}")
        print(f"\nEsito: {'TUTTO OK' if res['ok'] else 'ERRORI TROVATI'} ({res['durata']}s)")
    sys.exit(0 if res["ok"] else 1)
