import cv2, numpy as np, sys, os
sys.path.insert(0, r"C:\Users\incom\Downloads\Aquila\dv4-vision-tracker")
from verita import partite, HERE
src = os.path.join(HERE, "dati", partite()[sys.argv[1]]["video"])
conv = os.path.join(r"C:\Users\incom\Downloads\Aquila\dv4-studio\cache\video", sys.argv[1] + ".mp4")
a, b = cv2.VideoCapture(src), cv2.VideoCapture(conv)
def g(cap, t):
    cap.set(cv2.CAP_PROP_POS_MSEC, t * 1000); ok, f = cap.read()
    return cv2.resize(cv2.cvtColor(f, cv2.COLOR_BGR2GRAY), (160, 90)).astype(float) if ok else None
for t in [float(x) for x in (sys.argv[2:] or (300, 2500, 3960, 5500, 6200))]:
    ref = g(a, t)
    best = min(((np.abs(g(b, t + d / 30) - ref).mean(), d) for d in range(-12, 13)), key=lambda x: x[0])
    print(f"t={t}: miglior allineamento {best[1]:+d} fotogrammi (differenza {best[0]:.1f})")
