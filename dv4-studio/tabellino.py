"""Tabellino della partita, come quello di DataVolley 4: per giocatore, per squadra e per set.

Definizioni ricavate dal tabellino vero di DV4 (Tabellino.pdf della partita Aquila-Santa Teresa
del 18/09/2026) e verificate numero per numero in tests/tabellino.py:

  Punti        = ace (S#) + attacchi vincenti (A#) + muri punto (B#)
  BP           = punti fatti mentre la propria squadra batteva (break point)
  V-P          = punti − errori diretti (battuta =, attacco =, attacco murato /, ricezione =)
  Battuta      Tot, Err (=), Pt (#)
  Ricezione    Tot, Err (=), Pos% = (# + +) / Tot, Prf% = # / Tot
  Attacco      Tot, Err (=), Mur (/), Pt (#), Pt% = Pt / Tot
  Muro         Pt (#)

Nelle righe per set DV4 scrive invece come sono arrivati i punti della squadra:
Bat + Att + Mu + Er.Av (errori avversari) = punteggio del set.
"""
import re


def _vuoto():
    return {"punti": 0, "bp": 0, "err": 0,
            "s_tot": 0, "s_err": 0, "s_pt": 0,
            "r_tot": 0, "r_err": 0, "r_pos": 0, "r_prf": 0,
            "a_tot": 0, "a_err": 0, "a_mur": 0, "a_pt": 0,
            "b_pt": 0}


def _somma(a, b):
    for k in b:
        if k in a and isinstance(b[k], int):
            a[k] += b[k]
    return a


def _conta(d, t, serve_team):
    """Aggiunge un tocco al conteggio d."""
    sk, ev = t.skill, t.eval or ""
    if sk == "S":
        d["s_tot"] += 1
        if ev == "=":
            d["s_err"] += 1
            d["err"] += 1
        if ev == "#":
            d["s_pt"] += 1
            d["punti"] += 1
            if serve_team == t.team:
                d["bp"] += 1
    elif sk == "R":
        d["r_tot"] += 1
        if ev == "=":
            d["r_err"] += 1
            d["err"] += 1
        if ev in "#+":
            d["r_pos"] += 1
        if ev == "#":
            d["r_prf"] += 1
    elif sk == "A":
        d["a_tot"] += 1
        if ev == "=":
            d["a_err"] += 1
            d["err"] += 1
        if ev == "/":
            d["a_mur"] += 1
            d["err"] += 1
        if ev == "#":
            d["a_pt"] += 1
            d["punti"] += 1
            if serve_team == t.team:
                d["bp"] += 1
    elif sk == "B":
        if ev == "#":
            d["b_pt"] += 1
            d["punti"] += 1
            if serve_team == t.team:
                d["bp"] += 1


