# Compatibilità con DataVolley 4: le partite di DV4 su questo PC, aperte e salvate da SpikeLabs, devono restare identiche.
"""1) byte per byte: originale contro "apri e salva" (tolte le due righe LASTCHANGE-DAY/NAM);
2) una modifica vera: cambio un codice nel set 2 e controllo che cambi solo quello che deve."""
import copy
import glob
import hashlib
import os
import sys

QUI = os.path.dirname(os.path.abspath(__file__))
STUDIO = os.path.dirname(QUI)
RADICE = os.path.dirname(STUDIO)
sys.path.insert(0, STUDIO)
sys.path.insert(0, os.path.join(RADICE, "dv4-vision-tracker"))
import dvw_scrivi  # noqa: E402

files = glob.glob(os.path.join(RADICE, "**", "*.dvw"), recursive=True) + glob.glob(r"C:\Data Project\Data Volley 4\**\*.dvw", recursive=True)
files = [x for x in files if os.sep + ".venv" + os.sep not in x]
visti, scelti = set(), []
for f in files:
    raw = open(f, "rb").read()
    if b"SpikeLabs" in raw or " - sync" in f or hashlib.md5(raw).hexdigest() in visti:
        continue
    visti.add(hashlib.md5(raw).hexdigest())
    scelti.append(f)

# tolte le righe LASTCHANGE; il CR resta dentro le righe, quindi si confronta anche il fine riga (CRLF o LF)
togli = lambda b: b"\n".join(l for l in b.split(b"\n") if not l.startswith((b"LASTCHANGE-DAY:", b"LASTCHANGE-NAM:")))  # noqa: E731
ok = 0
for f in scelti:
    raw = open(f, "rb").read()
    new = dvw_scrivi.componi(dvw_scrivi.leggi(f), base=f).encode("cp1252", "replace")
    if togli(raw) == togli(new):
        ok += 1
    else:
        a, b = togli(raw), togli(new)
        i = next(k for k in range(min(len(a), len(b))) if a[k] != b[k]) if a[:min(len(a), len(b))] != b[:min(len(a), len(b))] else min(len(a), len(b))
        print("DIVERSO", f, len(a), len(b), a[max(0, i - 60):i + 60], b[max(0, i - 60):i + 60])
print(f"byte per byte identici (tolte le righe LASTCHANGE): {ok}/{len(scelti)}")
errori = len(scelti) - ok

# modifica vera: cambio la valutazione di un attacco del set 2. Di preferenza la partita di Santa Teresa
# (dal 19/10 in dv4-vision-tracker/dati/addestramento/santateresa, prima in Amichevoli), se no la prima che ha un
# attacco nel set 2.
def _ha_attacco_set2(x):
    return any(r[8] == "2" and len(r[0]) > 5 and r[0][3] == "A" for r in dvw_scrivi.leggi(x)["righe"])
candidati = sorted(scelti, key=lambda x: ("santateresa" not in x.lower().replace(" ", ""), x))
f = next(x for x in candidati if _ha_attacco_set2(x))
p = dvw_scrivi.leggi(f)
q = copy.deepcopy(p)
i = next(k for k, r in enumerate(q["righe"]) if r[8] == "2" and len(r[0]) > 5 and r[0][3] == "A")
vecchio = q["righe"][i][0]
q["righe"][i][0] = vecchio[:5] + ("#" if vecchio[5] != "#" else "-") + vecchio[6:]
orig = dvw_scrivi._sezioni(open(f, encoding="cp1252", newline="").read())
nuovo = dvw_scrivi._sezioni(dvw_scrivi.componi(q, base=f))
print(f"\nmodifica in {f}: riga {i} {vecchio} -> {q['righe'][i][0]}")
cambiate = {}
for sez in orig:
    a, b = orig[sez], nuovo.get(sez, [])
    d = [k for k in range(max(len(a), len(b))) if (a[k] if k < len(a) else None) != (b[k] if k < len(b) else None)]
    if d:
        print(f"  [{sez}] righe diverse: {len(d)}", [(a[k][:70] if k < len(a) else None, b[k][:70] if k < len(b) else None) for k in d[:3]])
        cambiate[sez] = d
# partita nuova (nessuna base): [3MATCH] come DV4 4.03.22
p2 = copy.deepcopy(p)
p2["righe"] = []
m = dvw_scrivi._sezioni(dvw_scrivi.componi(p2))["3MATCH"]
print("\npartita nuova [3MATCH]:", [x.replace(chr(15), "¤") for x in m])
print("originale    [3MATCH]:", [x.replace(chr(15), "¤") for x in orig["3MATCH"]])

# esito: tutti identici, e la modifica cambia una sola riga di scout (oltre a LASTCHANGE)
fuori = {k: v for k, v in cambiate.items() if k != "3DATAVOLLEYSCOUT"}
if list(fuori) != ["3SCOUT"] or len(fuori["3SCOUT"]) != 1:
    print("ERRORE: la modifica ha cambiato altro:", {k: len(v) for k, v in fuori.items()})
    errori += 1
print("\nESITO:", "OK" if not errori else f"{errori} problemi")
sys.exit(1 if errori else 0)
