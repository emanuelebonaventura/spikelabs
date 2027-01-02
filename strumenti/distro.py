"""Aggiornamenti di SpikeLabs fra più PC tramite GitHub Releases (predefinito) oppure cartella sincronizzata.

Come funziona su GitHub Releases (repo privato o pubblico, es. emanuelebonaventura/spikelabs):
  - Gli asset pesanti che cambiano di rado (> 2 MB: cloudflared.exe, modelli ONNX) stanno nella
    release condivisa `assets-pesanti` con nome `h_<sha256[:16]>.bin`: si caricano e scaricano UNA VOLTA SOLA.
  - Ogni nuova versione `v<AAAA.MM.GG-HHMM>` carica solo `manifest.json` e `codice.zip` con i SOLI file leggeri
    cambiati (2026-12-04; prima tutti). Nel manifest un file invariato ha `pack: "codice@<tag>"` = sta nel codice.zip
    della release <tag>, dove e' cambiato l'ultima volta: un PC indietro di piu' versioni li prende da li'. Per questo
    le release vecchie NON vanno cancellate.
  - Il pacchetto di installazione completo sta nella release fissa `installazione` (sempre l'ultimo, nome
    `SpikeLabs-installazione.zip`): si rifa' solo se cambiano i file pesanti, se manca, o con `--completo`.
  - Prima di pubblicare esegue automaticamente `strumenti/verifica.py` (sintassi + test): se qualcosa fallisce
    blocca la pubblicazione.
  - Sul PC che riceve non serve nemmeno `gh`: basta la libreria standard Python (usa il token salvato nelle
    Preferenze oppure `gh auth token` se `gh` è configurato).
  - Include anche l'elenco squadre/rose delle stagioni (`dv4-studio/stagioni/<nome>/stagione.json`, con combinazioni
    e chiamate), `tasti.json`, `impostazioni.json` e `preferenze.json`. Non tocca mai partite (`.dvw` in `scout/`),
    cestino, analisi/montaggi salvati, video, cartelle video locali, `conversioni.json`, `squadre-alias.json` o dati
    del motore, e non elimina mai stagioni presenti sul PC che riceve.
    Prima di applicare salva una copia di sicurezza per il ripristino in 1 clic.

Windows e Linux (stessa release, stesso manifest):
  - `SISTEMI` dice quali file servono a un solo sistema. Nel manifest i file comuni e quelli di Windows stanno in `file`
    (i secondi con `os: windows`), quelli di Linux in `file_linux`: una versione vecchia di questo programma, che
    conosce solo `file`, non li scarica.
  - Chi riceve prende i comuni e i suoi (`per_questo_pc`). Un file dell'altro sistema si aggiorna solo se c'e' gia' e non
    si toglie mai: la stessa cartella puo' servire Windows e Linux sullo stesso PC.
  - Nella release `installazione` c'e' un pacchetto per sistema.

uso:
  python distro.py crea [-m "nota"] [--repo owner/name | --cartella C] [--senza-verifica] [--completo]
  python distro.py aggiorna [--repo owner/name | --cartella C] [--installazione I] [--si]
  python distro.py avvio                                  da SpikeLabs.bat: chiede solo se c'è una versione nuova
  python distro.py aggiorna-e-riavvia [--installazione I] da UI: attende chiusura server, aggiorna e riapre
  python distro.py ripristina [--si]
  python distro.py ripristina-e-riavvia [--installazione I]
  python distro.py stato
"""
import datetime
import fnmatch
import glob
import hashlib
import http.client
import json
import os
import re
import shutil
import socket
import subprocess
import sys
import tempfile
import time
import urllib.error
import urllib.parse
import urllib.request
import zipfile

QUI = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))   # cartella Aquila (questo file sta in strumenti)
WINDOWS = os.name == "nt"
# come sistema.cartella_locale e sistema.python_di: questo file resta indipendente dal programma che aggiorna
LOCALE = os.path.join(os.environ.get("LOCALAPPDATA", os.path.expanduser("~")) if WINDOWS else
                      os.environ.get("XDG_DATA_HOME") or os.path.join(os.path.expanduser("~"), ".local", "share"), "SpikeLabs")
CONFIG = os.path.join(LOCALE, "aggiornamenti.json")
BACKUP = os.path.join(LOCALE, "aggiornamenti")
ESITO_FILE = os.path.join(LOCALE, "ultimo_aggiornamento.json")
NOME_CARTELLA = "SpikeLabs aggiornamenti"
REPO_DEF = "emanuelebonaventura/spikelabs"
TAG_PESANTI = "assets-pesanti"
TAG_INSTALLAZIONE = "installazione"
NOME_INSTALLAZIONE = "SpikeLabs-installazione.zip"                # Windows (nome di sempre)
PACCHETTI = {"windows": NOME_INSTALLAZIONE, "linux": "SpikeLabs-installazione-Linux.zip"}
QUESTO = "windows" if WINDOWS else "linux"
# file che servono a un solo sistema; tutti gli altri sono comuni
SISTEMI = {"windows": ("*.bat", "*.cmd", "*.ps1", "*.exe", "*.dll"),
           "linux": ("*.sh", "*.ncnn.param", "*.ncnn.bin", "*/esporta_ncnn.py")}
SOGLIA_PESANTE = 2_000_000
SALTA = ["__pycache__", "*.bak", "*.tmp", "*.pyc", ".claude", ".git"]
MODELLO = (
    "dv4-vision-tracker/modelli/azioni_lgbm.txt",
    "dv4-vision-tracker/modelli/battute_lgbm.txt",
    "dv4-vision-tracker/modelli/palla_alta_lgbm.txt",
    "dv4-vision-tracker/modelli/azioni_reti.npz",
    "dv4-vision-tracker/modelli/azioni_info.json",
)
VERSIONI_TENUTE = 10
BACKUP_TENUTI = 3
NO_WINDOW = subprocess.CREATE_NO_WINDOW if os.name == "nt" else 0
_GH_TOKEN_CACHE = None
_RAPIDO = False     # controllo all'avvio: tempi brevi, un tentativo, così SpikeLabs non resta fermo ad aspettare la rete


# ---------- utilità ----------
def salta(nome):
    return any(fnmatch.fnmatch(nome, s) for s in SALTA)


DATI_SYNC = ("dv4-studio/tasti.json", "dv4-studio/impostazioni.json", "dv4-studio/preferenze.json")


def sistema_di(rel):
    """"windows", "linux" o None (file comune) per un file del programma."""
    return next((s for s, schemi in SISTEMI.items() if any(fnmatch.fnmatch(rel, x) for x in schemi)), None)


def _tutti_i_file(man):
    """I file di tutti i sistemi di un manifest (anche di quelli vecchi, senza `file_linux`)."""
    return {**(man or {}).get("file", {}), **(man or {}).get("file_linux", {})}


def _dividi(file_man):
    """Le voci `file` e `file_linux` del manifest da {percorso: dati}."""
    for rel, x in file_man.items():
        if sistema_di(rel):
            x["os"] = sistema_di(rel)
    return {"file": {r: x for r, x in file_man.items() if x.get("os") != "linux"},
            "file_linux": {r: x for r, x in file_man.items() if x.get("os") == "linux"}}


def per_questo_pc(man, inst=None, so=None):
    """Il manifest con i soli file che servono a questo sistema in `file`, piu' quelli dell'altro che in `inst` ci sono gia'.
    `_altri` = i file lasciati fuori: non vanno ne' scaricati ne' tolti."""
    so = so or QUESTO
    tutti = _tutti_i_file(man)
    mio = {r: x for r, x in tutti.items() if x.get("os") in (None, so)
           or (inst and os.path.isfile(os.path.join(inst, *r.split("/"))))}
    return {**{k: v for k, v in man.items() if k != "file_linux"}, "file": mio, "_altri": sorted(set(tutti) - set(mio))}


def _dell_altro_sistema(el, vecchi, tag=""):
    """Le voci della release precedente che su questo PC non ci sono perche' servono solo all'altro sistema (qui non si
    scaricano): pubblicando da qui restano nella release com'erano."""
    out = {}
    for rel, x in vecchi.items():
        if rel not in el and sistema_di(rel) not in (None, QUESTO):
            out[rel] = {**x, "pack": f"codice@{tag}"} if x.get("pack") == "codice" and tag else dict(x)
    return out


def _senza_interni(man):
    """Il manifest da scrivere in versione.json."""
    return {k: v for k, v in man.items() if not k.startswith("_")}


def _e_stagione(rel):
    return rel.startswith("dv4-studio/stagioni/") and rel.endswith("/stagione.json") and rel.count("/") == 3


def _e_dati_sync(rel):
    return _e_stagione(rel) or rel in DATI_SYNC


def _unisci_dati(rel, locale, remoto):
    """Unione di un file dati modificato su questo PC con quello della release: vince sempre il locale, dalla
    release si aggiunge solo quello che qui manca (squadre, giocatori per numero, combinazioni e chiamate per codice,
    tasti per azione, chiavi di impostazioni e preferenze). Restituisce (risultato, numero di voci aggiunte).
    Così una squadra o un giocatore aggiunti sul portatile non spariscono con l'aggiornamento (2026-11-27)."""
    if not isinstance(locale, dict) or not isinstance(remoto, dict):
        return locale, 0
    import copy
    out, n = copy.deepcopy(locale), 0
    if _e_stagione(rel):
        sq = out.setdefault("squadre", {})
        for cod, t in (remoto.get("squadre") or {}).items():
            if cod not in sq:
                sq[cod] = t
                n += 1
                continue
            numeri = {g.get("numero") for g in sq[cod].get("giocatori") or []}
            for g in t.get("giocatori") or []:
                if g.get("numero") not in numeri:
                    sq[cod].setdefault("giocatori", []).append(g)
                    numeri.add(g.get("numero"))
                    n += 1
        for k in ("combinazioni", "chiamate"):
            codici = {c.get("codice") for c in out.get(k) or []}
            for c in remoto.get(k) or []:
                if c.get("codice") not in codici:
                    out.setdefault(k, []).append(c)
                    codici.add(c.get("codice"))
                    n += 1
        return out, n
    if rel == "dv4-studio/tasti.json":
        lay = out.setdefault("layout", {})
        azioni = set(lay.values())
        for tasto, az in (remoto.get("layout") or {}).items():
            if tasto not in lay and az not in azioni:
                lay[tasto] = az
                azioni.add(az)
                n += 1
        return out, n
    for k, v in remoto.items():
        if k not in out:
            out[k] = v
            n += 1
    return out, n


