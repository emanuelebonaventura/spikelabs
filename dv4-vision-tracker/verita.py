"""Dati di verità e misura dei rilevatori.

Le partite di test sono descritte in dati/partite.json. Per ogni partita si
dichiara in quali set i tempi delle battute e delle alzate sono stati
verificati a mano: solo quelli valgono come verità.

    battute_vere("santateresa")  -> istanti veri delle battute
    alzate_vere("santateresa")   -> istanti veri delle alzate (tempo della riga d'attacco)
    caso_a("santateresa")        -> la partita come la vedrebbe il Caso A: solo la prima battuta ha il tempo
    valuta(trovati, veri, 1.0)   -> quanti eventi veri sono stati trovati entro ±1 s e con che errore

Uso:
    python verita.py                     # riepilogo di tutte le partite
    python verita.py --caso-a santateresa  # scrive dati/casoA_santateresa.dvw
"""
import argparse
import json
import os

import numpy as np

from dvw import Match
import percorsi

HERE = os.path.dirname(os.path.abspath(__file__))
PARTITE_JSON = os.path.join(HERE, "dati", "partite.json")


def partite():
    with open(PARTITE_JSON, encoding="utf-8") as f:
        data = json.load(f)
    base = os.path.dirname(PARTITE_JSON)
    out = {}
    for name, p in data.items():
        if name.startswith("_") or not isinstance(p, dict):
            continue
        # percorsi di questo PC: dvw relativi a dati/, video ritrovati per nome, calibrazione in dati/calibrazioni
        out[name] = percorsi.risolvi(p, base)
    return out


def carica(name):
    return Match(partite()[name]["dvw"])


def _scambi_sospetti(m, max_after_serve=30):
    """Scambi con tempi incoerenti: esclusi dalla verità."""
    bad = set()
    for ra in m.rallies:
        times = [t.video_time for t in ra.touches]
        s = ra.serve.video_time if ra.serve else None
        if None in times or s is None:
            bad.add((ra.set, ra.number))
        elif max(times) - s > max_after_serve or any(b < a for a, b in zip(times, times[1:])):
            bad.add((ra.set, ra.number))
    return bad


def battute_vere(name):
    info, m = partite()[name], carica(name)
    bad = _scambi_sospetti(m)
    return [{"set": ra.set, "scambio": ra.number, "t": ra.serve.video_time,
             "squadra": ra.serve.team, "giocatore": ra.serve.player}
            for ra in m.rallies
            if ra.set in info["battute_vere"] and ra.serve and ra.serve.video_time is not None
            and (ra.set, ra.number) not in bad]


def alzate_vere(name):
    """Istante in cui chi alza ha la palla in mano = tempo della riga d'attacco (definizione dell'utente)."""
    info, m = partite()[name], carica(name)
    bad = _scambi_sospetti(m)
    out = []
    for ra in m.rallies:
        if ra.set not in info["alzate_vere"] or (ra.set, ra.number) in bad:
            continue
        for n, a in enumerate(ra.of_skill("A"), 1):
            out.append({"set": ra.set, "scambio": ra.number, "attacco_n": n, "t": a.video_time,
                        "dopo_battuta": a.video_time - ra.serve.video_time,
                        "squadra": a.team, "giocatore": a.player})
    return out


def caso_a(name):
    """Partita senza sincronizzazione: resta solo il tempo della prima battuta."""
    m = carica(name)
    first = next(ra.serve for ra in m.rallies if ra.serve)
    for r in m.rows:
        if r is not first.row:
            m.set_video_time(r, None)
    return m


def valuta(trovati, veri, tolleranza=1.0):
    """Abbina ogni istante vero al trovato più vicino non ancora usato, entro la tolleranza (s).

    Ritorna: trovati_giusti, mancati, falsi_allarmi, errore medio e 90° percentile (s).
    """
    veri = sorted(veri)
    liberi = sorted(trovati)
    errori, mancati = [], 0
    for v in veri:
        if not liberi:
            mancati += 1
            continue
        i = int(np.argmin([abs(t - v) for t in liberi]))
        if abs(liberi[i] - v) <= tolleranza:
            errori.append(liberi.pop(i) - v)
        else:
            mancati += 1
    e = np.abs(errori)
    return {"veri": len(veri), "trovati_giusti": len(errori), "mancati": mancati,
            "falsi_allarmi": len(liberi), "richiamo": len(errori) / max(len(veri), 1),
            "errore_medio_s": float(e.mean()) if len(e) else None,
            "errore_p90_s": float(np.percentile(e, 90)) if len(e) else None}


def _riepilogo():
    for name, info in partite().items():
        m = carica(name)
        b, a = battute_vere(name), alzate_vere(name)
        sosp = sorted(_scambi_sospetti(m))
        print(f"{name}: {info['descrizione']}")
        print(f"  video: {info['video']}  ({'ok' if os.path.exists(info['video']) else 'MANCANTE'})")
        print(f"  battute vere: {len(b)} (set {info['battute_vere']}) · alzate vere: {len(a)} "
              f"(set {info['alzate_vere']})")
        if a:
            gaps = np.array([x["dopo_battuta"] for x in a if x["attacco_n"] == 1])
            print(f"  primo attacco dopo la battuta: mediana {np.median(gaps):.0f} s, range {gaps.min()}..{gaps.max()} s")
        print(f"  scambi esclusi perché incoerenti: {len(sosp)} {sosp}")


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--caso-a", metavar="PARTITA", help="scrive dati/casoA_<partita>.dvw")
    args = ap.parse_args()
    if args.caso_a:
        out = os.path.join(HERE, "dati", f"casoA_{args.caso_a}.dvw")
        caso_a(args.caso_a).save(out)
        print("scritto", out)
    else:
        _riepilogo()
