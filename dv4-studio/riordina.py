"""Riordino della cartella scout delle stagioni (richiesta dell'utente 2026-10-28: "nella cartella scout ogni volta
si crea un casino e non si capisce niente dei file").

Prima: tutti i file accanto, fino a 13 per partita. Dopo:
    scout/<sottocartella dell'utente>/<partita>/
        &<partita>.dvw, &<partita> - corretto.dvw, video registrato
        .spikelabs/   file sync (stime del motore, dal 2026-11-29), copie .bak e registri (.stime.json, .revisione.json,
                      .correzione.json)

Gira all'avvio del server (anche sull'altro PC) e non fa niente se è già tutto in ordine. Il video si sposta solo
se sta nella stessa cartella dello scout (registrazioni di SpikeLabs): la riga Camera0= dei .dvw si aggiorna, il
resto dei file resta byte per byte. Si aggiornano anche i percorsi del motore (dati/partite.json).
"""
import json
import ntpath
import os
import shutil
import sys

sys.path.insert(0, os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "dv4-vision-tracker"))
import percorsi  # noqa: E402
import sistema  # noqa: E402
import salvataggi  # noqa: E402
import stagioni  # noqa: E402

ACCESSORI = (".stime.json", ".revisione.json", ".correzione.json",
             ".posizioni.json", ".partita.json", ".telefono.json", ".mancanti.json")


def _cambia_camera(dvw, vecchio, nuovo):
    """Solo la riga Camera0= (stessa codifica e stessi a capo)."""
    with open(dvw, "rb") as f:
        b = f.read()
    a = ("Camera0=" + vecchio).encode("cp1252", "replace")
    if a not in b:
        return False
    salvataggi.scrivi_byte(dvw, b.replace(a, ("Camera0=" + nuovo).encode("cp1252", "replace")))
    return True


def _camera(dvw):
    with open(dvw, "rb") as f:
        for riga in f.read().decode("cp1252", "replace").splitlines():
            if riga.startswith("Camera0="):
                return riga[8:].strip()
    return ""


def piano_cartella(d):
    """Spostamenti per i file di una cartella: [(da, a)] e i video [(da, a)]."""
    file = sorted(os.listdir(d))
    scout = [f for f in file if f.lower().endswith(".dvw") and not f.lower().endswith((" - sync.dvw", " - corretto.dvw"))]
    mosse, video = [], []
    usati = set()
    # file sync accanto allo scout nella cartella della partita: va in .spikelabs (serve solo al programma)
    if any(os.path.basename(d) == percorsi.nome_partita(s) for s in scout):
        for f in file:
            if f.lower().endswith(" - sync.dvw") and os.path.isfile(os.path.join(d, f)) \
                    and not os.path.exists(os.path.join(d, percorsi.NASCOSTA, f)):
                mosse.append((os.path.join(d, f), os.path.join(d, percorsi.NASCOSTA, f)))
                usati.add(f)
    for s in scout:
        if os.path.basename(d) == percorsi.nome_partita(s):
            continue                                              # già nella cartella della partita
        root = s[:-4]
        dest = os.path.join(d, percorsi.nome_partita(s))
        k = 2
        while os.path.exists(dest) and os.listdir(dest):
            dest, k = os.path.join(d, f"{percorsi.nome_partita(s)} ({k})"), k + 1
        nasc = os.path.join(dest, percorsi.NASCOSTA)
        for f in file:
            if f in usati or not f.startswith(root):
                continue
            resto = f[len(root):]
            full = os.path.join(d, f)
            if not os.path.isfile(full):
                continue
            if resto in (".dvw", " - corretto.dvw"):
                mosse.append((full, os.path.join(dest, f)))
            elif resto == " - sync.dvw":
                mosse.append((full, os.path.join(nasc, f)))
            elif resto.lower().endswith(".bak") or any(resto.endswith(x) for x in ACCESSORI):
                if resto.startswith((".", " - sync.", " - corretto.")):
                    mosse.append((full, os.path.join(nasc, f)))
                else:
                    continue
            else:
                continue
            usati.add(f)
        scritta = _camera(os.path.join(d, s))
        cam = sistema.nativo(scritta, percorsi.RADICE)
        if cam and os.path.isfile(cam) and os.path.normcase(os.path.dirname(os.path.abspath(cam))) == os.path.normcase(os.path.abspath(d)):
            nuovo = os.path.join(dest, os.path.basename(cam))
            # percorso scritto su Windows e riordino fatto su Linux: nel .dvw resta un percorso di Windows
            riga = nuovo if cam == scritta else ntpath.join(ntpath.dirname(scritta), os.path.basename(dest), ntpath.basename(scritta))
            video.append((cam, nuovo, [os.path.join(dest, s), os.path.join(nasc, root + " - sync.dvw"),
                                       os.path.join(dest, root + " - corretto.dvw")], scritta, riga))
    return mosse, video