def _riepilogo_stagioni(el):
    righe = []
    for rel, src in sorted(el.items()):
        if not _e_stagione(rel):
            continue
        d = leggi_json(src, {}) or {}
        nome = d.get("nome") or rel.split("/")[2]
        sq = d.get("squadre") or {}
        righe.append(f"{nome} ({len(sq)} squadre)")
    return righe


def impronta(path):
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for b in iter(lambda: f.read(1 << 20), b""):
            h.update(b)
    return h.hexdigest()


_TESTO = {".py", ".js", ".mjs", ".html", ".css", ".json", ".md", ".txt", ".ps1", ".bat", ".cmd", ".sh",
          ".kt", ".kts", ".xml", ".gradle", ".properties", ".pro", ".csv", ".svg", ".ini", ".cfg", ".toml", ".yml"}


def uguale_a(path, x):
    """Il file locale è quello della release (x = {"h", "n"})? Per i file di testo vale anche con l'altro fine
    riga (CRLF/LF): git con core.autocrlf riscrive i sorgenti in CRLF e il contenuto resta lo stesso."""
    if not os.path.isfile(path):
        return False
    n = os.path.getsize(path)
    if n == x["n"] and impronta(path) == x["h"]:
        return True
    if os.path.splitext(path)[1].lower() not in _TESTO or n > SOGLIA_PESANTE or x["n"] > SOGLIA_PESANTE:
        return False
    with open(path, "rb") as f:
        dati = f.read()
    if b"\0" in dati:
        return False
    lf = dati.replace(b"\r\n", b"\n")
    for v in (lf, lf.replace(b"\n", b"\r\n")):
        if len(v) == x["n"] and hashlib.sha256(v).hexdigest() == x["h"]:
            return True
    return False


def leggi_json(path, predef=None):
    try:
        with open(path, encoding="utf-8") as f:
            return json.load(f)
    except (OSError, ValueError):
        return predef


def scrivi_json(path, dati):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    tmp = path + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(dati, f, ensure_ascii=False, indent=1)
    os.replace(tmp, path)


def config():
    return leggi_json(CONFIG, {}) or {}


def salva_config(**kw):
    c = config()
    for k, v in kw.items():
        if v is None:
            continue
        if v == "" and k in ("token", "cartella"):
            c.pop(k, None)
        else:
            c[k] = v
    scrivi_json(CONFIG, c)
    return c


def trova_drive():
    """Cartella "Il mio Drive" di Google Drive per desktop (lettera di unità a scelta di Drive)."""
    for l in "GHIJKLMNOPQRSTUVWXYZDEF":
        for n in ("Il mio Drive", "My Drive"):
            p = f"{l}:\\{n}"
            if os.path.isdir(p):
                return p
    return None


def cartella_aggiornamenti(arg=None):
    if arg:
        return os.path.abspath(arg)
    c = config().get("cartella")
    if c:
        return c
    d = trova_drive()
    return os.path.join(d, NOME_CARTELLA) if d else None


def sorgente(repo_arg=None, cartella_arg=None):
    """Restituisce (tipo, valore): ('github', 'owner/repo') oppure ('cartella', percorso)."""
    if repo_arg:
        return "github", repo_arg.strip()
    if cartella_arg:
        return "cartella", os.path.abspath(cartella_arg)
    # 2026-11-28: GitHub è il canale di serie. Prima, su un PC con Google Drive installato e senza configurazione,
    # si sceglieva la cartella di Drive (vuota dal passaggio a GitHub) e l'aggiornamento "non trovava mai la versione".
    c = config()
    if c.get("tipo") == "cartella" and c.get("cartella") and os.path.isfile(os.path.join(c["cartella"], "ultima.json")):
        return "cartella", c["cartella"]
    return "github", (c.get("repo") or REPO_DEF).strip()


def server_acceso():
    try:
        with socket.create_connection(("127.0.0.1", 8765), timeout=0.3):
            return True
    except OSError:
        return False


def _quando():
    return time.strftime("%d/%m %H:%M:%S")


def esito_ok_se_errore(msg):
    """Un controllo riuscito toglie l'errore rimasto da un controllo precedente (l'utente 2026-11-28: "ho sempre la
    scritta connessione timed out anche se ricevo update")."""
    prec = leggi_json(ESITO_FILE) or {}
    if prec.get("ok") is False:
        scrivi_json(ESITO_FILE, {"ok": True, "quando": _quando(), "msg": msg})


def mb(n):
    return f"{n / 1e6:.1f} MB" if n >= 1e5 else f"{n / 1e3:.0f} kB"


# ---------- GitHub REST API (stdlib pura: sul portatile non serve gh) ----------
class _NoAuthCrossHostRedirect(urllib.request.HTTPRedirectHandler):
    """Evita di inoltrare Authorization al redirect firmato su objects.githubusercontent.com."""
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        nreq = super().redirect_request(req, fp, code, msg, headers, newurl)
        if nreq is not None:
            h1 = urllib.parse.urlparse(req.full_url).hostname
            h2 = urllib.parse.urlparse(newurl).hostname
            if h1 != h2:
                nreq.remove_header("Authorization")
                nreq.remove_header("authorization")
        return nreq


_OPENER = urllib.request.build_opener(_NoAuthCrossHostRedirect)


def github_token():
    """Token GitHub: da aggiornamenti.json, da ambiente, oppure da `gh auth token`."""
    global _GH_TOKEN_CACHE
    c = config().get("token")
    if c:
        return c.strip(), "salvato"
    for k in ("SPIKELABS_GH_TOKEN", "GH_TOKEN", "GITHUB_TOKEN"):
        if os.environ.get(k):
            return os.environ[k].strip(), "env"
    if _GH_TOKEN_CACHE is not None:
        return _GH_TOKEN_CACHE, ("gh" if _GH_TOKEN_CACHE else "assente")
    gh = shutil.which("gh")
    if gh:
        try:
            # al primo avvio gh.exe può essere lento (antivirus): con il timeout non si memorizza "assente",
            # così la richiesta dopo lo richiede invece di restare senza token
            r = subprocess.run([gh, "auth", "token"], capture_output=True, text=True, timeout=15, creationflags=NO_WINDOW)
            if r.returncode == 0 and r.stdout.strip():
                _GH_TOKEN_CACHE = r.stdout.strip()
                return _GH_TOKEN_CACHE, "gh"
        except (OSError, subprocess.SubprocessError):
            return "", "assente"
    _GH_TOKEN_CACHE = ""
    return "", "assente"


def _gh_api(path, token="", method="GET", data=None, ctype="application/json", accept="application/vnd.github+json", timeout=25):
    url = path if path.startswith("http") else f"https://api.github.com{path}"
    hdr = {"User-Agent": "SpikeLabs-Updater", "Accept": accept, "X-GitHub-Api-Version": "2022-11-28"}
    if token:
        hdr["Authorization"] = f"Bearer {token}"
    body = None
    if data is not None:
        body = json.dumps(data).encode("utf-8") if isinstance(data, (dict, list)) else data
        hdr["Content-Type"] = ctype
        hdr["Content-Length"] = str(len(body))
    if _RAPIDO:
        timeout = min(timeout, 6)
    # la prima connessione può cadere (antivirus che ispeziona il TLS, DNS o proxy ancora freddi): si riprova.
    # POST no: creerebbe due volte la stessa cosa.
    tentativi = 1 if method == "POST" else (2 if _RAPIDO else 3)
    for i in range(tentativi):
        req = urllib.request.Request(url, data=body, headers=hdr, method=method)
        try:
            with _OPENER.open(req, timeout=timeout) as r:
                raw = r.read()
                return r.status, (json.loads(raw.decode("utf-8")) if accept.endswith("json") and raw else raw)
        except urllib.error.HTTPError as e:
            msg = e.read().decode("utf-8", "replace")[:300]
            try:
                msg = json.loads(msg).get("message", msg)
            except ValueError:
                pass
            if e.code in (502, 503, 504) and i + 1 < tentativi:
                time.sleep(1.0 * (i + 1))
                continue
            raise RuntimeError(f"GitHub HTTP {e.code}: {msg}") from e
        except (urllib.error.URLError, http.client.HTTPException, OSError) as e:
            if i + 1 < tentativi:
                time.sleep(1.0 * (i + 1))
                continue
            motivo = getattr(e, "reason", None) or e
            raise RuntimeError(f"Connessione a GitHub non riuscita: {motivo}") from e


def _gh_download_asset(repo, asset_id, token, dest_path, timeout=300, tentativi=3, prog=None):
    url = f"https://api.github.com/repos/{repo}/releases/assets/{asset_id}"
    hdr = {"User-Agent": "SpikeLabs-Updater", "Accept": "application/octet-stream", "X-GitHub-Api-Version": "2022-11-28"}
    if token:
        hdr["Authorization"] = f"Bearer {token}"
    ultimo = None
    if _RAPIDO:
        tentativi, timeout = 2, min(timeout, 8)
    for i in range(tentativi):
        try:
            req = urllib.request.Request(url, headers=hdr)
            with _OPENER.open(req, timeout=timeout) as r, open(dest_path, "wb") as f:
                if prog is None:
                    shutil.copyfileobj(r, f, 1 << 18)
                else:
                    tot = int(r.headers.get("Content-Length") or 0)
                    fatto = 0
                    while True:
                        b = r.read(1 << 18)
                        if not b:
                            break
                        f.write(b)
                        fatto += len(b)
                        prog(fatto, tot)
            return
        except (urllib.error.URLError, http.client.HTTPException, OSError) as e:
            ultimo = e
            if isinstance(e, urllib.error.HTTPError) and e.code in (401, 403, 404):
                raise RuntimeError(f"GitHub HTTP {e.code} durante il download asset") from e
            if i + 1 < tentativi:
                time.sleep(1 if _RAPIDO else 2 * (i + 1))
    raise RuntimeError(f"Download da GitHub non riuscito: {ultimo}") from ultimo


