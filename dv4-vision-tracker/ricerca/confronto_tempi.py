"""Tempi degli attacchi: file del collega e motore DV4 Sync, confrontati con la correzione dell'utente.

Si contano gli attacchi completati dall'utente (combinazione aggiunta nel "- corretto"), divisi fra
quelli di cui ha cambiato il tempo e quelli che ha tenuto.

Uso:
    python ricerca/confronto_tempi.py jon_tie
"""
import os
import sys
from collections import Counter

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
from dvw import Match
from sincronizza import output_path
from verita import partite


def attacchi(m):
    return [t for r in m.rallies for t in r.touches if t.skill in "AF"]


def riga(nome, err):
    n = len(err)
    if not n:
        return f"  {nome:34s} -"
    c = lambda f: f"{100 * sum(map(f, err)) / n:4.0f}%"
    return (f"  {nome:34s} uguale {c(lambda e: e == 0)}  entro 1 s {c(lambda e: abs(e) <= 1)}  "
            f"dopo >=1 s {c(lambda e: e >= 1)}  dopo >=2 s {c(lambda e: e >= 2)}  prima >=2 s {c(lambda e: e <= -2)}  (n {n})")


def main(name):
    info = partite()[name]
    orig = attacchi(Match(info["dvw"]))
    sync = attacchi(Match(output_path(name)))
    vero = attacchi(Match(os.path.normpath(os.path.join(os.path.dirname(info["dvw"]), "..", "..", info["verita"])))
                    if not os.path.isabs(info["verita"]) else Match(info["verita"]))
    assert len(orig) == len(sync) == len(vero)
    fatti = [k for k, (o, v) in enumerate(zip(orig, vero)) if v.row.code[6:8].strip("~") and not o.row.code[6:8].strip("~")]
    cambiati = [k for k in fatti if orig[k].video_time != vero[k].video_time]
    tenuti = [k for k in fatti if k not in cambiati]
    print(f"attacchi completati dall'utente: {len(fatti)} (tempo cambiato {len(cambiati)}, tenuto {len(tenuti)})\n")
    for gruppo, ks in (("tutti", fatti), ("tempo cambiato dall'utente", cambiati), ("tempo tenuto dall'utente", tenuti)):
        print(gruppo)
        print(riga("file del collega", [orig[k].video_time - vero[k].video_time for k in ks]))
        print(riga("motore DV4 Sync", [sync[k].video_time - vero[k].video_time for k in ks]))
    print("\nerrore del motore (s, motore - utente):", sorted(Counter(sync[k].video_time - vero[k].video_time for k in fatti).items()))


if __name__ == "__main__":
    main(sys.argv[1] if len(sys.argv) > 1 else "jon_tie")
