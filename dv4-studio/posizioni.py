"""Posizioni in ricezione e in difesa dal video (richiesta dell'utente 2026-11-03).

Per ogni battuta e ogni attacco della partita l'utente sceglie nel video l'istante giusto (il colpo d'attacco,
o poco prima della battuta); qui si danno i giocatori della squadra che riceve o difende in quell'istante,
in cm sul suo campo: X 0 = sinistra guardando la rete, 900 = destra; D = distanza dalla rete (0-900).

Si leggono solo le squadre nella metà vicina alla telecamera: la metà lontana è troppo piccola e coperta
(misurato su AQ26 – SCI). I giocatori vengono da dati/persone_<partita>.npz (5 al secondo) e dalle tracce del
motore; il libero dalla tinta del busto, imparata dal primo clic dell'utente sul libero.
"""
import json
import os
import sys
import threading
from collections import Counter, defaultdict

import numpy as np

TRACKER = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "dv4-vision-tracker")
sys.path.insert(0, TRACKER)
from dvw import Match  # noqa: E402

DATI = os.path.join(TRACKER, "dati")
ANTICIPO_RIC = 0.6       # ricezione: i giocatori si guardano poco prima della battuta (dopo si muovono)
DOPO_STIMA = 0.7         # attacco: stima del motore + 0,7 s (misurato sui fotogrammi di AQ26 – SCI)
_cache, _lock = {}, threading.Lock()


def _dati(name, cal_path):
    """Riquadri, piedi in cm e tracce di una partita del motore, tenuti in memoria."""
    with _lock:
        if name in _cache:
            return _cache[name]
        from court_calibration import load_calibration
        P = np.load(os.path.join(DATI, f"persone_{name}.npz"))
        tp = os.path.join(DATI, f"tracce_{name}.npz")
        if os.path.exists(tp):
            ids = np.load(tp)["id"]
        else:
            import tracking
            ids = tracking.track(name)["id"]
        B = P["boxes"]
        cal = load_calibration(cal_path)
        feet = cal.to_court(np.c_[(B[:, 0] + B[:, 2]) / 2, B[:, 3]])
        d = dict(t=P["t"], off=np.r_[0, np.cumsum(P["n"])], B=B, ids=ids, feet=feet,
                 alto=cal.data["image_size"][1], largo=cal.data["image_size"][0])
        _cache[name] = d
        return d


def _lati(m, d):
    """Squadra nella metà lontana per ogni set: il battitore visto dietro il fondo lontano che poi entra in campo
    (il fondo vicino è fuori inquadratura). I set senza indizi seguono l'alternanza."""
    t, off, ids, feet = d["t"], d["off"], d["ids"], d["feet"]
    voti = {}
    for r in m.rallies:
        s = r.serve
        if s is None or s.video_time is None:
            continue
        i = int(np.argmin(abs(t - (s.video_time + 0.6))))
        j = int(np.argmin(abs(t - (s.video_time + 3.1))))
        dopo = {ids[k]: feet[k] for k in range(off[j], off[j + 1])}
        for k in range(off[i], off[i + 1]):
            x, y = feet[k]
            q = dopo.get(ids[k])
            if -150 < x < 1050 and -700 < y < -60 and q is not None and 0 < q[1] < 900:
                voti.setdefault(r.set, Counter())[s.team] += 1
                break
    out = {st: c.most_common(1)[0][0] for st, c in voti.items()}
    sets = sorted({r.set for r in m.rallies if r.set})
    for st in sets:                                  # alternanza dai set noti
        if st not in out:
            noto = next((k for k in sorted(out, key=lambda k: abs(k - st))), None)
            if noto is not None:
                out[st] = out[noto] if (st - noto) % 2 == 0 else ("a" if out[noto] == "*" else "*")
    return out


def _stime(stime_path):
    try:
        with open(stime_path, encoding="utf-8") as f:
            return list(json.load(f).get("righe", {}).values())
    except (OSError, ValueError):
        return []


