"""Proporzioni degli spezzoni esportati (`montaggio.esporta`) e delle parti unite (`video.unisci`), con piccoli video bianchi generati sul momento:
  - pixel non quadrati (1440x1080 con SAR 4:3 = 16:9): l'immagine riempie il fotogramma, senza bande né deformazioni;
  - 4:3 vero: bande nere solo ai lati, larghe quanto serve; più largo di 16:9: bande sopra e sotto;
  - 16:9 di misure diverse: fotogramma pieno, a 720 e a 1080, anche mescolati nello stesso montaggio.
"""
import os
import shutil
import subprocess
import sys
import tempfile

STUDIO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, STUDIO)
sys.path.insert(0, os.path.join(os.path.dirname(STUDIO), "dv4-vision-tracker"))
tmp = tempfile.mkdtemp(prefix="sl_test_montaggio_")
os.environ["SPIKELABS_DIARIO"] = os.path.join(tmp, "diario")
os.environ["SPIKELABS_PREFERENZE"] = os.path.join(tmp, "pref.json")

import montaggio  # noqa: E402
import studio  # noqa: E402
import video  # noqa: E402

FF = studio.ffmpeg()
# nome: (misura, SAR, parte del fotogramma 16:9 occupata in larghezza e in altezza)
VIDEO = {"pixel larghi": ("1440x1080", "4/3", 1, 1), "4:3": ("640x480", "1", 0.75, 1), "largo": ("1280x548", "1", 1, 0.761),
         "720p": ("1280x720", "1", 1, 1), "1080p": ("1920x1080", "1", 1, 1), "480p": ("854x480", "1", 1, 1)}


def crea(nome):
    misura, sar, *_ = VIDEO[nome]
    p = os.path.join(tmp, nome.replace(":", "-") + ".mp4")
    subprocess.run([FF, "-v", "error", "-y", "-f", "lavfi", "-i", f"color=white:s={misura}:r=25:d=1", "-vf", f"setsar={sar}",
                    "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p", p], check=True)
    return p


def bianco(path, t, w, h):
    """Quota di fotogramma bianca sulla riga e sulla colonna centrali, al secondo t."""
    r = subprocess.run([FF, "-v", "error", "-ss", str(t), "-i", path, "-frames:v", "1", "-pix_fmt", "gray", "-f", "rawvideo", "-"],
                       capture_output=True, check=True).stdout
    assert len(r) == w * h, f"misura del filmato diversa da {w}x{h}"
    return sum(v > 128 for v in r[w * (h // 2):w * (h // 2 + 1)]) / w, sum(v > 128 for v in r[w // 2::w]) / h


try:
    file = {n: crea(n) for n in VIDEO}
    parti = [video.info(FF, file[n]) for n in VIDEO]
    for altezza, unione in ((720, False), (1080, False), (720, True), (1080, True)):
        out = os.path.join(tmp, f"misto{altezza}{unione}.mp4")
        if unione:
            r = video.unisci(FF, parti, out, altezza=altezza)
            assert r["ok"] and r["modo"] == "riconverti", r
        else:
            montaggio.esporta(FF, [{"sorgente": file[n], "inizio": 0, "fine": 1} for n in VIDEO], out, altezza=altezza)
        for i, (n, (_, _, lw, lh)) in enumerate(VIDEO.items()):
            x, y = bianco(out, i + 0.5, altezza * 16 // 9, altezza)
            assert abs(x - lw) < 0.004 and abs(y - lh) < 0.004, f"{'unione' if unione else 'export'}, {n} a {altezza}p: occupa {x:.3f} x {y:.3f}, atteso {lw} x {lh}"
    print(f"OK  montaggio_video ({len(VIDEO)} proporzioni a 720p e 1080p, export e unione delle parti)")
finally:
    shutil.rmtree(tmp, ignore_errors=True)
