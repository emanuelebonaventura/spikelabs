# Compatibilità con DataVolley 4: le partite di DV4 su questo PC, aperte e salvate da SpikeLabs, devono restare identiche.
"""1) byte per byte: originale contro "apri e salva" (tolte le due righe LASTCHANGE-DAY/NAM);
2) una modifica vera: cambio un codice nel set 2 e controllo che cambi solo quello che deve."""
import copy
import glob
import hashlib
import sys

sys.path.insert(0, r"C:\Users\incom\Downloads\Aquila\dv4-studio")
sys.path.insert(0, r"C:\Users\incom\Downloads\Aquila\dv4-vision-tracker")
import dvw_scrivi  # noqa: E402

files = glob.glob(r"C:\Users\incom\Downloads\Aquila\**\*.dvw", recursive=True) + glob.glob(r"C:\Data Project\Data Volley 4\**\*.dvw", recursive=True)
visti, scelti = set(), []
for f in files:
    raw = open(f, "rb").read()
    if b"SpikeLabs" in raw or " - sync" in f or hashlib.md5(raw).hexdigest() in visti:
        continue
    visti.add(hashlib.md5(raw).hexdigest())
    scelti.append(f)

togli = lambda b: b"\r\n".join(l for l in b.split(b"\r\n") if not l.startswith((b"LASTCHANGE-DAY:", b"LASTCHANGE-NAM:")))  # noqa: E731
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

# modifica vera sulla partita di Santa Teresa: cambio la valutazione di un attacco del set 2
f = next(x for x in scelti if "Amichevoli" in x)
p = dvw_scrivi.leggi(f)
q = copy.deepcopy(p)
i = next(k for k, r in enumerate(q["righe"]) if r[8] == "2" and len(r[0]) > 5 and r[0][3] == "A")
vecchio = q["righe"][i][0]
q["righe"][i][0] = vecchio[:5] + ("#" if vecchio[5] != "#" else "-") + vecchio[6:]
orig = dvw_scrivi._sezioni(open(f, encoding="cp1252", newline="").read())
nuovo = dvw_scrivi._sezioni(dvw_scrivi.componi(q, base=f))
print(f"\nmodifica: riga {i} {vecchio} -> {q['righe'][i][0]}")
for sez in orig:
    a, b = orig[sez], nuovo.get(sez, [])
    d = [k for k in range(max(len(a), len(b))) if (a[k] if k < len(a) else None) != (b[k] if k < len(b) else None)]
    if d:
        print(f"  [{sez}] righe diverse: {len(d)}", [(a[k][:70] if k < len(a) else None, b[k][:70] if k < len(b) else None) for k in d[:3]])
# partita nuova (nessuna base): [3MATCH] come DV4 4.03.22
p2 = copy.deepcopy(p)
p2["righe"] = []
m = dvw_scrivi._sezioni(dvw_scrivi.componi(p2))["3MATCH"]
print("\npartita nuova [3MATCH]:", [x.replace(chr(15), "¤") for x in m])
print("originale    [3MATCH]:", [x.replace(chr(15), "¤") for x in orig["3MATCH"]])
