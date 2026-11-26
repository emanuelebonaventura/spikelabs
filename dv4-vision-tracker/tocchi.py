"""Dataset dei tocchi: ogni riga di scout dei .dvw sincronizzati diventa un esempio etichettato.

Per lo scout dal video servono le etichette complete, non solo i tempi:
squadra, giocatore, fondamentale, tipo, valutazione, combinazione, zone,
coordinate, formazioni in campo e palleggiatore. Tutto è già nei .dvw.

Codice DV4 (campo 0), posizioni dei caratteri:
    0 squadra, 1-2 numero, 3 fondamentale, 4 tipo, 5 valutazione,
    6-7 combinazione d'attacco / chiamata, 8 obiettivo dell'alzata,
    9 zona di partenza, 10 zona di arrivo, 11 sottozona, 12 sottotipo,
    13 numero di giocatori (muro), 14 codice speciale. '~' = vuoto.
Coordinate (campi 4, 5, 6 = partenza, intermedia, arrivo): 4 cifre,
x = valore % 100, y = valore // 100 (griglia DV4), -1-1 = assente.

Tempo video: vero solo per S (battuta) e A/F (attacco, free ball). R = S,
B/D = A, E = A − 1 s sono ricavati da DV4 ('tempo_vero' = False).

Uso:
    python tocchi.py            # scrive dati/tocchi.csv e stampa i conteggi
"""
import csv
import json
import os
from collections import Counter

from dvw import Match

HERE = os.path.dirname(os.path.abspath(__file__))
DATI = os.path.join(HERE, "dati")
COLS = ["partita", "set", "scambio", "ordine", "squadra", "giocatore", "fondamentale", "tipo",
        "valutazione", "combinazione", "obiettivo", "zona_da", "zona_a", "sottozona", "sottotipo",
        "n_muro", "speciale", "da_x", "da_y", "mezzo_x", "mezzo_y", "a_x", "a_y",
        "tempo", "tempo_vero", "batte", "vince", "batte_dopo", "palleggiatore_casa",
        "palleggiatore_ospite", "casa_p1_p6", "ospite_p1_p6", "codice"]


def _ch(code, i):
    c = code[i] if len(code) > i else ""
    return "" if c == "~" else c


def _coord(v):
    v = v.strip()
    if not v.isdigit():
        return "", ""
    v = int(v)
    return v % 100, v // 100


def righe_partita(nome, m):
    rallies = m.rallies
    for k, ra in enumerate(rallies):
        serve = ra.serve
        dopo = rallies[k + 1].serve if k + 1 < len(rallies) and rallies[k + 1].set == ra.set else None
        for i, t in enumerate(ra.touches):
            f, code = t.row.fields, t.row.code
            da, mezzo, a = (_coord(f[j]) for j in (4, 5, 6))
            yield {
                "partita": nome, "set": ra.set, "scambio": ra.number, "ordine": i,
                "squadra": t.team, "giocatore": "" if t.player is None else t.player,
                "fondamentale": t.skill, "tipo": t.type, "valutazione": t.eval,
                "combinazione": (_ch(code, 6) + _ch(code, 7)) if t.player is not None else "",
                "obiettivo": _ch(code, 8), "zona_da": _ch(code, 9), "zona_a": _ch(code, 10),
                "sottozona": _ch(code, 11), "sottotipo": _ch(code, 12), "n_muro": _ch(code, 13),
                "speciale": _ch(code, 14),
                "da_x": da[0], "da_y": da[1], "mezzo_x": mezzo[0], "mezzo_y": mezzo[1],
                "a_x": a[0], "a_y": a[1],
                "tempo": "" if t.video_time is None else t.video_time,
                "tempo_vero": t.skill in "SAF",
                "batte": serve.team if serve else "", "vince": ra.winner or "",
                "batte_dopo": dopo.team if dopo else "",
                "palleggiatore_casa": f[9], "palleggiatore_ospite": f[10],
                "casa_p1_p6": " ".join(f[14:20]), "ospite_p1_p6": " ".join(f[20:26]),
                "codice": code,
            }


def main():
    partite = json.load(open(os.path.join(DATI, "partite.json"), encoding="utf-8"))
    out, per_partita = [], {}
    for nome, p in partite.items():
        if not isinstance(p, dict):
            continue
        dvw = os.path.normpath(os.path.join(DATI, p["dvw"]))
        video = os.path.normpath(os.path.join(DATI, p["video"]))
        if not (os.path.exists(dvw) and os.path.exists(video)):
            print(f"{nome}: manca il .dvw o il video, saltata")
            continue
        rows = list(righe_partita(nome, Match(dvw)))
        per_partita[nome] = rows
        out += rows
    path = os.path.join(DATI, "tocchi.csv")
    with open(path, "w", newline="", encoding="utf-8") as f:
        w = csv.DictWriter(f, COLS)
        w.writeheader()
        w.writerows(out)
    print(f"{len(out)} tocchi da {len(per_partita)} partite -> {path}\n")

    sk = "SREABDF&"
    print(f"{'partita':22s} " + " ".join(f"{s:>5s}" for s in sk))
    for nome, rows in per_partita.items():
        c = Counter(r["fondamentale"] for r in rows)
        print(f"{nome:22s} " + " ".join(f"{c[s]:5d}" for s in sk))
    c = Counter(r["fondamentale"] for r in out)
    print(f"{'totale':22s} " + " ".join(f"{c[s]:5d}" for s in sk))

    def quota(cond, skills):
        rs = [r for r in out if r["fondamentale"] in skills]
        return f"{100 * sum(map(cond, rs)) / max(len(rs), 1):.0f}%"
    print("\ncompletezza delle etichette:")
    print("  giocatore (tocchi attribuiti):", quota(lambda r: r["giocatore"] != "", "SREABDF"))
    print("  zone S (da, a):", quota(lambda r: r["zona_da"] != "", "S"), quota(lambda r: r["zona_a"] != "", "S"))
    print("  zone A (da, a):", quota(lambda r: r["zona_da"] != "", "A"), quota(lambda r: r["zona_a"] != "", "A"))
    print("  coordinate arrivo S / A:", quota(lambda r: r["a_x"] != "", "S"), quota(lambda r: r["a_x"] != "", "A"))
    print("  combinazione A:", quota(lambda r: r["combinazione"] != "", "A"))
    print("  valutazione:", quota(lambda r: r["valutazione"] != "", "SREABDF"))
    ok = [r for r in out if r["fondamentale"] == "S" and r["batte_dopo"]]
    print("  chi vince = chi batte dopo:",
          f"{100 * sum(r['vince'] == r['batte_dopo'] for r in ok) / len(ok):.1f}% su {len(ok)} scambi")


if __name__ == "__main__":
    main()
