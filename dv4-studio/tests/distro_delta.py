"""Aggiornamenti a pezzi (2026-12-04): ogni release carica solo i file cambiati, i file invariati restano nel codice.zip
della release in cui sono cambiati ("codice@<tag>"); un pacchetto completo per sistema sta nella release fissa `installazione`.
Windows e Linux: ogni sistema riceve i file comuni e i suoi, e pubblicando da uno restano quelli dell'altro.
GitHub finto in memoria: nessuna rete, nessun file vero toccato."""
import hashlib
import importlib.util
import io
import json
import os
import shutil
import sys
import tempfile
import zipfile

QUI = os.path.dirname(os.path.abspath(__file__))
spec = importlib.util.spec_from_file_location(
    "distro", os.path.join(QUI, "..", "..", "strumenti", "distro.py"))
d = importlib.util.module_from_spec(spec)
spec.loader.exec_module(d)

ok = True


def verifica(cond, msg):
    global ok
    print(("OK  " if cond else "ERR ") + msg)
    ok = ok and cond


class GitHubFinto:
    def __init__(self):
        self.rel = {}          # tag -> release
        self.blob = {}         # asset id -> bytes
        self.nid = 1
        self.caricati = []     # (tag, nome, byte)
        self.ordine = []       # tag dalla piu recente

    def _nuova(self, tag, data):
        r = {"id": self.nid, "tag_name": tag, "name": data.get("name", tag), "draft": False,
             "assets": [], "upload_url": f"up/{tag}{{?name}}", "body": data.get("body", "")}
        self.nid += 1
        self.rel[tag] = r
        self.ordine = [tag] + [t for t in self.ordine if t != tag]
        return r

    def api(self, path, token="", method="GET", data=None, **kw):
        if path.startswith("/repos/x/releases/tags/"):
            tag = path.rsplit("/", 1)[1]
            if tag not in self.rel:
                raise RuntimeError("GitHub HTTP 404: Not Found")
            return 200, self.rel[tag]
        if path.startswith("/repos/x/releases?"):
            return 200, [self.rel[t] for t in self.ordine]
        if path == "/repos/x/releases" and method == "POST":
            return 201, self._nuova(data["tag_name"], data)
        if path.startswith("/repos/x/releases/assets/") and method == "DELETE":
            aid = int(path.rsplit("/", 1)[1])
            for r in self.rel.values():
                r["assets"] = [a for a in r["assets"] if a["id"] != aid]
            return 204, b""
        if method == "PATCH":
            return 200, {}
        raise AssertionError(path)

    def upload(self, upload_url, name, src, token):
        tag = upload_url.split("/", 1)[1].split("{", 1)[0]
        b = open(src, "rb").read()
        a = {"id": self.nid, "name": name, "size": len(b)}
        self.nid += 1
        self.blob[a["id"]] = b
        self.rel[tag]["assets"].append(a)
        self.caricati.append((tag, name, len(b)))
        return a

    def download(self, repo, aid, token, dest, prog=None, **kw):
        open(dest, "wb").write(self.blob[aid])


VERA = os.path.abspath(os.path.join(QUI, "..", ".."))
def impronta_vera():
    # l'installazione vera non deve mai cambiare (2026-12-04: la prima versione del test l'ha aggiornata)
    out = {}
    for r in ("versione.json", "dv4-studio/studio.py", "dv4-studio/tasti.json", "strumenti/distro.py"):
        p = os.path.join(VERA, *r.split("/"))
        out[r] = hashlib.sha256(open(p, "rb").read()).hexdigest() if os.path.isfile(p) else None
    return out
prima_vera = impronta_vera()

