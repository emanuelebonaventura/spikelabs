"""Copia pulita di SpikeLabs per un altro PC (l'utente 2026-10-16: "se voglio portare tutto sul nuovo PC tenendo solo
la season e non le partite/video?").

Entra: il programma (dv4-studio, motore dv4-vision-tracker), i predefiniti, il modello allenato e i modelli ONNX
per l'analisi video, le stagioni SENZA partite (stagione.json con squadre, combinazioni e chiamate, analisi e
montaggi salvati), tasti e impostazioni di questo PC, Installa SpikeLabs.bat, l'APK dell'app del telefono
(SpikeLabs Camera, cartella "App telefono"; la chiave di firma resta su questo PC).
Non entra: partite (.dvw) e cestino, video, analisi delle partite (dati/*.npz), Python (.venv), cache, manuali di
DV4 (Doc), ricerca, note di sviluppo. Il motore parte senza partite (dati/partite.json vuoto).

uso: python prepara_copia.py [cartella di destinazione]   (senza argomento: Downloads\\SpikeLabs - nuovo PC)
"""
import fnmatch
import json
import os
import re
import shutil
import sys

STRUMENTI = os.path.dirname(os.path.abspath(__file__))
QUI = os.path.dirname(STRUMENTI)                 # cartella Aquila (questo file sta in Aquila\strumenti)
STUDIO = os.path.join(QUI, "dv4-studio")
MOTORE = os.path.join(QUI, "dv4-vision-tracker")
SALTA = ["__pycache__", "*.bak", "*.tmp", "*.pyc", ".claude", ".git"]


def salta(nome):
    return any(fnmatch.fnmatch(nome, s) for s in SALTA)


def copia_file(src, dst):
    os.makedirs(os.path.dirname(dst), exist_ok=True)
    shutil.copy2(src, dst)


def copia_cartella(src, dst):
    shutil.copytree(src, dst, ignore=lambda d, nomi: [n for n in nomi if salta(n)], dirs_exist_ok=True)


def main(dest):
    if os.path.exists(dest) and os.listdir(dest):
        raise SystemExit(f"La cartella {dest} esiste già e non è vuota: scegline un'altra o svuotala.")
    os.makedirs(dest, exist_ok=True)
    for f in ("SpikeLabs.bat", "SpikeLabs.sh"):
        copia_file(os.path.join(QUI, f), os.path.join(dest, f))
    for f in ("Installa SpikeLabs.bat", "installa-linux.sh", "requirements.txt", "Collegamento sul Desktop.bat", "distro.py",
              "verifica.py", "Aggiorna SpikeLabs.bat", "Pubblica aggiornamento.bat"):
        if os.path.isfile(os.path.join(STRUMENTI, f)):
            copia_file(os.path.join(STRUMENTI, f), os.path.join(dest, "strumenti", f))

    # programma
    d = os.path.join(dest, "dv4-studio")
    for f in os.listdir(STUDIO):
        p = os.path.join(STUDIO, f)
        if f.endswith((".py", ".ps1")) or f in ("tasti.json", "impostazioni.json", "preferenze.json", "montaggi.json", "conversioni.json", "squadre-alias.json"):
            if os.path.isfile(p) and not salta(f):
                copia_file(p, os.path.join(d, f))
    for c in ("web", "predefiniti", "bin"):
        if os.path.isdir(os.path.join(STUDIO, c)):
            copia_cartella(os.path.join(STUDIO, c), os.path.join(d, c))

    # stagioni senza partite
    n_st = 0
    for st in os.listdir(os.path.join(STUDIO, "stagioni")):
        sp = os.path.join(STUDIO, "stagioni", st)
        if not os.path.isfile(os.path.join(sp, "stagione.json")):
            continue
        for f in ("stagione.json", "analisi.json", "montaggi.json", "fogli-gara.json", "montaggi-ruoli.json"):
            if os.path.isfile(os.path.join(sp, f)):
                copia_file(os.path.join(sp, f), os.path.join(d, "stagioni", st, f))
        os.makedirs(os.path.join(d, "stagioni", st, "scout"), exist_ok=True)
        n_st += 1

    # motore: codice, modello allenato, modelli ONNX per giocatori e palla
    m = os.path.join(dest, "dv4-vision-tracker")
    for f in os.listdir(MOTORE):
        if f.endswith(".py") and not salta(f):
            copia_file(os.path.join(MOTORE, f), os.path.join(m, f))
    for f in ("azioni_lgbm.txt", "battute_lgbm.txt", "palla_alta_lgbm.txt", "azioni_reti.npz", "azioni_info.json", "yolo11s_1280.onnx",
              "yolo11s_1280.ncnn.param", "yolo11s_1280.ncnn.bin", "vballnet_v4c.ncnn.param", "vballnet_v4c.ncnn.bin",
              "bozza_battute_lgbm.txt", "bozza_battute2_lgbm.txt", "bozza_attacchi_lgbm.txt", "bozza_attacchi2_lgbm.txt", "bozza_info.json"):
        src = os.path.join(MOTORE, "modelli", f)
        if os.path.isfile(src):
            copia_file(src, os.path.join(m, "modelli", f))
    est = os.path.join(MOTORE, "esterni", "fast-volleyball-tracking-inference")
    for f in ("LICENSE", "README.md"):
        if os.path.isfile(os.path.join(est, f)):
            copia_file(os.path.join(est, f), os.path.join(m, "esterni", "fast-volleyball-tracking-inference", f))
    copia_cartella(os.path.join(est, "models"), os.path.join(m, "esterni", "fast-volleyball-tracking-inference", "models"))
    os.makedirs(os.path.join(m, "dati", "calibrazioni"), exist_ok=True)
    with open(os.path.join(m, "dati", "partite.json"), "w", encoding="utf-8") as f:
        json.dump({"_nota": {"testo": "Partite del motore di questa installazione: le aggiunge SpikeLabs (Partite → Analisi video)."}},
                  f, ensure_ascii=False, indent=2)

    # app Android SpikeLabs Camera (telefono come telecamera): solo l'APK firmato più recente, mai la chiave di firma
    cam = os.path.join(QUI, "spikelabs-camera")
    apk = [f for f in (os.listdir(cam) if os.path.isdir(cam) else [])
           if f.lower().endswith(".apk") and "debug" not in f.lower()]
    versione = lambda f: [int(x) for x in re.findall(r"\d+", f)]
    if apk:
        f = max(apk, key=versione)
        copia_file(os.path.join(cam, f), os.path.join(dest, "App telefono", f))

    tot = sum(os.path.getsize(os.path.join(r, f)) for r, _, fs in os.walk(dest) for f in fs)
    print(f"Copia pronta in {dest}: {n_st} stagioni senza partite, {tot / 1e6:.0f} MB.")


if __name__ == "__main__":
    dest = sys.argv[1] if len(sys.argv) > 1 else os.path.join(os.path.dirname(QUI), "SpikeLabs - nuovo PC")
    main(os.path.abspath(dest))
