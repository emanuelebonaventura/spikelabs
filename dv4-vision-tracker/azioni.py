"""Passo 3: tempi degli attacchi e delle free ball dentro lo scambio.

Partendo dalla battuta (già sincronizzata) si cerca, per ogni attacco/free ball
del `.dvw`, l'istante in cui chi alza ha la palla in mano (convenzione
dell'utente). Due pezzi:

1. un classificatore per istante (ogni 0,2 s) che stima "adesso c'è un'alzata
   della squadra X", da dove sono i giocatori in cm (calibrazione) e dal
   movimento; la metà campo della squadra che attacca si ricava da sola,
   set per set, guardando da quale fondo partono le sue battute;
2. per ogni scambio, programmazione dinamica che piazza in ordine le K azioni
   del `.dvw` scegliendo gli istanti più probabili con intervalli plausibili.

Valutazione: ogni partita viene stimata con un modello addestrato sulle ALTRE.
Confronto con il metodo fisso di DV4 (battuta + 3 s, poi + 4 s).
"""
import collections
import os

import numpy as np

from court_calibration import COURT_L, COURT_W, load_calibration
from verita import HERE, carica, partite

STEP = 0.2                                   # passo della griglia temporale (s)
OFFS = (-0.8, -0.4, 0.0, 0.4, 0.8)           # istanti attorno a t usati come contesto
BALL_OFFS = np.arange(-1.0, 3.01, 0.2)       # istanti della traiettoria della palla attorno a t
BALL_POS_OFFS = np.arange(-1.0, 3.01, 0.4)   # posizione 2D, velocità orizzontale e rimbalzo dal basso (up)
JUMP_OFFS = np.arange(0.0, 2.41, 0.4)        # salti: attacco ~1,5 s dopo il tempo dell'utente
OROLOGIO = os.environ.get("OROLOGIO", "1") == "1"
OROLOGIO_MARGINE = float(os.environ.get("OROLOGIO_MARGINE", "1"))
POSE_OFFS = np.arange(-0.4, 1.21, 0.2)       # mani alte di chi alza: attorno e subito dopo il tempo
XE = np.array([-300, 0, 300, 600, 900, 1200])
YE = np.array([-1500, -60, 300, 600, 900, 1200, 1500, 1860, 3000])


