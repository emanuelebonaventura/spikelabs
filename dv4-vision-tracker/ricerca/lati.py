import sys, os, cv2, numpy as np
sys.path.insert(0, r"C:\Users\incom\Downloads\Aquila\dv4-vision-tracker")
from verita import partite, HERE
from dvw import Match
for name in sys.argv[1:]:
    i = partite()[name]; m = Match(os.path.join(HERE, "dati", i["dvw"]))
    cap = cv2.VideoCapture(os.path.join(HERE, "dati", i["video"])); rows = []
    for st in sorted({r.set for r in m.rallies}):
        rs = [r for r in m.rallies if r.set == st and r.serve and r.serve.video_time is not None]
        tiles = []
        for r in (rs[3], rs[len(rs) // 2], rs[-3]):
            t = r.serve.video_time + 2
            cap.set(cv2.CAP_PROP_POS_MSEC, t * 1000); ok, f = cap.read(); f = cv2.resize(f, (480, 270))
            cv2.putText(f, f"set {st} batte {'CASA *' if r.serve.team == '*' else 'OSPITE a'} ({m.teams[0][:6] if r.serve.team=='*' else m.teams[1][:6]})", (6, 22), 0, 0.55, (0, 255, 255), 2)
            tiles.append(f)
        rows.append(np.hstack(tiles))
    out = os.path.join(HERE, "esempi", f"lati_{name}.jpg"); cv2.imwrite(out, np.vstack(rows)); print(out)