def calcola(m, nomi=None):
    """Tabellino completo di una partita (oggetto dvw.Match)."""
    nomi = nomi or {}
    squadre = m.teams
    sets = sorted({ra.set for ra in m.rallies if ra.set})
    # giocatori: numero → dati, per squadra e per set ("tot" = tutta la partita)
    gio = {"*": {}, "a": {}}
    tot = {"*": {s: _vuoto() for s in sets + ["tot"]}, "a": {s: _vuoto() for s in sets + ["tot"]}}
    # come sono arrivati i punti della squadra: battuta, attacco, muro, errori avversari
    punti = {t: {s: {"bat": 0, "att": 0, "mur": 0, "eav": 0, "tot": 0} for s in sets + ["tot"]} for t in ("*", "a")}
    # battute, ricezioni, break point e cambi palla, per i riepiloghi in fondo
    fasi = {t: {s: {"battute": 0, "bp": 0, "ricezioni": 0, "cp": 0, "cp_diretto": 0,
                    "att1_tot": 0, "att1_pt": 0, "att1_err": 0, "att1_mur": 0,
                    "att1p_tot": 0, "att1p_pt": 0, "att1p_err": 0, "att1p_mur": 0,
                    "att1n_tot": 0, "att1n_pt": 0, "att1n_err": 0, "att1n_mur": 0,
                    "ca_tot": 0, "ca_pt": 0, "ca_err": 0, "ca_mur": 0} for s in sets + ["tot"]}
            for t in ("*", "a")}
    # punti fatti e subiti per rotazione (posizione del palleggiatore)
    rot = {t: {s: {str(p): {"fatti": 0, "subiti": 0} for p in range(1, 7)} for s in sets + ["tot"]} for t in ("*", "a")}

    for ra in m.rallies:
        s = ra.set
        if s not in sets:
            continue
        serve = ra.touches[0].team if ra.touches and ra.touches[0].skill == "S" else None
        for t in ra.touches:
            if t.player is None:
                continue
            d = gio[t.team].setdefault(t.player, {x: _vuoto() for x in sets + ["tot"]})
            _conta(d[s], t, serve)
            _conta(d["tot"], t, serve)
            _conta(tot[t.team][s], t, serve)
            _conta(tot[t.team]["tot"], t, serve)
        # da dove arriva il punto dello scambio
        if ra.winner:
            w = ra.winner
            ultimo = ra.touches[-1] if ra.touches else None
            vinc = next((t for t in reversed(ra.touches) if t.team == w and (t.eval or "") == "#" and t.skill in "SAB"), None)
            for k in (s, "tot"):
                p = punti[w][k]
                p["tot"] += 1
                if vinc is None:
                    p["eav"] += 1                      # punto arrivato da un errore avversario
                else:
                    p[{"S": "bat", "A": "att", "B": "mur"}[vinc.skill]] += 1
                if serve:
                    fasi[serve][k]["battute"] += 1
                    altro = "a" if serve == "*" else "*"
                    fasi[altro][k]["ricezioni"] += 1 if any(t.skill == "R" for t in ra.touches) else 0
                    if w == serve:
                        fasi[serve][k]["bp"] += 1
                    else:
                        fasi[altro][k]["cp"] += 1
            # primo attacco di chi riceve (cambio palla diretto)
            if serve:
                ric = "a" if serve == "*" else "*"
                # il primo attacco dell'azione: se prima attacca chi batte (free ball rimandata,
                # palla che va e torna) l'attacco di chi riceve è già un contrattacco
                primo = next((t for t in ra.touches if t.skill == "A"), None)
                a1 = primo if primo is not None and primo.team == ric else None
                r1 = next((t for t in ra.touches if t.skill == "R" and t.team == ric), None)
                rev = (r1.eval or "") if r1 is not None else ""
                positiva, negativa = rev in "#+", rev in "-!"
                # DV4 conta come "primo attacco dopo ricezione" solo se la ricezione ha una
                # valutazione fra # + - ! : se la palla torna di là (/) o la ricezione non c'è,
                # anche il primo attacco è un contrattacco (verificato sui numeri di DV4)
                dopo_ric = positiva or negativa
                for t in ra.touches:
                    if t.skill != "A" or (t is a1 and dopo_ric):
                        continue
                    ev2 = t.eval or ""
                    for k in (s, "tot"):
                        f = fasi[t.team][k]
                        f["ca_tot"] += 1
                        if ev2 == "#":
                            f["ca_pt"] += 1
                        if ev2 == "=":
                            f["ca_err"] += 1
                        if ev2 == "/":
                            f["ca_mur"] += 1
                if a1 is not None and dopo_ric:
                    ev = a1.eval or ""
                    for k in (s, "tot"):
                        f = fasi[ric][k]
                        for pre in ("att1", "att1p" if positiva else "att1n"):
                            f[pre + "_tot"] += 1
                            if ev == "#":
                                f[pre + "_pt"] += 1
                            if ev == "=":
                                f[pre + "_err"] += 1
                            if ev == "/":
                                f[pre + "_mur"] += 1
                    if (a1.eval or "") == "#":
                        for k in (s, "tot"):
                            fasi[ric][k]["cp_diretto"] += 1
            # rotazione: posizione del palleggiatore di ogni squadra quando si fa il punto
            riga = ra.point_row.fields if ra.point_row is not None else None
            if riga:
                for team, idx in (("*", 9), ("a", 10)):
                    p = riga[idx].strip() if idx < len(riga) else ""
                    if p in rot[team][s]:
                        for k in (s, "tot"):
                            rot[team][k][p]["fatti" if ra.winner == team else "subiti"] += 1

    # posizione di partenza di ogni giocatore in ogni set (dalle righe di inizio set)
    parten = {"*": {}, "a": {}}
    for r in m.rows:
        if not r.code.endswith(">LUp") or r.set not in sets:
            continue
        for team, base in (("*", 14), ("a", 20)):
            for p in range(6):
                n = r.fields[base + p].strip() if base + p < len(r.fields) else ""
                if n.isdigit():
                    parten[team].setdefault(int(n), {})[r.set] = p + 1
    # chi entra dalla panchina (righe di cambio *c<esce>:<entra>): "*" nel set, come DV4
    for r in m.rows:
        mc = re.match(r"^([*a])c(\d+):(\d+)", r.code)
        if mc and r.set in sets:
            parten[mc.group(1)].setdefault(int(mc.group(3)), {}).setdefault(r.set, "*")

    def riga_gio(team, numero, d):
        g = {"numero": numero, "nome": nomi.get(f"{team}{numero:02d}", ""),
             "parte": parten[team].get(numero, {})}
        for s in sets + ["tot"]:
            x = dict(d[s])
            x["vp"] = x["punti"] - x["err"]
            g[str(s)] = x
        return g

    out = {"squadre": squadre, "set": sets, "giocatori": {}, "squadra": {}, "punti": {}, "fasi": {}, "rotazioni": {}}
    # DV4 nei riepiloghi in fondo conta i punti fatti dalla squadra (non gli errori avversari):
    # Punti BP = punti fatti battendo, Punti CP = punti fatti ricevendo (= punti totali − BP)
    for team in ("*", "a"):
        for s in sets + ["tot"]:
            f, x = fasi[team][s], tot[team][s]
            f["battute"] = x["s_tot"]
            f["ricezioni"] = x["r_tot"]
            f["bp"] = x["bp"]
            f["cp"] = x["punti"] - x["bp"]
            f["ogni_bp"] = round(f["battute"] / f["bp"], 2) if f["bp"] else None
            f["ogni_cp"] = round(f["ricezioni"] / f["cp"], 2) if f["cp"] else None
    for team in ("*", "a"):
        out["giocatori"][team] = [riga_gio(team, n, d) for n, d in sorted(gio[team].items())]
        out["squadra"][team] = {}
        for s in sets + ["tot"]:
            x = dict(tot[team][s])
            x["vp"] = x["punti"] - x["err"]
            out["squadra"][team][str(s)] = x
        out["punti"][team] = {str(s): punti[team][s] for s in sets + ["tot"]}
        out["fasi"][team] = {str(s): fasi[team][s] for s in sets + ["tot"]}
        out["rotazioni"][team] = {str(s): rot[team][s] for s in sets + ["tot"]}
    return out
