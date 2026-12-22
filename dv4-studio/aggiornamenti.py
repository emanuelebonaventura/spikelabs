"""Pagina Preferenze → Aggiornamenti: ponte fra le API di studio.py e strumenti/distro.py."""
import os
import subprocess
import sys
import threading

HERE = os.path.dirname(os.path.abspath(__file__))
_AGG_LOCK = threading.Lock()
_AGG_LAV = {"stato": "pronto", "righe": [], "esito": None, "errore": ""}


def _distro():
    sp = os.path.join(os.path.dirname(HERE), "strumenti")
    if sp not in sys.path:
        sys.path.insert(0, sp)
    import distro
    return distro


def aggiornamenti_stato(controlla=False):
    return _distro().stato_api(controlla=controlla, inst=os.path.dirname(HERE))


def aggiornamenti_config(body):
    d = _distro()
    kw = {}
    if "tipo" in body and body["tipo"] in ("github", "cartella"):
        kw["tipo"] = body["tipo"]
    if "repo" in body:
        kw["repo"] = str(body["repo"] or "").strip() or d.REPO_DEF
    if "cartella" in body:
        kw["cartella"] = str(body["cartella"] or "").strip()
    if body.get("rimuovi_token"):
        kw["token"] = ""
    elif body.get("token"):
        kw["token"] = str(body["token"]).strip()
    d.salva_config(**kw)
    return d.stato_api(controlla=False)


def aggiornamenti_verifica():
    return _distro().esegui_verifica()


def aggiornamenti_lavoro():
    with _AGG_LOCK:
        return {"stato": _AGG_LAV["stato"], "righe": list(_AGG_LAV["righe"]),
                "esito": _AGG_LAV["esito"], "errore": _AGG_LAV["errore"]}


def aggiornamenti_pubblica(body):
    d = _distro()
    nota = str(body.get("nota") or "").strip()
    with _AGG_LOCK:
        if _AGG_LAV["stato"] == "in corso":
            return {"ok": False, "errore": "Pubblicazione già in corso"}
        _AGG_LAV.update({"stato": "in corso", "righe": ["Avvio pubblicazione…"], "esito": None, "errore": ""})

    def log(msg):
        with _AGG_LOCK:
            _AGG_LAV["righe"].append(str(msg))

    def gira():
        try:
            tipo, val = d.sorgente()
            res = d.crea_github(val, nota, verifica_prima=True, log=log, completo=bool(body.get("completo"))) \
                if tipo == "github" \
                else d.crea_cartella(val, nota, verifica_prima=True, log=log)
            with _AGG_LOCK:
                _AGG_LAV["stato"] = "fatto"
                _AGG_LAV["esito"] = res
        except Exception as e:
            with _AGG_LOCK:
                _AGG_LAV["stato"] = "errore"
                _AGG_LAV["errore"] = str(e)
                _AGG_LAV["righe"].append("Errore: " + str(e))

    threading.Thread(target=gira, daemon=True).start()
    return {"ok": True}


def aggiornamenti_installa(registrazione, spegni, ripristina=False):
    """registrazione = una registrazione è in corso o programmata; spegni = arresto del server, dopo la risposta."""
    if registrazione:
        raise ValueError("Registrazione in corso o programmata: fermarla prima di aggiornare")
    root = os.path.dirname(HERE)
    distro_py = os.path.join(root, "strumenti", "distro.py")
    pyw = os.path.join(os.path.dirname(sys.executable), "pythonw.exe")
    if not os.path.isfile(pyw):
        pyw = sys.executable
    cmd = "ripristina-e-riavvia" if ripristina else "aggiorna-e-riavvia"
    flags = (subprocess.CREATE_NEW_PROCESS_GROUP | subprocess.CREATE_NO_WINDOW) if os.name == "nt" else 0
    subprocess.Popen([pyw, distro_py, cmd, "--installazione", root],
                     cwd=root, stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                     creationflags=flags)
    spegni()
    return {"ok": True}
