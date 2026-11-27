"""Aggiornamenti di SpikeLabs fra più PC tramite GitHub Releases (predefinito) oppure cartella sincronizzata.

Come funziona su GitHub Releases (repo privato o pubblico, es. emanuelebonaventura/spikelabs):
  - Gli asset pesanti che cambiano di rado (> 2 MB: cloudflared.exe, modelli ONNX, APK) stanno nella
    release condivisa `assets-pesanti` con nome `h_<sha256[:16]>.bin`: si caricano e scaricano UNA VOLTA SOLA.
  - Ogni nuova versione `v<AAAA.MM.GG-HHMM>` carica solo `manifest.json` (~15 kB) e `codice.zip` (~1,3 MB).
  - Prima di pubblicare esegue automaticamente `strumenti/verifica.py` (sintassi + test): se qualcosa fallisce
    blocca la pubblicazione.
  - Sul PC che riceve non serve nemmeno `gh`: basta la libreria standard Python (usa il token salvato nelle
    Preferenze oppure `gh auth token` se `gh` è configurato).
  - Include anche l'elenco squadre/rose delle stagioni (`dv4-studio/stagioni/<nome>/stagione.json`, con combinazioni
    e chiamate), `tasti.json`, `impostazioni.json` e `preferenze.json`. Non tocca mai partite (`.dvw` in `scout/`),
    cestino, analisi/montaggi salvati, video, cartelle video locali, `conversioni.json`, `squadre-alias.json` o dati
    del motore, e non elimina mai stagioni presenti sul PC che riceve.
    Prima di applicare salva una copia di sicurezza per il ripristino in 1 clic.

uso:
  python distro.py crea [-m "nota"] [--repo owner/name | --cartella C] [--senza-verifica]
  python distro.py aggiorna [--repo owner/name | --cartella C] [--installazione I] [--si]
  python distro.py avvio                                  da SpikeLabs.bat: chiede solo se c'è una versione nuova
  python distro.py aggiorna-e-riavvia [--installazione I] da UI: attende chiusura server, aggiorna e riapre
  python distro.py ripristina [--si]
  python distro.py ripristina-e-riavvia [--installazione I]
  python distro.py stato
"""
import datetime
import fnmatch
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
LOCALE = os.path.join(os.environ.get("LOCALAPPDATA", os.path.expanduser("~")), "SpikeLabs")
CONFIG = os.path.join(LOCALE, "aggiornamenti.json")
BACKUP = os.path.join(LOCALE, "aggiornamenti")
ESITO_FILE = os.path.join(LOCALE, "ultimo_aggiornamento.json")
NOME_CARTELLA = "SpikeLabs aggiornamenti"
REPO_DEF = "emanuelebonaventura/spikelabs"
TAG_PESANTI = "assets-pesanti"
SOGLIA_PESANTE = 2_000_000
SALTA = ["__pycache__", "*.bak", "*.tmp", "*.pyc", ".claude", ".git"]
MODELLO = (
    "dv4-vision-tracker/modelli/azioni_lgbm.txt",
    "dv4-vision-tracker/modelli/battute_lgbm.txt",
    "dv4-vision-tracker/modelli/azioni_info.json",
)
VERSIONI_TENUTE = 10
BACKUP_TENUTI = 3
NO_WINDOW = subprocess.CREATE_NO_WINDOW if os.name == "nt" else 0
_GH_TOKEN_CACHE = None


# ---------- utilità ----------
def salta(nome):
    return any(fnmatch.fnmatch(nome, s) for s in SALTA)


DATI_SYNC = ("dv4-studio/tasti.json", "dv4-studio/impostazioni.json", "dv4-studio/preferenze.json")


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
    c = config()
    if c.get("tipo") == "cartella" and c.get("cartella"):
        return "cartella", c["cartella"]
    if c.get("tipo") == "github" or c.get("repo") or not trova_drive():
        return "github", (c.get("repo") or REPO_DEF).strip()
    return "cartella", os.path.join(trova_drive(), NOME_CARTELLA)


