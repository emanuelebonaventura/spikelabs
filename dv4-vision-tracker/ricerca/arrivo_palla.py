"""Arrivo dell'attacco dalla traccia della palla (misura, 2026-10-15).

Domanda dell'utente: in Post-scout guarda ogni attacco per cliccare l'arrivo. Il motore segue la palla nel
video: può proporre l'arrivo? Verità = gli arrivi cliccati dall'utente (coordinate del campo 6 della riga):
  - JON-TIE: gli attacchi di Santa Teresa completati nel `- corretto.dvw` (arr = "c" nel registro);
    Santa Teresa sta sempre nella metà vicina (nessun cambio di campo);
  - le 9 partite di `Stagione scorsa/Sync/` (scout e direzioni dell'utente, tempi sincronizzati), tutte e
    due le squadre; chi sta nella metà vicina in ogni set viene da `azioni.Partita.near_team`.

Metodo
  - traccia della palla (dati/palla_<partita>.npz, pixel del video), salti impossibili tolti;
  - colpo = picco di cambio di direzione più forte vicino al tempo dell'attacco (−1 … +2,5 s);
  - arrivo = punto più basso nell'immagine dopo il colpo (la palla scende verso il campo), finché non
    risale (tocco del difensore o rimbalzo) o fino a 1,4 s; portato sul campo come se fosse a terra;
  - coordinate DV4 della squadra che attacca (righe 10-90 su 18 m, colonne 10-90 su 9 m) e zona con le
    soglie di SpikeLabs (ScoutEngine.zonaArrivo, controllate: zona dai punti cliccati = zona scritta).

Uso: python ricerca/arrivo_palla.py
"""
import collections
import json
import os
import sys

import numpy as np

HERE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, HERE)
from court_calibration import load_calibration  # noqa: E402
from dvw import Match  # noqa: E402

STAG = os.path.join(HERE, "..", "dv4-studio", "stagioni", "Serie B 2026", "scout")
CORR = os.path.join(STAG, "&00_JON-TIE - corretto.dvw")
REG = os.path.join(STAG, "&00_JON-TIE - corretto.correzione.json")
SYNC = ["vibo", "ciclope_casa", "lamezia", "corigliano", "palermo", "corigliano_trasferta", "vibo_trasferta",
        "sciacca", "letojanni"]


def palla(nome):
    d = np.load(os.path.join(HERE, "dati", f"palla_{nome}.npz"))
    t, v, x, y = d["t"], d["v"].astype(bool), d["x"].astype(float), d["y"].astype(float)
    x[~v], y[~v] = np.nan, np.nan
    dx = np.hypot(np.diff(x), np.diff(y))
    bad = np.zeros(len(x), bool)
    bad[1:-1] = (dx[:-1] > 120) & (dx[1:] > 120)
    x[bad], y[bad] = np.nan, np.nan
    W = 2
    turn = np.nan_to_num(np.hypot((np.roll(x, -W) - x) - (x - np.roll(x, W)), (np.roll(y, -W) - y) - (y - np.roll(y, W)))) / W
    return t, x, y, turn


def dv4(cm, vicino):
    """cm sul campo (x 0-900 da sinistra della telecamera, y 0 fondo lontano … 1800 fondo vicino) →
    (riga, colonna) DV4 nel sistema della squadra che attacca."""
    x, y = cm
    if vicino:
        return 50 + (900 - y) / 22.5, 10 + x / 11.25
    return 50 + (y - 900) / 22.5, 10 + (900 - x) / 11.25


def zona(r, c):
    """ScoutEngine.zonaArrivo, metà avversaria (riga ≥ 50)."""
    col = 0 if c <= 36 else 1 if c <= 63 else 2
    fas = 0 if r <= 63 else 1 if r <= 76 else 2
    return [["2", "3", "4"], ["9", "8", "7"], ["1", "6", "5"]][fas][col]


def rc(code):
    code = (code or "").strip()
    return (int(code[:2]), int(code[2:])) if len(code) == 4 and code.isdigit() else None


