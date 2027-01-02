"""Pannello di controllo dell'elaborazione delle partite.

Per ogni partita di dati/partite.json mostra lo stato di ogni passaggio
(calibrazione, giocatori, palla, movimento): fatto, in corso con percentuale e
tempo che manca, da fare, errore. Permette di lanciare i passaggi mancanti
(anche tutti insieme, in parallelo) e di aprire il calibratore sul video giusto.

I lavori partono staccati: continuano anche chiudendo il pannello.

Uso:
    python pannello.py
"""
import os
import re
import subprocess
import sys
import time

import tkinter as tk
from tkinter import messagebox, ttk

from verita import HERE, partite

import percorsi  # noqa: E402
import sistema  # noqa: E402
VENV_PY = percorsi.python_exe()
LOG_DIR = os.path.join(HERE, "dati", "log")
STEPS = [  # chiave, titolo, script, serve la calibrazione
    ("persone", "Giocatori", "persone.py", False),
    ("palla", "Palla", "palla.py", False),
    ("segnali", "Movimento", "segnali.py", True),
]
PROGRESS_RE = re.compile(r"(\d+)/(\d+) (?:min|scambi) \((\d+) s")

BG, PANEL, FG, MUTED = "#1b1b1d", "#252528", "#ececec", "#9a9aa2"
OK, WARN, ERR, ACCENT, BTN = "#5fd38d", "#f2b632", "#ff6b6b", "#f2b632", "#3a3a40"
FONT, FONT_B = ("Segoe UI", 10), ("Segoe UI", 10, "bold")
# NEW_PROCESS_GROUP | NO_WINDOW: console invisibile, ereditata anche dal processo figlio che il
# python.exe del .venv avvia (con DETACHED_PROCESS il figlio si aprirebbe una finestra nera sua).
# Priorità sotto il normale, ereditata dal figlio: SpikeLabs resta reattivo mentre l'analisi gira. Su Linux: sessione
# propria e nice (sistema.staccato, sistema.basso).


def step_status(step, name, info):
    """(stato, percentuale 0-100, testo). stato: fatto / incorso / errore / dafare / bloccato."""
    out = os.path.join(HERE, "dati", f"{step}_{name}.npz")
    log = os.path.join(LOG_DIR, f"{step}_{name}.txt")
    err = os.path.join(LOG_DIR, f"{step}_{name}.err")
    if os.path.exists(out) and not _log_running(log):
        return "fatto", 100, "fatto"
    err_uni = os.path.join(LOG_DIR, f"unificato_{name}.err")
    if os.path.exists(err) and os.path.getsize(err) and "Traceback" in _read(err):
        return "errore", 0, "errore (vedi dati/log)"
    if os.path.exists(log):
        txt = _read(log)
        if txt.startswith("avvio analisi unificata") and os.path.exists(err_uni) and os.path.getsize(err_uni) and "Traceback" in _read(err_uni):
            return "errore", 0, "errore (vedi dati/log)"
        m = PROGRESS_RE.findall(txt)
        age = time.time() - os.path.getmtime(log)
        if "scritto" in txt:
            return "fatto", 100, "fatto"
        if age < 600 and not (age > 30 and _processo_vivo(name) is False):  # log aggiornato ogni ~20 s; processo fermato = da rifare
            if m:
                done, tot, sec = map(int, m[-1])
                pct = max(0.0, min(100.0, 100 * done / tot)) if tot > 0 else 0.0
                left = sec * max(tot - done, 0) / max(done, 1) - age if tot > 0 else 0.0
                return "incorso", pct, f"{pct:.0f}% · fine tra ~{max(left, 0) / 60:.0f} min"
            return "incorso", 1, "avvio…"
    for key, _, _, needs_cal in STEPS:
        if key == step and needs_cal and not _has_cal(info):
            return "bloccato", 0, "serve la calibrazione"
    return "dafare", 0, "da fare"


def _log_running(log):
    if not os.path.exists(log):
        return False
    txt = _read(log)
    age = time.time() - os.path.getmtime(log)
    return "scritto" not in txt and age < 600 and not (age > 30 and _processo_vivo(name_from_log(log)) is False)


def name_from_log(log):
    return os.path.basename(log).split("_", 1)[1].rsplit(".", 1)[0]


_vivi = (0.0, None)


