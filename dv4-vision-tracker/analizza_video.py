"""Analisi video in UN SOLO PASSAGGIO: Giocatori (YOLO11s), Palla (VballNetV4c) e Movimento (segnali).

Un thread decodifica il video UNA SOLA VOLTA (provando prima la decodifica hardware
`CAP_VIDEO_ACCELERATION_ANY`, con ripiego automatico su CPU) e affida la preparazione dei fotogrammi a
`PREPARATORI` thread; il thread principale li riprende in ordine e alimenta VballNetV4c (30 fps), YOLO11s (5 fps)
e i segnali di movimento (gli stessi 5 fps). Con ncnn su Vulkan giocatori e palla hanno un thread ciascuno; con gli
altri dispositivi i modelli li usa solo il thread principale (due thread insieme su DirectML si bloccano).

Scrive esattamente gli stessi tre file `.npz` (`persone_<n>.npz`, `palla_<n>.npz`, `segnali_<n>.npz`) e aggiorna
i log in `dati/log/<passo>_<n>.txt`, così `pannello.step_status` e SpikeLabs funzionano senza cambiare formato.

Uso:
    python analizza_video.py <partita> [--passi persone,palla,segnali] [--limit-s 60]
"""
import argparse
import collections
import os
import queue
import sys
import threading
import time
from concurrent.futures import ThreadPoolExecutor

import cv2
import numpy as np

from verita import HERE, partite
import dispositivo
import persone as mod_persone
import palla as mod_palla
import segnali as mod_segnali
from court_calibration import load_calibration

LOG_DIR = os.path.join(HERE, "dati", "log")
PREPARATORI = 2             # thread che preparano i fotogrammi per i modelli
NERI_MAX = 18000            # 5 minuti a 60 fps: fotogrammi letti tutti uniformi dall'inizio: la decodifica non funziona, non è il video


def _apri_video(path):
    """Apre il video provando la decodifica hardware, con ripiego trasparente sulla CPU. Il secondo valore dice quale
    delle due è davvero in uso: OpenCV per Linux accetta la richiesta ma decodifica comunque sulla CPU."""
    hw = False
    try:
        cap = cv2.VideoCapture(path, cv2.CAP_FFMPEG, [cv2.CAP_PROP_HW_ACCELERATION, cv2.VIDEO_ACCELERATION_ANY])
        if cap.isOpened():
            ok, _ = cap.read()
            if ok:
                cap.set(cv2.CAP_PROP_POS_FRAMES, 0)
                return cap, bool(cap.get(cv2.CAP_PROP_HW_ACCELERATION))
        cap.release()
    except Exception:
        pass
    cap = cv2.VideoCapture(path)
    return cap, hw


def _grigio(frame, size):
    """Immagine ridotta, grigia e sfocata su cui si contano i pixel cambiati (come in segnali.py)."""
    return cv2.GaussianBlur(cv2.cvtColor(cv2.resize(frame, size, interpolation=cv2.INTER_AREA), cv2.COLOR_BGR2GRAY),
                            (5, 5), 0)


class _Lavoratore:
    """Chiamate a un modello in un thread suo, con i risultati nell'ordine di arrivo. Al massimo `in_coda` in attesa, così
    la memoria resta limitata. `subito`: niente thread, si calcola quando si chiede (un solo modello alla volta)."""

    def __init__(self, subito, in_coda=6):
        self.ex = None if subito else ThreadPoolExecutor(1, thread_name_prefix="modello")
        self.posti, self.fatti, self.attesi = in_coda, [], collections.deque()

    def fai(self, f, *a):
        if self.ex is None:
            self.fatti.append(f(*a))
            return
        self.attesi.append(self.ex.submit(f, *a))
        while len(self.attesi) > self.posti:
            self.fatti.append(self.attesi.popleft().result())

    def tutti(self):
        while self.attesi:
            self.fatti.append(self.attesi.popleft().result())
        return self.fatti

    def chiudi(self):
        if self.ex:
            self.ex.shutdown(wait=True, cancel_futures=True)


def _scrivi_log(files, testo):
    for f in files.values():
        try:
            f.write(testo + "\n")
            f.flush()
        except OSError:
            pass