class Partita:
    """Dati di una partita pronti per il Passo 3: giocatori in cm, movimento, scambi."""

    def __init__(self, name, use_ball=True, use_extra=True):
        self.name = name
        info = partite()[name]
        self.m = carica(name)
        P = np.load(os.path.join(HERE, "dati", f"persone_{name}.npz"))
        self.pt, B = P["t"], P["boxes"]
        self.off = np.r_[0, np.cumsum(P["n"])]
        cal = load_calibration(info["calibrazione"])
        H = cal.data["image_size"][1]
        feet = cal.to_court(np.c_[(B[:, 0] + B[:, 2]) / 2, B[:, 3]])
        cut = B[:, 3] >= H - 3
        feet[cut, 1] = np.maximum(feet[cut, 1], 1870)       # piedi fuori quadro in basso
        self.feet = feet
        # precalcolo vettoriale delle griglie 5x8 per tutti i fotogrammi (identico a np.histogram2d, ~100x più veloce)
        n_frames = len(self.pt)
        sample = np.repeat(np.arange(n_frames, dtype=np.int32), np.diff(self.off))
        self._sample = sample
        if len(feet):
            fx, fy = feet[:, 0], feet[:, 1]
            bx = np.searchsorted(XE, fx, side="right") - 1
            by = np.searchsorted(YE, fy, side="right") - 1
            bx = np.where(fx == XE[-1], len(XE) - 2, bx)
            by = np.where(fy == YE[-1], len(YE) - 2, by)
            ok = (bx >= 0) & (bx < len(XE) - 1) & (by >= 0) & (by < len(YE) - 1)
            flat = sample[ok] * 40 + bx[ok] * 8 + by[ok]
            counts = np.bincount(flat, minlength=n_frames * 40).reshape(n_frames, 40)
            self._grids = np.sqrt(counts.astype(np.float64))
        else:
            self._grids = np.zeros((n_frames, 40), dtype=np.float64)
        self._grids_flip = self._grids[:, ::-1].copy()
        sp = os.path.join(HERE, "dati", f"segnali_{name}.npz")
        if os.path.exists(sp):
            S = np.load(sp)
            self.st = S["t"]
            sn = [str(x) for x in S["names"]]
            def _norm_sig(col):
                if col not in sn:
                    col = "tutto"
                v = S["v"][:, sn.index(col)]
                return np.log(v / (np.median(v) + 1e-6) + 1e-3)
            self.sv = _norm_sig("tutto")
            self.sv_near = _norm_sig("campo_vicino")
            self.sv_far = _norm_sig("campo_lontano")
            self.sv_snear = _norm_sig("battuta_vicina")
            self.sv_sfar = _norm_sig("battuta_lontana")
            self._sv_near_arr = np.column_stack([self.sv, self.sv_near, self.sv_far, self.sv_snear, self.sv_sfar])
            self._sv_far_arr = np.column_stack([self.sv, self.sv_far, self.sv_near, self.sv_sfar, self.sv_snear])
        else:
            self.st = self.sv = self.sv_near = self.sv_far = self.sv_snear = self.sv_sfar = None
            self._sv_near_arr = self._sv_far_arr = None
        self.ball = None
        self.bt = None
        if use_ball and os.path.exists(os.path.join(HERE, "dati", f"palla_{name}.npz")):
            from traiettoria import load as load_ball
            b = load_ball(name)
            # riferimento rete/campo in pixel per normalizzare posizione e velocità 2D della palla tra palestre diverse
            nl, nr = cal.to_image([(0, 900), (COURT_W, 900)])
            nf, nn = cal.to_image([(COURT_W / 2, 0), (COURT_W / 2, COURT_L)])
            net_cx = float((nl[0] + nr[0]) / 2.0)
            net_y = float((nl[1] + nr[1]) / 2.0)
            net_w = max(float(abs(nr[0] - nl[0])), 100.0)
            court_h = max(float(abs(nn[1] - nf[1])), 100.0)
            # sintesi ogni ~0,1 s indicizzata con i timestamp REALI `b["t"]` (POS_MSEC)
            k = max(1, int(round(b["fps"] / 10.0)))
            n = len(b["t"]) // k * k
            self.bt = b["t"][:n].reshape(-1, k).mean(1)
            bx = np.where(b["seen"][:n] > 0.5, (b["x"][:n] - net_cx) / (net_w / 2.0), 0.0)
            by = np.where(b["seen"][:n] > 0.5, (b["y"][:n] - net_y) / (court_h / 2.0), 0.0)
            bvx = np.clip(np.nan_to_num(b["vx"][:n]) / net_w, -4.0, 4.0)
            bup = np.log1p(np.clip(b["up"][:n], 0.0, None) / 1e4)
            self.ball = dict(
                turn=np.log1p(b["turn"][:n].reshape(-1, k).max(1) / 100),
                seen=b["seen"][:n].reshape(-1, k).mean(1),
                vy=np.clip(np.nan_to_num(b["vy"][:n]).reshape(-1, k).mean(1) / 500, -3, 3),
                bx=np.clip(np.nan_to_num(bx).reshape(-1, k).mean(1), -3.0, 3.0),
                by=np.clip(np.nan_to_num(by).reshape(-1, k).mean(1), -3.0, 3.0),
                vx=bvx.reshape(-1, k).mean(1),
                up=bup.reshape(-1, k).max(1),
            )
        # salti dai tracciati dei giocatori (calcolati una volta e messi da parte)
        self.jump = None
        self._jump_near = self._jump_far = None
        if use_extra:
            tp = os.path.join(HERE, "dati", f"tracce_{name}.npz")
            if not os.path.exists(tp):
                print("  calcolo tracce e salti dei giocatori…", flush=True)
                from tracking import track
                T = track(name)
                np.savez_compressed(tp, id=T["id"], jump=T["jump"])
            self.jump = np.load(tp)["jump"]
            if len(self.jump):
                fy_all = self.feet[:, 1]
                d_net = np.abs(fy_all - 900.0)
                def _fmax(mask):
                    out = np.full(n_frames, -np.inf, dtype=np.float64)
                    if np.any(mask):
                        np.maximum.at(out, sample[mask], self.jump[mask])
                    return np.where(np.isneginf(out), 0.0, out)
                near_own = _fmax((fy_all > 900.0) & (d_net < 600.0))
                near_oth = _fmax((fy_all <= 900.0) & (d_net < 250.0))
                far_own = _fmax((fy_all < 900.0) & (d_net < 600.0))
                far_oth = _fmax((fy_all >= 900.0) & (d_net < 250.0))
                self._jump_near = np.column_stack([near_own, near_oth])
                self._jump_far = np.column_stack([far_own, far_oth])
            else:
                self._jump_near = np.zeros((n_frames, 2), dtype=np.float64)
                self._jump_far = np.zeros((n_frames, 2), dtype=np.float64)
        # posa nella zona di rete: quanto sono alte le mani rispetto alle spalle
        self.pose = None
        pp = os.path.join(HERE, "dati", f"posa_{name}.npz")
        if use_extra and os.path.exists(pp) and os.environ.get("POSA", "0") == "1":
            D = np.load(pp)
            kb, kp = D["boxes"], D["kps"]
            pf = cal.to_court(np.c_[(kb[:, 0] + kb[:, 2]) / 2, kb[:, 3]]) if len(kb) else np.zeros((0, 2))
            h = np.maximum(kb[:, 3] - kb[:, 1], 1)
            ok = (kp[:, 5, 2] > 0.3) & (kp[:, 6, 2] > 0.3) & (kp[:, 9, 2] > 0.3) & (kp[:, 10, 2] > 0.3)
            shoulders = (kp[:, 5, 1] + kp[:, 6, 1]) / 2
            lower_wrist = np.maximum(kp[:, 9, 1], kp[:, 10, 1])       # tutte e due le mani in alto
            hands = np.where(ok, (shoulders - lower_wrist) / h, -0.5)
            self.pose = dict(t=D["t"], off=np.r_[0, np.cumsum(D["n"])], fy=pf[:, 1], hands=hands)
        self.clock = self._rally_clock()
        # 5° set: cambio campo quando una squadra arriva a 8
        self._after8, prev = set(), {}
        for ra in self.m.rallies:
            if ra.set >= 5 and max(prev.get(ra.set, (0, 0))) >= 8:
                self._after8.add((ra.set, ra.number))
            if ra.score:
                prev[ra.set] = ra.score
        self.cambio_campo = info.get("cambio_campo") is not False
        self.near_team = self._near_team_per_set()
        if not self.cambio_campo:
            # amichevole senza cambi di campo (detto dall'utente): un solo voto su tutta la partita
            team = "*" if sum(self._side_score.values()) > 0 else "a"
            self.near_team = {s: team for s in self.near_team}

    def _rally_clock(self):
        """Durata dello scambio dall'orologio DV (punto - battuta), solo se lo scout è stato fatto live:
        lo si riconosce perché l'orologio tra una battuta e l'altra avanza come il video."""
        def sec(c):
            try:
                h, mi, se = map(int, c.strip().split("."))
                return h * 3600 + mi * 60 + se
            except ValueError:
                return None
        rs = [r for r in self.m.rallies if r.serve and r.serve.video_time is not None and r.point_row is not None]
        cs = [sec(r.serve.row.fields[7]) for r in rs]
        ok = [(cs[k + 1] - cs[k]) - (rs[k + 1].serve.video_time - rs[k].serve.video_time)
              for k in range(len(rs) - 1) if cs[k] is not None and cs[k + 1] is not None and rs[k + 1].set == rs[k].set]
        if not ok or np.median(np.abs(ok)) > 3:
            return {}
        out = {}
        for r, c in zip(rs, cs):
            cp = sec(r.point_row.fields[7])
            if c is not None and cp is not None and 0 < cp - c < 90:
                out[(r.set, r.number)] = cp - c
        return out

    def _grid(self, i):
        return self._grids[i].reshape(5, 8)

    def _near_team_per_set(self):
        """Per ogni set, la squadra che sta nella metà vicina alla telecamera.

        Alla battuta, chi batte sta dietro il proprio fondo: si conta quante volte
        c'è qualcuno dietro il fondo vicino quando batte la casa e quando batte l'ospite.
        """
        score = collections.defaultdict(float)
        for ra in self.m.rallies:
            if not ra.serve or ra.serve.video_time is None:
                continue
            # la S può essere segnata anche 2-3 s prima del colpo: si guarda tutta la finestra
            i0 = np.searchsorted(self.pt, ra.serve.video_time - 0.4)
            i1 = np.searchsorted(self.pt, ra.serve.video_time + 3.0)
            idx = range(min(i0, len(self.pt) - 1), max(min(i1, len(self.pt)), i0 + 1))
            behind_near = np.mean([self._grid(i)[:, -1].sum() > 0 for i in idx if i < len(self.pt)]) > 0.3
            vote = (1 if behind_near else -1) * (1 if ra.serve.team == "*" else -1)
            score[ra.set] += -vote if self.side_key(ra) != ra.set else vote   # 5° set dopo il cambio: lati invertiti
        self._side_score = dict(score)
        out = {s: ("*" if v > 0 else "a") for s, v in score.items()}
        # partita ufficiale (detto dall'utente): si cambia campo a ogni set → set 1-4 decisi insieme
        # con l'alternanza; il 5° parte a sorteggio (voto suo) e cambia a 8 punti.
        regular = [s for s in score if s <= 4]
        if regular:
            v = sum(score[s] * (1 if s % 2 else -1) for s in regular)
            odd = "*" if v > 0 else "a"
            for s in regular:
                out[s] = odd if s % 2 else other(odd)
        for s in list(out):
            if s >= 5:
                out[s + 0.5] = other(out[s])
        return out

    def side_key(self, ra):
        """Chiave del lato per uno scambio: il numero del set, o set + 0,5 nel 5° set dopo il cambio a 8 punti."""
        return ra.set + 0.5 if (ra.set, ra.number) in self._after8 else ra.set

    def features_batch(self, ts, team, set_):
        """Versione vettoriale di `features` su un array di istanti `ts` (stessi valori, ~50x più veloce)."""
        ts = np.asarray(ts, dtype=np.float64)
        M = len(ts)
        if M == 0:
            return np.zeros((0, len(self.features(0.0, team, set_))), dtype=np.float64)
        if self.pose is not None:
            return np.asarray([self.features(float(t), team, set_) for t in ts], dtype=np.float64)
        flip = self.near_team.get(set_, "*") != team
        own_near = not flip
        n_pt = len(self.pt)
        grids = self._grids_flip if flip else self._grids
        sv_arr = self._sv_near_arr if own_near else self._sv_far_arr
        n_st = len(self.st) if self.st is not None else 0
        cols = [np.full((M, 1), 1.0 if own_near else -1.0, dtype=np.float64)]
        for o in OFFS:
            ip = np.minimum(np.searchsorted(self.pt, ts + o), n_pt - 1)
            cols.append(grids[ip])
            if sv_arr is not None:
                js = np.minimum(np.searchsorted(self.st, ts + o), n_st - 1)
                cols.append(sv_arr[js])
        if self.ball is not None:
            n_bt = len(self.bt)
            idx = np.clip(np.searchsorted(self.bt, ts[:, None] + BALL_OFFS[None, :]), 0, n_bt - 1)
            idxp = np.clip(np.searchsorted(self.bt, ts[:, None] + BALL_POS_OFFS[None, :]), 0, n_bt - 1)
            sx = -1.0 if flip else 1.0
            b = self.ball
            cols += [
                b["turn"][idx], b["seen"][idx], b["vy"][idx],
                b["bx"][idxp] * sx, b["by"][idxp],
                b["vx"][idxp] * sx, b["up"][idxp],
            ]
        if self.jump is not None:
            ij = np.minimum(np.searchsorted(self.pt, ts[:, None] + JUMP_OFFS[None, :]), n_pt - 1)
            jarr = self._jump_near if own_near else self._jump_far
            cols.append(jarr[ij].reshape(M, -1))
        return np.hstack(cols)

    def features(self, t, team, set_):
        """Contesto attorno a t, orientato in modo che la squadra `team` sia sempre nella metà vicina."""
        if self.pose is None:
            return self.features_batch(np.array([t], dtype=np.float64), team, set_)[0]
        flip = self.near_team.get(set_, "*") != team
        own_near = not flip
        out = [np.array([1.0 if own_near else -1.0])]
        for o in OFFS:
            i = min(np.searchsorted(self.pt, t + o), len(self.pt) - 1)
            g = self._grid(i)
            if flip:
                # specchio campo: y → 1800 - y (le fasce di YE sono simmetriche attorno alla rete,
                # tranne le due esterne, che si scambiano) e x → 900 - x
                g = g[::-1, ::-1]
            out.append(g.ravel())
            if self.sv is not None:
                j = min(np.searchsorted(self.st, t + o), len(self.st) - 1)
                if own_near:
                    out.append([self.sv[j], self.sv_near[j], self.sv_far[j], self.sv_snear[j], self.sv_sfar[j]])
                else:
                    out.append([self.sv[j], self.sv_far[j], self.sv_near[j], self.sv_sfar[j], self.sv_snear[j]])
        if self.ball is not None:
            # traiettoria da −1 s a +3 s: il tempo dell'utente cade poco prima del tocco di alzata,
            # il colpo d'attacco arriva ~1,5 s dopo
            idx = np.clip(np.searchsorted(self.bt, t + BALL_OFFS), 0, len(self.bt) - 1)
            idxp = np.clip(np.searchsorted(self.bt, t + BALL_POS_OFFS), 0, len(self.bt) - 1)
            sx = -1.0 if flip else 1.0
            out += [
                self.ball["turn"][idx], self.ball["seen"][idx], self.ball["vy"][idx],
                self.ball["bx"][idxp] * sx, self.ball["by"][idxp],
                self.ball["vx"][idxp] * sx, self.ball["up"][idxp],
            ]
        if self.jump is not None:
            # salto più alto della propria squadra (attacco) e dell'altra vicino a rete (muro)
            vals = []
            for o in JUMP_OFFS:
                i = min(np.searchsorted(self.pt, t + o), len(self.pt) - 1)
                sl = slice(self.off[i], self.off[i + 1])
                vals += _per_side(self.jump[sl], self.feet[sl, 1], own_near, own_reach=600, other_reach=250)
            out.append(vals)
        if self.pose is not None:
            vals = []
            pt = self.pose["t"]
            for o in POSE_OFFS:
                i = min(np.searchsorted(pt, t + o), len(pt) - 1)
                if len(pt) and abs(pt[i] - (t + o)) < 0.15:
                    sl = slice(self.pose["off"][i], self.pose["off"][i + 1])
                    vals += _per_side(self.pose["hands"][sl], self.pose["fy"][sl], own_near, 450, 250, empty=-0.5)
                else:
                    vals += [-0.5, -0.5]
            out.append(vals)
        return np.concatenate(out)


