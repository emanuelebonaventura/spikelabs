import sys, os, cv2, numpy as np
sys.path.insert(0, r"C:\Users\incom\Downloads\Aquila\dv4-vision-tracker")
from verita import partite, HERE
from palla import BallModel, track_segment
name = sys.argv[1]
B = np.load(os.path.join(HERE, "dati", f"palla_{name}.npz"))
cap = cv2.VideoCapture(os.path.join(HERE, "dati", partite()[name]["video"]))
model = BallModel("V4c")
for t0 in [float(x) for x in sys.argv[2:]]:
    ts, r = track_segment(model, cap, t0, t0 + 20)
    ok = r[:, 0] > 0 if r.shape[1] == 4 else np.ones(len(r), bool)
    best = []
    for lag in np.arange(-150, 151, 1):      # in fotogrammi
        j = np.searchsorted(B["t"], ts + lag / 30)
        j = np.clip(j, 0, len(B["t"]) - 1)
        m = ok & B["v"][j].astype(bool)
        if m.sum() < 50: continue
        d = np.hypot(B["x"][j][m] - r[m, 1], B["y"][j][m] - r[m, 2])
        best.append((np.mean(d < 15), lag))
    best.sort(reverse=True)
    print(f"t={t0:.0f}: miglior sfasamento {best[0][1]/30:+.2f} s (coincide {best[0][0]:.0%}), sfasamento 0: {dict((l, s) for s, l in best).get(0, 0):.0%}")
