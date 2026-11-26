import sys, os, numpy as np
sys.path.insert(0, r"C:\Users\incom\Downloads\Aquila\dv4-vision-tracker")
from verita import partite, HERE
from dvw import Match
from azioni import rally_actions
for n in ["santateresa","vibo","ciclope_casa","lamezia","corigliano","palermo","corigliano_trasferta","vibo_trasferta","sciacca","letojanni"]:
    i = partite()[n]; m = Match(os.path.join(HERE, "dati", i["dvw"]))
    D = np.load(os.path.join(HERE, "dati", f"segnali_{n}.npz")); t = D["t"]
    out = []
    names = [str(x) for x in D["names"]]
    for key in ("tutto", "campo_lontano", "campo_vicino"):
        v = D["v"][:, names.index(key)]; rel = np.arange(-3, 6.01, 0.2); prof = []
        for r in m.rallies:
            if r.serve and r.serve.video_time is not None:
                idx = np.searchsorted(t, r.serve.video_time + rel); idx = np.clip(idx, 0, len(t)-1)
                x = v[idx]; prof.append(x / (x.mean() + 1e-9))
        p = np.mean(prof, 0); k = np.argmin(p[:30])  # minimo entro S+3
        rise = rel[k + np.argmax(np.diff(p[k:k+20]))]
        out.append(f"{key}: min {rel[k]:+.1f} salita {rise:+.1f}")
    g = [rally_actions(r)[0].video_time - r.serve.video_time for r in m.rallies if r.set in i["alzate_vere"] and r.serve and r.serve.video_time is not None and rally_actions(r) and rally_actions(r)[0].video_time is not None]
    print(f"{n:21} vero S->1° attacco {np.median(g):.0f} | " + " | ".join(out))