def correggi_lati(p, model, quota=0.6, scarto=0.15):
    """Controlla i lati del campo con il modello stesso, sui tempi di attacchi e free ball già scritti nello scout
    (dal vivo o del collega: vicini al vero di qualche secondo). Per ogni azione si guarda se il modello la riconosce
    meglio con i lati stimati o invertiti; i set si decidono a gruppi che cambiano lato insieme (set 1-4 con
    l'alternanza, 5° set con il cambio a 8, tutta la partita se non si cambia campo). Il gruppo si inverte solo se
    lo preferisce invertito almeno il 60% delle azioni e la probabilità media sale di almeno 0,15.
    Perché (2026-10-18, AQ26 - JON ripresa dal vivo): il voto "chi sta dietro il fondo vicino quando batte" era
    debole e contraddittorio (4, 9, −2, −3) e ha scelto il verso sbagliato in tutti e 4 i set; il modello vedeva
    gli attacchi nel momento giusto ma della squadra sbagliata (lati stimati 0,25-0,35, invertiti 0,75-0,91), e
    negli scambi lunghi ogni attacco finiva sul momento di quello dell'altra squadra. Restituisce i gruppi invertiti."""
    sig = lambda x: 1 / (1 + np.exp(-np.asarray(x)))
    offs = np.array([-1.2, -0.8, -0.4, 0.0, 0.4, 0.8])
    # raggruppa per (team, key) così si estrae e si valuta in pochi batch invece di centinaia di chiamate da 6 righe
    gruppi_tk = collections.defaultdict(list)
    for ra in p.m.rallies:
        if not ra.serve or ra.serve.video_time is None:
            continue
        key = p.side_key(ra)
        for t in rally_actions(ra):
            if t.video_time is None:
                continue
            gruppi_tk[(t.team, key)].append(t.video_time)
    per_key = collections.defaultdict(list)
    for (team, key), vtimes in gruppi_tk.items():
        ts = (np.asarray(vtimes, dtype=np.float64)[:, None] + offs[None, :]).ravel()
        g_sc = sig(model(p.features_batch(ts, team, key))).reshape(-1, len(offs)).max(axis=1)
        i_sc = sig(model(p.features_batch(ts, other(team), key))).reshape(-1, len(offs)).max(axis=1)
        per_key[key].extend(zip(g_sc.tolist(), i_sc.tolist()))
    info = partite().get(p.name, {})
    if info.get("cambio_campo") is False:
        gruppi = [list(per_key)]
    else:
        gruppi = [[k for k in per_key if k <= 4], [k for k in per_key if k > 4]]
    invertiti = []
    for g in gruppi:
        v = np.array([x for k in g for x in per_key[k]])
        if not len(v):
            continue
        meglio = float(np.mean(v[:, 1] > v[:, 0]))
        salto = float(v[:, 1].mean() - v[:, 0].mean())
        if meglio >= quota and salto >= scarto:
            for k in list(p.near_team):
                if k in g or (k - 0.5) in g or (k + 0.5) in g:
                    p.near_team[k] = other(p.near_team[k])
            invertiti.append((sorted(g), round(meglio, 2), round(salto, 2)))
    return invertiti


