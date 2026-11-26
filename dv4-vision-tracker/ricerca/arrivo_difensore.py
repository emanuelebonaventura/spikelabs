"""Arrivo dell'attacco da chi difende (misura, 2026-10-15).

La traccia della palla non basta per l'arrivo (ricerca/arrivo_palla.py). Qui: se dopo l'attacco c'è la
difesa (D) o il muro (B) dell'altra squadra con il numero del giocatore, la sua posizione in campo
(posto P1-P6 dai campi 14-25, oppure libero) e il suo ruolo (distanza in rotazione dal palleggiatore, campi
9-10) dicono dove arriva la palla. Si impara la zona più frequente dalle altre partite (una partita lasciata
fuori alla volta) e si confronta con la zona scritta dall'utente.

Uso: python ricerca/arrivo_difensore.py
"""
import collections
import glob
import os
import sys

HERE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, HERE)
from dvw import Match  # noqa: E402

FILES = sorted(f for f in glob.glob(os.path.join(HERE, "Stagione scorsa", "Sync", "*.dvw")) if " - sync" not in f)


def lineup(f, team):
    a = 14 if team == "*" else 20
    return [x.strip() for x in f[a:a + 6]]


def casi(path):
    out = []
    for ra in Match(path).rallies:
        T = ra.touches
        for k, a in enumerate(T):
            if a.skill != "A" or k + 1 >= len(T):
                continue
            c = a.row.fields[0]
            if len(c) < 11 or not c[10].isdigit():
                continue
            nx = T[k + 1]
            if nx.team == a.team or nx.skill not in "DB" or nx.player is None:
                continue
            f = nx.row.fields
            lu = lineup(f, nx.team)
            num = str(nx.player)
            pos = lu.index(num) + 1 if num in lu else 0                     # 0 = libero / fuori formazione
            sp = f[9 if nx.team == "*" else 10].strip()
            sp = int(sp) if sp.isdigit() else 0
            ruolo = (pos - sp) % 6 if pos and sp else -1                    # 0 = palleggiatore, 3 = opposto …
            out.append(dict(z=c[10], ev=a.eval, sk=nx.skill, pos=pos, ruolo=ruolo, start=c[9], sp=sp))
    return out


def main():
    P = {os.path.basename(f): casi(f) for f in FILES}
    chiavi = [("sk", "pos"), ("sk", "pos", "ruolo"), ("sk", "pos", "start"), ("sk", "pos", "ruolo", "start")]
    tot_att = 0
    for f in FILES:
        m = Match(f)
        tot_att += sum(1 for ra in m.rallies for a in ra.touches if a.skill == "A" and len(a.row.fields[0]) > 10 and a.row.fields[0][10].isdigit())
    n = sum(len(v) for v in P.values())
    print(f"{len(FILES)} partite · attacchi con zona d'arrivo {tot_att} · seguiti da difesa o muro avversario col numero {n} ({n / tot_att:.0%})")
    for key in chiavi:
        g1 = g3 = tot = 0
        per = collections.Counter()
        for nome, L in P.items():
            st = collections.defaultdict(collections.Counter)
            for o, M in P.items():
                if o == nome:
                    continue
                for c in M:
                    st[tuple(c[k] for k in key)][c["z"]] += 1
                    st[("sk", c["sk"])][c["z"]] += 1
            for c in L:
                cnt = st.get(tuple(c[k] for k in key)) or st[("sk", c["sk"])]
                top = [z for z, _ in cnt.most_common(3)]
                tot += 1
                g1 += bool(top) and top[0] == c["z"]
                g3 += c["z"] in top
                per[(c["sk"], c["pos"] == 0)] += bool(top) and top[0] == c["z"]
        print(f"chiave {'+'.join(key)}: zona giusta al primo colpo {g1 / tot:.0%}, fra le prime 3 {g3 / tot:.0%}")
    D = [c for v in P.values() for c in v if c["sk"] == "D"]
    print(f"di cui difese {len(D)} (libero {sum(c['pos'] == 0 for c in D)}), muri {n - len(D)}")


if __name__ == "__main__":
    main()