def piano_stagione(nome):
    scout = os.path.join(stagioni.path_of(nome), "scout")
    mosse, video, accessori = [], [], []
    if os.path.isdir(scout):
        cartelle = []
        for cart, sotto, _ in os.walk(scout):
            sotto[:] = [x for x in sotto if not x.startswith(".")]
            cartelle.append(cart)
        for c in cartelle:
            m, v = piano_cartella(c)
            mosse += m
            video += v
    sd = stagioni.path_of(nome)
    for f in ("analisi.json.bak", "montaggi.json.bak", "stagione.json.bak"):
        if os.path.isfile(os.path.join(sd, f)):
            accessori.append((os.path.join(sd, f), os.path.join(sd, percorsi.NASCOSTA, f)))
    return mosse + accessori, video


def _aggiorna_motore(spostati):
    """dati/partite.json: dvw e dvw_verita (relativi a dati/) e video assoluti dei file spostati."""
    pj = os.path.join(percorsi.DATI, "partite.json")
    if not os.path.exists(pj) or not spostati:
        return 0
    with open(pj, encoding="utf-8") as f:
        dati = json.load(f)
    norm = {os.path.normcase(os.path.abspath(a)): b for a, b in spostati}
    n = 0
    for info in (v for v in dati.values() if isinstance(v, dict)):
        for k in ("dvw", "dvw_verita", "video"):
            v = info.get(k)
            if not v:
                continue
            altrove = not sistema.WINDOWS and "\\" in v                   # scritto su Windows: diventa relativo a dati/
            v = sistema.nativo(v, percorsi.RADICE, esiste=False)
            ass = v if os.path.isabs(v) else os.path.join(percorsi.DATI, v)
            nuovo = norm.get(os.path.normcase(os.path.abspath(ass)))
            if nuovo:
                info[k] = nuovo if os.path.isabs(v) and not altrove else percorsi.relativo(nuovo)
                n += 1
    if n:
        shutil.copyfile(pj, pj + ".prima-riordino.bak")
        with open(pj, "w", encoding="utf-8") as f:
            json.dump(dati, f, ensure_ascii=False, indent=2)
    return n


def riordina(prova=False, solo=None):
    """Riordina tutte le stagioni (o solo `solo`). Con prova=True dice cosa farebbe e non tocca niente."""
    fatti, spostati = [], []
    for nome in ([solo] if solo else stagioni.elenco()):
        mosse, video = piano_stagione(nome)
        for a, b in mosse:
            fatti.append((a, b))
            if not prova:
                os.makedirs(os.path.dirname(b), exist_ok=True)
                if os.path.basename(os.path.dirname(b)) == percorsi.NASCOSTA:
                    percorsi._nascondi(os.path.dirname(b))
                os.replace(a, b)
                spostati.append((a, b))
        for a, b, dvws, scritta, riga in video:
            fatti.append((a, b))
            if not prova:
                os.replace(a, b)
                spostati.append((a, b))
                for x in dvws:
                    if os.path.exists(x):
                        _cambia_camera(x, scritta, riga)
    n = 0 if prova else _aggiorna_motore(spostati)
    return {"spostati": len(fatti), "motore": n, "file": fatti}


if __name__ == "__main__":
    r = riordina(prova="--prova" in sys.argv, solo=next((a for a in sys.argv[1:] if not a.startswith("--")), None))
    for a, b in r["file"]:
        print(os.path.relpath(a, stagioni.ROOT), "->", os.path.relpath(b, stagioni.ROOT))
    print(r["spostati"], "file,", r["motore"], "percorsi del motore")