def _per_side(values, fy, own_near, own_reach, other_reach, empty=0.0):
    """Massimo di `values` tra chi è vicino a rete nella propria metà e nell'altra."""
    own = (fy > 900) if own_near else (fy < 900)
    d = np.abs(fy - 900)
    a = values[own & (d < own_reach)]
    b = values[~own & (d < other_reach)]
    return [a.max() if len(a) else empty, b.max() if len(b) else empty]


def rally_actions(ra):
    """Azioni da sincronizzare nello scambio: attacchi e free ball, in ordine."""
    return [t for t in ra.touches if t.skill in "AF"]


def azioni_con_passaggi(ra):
    """Azioni da piazzare con la programmazione dinamica: quelle di rally_actions più una "nascosta" per ogni
    passaggio della palla nell'altro campo senza A o F scritti (difesa, alzata o ricezione che passa di là e
    l'altra squadra la gioca, tipico quando la F non viene scritta: `*11DT- a17ET+ a08AT#`). L'azione nascosta
    è della squadra che gioca la palla arrivata; si piazza ma non si scrive. Senza, l'azione dopo il passaggio
    finiva 3-6 s in anticipo, su quel passaggio (2026-10-18, AQ26 - JON: 27% delle coppie di azioni con un
    passaggio non scritto, nelle partite di addestramento 6%). Lista di (tocco, nascosta)."""
    out, prev, ultima = [], None, None
    for i, t in enumerate(ra.touches):
        if t.skill == "&":
            continue
        if t.skill in "AF":
            if (t.skill == "A" and ultima is not None and ultima.skill == "A" and ultima.team == t.team
                  and ultima.eval != "!"
                  and not any(u.team != t.team for u in ra.touches[ra.touches.index(ultima) + 1:i])):
                # due attacchi della stessa squadra senza nessun tocco avversario scritto (nemmeno il muro): la palla
                # è andata di là ed è tornata. Scout dei colleghi senza difese né free ball (BUI-ECO: secondo
                # attacco messo 1 s dopo il primo invece di 8-10 s); nelle partite di addestramento A+ E A = 6,5 s.
                # Con A! la palla torna dal muro e la squadra copre: niente passaggio (3-4 s).
                out.append((Passaggio(other(t.team)), True))
            out.append((t, False))
            ultima = t
        elif prev is not None and t.team != prev.team and prev.skill not in "SAFB" and t.skill != "B":
            out.append((t, True))
        prev = t
    return out