def run(name, passi=None, limit_s=None, ball_model_name="V4c", out_dir=None, log_dir=LOG_DIR):
    info = partite()[name]
    out_dir = out_dir or os.path.join(HERE, "dati")
    os.makedirs(out_dir, exist_ok=True)
    os.makedirs(log_dir, exist_ok=True)

    if passi is None:
        passi = [s for s in ("persone", "palla", "segnali")
                 if not os.path.exists(os.path.join(out_dir, f"{s}_{name}.npz"))]
    else:
        passi = [s for s in passi if s in ("persone", "palla", "segnali")]
    if not passi:
        print(f"Tutti i passi già completati per {name}.")
        return

    do_per = "persone" in passi
    do_pal = "palla" in passi
    do_seg = "segnali" in passi

    log_files = {s: open(os.path.join(log_dir, f"{s}_{name}.txt"), "w", encoding="utf-8") for s in passi}
    try:
        t0 = time.time()
        cap, hw = _apri_video(info["video"])
        if not cap.isOpened():
            raise RuntimeError(f"Impossibile aprire il video: {info['video']}")
        fps = cap.get(cv2.CAP_PROP_FPS) or 30.0
        n_frames = int(cap.get(cv2.CAP_PROP_FRAME_COUNT))
        W = int(cap.get(cv2.CAP_PROP_FRAME_WIDTH))
        H = int(cap.get(cv2.CAP_PROP_FRAME_HEIGHT))
        tot_min = max(n_frames / fps / 60.0, 0.1)
        hdr = f"analisi unificata ({', '.join(passi)}) · {W}x{H} @{fps:.2f} fps · decode={'HW' if hw else 'CPU'}"
        print(hdr, flush=True)
        _scrivi_log(log_files, hdr)

        # carica i modelli necessari prima di avviare il lettore
        yolo_sess = mod_persone.session() if do_per else None
        ball_model = mod_palla.BallModel(ball_model_name) if do_pal else None

        # maschere di movimento (se richiesto segnali)
        masks, seg_names, seg_size = None, None, None
        if do_seg:
            scale = mod_segnali.SMALL_W / W
            seg_size = (mod_segnali.SMALL_W, int(round(H * scale)))
            if info.get("calibrazione") and os.path.exists(info["calibrazione"]):
                masks = mod_segnali.zone_masks(load_calibration(info["calibrazione"]), seg_size, scale)
            else:
                masks = {"tutto": np.ones(seg_size[::-1], bool)}
            seg_names = list(masks)

        # cadenza: 30 fps se serve la palla (1 su 2 sui 60 fps), altrimenti solo 5 fps
        passo_pal = max(1, int(round(fps / 30.0)))
        step_5 = fps / mod_persone.FPS_OUT

        q = queue.Queue(maxsize=24)          # limita anche i fotogrammi in preparazione
        stop_ev = threading.Event()
        prepara = ThreadPoolExecutor(PREPARATORI, thread_name_prefix="prepara")
        err_reader = []

        def _put(item):
            while not stop_ev.is_set():
                try:
                    q.put(item, timeout=0.5)
                    return True
                except queue.Full:
                    continue
            return False

        def _fotogramma(i, t_sec, frame, take_pal, take_5):
            """Mette in coda le preparazioni del fotogramma (None = passo non richiesto)."""
            return _put((
                i, t_sec,
                prepara.submit(ball_model.prep, frame) if take_pal else None,
                prepara.submit(_grigio, frame, seg_size) if take_5 and do_seg else None,
                prepara.submit(mod_persone.letterbox, frame) if take_5 and do_per else None,
            ))

        def reader():
            i, bad, next_5, last_frame, last_t = 0, 0, 0.0, None, 0.0
            neri = 0                       # None appena si vede un'immagine vera
            try:
                while not stop_ev.is_set():
                    if limit_s and last_t > limit_s:
                        break
                    take_pal = do_pal and (i % passo_pal == 0)
                    take_5 = (do_per or do_seg) and (i >= next_5)
                    if not (take_pal or take_5):
                        if not cap.grab():
                            bad += 1
                            if i < n_frames - 30 and bad < 300:
                                i += 1
                                cap.set(cv2.CAP_PROP_POS_FRAMES, i)
                                continue
                            break
                        bad = 0
                        i += 1
                        continue
                    ok, frame = cap.read()
                    if not ok:
                        bad += 1
                        if i < n_frames - 30 and bad < 300:
                            t_est = last_t + (1.0 / fps if fps > 0 else 0.0)
                            cap.set(cv2.CAP_PROP_POS_FRAMES, i + 1)
                            if take_pal and last_frame is not None:
                                if not _fotogramma(i, t_est, last_frame, True, False):
                                    break
                            last_t = t_est
                            i += 1
                            continue
                        break
                    bad = 0
                    last_frame = frame
                    if neri is not None:
                        neri = neri + 1 if frame[::16, ::16].std() < 3 else None
                        if neri and neri >= NERI_MAX:
                            raise RuntimeError("il video viene decodificato nero: convertirlo in MP4 o aggiornare opencv-python")
                    t_sec = cap.get(cv2.CAP_PROP_POS_MSEC) / 1000.0
                    last_t = t_sec
                    if take_5:
                        next_5 += step_5
                    if not _fotogramma(i, t_sec, frame, take_pal, take_5):
                        break
                    i += 1
            except Exception as e:
                err_reader.append(e)
            finally:
                cap.release()
                _put(None)

        tr = threading.Thread(target=reader, daemon=True)
        tr.start()

        # accumulatori
        da_solo = not ((do_per and do_pal) and dispositivo.insieme())
        lav_per, lav_pal = _Lavoratore(da_solo), _Lavoratore(da_solo)
        per_ts, pal_t, pal_clip = [], [], []

        def _palla(clip):
            return ball_model.run([f.result() for f in clip], W, H)

        def _persone(f):
            return mod_persone.detect(yolo_sess, None, with_ball=True, pronta=f.result())
        seg_t, seg_v, seg_prev = [], [], None

        ultimo_log = t0
        ultimo_i = 0

        try:
            while True:
                item = q.get()
                if item is None:
                    break
                i, t_sec, f_palla, f_grigio, f_persone = item
                ultimo_i = i

                if f_palla:
                    pal_t.append(t_sec)
                    pal_clip.append(f_palla)
                    if len(pal_clip) == mod_palla.SEQ:
                        lav_pal.fai(_palla, pal_clip)
                        pal_clip = []

                if f_grigio:
                    g = f_grigio.result()
                    if seg_prev is not None:
                        changed = cv2.absdiff(g, seg_prev) > mod_segnali.DIFF_THR
                        seg_t.append(t_sec)
                        seg_v.append([float(changed[masks[k]].mean()) if masks[k].any() else 0.0 for k in seg_names])
                    seg_prev = g

                if f_persone:
                    per_ts.append(t_sec)
                    lav_per.fai(_persone, f_persone)

                ora = time.time()
                if ora - ultimo_log >= 20.0:
                    ultimo_log = ora
                    riga = f"  {i / fps / 60:.0f}/{tot_min:.0f} min ({ora - t0:.0f} s)"
                    print(riga, flush=True)
                    _scrivi_log(log_files, riga)
            pal_out = lav_pal.tutti()
            per_b, per_bb = ([list(x) for x in zip(*lav_per.tutti())] or [[], []])
            per_n, per_bn = [len(x) for x in per_b], [len(x) for x in per_bb]
        finally:
            stop_ev.set()
            while True:
                try:
                    q.get_nowait()
                except queue.Empty:
                    break
            tr.join(timeout=5)
            for lav in (lav_per, lav_pal):
                lav.chiudi()
            prepara.shutdown(wait=False, cancel_futures=True)

        if err_reader:
            raise err_reader[0]

        dt = time.time() - t0
        # salvataggio atomico dei .npz (stesso formato identico a persone.py / palla.py / segnali.py)
        def _salva_npz(p_out, **arr):
            tmp_out = p_out[:-4] + ".tmp.npz"
            try:
                np.savez_compressed(tmp_out, **arr)
                os.replace(tmp_out, p_out)
            except Exception:
                if os.path.exists(tmp_out):
                    try:
                        os.remove(tmp_out)
                    except OSError:
                        pass
                raise

        if do_per:
            p_out = os.path.join(out_dir, f"persone_{name}.npz")
            boxes = np.vstack(per_b) if any(per_n) else np.zeros((0, 5), np.float32)
            bballs = np.vstack(per_bb) if any(per_bn) else np.zeros((0, 3), np.float32)
            _salva_npz(p_out, t=np.array(per_ts, np.float64), n=np.array(per_n, np.int32),
                       boxes=boxes, n_ball=np.array(per_bn, np.int32), balls=bballs)
            msg = f"scritto {p_out} ({len(per_ts)} campioni, {dt:.0f} s)"
            print(msg, flush=True)
            log_files["persone"].write(msg + "\n"); log_files["persone"].flush()

        if do_pal:
            p_out = os.path.join(out_dir, f"palla_{name}.npz")
            res = np.vstack(pal_out) if pal_out else np.zeros((0, 4), np.float32)
            _salva_npz(p_out, t=np.asarray(pal_t[:len(res)]), v=res[:, 0], x=res[:, 1], y=res[:, 2], conf=res[:, 3])
            msg = f"scritto {p_out} ({len(res)} fotogrammi, palla vista {res[:, 0].mean() if len(res) else 0:.0%}, {dt:.0f} s)"
            print(msg, flush=True)
            log_files["palla"].write(msg + "\n"); log_files["palla"].flush()

        if do_seg:
            p_out = os.path.join(out_dir, f"segnali_{name}.npz")
            _salva_npz(p_out, t=np.array(seg_t), v=np.array(seg_v, np.float32),
                       names=np.array(seg_names), masks=np.array([masks[k] for k in seg_names]))
            msg = f"scritto {p_out} ({len(seg_t)} campioni, {dt:.0f} s)"
            print(msg, flush=True)
            log_files["segnali"].write(msg + "\n"); log_files["segnali"].flush()

        print(f"Fatto ({ultimo_i} fotogrammi in {dt:.1f} s, {ultimo_i / max(dt, 0.1):.1f} fps).", flush=True)
    finally:
        for f in log_files.values():
            try:
                f.close()
            except OSError:
                pass


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("partita")
    ap.add_argument("--passi", default="", help="elenco separato da virgola (persone,palla,segnali)")
    ap.add_argument("--limit-s", type=float, default=None)
    ap.add_argument("--modello-palla", default="V4c")
    ap.add_argument("--out-dir", default="")
    ap.add_argument("--log-dir", default="")
    a = ap.parse_args()
    passi = [x.strip() for x in a.passi.split(",") if x.strip()] if a.passi else None
    run(a.partita, passi=passi, limit_s=a.limit_s, ball_model_name=a.modello_palla,
        out_dir=a.out_dir or None, log_dir=a.log_dir or LOG_DIR)