def _gh_upload_asset(upload_url, name, src_path, token):
    base = upload_url.split("{", 1)[0]
    url = f"{base}?name={urllib.parse.quote(name)}"
    size = os.path.getsize(src_path)
    hdr = {
        "User-Agent": "SpikeLabs-Updater",
        "Accept": "application/vnd.github+json",
        "Authorization": f"Bearer {token}",
        "Content-Type": "application/octet-stream",
        "Content-Length": str(size),
        "X-GitHub-Api-Version": "2022-11-28",
    }
    with open(src_path, "rb") as f:
        req = urllib.request.Request(url, data=f, headers=hdr, method="POST")
        with _OPENER.open(req, timeout=300) as r:
            return json.loads(r.read().decode("utf-8"))


def _gh_ensure_release(repo, tag, titolo, note, token, ultima=True):
    try:
        _, rel = _gh_api(f"/repos/{repo}/releases/tags/{urllib.parse.quote(tag)}", token)
        return rel
    except RuntimeError as e:
        if "HTTP 404" not in str(e):
            raise
    _, rel = _gh_api(f"/repos/{repo}/releases", token, method="POST",
                     data={"tag_name": tag, "name": titolo, "body": note, "draft": False, "prerelease": False,
                           "make_latest": "true" if ultima else "false"})
    return rel


def _gh_ultima_release(repo, token):
    """Restituisce (release_json, manifest_dict, rel_pesanti_json_o_None)."""
    _, rels = _gh_api(f"/repos/{repo}/releases?per_page=20", token)
    pesanti = next((r for r in rels if r.get("tag_name") == TAG_PESANTI), None)
    if pesanti is None:
        try:
            _, pesanti = _gh_api(f"/repos/{repo}/releases/tags/{TAG_PESANTI}", token)
        except RuntimeError as e:
            if "HTTP 404" not in str(e):
                raise
            pesanti = None
    for r in rels:
        if r.get("draft") or r.get("tag_name") in (TAG_PESANTI, TAG_INSTALLAZIONE):
            continue
        asset_m = next((a for a in r.get("assets", []) if a.get("name") == "manifest.json"), None)
        if not asset_m:
            continue
        tmp = tempfile.NamedTemporaryFile(delete=False, suffix=".json")
        tmp.close()
        try:
            _gh_download_asset(repo, asset_m["id"], token, tmp.name, timeout=20)
            man = leggi_json(tmp.name)
        finally:
            try:
                os.remove(tmp.name)
            except OSError:
                pass
        if man:
            return r, man, pesanti
    return None, None, pesanti


# ---------- elenco del programma (PC che pubblica) ----------
def elenco_programma(inst):
    """{percorso relativo con "/": percorso sul disco}. Stesse regole di prepara_copia.py per il programma."""
    out = {}

    def f(rel, src=None):
        src = src or os.path.join(inst, *rel.split("/"))
        if os.path.isfile(src) and not salta(os.path.basename(src)):
            out[rel] = src

    def d(rel):
        base = os.path.join(inst, *rel.split("/"))
        for r, dirs, fs in os.walk(base):
            dirs[:] = [x for x in dirs if not salta(x)]
            for n in fs:
                f(os.path.relpath(os.path.join(r, n), inst).replace("\\", "/"))

    f("SpikeLabs.bat")
    f("SpikeLabs.sh")
    for n in os.listdir(os.path.join(inst, "strumenti")):
        f("strumenti/" + n)
    st = os.path.join(inst, "dv4-studio")
    for n in os.listdir(st):
        if n.endswith((".py", ".ps1")) or n in ("tasti.json", "impostazioni.json", "preferenze.json"):
            f("dv4-studio/" + n)
    for c in ("web", "predefiniti", "bin"):
        d("dv4-studio/" + c)
    stag = os.path.join(st, "stagioni")
    if os.path.isdir(stag):
        for n in sorted(os.listdir(stag)):
            if salta(n) or n.startswith("."):
                continue
            p_st = os.path.join(stag, n, "stagione.json")
            if os.path.isfile(p_st):
                f(f"dv4-studio/stagioni/{n}/stagione.json", p_st)
    mo = os.path.join(inst, "dv4-vision-tracker")
    for n in os.listdir(mo):
        if n.endswith(".py"):
            f("dv4-vision-tracker/" + n)
    for n in ("azioni_lgbm.txt", "battute_lgbm.txt", "palla_alta_lgbm.txt", "azioni_reti.npz", "azioni_info.json", "yolo11s_1280.onnx",
              "yolo11s_1280.ncnn.param", "yolo11s_1280.ncnn.bin", "vballnet_v4c.ncnn.param", "vballnet_v4c.ncnn.bin",
              "bozza_battute_lgbm.txt", "bozza_battute2_lgbm.txt", "bozza_attacchi_lgbm.txt", "bozza_attacchi2_lgbm.txt", "bozza_info.json"):
        f("dv4-vision-tracker/modelli/" + n)
    est = "dv4-vision-tracker/esterni/fast-volleyball-tracking-inference"
    f(est + "/LICENSE")
    f(est + "/README.md")
    d(est + "/models")
    # L'APK di SpikeLabs Camera non va nelle release su GitHub (decisione dell'utente 2026-12-05): l'app si installa
    # a parte sul telefono. Una copia già presente in "App telefono" su un PC resta (vedi da_installare).
    return out


def esegui_verifica():
    """Lancia strumenti/verifica.py prima della pubblicazione."""
    sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
    import verifica
    return verifica.esegui()


# ---------- pubblica: GitHub Releases ----------
def crea_github(repo, nota="", verifica_prima=True, log=print, completo=False):
    token, fonte_tok = github_token()
    if not token:
        raise RuntimeError("Nessun token GitHub trovato: accedi con `gh auth login` oppure inserisci un token nelle Preferenze.")
    ver = None
    if verifica_prima:
        log("Esecuzione verifica automatica (sintassi e test)…")
        ver = esegui_verifica()
        if not ver["ok"]:
            ko = [f"{p['nome']}: {p['dettaglio']}" for p in ver["passi"] if not p["ok"]]
            raise RuntimeError("Pubblicazione bloccata: test falliti.\n" + "\n".join(ko))
        log(f"Verifica superata in {ver['durata']} s ({len(ver['passi'])} controlli).")

    el = elenco_programma(QUI)
    rel_prima, prima, rel_pesanti = _gh_ultima_release(repo, token)
    vecchi = _tutti_i_file(prima)
    tag_prima = (rel_prima or {}).get("tag_name") or ("v" + prima["versione"] if prima else "")

    file_man, nuovi, pesanti_da_caricare = {}, [], []
    for rel, src in sorted(el.items()):
        h, n = impronta(src), os.path.getsize(src)
        if n > SOGLIA_PESANTE:
            pack = f"h_{h[:16]}.bin"
            pesanti_da_caricare.append((pack, src, n))
        else:
            # file leggero invariato: resta nel codice.zip della release in cui e' cambiato l'ultima volta
            vp = vecchi.get(rel, {}).get("pack", "codice")
            if prima and vecchi.get(rel, {}).get("h") == h and vp.startswith("codice"):
                pack = vp if vp.startswith("codice@") else f"codice@{tag_prima}"
            else:
                pack = "codice"
        file_man[rel] = {"h": h, "n": n, "pack": pack}
        if vecchi.get(rel, {}).get("h") != h:
            nuovi.append(rel)

    file_man.update(_dell_altro_sistema(el, vecchi, tag_prima))
    tolti = sorted(set(vecchi) - set(file_man))
    if prima and not nuovi and not tolti:
        log(f"Nessuna modifica rispetto alla versione {prima.get('versione')}: niente da pubblicare.")
        return {"ok": True, "invariata": True, "versione": prima.get("versione"), "verifica": ver}

    # 1) carica gli asset pesanti solo se mancano nella release condivisa `assets-pesanti`
    caricati = 0
    pesanti_nuovi = set()                       # sistemi con un file pesante nuovo: il loro pacchetto va rifatto
    if pesanti_da_caricare:
        rel_pesanti = rel_pesanti or _gh_ensure_release(
            repo, TAG_PESANTI, "Asset binari condivisi",
            "File binari pesanti condivisi fra le versioni di SpikeLabs (ONNX, cloudflared).", token, ultima=False,
        )
        esistenti = {a["name"]: a["size"] for a in rel_pesanti.get("assets", [])}
        for pack, src, n in pesanti_da_caricare:
            if esistenti.get(pack) == n:
                continue
            log(f"Caricamento asset pesante {os.path.basename(src)} ({mb(n)})…")
            _gh_upload_asset(rel_pesanti["upload_url"], pack, src, token)
            esistenti[pack] = n
            caricati += n
            so = sistema_di(next(r for r, p in el.items() if p == src))
            pesanti_nuovi |= {so} if so else set(PACCHETTI)

    # 2) codice.zip con i soli file leggeri cambiati (pack "codice") + manifest.json
    v = datetime.datetime.now().strftime("%Y.%m.%d-%H%M")
    if prima and v <= (prima.get("versione") or ""):
        v = datetime.datetime.now().strftime("%Y.%m.%d-%H%M%S")
    tag = "v" + v
    man = {
        "versione": v, "data": datetime.datetime.now().isoformat(timespec="seconds"),
        "pc": os.environ.get("COMPUTERNAME") or socket.gethostname(), "nota": nota, "precedente": (prima or {}).get("versione"),
        "cambiati": nuovi if prima else [], "tolti": tolti, **_dividi(file_man),
    }
    tmp = tempfile.mkdtemp(prefix="sl_pub_")
    try:
        zpath = os.path.join(tmp, "codice.zip")
        with zipfile.ZipFile(zpath, "w", compression=zipfile.ZIP_DEFLATED, compresslevel=6) as zf:
            for rel, meta in file_man.items():
                if meta["pack"] == "codice":
                    zf.write(el[rel], arcname=rel)
        mpath = os.path.join(tmp, "manifest.json")
        scrivi_json(mpath, man)

        st_info = _riepilogo_stagioni(el)
        corpo = (nota + "\n\n" if nota else "") + f"File cambiati: {len(nuovi) if prima else len(file_man)}, rimossi: {len(tolti)}."
        if st_info:
            corpo += "\n\nStagioni incluse (squadre/rose): " + ", ".join(st_info) + "."
        corpo += ("\n\nOgni PC scarica da solo i file comuni e quelli del suo sistema (Windows o Linux)."
                  f"\n\n**Installazione pulita** (release `{TAG_INSTALLAZIONE}`, istruzioni in LEGGIMI.txt):\n"
                  f"- Windows: `{PACCHETTI['windows']}`, poi `strumenti\\Installa SpikeLabs.bat`\n"
                  f"- Linux: `{PACCHETTI['linux']}`, poi `bash strumenti/installa-linux.sh`")
        if nuovi and prima:
            for titolo, so in (("Comuni", None), ("Solo Windows", "windows"), ("Solo Linux", "linux")):
                suoi = [r for r in nuovi if sistema_di(r) == so]
                if suoi:
                    corpo += f"\n\n**{titolo}**\n" + "\n".join(f"- `{r}`" for r in suoi[:30])
        rel = _gh_ensure_release(repo, tag, f"SpikeLabs {v}", corpo, token)
        if st_info:
            log("Stagioni incluse: " + ", ".join(st_info) + ".")
        n_cod = sum(1 for m in file_man.values() if m["pack"] == "codice")
        log(f"Caricamento codice.zip ({n_cod} file, {mb(os.path.getsize(zpath))}) e manifest.json su {tag}…")
        _gh_upload_asset(rel["upload_url"], "codice.zip", zpath, token)
        _gh_upload_asset(rel["upload_url"], "manifest.json", mpath, token)
        caricati += os.path.getsize(zpath) + os.path.getsize(mpath)
        # pacchetto completo per un'installazione pulita (l'utente 2026-11-28: "nella release ci deve essere un pacchetto";
        # 2026-12-04: "carica sempre il pacchetto completo, cosi' non facciamo update veri") -> release fissa `installazione`
        caricati += _pacchetto_installazione(repo, token, el, man, tmp, set(PACCHETTI) if completo else pesanti_nuovi, log)
    finally:
        shutil.rmtree(tmp, ignore_errors=True)

    scrivi_json(os.path.join(QUI, "versione.json"), man)
    salva_config(tipo="github", repo=repo)
    log(f"Pubblicata la versione {v} su GitHub ({repo} · {tag}): {len(nuovi) if prima else len(file_man)} cambiati, "
        f"{len(tolti)} tolti, {mb(caricati)} caricati.")
    return {"ok": True, "invariata": False, "versione": v, "tag": tag, "url": rel.get("html_url", ""),
            "cambiati": nuovi, "tolti": tolti, "caricati": caricati, "verifica": ver}