def azioni(src, name, cal_path, stime_path):
    """Battute e attacchi della partita, con l'istante proposto e la squadra che si guarda."""
    m = Match(src)
    d = _dati(name, cal_path)
    lontana = _lati(m, d)
    stime = _stime(stime_path)
    out = []
    for r in m.rallies:
        for k, x in enumerate(r.touches):
            if x.skill not in "SA" or x.video_time is None or x.player is None:
                continue
            f, code = x.row.fields, x.row.code
            sq = "a" if x.team == "*" else "*"          # chi riceve o difende
            if x.skill == "S":
                prop = x.video_time - ANTICIPO_RIC
            else:
                cod = f"{x.team}{x.player:02d}A"
                c = [s for s in stime if s.get("codice") == cod and abs(s["stima"] - x.video_time) < 2.5]
                prop = (min(c, key=lambda s: abs(s["stima"] - x.video_time))["stima"] + DOPO_STIMA) if c else x.video_time + 1.0
            rot = f[9] if sq == "*" else f[10]
            pf = f[14:20] if sq == "*" else f[20:26]          # formazione di chi riceve o difende, P1..P6
            form = [int(v) if v.strip().isdigit() else None for v in pf] if len(pf) == 6 else []
            out.append({"id": f"{x.skill}:{r.set}:{r.number}:{k}", "tipo": "ricezione" if x.skill == "S" else "difesa",
                        "set": r.set, "scambio": r.number, "sq": sq, "esegue": x.team, "num": x.player,
                        "codice": code, "comb": code[6:8].replace("~", ""), "zp": code[9:10].replace("~", ""),
                        "za": code[10:11].replace("~", ""), "val": x.eval, "tc": x.video_time, "prop": round(prop, 2),
                        "rot": int(rot) if rot.strip().isdigit() else None, "form": form,
                        "batte": r.serve.team if r.serve else None,
                        "vicina": lontana.get(r.set) is not None and lontana.get(r.set) != sq})
    return {"azioni": out, "lontana": lontana}


def _quota(fr, b, tinta):
    import cv2
    x0, y0, x1, y1 = (int(v) for v in b)
    w, h = x1 - x0, y1 - y0
    c = fr[max(0, int(y0 + .18 * h)):int(y0 + .5 * h), max(0, int(x0 + .25 * w)):int(x0 + .75 * w)]
    if c.size == 0:
        return 0.0
    hsv = cv2.cvtColor(c, cv2.COLOR_BGR2HSV).reshape(-1, 3)
    h0, h1, smin = tinta
    if h0 <= h1:
        dentro = (hsv[:, 0] >= h0) & (hsv[:, 0] <= h1)
    else:                                            # tinta a cavallo dello 0 (rosso)
        dentro = (hsv[:, 0] >= h0) | (hsv[:, 0] <= h1)
    return float((dentro & (hsv[:, 1] >= smin)).mean())


