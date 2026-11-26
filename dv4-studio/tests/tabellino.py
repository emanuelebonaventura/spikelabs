"""Il tabellino di SpikeLabs deve dare gli stessi numeri di DataVolley 4.

I valori attesi sono presi dal tabellino stampato da DV4 per Aquila - Santa Teresa del
18/09/2026 (Tabellino.pdf dato dall'utente).  Uso: python tests/tabellino.py
"""
import os
import sys

QUI = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.dirname(QUI))
sys.path.insert(0, os.path.join(os.path.dirname(os.path.dirname(QUI)), "dv4-vision-tracker"))

from dvw import Match          # noqa: E402
import studio                  # noqa: E402
import tabellino               # noqa: E402

# la partita è fra i file di addestramento del motore dal 2026-10-19
PARTITA = os.path.join(os.path.dirname(os.path.dirname(QUI)), "dv4-vision-tracker", "dati", "addestramento",
                       "santateresa", "&1_Ami01 Aquila B vs JONICA V.dvw")

# numero: (punti, bp, v-p, bat tot/err/pt, ric tot/err/pos/prf, att tot/err/mur/pt, muro pt)
CASA = {
    2: (17, 6, 9, (13, 4, 2), (10, 1, 40, 30), (26, 2, 1, 15), 0),
    4: (8, 1, 5, (10, 2, 0), (2, 0, 50, 0), (15, 1, 0, 7), 1),
    5: (12, 5, 7, (13, 2, 0), (1, 0, 100, 100), (16, 2, 1, 8), 4),
    9: (6, 3, 5, (11, 0, 0), (0, 0, 0, 0), (10, 1, 0, 6), 0),
    11: (8, 4, -4, (14, 2, 0), (14, 3, 57, 21), (28, 4, 3, 8), 0),
    13: (0, 0, -2, (0, 0, 0), (38, 2, 61, 39), (0, 0, 0, 0), 0),
    14: (2, 0, -2, (11, 4, 0), (1, 0, 0, 0), (3, 0, 0, 2), 0),
    15: (0, 0, -4, (3, 1, 0), (0, 0, 0, 0), (5, 1, 2, 0), 0),
    17: (0, 0, 0, (0, 0, 0), (9, 0, 78, 56), (0, 0, 0, 0), 0),
    23: (3, 0, -2, (7, 1, 0), (4, 0, 50, 0), (16, 2, 2, 3), 0),
    77: (2, 1, 2, (7, 0, 1), (0, 0, 0, 0), (1, 0, 0, 1), 0),
}
OSPITE = {
    2: (10, 3, 10, (11, 0, 1), (1, 0, 100, 0), (10, 0, 0, 6), 3),
    7: (3, 1, 1, (13, 1, 0), (1, 0, 0, 0), (11, 1, 0, 2), 1),
    8: (13, 5, 9, (10, 2, 0), (0, 0, 0, 0), (23, 1, 1, 12), 1),
    9: (5, 0, -6, (8, 3, 0), (17, 1, 47, 12), (22, 6, 1, 5), 0),
    11: (10, 8, 4, (12, 1, 2), (16, 1, 56, 50), (19, 3, 1, 7), 1),
    17: (8, 4, 2, (21, 5, 2), (0, 0, 0, 0), (6, 1, 0, 3), 3),
    18: (10, 3, 5, (10, 2, 0), (20, 0, 65, 25), (21, 2, 1, 10), 0),
    71: (5, 2, 4, (3, 0, 1), (0, 0, 0, 0), (9, 0, 1, 4), 0),
}
TOTALI = {                       # punti, bp, v-p, battuta, ricezione, attacco, muro
    "*": (58, 20, 14, (90, 16, 3), (79, 6, 58, 34), (120, 13, 9, 50), 5),
    "a": (65, 26, 26, (95, 16, 6), (74, 3, 57, 27), (125, 15, 5, 50), 9),
}
PUNTI_SET = {                    # per set: battuta, attacco, muro, errori avversari
    "*": {1: (1, 11, 2, 4), 2: (1, 13, 1, 9), 3: (0, 13, 2, 7), 4: (1, 13, 0, 11)},
    "a": {1: (2, 12, 4, 7), 2: (3, 15, 4, 4), 3: (0, 15, 0, 10), 4: (1, 8, 1, 10)},
}
SET_SQUADRA = {                  # per set: battuta (tot/err/pt), ricezione (tot/err/pos/prf), attacco (tot/err/mur/pt), muro
    "*": {1: ((19, 4, 1), (22, 2, 50, 41), (33, 2, 4, 11), 2),
          2: ((24, 2, 1), (20, 3, 60, 40), (32, 2, 4, 13), 1),
          3: ((23, 6, 0), (19, 0, 68, 21), (31, 4, 0, 13), 2),
          4: ((24, 4, 1), (18, 1, 56, 33), (24, 5, 1, 13), 0)},
    "a": {1: ((24, 2, 2), (15, 1, 53, 20), (32, 2, 2, 12), 4),
          2: ((26, 6, 3), (22, 1, 59, 36), (30, 3, 1, 15), 4),
          3: ((24, 5, 0), (17, 0, 65, 35), (33, 2, 2, 15), 0),
          4: ((21, 3, 1), (20, 1, 50, 15), (30, 8, 0, 8), 1)},
}
FASI = {                         # ricezioni, punti CP, ogni..., battute, punti BP, ogni...
    "*": (79, 38, 2.08, 90, 20, 4.5),
    "a": (74, 39, 1.9, 95, 26, 3.65),
}
ATTACCHI = {                     # (tot, punti%, err, mur) per: dopo ricezione + #, dopo ricezione - !, contrattacco
    "*": {"att1p": (45, 51, 6, 2), "att1n": (24, 38, 3, 3), "ca": (51, 35, 4, 4)},
    "a": {"att1p": (42, 48, 7, 1), "att1n": (24, 29, 3, 1), "ca": (59, 39, 5, 3)},
}
ROTAZIONI = {                    # differenza punti fatti-subiti per posizione del palleggiatore
    "*": {"6": -8, "5": 1, "4": 7, "3": -8, "2": 1, "1": 0},
    "a": {"6": -1, "5": -1, "4": -6, "3": 2, "2": 3, "1": 10},
}


