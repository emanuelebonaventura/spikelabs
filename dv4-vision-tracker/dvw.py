"""Lettura dei file DataVolley 4 (.dvw) e riscrittura dei soli tempi video.

Il file viene letto come latin-1 (ogni byte è un carattere), così la
riscrittura è identica al byte tranne i campi modificati.

Riga di scout ([3SCOUT]), campi separati da ';':
    0  codice (es. *14SH-~~~16C, ap18:25, *z1>LUp)
    7  ora di inserimento (hh.mm.ss)
    8  set
    9  posizione palleggiatore casa, 10 ospite
    11 numero file video, 12 tempo video in secondi
    14-19 giocatori in campo casa (P1..P6), 20-25 ospite

Uso da riga di comando:
    python dvw.py file.dvw     # riepilogo per set e anomalie
"""
import re
import sys
from dataclasses import dataclass, field

ENC = "latin-1"
F_CODE, F_SET, F_VIDEO_FILE, F_VIDEO_TIME = 0, 8, 11, 12

SKILLS = {"S": "battuta", "R": "ricezione", "E": "alzata", "A": "attacco",
          "B": "muro", "D": "difesa", "F": "free ball", "&": "azione non attribuita"}
TEAMS = {"*": "casa", "a": "ospite"}

_SKILL_RE = re.compile(r"^([*a])(\d{2})([SREABDF])(.)?(.)?")
_UNASSIGNED_RE = re.compile(r"^([*a])\$\$&(.)?(.)?")
_POINT_RE = re.compile(r"^([*a])p(\d+):(\d+)")


@dataclass
class Row:
    index: int            # indice della riga nel file
    fields: list

    @property
    def code(self):
        return self.fields[F_CODE]

    @property
    def set(self):
        s = self.fields[F_SET].strip()
        return int(s) if s.isdigit() else None

    @property
    def video_time(self):
        t = self.fields[F_VIDEO_TIME].strip()
        return int(t) if t.lstrip("-").isdigit() else None


@dataclass
class Touch:
    row: Row
    team: str             # "*" casa, "a" ospite
    player: int | None    # None per le azioni non attribuite ($$&)
    skill: str            # S R E A B D F &
    type: str             # H M Q T U N O (tipo di colpo)
    eval: str             # # + ! - / =

    @property
    def video_time(self):
        return self.row.video_time

    def __repr__(self):
        p = f"{self.player:02d}" if self.player is not None else "$$"
        return f"<{self.team}{p}{self.skill}{self.eval} t={self.video_time}>"


@dataclass
class Rally:
    set: int
    number: int                        # progressivo nel set, da 1
    touches: list = field(default_factory=list)
    winner: str | None = None          # "*" o "a"
    score: tuple | None = None         # (casa, ospite) dopo il punto
    point_row: Row | None = None

    @property
    def serve(self):
        t = self.touches[0] if self.touches else None
        return t if t is not None and t.skill == "S" else None

    def of_skill(self, skill):
        return [t for t in self.touches if t.skill == skill]


