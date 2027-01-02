"""Montaggi video: dalle azioni di uno scout (.dvw) a un unico filmato.

Si sceglie la partita, si filtrano le azioni (squadra, giocatore, fondamentale, valutazione,
rotazione, set, esito), e con ffmpeg si tagliano gli spezzoni e si attaccano uno dopo l'altro.

Ogni spezzone va da (tempo del codice − secondi prima) a (tempo del codice + secondi dopo);
con "tutta l'azione" si parte dalla battuta e si finisce al punto.
"""
import os
import subprocess
import sys
import threading

sys.path.insert(0, os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "dv4-vision-tracker"))
import sistema  # noqa: E402

SKILL = {"S": "Battuta", "R": "Ricezione", "E": "Alzata", "A": "Attacco", "B": "Muro", "D": "Difesa",
         "F": "Free ball", "&": "Azione non attribuita"}
TIPO = {"H": "alta", "M": "mezza", "Q": "veloce", "T": "tesa", "U": "super", "N": "fast", "O": "altro"}
SOTTOFONDO = sistema.SOTTOFONDO              # priorità sotto il normale: come i lavori di studio.py


def campi(code):
    """Il codice normalizzato a posizioni fisse (manuale DV4 4.1.3) spezzato nei suoi pezzi."""
    c = (code or "").replace("~", " ")
    g = lambda i, j=None: c[i:(j if j is not None else i + 1)].strip()  # noqa: E731
    return {"squadra": g(0), "giocatore": g(1, 3), "fondamentale": g(3), "tipo": g(4), "valutazione": g(5),
            "combinazione": g(6, 8), "servito": g(8), "partenza": g(9), "arrivo": g(10), "sottozona": g(11)}


def _vero(t):
    """Tocco di un giocatore (non una riga $$& completata dal programma)."""
    return "$$" not in (t.row.code or "")[1:3]


def _decisivo(tocchi, k):
    """Il tocco k chiude lo scambio per la sua squadra: è il suo ultimo tocco e dopo ci sono
    solo errori diretti degli avversari (D=, B=, A/…) o righe $$&. Es.: A# seguito da a13DH=."""
    t = tocchi[k]
    if not _vero(t):
        return False
    for x in tocchi[k + 1:]:
        if not _vero(x):
            continue
        if x.team == t.team or (x.eval or "") not in ("=", "/"):
            return False
    return True


def azioni(m, nomi):
    """Elenco delle azioni della partita, pronte per i filtri (una riga = un codice).

    Oltre al codice portiamo quello che serve per cercare: fase (cambio palla o break),
    valutazione della ricezione dello scambio, palleggiatore in campo, esito dell'azione.
    """
    out = []
    ultimo = {}                                   # punteggio dopo l'ultimo punto, per set
    for ra in m.rallies:
        prima = ultimo.get(ra.set, (0, 0))
        tempi = [t.video_time for t in ra.touches if t.video_time is not None]
        t_in = min(tempi) if tempi else None
        t_fin = ra.point_row.video_time if ra.point_row is not None and ra.point_row.video_time is not None else (max(tempi) if tempi else None)
        batte = ra.touches[0].team if ra.touches and ra.touches[0].skill == "S" else None
        ric = next((t for t in ra.touches if t.skill == "R"), None)
        chiamata = {}                               # squadra → chiamata dell'ultima alzata (K1…), per l'attacco dopo
        for k, t in enumerate(ra.touches):
            f = campi(t.row.code)
            team = t.team
            riga = t.row.fields
            rot = riga[9 if team == "*" else 10].strip()
            rot_avv = riga[10 if team == "*" else 9].strip()
            # numero del palleggiatore in campo: la posizione (campi 9-10) letta nei giocatori (14-19 casa, 20-25 ospite)
            pal = ""
            if rot.isdigit():
                i = (13 if team == "*" else 19) + int(rot)
                pal = riga[i].strip() if i < len(riga) else ""
            ultimo_tocco = _decisivo(ra.touches, k)
            # per le analisi: coordinate (campi 4-6), tipo esteso (H forte, P piazzato, T pallonetto),
            # attaccante servito dall'alzata, chiamata, primo attacco dopo ricezione o contrattacco
            cod = t.row.code
            coord = lambda i: (riga[i].strip() if i < len(riga) and riga[i].strip().isdigit() else "")  # noqa: E731
            if t.skill == "E":
                chiamata[team] = f["combinazione"] if f["combinazione"].startswith("K") else ""
            if t.skill in ("R", "D", "F") or (t.skill == "A" and k > 0 and ra.touches[k - 1].team != team):
                chiamata.pop(team, None)                  # nuovo possesso senza alzata con chiamata
            fase_att = ""
            if t.skill == "A":
                c2 = riga[2].strip() if len(riga) > 2 else ""
                fase_att = "ricezione" if c2 == "r" else "contrattacco" if c2 in ("p", "s") else ""
                if not fase_att:                          # file senza campo 2: primo attacco di chi riceve
                    prima_a = next((x for x in ra.touches if x.skill in ("A", "F")), None)
                    fase_att = "ricezione" if prima_a is t and ric is not None and team == ric.team else "contrattacco"
            out.append({
                "riga": t.row.index, "set": ra.set, "scambio": ra.number,
                "punteggio": f"{prima[0]}-{prima[1]}", "squadra": team,
                "giocatore": t.player, "nome": nomi.get(f"{team}{t.player:02d}", "") if t.player is not None else "",
                "fondamentale": t.skill, "tipo": t.type or "", "valutazione": t.eval or "",
                "combinazione": f["combinazione"], "partenza": f["partenza"], "arrivo": f["arrivo"],
                "sottozona": f["sottozona"], "rotazione": rot if rot.isdigit() else "", "palleggiatore": pal,
                "rotazione_avv": rot_avv if rot_avv.isdigit() else "",   # chi riceve una battuta sbagliata non ha tocchi
                "codice": t.row.code,
                "p0": coord(4), "p1": coord(5), "p2": coord(6),
                "est": cod[12] if len(cod) > 12 and cod[12] != "~" else "",
                "servito": f["servito"], "chiamata": chiamata.get(team, "") if t.skill in ("E", "A") else "",
                "fase_att": fase_att, "k": k,
                "t": t.video_time, "t_azione": t_in, "t_fine": t_fin,
                "vinto": ra.winner == team if ra.winner else None,
                "batte": batte or "",                     # per il pallino di chi batte sul tabellone
                # fase: chi esegue stava battendo (break) o ricevendo (cambio palla)
                "fase": ("" if batte is None else ("break" if batte == team else "cambio palla")),
                # com'era la ricezione di quello scambio (serve per "attacchi dopo ricezione +")
                "ricezione": (ric.eval or "") if ric is not None else "",
                "ric_squadra": ric.team if ric is not None else "",
                "esito": ("punto" if ultimo_tocco and ra.winner == team else
                          "errore" if ultimo_tocco and ra.winner and ra.winner != team else "continua"),
            })
        if ra.score:
            ultimo[ra.set] = ra.score
    return out