LEGGIMI = """SpikeLabs {v} - installazione pulita (Windows)

1. Chiudere SpikeLabs se e' aperto (pulsante Esci in alto a destra).
2. Se SpikeLabs era gia' installato: mettere da parte le partite della vecchia cartella
   (dv4-studio\\stagioni\\<stagione>\\scout) e, se si vogliono tenere le analisi video, dv4-vision-tracker\\dati.
   Per rifare le librerie Python da zero cancellare %LOCALAPPDATA%\\SpikeLabs\\venv.
3. Estrarre questo zip in una cartella NUOVA (es. Documenti\\SpikeLabs), non sopra quella vecchia.
4. Eseguire strumenti\\Installa SpikeLabs.bat (serve Python 3.14 e internet; crea anche il collegamento sul Desktop).
5. Rimettere le cartelle scout nelle stagioni corrispondenti, poi aprire SpikeLabs dal collegamento.
6. In Partite -> Cartelle dei video indicare dove stanno i video su questo PC.

Gli aggiornamenti successivi arrivano da soli all'avvio (token GitHub chiesto la prima volta).
"""


LEGGIMI_LINUX = """SpikeLabs {v} - installazione pulita (Linux)

1. Servono Python 3.14 con venv e tkinter, Google Chrome o Chromium, e internet.
2. Estrarre questo zip in una cartella NUOVA (es. ~/SpikeLabs), non sopra una vecchia.
3. Eseguire:  bash strumenti/installa-linux.sh
   Le librerie vanno in ~/.local/share/SpikeLabs/venv (niente amministratore); SpikeLabs compare nel menu delle
   applicazioni. Si apre anche con:  bash SpikeLabs.sh
4. Per portare le partite da un'altra installazione copiare le cartelle scout nelle stagioni corrispondenti
   (dv4-studio/stagioni/<stagione>/scout) e, se si vogliono tenere le analisi video, dv4-vision-tracker/dati.
5. In Partite -> Cartelle dei video indicare dove stanno i video su questo PC.

Solo su Windows: Foglio Gara (usa Microsoft Excel).
Gli aggiornamenti successivi arrivano da soli all'avvio (token GitHub chiesto la prima volta).
"""


def _pacchetto_installazione(repo, token, el, man, tmp, forza, log=print):
    """Un pacchetto completo per sistema nella release fissa `installazione`. Si rifanno quelli dei sistemi in `forza` (file
    pesanti cambiati o richiesto) e quelli che mancano; gli altri restano (gli aggiornamenti all'avvio portano poi
    all'ultima versione). Restituisce i byte caricati."""
    v = man["versione"]
    corpo = ("Pacchetti completi per installare SpikeLabs da zero: scaricare quello del proprio sistema ed estrarlo in una "
             "cartella nuova (istruzioni in LEGGIMI.txt).\n\n"
             f"- **Windows**: `{PACCHETTI['windows']}`, poi `strumenti\\Installa SpikeLabs.bat`\n"
             f"- **Linux**: `{PACCHETTI['linux']}`, poi `bash strumenti/installa-linux.sh`\n\n"
             "Dopo, gli aggiornamenti arrivano da soli all'avvio.")
    rel = _gh_ensure_release(repo, TAG_INSTALLAZIONE, "SpikeLabs · installazione", corpo, token, ultima=False)
    ci_sono = list(rel.get("assets", []))
    da_fare = [so for so, nome in PACCHETTI.items() if so in forza or nome not in [a.get("name") for a in ci_sono]]
    for so in list(da_fare):                   # file dell'altro sistema che qui non ci sono: il suo pacchetto si fa da un PC che li ha
        if any(r not in el for r in per_questo_pc(man, so=so)["file"]):
            log(f"{PACCHETTI[so]} non rifatto: su questo PC mancano i file per {so.capitalize()}.")
            da_fare.remove(so)
    if not da_fare:
        log(f"Pacchetti di installazione invariati (release {TAG_INSTALLAZIONE}).")
        return 0
    caricati = 0
    for so in da_fare:
        nome = PACCHETTI[so]
        ppath = os.path.join(tmp, nome)
        pacchetto_completo(el, man, ppath, so)
        for a in ci_sono:                      # un solo pacchetto per sistema, sempre l'ultimo
            if a.get("name") == nome:
                _gh_api(f"/repos/{repo}/releases/assets/{a['id']}", token, method="DELETE")
        log(f"Caricamento {nome} ({mb(os.path.getsize(ppath))}) nella release {TAG_INSTALLAZIONE}…")
        _gh_upload_asset(rel["upload_url"], nome, ppath, token)
        caricati += os.path.getsize(ppath)
    _gh_api(f"/repos/{repo}/releases/{rel['id']}", token, method="PATCH",
            data={"name": f"SpikeLabs · installazione {v}", "body": corpo, "make_latest": "false"})
    return caricati


def pacchetto_completo(el, man, zpath, so):
    """Zip completo per un sistema (programma + binari + modelli + versione.json, senza l'APK del telefono) per installare da zero su un altro PC.
    Stessi file della release, quindi dopo l'installazione l'aggiornamento non trova niente da scaricare."""
    with zipfile.ZipFile(zpath, "w", compression=zipfile.ZIP_DEFLATED, compresslevel=6) as zf:
        man = per_questo_pc(man, so=so)
        for rel in sorted(man["file"]):
            info = zipfile.ZipInfo.from_file(el[rel], arcname=rel)
            info.compress_type = zipfile.ZIP_DEFLATED
            info.external_attr = (0o100755 if rel.endswith(".sh") else 0o100644) << 16
            with open(el[rel], "rb") as f:
                zf.writestr(info, f.read())
        zf.writestr("versione.json", json.dumps(_senza_interni(man), ensure_ascii=False, indent=1))
        zf.writestr("LEGGIMI.txt", LEGGIMI_LINUX.format(v=man["versione"]) if so == "linux" else
                    LEGGIMI.format(v=man["versione"]).replace("\n", "\r\n"))
        zf.writestr("dv4-vision-tracker/dati/partite.json", json.dumps(
            {"_nota": {"testo": "Partite del motore di questa installazione: le aggiunge SpikeLabs (Partite → Analisi video)."}},
            ensure_ascii=False, indent=2))
        zf.writestr("dv4-vision-tracker/dati/calibrazioni/", "")
        for rel in man["file"]:
            if _e_stagione(rel):
                zf.writestr(rel.rsplit("/", 1)[0] + "/scout/", "")


