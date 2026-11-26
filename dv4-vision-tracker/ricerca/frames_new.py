import sys, os, cv2, numpy as np
sys.path.insert(0, r"C:\Users\incom\Downloads\Aquila\dv4-vision-tracker")
from verita import partite, HERE
from dvw import Match
from azioni import rally_actions
for name in ("vibo_trasferta", "sciacca", "letojanni"):
    i = partite()[name]; m = Match(os.path.join(HERE, "dati", i["dvw"]))
    cap = cv2.VideoCapture(os.path.join(HERE, "dati", i["video"]))
    def fr(t, lab):
        cap.set(cv2.CAP_PROP_POS_MSEC, t * 1000); ok, f = cap.read()
        f = cv2.resize(f, (384, 216)); cv2.putText(f, lab, (6, 22), 0, 0.6, (0, 255, 255), 2); return f
    rows = []
    for r in [r for r in m.rallies if r.set == 2][5:8]:
        a = rally_actions(r)
        if not a or not r.serve or r.serve.video_time is None: continue
        s = r.serve.video_time; t1 = a[0].video_time
        rows.append(np.hstack([fr(s, f"S {s}"), fr(s + 1, "S+1"), fr(s + 2, "S+2"), fr(t1 - 1, f"A-1"), fr(t1, f"A {t1} (+{t1-s})")]))
    out = os.path.join(HERE, "esempi", f"controllo_{name}.jpg"); cv2.imwrite(out, np.vstack(rows)); print(out)