def server_acceso():
    try:
        with socket.create_connection(("127.0.0.1", 8765), timeout=0.3):
            return True
    except OSError:
        return False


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
            r = subprocess.run([gh, "auth", "token"], capture_output=True, text=True, timeout=5, creationflags=NO_WINDOW)
            if r.returncode == 0 and r.stdout.strip():
                _GH_TOKEN_CACHE = r.stdout.strip()
                return _GH_TOKEN_CACHE, "gh"
        except (OSError, subprocess.SubprocessError):
            pass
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
        raise RuntimeError(f"GitHub HTTP {e.code}: {msg}") from e
    except urllib.error.URLError as e:
        raise RuntimeError(f"Connessione a GitHub non riuscita: {e.reason}") from e


def _gh_download_asset(repo, asset_id, token, dest_path, timeout=300, tentativi=3):
    url = f"https://api.github.com/repos/{repo}/releases/assets/{asset_id}"
    hdr = {"User-Agent": "SpikeLabs-Updater", "Accept": "application/octet-stream", "X-GitHub-Api-Version": "2022-11-28"}
    if token:
        hdr["Authorization"] = f"Bearer {token}"
    ultimo = None
    for i in range(tentativi):
        try:
            req = urllib.request.Request(url, headers=hdr)
            with _OPENER.open(req, timeout=timeout) as r, open(dest_path, "wb") as f:
                shutil.copyfileobj(r, f, 1 << 18)
            return
        except (urllib.error.URLError, http.client.HTTPException, OSError) as e:
            ultimo = e
            if isinstance(e, urllib.error.HTTPError) and e.code in (401, 403, 404):
                raise RuntimeError(f"GitHub HTTP {e.code} durante il download asset") from e
            if i + 1 < tentativi:
                time.sleep(2 * (i + 1))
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


def _gh_ensure_release(repo, tag, titolo, note, token):
    try:
        _, rel = _gh_api(f"/repos/{repo}/releases/tags/{urllib.parse.quote(tag)}", token)
        return rel
    except RuntimeError as e:
        if "HTTP 404" not in str(e):
            raise
    _, rel = _gh_api(f"/repos/{repo}/releases", token, method="POST",
                     data={"tag_name": tag, "name": titolo, "body": note, "draft": False, "prerelease": False})
    return rel


def _gh_ultima_release(repo, token):
    """Restituisce (release_json, manifest_dict, rel_pesanti_json_o_None)."""
    _, rels = _gh_api(f"/repos/{repo}/releases?per_page=20", token)
    pesanti = next((r for r in rels if r.get("tag_name") == TAG_PESANTI), None)
    for r in rels:
        if r.get("draft") or r.get("tag_name") == TAG_PESANTI:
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
    for n in ("azioni_lgbm.txt", "battute_lgbm.txt", "azioni_info.json", "yolo11s_1280.onnx"):
        f("dv4-vision-tracker/modelli/" + n)
    est = "dv4-vision-tracker/esterni/fast-volleyball-tracking-inference"
    f(est + "/LICENSE")
    f(est + "/README.md")
    d(est + "/models")
    cam = os.path.join(inst, "spikelabs-camera")
    apk = [n for n in (os.listdir(cam) if os.path.isdir(cam) else [])
           if n.lower().endswith(".apk") and "debug" not in n.lower()]
    if apk:
        n = max(apk, key=lambda x: [int(v) for v in re.findall(r"\d+", x)])
        f("App telefono/" + n, os.path.join(cam, n))
    return out


def esegui_verifica():
    """Lancia strumenti/verifica.py prima della pubblicazione."""
    sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
    import verifica
    return verifica.esegui()