# altezza scelta nella pagina: larghezza, preset e crf di x264. Su tre spezzoni delle partite 1080p (VMAF rispetto
# all'originale): 720p = 83 a 1,4 Mbit/s; 1080p = 96 a 6,8 Mbit/s, circa il triplo del tempo
FORMATI = {720: (1280, "veryfast", "22"), 1080: (1920, "fast", "20")}


def adatta(w, h):
    """Filtro ffmpeg che porta un video a w x h con bande nere dove serve (anche per `video.unisci`).
    dar = proporzioni con cui il video si vede: con i pixel non quadrati (1440x1080 per il 16:9) la misura non basta."""
    return (f"scale=w='2*round(min({w},{h}*dar)/2)':h='2*round(min({h},{w}/dar)/2)',"
            f"pad={w}:{h}:(ow-iw)/2:(oh-ih)/2,setsar=1")


def formato(altezza):
    """(larghezza, altezza, filtro che porta un video a quella misura, opzioni di x264)."""
    h = int(altezza or 720)
    if h not in FORMATI:
        raise ValueError(f"Risoluzione non prevista: {altezza}")
    w, preset, crf = FORMATI[h]
    return w, h, adatta(w, h), ["-c:v", "libx264", "-preset", preset, "-crf", crf, "-pix_fmt", "yuv420p", "-r", "25", "-vsync", "cfr"]


def _png(dati, path):
    """Scrive un'immagine arrivata dalla pagina come data URL (data:image/png;base64,...)."""
    import base64
    with open(path, "wb") as f:
        f.write(base64.b64decode(dati.split(",", 1)[-1]))
    return path


def _esegui(cmd, cosa):
    # -nostdin: ffmpeg non legge la console (il server gira con pythonw, senza console)
    cmd = [cmd[0], "-nostdin", *cmd[1:]]
    r = subprocess.run(sistema.basso(cmd), stdin=subprocess.DEVNULL, capture_output=True, text=True, errors="ignore",
                       creationflags=SOTTOFONDO)
    if r.returncode != 0:
        raise RuntimeError(f"{cosa}: {r.stderr.strip()[-200:]}")


