"""DV4 Vision Tracker - Fase 1: calibrazione del campo PER LINEE.

Invece di cliccare 4 angoli (spesso fuori inquadratura o coperti da pali e
giocatori) si cliccano 2+ punti su ogni linea a terra visibile, anche solo per
un tratto. Gli angoli vengono calcolati come incroci tra le linee, anche fuori
dal fotogramma, e l'omografia viene poi rifinita minimizzando la distanza in
pixel tra i punti cliccati e le linee del modello del campo. Se una linea ha 3+
punti viene stimata anche la distorsione radiale dell'obiettivo (k1), che
incurva le righe lunghe vicino ai bordi del fotogramma. La geometria sta in
court_calibration.py, condiviso con la Fase 2.

Coordinate campo in cm, viste dalla telecamera:
    x: 0 = laterale sinistra, 900 = laterale destra
    y: 0 = fondo lontano, 900 = linea centrale, 1800 = fondo vicino

Uso:
    python 1_calibrate_court.py [--video VIDEO] [--output calibration.json]
"""
import argparse
import json
import math
import os

import tkinter as tk
from tkinter import filedialog, messagebox

import cv2
import numpy as np
from PIL import Image, ImageTk

from court_calibration import (COURT_L, COURT_W, LINE_BY_KEY, LINES, WARN_PX, project,
                               solve)

COURT_SEGMENTS = [
    ((0, 0), (COURT_W, 0)), ((COURT_W, 0), (COURT_W, COURT_L)),
    ((COURT_W, COURT_L), (0, COURT_L)), ((0, COURT_L), (0, 0)),
    ((0, 600), (COURT_W, 600)), ((0, 900), (COURT_W, 900)), ((0, 1200), (COURT_W, 1200)),
]
ZONE_SEGMENTS = [((300, 0), (300, COURT_L)), ((600, 0), (600, COURT_L)),
                 ((0, 300), (COURT_W, 300)), ((0, 1500), (COURT_W, 1500))]
# Zone DV4 da sinistra a destra viste dalla telecamera; la metà lontana è specchiata
ZONE_LABELS = [((150, 150), 1), ((450, 150), 6), ((750, 150), 5),
               ((150, 450), 9), ((450, 450), 8), ((750, 450), 7),
               ((150, 750), 2), ((450, 750), 3), ((750, 750), 4),
               ((150, 1050), 4), ((450, 1050), 3), ((750, 1050), 2),
               ((150, 1350), 7), ((450, 1350), 8), ((750, 1350), 9),
               ((150, 1650), 5), ((450, 1650), 6), ((750, 1650), 1)]

GUIDE = """STRATEGIA DI CALIBRAZIONE

1. Pensa per linee, non per angoli.
Ogni linea a terra visibile, anche solo per un tratto, è un vincolo. Gli angoli li calcola il programma come incroci, anche fuori inquadratura.

2. Il minimo: le due laterali e due linee trasversali.
Meglio ancora tutte quelle che vedi: fondo lontano, 3 m, centrale, fondo vicino. Più linee = errore più basso e controllo incrociato.

3. Per ogni linea 2-4 punti, il più distanti possibile.
Clicca agli estremi del tratto visibile. Le linee dei 3 m continuano nel tratteggio fuori dal campo: usalo.

4. Zooma sulle linee lontane (rotella del mouse).
Nella metà lontana 1 pixel vale decine di cm; nella metà vicina pochi cm.

5. Solo linee a terra.
Niente nastro della rete, pali, antenne, linee del basket. Clicca al centro della riga bianca.

6. Scegli un fotogramma pulito.
Con lo slider cerca un momento senza giocatori sulle linee (riscaldamento, time-out).

7. Controlla prima di salvare.
Il campo proiettato (ciano) deve stare sopra tutte le righe, la vista dall'alto deve essere un rettangolo dritto, errore medio sotto 1,5 px.

8. Curvatura dell'obiettivo.
Le righe lunghe vicino ai bordi del video escono leggermente curve. Con "Correggi obiettivo" attivo il programma misura la curvatura dai punti: metti 3+ punti (sinistra, centro, destra) sulle righe lunghe, soprattutto il fondo vicino. Il campo proiettato allora segue la curva della riga.

COMANDI
Clic sinistro: aggiunge un punto alla linea attiva (o trascina un punto esistente)
Clic destro: elimina il punto
Rotella: zoom · Tasto centrale o Shift+trascina: sposta la vista · F: adatta
1-7 o Tab: cambia linea · Ctrl+Z: annulla · Canc: svuota la linea · Ctrl+S: salva"""