def tinta_di(video_path, t, box):
    """Tinta del busto di un giocatore (per il libero cliccato dall'utente): la fascia di 40 tinte più presente nel
    busto, tolto il colore del pavimento attorno ai piedi (il viola dell'Aquila sotto queste luci arriva fino
    all'arancione del campo: misurato su AQ26 – SCI)."""
    import cv2
    fr = _fotogramma(video_path, t)
    if fr is None:
        return None
    x0, y0, x1, y1 = (int(v) for v in box)
    w, h = x1 - x0, y1 - y0

    def hist(reg):
        if reg.size == 0:
            return np.zeros(180)
        hsv = cv2.cvtColor(reg, cv2.COLOR_BGR2HSV).reshape(-1, 3)
        s = hsv[hsv[:, 1] >= 45]
        return np.bincount(s[:, 0], minlength=180)[:180] / max(len(hsv), 1)

    busto = hist(fr[max(0, int(y0 + .18 * h)):int(y0 + .5 * h), max(0, int(x0 + .25 * w)):int(x0 + .75 * w)])
    pav = hist(fr[max(0, y1):min(fr.shape[0], int(y1 + .15 * h)), max(0, x0 - w // 2):x1 + w // 2])
    resto = np.clip(busto - pav, 0, None)
    if resto.sum() < 0.1:
        return None
    giro = np.r_[resto, resto[:40]]
    somma = np.convolve(giro, np.ones(41), "valid")[:180]       # fascia di 41 tinte che parte da ogni tinta
    c = (int(somma.argmax()) + 20) % 180
    return [(c - 20) % 180, (c + 20) % 180, 45]


def _fotogramma(video_path, t):
    import cv2
    cap = cv2.VideoCapture(video_path)
    cap.set(cv2.CAP_PROP_POS_MSEC, t * 1000)
    ok, fr = cap.read()
    cap.release()
    return fr if ok else None


def campo(name, cal_path, video_path, t, tinta=None, fr=None):
    """Giocatori nella metà vicina all'istante t (mediana della traccia in ±0,2 s), nel sistema della squadra.
    Il libero proposto è quello con più busto nella sua tinta (se la tinta della squadra è nota)."""
    d = _dati(name, cal_path)
    T, off, ids, feet, B = d["t"], d["off"], d["ids"], d["feet"], d["B"]
    win = np.where(abs(T - t) <= 0.21)[0]
    if not len(win):
        return {"giocatori": [], "errore": "Nessun rilevamento in questo istante"}
    ic = win[np.argmin(abs(T[win] - t))]
    per = defaultdict(list)
    for i in win:
        for k in range(off[i], off[i + 1]):
            per[int(ids[k])].append(k)
    gioc = []
    for tid, ks in per.items():
        X, y = np.median(feet[ks], 0)
        D = y - 900
        if not (-80 < X < 960 and 0 < D < 1200):         # la metà vicina, staff a bordo campo escluso
            continue
        kc = min(ks, key=lambda k: abs(int(np.searchsorted(off, k, "right")) - 1 - ic))
        gioc.append({"X": round(float(X)), "D": round(float(D)), "box": [round(float(v)) for v in B[kc, :4]], "L": False})
    if tinta and gioc:
        if fr is None:
            fr = _fotogramma(video_path, float(T[ic]))
        if fr is not None:
            q = [_quota(fr, g["box"], tinta) for g in gioc]
            j = int(np.argmax(q))
            if q[j] > 0.12 and gioc[j]["D"] > 250:          # il libero non sta a rete
                gioc[j]["L"] = True
    gioc.sort(key=lambda g: (g["D"] > 300, g["X"]))      # prima linea poi seconda, da sinistra
    return {"giocatori": gioc, "t": float(T[ic]), "largo": d["largo"], "alto": d["alto"]}


_stime_cache = {}


def stime(name, cal_path, video_path, istanti, tinta=None):
    """Giocatori all'istante proposto di più azioni (le stime prima della revisione): {id: campo}.
    Con la tinta del libero i fotogrammi si leggono con un'apertura sola del video, in ordine di tempo."""
    import cv2
    chiave = lambda i, t: (name, i, round(float(t), 2), tuple(tinta or ()))
    out, mancano = {}, []
    for i, t in istanti:
        c = _stime_cache.get(chiave(i, t))
        if c is not None:
            out[i] = c
        else:
            mancano.append((i, t))
    if mancano:
        d = _dati(name, cal_path)
        cap = cv2.VideoCapture(video_path) if tinta and video_path else None
        for i, t in sorted(mancano, key=lambda x: x[1]):
            fr = None
            if cap is not None:
                ic = int(np.argmin(abs(d["t"] - t)))
                cap.set(cv2.CAP_PROP_POS_MSEC, float(d["t"][ic]) * 1000)
                ok, fr = cap.read()
                fr = fr if ok else None
            c = campo(name, cal_path, video_path, t, tinta if fr is not None else None, fr=fr)
            _stime_cache[chiave(i, t)] = out[i] = c
        if cap is not None:
            cap.release()
    return out