class Passaggio:
    """Azione nascosta senza un tocco scritto: della squadra serve solo il lato."""
    skill = "?"

    def __init__(self, team):
        self.team = team


def build(p, only_sets=None, squadre="*a", scambi=None):
    """Campioni (istante, squadra) dentro gli scambi, con etichetta 1 se c'è un'azione di quella squadra.
    squadre: solo i campioni di queste squadre (partita di un collega corretta in Post-scout per una squadra sola:
    gli attacchi dell'altra hanno timecode non verificati e non devono diventare né esempi né "qui non c'è niente");
    scambi: insieme di (set, numero) da usare (quelli con i timecode della squadra tutti validati)."""
    X, y, grp = [], [], []
    rs = [ra for ra in p.m.rallies if ra.serve and ra.serve.video_time is not None]
    for k, ra in enumerate(rs):
        if only_sets and ra.set not in only_sets:
            continue
        if scambi is not None and (ra.set, ra.number) not in scambi:
            continue
        acts = rally_actions(ra)
        if any(a.video_time is None for a in acts):
            continue
        s = ra.serve.video_time
        end = (rs[k + 1].serve.video_time - 2) if k + 1 < len(rs) else s + 30
        end = min(end, s + 4 + 5 * max(len(acts), 1))
        for t in np.arange(s + 1.0, end, STEP):
            for team in squadre:
                lab = any(a.team == team and a.video_time <= t < a.video_time + 1 for a in acts)
                near = any(a.team == team and abs(t - (a.video_time + 0.5)) < 1.5 for a in acts)
                if near and not lab:
                    continue                    # zona grigia attorno all'etichetta (precisione 1 s)
                X.append(p.features(t, team, p.side_key(ra)))
                y.append(lab)
                grp.append((ra.set, ra.number))
    return np.array(X), np.array(y, float), grp