def _processo_vivo(name):
    """True/False se un processo di analisi per la partita `name` è attivo; None se non si sa (psutil assente)."""
    global _vivi
    try:
        import psutil
    except ImportError:
        return None
    if time.time() - _vivi[0] > 2 or _vivi[1] is None:
        righe = []
        for p in psutil.process_iter(["name", "cmdline"]):
            try:
                if (p.info["name"] or "").lower().startswith("python"):
                    righe.append(" ".join(p.info["cmdline"] or []))
            except (psutil.Error, OSError):
                pass
        _vivi = (time.time(), righe)
    script = ("analizza_video.py",) + tuple(s for _, _, s, _ in STEPS)
    return any(name in r.split() and any(s in r for s in script) for r in _vivi[1])


def _read(path):
    try:
        with open(path, encoding="utf-8", errors="replace") as f:
            return f.read().replace("\x00", "")
    except OSError:
        return ""


def _has_cal(info):
    return bool(info.get("calibrazione")) and os.path.exists(info["calibrazione"])


def launch(step, name):
    script = next(s for k, _, s, _ in STEPS if k == step)
    os.makedirs(LOG_DIR, exist_ok=True)
    py = VENV_PY if os.path.exists(VENV_PY) else sys.executable
    with open(os.path.join(LOG_DIR, f"{step}_{name}.txt"), "w", encoding="utf-8") as out, \
            open(os.path.join(LOG_DIR, f"{step}_{name}.err"), "w", encoding="utf-8") as err:
        subprocess.Popen(sistema.basso([py, "-u", os.path.join(HERE, script), name]), cwd=HERE,
                         stdin=subprocess.DEVNULL, stdout=out, stderr=err, **sistema.staccato())


def launch_unificato(passi, name):
    """Lancia i passi mancanti in UN SOLO passaggio sul video (`analizza_video.py`), staccato."""
    passi = [s for s in passi if s in ("persone", "palla", "segnali")]
    if not passi:
        return
    os.makedirs(LOG_DIR, exist_ok=True)
    py = VENV_PY if os.path.exists(VENV_PY) else sys.executable
    # azzera i vecchi log di errore dei passi che stanno per ripartire e crea i .txt così step_status vede subito "incorso"
    for s in passi:
        with open(os.path.join(LOG_DIR, f"{s}_{name}.txt"), "w", encoding="utf-8") as f:
            f.write("avvio analisi unificata…\n")
        err_p = os.path.join(LOG_DIR, f"{s}_{name}.err")
        if os.path.exists(err_p):
            try:
                os.remove(err_p)
            except OSError:
                pass
    err_uni = os.path.join(LOG_DIR, f"unificato_{name}.err")
    if os.path.exists(err_uni):
        try:
            os.remove(err_uni)
        except OSError:
            pass
    with open(os.path.join(LOG_DIR, f"unificato_{name}.txt"), "w", encoding="utf-8") as out, \
            open(err_uni, "w", encoding="utf-8") as err:
        subprocess.Popen(
            sistema.basso([py, "-u", os.path.join(HERE, "analizza_video.py"), name, "--passi", ",".join(passi)]),
            cwd=HERE, stdin=subprocess.DEVNULL, stdout=out, stderr=err, **sistema.staccato(),
        )