# --------------------------------------------------------------------------- #
# Interfaccia
# --------------------------------------------------------------------------- #

BG, PANEL, ROW_ACTIVE = "#1b1b1d", "#252528", "#3a3a40"
FG, MUTED = "#ececec", "#9a9aa2"
ACCENT, ACCENT_HI, BTN, BTN_HI = "#f2b632", "#ffc94d", "#3a3a40", "#4a4a52"
OK, WARN, ERR = "#5fd38d", "#f2b632", "#ff6b6b"
MODEL = "#00ffd0"
FONT, FONT_B, FONT_S = ("Segoe UI", 10), ("Segoe UI", 10, "bold"), ("Segoe UI", 9)


def _btn(parent, text, cmd, accent=False):
    return tk.Button(parent, text=text, command=cmd, relief="flat", bd=0, padx=10, pady=5,
                     font=FONT_B if accent else FONT, cursor="hand2",
                     bg=ACCENT if accent else BTN, fg="#1b1b1d" if accent else FG,
                     activebackground=ACCENT_HI if accent else BTN_HI,
                     activeforeground="#1b1b1d" if accent else FG)


def _fmt_time(t):
    return f"{int(t // 60):02d}:{t % 60:04.1f}"


class CalibApp:
    LOUPE, LOUPE_ZOOM = 150, 5
    BIRD_K, BIRD_M = 0.12, 150  # px per cm, margine attorno al campo in cm

    def __init__(self, root, video=None, output=None):
        self.root = root
        self.output_override = output
        self.video_path = None
        self.cap = None
        self.duration = 0.0
        self.time_s = 1.0
        self.frame = None
        self.pil = None
        self.points = {ln.key: [] for ln in LINES}
        self.history = []
        self.active = LINES[0].key
        self.result = None
        self.scale, self.off = 1.0, np.array([0.0, 0.0])
        self.drag = None
        self.drag_moved = False
        self.pan_start = None
        self._seek_job = None
        self._view_ready = False
        self.show_model = tk.BooleanVar(value=True)
        self.show_zones = tk.BooleanVar(value=False)
        self.fit_k1 = tk.BooleanVar(value=True)

        root.title("DV4 Vision Tracker · Calibrazione campo")
        root.configure(bg=BG)
        self._build_ui()
        self._bind()
        self._refresh_panel()
        if video:
            root.after(150, lambda: self.open_video(video))
        else:
            root.after(300, self.ask_video)

    # ----------------------------------------------------------------- layout
    def _build_ui(self):
        top = tk.Frame(self.root, bg=PANEL, padx=8, pady=6)
        top.pack(side="top", fill="x")
        _btn(top, "Apri video…", self.ask_video).pack(side="left")
        self.video_lbl = tk.Label(top, text="Nessun video", bg=PANEL, fg=MUTED, font=FONT, padx=10)
        self.video_lbl.pack(side="left")
        for txt, d in (("+10s", 10), ("+1s", 1)):
            _btn(top, txt, lambda d=d: self.step_time(d)).pack(side="right", padx=2)
        self.time_lbl = tk.Label(top, text="00:00.0", bg=PANEL, fg=FG, font=FONT_B, width=16)
        self.time_lbl.pack(side="right")
        for txt, d in (("−1s", -1), ("−10s", -10)):
            _btn(top, txt, lambda d=d: self.step_time(d)).pack(side="right", padx=2)
        self.slider = tk.Scale(top, from_=0, to=1, resolution=0.1, orient="horizontal", showvalue=False,
                               command=self._on_slider, bg=PANEL, fg=FG, troughcolor=BTN,
                               highlightthickness=0, sliderrelief="flat", bd=0, activebackground=ACCENT)
        self.slider.pack(side="right", fill="x", expand=True, padx=10)

        body = tk.Frame(self.root, bg=BG)
        body.pack(side="top", fill="both", expand=True)
        panel = tk.Frame(body, bg=PANEL, width=350, padx=12, pady=10)
        panel.pack(side="right", fill="y")
        panel.pack_propagate(False)
        self.canvas = tk.Canvas(body, bg=BG, highlightthickness=0, cursor="crosshair")
        self.canvas.pack(side="left", fill="both", expand=True)

        tk.Label(panel, text="Linee del campo", bg=PANEL, fg=FG, font=("Segoe UI", 12, "bold"),
                 anchor="w").pack(fill="x")
        tk.Label(panel, text="Clicca 2+ punti su ogni linea che vedi, anche in parte.",
                 bg=PANEL, fg=MUTED, font=FONT_S, anchor="w").pack(fill="x", pady=(0, 6))
        self.rows = {}
        for i, ln in enumerate(LINES):
            row = tk.Frame(panel, bg=PANEL, cursor="hand2", pady=3)
            row.pack(fill="x")
            sw = tk.Label(row, bg=ln.color, width=2)
            sw.pack(side="left", padx=(4, 8))
            name = tk.Label(row, text=f"{i + 1}  {ln.label}", bg=PANEL, fg=FG, font=FONT, anchor="w")
            name.pack(side="left", fill="x", expand=True)
            err = tk.Label(row, text="", bg=PANEL, fg=MUTED, font=FONT_S, width=8, anchor="e")
            err.pack(side="right")
            cnt = tk.Label(row, text="", bg=PANEL, fg=MUTED, font=FONT_S, width=5, anchor="e")
            cnt.pack(side="right")
            for w in (row, sw, name, cnt, err):
                w.bind("<Button-1>", lambda e, k=ln.key: self.set_active(k))
            self.rows[ln.key] = (row, name, cnt, err)

        self.hint_lbl = tk.Label(panel, text="", bg=PANEL, fg=MUTED, font=FONT_S, justify="left",
                                 anchor="w", wraplength=320)
        self.hint_lbl.pack(fill="x", pady=(8, 4))
        self.status_lbl = tk.Label(panel, text="", bg=BG, fg=FG, font=FONT_S, justify="left",
                                   anchor="nw", wraplength=310, padx=8, pady=6)
        self.status_lbl.pack(fill="x", pady=4)

        opts = tk.Frame(panel, bg=PANEL)
        opts.pack(fill="x", pady=2)
        for text, var, cmd in (("Campo proiettato", self.show_model, self.render_overlay),
                               ("Zone DV4", self.show_zones, self.render_overlay),
                               ("Correggi obiettivo", self.fit_k1, self._toggle_k1)):
            tk.Checkbutton(opts, text=text, variable=var, command=cmd, bg=PANEL, fg=FG,
                           selectcolor=BTN, activebackground=PANEL, activeforeground=FG,
                           font=FONT_S).pack(side="left")

        btns = tk.Frame(panel, bg=PANEL)
        btns.pack(fill="x", pady=6)
        for i, (text, cmd) in enumerate((("Annulla", self.undo), ("Svuota linea", self.clear_active),
                                         ("Adatta vista", self.fit_view), ("Ricomincia", self.reset_all),
                                         ("Guida", self.show_guide))):
            _btn(btns, text, cmd).grid(row=i // 3, column=i % 3, sticky="ew", padx=2, pady=2)
        for c in range(3):
            btns.columnconfigure(c, weight=1)
        _btn(panel, "Salva calibrazione", self.save, accent=True).pack(fill="x", pady=(2, 8))

        previews = tk.Frame(panel, bg=PANEL)
        previews.pack(fill="x")
        bw = int((COURT_W + 2 * self.BIRD_M) * self.BIRD_K)
        bh = int((COURT_L + 2 * self.BIRD_M) * self.BIRD_K)
        left = tk.Frame(previews, bg=PANEL)
        left.pack(side="left", anchor="n")
        tk.Label(left, text="Lente", bg=PANEL, fg=MUTED, font=FONT_S).pack(anchor="w")
        self.loupe = tk.Canvas(left, width=self.LOUPE, height=self.LOUPE, bg=BG, highlightthickness=0)
        self.loupe.pack()
        self.coord_lbl = tk.Label(left, text="", bg=PANEL, fg=MUTED, font=FONT_S, justify="left")
        self.coord_lbl.pack(anchor="w", pady=4)
        right = tk.Frame(previews, bg=PANEL)
        right.pack(side="right", anchor="n")
        tk.Label(right, text="Vista dall'alto", bg=PANEL, fg=MUTED, font=FONT_S).pack(anchor="w")
        self.bird = tk.Canvas(right, width=bw, height=bh, bg=BG, highlightthickness=0)
        self.bird.pack()

    def _bind(self):
        c = self.canvas
        c.bind("<Configure>", self._on_resize)
        c.bind("<Button-1>", self.on_down)
        c.bind("<B1-Motion>", self.on_drag)
        c.bind("<ButtonRelease-1>", self.on_up)
        c.bind("<Button-3>", self.on_right)
        c.bind("<Button-2>", self.on_pan_start)
        c.bind("<B2-Motion>", self.on_pan)
        c.bind("<MouseWheel>", self.on_wheel)
        c.bind("<Motion>", self.on_motion)
        r = self.root
        for i, ln in enumerate(LINES):
            r.bind(str(i + 1), lambda e, k=ln.key: self.set_active(k))
        r.bind("<Tab>", self._next_line)
        r.bind("<Control-z>", lambda e: self.undo())
        r.bind("<Control-s>", lambda e: self.save())
        r.bind("<Delete>", lambda e: self.clear_active())
        r.bind("f", lambda e: self.fit_view())

    # ------------------------------------------------------------------ video
    def ask_video(self):
        path = filedialog.askopenfilename(
            title="Seleziona il video",
            filetypes=(("Video", "*.mp4 *.avi *.mov *.mkv"), ("Tutti i file", "*.*")))
        if path:
            self.open_video(path)

    def default_output(self):
        if self.output_override:
            return self.output_override
        return os.path.splitext(self.video_path)[0] + ".calibration.json"

    def open_video(self, path):
        cap = cv2.VideoCapture(path)
        if not cap.isOpened():
            messagebox.showerror("Errore", f"Impossibile aprire il video:\n{path}")
            return
        if self.cap is not None:
            self.cap.release()
        self.cap, self.video_path = cap, path
        fps = cap.get(cv2.CAP_PROP_FPS) or 25
        self.duration = max(0.0, cap.get(cv2.CAP_PROP_FRAME_COUNT) / fps - 0.5)
        self.points = {ln.key: [] for ln in LINES}
        self.history.clear()
        self.time_s = min(1.0, self.duration)
        loaded = self._load_existing(self.default_output())
        self.video_lbl.config(text=os.path.basename(path) + ("  ·  calibrazione esistente caricata" if loaded else ""))
        self.slider.config(to=max(self.duration, 0.1))
        self.slider.set(self.time_s)
        self._view_ready = False
        self.load_frame(self.time_s)

    def _load_existing(self, path):
        if not os.path.exists(path):
            return False
        try:
            with open(path, encoding="utf-8") as f:
                data = json.load(f)
            for k, v in data.get("lines", {}).items():
                if k in self.points:
                    self.points[k] = [tuple(p) for p in v.get("points_px", [])]
            self.time_s = float(data.get("frame_time_s", self.time_s))
            self.fit_k1.set(bool(data.get("distortion", {}).get("enabled", True)))
            return any(self.points.values())
        except (OSError, ValueError, TypeError):
            return False

    def load_frame(self, t):
        self.cap.set(cv2.CAP_PROP_POS_MSEC, t * 1000)
        ok, frame = self.cap.read()
        if not ok:
            self.cap.set(cv2.CAP_PROP_POS_FRAMES, 0)
            ok, frame = self.cap.read()
            t = 0.0
        if not ok:
            messagebox.showerror("Errore", "Impossibile leggere un fotogramma dal video.")
            return
        self.time_s, self.frame = t, frame
        self.pil = Image.fromarray(cv2.cvtColor(frame, cv2.COLOR_BGR2RGB))
        self.time_lbl.config(text=f"{_fmt_time(t)} / {_fmt_time(self.duration)}")
        self.recompute()
        if not self._view_ready:
            self.fit_view()
            self._view_ready = True
        else:
            self.render_image()

    def _on_slider(self, value):
        if self.cap is None:
            return
        if self._seek_job:
            self.root.after_cancel(self._seek_job)
        self._seek_job = self.root.after(200, lambda: self.load_frame(float(value)))

    def step_time(self, d):
        if self.cap is None:
            return
        t = min(max(self.time_s + d, 0.0), self.duration)
        self.slider.set(t)

    # ------------------------------------------------------------------- view
    def to_img(self, x, y):
        return (np.array([x, y], float) - self.off) / self.scale

    def to_canvas(self, p):
        return np.asarray(p, float) * self.scale + self.off

    def fit_view(self):
        if self.pil is None:
            return
        cw, ch = max(self.canvas.winfo_width(), 50), max(self.canvas.winfo_height(), 50)
        w, h = self.pil.size
        x0, y0, x1, y1 = 0.0, 0.0, float(w), float(h)
        if self.result and "G" in self.result:
            # Allarga la vista agli angoli stimati fuori inquadratura, entro un limite ragionevole
            c = np.clip(self.result["corners_img"], [-w, -h], [2 * w, 2 * h])
            x0, y0 = min(x0, c[:, 0].min()), min(y0, c[:, 1].min())
            x1, y1 = max(x1, c[:, 0].max()), max(y1, c[:, 1].max())
        self.scale = 0.94 * min(cw / (x1 - x0), ch / (y1 - y0))
        self.off = np.array([(cw - (x1 - x0) * self.scale) / 2 - x0 * self.scale,
                             (ch - (y1 - y0) * self.scale) / 2 - y0 * self.scale])
        self.render_image()

    def _on_resize(self, _):
        if self.pil is not None:
            self.fit_view()
        else:
            self.render_image()

    def render_image(self):
        c = self.canvas
        c.delete("img")
        if self.pil is None:
            c.delete("all")
            c.create_text(c.winfo_width() / 2, c.winfo_height() / 2, text="Apri un video per iniziare",
                          fill=MUTED, font=("Segoe UI", 14), tags="img")
            return
        cw, ch = c.winfo_width(), c.winfo_height()
        w, h = self.pil.size
        s, (ox, oy) = self.scale, self.off
        x0, y0 = max(0, math.floor(-ox / s)), max(0, math.floor(-oy / s))
        x1, y1 = min(w, math.ceil((cw - ox) / s)), min(h, math.ceil((ch - oy) / s))
        if x1 > x0 and y1 > y0:
            crop = self.pil.crop((x0, y0, x1, y1))
            size = (max(1, round((x1 - x0) * s)), max(1, round((y1 - y0) * s)))
            crop = crop.resize(size, Image.NEAREST if s >= 3 else Image.BILINEAR)
            self._tk_img = ImageTk.PhotoImage(crop)
            c.create_image(x0 * s + ox, y0 * s + oy, image=self._tk_img, anchor="nw", tags="img")
        c.tag_lower("img")
        self.render_overlay()

    def render_overlay(self):
        c = self.canvas
        c.delete("ov")
        if self.pil is None:
            return
        w, h = self.pil.size
        a, b = self.to_canvas((0, 0)), self.to_canvas((w, h))
        c.create_rectangle(*a, *b, outline="#55555c", tags="ov")
        res = self.result if self.result and "G" in self.result else None

        if res and self.show_zones.get():
            for p, q in ZONE_SEGMENTS:
                self._model_segment(res, p, q, "#9fb4ff", width=1, dash=(3, 4))
            for p, z in ZONE_LABELS:
                x, y = self.to_canvas(res["dist"].distort(project(res["G"], [p]))[0])
                c.create_text(x + 1, y + 1, text=str(z), fill="black", font=FONT_B, tags="ov")
                c.create_text(x, y, text=str(z), fill="white", font=FONT_B, tags="ov")
        if res and self.show_model.get():
            for p, q in COURT_SEGMENTS:
                self._model_segment(res, p, q, MODEL)
            for x, y in res["corners_img"]:
                cx, cy = self.to_canvas((x, y))
                c.create_rectangle(cx - 4, cy - 4, cx + 4, cy + 4, outline="black", width=3, tags="ov")
                c.create_rectangle(cx - 4, cy - 4, cx + 4, cy + 4, outline=MODEL, width=1, tags="ov")
                if not (0 <= x <= w and 0 <= y <= h):
                    c.create_text(cx, cy + 14, text="angolo stimato", fill=MODEL, font=FONT_S, tags="ov")

        fitted = (self.result or {}).get("fitted", {})
        for ln in LINES:
            l = fitted.get(ln.key)
            if l is not None and (res is None or not self.show_model.get()):
                self._draw_inf_line(l, ln.color)
        for ln in LINES:
            r = 6 if ln.key == self.active else 4
            for p in self.points[ln.key]:
                x, y = self.to_canvas(p)
                c.create_oval(x - r, y - r, x + r, y + r, fill=ln.color, outline="black", width=2, tags="ov")

    def _model_segment(self, res, p, q, color, width=2, dash=()):
        """Segmento del campo proiettato nel video: curvo se c'è distorsione dell'obiettivo."""
        t = np.linspace(0, 1, 40 if res["k1"] else 2)[:, None]
        court = np.asarray(p, float) * (1 - t) + np.asarray(q, float) * t
        hp = np.c_[court, np.ones(len(court))] @ res["G"].T
        if hp[:, 2].min() * hp[:, 2].max() <= 0:
            return
        pts = self.to_canvas(res["dist"].distort(hp[:, :2] / hp[:, 2:3])).flatten().tolist()
        self.canvas.create_line(*pts, fill="black", width=width + 2, dash=dash, tags="ov")
        self.canvas.create_line(*pts, fill=color, width=width, dash=dash, tags="ov")

    def _draw_inf_line(self, l, color):
        cw, ch = self.canvas.winfo_width(), self.canvas.winfo_height()
        center = self.to_img(cw / 2, ch / 2)
        n = l[:2]
        p0 = center - (n @ center + l[2]) * n
        d = np.array([-n[1], n[0]]) * (cw + ch) / self.scale
        (x0, y0), (x1, y1) = self.to_canvas(p0 - d), self.to_canvas(p0 + d)
        self.canvas.create_line(x0, y0, x1, y1, fill=color, width=1, dash=(6, 4), tags="ov")

    # ------------------------------------------------------------ interazione
    def _hit(self, x, y, radius=9):
        best, best_d = None, radius
        for ln in LINES:
            for i, p in enumerate(self.points[ln.key]):
                d = math.dist(self.to_canvas(p), (x, y))
                if d <= best_d:
                    best, best_d = (ln.key, i), d
        return best

    def _push(self):
        self.history.append({k: list(v) for k, v in self.points.items()})
        del self.history[:-200]

    def on_down(self, e):
        if self.pil is None:
            return
        if e.state & 0x0001:  # Shift: sposta la vista
            self.on_pan_start(e)
            return
        hit = self._hit(e.x, e.y)
        if hit:
            self._push()
            self.drag, self.drag_moved = hit, False
            if hit[0] != self.active:
                self.set_active(hit[0])
            return
        p = self.to_img(e.x, e.y)
        w, h = self.pil.size
        if 0 <= p[0] < w and 0 <= p[1] < h:
            self._push()
            self.points[self.active].append((round(float(p[0]), 1), round(float(p[1]), 1)))
            self.recompute()
            self.render_overlay()

    def on_drag(self, e):
        if self.pan_start is not None:
            self.on_pan(e)
            return
        if not self.drag:
            return
        w, h = self.pil.size
        p = self.to_img(e.x, e.y)
        p = (round(float(min(max(p[0], 0), w - 1)), 1), round(float(min(max(p[1], 0), h - 1)), 1))
        k, i = self.drag
        self.points[k][i] = p
        self.drag_moved = True
        self.recompute(update_bird=False)
        self.render_overlay()
        self._update_loupe(e.x, e.y)

    def on_up(self, _):
        if self.pan_start is not None:
            self.pan_start = None
            return
        if self.drag:
            if not self.drag_moved:
                self.history.pop()
            self.drag = None
            self.recompute()

    def on_right(self, e):
        hit = self._hit(e.x, e.y)
        if hit:
            self._push()
            del self.points[hit[0]][hit[1]]
            self.recompute()
            self.render_overlay()

    def on_pan_start(self, e):
        self.pan_start = (e.x, e.y, self.off.copy())

    def on_pan(self, e):
        if self.pan_start is None:
            return
        x, y, off = self.pan_start
        self.off = off + (e.x - x, e.y - y)
        self.render_image()

    def on_wheel(self, e):
        if self.pil is None:
            return
        f = 1.25 if e.delta > 0 else 1 / 1.25
        new = min(max(self.scale * f, 0.05), 40.0)
        cur = np.array([e.x, e.y], float)
        self.off = cur - (cur - self.off) * (new / self.scale)
        self.scale = new
        self.render_image()

    def on_motion(self, e):
        self._update_loupe(e.x, e.y)

    def _update_loupe(self, x, y):
        if self.pil is None:
            return
        p = self.to_img(x, y)
        n = self.LOUPE / self.LOUPE_ZOOM
        x0, y0 = int(round(p[0] - n / 2)), int(round(p[1] - n / 2))
        crop = self.pil.crop((x0, y0, x0 + int(n), y0 + int(n))).resize((self.LOUPE, self.LOUPE), Image.NEAREST)
        self._tk_loupe = ImageTk.PhotoImage(crop)
        lc = self.loupe
        lc.delete("all")
        lc.create_image(0, 0, image=self._tk_loupe, anchor="nw")
        z = self.LOUPE_ZOOM
        for ln in LINES:
            for q in self.points[ln.key]:
                qx, qy = (q[0] - x0) * z, (q[1] - y0) * z
                if 0 <= qx <= self.LOUPE and 0 <= qy <= self.LOUPE:
                    lc.create_oval(qx - 4, qy - 4, qx + 4, qy + 4, outline=ln.color, width=2)
        m = self.LOUPE / 2
        color = LINE_BY_KEY[self.active].color
        lc.create_line(m, 0, m, m - 6, fill=color)
        lc.create_line(m, m + 6, m, self.LOUPE, fill=color)
        lc.create_line(0, m, m - 6, m, fill=color)
        lc.create_line(m + 6, m, self.LOUPE, m, fill=color)
        txt = f"px  {p[0]:.0f}, {p[1]:.0f}"
        if self.result and "H" in self.result:
            cx, cy = project(self.result["H"], self.result["dist"].undistort([p]))[0]
            txt += f"\ncm  {cx:.0f}, {cy:.0f}"
        self.coord_lbl.config(text=txt)

    def set_active(self, key):
        self.active = key
        self._refresh_panel()
        self.render_overlay()

    def _next_line(self, _):
        keys = [ln.key for ln in LINES]
        self.set_active(keys[(keys.index(self.active) + 1) % len(keys)])
        return "break"

    def undo(self):
        if self.history:
            self.points = self.history.pop()
            self.recompute()
            self.render_overlay()

    def clear_active(self):
        if self.points[self.active]:
            self._push()
            self.points[self.active] = []
            self.recompute()
            self.render_overlay()

    def reset_all(self):
        if any(self.points.values()) and messagebox.askyesno("Ricomincia", "Cancellare tutti i punti?"):
            self._push()
            self.points = {ln.key: [] for ln in LINES}
            self.recompute()
            self.render_overlay()

    def show_guide(self):
        top = tk.Toplevel(self.root, bg=PANEL)
        top.title("Guida alla calibrazione")
        top.geometry("560x680")
        txt = tk.Text(top, wrap="word", bg=PANEL, fg=FG, font=("Segoe UI", 10), relief="flat",
                      padx=16, pady=12, spacing2=2)
        txt.insert("1.0", GUIDE)
        txt.config(state="disabled")
        txt.pack(fill="both", expand=True)

    # ------------------------------------------------------------------ stato
    def recompute(self, update_bird=True):
        if self.pil is None:
            return
        self.result = solve(self.points, self.pil.size, fit_distortion=self.fit_k1.get())
        self._refresh_panel()
        if update_bird:
            self._update_bird()

    def _toggle_k1(self):
        self.recompute()
        self.render_overlay()

    def _refresh_panel(self):
        res = self.result or {}
        per_line = res.get("per_line", {})
        fitted = res.get("fitted", {})
        for ln in LINES:
            row, name, cnt, err = self.rows[ln.key]
            bg = ROW_ACTIVE if ln.key == self.active else PANEL
            for w in (row, name, cnt, err):
                w.config(bg=bg)
            n = len(self.points[ln.key])
            cnt.config(text=f"{n} pt" if n else "—", fg=FG if fitted.get(ln.key) is not None else MUTED)
            if ln.key in per_line and "G" in res:
                m = per_line[ln.key]
                err.config(text=f"{'⚠ ' if m > WARN_PX else ''}{m:.1f} px", fg=ERR if m > WARN_PX else OK)
            else:
                err.config(text="")
        self.hint_lbl.config(text=LINE_BY_KEY[self.active].hint)

        if self.pil is None:
            self.status_lbl.config(text="Nessun video aperto.", fg=MUTED)
        elif "error" in res:
            self.status_lbl.config(text=res["error"], fg=WARN)
        else:
            q = "ottimo" if res["rms"] < 1.0 else "buono" if res["rms"] < 1.5 else "da controllare"
            cmp = res["cm_per_px"]
            lines = [f"Errore medio {res['rms']:.2f} px ({q}) · max {res['max']:.1f} px",
                     f"{res['n_intersections']} incroci calcolati",
                     f"1 px ≈ {cmp['vicino']:.0f} cm (fondo vicino), {cmp['rete']:.0f} cm (rete), "
                     f"{cmp['lontano']:.0f} cm (fondo lontano)"]
            if res["k1"]:
                lines.append(f"Curvatura obiettivo corretta (k1 = {res['k1']:+.3f})")
            elif self.fit_k1.get():
                lines.append("Curvatura obiettivo: servono 3+ punti su una riga lunga")
            lines += ["⚠ " + w for w in res["warnings"]]
            color = ERR if res["warnings"] or res["rms"] >= 1.5 else OK
            self.status_lbl.config(text="\n".join(lines), fg=color)

    def _update_bird(self):
        bc = self.bird
        bc.delete("all")
        if not self.result or "H" not in self.result:
            bc.create_text(int(bc["width"]) / 2, int(bc["height"]) / 2, text="—", fill=MUTED)
            return
        k, m = self.BIRD_K, self.BIRD_M
        s = np.array([[k, 0, m * k], [0, k, m * k], [0, 0, 1.0]])
        bw, bh = int(bc["width"]), int(bc["height"])
        # Per ogni pixel della vista dall'alto: cm sul campo → pixel corretti → pixel del video
        xs, ys = np.meshgrid(np.arange(bw), np.arange(bh))
        court = np.c_[xs.ravel(), ys.ravel()] / k - m
        src = self.result["dist"].distort(project(self.result["G"], court)).astype(np.float32)
        top = cv2.remap(self.frame, src[:, 0].reshape(bh, bw), src[:, 1].reshape(bh, bw), cv2.INTER_LINEAR)
        for p, q in COURT_SEGMENTS:
            pp = project(s, [p, q]).round().astype(int)
            cv2.line(top, tuple(pp[0]), tuple(pp[1]), (208, 255, 0), 1, cv2.LINE_AA)
        self._tk_bird = ImageTk.PhotoImage(Image.fromarray(cv2.cvtColor(top, cv2.COLOR_BGR2RGB)))
        bc.create_image(0, 0, image=self._tk_bird, anchor="nw")

    # ---------------------------------------------------------------- salvataggio
    def save(self):
        res = self.result or {}
        if "G" not in res:
            messagebox.showwarning("Calibrazione incompleta", res.get("error", "Apri un video e traccia le linee."))
            return
        if (res["warnings"] or res["rms"] >= 1.5) and not messagebox.askyesno(
                "Calibrazione da controllare",
                "L'errore è alto o ci sono avvisi:\n\n" + "\n".join(res["warnings"] or ["errore medio alto"])
                + "\n\nSalvare comunque?"):
            return
        path = self.output_override or filedialog.asksaveasfilename(
            title="Salva calibrazione", defaultextension=".json",
            initialdir=os.path.dirname(self.default_output()),
            initialfile=os.path.basename(self.default_output()),
            filetypes=(("JSON", "*.json"),))
        if not path:
            return
        w, h = self.pil.size
        data = {
            "version": 3,
            "video": os.path.abspath(self.video_path),
            "frame_time_s": round(self.time_s, 2),
            "image_size": [w, h],
            "units": "cm",
            "map_width": COURT_W,
            "map_height": COURT_L,
            "axes": "x: 0 laterale sinistra -> 900 laterale destra; y: 0 fondo lontano -> 900 linea centrale "
                    "-> 1800 fondo vicino (visti dalla telecamera)",
            "note": "Le omografie lavorano su pixel CORRETTI dalla distorsione: usare "
                    "court_calibration.load_calibration(path).to_court(pixel_video).",
            "distortion": {"model": "radial_k1", "enabled": self.fit_k1.get(), "k1": res["k1"],
                           "center_px": res["dist"].c.tolist(), "norm_radius_px": res["dist"].r,
                           "formula": "p_corretto = c + (p - c) * (1 + k1 * (|p - c| / R)^2)"},
            "homography_matrix": res["H"].tolist(),
            "homography_court_to_image": res["G"].tolist(),
            "court_corners_px": res["corners_img"].round(1).tolist(),
            "rms_error_px": round(res["rms"], 3),
            "max_error_px": round(res["max"], 3),
            "cm_per_px": {k: round(v, 1) for k, v in res["cm_per_px"].items()},
            "lines": {ln.key: {"kind": ln.kind, "value_cm": ln.value,
                               "points_px": [list(p) for p in self.points[ln.key]]}
                      for ln in LINES if self.points[ln.key]},
        }
        with open(path, "w", encoding="utf-8") as f:
            json.dump(data, f, indent=2, ensure_ascii=False)
        self.status_lbl.config(text=self.status_lbl.cget("text") + f"\n\n✓ Salvata in {path}")


def main():
    parser = argparse.ArgumentParser(description="Calibrazione del campo da pallavolo per linee.")
    parser.add_argument("--video", help="video da calibrare (altrimenti si sceglie dalla finestra)")
    parser.add_argument("--output", help="file JSON di uscita (default: <video>.calibration.json)")
    args = parser.parse_args()
    try:  # nitidezza su schermi Windows con scaling > 100%
        import ctypes
        ctypes.windll.shcore.SetProcessDpiAwareness(1)
    except (AttributeError, OSError):
        pass
    root = tk.Tk()
    root.geometry("1500x900")
    try:
        root.state("zoomed")
    except tk.TclError:
        pass
    CalibApp(root, args.video, args.output)
    root.mainloop()


if __name__ == "__main__":
    main()