tmp = tempfile.mkdtemp(prefix="sl_delta_")
try:
    gh = GitHubFinto()
    src = os.path.join(tmp, "sorgente")
    file_prog = {"dv4-studio/studio.py": b"# finto", "dv4-studio/a.py": b"a1", "dv4-studio/b.py": b"b1", "dv4-studio/web/c.js": b"c1",
                 "dv4-studio/bin/grosso.bin": b"G" * (d.SOGLIA_PESANTE + 10)}

    def scrivi(rel, b):
        p = os.path.join(src, *rel.split("/"))
        os.makedirs(os.path.dirname(p), exist_ok=True)
        open(p, "wb").write(b)
    for k, v in file_prog.items():
        scrivi(k, v)

    d.QUI = src
    _trova = d.trova_installazione
    def trova_solo_test(arg=None):
        r = _trova(arg)
        assert r and os.path.abspath(r).startswith(os.path.abspath(tmp)), f"installazione fuori dal test: {r}"
        return r
    d.trova_installazione = trova_solo_test
    d.installa_pacchetti = lambda *a, **k: (True, "")
    d.LOCALE = os.path.join(tmp, "locale")
    d.BACKUP = os.path.join(d.LOCALE, "aggiornamenti")
    d.ESITO_FILE = os.path.join(d.LOCALE, "esito.json")
    d.github_token = lambda: ("t", "test")
    d._gh_api = gh.api
    d._gh_upload_asset = gh.upload
    d._gh_download_asset = gh.download
    d.salva_config = lambda **kw: None
    d.sorgente = lambda *a: ("github", "x")
    d.server_acceso = lambda: False
    d.pacchetti_mancanti = lambda *a, **k: []
    d.Domande.progresso = lambda self, *a, **k: None
    d.Domande.chiudi_progresso = lambda self: None
    d.Domande.avvisa = lambda self, t, m, e=False: print("   avviso:", m.splitlines()[0])
    d.elenco_programma = lambda inst: {r: os.path.join(src, *r.split("/")) for r in file_prog}
    silenzio = lambda *a: None

    # v1: prima release, tutto in codice.zip; pacchetto di installazione creato (manca)
    r1 = d.crea_github("x", "uno", verifica_prima=False, log=silenzio)
    t1 = r1["tag"]
    cod1 = [c for c in gh.caricati if c[0] == t1 and c[1] == "codice.zip"]
    verifica(len(cod1) == 1, "v1: codice.zip caricato")
    verifica(any(c[0] == d.TAG_INSTALLAZIONE and c[1] == d.NOME_INSTALLAZIONE for c in gh.caricati),
             "v1: pacchetto completo nella release fissa installazione")
    verifica(not any(c[0] == t1 and "installazione" in c[1] for c in gh.caricati), "v1: niente pacchetto completo nella release")
    inst_v1 = os.path.join(tmp, "pc_v1")
    shutil.copytree(src, inst_v1)
    shutil.copy(os.path.join(src, "versione.json"), os.path.join(inst_v1, "versione.json"))

    # v2: cambia solo a.py
    import time as _t
    _t.sleep(1.1)
    file_prog["dv4-studio/a.py"] = b"a2"
    scrivi("dv4-studio/a.py", b"a2")
    gh.caricati.clear()
    r2 = d.crea_github("x", "due", verifica_prima=False, log=silenzio)
    t2 = r2["tag"]
    man2 = json.loads(gh.blob[next(a["id"] for a in gh.rel[t2]["assets"] if a["name"] == "manifest.json")])
    z2 = zipfile.ZipFile(io.BytesIO(gh.blob[next(a["id"] for a in gh.rel[t2]["assets"] if a["name"] == "codice.zip")]))
    verifica(z2.namelist() == ["dv4-studio/a.py"], f"v2: codice.zip con il solo file cambiato ({z2.namelist()})")
    verifica(man2["file"]["dv4-studio/b.py"]["pack"] == f"codice@{t1}", "v2: file invariato rimanda alla release v1")
    verifica(not any(c[0] == d.TAG_INSTALLAZIONE for c in gh.caricati), "v2: pacchetto di installazione non ricaricato")

    # v3: cambia c.js e il file pesante → pacchetto di installazione rifatto
    _t.sleep(1.1)
    file_prog["dv4-studio/web/c.js"] = b"c3"
    scrivi("dv4-studio/web/c.js", b"c3")
    file_prog["dv4-studio/bin/grosso.bin"] = b"H" * (d.SOGLIA_PESANTE + 10)
    scrivi("dv4-studio/bin/grosso.bin", file_prog["dv4-studio/bin/grosso.bin"])
    gh.caricati.clear()
    r3 = d.crea_github("x", "tre", verifica_prima=False, log=silenzio)
    t3 = r3["tag"]
    man3 = json.loads(gh.blob[next(a["id"] for a in gh.rel[t3]["assets"] if a["name"] == "manifest.json")])
    verifica(man3["file"]["dv4-studio/b.py"]["pack"] == f"codice@{t1}", "v3: b.py sempre dalla v1")
    verifica(man3["file"]["dv4-studio/a.py"]["pack"] == f"codice@{t2}", "v3: a.py dalla v2")
    inst_rel = gh.rel[d.TAG_INSTALLAZIONE]["assets"]
    verifica(sorted(a["name"] for a in inst_rel) == sorted(d.PACCHETTI.values())
             and sum(c[0] == d.TAG_INSTALLAZIONE for c in gh.caricati) == 2,
             "v3: file pesante comune cambiato -> un pacchetto per sistema, tutti e due rifatti")

    # PC fermo alla v1 aggiorna alla v3: prende a.py dalla v2, c.js e grosso dalla v3
    rc = d.aggiorna("x", None, inst_v1, si=True)
    tutti = all(open(os.path.join(inst_v1, *r.split("/")), "rb").read() == b for r, b in file_prog.items())
    verifica(rc == 0 and tutti, "PC alla v1 aggiornato alla v3 saltando la v2: tutti i file giusti")

    # PC nuovo dal pacchetto di installazione: niente da scaricare
    pz = zipfile.ZipFile(io.BytesIO(gh.blob[inst_rel[0]["id"]]))
    inst_n = os.path.join(tmp, "pc_nuovo")
    pz.extractall(inst_n)
    cop, tol, _, _ = d.da_installare(inst_n, man3, json.load(open(os.path.join(inst_n, "versione.json"), encoding="utf-8")))
    verifica(not cop and not tol, "pacchetto di installazione = ultima versione, niente da scaricare")
    verifica(_trova(os.path.join(tmp, "non_esiste")) is None,
             "cartella indicata non valida: nessun ripiego su un'altra installazione")

    # ---------------------------------------------------------------- Windows e Linux
    def leggi_man(tag):
        return json.loads(gh.blob[next(a["id"] for a in gh.rel[tag]["assets"] if a["name"] == "manifest.json")])

    def c_e(inst, rel):
        return os.path.isfile(os.path.join(inst, *rel.split("/")))

    def pacchetto(so):
        a = next(a for a in gh.rel[d.TAG_INSTALLAZIONE]["assets"] if a["name"] == d.PACCHETTI[so])
        return zipfile.ZipFile(io.BytesIO(gh.blob[a["id"]]))
    questo = d.QUESTO
    win = {"SpikeLabs.bat": b"bat", "dv4-studio/bin/adb.exe": b"E" * (d.SOGLIA_PESANTE + 7)}
    lin = {"SpikeLabs.sh": b"sh", "dv4-vision-tracker/modelli/m.ncnn.bin": b"N" * (d.SOGLIA_PESANTE + 5)}
    _t.sleep(1.1)
    for k, v in {**win, **lin}.items():
        file_prog[k] = v
        scrivi(k, v)
    file_prog["dv4-studio/a.py"] = b"a4"
    scrivi("dv4-studio/a.py", b"a4")
    d.QUESTO = "linux"
    t4 = d.crea_github("x", "quattro", verifica_prima=False, log=silenzio)["tag"]
    man4 = leggi_man(t4)
    verifica(set(man4["file_linux"]) == set(lin) and set(win) <= set(man4["file"]) and not set(lin) & set(man4["file"]),
             "v4: file di Linux in file_linux, comuni e Windows in file (le versioni vecchie non scaricano quelli di Linux)")
    zw, zl = pacchetto("windows"), pacchetto("linux")
    verifica(set(win) <= set(zw.namelist()) and not set(lin) & set(zw.namelist()), "v4: pacchetto Windows senza file di Linux")
    verifica(set(lin) <= set(zl.namelist()) and not set(win) & set(zl.namelist()), "v4: pacchetto Linux senza file di Windows")
    verifica(zl.getinfo("SpikeLabs.sh").external_attr >> 16 & 0o111 == 0o111 and b"installa-linux.sh" in zl.read("LEGGIMI.txt")
             and b"Installa SpikeLabs.bat" in zw.read("LEGGIMI.txt"), "v4: .sh eseguibile e istruzioni del proprio sistema")

    for so, mie, altre in (("windows", win, lin), ("linux", lin, win)):
        d.QUESTO = so
        pc = os.path.join(tmp, "pc_" + so)
        shutil.copytree(inst_v1, pc)
        rc = d.aggiorna("x", None, pc, si=True)
        verifica(rc == 0 and all(c_e(pc, r) for r in mie) and not any(c_e(pc, r) for r in altre)
                 and open(os.path.join(pc, "dv4-studio", "a.py"), "rb").read() == b"a4", f"PC {so}: comuni e suoi, niente dell'altro")
        verifica(not d.file_mancanti(pc, d.per_questo_pc(man4, pc)), f"PC {so}: all'avvio niente risulta mancante")
        pn = os.path.join(tmp, "nuovo_" + so)
        pacchetto(so).extractall(pn)
        cop, tol, _, _ = d.da_installare(pn, d.per_questo_pc(man4, pn), json.load(open(os.path.join(pn, "versione.json"), encoding="utf-8")))
        verifica(not cop and not tol, f"PC {so} dal suo pacchetto: niente da scaricare")

    # stessa cartella per i due sistemi: l'altro completa i suoi file e non toglie niente
    d.QUESTO = "linux"
    misto = os.path.join(tmp, "pc_windows")
    rc = d.aggiorna("x", None, misto, si=True)
    verifica(rc == 0 and all(c_e(misto, r) for r in {**win, **lin}), "cartella condivisa: Linux aggiunge i suoi, quelli di Windows restano")

    # pubblicazione da un PC Windows che non ha i file di Linux
    _t.sleep(1.1)
    d.QUESTO = "windows"
    for r in lin:
        file_prog.pop(r)
        os.remove(os.path.join(src, *r.split("/")))
    file_prog["SpikeLabs.bat"] = b"bat5"
    scrivi("SpikeLabs.bat", b"bat5")
    file_prog["dv4-studio/bin/grosso.bin"] = b"K" * (d.SOGLIA_PESANTE + 10)      # comune: chiede tutti e due i pacchetti
    scrivi("dv4-studio/bin/grosso.bin", file_prog["dv4-studio/bin/grosso.bin"])
    gh.caricati.clear()
    r5 = d.crea_github("x", "cinque", verifica_prima=False, log=silenzio)
    man5 = leggi_man(r5["tag"])
    verifica(not r5["tolti"] and set(man5["file_linux"]) == set(lin) and man5["file_linux"]["SpikeLabs.sh"]["pack"] == f"codice@{t4}",
             "v5 da Windows: i file di Linux restano nella release")
    verifica([c[1] for c in gh.caricati if c[0] == d.TAG_INSTALLAZIONE] == [d.PACCHETTI["windows"]]
             and len(gh.rel[d.TAG_INSTALLAZIONE]["assets"]) == 2, "v5 da Windows: rifatto il solo pacchetto Windows, quello Linux resta")
    d.QUESTO = "linux"
    pc = os.path.join(tmp, "nuovo_linux")
    rc = d.aggiorna("x", None, pc, si=True)
    verifica(rc == 0 and all(c_e(pc, r) for r in lin) and not any(c_e(pc, r) for r in win)
             and open(os.path.join(pc, "dv4-studio", "bin", "grosso.bin"), "rb").read()[:1] == b"K", "v5 ricevuta da Linux")

    # pacchetti Python: quelli dell'altro sistema non risultano mancanti
    req = os.path.join(tmp, "req", "strumenti")
    os.makedirs(req)
    shutil.copy(os.path.join(VERA, "strumenti", "requirements.txt"), req)
    vera = sys.platform
    try:
        sys.platform = "win32"
        m_win = d._moduli_richiesti(os.path.dirname(req))
        sys.platform = "linux"
        m_lin = d._moduli_richiesti(os.path.dirname(req))
    finally:
        sys.platform = vera
    verifica("ncnn" not in m_win and "ncnn" in m_lin and all(m.count("onnxruntime") == 1 and m.count("cv2") == 1 for m in (m_win, m_lin)),
             "requirements.txt: ogni sistema controlla i suoi pacchetti")
    d.QUESTO = questo
finally:
    shutil.rmtree(tmp, ignore_errors=True)
verifica(impronta_vera() == prima_vera, "installazione vera intatta")

print("TUTTO OK" if ok else "CI SONO ERRORI")
sys.exit(0 if ok else 1)
