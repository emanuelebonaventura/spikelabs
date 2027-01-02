"""Differenze fra Windows e Linux, tutte qui: avvio dei processi, cartella dei dati di questo PC, cestino, apertura di
una cartella, schede video, percorsi scritti da un altro sistema. Il resto del codice non chiede mai os.name per questo.

Solo libreria standard: lo importano SpikeLabs, il motore e i processi staccati.
"""
import glob
import os
import re
import shutil
import subprocess
import sys

WINDOWS = os.name == "nt"

# creationflags di subprocess. Su Linux devono valere 0 (un altro valore è un errore) e non c'è nessuna console da nascondere.
NASCOSTO = (0x08000000 | 0x00000200) if WINDOWS else 0         # CREATE_NO_WINDOW | CREATE_NEW_PROCESS_GROUP
SOTTOFONDO = (NASCOSTO | 0x00004000) if WINDOWS else 0         # + BELOW_NORMAL_PRIORITY_CLASS, ereditata dai figli


def basso(cmd):
    """Il comando a priorità sotto il normale. Windows la riceve da SOTTOFONDO, Linux da `nice` (stesso PID: nice
    lascia il posto al programma)."""
    if WINDOWS or not shutil.which("nice"):
        return list(cmd)
    return ["nice", "-n", "10", *cmd]


def staccato():
    """Argomenti di Popen per un processo che continua a girare quando chi lo ha avviato si chiude."""
    return {"creationflags": SOTTOFONDO} if WINDOWS else {"start_new_session": True}


def cartella_locale():
    """Dati di questo PC, fuori dalla cartella condivisa: %LOCALAPPDATA%\\SpikeLabs o ~/.local/share/SpikeLabs."""
    if WINDOWS:
        base = os.environ.get("LOCALAPPDATA") or os.path.expanduser("~")
    else:
        base = os.environ.get("XDG_DATA_HOME") or os.path.join(os.path.expanduser("~"), ".local", "share")
    return os.path.join(base, "SpikeLabs")


def python_di(venv, finestra=False):
    """L'eseguibile Python di un venv (può non esistere). finestra=True = senza console (pythonw, solo Windows)."""
    if WINDOWS:
        return os.path.join(venv, "Scripts", "pythonw.exe" if finestra else "python.exe")
    return os.path.join(venv, "bin", "python3")


def pacchetti_di(venv):
    """La cartella site-packages di un venv, '' se non c'è."""
    if WINDOWS:
        return os.path.join(venv, "Lib", "site-packages")
    v = sorted(glob.glob(os.path.join(glob.escape(venv), "lib", "python3*", "site-packages")))
    return v[-1] if v else ""


def apri(path):
    """Apre una cartella o un file con il programma del sistema."""
    if WINDOWS:
        os.startfile(path)  # noqa: S606
        return
    exe = shutil.which("xdg-open")
    if not exe:
        raise RuntimeError("xdg-open non trovato: cartella non aperta")
    subprocess.Popen([exe, path], stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                     start_new_session=True)


def nel_cestino(path):
    """Sposta nel cestino del desktop (Linux). Se non riesce solleva RuntimeError e non tocca niente."""
    exe = shutil.which("gio")
    if not exe:
        raise RuntimeError("cestino non disponibile (manca il comando gio)")
    r = subprocess.run([exe, "trash", "--", path], capture_output=True, text=True, errors="replace", timeout=120)
    if r.returncode or os.path.exists(path):
        raise RuntimeError("spostamento nel cestino non riuscito: " + (r.stderr.strip()[-200:] or "motivo sconosciuto"))


def schede_video():
    """Le schede video presenti ora, ordinate: servono solo a capire se sono cambiate."""
    if not WINDOWS:
        out = set()
        for d in glob.glob("/sys/class/drm/card[0-9]*/device"):
            try:
                with open(os.path.join(d, "vendor")) as v, open(os.path.join(d, "device")) as i:
                    out.add(f"{v.read().strip()}:{i.read().strip()}")
            except OSError:
                pass
        return sorted(out)
    try:
        r = subprocess.run(["powershell", "-NoProfile", "-Command", "(Get-CimInstance Win32_VideoController).Name"],
                           capture_output=True, text=True, timeout=20, creationflags=NASCOSTO)
        return sorted({x.strip() for x in r.stdout.splitlines() if x.strip()})
    except (OSError, subprocess.SubprocessError):
        return []


_UNITA = re.compile(r"^[A-Za-z]:[\\/]")


def nativo(path, radice=None, esiste=True):
    """Un percorso scritto su Windows, come si legge su questo sistema (su Windows resta com'è).

    Le barre diventano '/'. Con un'unità (C:\\...) e `radice` (la cartella di SpikeLabs) si cerca lo stesso ramo a
    partire dalle cartelle che contengono `radice`: un disco Windows montato su Linux si ritrova senza configurare
    niente. Se non c'è, il percorso torna com'era: lo si cercherà per nome. esiste=False: il primo ramo possibile,
    anche se il file non c'è più (appena spostato)."""
    if WINDOWS or not path or "\\" not in path:
        return path
    if not _UNITA.match(path):
        return path.replace("\\", "/")
    if radice:
        parti = [x for x in path[2:].replace("\\", "/").split("/") if x]
        d = os.path.abspath(radice)
        while os.path.dirname(d) != d:
            nome = os.path.basename(d).lower()
            for k in range(len(parti) - 1, -1, -1):
                if parti[k].lower() == nome:
                    p = os.path.join(d, *parti[k + 1:])
                    if not esiste or os.path.exists(p):
                        return p
            d = os.path.dirname(d)
    return path


def indirizzi_ipv4():
    """Indirizzi IPv4 delle schede di rete accese, senza loopback. Windows li dà dal nome del PC; su Linux il nome punta di
    solito a 127.0.1.1, quindi si leggono le schede (non le reti virtuali di contenitori e macchine virtuali)."""
    import socket
    out = []
    try:
        if WINDOWS:
            out = [x[4][0] for x in socket.getaddrinfo(socket.gethostname(), None, socket.AF_INET)]
        else:
            import psutil
            stato = psutil.net_if_stats()
            out = [a.address for n, aa in psutil.net_if_addrs().items() for a in aa
                   if a.family == socket.AF_INET and n in stato and stato[n].isup
                   and not n.startswith(("docker", "br-", "veth", "virbr", "podman"))]
    except (OSError, ImportError):
        pass
    return [ip for ip in dict.fromkeys(out) if not ip.startswith("127.")]


def browser():
    """Chrome o un browser della stessa famiglia su Linux (finestra --app), '' se non c'è."""
    for n in ("google-chrome-stable", "google-chrome", "chromium", "chromium-browser", "google-chrome-beta",
              "brave", "brave-browser", "microsoft-edge-stable", "microsoft-edge", "vivaldi-stable"):
        p = shutil.which(n)
        if p:
            return p
    return ""


if __name__ == "__main__":
    print(sys.platform, cartella_locale(), schede_video(), browser())