def esporta(ffmpeg, clip, out, cartello=None, aggiorna=None, altezza=720):
    """Taglia gli spezzoni e li attacca. clip: [{sorgente, inizio, fine, png, y}] in secondi.

    La grafica la disegna la pagina (stesso tema di SpikeLabs) e arriva già pronta come PNG:
    - png / y: la sovraimpressione di quello spezzone, una striscia larga quanto il filmato da mettere ad altezza y;
    - cartello: {png, durata} il cartello iniziale, a tutto schermo, diventa un pezzo fermo con dissolvenza;
    - una voce {cartello: png, durata} dentro clip è un cartello fermo in quel punto (inizio di un blocco).
    Tutti i pezzi vengono portati alla risoluzione scelta (altezza 720 o 1080, vedi FORMATI) e a 25 fps:
    con misure diverse il concat non li attacca. La grafica arriva già disegnata a quella risoluzione.
    """
    W, H, norma, x264 = formato(altezza)
    cartella = os.path.dirname(out) or "."
    tmp = os.path.join(cartella, ".spikelabs-montaggio")
    os.makedirs(tmp, exist_ok=True)
    pezzi, file_tmp = [], []

    def fermo(png, durata, nome):
        img = _png(png, os.path.join(tmp, nome + ".png"))
        file_tmp.append(img)
        dur = max(1.0, float(durata or 4))
        p = os.path.join(tmp, nome + ".mp4")
        _esegui([ffmpeg, "-hide_banner", "-y", "-loop", "1", "-framerate", "25", "-t", f"{dur:.2f}", "-i", img,
                 "-vf", f"scale={W}:{H},setsar=1,fade=t=in:st=0:d=0.4,fade=t=out:st={dur - 0.5:.2f}:d=0.5",
                 *x264, p], "cartello")
        pezzi.append(p)

    try:
        if cartello and cartello.get("png"):
            if aggiorna:
                aggiorna(0, "cartello iniziale")
            fermo(cartello["png"], cartello.get("durata"), "0000c")
        for i, c in enumerate(clip):
            if c.get("cartello"):
                if aggiorna:
                    aggiorna(int(95 * i / max(1, len(clip))), "cartello del blocco")
                fermo(c["cartello"], c.get("durata"), f"{i:04d}b")
                continue
            inizio, dur = max(0.0, float(c["inizio"])), max(0.4, float(c["fine"]) - float(c["inizio"]))
            p = os.path.join(tmp, f"{i:04d}.mp4")
            cmd = [ffmpeg, "-hide_banner", "-y", "-ss", f"{inizio:.3f}", "-t", f"{dur:.3f}", "-i", c["sorgente"]]
            if c.get("png"):
                img = _png(c["png"], os.path.join(tmp, f"{i:04d}.png"))
                file_tmp.append(img)
                y = int(c.get("y") or 0)
                cmd += ["-i", img, "-filter_complex", f"[0:v]{norma}[v];[v][1:v]overlay=0:{y}[o]", "-map", "[o]"]
            else:
                cmd += ["-map", "0:v:0", "-vf", norma]
            cmd += ["-an", *x264, p]
            _esegui(cmd, f"spezzone {i + 1}")
            if not os.path.exists(p):
                raise RuntimeError(f"spezzone {i + 1}: file non creato")
            pezzi.append(p)
            if aggiorna:
                aggiorna(int(95 * (i + 1) / max(1, len(clip))), f"spezzone {i + 1} di {len(clip)}")
        if aggiorna:
            aggiorna(97, f"unione di {len(pezzi)} pezzi")
        lista = os.path.join(tmp, "lista.txt")
        file_tmp.append(lista)
        with open(lista, "w", encoding="utf-8") as f:
            for p in pezzi:
                f.write("file '" + p.replace("\\", "/").replace("'", "'\\''") + "'\n")
        _esegui([ffmpeg, "-hide_banner", "-y", "-f", "concat", "-safe", "0", "-i", lista,
                 "-c", "copy", "-movflags", "+faststart", out], "unione")
    finally:
        for p in pezzi + file_tmp:
            try:
                os.remove(p)
            except OSError:
                pass
        try:
            os.rmdir(tmp)
        except OSError:
            pass
    return out

_FILA = threading.Lock()   # un'esportazione alla volta: due insieme hanno fatto cadere il server (29/10)


def avvia(jobs, lock, chiave, ffmpeg, clip, out, cartello=None, altezza=720):
    """Fa il montaggio in un thread, aggiornando jobs[chiave] (come le conversioni video).
    Le esportazioni vanno in fila: le altre restano "in coda" finché quella in corso non finisce."""
    formato(altezza)                                # risoluzione non prevista: errore subito, non a lavoro avviato
    with lock:
        jobs[chiave] = {"tipo": "montaggio", "stato": "in corso", "avanzamento": 0,
                        "messaggio": "in coda: attesa dell'esportazione in corso…" if _FILA.locked() else "avvio…"}

    def agg(pct, msg):
        with lock:
            jobs[chiave].update(avanzamento=pct, messaggio=msg)

    def run():
        try:
            with _FILA:
                agg(0, "avvio…")
                esporta(ffmpeg, clip, out, cartello, agg, altezza)
            with lock:
                jobs[chiave].update(stato="fatto", avanzamento=100, messaggio=out)
        except Exception as e:                      # noqa: BLE001
            with lock:
                jobs[chiave].update(stato="errore", avanzamento=0, messaggio=str(e))

    threading.Thread(target=run, daemon=True).start()
