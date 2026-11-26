import sys, os, numpy as np, collections
sys.path.insert(0, r"C:\Users\incom\Downloads\Aquila\dv4-vision-tracker")
from verita import partite, HERE
from dvw import Match
from azioni import rally_actions
for n, i in partite().items():
    if not i.get("alzate_vere"): continue
    m = Match(os.path.join(HERE, "dati", i["dvw"])); g1, g2 = [], []
    for r in m.rallies:
        if r.set not in i["alzate_vere"] or not r.serve or r.serve.video_time is None: continue
        a = rally_actions(r)
        if not a or any(x.video_time is None for x in a): continue
        g1.append(a[0].video_time - r.serve.video_time)
        g2 += [a[k].video_time - a[k-1].video_time for k in range(1, len(a))]
    print(f"{n:22} prima azione - battuta: {sorted(collections.Counter(g1).items())[:9]} | tra azioni: {sorted(collections.Counter(g2).items())[:9]}")