def arrivo(t, x, y, turn, tv, alt, w0=-1.0, w1=2.5, durata=1.4):
    """Indice del punto d'arrivo nella traccia, o None. alt = altezza del video (la soglia di risalita scala)."""
    i0, i1 = np.searchsorted(t, tv + w0), np.searchsorted(t, tv + w1)
    if i1 <= i0 or not np.any(turn[i0:i1] > 2):
        return None
    c = i0 + int(np.argmax(turn[i0:i1]))
    fine = np.searchsorted(t, t[c] + durata)
    best, low = None, -1.0
    for i in range(c + 3, min(fine, len(y))):
        if np.isnan(y[i]):
            continue
        if y[i] > low:
            low, best = y[i], i
        elif low - y[i] > 12 * alt / 576:
            break
    return best


def misura(nome, attacchi, cal, alt):
    """attacchi: (tempo, vicino, coordinate cliccate, zona scritta)."""
    t, x, y, turn = palla(nome)
    out = []
    for tv, vicino, vero, zv in attacchi:
        k = arrivo(t, x, y, turn, tv, alt)
        if k is None:
            out.append(dict(vicino=vicino, ok=False))
            continue
        cm = cal.to_court([(x[k], y[k])])[0]
        r, c = dv4(cm, vicino)
        out.append(dict(vicino=vicino, ok=True, z=zona(r, c), zv=zv,
                        d=float(np.hypot((r - vero[0]) * 0.225, (c - vero[1]) * 0.1125)),
                        dentro=bool(-50 <= cm[0] <= 950 and (cm[1] <= 950 if vicino else cm[1] >= 850))))
    return out


def jon_tie():
    cfg = json.load(open(os.path.join(HERE, "dati", "partite.json"), encoding="utf-8"))["jon_tie"]
    cal = load_calibration(os.path.normpath(os.path.join(HERE, "dati", cfg["calibrazione"])))
    reg = json.load(open(REG, encoding="utf-8"))["A"]
    att = [tc for ra in Match(CORR).rallies for tc in ra.touches if tc.skill == "A"]
    A = []
    for n, a in enumerate(att):
        f = a.row.fields
        if reg.get(str(n), {}).get("arr") == "c" and a.team == "*" and rc(f[6]) and a.video_time is not None:
            A.append((a.video_time, True, rc(f[6]), f[0][10]))
    return misura("jon_tie", A, cal, cal.data["image_size"][1])


def sync(nome):
    from azioni import Partita
    p = Partita(nome, use_ball=False, use_extra=False)
    cal = _cal(nome)
    A = []
    for ra in p.m.rallies:
        vic = p.near_team.get(p.side_key(ra))
        for a in ra.touches:
            f = a.row.fields
            if a.skill == "A" and a.video_time is not None and rc(f[6]) and len(f[0]) > 10 and f[0][10].isdigit():
                A.append((a.video_time, a.team == vic, rc(f[6]), f[0][10]))
    return misura(nome, A, cal, cal.data["image_size"][1])


def _cal(nome):
    from azioni import partite
    return load_calibration(partite()[nome]["calibrazione"])


def riassunto(titolo, R):
    ok = [r for r in R if r["ok"]]
    if not R:
        return
    zg = sum(r["z"] == r["zv"] for r in ok)
    d = np.array([r["d"] for r in ok]) if ok else np.array([np.nan])
    print(f"{titolo}: {len(R)} attacchi · arrivo stimato {len(ok)} · zona giusta {zg} ({zg / len(R):.0%} di tutti)"
          f" · distanza mediana {np.nanmedian(d):.1f} m · entro 1,5 m {np.mean(d <= 1.5) * len(ok) / len(R):.0%}")


def main():
    tutti = collections.defaultdict(list)
    R = jon_tie()
    riassunto("JON-TIE (720x576), Santa Teresa vicina → arrivo nella metà lontana", R)
    for nome in SYNC:
        R = sync(nome)
        riassunto(f"{nome} · arrivo nella metà vicina", [r for r in R if not r["vicino"]])
        riassunto(f"{nome} · arrivo nella metà lontana", [r for r in R if r["vicino"]])
        for r in R:
            tutti["vicina" if not r["vicino"] else "lontana"].append(r)
    for k, R in tutti.items():
        riassunto(f"TUTTE LE 9 PARTITE · arrivo nella metà {k}", R)


if __name__ == "__main__":
    main()