# ---------- pubblica: cartella locale / Google Drive ----------
def crea_cartella(cartella, nota="", verifica_prima=True, log=print):
    if not cartella:
        raise RuntimeError("Cartella degli aggiornamenti non trovata. Indicarla nelle Preferenze o con --cartella.")
    ver = None
    if verifica_prima:
        log("Esecuzione verifica automatica (sintassi e test)…")
        ver = esegui_verifica()
        if not ver["ok"]:
            ko = [f"{p['nome']}: {p['dettaglio']}" for p in ver["passi"] if not p["ok"]]
            raise RuntimeError("Pubblicazione bloccata: test falliti.\n" + "\n".join(ko))
    os.makedirs(os.path.join(cartella, "file"), exist_ok=True)
    os.makedirs(os.path.join(cartella, "versioni"), exist_ok=True)
    prima = leggi_json(os.path.join(cartella, "ultima.json"), {}) or {}
    vecchi = _tutti_i_file(prima)
    file_man, nuovi, caricati = {}, [], 0
    for rel, src in sorted(elenco_programma(QUI).items()):
        h, n = impronta(src), os.path.getsize(src)
        file_man[rel] = {"h": h, "n": n}
        if vecchi.get(rel, {}).get("h") != h:
            nuovi.append(rel)
        blob = os.path.join(cartella, "file", h[:2], h)
        if not (os.path.isfile(blob) and os.path.getsize(blob) == n):
            os.makedirs(os.path.dirname(blob), exist_ok=True)
            shutil.copyfile(src, blob + ".tmp")
            os.replace(blob + ".tmp", blob)
            caricati += n
    file_man.update(_dell_altro_sistema(file_man, vecchi))
    tolti = sorted(set(vecchi) - set(file_man))
    if prima and not nuovi and not tolti:
        log(f"Nessuna modifica rispetto alla versione {prima.get('versione')}: niente da pubblicare.")
        return {"ok": True, "invariata": True, "versione": prima.get("versione"), "verifica": ver}
    v = datetime.datetime.now().strftime("%Y.%m.%d-%H%M")
    man = {"versione": v, "data": datetime.datetime.now().isoformat(timespec="seconds"),
           "pc": os.environ.get("COMPUTERNAME") or socket.gethostname(), "nota": nota, "precedente": prima.get("versione"),
           "cambiati": nuovi if prima else [], "tolti": tolti, **_dividi(file_man)}
    scrivi_json(os.path.join(cartella, "versioni", v + ".json"), man)
    shutil.copyfile(__file__, os.path.join(cartella, "distro.py"))
    bat = os.path.join(QUI, "strumenti", "Aggiorna SpikeLabs.bat")
    if os.path.isfile(bat):                    # su un PC Linux puo' non esserci
        shutil.copyfile(bat, os.path.join(cartella, "Aggiorna SpikeLabs.bat"))
    scrivi_json(os.path.join(cartella, "ultima.json"), man)
    scrivi_json(os.path.join(QUI, "versione.json"), man)
    pulisci(cartella)
    log(f"Pubblicata la versione {v} in {cartella}: {len(nuovi) if prima else len(file_man)} cambiati, {len(tolti)} tolti, {mb(caricati)} caricati.")
    return {"ok": True, "invariata": False, "versione": v, "cambiati": nuovi, "tolti": tolti, "caricati": caricati, "verifica": ver}


def pulisci(cartella):
    vs = sorted(n for n in os.listdir(os.path.join(cartella, "versioni")) if n.endswith(".json"))
    for n in vs[:-VERSIONI_TENUTE]:
        os.remove(os.path.join(cartella, "versioni", n))
    usati = set()
    for n in vs[-VERSIONI_TENUTE:]:
        m = leggi_json(os.path.join(cartella, "versioni", n), {}) or {}
        usati |= {x["h"] for x in _tutti_i_file(m).values()}
    for r, _, fs in os.walk(os.path.join(cartella, "file")):
        for n in fs:
            if n not in usati:
                os.remove(os.path.join(r, n))


# ---------- ricevi ----------
def trova_installazione(arg=None):
    # una cartella indicata esplicitamente vale solo lei: se non e' un'installazione non si ripiega su un'altra
    # (2026-12-04: un test con una cartella senza studio.py ha aggiornato l'installazione vera presa dalla configurazione)
    if arg:
        return os.path.abspath(arg) if os.path.isfile(os.path.join(arg, "dv4-studio", "studio.py")) else None
    qui_ok = QUI if os.path.isfile(os.path.join(QUI, "dv4-studio", "studio.py")) else None
    for p in (arg, qui_ok, config().get("installazione")):
        if p and os.path.isfile(os.path.join(p, "dv4-studio", "studio.py")):
            return os.path.abspath(p)
    try:
        out = subprocess.run(["powershell", "-NoProfile", "-Command",
                              "$d=[Environment]::GetFolderPath('Desktop'); $l=Join-Path $d 'SpikeLabs.lnk'; "
                              "if (Test-Path $l) { (New-Object -ComObject WScript.Shell).CreateShortcut($l).TargetPath }"],
                             capture_output=True, text=True, timeout=15, creationflags=NO_WINDOW).stdout.strip()
        p = os.path.dirname(out)
        if out and os.path.isfile(os.path.join(p, "dv4-studio", "studio.py")):
            return p
    except (OSError, subprocess.SubprocessError):
        pass
    return None


class Domande:
    """Finestre di Windows (tkinter) se ci sono, altrimenti console."""

    def __init__(self, si=False, finestra=True):
        self.si, self.tk, self.root = si, None, None
        self.finestra = finestra          # avanzamento visibile anche con --si (aggiorna-e-riavvia gira senza console)
        self.win = self.lbl = self.bar = None
        self._t_agg = 0.0

    def _tk(self):
        if self.tk is None:
            try:
                import tkinter
                from tkinter import messagebox
                r = tkinter.Tk()
                r.withdraw()
                r.attributes("-topmost", True)
                self.root = r
                self.tk = messagebox
            except Exception:
                self.tk = False
        return self.tk

    def progresso(self, testo, frazione=None):
        """Finestra con barra: prima l'aggiornamento scaricava 100+ MB senza dire niente e sembrava bloccato."""
        if sys.stdout:
            print(testo, flush=True)
        if not self.finestra or not self._tk():
            return
        try:
            import tkinter
            from tkinter import ttk
            if self.win is None:
                w = tkinter.Toplevel(self.root)
                w.title("SpikeLabs")
                w.attributes("-topmost", True)
                w.resizable(False, False)
                w.protocol("WM_DELETE_WINDOW", lambda: None)
                tkinter.Label(w, text="Aggiornamento di SpikeLabs", font=("Segoe UI", 11, "bold")).pack(padx=22, pady=(16, 4), anchor="w")
                self.lbl = tkinter.Label(w, text="", font=("Segoe UI", 9), justify="left", width=62, anchor="w")
                self.lbl.pack(padx=22, anchor="w")
                self.bar = ttk.Progressbar(w, length=440, mode="determinate", maximum=1000)
                self.bar.pack(padx=22, pady=(8, 18))
                w.update_idletasks()
                x = (w.winfo_screenwidth() - w.winfo_width()) // 2
                y = (w.winfo_screenheight() - w.winfo_height()) // 3
                w.geometry(f"+{x}+{y}")
                self.win = w
            self.lbl.config(text=testo)
            if frazione is None:
                if str(self.bar.cget("mode")) != "indeterminate":
                    self.bar.config(mode="indeterminate")
                    self.bar.start(15)
            else:
                if str(self.bar.cget("mode")) != "determinate":
                    self.bar.stop()
                    self.bar.config(mode="determinate")
                self.bar["value"] = max(0, min(1000, int(frazione * 1000)))
            self.win.update()
        except Exception:
            self.finestra = False

    def tieni_vivo(self):
        if self.win is not None and time.monotonic() - self._t_agg > 0.1:
            self._t_agg = time.monotonic()
            try:
                self.win.update()
            except Exception:
                pass

    def chiudi_progresso(self):
        if self.win is not None:
            try:
                self.win.destroy()
            except Exception:
                pass
            self.win = None

    def chiedi_token(self, repo):
        """Repository privato senza token: lo si chiede una volta e si salva in aggiornamenti.json di questo PC."""
        if self.si or not self._tk():
            return ""
        from tkinter import simpledialog
        t = simpledialog.askstring(
            "Aggiornamenti SpikeLabs",
            f"Gli aggiornamenti arrivano dal repository privato GitHub {repo}.\n"
            "Su questo PC manca il token di accesso: incollarlo qui (Fine-grained PAT, Contents: Read).\n"
            "Si salva solo su questo PC. Annulla = avvia senza controllare gli aggiornamenti.",
            parent=self.root, show="•")
        return (t or "").strip()

    def chiedi(self, titolo, testo, predef=True):
        if self.si:
            return predef
        mb_ = self._tk()
        if mb_:
            return mb_.askyesno(titolo, testo, default="yes" if predef else "no")
        r = input(f"{testo}\n[{'S/n' if predef else 's/N'}] ").strip().lower()
        return predef if not r else r.startswith("s")

    def avvisa(self, titolo, testo, errore=False):
        self.chiudi_progresso()
        if sys.stdout:
            print(testo)
        if not self.si and self._tk():
            (self.tk.showerror if errore else self.tk.showinfo)(titolo, testo)


def file_mancanti(inst, man):
    """File della versione che su questo PC non ci sono o hanno un'altra dimensione (es. cloudflared.exe mai
    arrivato): controllo veloce senza impronte, così anche una versione "già installata" si ripara all'avvio."""
    out = []
    for rel, x in man.get("file", {}).items():
        if _e_dati_sync(rel) or rel in MODELLO:
            continue
        p = os.path.join(inst, *rel.split("/"))
        if rel.startswith("App telefono/") and not os.path.isfile(p):
            p = os.path.join(inst, "spikelabs-camera", os.path.basename(rel))
        if not (os.path.isfile(p) and (os.path.getsize(p) == x["n"] or uguale_a(p, x))):
            out.append(rel)
    return out