# ---------- pubblica: GitHub Releases ----------
def crea_github(repo, nota="", verifica_prima=True, log=print):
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
    _, prima, rel_pesanti = _gh_ultima_release(repo, token)
    vecchi = (prima or {}).get("file", {})

    file_man, nuovi, pesanti_da_caricare = {}, [], []
    for rel, src in sorted(el.items()):
        h, n = impronta(src), os.path.getsize(src)
        if n > SOGLIA_PESANTE:
            pack = f"h_{h[:16]}.bin"
            pesanti_da_caricare.append((pack, src, n))
        else:
            pack = "codice"
        file_man[rel] = {"h": h, "n": n, "pack": pack}
        if vecchi.get(rel, {}).get("h") != h:
            nuovi.append(rel)

    tolti = sorted(set(vecchi) - set(file_man))
    if prima and not nuovi and not tolti:
        log(f"Nessuna modifica rispetto alla versione {prima.get('versione')}: niente da pubblicare.")
        return {"ok": True, "invariata": True, "versione": prima.get("versione"), "verifica": ver}

    # 1) carica gli asset pesanti solo se mancano nella release condivisa `assets-pesanti`
    caricati = 0
    if pesanti_da_caricare:
        rel_pesanti = rel_pesanti or _gh_ensure_release(
            repo, TAG_PESANTI, "Asset binari condivisi",
            "File binari pesanti condivisi fra le versioni di SpikeLabs (ONNX, cloudflared, APK).", token,
        )
        esistenti = {a["name"]: a["size"] for a in rel_pesanti.get("assets", [])}
        for pack, src, n in pesanti_da_caricare:
            if esistenti.get(pack) == n:
                continue
            log(f"Caricamento asset pesante {os.path.basename(src)} ({mb(n)})…")
            _gh_upload_asset(rel_pesanti["upload_url"], pack, src, token)
            esistenti[pack] = n
            caricati += n

    # 2) impacchetta tutti i file leggeri in codice.zip (~1,3 MB) + manifest.json
    v = datetime.datetime.now().strftime("%Y.%m.%d-%H%M")
    if prima and v <= (prima.get("versione") or ""):
        v = datetime.datetime.now().strftime("%Y.%m.%d-%H%M%S")
    tag = "v" + v
    man = {
        "versione": v, "data": datetime.datetime.now().isoformat(timespec="seconds"),
        "pc": os.environ.get("COMPUTERNAME", ""), "nota": nota, "precedente": (prima or {}).get("versione"),
        "cambiati": nuovi if prima else [], "tolti": tolti, "file": file_man,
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
        if nuovi and prima:
            corpo += "\n\n" + "\n".join(f"- `{r}`" for r in nuovi[:30])
        rel = _gh_ensure_release(repo, tag, f"SpikeLabs {v}", corpo, token)
        if st_info:
            log("Stagioni incluse: " + ", ".join(st_info) + ".")
        log(f"Caricamento codice.zip ({mb(os.path.getsize(zpath))}) e manifest.json su {tag}…")
        _gh_upload_asset(rel["upload_url"], "codice.zip", zpath, token)
        _gh_upload_asset(rel["upload_url"], "manifest.json", mpath, token)
        caricati += os.path.getsize(zpath) + os.path.getsize(mpath)
    finally:
        shutil.rmtree(tmp, ignore_errors=True)

    scrivi_json(os.path.join(QUI, "versione.json"), man)
    salva_config(tipo="github", repo=repo)
    log(f"Pubblicata la versione {v} su GitHub ({repo} · {tag}): {len(nuovi) if prima else len(file_man)} cambiati, "
        f"{len(tolti)} tolti, {mb(caricati)} caricati.")
    return {"ok": True, "invariata": False, "versione": v, "tag": tag, "url": rel.get("html_url", ""),
            "cambiati": nuovi, "tolti": tolti, "caricati": caricati, "verifica": ver}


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
    vecchi = prima.get("file", {})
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
    tolti = sorted(set(vecchi) - set(file_man))
    if prima and not nuovi and not tolti:
        log(f"Nessuna modifica rispetto alla versione {prima.get('versione')}: niente da pubblicare.")
        return {"ok": True, "invariata": True, "versione": prima.get("versione"), "verifica": ver}
    v = datetime.datetime.now().strftime("%Y.%m.%d-%H%M")
    man = {"versione": v, "data": datetime.datetime.now().isoformat(timespec="seconds"),
           "pc": os.environ.get("COMPUTERNAME", ""), "nota": nota, "precedente": prima.get("versione"),
           "cambiati": nuovi if prima else [], "tolti": tolti, "file": file_man}
    scrivi_json(os.path.join(cartella, "versioni", v + ".json"), man)
    shutil.copyfile(__file__, os.path.join(cartella, "distro.py"))
    shutil.copyfile(os.path.join(QUI, "strumenti", "Aggiorna SpikeLabs.bat"), os.path.join(cartella, "Aggiorna SpikeLabs.bat"))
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
        usati |= {x["h"] for x in m.get("file", {}).values()}
    for r, _, fs in os.walk(os.path.join(cartella, "file")):
        for n in fs:
            if n not in usati:
                os.remove(os.path.join(r, n))


# ---------- ricevi ----------
def trova_installazione(arg=None):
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

    def __init__(self, si=False):
        self.si, self.tk = si, None

    def _tk(self):
        if self.tk is None:
            try:
                import tkinter
                from tkinter import messagebox
                r = tkinter.Tk()
                r.withdraw()
                r.attributes("-topmost", True)
                self.tk = messagebox
            except Exception:
                self.tk = False
        return self.tk

    def chiedi(self, titolo, testo, predef=True):
        if self.si:
            return predef
        mb_ = self._tk()
        if mb_:
            return mb_.askyesno(titolo, testo, default="yes" if predef else "no")
        r = input(f"{testo}\n[{'S/n' if predef else 's/N'}] ").strip().lower()
        return predef if not r else r.startswith("s")

    def avvisa(self, titolo, testo, errore=False):
        if sys.stdout:
            print(testo)
        if not self.si and self._tk():
            (self.tk.showerror if errore else self.tk.showinfo)(titolo, testo)


def da_installare(inst, man, installato, cartella_file=None):
    """(da copiare, da togliere, modello locale diverso, assenti)."""
    copia, assenti, modello_locale = [], [], []
    for rel, x in man["file"].items():
        p = os.path.join(inst, *rel.split("/"))
        if os.path.isfile(p) and os.path.getsize(p) == x["n"] and impronta(p) == x["h"]:
            continue
        if rel.startswith("App telefono/"):
            alt = os.path.join(inst, "spikelabs-camera", os.path.basename(rel))
            if os.path.isfile(alt) and os.path.getsize(alt) == x["n"] and impronta(alt) == x["h"]:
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
    togli = [r for r in installato.get("file", {}) if r not in man["file"]
             and not _e_stagione(r)
             and os.path.isfile(os.path.join(inst, *r.split("/")))]
    return copia, togli, modello_locale, assenti


def python_venv(inst):
    p = os.path.join(LOCALE, "venv", "Scripts", "python.exe")
    if os.path.isfile(p) and os.path.isdir(os.path.join(LOCALE, "venv", "Lib", "site-packages", "lightgbm")):
        return p
    p = os.path.join(inst, "dv4-vision-tracker", ".venv", "Scripts", "python.exe")
    return p if os.path.isfile(p) else None


def _applica_piano(inst, man, installato, copia, togli, modello_locale, scrivi_file_fn):
    """Salva backup, applica i file copiati/rimossi, aggiorna versione.json e pip se serve."""
    bk = os.path.join(BACKUP, "prima di " + man["versione"])
    shutil.rmtree(bk, ignore_errors=True)
    for r in copia + togli:
        p = os.path.join(inst, *r.split("/"))
        if os.path.isfile(p):
            os.makedirs(os.path.dirname(os.path.join(bk, *r.split("/"))), exist_ok=True)
            shutil.copy2(p, os.path.join(bk, *r.split("/")))
    scrivi_json(os.path.join(bk, "_aggiornamento.json"),
                {"installazione": inst, "versione_prima": installato, "copiati": copia, "tolti": togli,
                 "nuovi": [r for r in copia if not os.path.isfile(os.path.join(inst, *r.split("/")))]})
    req_prima = impronta(os.path.join(inst, "strumenti", "requirements.txt")) \
        if os.path.isfile(os.path.join(inst, "strumenti", "requirements.txt")) else None

    # file dati cambiati su questo PC dall'ultimo aggiornamento: si tiene il locale e si aggiunge solo ciò che manca
    locali = {}
    for r in copia:
        p = os.path.join(inst, *r.split("/"))
        if _e_dati_sync(r) and os.path.isfile(p) and impronta(p) != installato.get("file", {}).get(r, {}).get("h"):
            locali[r] = leggi_json(p, None)

    scrivi_file_fn(copia)
    uniti = []
    for r, loc in locali.items():
        if loc is None:
            continue
        p = os.path.join(inst, *r.split("/"))
        dati, n = _unisci_dati(r, loc, leggi_json(p, None))
        scrivi_json(p, dati)
        uniti.append((r, n))
    for r in copia:
        if _e_stagione(r):
            os.makedirs(os.path.join(os.path.dirname(os.path.join(inst, *r.split("/"))), "scout"), exist_ok=True)
    for r in togli:
        try:
            os.remove(os.path.join(inst, *r.split("/")))
        except OSError:
            pass

    inst_man = {k: v for k, v in man.items() if k != "_cartella"}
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
    if req_prima and req_prima != man["file"].get("strumenti/requirements.txt", {}).get("h"):
        py = python_venv(inst)
        if py:
            r = subprocess.run([py, "-m", "pip", "install", "-r", os.path.join(inst, "strumenti", "requirements.txt")],
                               capture_output=True, text=True, creationflags=NO_WINDOW)
            msg += " Pacchetti Python aggiornati." if r.returncode == 0 else f" pip non riuscito: {(r.stderr or r.stdout)[-300:]}"
    return msg


def aggiorna(repo=None, cartella=None, inst=None, si=False, avvio=False):
    dom = Domande(si)
    tipo, val = sorgente(repo, cartella)
    inst = trova_installazione(inst)
    def fallisci(msg, silenzioso=False):
        scrivi_json(ESITO_FILE, {"ok": False, "quando": time.strftime("%H:%M:%S"), "msg": msg})
        if not silenzioso:
            dom.avvisa("Aggiornamento SpikeLabs", msg, True)
        return 1
    if not inst:
        return fallisci("Cartella di installazione di SpikeLabs non trovata.", silenzioso=avvio)
    installato = leggi_json(os.path.join(inst, "versione.json"), {}) or {}

    if tipo == "github":
        token, _ = github_token()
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
            return fallisci(str(e), silenzioso=avvio)
        if not man:
            return fallisci(f"Nessuna versione pubblicata su {val}.", silenzioso=avvio)
        if avvio and installato.get("versione", "") >= man["versione"]:
            return 0
        if server_acceso():
            return fallisci("SpikeLabs è in esecuzione: chiuderlo con ⏻ Esci e ripetere.", silenzioso=avvio)
        copia, togli, modello_locale, _ = da_installare(inst, man, installato, cartella_file=None)
        if not copia and not togli:
            scrivi_json(os.path.join(inst, "versione.json"), man)
            salva_config(tipo="github", repo=val, installazione=inst)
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

        def scarica_e_scrivi(lista):
            tmp = tempfile.mkdtemp(prefix="sl_dl_")
            try:
                serve_codice = any(man["file"][r].get("pack", "codice") == "codice" for r in lista)
                zf = None
                if serve_codice:
                    a_cod = next((a for a in rel.get("assets", []) if a["name"] == "codice.zip"), None)
                    if not a_cod:
                        raise RuntimeError("Asset codice.zip mancante nella release")
                    if sys.stdout:
                        print(f"Scaricamento codice.zip ({mb(a_cod.get('size', 0))})…", flush=True)
                    zpath = os.path.join(tmp, "codice.zip")
                    _gh_download_asset(val, a_cod["id"], token, zpath)
                    zf = zipfile.ZipFile(zpath, "r")
                pesanti_assets = {a["name"]: a["id"] for a in (rel_pesanti or {}).get("assets", [])}
                scaricati_pesanti = {}
                try:
                    for r in lista:
                        meta = man["file"][r]
                        pack = meta.get("pack", "codice")
                        p = os.path.join(inst, *r.split("/"))
                        os.makedirs(os.path.dirname(p), exist_ok=True)
                        ptmp = p + ".tmp"
                        if pack == "codice":
                            with zf.open(r) as src, open(ptmp, "wb") as dst:
                                shutil.copyfileobj(src, dst)
                        else:
                            if pack not in scaricati_pesanti:
                                aid = pesanti_assets.get(pack)
                                if not aid:
                                    raise RuntimeError(f"Asset pesante mancante: {pack} ({r})")
                                if sys.stdout:
                                    print(f"Scaricamento {os.path.basename(r)} ({mb(meta['n'])})…", flush=True)
                                bpath = os.path.join(tmp, pack)
                                _gh_download_asset(val, aid, token, bpath)
                                scaricati_pesanti[pack] = bpath
                            shutil.copyfile(scaricati_pesanti[pack], ptmp)
                        if impronta(ptmp) != meta["h"]:
                            os.remove(ptmp)
                            raise RuntimeError(f"Impronta SHA-256 non valida per {r}")
                        os.replace(ptmp, p)
                finally:
                    if zf is not None:
                        zf.close()
            finally:
                shutil.rmtree(tmp, ignore_errors=True)

        try:
            msg = _applica_piano(inst, man, installato, copia, togli, modello_locale, scarica_e_scrivi)
        except Exception as e:
            return fallisci(f"Aggiornamento non riuscito: {e}", silenzioso=False)
        salva_config(tipo="github", repo=val, installazione=inst)
        scrivi_json(ESITO_FILE, {"ok": True, "quando": time.strftime("%H:%M:%S"), "msg": msg})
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
        scrivi_json(os.path.join(inst, "versione.json"), man)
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
            p = os.path.join(inst, *r.split("/"))
            os.makedirs(os.path.dirname(p), exist_ok=True)
            shutil.copyfile(os.path.join(cartella_file, x["h"][:2], x["h"]), p + ".tmp")
            os.replace(p + ".tmp", p)

    msg = _applica_piano(inst, man, installato, copia, togli, modello_locale, copia_da_cartella)
    salva_config(tipo="cartella", cartella=val, installazione=inst)
    dom.avvisa("Aggiornamento SpikeLabs", msg)
    return 0


def ripristina(si=False):
    dom = Domande(si)
    vs = sorted(n for n in (os.listdir(BACKUP) if os.path.isdir(BACKUP) else []) if n.startswith("prima di "))
    if not vs:
        dom.avvisa("Ripristino SpikeLabs", "Nessuna copia di sicurezza di un aggiornamento.", True)
        return 1
    bk = os.path.join(BACKUP, vs[-1])
    info = leggi_json(os.path.join(bk, "_aggiornamento.json"), {}) or {}
    inst = info.get("installazione") or trova_installazione()
    if not inst or not os.path.isdir(inst):
        return 1
    if server_acceso():
        dom.avvisa("Ripristino SpikeLabs", "SpikeLabs è in esecuzione: chiuderlo con ⏻ Esci e ripetere.", True)
        return 1
    if not dom.chiedi("Ripristino SpikeLabs", f"Rimettere i file di prima dell'aggiornamento ({vs[-1]})?", True):
        return 0
    for r in info.get("nuovi", []):
        p = os.path.join(inst, *r.split("/"))
        if _e_stagione(r):
            sc = os.path.join(os.path.dirname(p), "scout")
            if os.path.isdir(sc) and os.listdir(sc):
                continue
        try:
            os.remove(p)
        except OSError:
            pass
    for r in info.get("copiati", []) + info.get("tolti", []):
        s = os.path.join(bk, *r.split("/"))
        if os.path.isfile(s):
            shutil.copy2(s, os.path.join(inst, *r.split("/")))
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
    if os.path.isfile(bat):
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
            crea_github(val, nota, verifica_prima=ver)
        else:
            crea_cartella(val, nota, verifica_prima=ver)
            if opz("--cartella"):
                salva_config(tipo="cartella", cartella=os.path.abspath(opz("--cartella")))
        return 0
    if cmd == "aggiorna":
        return aggiorna(opz("--repo"), opz("--cartella"), opz("--installazione"), "--si" in argv)
    if cmd == "avvio":
        try:
            return aggiorna(None, None, None, False, avvio=True)
        except Exception as e:                       # all'avvio non deve mai impedire di aprire SpikeLabs
            print("Controllo aggiornamenti non riuscito:", e)
            return 1
    if cmd == "aggiorna-e-riavvia":
        inst = trova_installazione(opz("--installazione")) or QUI
        if not _attendi_chiusura(15.0):
            scrivi_json(ESITO_FILE, {"ok": False, "quando": time.strftime("%H:%M:%S"), "msg": "Il server non si è chiuso in tempo."})
            _riavvia_app(inst)
            return 1
        try:
            rc = aggiorna(opz("--repo"), opz("--cartella"), inst, si=True)
            if rc != 0:
                prec = leggi_json(ESITO_FILE) or {}
                if prec.get("ok", True):
                    scrivi_json(ESITO_FILE, {"ok": False, "quando": time.strftime("%H:%M:%S"), "msg": "Aggiornamento non riuscito."})
        except Exception as e:
            scrivi_json(ESITO_FILE, {"ok": False, "quando": time.strftime("%H:%M:%S"), "msg": str(e)})
        _riavvia_app(inst)
        return 0
    if cmd == "ripristina":
        return ripristina("--si" in argv)
    if cmd == "ripristina-e-riavvia":
        inst = trova_installazione(opz("--installazione")) or QUI
        if _attendi_chiusura(15.0):
            rc = ripristina(si=True)
            scrivi_json(ESITO_FILE, {"ok": rc == 0, "quando": time.strftime("%H:%M:%S"),
                                     "msg": "Versione precedente ripristinata." if rc == 0 else "Ripristino non riuscito."})
        _riavvia_app(inst)
        return 0
    stato()
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