class Match:
    def __init__(self, path):
        self.path = path
        with open(path, "rb") as f:
            raw = f.read()
        self._text = raw.decode(ENC)
        self.lines = self._text.splitlines(keepends=True)
        self.sections = self._read_sections()
        self.scout_start = self.sections["3SCOUT"][0]
        self.rows = [Row(i, self._strip(self.lines[i]).split(";"))
                     for i in range(self.scout_start, len(self.lines))
                     if self._strip(self.lines[i]).count(";") >= F_VIDEO_TIME]
        self.rallies = self._build_rallies()

    # ------------------------------------------------------------------ lettura
    @staticmethod
    def _strip(line):
        return line.rstrip("\r\n")

    def _read_sections(self):
        """{nome: (prima riga dopo l'intestazione, riga di fine esclusa)}"""
        heads = [(i, self._strip(l)[1:-1]) for i, l in enumerate(self.lines)
                 if self._strip(l).startswith("[3") and self._strip(l).endswith("]")]
        out = {}
        for n, (i, name) in enumerate(heads):
            end = heads[n + 1][0] if n + 1 < len(heads) else len(self.lines)
            out[name] = (i + 1, end)
        return out

    def section_lines(self, name):
        a, b = self.sections.get(name, (0, 0))
        return [self._strip(l) for l in self.lines[a:b]]

    @property
    def videos(self):
        return [l.split("=", 1)[1] for l in self.section_lines("3VIDEO") if "=" in l]

    @property
    def teams(self):
        return [l.split(";")[1] for l in self.section_lines("3TEAMS")[:2]]

    def _build_rallies(self):
        rallies, cur, counters = [], None, {}
        for r in self.rows:
            code = r.code
            m = _SKILL_RE.match(code)
            u = _UNASSIGNED_RE.match(code)
            if m or u:
                if m:
                    t = Touch(r, m.group(1), int(m.group(2)), m.group(3), m.group(4) or "", m.group(5) or "")
                else:
                    t = Touch(r, u.group(1), None, "&", u.group(2) or "", u.group(3) or "")
                if t.skill == "S" or cur is None:
                    s = r.set or 0
                    counters[s] = counters.get(s, 0) + 1
                    cur = Rally(s, counters[s])
                    rallies.append(cur)
                cur.touches.append(t)
                continue
            p = _POINT_RE.match(code)
            if p and cur is not None:
                cur.winner, cur.score, cur.point_row = p.group(1), (int(p.group(2)), int(p.group(3))), r
                cur = None
        return rallies

    # --------------------------------------------------------------- scrittura
    def set_video_time(self, row, seconds):
        """Cambia il tempo video di una riga (Row o Touch). Tronca a intero >= 0 e aggiorna campo 11."""
        row = row.row if isinstance(row, Touch) else row
        if seconds is None:
            row.fields[F_VIDEO_FILE] = ""
            row.fields[F_VIDEO_TIME] = ""
        else:
            row.fields[F_VIDEO_FILE] = row.fields[F_VIDEO_FILE] or "1"
            row.fields[F_VIDEO_TIME] = str(max(0, int(seconds)))
        old = self.lines[row.index]
        ending = old[len(self._strip(old)):]
        self.lines[row.index] = ";".join(row.fields) + ending

    def save(self, path):
        import os, tempfile
        import percorsi
        d = os.path.dirname(os.path.abspath(path))
        os.makedirs(d, exist_ok=True)
        fd, tmp = tempfile.mkstemp(prefix=".dvw_", suffix=".tmp", dir=d)
        try:
            with os.fdopen(fd, "wb") as f:
                f.write("".join(self.lines).encode(ENC))
            percorsi.sostituisci(tmp, path)
        except Exception:
            if os.path.exists(tmp):
                try:
                    os.remove(tmp)
                except OSError:
                    pass
            raise

    # --------------------------------------------------------------- controlli
    def anomalies(self, max_after_serve=30):
        """Tempi sospetti: mancanti, che tornano indietro, o troppo lontani dalla battuta."""
        out = []
        prev = None
        for ra in self.rallies:
            s = ra.serve.video_time if ra.serve else None
            for t in ra.touches:
                vt = t.video_time
                where = f"set {ra.set} scambio {ra.number} {t.row.code}"
                if vt is None:
                    out.append(f"{where}: tempo mancante")
                    continue
                if s is not None and vt - s > max_after_serve:
                    out.append(f"{where}: {vt - s} s dopo la battuta")
                if prev is not None and vt < prev:
                    out.append(f"{where}: tempo che torna indietro ({prev} → {vt})")
                prev = vt
        return out


def summary(m):
    print(f"{m.path}\n  squadre: {' - '.join(m.teams)}\n  video: {', '.join(m.videos) or '-'}")
    for s in sorted({r.set for r in m.rallies}):
        rs = [r for r in m.rallies if r.set == s]
        cnt = {k: sum(len(r.of_skill(k)) for r in rs) for k in "SREABDF&"}
        times = [t.video_time for r in rs for t in r.touches if t.video_time is not None]
        last = rs[-1].score
        span = f"{min(times)}..{max(times)} s" if times else "nessun tempo"
        print(f"  set {s}: {len(rs)} scambi, finale {last[0]}-{last[1]}, {span}, "
              + " ".join(f"{k}={v}" for k, v in cnt.items() if v))
    an = m.anomalies()
    print(f"  anomalie: {len(an)}")
    for a in an[:20]:
        print("   -", a)


if __name__ == "__main__":
    for p in sys.argv[1:]:
        summary(Match(p))