def pct(n, tot):
    return round(100 * n / tot) if tot else 0


def main():
    m = Match(PARTITA)
    t = tabellino.calcola(m, studio.players(m))
    errori = []

    def uguale(che, avuto, atteso):
        if avuto != atteso:
            errori.append(f"{che}: {avuto} invece di {atteso}")

    for team, attesi in (("*", CASA), ("a", OSPITE)):
        gio = {g["numero"]: g for g in t["giocatori"][team]}
        for n, (p, bp, vp, s, r, a, b) in attesi.items():
            d = gio[n]["tot"]
            chi = f'{t["squadre"][0 if team == "*" else 1][:12]} {n}'
            uguale(f"{chi} punti", (d["punti"], d["bp"], d["vp"]), (p, bp, vp))
            uguale(f"{chi} battuta", (d["s_tot"], d["s_err"], d["s_pt"]), s)
            uguale(f"{chi} ricezione", (d["r_tot"], d["r_err"], pct(d["r_pos"], d["r_tot"]), pct(d["r_prf"], d["r_tot"])), r)
            uguale(f"{chi} attacco", (d["a_tot"], d["a_err"], d["a_mur"], d["a_pt"]), a)
            uguale(f"{chi} muro", d["b_pt"], b)
        d = t["squadra"][team]["tot"]
        p, bp, vp, s, r, a, b = TOTALI[team]
        uguale(f"{team} totali punti", (d["punti"], d["bp"], d["vp"]), (p, bp, vp))
        uguale(f"{team} totali battuta", (d["s_tot"], d["s_err"], d["s_pt"]), s)
        uguale(f"{team} totali ricezione", (d["r_tot"], d["r_err"], pct(d["r_pos"], d["r_tot"]), pct(d["r_prf"], d["r_tot"])), r)
        uguale(f"{team} totali attacco", (d["a_tot"], d["a_err"], d["a_mur"], d["a_pt"]), a)
        uguale(f"{team} totali muro", d["b_pt"], b)
        for s_n, atteso in PUNTI_SET[team].items():
            pu = t["punti"][team][str(s_n)]
            uguale(f"{team} punti set {s_n}", (pu["bat"], pu["att"], pu["mur"], pu["eav"]), atteso)
        for s_n, (bat, ric, att, mu) in SET_SQUADRA[team].items():
            w = t["squadra"][team][str(s_n)]
            uguale(f"{team} set {s_n} battuta", (w["s_tot"], w["s_err"], w["s_pt"]), bat)
            uguale(f"{team} set {s_n} ricezione", (w["r_tot"], w["r_err"], pct(w["r_pos"], w["r_tot"]), pct(w["r_prf"], w["r_tot"])), ric)
            uguale(f"{team} set {s_n} attacco", (w["a_tot"], w["a_err"], w["a_mur"], w["a_pt"]), att)
            uguale(f"{team} set {s_n} muro", w["b_pt"], mu)
        f = t["fasi"][team]["tot"]
        uguale(f"{team} fasi", (f["ricezioni"], f["cp"], f["ogni_cp"], f["battute"], f["bp"], f["ogni_bp"]), FASI[team])
        for pre, atteso in ATTACCHI[team].items():
            uguale(f"{team} {pre}", (f[pre + "_tot"], pct(f[pre + "_pt"], f[pre + "_tot"]), f[pre + "_err"], f[pre + "_mur"]), atteso)
        ro = t["rotazioni"][team]["tot"]
        for p_n, diff in ROTAZIONI[team].items():
            uguale(f"{team} rotazione P{p_n}", ro[p_n]["fatti"] - ro[p_n]["subiti"], diff)

    quanti = sum(len(x) for x in (CASA, OSPITE)) * 5 + 2 * (5 + 4 + 4 * 4 + 1 + 3 + 6)
    if errori:
        print(f"{len(errori)} differenze rispetto al tabellino di DV4:")
        for e in errori:
            print("  ", e)
        sys.exit(1)
    print(f"tabellino: {quanti} valori uguali a quelli stampati da DataVolley 4")


if __name__ == "__main__":
    main()