def train_lr(X, y, l2=1.0, iters=300, lr=0.5):
    mu, sd = X.mean(0), X.std(0) + 1e-6
    Z = (X - mu) / sd
    w, b = np.zeros(Z.shape[1]), 0.0
    pos = y.mean()
    sw = np.where(y == 1, 0.5 / pos, 0.5 / (1 - pos))
    for _ in range(iters):
        p = 1 / (1 + np.exp(-(Z @ w + b)))
        g = sw * (p - y)
        w -= lr * (Z.T @ g / len(y) + l2 * w / len(y))
        b -= lr * g.mean()
    return lambda Xn: ((np.asarray(Xn) - mu) / sd) @ w + b


def train_gbm(X, y):
    """Classificatore ad alberi (LightGBM): coglie combinazioni come 'palla che scende + mani alte + salto dopo'."""
    import lightgbm as lgb
    model = lgb.LGBMClassifier(n_estimators=400, learning_rate=0.05, num_leaves=31, min_child_samples=40,
                               subsample=0.8, subsample_freq=1, colsample_bytree=0.7, reg_lambda=1.0,
                               is_unbalance=True, verbose=-1)
    model.fit(X, y)
    return lambda Xn: model.predict(np.asarray(Xn), raw_score=True)


def other(team):
    return "a" if team == "*" else "*"


def gap_logp(gap, first, mu_first=3.0):
    """Probabilità a priori dell'intervallo (s) dalla battuta (prima azione) o dall'azione precedente."""
    mu, sd = (mu_first, 0.8) if first else (4.0, 1.6)
    return -0.5 * ((gap - mu) / sd) ** 2


# due attacchi di fila della stessa squadra (copertura dopo il muro, o passaggio non scritto): almeno 2 s
# (addestramento, A+ e A! seguiti da un attacco della stessa squadra: 1 su 85 sotto i 2 s). Provato e scartato
# (2026-11-03): primo attacco di chi batte dopo ricezione / più tardi (+1-1,5 s), o con un passaggio nascosto
# dopo ricezione −: BUI-ECO 76% → 79%, ma 17 partite di addestramento 80,2% → 79,5%.
STESSA_MIN = 2.0