def _moduli_richiesti(inst):
    """Nomi da importare per i pacchetti di requirements.txt."""
    alias = {"opencv-python": "cv2", "onnxruntime-directml": "onnxruntime", "onnxruntime-webgpu": "onnxruntime", "onnxruntime": "onnxruntime",
             "scikit-learn": "sklearn", "pillow": "PIL", "imageio-ffmpeg": "imageio_ffmpeg"}
    out = []
    try:
        with open(os.path.join(inst, "strumenti", "requirements.txt"), encoding="utf-8") as f:
            for r in f:
                r = r.split("#", 1)[0].strip()
                if not r:
                    continue
                solo = re.search(r"sys_platform\s*==\s*[\"'](\w+)", r)
                if solo and solo.group(1) != sys.platform:       # pacchetto dell'altro sistema
                    continue
                n = re.split(r"[=<>!~ \[;]", r, 1)[0].strip().lower()
                n = alias.get(n, n.replace("-", "_"))
                if n not in out:                # lo stesso modulo con un pacchetto per Windows e uno per Linux
                    out.append(n)
    except OSError:
        pass
    return out


def pacchetti_mancanti(inst, py=None):
    """Pacchetti di requirements.txt che il Python di SpikeLabs non trova."""
    py = py or python_venv(inst, completo=False) or sys.executable
    mods = _moduli_richiesti(inst)
    if not mods or not py or not os.path.isfile(py):
        return []
    if os.path.normcase(os.path.dirname(os.path.abspath(py))) == \
            os.path.normcase(os.path.dirname(os.path.abspath(sys.executable))):
        import importlib.util
        return [m for m in mods if importlib.util.find_spec(m) is None]
    try:
        r = subprocess.run([py, "-c", "import importlib.util,sys;print(' '.join(m for m in sys.argv[1:] "
                            "if importlib.util.find_spec(m) is None))"] + mods,
                           capture_output=True, text=True, timeout=30, creationflags=NO_WINDOW)
        return r.stdout.split()
    except (OSError, subprocess.SubprocessError):
        return []


def installa_pacchetti(inst, dom=None):
    """pip install -r requirements.txt nel Python di SpikeLabs, con l'avanzamento nella finestra."""
    py = python_venv(inst, completo=False) or sys.executable
    exe = os.path.join(os.path.dirname(py), "python.exe")
    py = exe if os.path.isfile(exe) else py
    req = os.path.join(inst, "strumenti", "requirements.txt")
    if dom:
        dom.progresso("Installazione delle librerie Python mancanti (qualche minuto, serve internet)…")
    try:
        p = subprocess.Popen([py, "-m", "pip", "install", "--disable-pip-version-check", "-r", req],
                             stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, errors="replace",
                             creationflags=NO_WINDOW)
    except OSError as e:
        return False, str(e)
    righe = []
    for riga in p.stdout:
        riga = riga.strip()
        if riga:
            righe.append(riga)
            if dom and riga.startswith(("Collecting", "Downloading", "Installing", "Successfully")):
                dom.progresso("Librerie Python: " + riga[:90])
    p.wait()
    return p.returncode == 0, ("\n".join(righe[-4:]))[-400:]


def ripara_pacchetti(inst, dom):
    """All'avvio: se al Python di SpikeLabs mancano librerie (es. installazione a metà) le installa subito."""
    manca = pacchetti_mancanti(inst)
    if not manca:
        return True
    ok, det = installa_pacchetti(inst, dom)
    dom.chiudi_progresso()
    resto = pacchetti_mancanti(inst)
    if resto:
        dom.avvisa("SpikeLabs", "Librerie Python ancora mancanti: " + ", ".join(resto) + "\n\n" + det, True)
        return False
    return ok


def da_installare(inst, man, installato, cartella_file=None):
    """(da copiare, da togliere, modello locale diverso, assenti)."""
    copia, assenti, modello_locale = [], [], []
    installato = {**installato, "file": _tutti_i_file(installato)}
    altri = set(man.get("_altri") or ())                     # dell'altro sistema: restano dove sono
    for rel, x in man["file"].items():
        p = os.path.join(inst, *rel.split("/"))
        if uguale_a(p, x):
            continue
        if rel.startswith("App telefono/"):
            alt = os.path.join(inst, "spikelabs-camera", os.path.basename(rel))
            if uguale_a(alt, x):
                continue
        if _e_dati_sync(rel) and os.path.isfile(p):
            prec = installato.get("file", {}).get(rel, {})
            if prec.get("h") == x["h"]:
                continue
        if cartella_file is not None:
            blob = os.path.join(cartella_file, x["h"][:2], x["h"])
            if not (os.path.isfile(blob) and os.path.getsize(blob) == x["n"]):
                assenti.append(rel)
                continue
        if rel in MODELLO and os.path.isfile(p):
            prec = installato.get("file", {}).get(rel, {})
            if prec.get("tenuto_su") == x["h"]:
                continue
            if prec.get("tenuto_su") or (prec.get("h") and prec.get("h") != impronta(p)):
                modello_locale.append(rel)
        copia.append(rel)
    togli = [r for r in installato.get("file", {}) if r not in man["file"] and r not in altri
             and not _e_stagione(r) and not r.startswith("App telefono/")
             and os.path.isfile(os.path.join(inst, *r.split("/")))]
    return copia, togli, modello_locale, assenti


def python_venv(inst, completo=True):
    sotto = ("Scripts", "python.exe") if WINDOWS else ("bin", "python3")
    p = os.path.join(LOCALE, "venv", *sotto)
    lgb = os.path.join(glob.escape(os.path.join(LOCALE, "venv")), *(("Lib",) if WINDOWS else ("lib", "python3*")), "site-packages", "lightgbm")
    if os.path.isfile(p) and (not completo or glob.glob(lgb)):
        return p
    p = os.path.join(inst, "dv4-vision-tracker", ".venv", *sotto)
    return p if os.path.isfile(p) else None


def _percorso_sicuro(base, rel):
    """Risolve una chiave relativa del manifest dentro `base`, rifiutando traversal o percorsi assoluti."""
    if not isinstance(rel, str) or not rel or "\\" in rel or rel.startswith("/"):
        raise ValueError(f"Percorso non valido nel manifest: {rel!r}")
    parti = rel.split("/")
    if any(p in ("", ".", "..") or ":" in p for p in parti):
        raise ValueError(f"Percorso non valido nel manifest: {rel!r}")
    base_abs = os.path.abspath(base)
    p = os.path.abspath(os.path.join(base_abs, *parti))
    if os.path.commonpath([p, base_abs]) != base_abs or p == base_abs:
        raise ValueError(f"Percorso fuori dalla cartella di destinazione: {rel!r}")
    return p


def _applica_piano(inst, man, installato, copia, togli, modello_locale, scrivi_file_fn, dom=None):
    """Salva backup, applica i file copiati/rimossi, aggiorna versione.json e pip se serve."""
    bk = os.path.join(BACKUP, "prima di " + man["versione"])
    shutil.rmtree(bk, ignore_errors=True)
    for r in copia + togli:
        p = _percorso_sicuro(inst, r)
        if os.path.isfile(p):
            dst_bk = _percorso_sicuro(bk, r)
            os.makedirs(os.path.dirname(dst_bk), exist_ok=True)
            shutil.copy2(p, dst_bk)
    scrivi_json(os.path.join(bk, "_aggiornamento.json"),
                {"installazione": inst, "versione_prima": installato, "copiati": copia, "tolti": togli,
                 "nuovi": [r for r in copia if not os.path.isfile(_percorso_sicuro(inst, r))]})
    req_prima = impronta(os.path.join(inst, "strumenti", "requirements.txt")) \
        if os.path.isfile(os.path.join(inst, "strumenti", "requirements.txt")) else None

    # file dati cambiati su questo PC dall'ultimo aggiornamento: si tiene il locale e si aggiunge solo ciò che manca
    locali = {}
    for r in copia:
        p = _percorso_sicuro(inst, r)
        if _e_dati_sync(r) and os.path.isfile(p) and impronta(p) != installato.get("file", {}).get(r, {}).get("h"):
            locali[r] = leggi_json(p, None)

    scrivi_file_fn(copia)
    uniti = []
    for r, loc in locali.items():
        if loc is None:
            continue
        p = _percorso_sicuro(inst, r)
        dati, n = _unisci_dati(r, loc, leggi_json(p, None))
        scrivi_json(p, dati)
        uniti.append((r, n))
    for r in copia:
        if _e_stagione(r):
            os.makedirs(os.path.join(os.path.dirname(_percorso_sicuro(inst, r)), "scout"), exist_ok=True)
    for r in togli:
        try:
            os.remove(_percorso_sicuro(inst, r))
        except OSError:
            pass

    inst_man = _senza_interni(man)
    inst_man["file"] = dict(man["file"])
    for r in MODELLO:
        p = os.path.join(inst, *r.split("/"))
        prec = installato.get("file", {}).get(r, {})
        if r in man["file"] and r not in copia and os.path.isfile(p) and \
                (r in modello_locale or prec.get("tenuto_su") == man["file"][r]["h"]):
            inst_man["file"][r] = {"h": impronta(p), "n": os.path.getsize(p), "tenuto_su": man["file"][r]["h"]}
    scrivi_json(os.path.join(inst, "versione.json"), inst_man)
    vecchi = sorted(n for n in os.listdir(BACKUP) if n.startswith("prima di "))
    for n in vecchi[:-BACKUP_TENUTI]:
        shutil.rmtree(os.path.join(BACKUP, n), ignore_errors=True)

    msg = f"SpikeLabs aggiornato alla versione {man['versione']}: {len(copia)} file aggiornati, {len(togli)} rimossi."
    if uniti:
        msg += " Modifiche di questo PC mantenute in: " + ", ".join(
            f"{r.split('/')[-2] if _e_stagione(r) else r.split('/')[-1]} (+{n} dalla release)" for r, n in uniti) + "."
    if (req_prima and req_prima != man["file"].get("strumenti/requirements.txt", {}).get("h")) or pacchetti_mancanti(inst):
        ok, det = installa_pacchetti(inst, dom)
        msg += " Pacchetti Python aggiornati." if ok else f" pip non riuscito: {det}"
    return msg


