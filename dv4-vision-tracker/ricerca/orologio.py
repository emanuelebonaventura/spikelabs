import sys, os, numpy as np
sys.path.insert(0, r"C:\Users\incom\Downloads\Aquila\dv4-vision-tracker")
from verita import partite, HERE
from dvw import Match
from azioni import rally_actions
def sec(c):
    try: h, m, s = map(int, c.split(".")); return h*3600+m*60+s
    except Exception: return None
for n, i in partite().items():
    if not i.get("alzate_vere"): continue
    m = Match(os.path.join(HERE, "dati", i["dvw"]))
    d, dv, dtrue = [], [], []
    for r in m.rallies:
        if r.set not in i["alzate_vere"] or not r.serve or r.serve.video_time is None or r.point_row is None: continue
        a = rally_actions(r)
        if not a or any(x.video_time is None for x in a): continue
        cs, cp = sec(r.serve.row.fields[7]), sec(r.point_row.fields[7])
        if cs is None or cp is None: continue
        dur = cp - cs; true = max(x.video_time for x in a) - r.serve.video_time
        d.append(dur - true); dtrue.append(true); dv.append(dur - (r.point_row.video_time - r.serve.video_time))
    d, dv = np.array(d), np.array(dv)
    tr = np.array(dtrue); print(f"   corr durata orologio vs vera {np.corrcoef(tr+d, tr)[0,1]:.2f}, min scarto {d.min():.0f}, p5 {np.percentile(d,5):.0f}, durata vera mediana {np.median(tr):.0f} p90 {np.percentile(tr,90):.0f}")
    print(f"{n:22} n={len(d)} (orologio punto - orologio battuta) - durata vera: mediana {np.median(d):.0f}s p10 {np.percentile(d,10):.0f} p90 {np.percentile(d,90):.0f} | uguale al tempo video del punto {np.mean(dv==0):.0%}")