class Pannello:
    def __init__(self, root):
        self.root = root
        root.title("DV4 Vision Tracker · Elaborazione partite")
        root.configure(bg=BG)
        style = ttk.Style()
        style.theme_use("clam")
        for c, col in (("ok", OK), ("run", ACCENT), ("idle", BTN)):
            style.configure(f"{c}.Horizontal.TProgressbar", troughcolor=BTN, background=col,
                            bordercolor=PANEL, lightcolor=col, darkcolor=col)
        top = tk.Frame(root, bg=PANEL, padx=12, pady=10)
        top.pack(fill="x")
        tk.Label(top, text="Elaborazione partite", bg=PANEL, fg=FG, font=("Segoe UI", 13, "bold")).pack(side="left")
        self._btn(top, "Avvia tutto ciò che manca (in parallelo)", self.launch_all, accent=True).pack(side="right")
        self.summary = tk.Label(top, text="", bg=PANEL, fg=MUTED, font=FONT, padx=12)
        self.summary.pack(side="right")

        self.table = tk.Frame(root, bg=BG, padx=12, pady=10)
        self.table.pack(fill="both", expand=True)
        heads = ["Partita", "Calibrazione"] + [t for _, t, _, _ in STEPS] + [""]
        for c, h in enumerate(heads):
            tk.Label(self.table, text=h, bg=BG, fg=MUTED, font=FONT_B, anchor="w").grid(
                row=0, column=c, sticky="w", padx=6, pady=(0, 6))
        self.cells = {}
        for r, (name, info) in enumerate(partite().items(), start=1):
            tk.Label(self.table, text=f"{name}\n{info.get('descrizione', '')[:46]}", bg=BG, fg=FG, font=FONT,
                     justify="left", anchor="w").grid(row=r, column=0, sticky="w", padx=6, pady=6)
            cal = tk.Label(self.table, text="", bg=BG, font=FONT, anchor="w", width=14)
            cal.grid(row=r, column=1, sticky="w", padx=6)
            steps = {}
            for c, (key, _, _, _) in enumerate(STEPS, start=2):
                f = tk.Frame(self.table, bg=BG)
                f.grid(row=r, column=c, sticky="w", padx=6)
                bar = ttk.Progressbar(f, length=150, maximum=100, style="idle.Horizontal.TProgressbar")
                bar.pack(anchor="w")
                lab = tk.Label(f, text="", bg=BG, fg=MUTED, font=("Segoe UI", 9), anchor="w")
                lab.pack(anchor="w")
                steps[key] = (bar, lab)
            acts = tk.Frame(self.table, bg=BG)
            acts.grid(row=r, column=len(STEPS) + 2, sticky="w", padx=6)
            self._btn(acts, "Calibra", lambda n=name: self.calibrate(n)).pack(side="left", padx=2)
            self._btn(acts, "Avvia mancanti", lambda n=name: self.launch_missing(n)).pack(side="left", padx=2)
            self.cells[name] = (cal, steps)
        tk.Label(root, text="I lavori continuano anche chiudendo il pannello. Registri in dati/log.",
                 bg=BG, fg=MUTED, font=("Segoe UI", 9), pady=6).pack()
        self.refresh()

    def _btn(self, parent, text, cmd, accent=False):
        return tk.Button(parent, text=text, command=cmd, relief="flat", bd=0, padx=10, pady=4, cursor="hand2",
                         font=FONT_B if accent else FONT, bg=ACCENT if accent else BTN,
                         fg="#1b1b1d" if accent else FG, activebackground="#ffc94d" if accent else "#4a4a52")

    def refresh(self):
        P = partite()
        running = done = 0
        for name, (cal, steps) in self.cells.items():
            info = P[name]
            ok = _has_cal(info)
            cal.config(text="✓ fatta" if ok else "da fare", fg=OK if ok else WARN)
            for key, (bar, lab) in steps.items():
                st, pct, txt = step_status(key, name, info)
                bar["value"] = pct
                bar.config(style={"fatto": "ok", "incorso": "run"}.get(st, "idle") + ".Horizontal.TProgressbar")
                lab.config(text=txt, fg={"fatto": OK, "incorso": ACCENT, "errore": ERR}.get(st, MUTED))
                running += st == "incorso"
                done += st == "fatto"
        total = len(self.cells) * len(STEPS)
        self.summary.config(text=f"{done}/{total} passaggi fatti · {running} in corso")
        self.root.after(3000, self.refresh)

    def _missing(self, name):
        info = partite()[name]
        return [k for k, _, _, _ in STEPS if step_status(k, name, info)[0] in ("dafare", "errore")]

    def launch_missing(self, name):
        todo = self._missing(name)
        if not todo:
            messagebox.showinfo("Niente da fare", f"{name}: tutto fatto o in corso.")
            return
        for k in todo:
            launch(k, name)
        self.refresh()

    def launch_all(self):
        todo = [(k, n) for n in self.cells for k in self._missing(n)]
        if not todo:
            messagebox.showinfo("Niente da fare", "Tutto fatto o in corso.")
            return
        if messagebox.askyesno("Avvia", f"Avvio {len(todo)} lavori in parallelo:\n\n"
                               + "\n".join(f"• {n}: {k}" for k, n in todo)):
            for k, n in todo:
                launch(k, n)
            self.refresh()

    def calibrate(self, name):
        info = partite()[name]
        args = [sys.executable, os.path.join(HERE, "1_calibrate_court.py"), "--video", info["video"]]
        if info.get("calibrazione"):
            args += ["--output", info["calibrazione"]]
        subprocess.Popen(args, cwd=HERE)


def main():
    try:
        import ctypes
        ctypes.windll.shcore.SetProcessDpiAwareness(1)
    except (AttributeError, OSError):
        pass
    root = tk.Tk()
    Pannello(root)
    root.mainloop()


if __name__ == "__main__":
    main()