def aggiorna(repo=None, cartella=None, inst=None, si=False, avvio=False):
    dom = Domande(si)
    tipo, val = sorgente(repo, cartella)
    inst = trova_installazione(inst)
    def fallisci(msg, silenzioso=False):
        # il controllo silenzioso all'avvio (rete lenta, PC offline) non è un aggiornamento fallito: non si registra
        if not silenzioso:
            scrivi_json(ESITO_FILE, {"ok": False, "quando": _quando(), "msg": msg})
        if not silenzioso:
            dom.avvisa("Aggiornamento SpikeLabs", msg, True)
        return 1
    if not inst:
        return fallisci("Cartella di installazione di SpikeLabs non trovata.", silenzioso=avvio)
    installato = leggi_json(os.path.join(inst, "versione.json"), {}) or {}

    if tipo == "github":
        token, _ = github_token()
        if not token and avvio:
            t_in = dom.chiedi_token(val)
            if t_in:
                salva_config(tipo="github", repo=val, token=t_in)
                token = t_in
        if not token and not avvio and not si and sys.stdin and sys.stdin.isatty():
            print(f"Repository GitHub privato ({val}): nessun token configurato.")
            print("Accedi prima con `gh auth login`, oppure incolla un Fine-grained PAT (Contents: Read) e premi Invio:")
            t_in = input("Token GitHub (invio per continuare senza): ").strip()
            if t_in:
                salva_config(tipo="github", repo=val, token=t_in)
                token = t_in
        try:
            rel, man, rel_pesanti = _gh_ultima_release(val, token)
        except Exception as e:
            accesso = any(f"HTTP {c}" in str(e) for c in (401, 403, 404))
            if accesso:      # token assente, scaduto o senza accesso al repository: va detto, non taciuto
                return fallisci(f"Aggiornamenti non disponibili: GitHub rifiuta l'accesso a {val} ({e}).\n\n"
                                "Inserire un token valido in SpikeLabs > Preferenze > Aggiornamenti.",
                                silenzioso=avvio and not token)
            return fallisci(str(e), silenzioso=avvio)
        if not man:
            return fallisci(f"Nessuna versione pubblicata su {val}.", silenzioso=avvio)
        man = per_questo_pc(man, inst)
        if avvio and installato.get("versione", "") >= man["versione"] and not file_mancanti(inst, man):
            esito_ok_se_errore(f"SpikeLabs è aggiornato alla versione {man['versione']}.")
            return 0
        if server_acceso():
            return fallisci("SpikeLabs è in esecuzione: chiuderlo con ⏻ Esci e ripetere.", silenzioso=avvio)
        copia, togli, modello_locale, _ = da_installare(inst, man, installato, cartella_file=None)
        if not copia and not togli:
            scrivi_json(os.path.join(inst, "versione.json"), _senza_interni(man))
            salva_config(tipo="github", repo=val, installazione=inst)
            esito_ok_se_errore(f"SpikeLabs è aggiornato alla versione {man['versione']}.")
            if not avvio:
                dom.avvisa("Aggiornamento SpikeLabs", f"SpikeLabs è già alla versione {man['versione']}.")
            return 0
        if not si:
            gruppi = {}
            for r in copia:
                g = "/".join(r.split("/")[:2]) if r.count("/") > 1 else r.split("/")[0]
                gruppi[g] = gruppi.get(g, 0) + 1
            righe = "\n".join(f"  {g}: {n} file" for g, n in sorted(gruppi.items()))
            testo = (f"Versione {man['versione']} su GitHub ({val})"
                     f" (installata: {installato.get('versione') or 'nessuna'}).\n"
                     + (f"\nNota: {man['nota']}\n" if man.get("nota") else "")
                     + f"\n{len(copia)} file da aggiornare, {len(togli)} da rimuovere:\n{righe}\n\n"
                     "Partite, video e analisi/montaggi salvati non vengono toccati\n"
                     "(si aggiornano programma, tasti, impostazioni, preferenze e squadre delle stagioni;\n"
                     "le modifiche fatte su questo PC restano, dalla release si aggiunge solo ciò che manca).\n"
                     "Installare ora?")
            if not dom.chiedi("Aggiornamento SpikeLabs", testo, True):
                return 0
            if modello_locale and not dom.chiedi(
                    "Modello allenato",
                    "Il modello allenato su questo PC è diverso da quello dell'aggiornamento precedente.\n\n"
                    "Sostituirlo con quello della nuova versione?", False):
                copia = [r for r in copia if r not in MODELLO]

        def barra(nome):
            ultimo = [0.0]

            def f(fatto, tot):
                if tot and time.monotonic() - ultimo[0] > 0.25:
                    ultimo[0] = time.monotonic()
                    dom.progresso(f"Scaricamento {nome}: {mb(fatto)} di {mb(tot)}", fatto / tot)
            return f

        def scarica_e_scrivi(lista):
            tmp = tempfile.mkdtemp(prefix="sl_dl_")
            try:
                # file leggeri: "codice" = codice.zip di questa release, "codice@<tag>" = di quella release
                zip_aperti = {}

                def zip_di(pack):
                    if pack in zip_aperti:
                        return zip_aperti[pack]
                    tag = pack.split("@", 1)[1] if "@" in pack else None
                    r_src = rel if tag is None else _gh_api(f"/repos/{val}/releases/tags/{urllib.parse.quote(tag)}", token)[1]
                    a_cod = next((a for a in r_src.get("assets", []) if a["name"] == "codice.zip"), None)
                    if not a_cod:
                        raise RuntimeError(f"Asset codice.zip mancante nella release {tag or r_src.get('tag_name')}")
                    zpath = os.path.join(tmp, f"codice_{len(zip_aperti)}.zip")
                    dom.progresso(f"Scaricamento programma ({mb(a_cod.get('size', 0))})…", 0)
                    _gh_download_asset(val, a_cod["id"], token, zpath, prog=barra("programma"))
                    zip_aperti[pack] = zipfile.ZipFile(zpath, "r")
                    return zip_aperti[pack]
                pesanti_assets = {a["name"]: a["id"] for a in (rel_pesanti or {}).get("assets", [])}
                scaricati_pesanti = {}
                try:
                    for r in lista:
                        meta = man["file"][r]
                        pack = meta.get("pack", "codice")
                        p = _percorso_sicuro(inst, r)
                        os.makedirs(os.path.dirname(p), exist_ok=True)
                        ptmp = p + ".tmp"
                        if pack.startswith("codice"):
                            with zip_di(pack).open(r) as src, open(ptmp, "wb") as dst:
                                shutil.copyfileobj(src, dst)
                        else:
                            if pack not in scaricati_pesanti:
                                aid = pesanti_assets.get(pack)
                                if not aid:
                                    raise RuntimeError(f"Asset pesante mancante: {pack} ({r})")
                                bpath = os.path.join(tmp, pack)
                                dom.progresso(f"Scaricamento {os.path.basename(r)} ({mb(meta['n'])})…", 0)
                                _gh_download_asset(val, aid, token, bpath, prog=barra(os.path.basename(r)))
                                scaricati_pesanti[pack] = bpath
                            shutil.copyfile(scaricati_pesanti[pack], ptmp)
                        if impronta(ptmp) != meta["h"]:
                            os.remove(ptmp)
                            raise RuntimeError(f"Impronta SHA-256 non valida per {r}")
                        os.replace(ptmp, p)
                finally:
                    for z in zip_aperti.values():
                        z.close()
            finally:
                shutil.rmtree(tmp, ignore_errors=True)

        try:
            msg = _applica_piano(inst, man, installato, copia, togli, modello_locale, scarica_e_scrivi, dom=dom)
        except Exception as e:
            dom.chiudi_progresso()
            return fallisci(f"Aggiornamento non riuscito: {e}", silenzioso=False)
        dom.chiudi_progresso()
        salva_config(tipo="github", repo=val, installazione=inst)
        scrivi_json(ESITO_FILE, {"ok": True, "quando": _quando(), "msg": msg})
        dom.avvisa("Aggiornamento SpikeLabs", msg)
        return 0

    # ---- modalità cartella locale / Google Drive
    if not val or not os.path.isfile(os.path.join(val, "ultima.json")):
        if not avvio:
            dom.avvisa("Aggiornamento SpikeLabs", f"Cartella degli aggiornamenti non trovata ({val or '-'}).", True)
        return 1
    man = leggi_json(os.path.join(val, "ultima.json"))
    if not man:
        return 1
    man = per_questo_pc(man, inst)
    if avvio and installato.get("versione", "") >= man["versione"]:
        return 0
    if server_acceso():
        if not avvio:
            dom.avvisa("Aggiornamento SpikeLabs", "SpikeLabs è in esecuzione: chiuderlo con ⏻ Esci e ripetere.", True)
        return 1
    cartella_file = os.path.join(val, "file")
    copia, togli, modello_locale, assenti = da_installare(inst, man, installato, cartella_file=cartella_file)
    if assenti:
        dom.avvisa("Aggiornamento SpikeLabs", f"Versione {man['versione']}: {len(assenti)} file non ancora sincronizzati.", True)
        return 1
    if not copia and not togli:
        scrivi_json(os.path.join(inst, "versione.json"), _senza_interni(man))
        salva_config(tipo="cartella", cartella=val, installazione=inst)
        if not avvio:
            dom.avvisa("Aggiornamento SpikeLabs", f"SpikeLabs è già alla versione {man['versione']}.")
        return 0
    if not si:
        testo = (f"Versione {man['versione']} ({len(copia)} file da aggiornare, {len(togli)} da rimuovere).\n"
                 + (f"Nota: {man['nota']}\n" if man.get("nota") else "") + "\nInstallare ora?")
        if not dom.chiedi("Aggiornamento SpikeLabs", testo, True):
            return 0
        if modello_locale and not dom.chiedi("Modello allenato", "Sostituire il modello locale con quello della nuova versione?", False):
            copia = [r for r in copia if r not in MODELLO]

    def copia_da_cartella(lista):
        for r in lista:
            x = man["file"][r]
            p = _percorso_sicuro(inst, r)
            os.makedirs(os.path.dirname(p), exist_ok=True)
            shutil.copyfile(os.path.join(cartella_file, x["h"][:2], x["h"]), p + ".tmp")
            os.replace(p + ".tmp", p)

    msg = _applica_piano(inst, man, installato, copia, togli, modello_locale, copia_da_cartella)
    salva_config(tipo="cartella", cartella=val, installazione=inst)
    dom.avvisa("Aggiornamento SpikeLabs", msg)
    return 0