# Attesa (s) fra un'azione e la successiva: (stessa squadra?, fondamentale prima, valutazione prima) → media, scarto.
# Misurata sui tempi confermati di 24 partite; dove non c'è (o con un'azione nascosta in mezzo) vale 4 ± 1,6 s.
INTERVALLI = {(False, "A", "-"): (3.8, 1.1), (True, "A", "!"): (3.9, 1.1), (False, "A", "+"): (4.4, 2.8),
              (True, "A", "+"): (5.3, 2.8), (True, "F", "+"): (2.3, 2.2), (True, "F", "#"): (2.4, 2.0)}
# quanto vale scrivere il secondo prima di quello vero, rispetto a quello esatto: l'utente accetta 1 s di anticipo,
# non di ritardo. Più alto = tempi più anticipati (0,9: giusti 89% ma esatti 56%)
VALE_PRIMA = 0.5
# peso dei punteggi di LightGBM e della somma delle due reti temporali (rete_azioni.py)
PESO_ALBERI, PESO_RETI = 0.6, 0.25


def _lse(a, asse):
    m = a.max(asse, keepdims=True)
    return (m + np.log(np.exp(a - m).sum(asse, keepdims=True))).squeeze(asse)


def griglia(p, ra):
    """(istanti, [(azione, nascosta)], [(media, scarto, minimo)] fra un'azione e la seguente, attesa della prima)."""
    seq = azioni_con_passaggi(ra)
    s = ra.serve.video_time
    grid = np.arange(s + 1.0, s + 4 + 5 * len(seq) + 6, STEP)
    tr = []
    for (a, ha), (b, hb) in zip(seq, seq[1:]):
        stessa = a.team == b.team
        mu, sd = (4.0, 1.6) if ha or hb else INTERVALLI.get((stessa, a.skill, getattr(a, "eval", "")), (4.0, 1.6))
        tr.append((mu, sd, STESSA_MIN if stessa and a.skill == "A" and b.skill == "A" else 1.0))
    return grid, seq, tr, gap_logp(grid - s, True, getattr(p, "first_mu", 3.0))


def tempi_probabili(p, ra, model, reti=None):
    """[(secondo da scrivere, probabilità che il tempo vero sia entro 1 s)] per le azioni di rally_actions(ra).

    Somma su tutti i modi di piazzare le azioni dello scambio (in avanti e all'indietro) invece di prendere solo il
    migliore: di ogni azione esce la probabilità di ogni secondo, e si sceglie il secondo che vale di più, con le azioni in
    ordine. Un percorso unico sbaglia di più quando due momenti si equivalgono, e non dice quanto è sicuro.
    model = LightGBM; reti = rete_azioni.carica() (None = solo LightGBM)."""
    if not rally_actions(ra):
        return []
    grid, seq, attese, primo = griglia(p, ra)
    acts, nasc = [t for t, _ in seq], [h for _, h in seq]
    s = ra.serve.video_time
    em = {}
    for team in {a.team for a in acts}:
        X = p.features_batch(grid, team, p.side_key(ra))
        em[team] = np.asarray(model(X))
        if reti is not None:
            em[team] = PESO_ALBERI * em[team] + PESO_RETI * reti(X, grid - s)
    K, M = len(acts), len(grid)
    G = grid[None, :] - grid[:, None]
    E = [em[a.team] for a in acts]
    dur = p.clock.get((ra.set, ra.number)) if OROLOGIO else None
    if dur is not None:
        # l'utente preme il punto dopo la fine dello scambio: l'ultima azione non può essere molto dopo
        E[-1] = E[-1] - 0.5 * np.maximum(0, grid - (s + dur - OROLOGIO_MARGINE)) ** 2
    tr = [None]
    for mu, sd, minimo in attese:
        tr.append(np.where(G >= minimo - 1e-6, -0.5 * ((G - mu) / sd) ** 2 - np.log(sd / 1.6), -1e18))
    av = [E[0] + primo]
    for k in range(1, K):
        av.append(_lse(av[-1][:, None] + tr[k], 0) + E[k])
    ind = [np.zeros(M)]
    for k in range(K - 1, 0, -1):
        ind.insert(0, _lse(tr[k] + E[k][None, :] + ind[0][None, :], 1))
    sec = np.floor(grid + 1e-6).astype(int)
    s0, N = int(sec[0]), int(sec[-1] - sec[0]) + 1
    massa = np.zeros((K, N))
    for k in range(K):
        q = av[k] + ind[k]
        q = np.exp(q - q.max())
        massa[k] = np.bincount(sec - s0, q / q.sum(), minlength=N)
    vale = massa.copy()
    vale[:, :-1] += VALE_PRIMA * massa[:, 1:]
    # secondi in ordine stretto: due azioni non possono finire nello stesso secondo né scambiarsi
    best, back = vale[0].copy(), []
    for k in range(1, K):
        j = np.maximum.accumulate(np.where(best >= np.maximum.accumulate(best), np.arange(N), 0))
        prec = np.r_[-1e18, best[j][:-1]]
        back.append(np.r_[0, j[:-1]])
        best = prec + vale[k]
    j = int(np.argmax(best))
    path = [j]
    for b in reversed(back):
        j = int(b[j])
        path.append(j)
    path.reverse()
    return [(s0 + j, float(massa[k, max(0, j - 1):j + 2].sum())) for k, j in enumerate(path) if not nasc[k]]


