import sys, collections, numpy as np
sys.path.insert(0, r"C:\Users\incom\Downloads\Aquila\dv4-vision-tracker")
from verita import partite, HERE
from dvw import Match
from azioni import rally_actions
import os
for n, i in partite().items():
    if not i.get("alzate_vere"): continue
    m = Match(os.path.join(HERE, "dati", i["dvw"]))
    rs = [r for r in m.rallies if r.set in i["alzate_vere"] and r.serve and r.serve.video_time is not None]
    end_gap, next_gap, n_ok = [], [], 0
    for k, r in enumerate(rs):
        a = rally_actions(r)
        if not a or any(x.video_time is None for x in a): continue
        last = max(x.video_time for x in a)
        if r.point_row is not None and r.point_row.video_time is not None:
            end_gap.append(r.point_row.video_time - last)
        if k + 1 < len(rs): next_gap.append(rs[k+1].serve.video_time - last)
    e, g = np.array(end_gap), np.array(next_gap)
    print(f"{n:22} punto-ultimo attacco: mediana {np.median(e):.0f}s, min {e.min():.0f}, <0 {np.mean(e<0):.0%}, 1-6s {np.mean((e>=1)&(e<=6)):.0%} | battuta succ.-ultimo: mediana {np.median(g):.0f}s min {g.min():.0f}")
    nv = i.get("dvw_non_sync")
    if nv:
        m2 = Match(os.path.join(HERE, "dati", nv))
        d = collections.Counter()
        for r in m2.rallies:
            if not r.serve or r.serve.video_time is None: continue
            for x in rally_actions(r):
                if x.video_time is not None: d[x.video_time - r.serve.video_time] += 1
        print(f"{'':22} file live: attacco - battuta = {sorted(d.items())[:10]}")