def ripristina(si=False, inst=None):
    dom = Domande(si)
    vs = sorted(n for n in (os.listdir(BACKUP) if os.path.isdir(BACKUP) else []) if n.startswith("prima di "))
    if not vs:
        dom.avvisa("Ripristino SpikeLabs", "Nessuna copia di sicurezza di un aggiornamento.", True)
        return 1
    bk = os.path.join(BACKUP, vs[-1])
    info = leggi_json(os.path.join(bk, "_aggiornamento.json"), {}) or {}
    inst = inst or info.get("installazione") or trova_installazione()
    if not inst or not os.path.isdir(inst):
        return 1
    if server_acceso():
        dom.avvisa("Ripristino SpikeLabs", "SpikeLabs è in esecuzione: chiuderlo con ⏻ Esci e ripetere.", True)
        return 1
    if not dom.chiedi("Ripristino SpikeLabs", f"Rimettere i file di prima dell'aggiornamento ({vs[-1]})?", True):
        return 0
    for r in info.get("nuovi", []):
        p = _percorso_sicuro(inst, r)
        if _e_stagione(r):
            sc = os.path.join(os.path.dirname(p), "scout")
            if os.path.isdir(sc) and os.listdir(sc):
                continue
        try:
            os.remove(p)
        except OSError:
            pass
    for r in info.get("copiati", []) + info.get("tolti", []):
        s = _percorso_sicuro(bk, r)
        if os.path.isfile(s):
            dst = _percorso_sicuro(inst, r)
            os.makedirs(os.path.dirname(dst), exist_ok=True)
            shutil.copy2(s, dst)
    if info.get("versione_prima"):
        scrivi_json(os.path.join(inst, "versione.json"), info["versione_prima"])
    else:
        try:
            os.remove(os.path.join(inst, "versione.json"))
        except OSError:
            pass
    shutil.rmtree(bk, ignore_errors=True)
    dom.avvisa("Ripristino SpikeLabs", f"Ripristinati i file di prima della versione {vs[-1][9:]}.")
    return 0


def _riavvia_app(inst):
    bat = os.path.join(inst, "SpikeLabs.bat")
    if not WINDOWS:
        sh = os.path.join(inst, "SpikeLabs.sh")
        if os.path.isfile(sh):
            subprocess.Popen(["bash", sh], cwd=inst, stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL,
                             stderr=subprocess.DEVNULL, start_new_session=True)
    elif os.path.isfile(bat):
        subprocess.Popen(["cmd.exe", "/c", bat], cwd=inst, creationflags=NO_WINDOW)


def _attendi_chiusura(sec=15.0):
    t0 = time.monotonic()
    while time.monotonic() - t0 < sec:
        if not server_acceso():
            time.sleep(0.5)
            return True
        time.sleep(0.3)
    return not server_acceso()


# ---------- API per SpikeLabs (Preferenze → Aggiornamenti) ----------
def stato_api(controlla=False, inst=None):
    tipo, val = sorgente()
    inst = trova_installazione(inst) or QUI
    loc = leggi_json(os.path.join(inst, "versione.json"), {}) or {}
    tok, fonte_tok = github_token()
    bks = sorted(n[9:] for n in (os.listdir(BACKUP) if os.path.isdir(BACKUP) else []) if n.startswith("prima di "))
    ultimo_esito = leggi_json(ESITO_FILE)
    out = {
        "tipo": tipo,
        "repo": val if tipo == "github" else (config().get("repo") or REPO_DEF),
        "cartella": val if tipo == "cartella" else (config().get("cartella") or ""),
        "installazione": inst,
        "token_stato": fonte_tok,
        "versione_locale": loc.get("versione") or "",
        "data_locale": loc.get("data") or "",
        "backup": bks,
        "ultimo_esito": ultimo_esito,
        "remoto": None,
        "errore": "",
    }
    if not controlla:
        return out
    try:
        if tipo == "github":
            rel, man, _ = _gh_ultima_release(out["repo"], tok)
            if man:
                esito_ok_se_errore(f"Controllo riuscito: ultima versione {man.get('versione', '')}.")
                out["ultimo_esito"] = leggi_json(ESITO_FILE)
                man = per_questo_pc(man, inst)
                copia, togli, mod, _ = da_installare(inst, man, loc)
                out["remoto"] = {
                    "versione": man.get("versione", ""), "data": man.get("data", ""),
                    "pc": man.get("pc", ""), "nota": man.get("nota", ""),
                    "url": rel.get("html_url", ""),
                    "da_aggiornare": len(copia), "da_rimuovere": len(togli),
                    "file": copia[:15],
                    "modello_locale": bool(mod),
                    "disponibile": bool(copia or togli),
                }
        else:
            man = leggi_json(os.path.join(val, "ultima.json")) if val else None
            if man:
                man = per_questo_pc(man, inst)
                copia, togli, mod, ass = da_installare(inst, man, loc, cartella_file=os.path.join(val, "file"))
                out["remoto"] = {
                    "versione": man.get("versione", ""), "data": man.get("data", ""),
                    "pc": man.get("pc", ""), "nota": man.get("nota", ""),
                    "da_aggiornare": len(copia), "da_rimuovere": len(togli),
                    "file": copia[:15],
                    "assenti": len(ass), "modello_locale": bool(mod),
                    "disponibile": bool(copia or togli),
                }
    except Exception as e:
        out["errore"] = str(e)
    return out


def stato():
    s = stato_api(controlla=True)
    rem = s.get("remoto") or {}
    print(f"Canale: {s['tipo']} ({s['repo'] if s['tipo'] == 'github' else s['cartella'] or '-'})\n"
          f"Token GitHub: {s['token_stato']}\n"
          f"Versione installata: {s['versione_locale'] or '-'}\n"
          f"Ultima pubblicata: {rem.get('versione') or '-'}"
          + (f" (da aggiornare: {rem.get('da_aggiornare', 0)} file)" if rem else "")
          + (f"\nErrore: {s['errore']}" if s.get("errore") else ""))


def main(argv):
    def opz(nome):
        return argv[argv.index(nome) + 1] if nome in argv and argv.index(nome) + 1 < len(argv) else None
    cmd = argv[0] if argv else "stato"
    if cmd == "crea":
        tipo, val = sorgente(opz("--repo"), opz("--cartella"))
        nota = opz("-m") or ""
        ver = "--senza-verifica" not in argv
        if tipo == "github":
            crea_github(val, nota, verifica_prima=ver, completo="--completo" in argv)
        else:
            crea_cartella(val, nota, verifica_prima=ver)
            if opz("--cartella"):
                salva_config(tipo="cartella", cartella=os.path.abspath(opz("--cartella")))
        return 0
    if cmd == "aggiorna":
        return aggiorna(opz("--repo"), opz("--cartella"), opz("--installazione"), "--si" in argv)
    if cmd == "avvio":
        global _RAPIDO
        _RAPIDO = True
        try:
            inst = trova_installazione()
            if inst:
                ripara_pacchetti(inst, Domande())
        except Exception as e:                       # noqa: BLE001
            print("Controllo librerie non riuscito:", e)
        try:
            return aggiorna(None, None, None, False, avvio=True)
        except Exception as e:                       # all'avvio non deve mai impedire di aprire SpikeLabs
            print("Controllo aggiornamenti non riuscito:", e)
            return 1
    if cmd == "aggiorna-e-riavvia":
        inst = trova_installazione(opz("--installazione")) or QUI
        if not _attendi_chiusura(15.0):
            scrivi_json(ESITO_FILE, {"ok": False, "quando": _quando(), "msg": "Il server non si è chiuso in tempo."})
            _riavvia_app(inst)
            return 1
        try:
            rc = aggiorna(opz("--repo"), opz("--cartella"), inst, si=True)
            if rc != 0:
                prec = leggi_json(ESITO_FILE) or {}
                if prec.get("ok", True):
                    scrivi_json(ESITO_FILE, {"ok": False, "quando": _quando(), "msg": "Aggiornamento non riuscito."})
        except Exception as e:
            scrivi_json(ESITO_FILE, {"ok": False, "quando": _quando(), "msg": str(e)})
        _riavvia_app(inst)
        return 0
    if cmd == "ripristina":
        return ripristina("--si" in argv)
    if cmd == "ripristina-e-riavvia":
        inst = trova_installazione(opz("--installazione")) or QUI
        if _attendi_chiusura(15.0):
            rc = ripristina(si=True, inst=inst)
            scrivi_json(ESITO_FILE, {"ok": rc == 0, "quando": _quando(),
                                     "msg": "Versione precedente ripristinata." if rc == 0 else "Ripristino non riuscito."})
        _riavvia_app(inst)
        return 0
    stato()
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