def place(p, ra, model, reti=None):
    """Tempi stimati delle azioni dello scambio (stesso ordine di rally_actions): metà del secondo scelto."""
    return [t + 0.5 for t, _ in tempi_probabili(p, ra, model, reti)]


# ------------------------------------------------------------------ attacco non scritto
# Guadagno della programmazione dinamica concedendo un'azione libera in più: se un attacco manca nello scout, il
# video ha un picco che le azioni scritte non spiegano. Misurato con ricerca/attacchi_mancanti.py (vedi doc).
SOGLIA_MANCANTE = 2.0   # si salvano da qui in su; il Post-scout mostra da cr.sogliaMancanti (di serie 4)


def _punteggio(seq, em, grid, s, mu1):
    """Valore del miglior piazzamento della sequenza [(squadra, fondamentale)] e istanti scelti."""
    K, M = len(seq), len(grid)
    if K == 0:
        return 0.0, []
    best = np.full((K, M), -1e18)
    back = np.zeros((K, M), int)
    best[0] = em[seq[0][0]] + gap_logp(grid - s, True, mu1)
    G = grid[None, :] - grid[:, None]
    for k in range(1, K):
        stessa = seq[k][0] == seq[k - 1][0] and seq[k][1] == "A" and seq[k - 1][1] == "A"
        tr = np.where(G >= (STESSA_MIN if stessa else 1.0), gap_logp(G, False), -1e18)
        tot = best[k - 1][:, None] + tr
        back[k] = np.argmax(tot, axis=0)
        best[k] = tot[back[k], np.arange(M)] + em[seq[k][0]]
    j = int(np.argmax(best[-1]))
    path = [j]
    for k in range(K - 1, 0, -1):
        j = back[k, j]
        path.append(j)
    return float(best[-1].max()), list(grid[path[::-1]])


def attacco_mancante(p, ra, model):
    """(guadagno, istante, squadra) dell'azione in più che spiega meglio il video dello scambio; None senza battuta."""
    if not ra.serve or ra.serve.video_time is None:
        return None
    seq = [(t.team, "?" if nascosta else t.skill) for t, nascosta in azioni_con_passaggi(ra)]
    s = ra.serve.video_time
    grid = np.arange(s + 1.0, s + 4 + 5 * (len(seq) + 2) + 6, STEP)
    em = {t: model(p.features_batch(grid, t, p.side_key(ra))) for t in ("*", "a")}
    mu1 = getattr(p, "first_mu", 3.0)
    base, _ = _punteggio(seq, em, grid, s, mu1)
    meglio = (-1e18, None, None)
    for pos in range(len(seq) + 1):
        for team in ("*", "a"):
            v, tt = _punteggio(seq[:pos] + [(team, "?")] + seq[pos:], em, grid, s, mu1)
            if v > meglio[0]:
                meglio = (v, float(tt[pos]), team)
    return meglio[0] - base, meglio[1], meglio[2]


def stima_anticipo_battuta(p, model=None, sets=None):
    """Quanto dopo la S arriva di solito il primo attacco in QUESTA partita.

    Ogni scout mette la S un po' prima del colpo, e di quanto cambia da partita a partita
    (Vibo trasferta e Sciacca: 2-3 s prima). Attorno alla S il movimento in campo cala e poi
    riparte di colpo al colpo di battuta: si media il profilo su tutte le battute e si prende
    l'istante della ripartenza. Misurato su 10 partite: ripartenza ~+0,2 s → primo attacco a 3 s,
    +1,0/+1,4 → 4 s, +2,8 → 5 s, +3,6 → 6 s.
    """
    D = np.load(os.path.join(HERE, "dati", f"segnali_{p.name}.npz"))
    t, v = D["t"], D["v"][:, [str(x) for x in D["names"]].index("tutto")]
    rel = np.arange(-3, 6.01, 0.2)
    prof = []
    for ra in p.m.rallies:
        if ra.serve and ra.serve.video_time is not None and (not sets or ra.set in sets):
            x = v[np.clip(np.searchsorted(t, ra.serve.video_time + rel), 0, len(t) - 1)]
            prof.append(x / (x.mean() + 1e-9))
    if len(prof) < 10:
        p.first_mu = 3.0
        return p.first_mu
    prof = np.mean(prof, 0)
    k = int(np.argmin(prof[:30]))                    # minimo entro S+3
    rise = rel[k + int(np.argmax(np.diff(prof[k:k + 20])))] if k > 0 else 0.0   # minimo sul bordo = profilo strano
    p.first_mu = float(3.0 + 0.85 * np.clip(rise - 0.3, 0, 4))
    p.serve_rise = float(rise)
    return p.first_mu
