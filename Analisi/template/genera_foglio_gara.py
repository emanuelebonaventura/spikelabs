"""Genera il Foglio Gara A4 verticale (template vuoto + esempio CORIGLIANO)."""
import io, os, sys, zipfile
from PIL import Image as PILImage
import openpyxl
from openpyxl.styles import Font, PatternFill, Alignment, Border, Side
from openpyxl.drawing.image import Image as XLImage
from openpyxl.drawing.spreadsheet_drawing import OneCellAnchor, AnchorMarker
from openpyxl.drawing.xdr import XDRPositiveSize2D
from openpyxl.worksheet.datavalidation import DataValidation
from openpyxl.formatting.rule import FormulaRule
from openpyxl.utils import get_column_letter as CL
from openpyxl.worksheet.properties import PageSetupProperties

SP = os.path.dirname(os.path.abspath(__file__))
SRC = os.path.join(SP, "Foglio Gara AQUILA-CORIGLIANO.xlsx")
OUT_DIR = SP

# ---------------------------------------------------------------- tema
RED = "B3141C"; RED_D = "7F0E14"; YEL = "F6B800"; YEL_L = "FFF4CC"; YEL_XL = "FFFBEE"
INK = "222222"; GREY = "6B6B6B"; LINE = "BFBFBF"; WHITE = "FFFFFF"
ROLE_FILL = {"P": "FFE08A", "S": "CDE8B5", "O": "F9C4A8", "C": "BFD9F2", "L": "D9D9D9"}
FONT = "Arial"
NCOL = 24
PRINT_RATIO = 559 / 798.8         # larghezza/altezza area stampabile A4 con i margini usati
ROW_PRINT = 0.905                  # in stampa Excel rende le righe ~10% più basse rispetto alle colonne (misurato)
V = 1 / ROW_PRINT                  # fattore per riempire l'altezza nelle pagine grafici
def col_px(pt): return max(20, int(round(pt / 0.75)))

def F(size=10, bold=False, color=INK, italic=False):
    return Font(name=FONT, size=size, bold=bold, color=color, italic=italic)
def fill(c): return PatternFill("solid", start_color=c, end_color=c)
thin = Side(style="thin", color=LINE); hair = Side(style="hair", color=LINE)
med = Side(style="medium", color=RED_D); none = Side(style=None)
CENTER = Alignment(horizontal="center", vertical="center", wrap_text=True)
LEFT = Alignment(horizontal="left", vertical="center", wrap_text=True, indent=1)

class Sheet:
    def __init__(self, wb, title, first=False, col_pt=23.25):
        px = col_px(col_pt); self.col_pt = px * 0.75
        self.ws = wb.active if first else wb.create_sheet()
        self.ws.title = title
        self.r = 1
        self.heights = {}
        ws = self.ws
        for c in range(1, NCOL + 1):
            ws.column_dimensions[CL(c)].width = round(px / 7 + 0.001, 4)
        ws.sheet_view.showGridLines = False
        ws.sheet_view.zoomScale = 100
        ps = ws.page_setup
        ps.paperSize = ws.PAPERSIZE_A4; ps.orientation = "portrait"
        ps.fitToWidth = 1; ps.fitToHeight = 1
        ws.sheet_properties.pageSetUpPr = PageSetupProperties(fitToPage=True)
        m = ws.page_margins
        m.left = m.right = 0.25; m.top = m.bottom = 0.3; m.header = m.footer = 0
        ws.print_options.horizontalCentered = True

    def row(self, h):
        r = self.r
        self.ws.row_dimensions[r].height = h
        self.heights[r] = h
        self.r += 1
        return r

    def cell(self, r, c1, c2=None, value=None, font=None, fil=None, align=CENTER,
             border=None, r2=None, fmt=None):
        ws = self.ws; c2 = c2 or c1; r2 = r2 or r
        if (c2 > c1) or (r2 > r):
            ws.merge_cells(start_row=r, start_column=c1, end_row=r2, end_column=c2)
        a = ws.cell(r, c1)
        if value is not None: a.value = value
        a.font = font or F(); a.alignment = align
        if fmt: a.number_format = fmt
        for rr in range(r, r2 + 1):
            for cc in range(c1, c2 + 1):
                x = ws.cell(rr, cc)
                if fil: x.fill = fil
                if border:
                    x.border = Border(left=border if cc == c1 else none,
                                      right=border if cc == c2 else none,
                                      top=border if rr == r else none,
                                      bottom=border if rr == r2 else none)
        return a

    def grid_border(self, r1, r2, c1, c2, side=thin):
        for rr in range(r1, r2 + 1):
            for cc in range(c1, c2 + 1):
                self.ws.cell(rr, cc).border = Border(left=side, right=side, top=side, bottom=side)

    def y_of(self, r):            # pt dall'alto alla riga r
        return sum(self.heights.get(i, 15) for i in range(1, r))

    # --- elementi comuni ---------------------------------------------------
    def header(self, title_formula, subtitle):
        r1 = self.row(36); r2 = self.row(18); r3 = self.row(6)
        self.cell(r1, 1, 1, None, fil=fill(RED)); self.cell(r2, 1, 1, None, fil=fill(YEL))
        self.cell(r1, 2, 14, title_formula, F(19, True, RED_D),
                  align=Alignment(horizontal="left", vertical="bottom", indent=1))
        self.cell(r2, 2, 14, subtitle, F(9, True, GREY),
                  align=Alignment(horizontal="left", vertical="top", indent=1))
        # logo societario in alto a destra
        self.banner = (r1, 15, 54)
        return r1, r2

    def section(self, text, c1=1, c2=NCOL, h=17, r=None):
        if r is None: r = self.row(h)
        self.cell(r, c1, c1, None, fil=fill(YEL))
        self.cell(r, c1 + 1, c2, text, F(10.5, True, WHITE), fil=fill(RED),
                  align=Alignment(horizontal="left", vertical="center", indent=1))
        return r

    def thead(self, r, spans):
        for c1, c2, t in spans:
            self.cell(r, c1, c2, t, F(8.5, True, RED_D), fil=fill(YEL_L), border=thin)

    def place_image(self, data, x_pt, y_pt, w_pt, h_pt):
        """Ancora un'immagine in posizione assoluta (pt) rispetto all'origine del foglio."""
        img = XLImage(io.BytesIO(data))
        col = int(x_pt // self.col_pt); xoff = x_pt - col * self.col_pt
        img.width = w_pt / 0.75; img.height = h_pt / 0.75
        row = 1; acc = 0
        while acc + self.heights.get(row, 15) <= y_pt:
            acc += self.heights.get(row, 15); row += 1
        yoff = y_pt - acc
        emu = 12700
        img.anchor = OneCellAnchor(
            _from=AnchorMarker(col=col, colOff=int(xoff * emu), row=row - 1, rowOff=int(yoff * emu)),
            ext=XDRPositiveSize2D(int(w_pt * emu), int(h_pt * emu)))
        self.ws.add_image(img)

    def frame(self, r1, r2, c1, c2, hint):
        """Riquadro tratteggiato in cui incollare i grafici DataVolley."""
        dash = Side(style="dashed", color="A0A0A0")
        self.cell(r1, c1, c2, hint, F(9, False, "A0A0A0", italic=True), border=dash, r2=r2)

    def fit_images(self, blobs, r1, r2, c1=1, c2=NCOL, pad=6, gap=8):
        x0 = (c1 - 1) * self.col_pt + pad; wmax = (c2 - c1 + 1) * self.col_pt - 2 * pad
        y0 = self.y_of(r1) + pad; hmax = self.y_of(r2 + 1) - self.y_of(r1) - 2 * pad
        sizes = [PILImage.open(io.BytesIO(b)).size for b in blobs]
        ratio = sum(w / h for w, h in sizes)
        hmax *= 0.9                     # margine: le immagini stampano un po' più grandi delle righe
        h = min(hmax, (wmax - gap * (len(blobs) - 1)) / ratio)
        total = h * ratio + gap * (len(blobs) - 1)
        x = x0 + (wmax - total) / 2; y = y0 + (hmax - h) / 2
        for b, (w0, h0) in zip(blobs, sizes):
            w = h * w0 / h0
            self.place_image(b, x, y, w, h); x += w + gap
        # nasconde il testo-guida del riquadro
        self.ws.cell(r1, c1).value = None


def banner_png():
    """Badge Aquila Bronte Volley (logo ufficiale su cerchio antracite), 1000x1000."""
    with open(os.path.join(SP, "logo_aquila.png"), "rb") as f:
        return f.read()

BANNER = None

def add_banner(s):
    r1, c1, h = s.banner
    w = (NCOL - c1 + 1) * s.col_pt
    im = PILImage.open(io.BytesIO(BANNER)); W, H = im.size
    hh = min(h, w * H / W); ww = hh * W / H
    s.place_image(BANNER, (c1 - 1) * s.col_pt + (w - ww), s.y_of(r1), ww, hh)

# ======================================================================= DATI
ROSTER_ROWS = 14
ATT_ROWS = 13
ROSTER_FIRST = 8

def roles_dv(ws, rng):
    dv = DataValidation(type="list", formula1='"P1,P2,S1,S2,S3,S4,S5,O1,O2,C1,C2,C3,C4,L1,L2"',
                        allow_blank=True, showErrorMessage=False)
    dv.add(rng); ws.add_data_validation(dv)

def role_cf(ws, rng, anchor):
    for k, col in ROLE_FILL.items():
        ws.conditional_formatting.add(rng, FormulaRule(
            formula=[f'LEFT({anchor},1)="{k}"'], fill=fill(col), font=Font(bold=True, color=INK)))

# ============================================================ ANALISI GENERALE
def build_analisi(wb, d, col_pt=23.25):
    s = Sheet(wb, "Analisi Generale", first=True, col_pt=col_pt); ws = s.ws
    title = '=IF($D$4="","ANALISI AVVERSARIO","ANALISI "&UPPER($D$4))'
    s.header(title, "FOGLIO GARA")
    # info partita
    r = s.row(19)
    s.cell(r, 1, 3, "AVVERSARIO", F(7.5, True, GREY), fil=fill(YEL_L), border=thin)
    s.cell(r, 4, 11, d.get("avversario"), F(11, True), border=thin, align=LEFT)
    s.cell(r, 12, 13, "DATA", F(7.5, True, GREY), fil=fill(YEL_L), border=thin)
    s.cell(r, 14, 16, d.get("data"), F(10, True), border=thin, fmt="dd/mm/yyyy")
    s.cell(r, 17, 18, "GARA", F(7.5, True, GREY), fil=fill(YEL_L), border=thin)
    s.cell(r, 19, 24, d.get("gara"), F(10, True), border=thin, align=LEFT)
    s.row(6)

    # ------------------------------------------------ ROSA E SERVIZIO
    s.section("ROSA E SERVIZIO")
    r = s.row(15)
    s.thead(r, [(1, 2, "N°"), (3, 8, "COGNOME"), (9, 10, "RUOLO"),
                (11, 17, "TIPO DI BATTUTA"), (18, 24, "ZONA / DIREZIONE")])
    R0 = s.r
    roster = d.get("roster", [])
    for i in range(ROSTER_ROWS):
        r = s.row(15.5)
        z = fill(YEL_XL) if i % 2 else None
        p = roster[i] if i < len(roster) else {}
        s.cell(r, 1, 2, p.get("n"), F(10.5, True), z, border=thin)
        s.cell(r, 3, 8, p.get("cognome"), F(10.5, True), z, LEFT, border=thin)
        s.cell(r, 9, 10, p.get("ruolo"), F(9.5, True), z, border=thin)
        s.cell(r, 11, 17, p.get("battuta"), F(9.5), z, LEFT, border=thin)
        s.cell(r, 18, 24, p.get("zona"), F(9.5), z, LEFT, border=thin)
        # colonna di servizio (nascosta): righe dei non-liberi per la tabella ATTACCO.
        # INDEX(...,ROW()) e non $A{r}: se in Excel si inseriscono/spostano celle della rosa
        # il riferimento non deve scivolare sulla riga del giocatore accanto
        ws.cell(r, 26).value = '=IF(AND(INDEX($A:$A,ROW())<>"",LEFT(INDEX($I:$I,ROW()),1)<>"L"),ROW(),"")'
    R1 = s.r - 1
    NUM = f"$A${R0}:$A${R1}"; NAME = f"$C${R0}:$C${R1}"; ROLE = f"$I${R0}:$I${R1}"; HELP = f"$Z${R0}:$Z${R1}"
    roles_dv(ws, f"I{R0}:I{R1}")
    role_cf(ws, f"I{R0}:J{R1}", f"$I{R0}")
    ws.conditional_formatting.add(f"K{R0}:X{R1}", FormulaRule(
        formula=[f'LEFT($I{R0},1)="L"'], fill=fill("EDEDED")))
    ws.column_dimensions["Z"].hidden = True
    s.row(6)

    # ------------------------------------------------ FORMAZIONE + PARTENZE
    r = s.row(17)
    s.section("FORMAZIONE TIPO", 1, 12, r=r)
    s.section("PARTENZE E LIBERI", 14, NCOL, r=r)
    def lookup(code_ref):
        return (f'=IFERROR(INDEX({NUM},MATCH({code_ref},{ROLE},0))&"  "&'
                f'INDEX({NAME},MATCH({code_ref},{ROLE},0)),"")')
    rn = s.row(7)                                     # rete
    s.cell(rn, 1, 12, "R E T E", F(5.5, True, WHITE), fil=fill("333333"))
    court = fill("FDEBD0"); cb = Side(style="medium", color="8C6D46")
    zones = d.get("zone", {})
    lab1 = s.row(14); nam1 = s.row(30); lab2 = s.row(14); nam2 = s.row(30)
    for (lab, nam, zs) in ((lab1, nam1, (4, 3, 2)), (lab2, nam2, (5, 6, 1))):
        for k, z in enumerate(zs):
            c = 1 + 4 * k
            s.cell(lab, c, c + 2, f"ZONA {z}", F(7.5, True, "8C6D46"), court,
                   Alignment(horizontal="left", vertical="center", indent=1))
            s.cell(lab, c + 3, c + 3, zones.get(z, ""), F(8.5, True, RED_D), fill(WHITE), border=thin)
            s.cell(nam, c, c + 3, lookup(f"{CL(c + 3)}{lab}"), F(11, True), court,
                   Alignment(horizontal="center", vertical="center", shrink_to_fit=True))
    for rr in range(lab1, nam2 + 1):                    # contorno del campo + linea dei 3 m
        for cc in range(1, 13):
            b = ws.cell(rr, cc).border
            ws.cell(rr, cc).border = Border(
                left=cb if cc == 1 else (hair if cc in (5, 9) else b.left),
                right=cb if cc == 12 else b.right,
                top=Side(style="mediumDashed", color="8C6D46") if rr == lab2 else b.top,
                bottom=cb if rr == nam2 else b.bottom)
    # tessere partenze / liberi
    s.cell(lab1, 14, 18, "PARTENZA IN RICEZIONE", F(7.5, True, GREY), fill(YEL_L), border=thin)
    s.cell(lab1, 20, 24, "PARTENZA IN BATTUTA", F(7.5, True, GREY), fill(YEL_L), border=thin)
    s.cell(nam1, 14, 18, d.get("p_rice"), F(15, True, RED_D), border=thin)
    s.cell(nam1, 20, 24, d.get("p_batt"), F(15, True, RED_D), border=thin)
    s.cell(lab2, 14, 18, "LIBERO 1", F(7.5, True, GREY), fill(YEL_L), border=thin)
    s.cell(lab2, 20, 24, "LIBERO 2", F(7.5, True, GREY), fill(YEL_L), border=thin)
    s.cell(nam2, 14, 18, lookup('"L1"'), F(11.5, True), border=thin)
    s.cell(nam2, 20, 24, lookup('"L2"'), F(11.5, True), border=thin)
    s.row(6)

    # ------------------------------------------------ RICEZIONE
    s.section("RICEZIONE")
    r = s.row(15)
    s.thead(r, [(1, 2, "ROT."), (3, 5, "SCHIERAMENTO"), (6, 9, "ZONA 5"), (10, 13, "ZONA 6"),
                (14, 17, "ZONA 1"), (18, 24, "BERSAGLIO")])
    rice = d.get("ricezione", {})
    for i, p in enumerate(["P1", "P6", "P5", "P4", "P3", "P2"]):
        r = s.row(16.5)
        z = fill(YEL_XL) if i % 2 else None
        v = rice.get(p, [None] * 5)
        s.cell(r, 1, 2, p, F(10.5, True, WHITE), fill(RED_D), border=thin)
        s.cell(r, 3, 5, v[0], F(9, True), z, border=thin)
        for k, (a, b) in enumerate(((6, 9), (10, 13), (14, 17))):
            s.cell(r, a, b, v[k + 1], F(9.5), z, border=thin)
        s.cell(r, 18, 24, v[4], F(9), z, Alignment(horizontal="left", vertical="center",
                                                   shrink_to_fit=True, indent=1), border=thin)
    note = d.get("note_rice", [])
    # note lunghe (> ~80 caratteri) vanno su due righe: altezza doppia per non tagliarle
    rows = [s.row(25 if i < len(note) and len(str(note[i] or "")) > 80 else 14.5) for i in range(4)]
    s.cell(rows[0], 1, 5, "NOTE SU RICEZIONE\n(gare precedenti)", F(7.5, True, GREY), fill(YEL_L),
           border=thin, r2=rows[-1])
    for i, rr in enumerate(rows):
        s.cell(rr, 6, 24, note[i] if i < len(note) else None, F(9), None, LEFT, border=thin)
    s.row(6)

    # ------------------------------------------------ ATTACCO
    s.section("ATTACCO E MURO")
    r = s.row(15)
    s.thead(r, [(1, 2, "N°"), (3, 7, "COGNOME"), (8, 9, "RUOLO"), (10, 24, "INDICAZIONI ATTACCO / MURO")])
    A0 = s.r
    att = d.get("attacco", {})
    nonlib = [p for p in roster if not str(p.get("ruolo", "")).startswith("L")]
    for i in range(ATT_ROWS):
        r = s.row(22)
        z = fill(YEL_XL) if i % 2 else None
        k = f"ROWS($A${A0}:$A{r})"
        idx = f"SMALL({HELP},{k})"
        s.cell(r, 1, 2, f'=IFERROR(INDEX($A:$A,{idx}),"")', F(10.5, True), z, border=thin)
        s.cell(r, 3, 7, f'=IFERROR(INDEX($C:$C,{idx}),"")', F(10, True), z, LEFT, border=thin)
        s.cell(r, 8, 9, f'=IFERROR(INDEX($I:$I,{idx}),"")', F(9, True), z, border=thin)
        txt = att.get(nonlib[i]["cognome"]) if i < len(nonlib) else None
        s.cell(r, 10, 24, txt, F(9), z, Alignment(horizontal="left", vertical="center",
                                                    wrap_text=True, indent=1), border=thin)
    role_cf(ws, f"H{A0}:I{s.r - 1}", f"$H{A0}")
    s.print_rows = s.r - 1
    ws.print_area = f"A1:X{s.r - 1}"
    ws.freeze_panes = None
    add_banner(s)
    return s

# ============================================================ PAGINE GRAFICI
def page(wb, name, subtitle):
    s = Sheet(wb, name)
    s.header("='Analisi Generale'!$B$1", "FOGLIO GARA")
    s.row(6)
    return s

def frame_rows(s, n, h):
    rows = [s.row(h) for _ in range(n)]
    return rows[0], rows[-1]

def build_distribuzione(wb, imgs):
    s = page(wb, "Distribuzione", "DISTRIBUZIONE DELL'ALZATORE")
    for i, (t, key) in enumerate((("DISTRIBUZIONE SU RICEZIONE + #", "rice"),
                                  ("DISTRIBUZIONE SU CONTRATTACCO", "ctr"))):
        s.section(t)
        a, b = frame_rows(s, 16, 19.5 * V)
        s.frame(a, b, 1, NCOL, "Incolla qui il grafico DataVolley")
        if imgs.get(key): s.fit_images([imgs[key]], a, b)
        r = s.row(15); s.cell(r, 1, 3, "NOTE", F(7.5, True, GREY), fill(YEL_L), border=thin)
        s.cell(r, 4, NCOL, None, F(9), None, LEFT, border=thin)
        r = s.row(15); s.cell(r, 1, 3, None, F(7.5), fill(YEL_L), border=thin)
        s.cell(r, 4, NCOL, None, F(9), None, LEFT, border=thin)
        s.row(8)
    s.ws.print_area = f"A1:X{s.r - 1}"; add_banner(s)
    print("  %s: altezza %.0f pt" % (s.ws.title, s.y_of(s.r)))

def build_basi(wb, imgs, notes):
    """Solo grafici, niente note: prima linea (P4 P3 P2) sopra, seconda linea (P1 P6 P5) sotto."""
    s = page(wb, "Basi", "DISTRIBUZIONE PER BASE DI ATTACCO DEL CENTRALE")
    for i, (t, key, hint) in enumerate((
            ("BASI PRIMA LINEA  ·  P4 · P3 · P2", "basi1", "Incolla qui i grafici DataVolley delle basi P4 · P3 · P2"),
            ("BASI SECONDA LINEA  ·  P1 · P6 · P5", "basi2", "Incolla qui i grafici DataVolley delle basi P1 · P6 · P5"))):
        if i: s.row(6)
        s.section(t)
        a, b = frame_rows(s, 16, 21.5 * V)
        s.frame(a, b, 1, NCOL, hint)
        if imgs.get(key): s.fit_images(imgs[key], a, b)
    s.ws.print_area = f"A1:X{s.r - 1}"; add_banner(s)
    print("  %s: altezza %.0f pt" % (s.ws.title, s.y_of(s.r)))

def player_bar(s, code):
    """Barra rossa con riquadro del codice ruolo: numero e cognome letti dalla rosa."""
    R0 = ROSTER_FIRST; R1 = ROSTER_FIRST + ROSTER_ROWS - 1
    r = s.row(19)
    s.cell(r, 1, 1, None, fil=fill(YEL))
    s.cell(r, 2, 3, code, F(10.5, True, RED_D), fill(WHITE), border=Side(style="medium", color=RED_D))
    s.cell(r, 4, NCOL,
           f"=IFERROR(INDEX('Analisi Generale'!$A${R0}:$A${R1},MATCH($B${r},'Analisi Generale'!$I${R0}:$I${R1},0))"
           f"&\"  \"&INDEX('Analisi Generale'!$C${R0}:$C${R1},MATCH($B${r},'Analisi Generale'!$I${R0}:$I${R1},0)),"
           f"\"(inserisci il codice ruolo nel riquadro a sinistra)\")",
           F(10.5, True, WHITE), fill(RED), Alignment(horizontal="left", vertical="center", indent=1))

def note_rows(s):
    r = s.row(15); s.cell(r, 1, 3, "NOTE", F(7.5, True, GREY), fill(YEL_L), border=thin)
    s.cell(r, 4, NCOL, None, F(9), None, LEFT, border=thin)
    r = s.row(15); s.cell(r, 1, 3, None, F(7.5), fill(YEL_L), border=thin)
    s.cell(r, 4, NCOL, None, F(9), None, LEFT, border=thin)

def build_direzioni(wb, n, codes, imgs):
    """Pagina da 2 giocatori (centrali): una riga fino a 3 schemi ciascuno."""
    s = page(wb, f"Direzioni attacco {n}", "DIREZIONI DI ATTACCO")
    for code, key in codes:
        player_bar(s, code)
        a, b = frame_rows(s, 16, 19.5 * V)
        s.frame(a, b, 1, NCOL, "Incolla qui i grafici direzioni d'attacco (max 3 schemi)")
        if imgs.get(key): s.fit_images(imgs[key], a, b)
        note_rows(s)
        s.row(8)
    s.ws.print_area = f"A1:X{s.r - 1}"; add_banner(s)
    print("  %s: altezza %.0f pt" % (s.ws.title, s.y_of(s.r)))

def build_direzioni_singolo(wb, n, code, imgs, labels=("", "")):
    """Pagina da 1 giocatore (schiacciatori, opposto): due righe da 3 schemi, fino a 6."""
    s = page(wb, f"Direzioni attacco {n}", "DIREZIONI DI ATTACCO")
    player_bar(s, code)
    s.row(6)
    for k, key in enumerate((code, code + "_2")):
        r = s.row(16)                                    # etichetta modificabile della riga (es. POSTO 4)
        s.cell(r, 1, 1, None, fil=fill(YEL))
        # etichetta su 3 colonne (B:D): su 2 "SCHEMI 4-6" andava a capo
        s.cell(r, 2, 4, f"SCHEMI {3 * k + 1}-{3 * k + 3}", F(7.5, True, GREY), fill(YEL_L), border=thin)
        s.cell(r, 5, NCOL, labels[k], F(9.5, True, RED_D), fill(YEL_L), LEFT, border=thin)
        a, b = frame_rows(s, 15, 19.5 * V)
        s.frame(a, b, 1, NCOL, "Incolla qui i grafici direzioni d'attacco (max 3 schemi per riga)")
        if imgs.get(key): s.fit_images(imgs[key], a, b)
        note_rows(s)
        s.row(8)
    s.ws.print_area = f"A1:X{s.r - 1}"; add_banner(s)
    print("  %s: altezza %.0f pt" % (s.ws.title, s.y_of(s.r)))

def build_istruzioni(wb):
    ws = wb.create_sheet("Istruzioni")
    ws.sheet_view.showGridLines = False
    ws.column_dimensions["A"].width = 3; ws.column_dimensions["B"].width = 26; ws.column_dimensions["C"].width = 90
    rows = [
        ("COME COMPILARE IL FOGLIO GARA", None),
        ("Analisi Generale", "Compila AVVERSARIO, DATA e GARA: il titolo si aggiorna da solo."),
        ("Rosa e servizio", "Una riga per giocatore: N°, COGNOME, RUOLO (menu a tendina), tipo di battuta e zona. "
                            "È l'unico punto dove si scrivono i nomi: tutto il resto li legge da qui."),
        ("Codici ruolo", "P = palleggiatore · S = schiacciatore · O = opposto · C = centrale · L = libero "
                         "(seguiti dal numero: P1, S2, C1, L1 …). Il colore della cella segue la lettera."),
        ("Formazione tipo", "Nel quadratino bianco di ogni zona scrivi il codice ruolo (es. O1): "
                            "numero e cognome compaiono in automatico. Libero 1/2 = giocatori con ruolo L1/L2."),
        ("Ricezione", "Per ogni rotazione: schieramento (es. S2-L-S1), chi riceve in zona 5/6/1 e il bersaglio."),
        ("Attacco e muro", "N°, cognome e ruolo si riempiono da soli con i giocatori non liberi, nell'ordine "
                           "della rosa: scrivi solo le indicazioni. Se cambi l'ordine della rosa, ricontrolla le note."),
        ("Pagine grafici", "Distribuzione, Basi e Direzioni attacco: incolla le immagini DataVolley dentro "
                           "i riquadri tratteggiati. Nelle Direzioni attacco scrivi il codice ruolo nel riquadro "
                           "bianco della barra: il nome compare da solo."),
        ("Direzioni attacco", "Prime pagine (schiacciatori e opposti): un giocatore per pagina, due righe da max 3 "
                              "schemi (fino a 6). Nella fascia gialla sopra ogni riga puoi scrivere cosa contiene "
                              "(es. POSTO 4 / POSTO 2 - PIPE). Ultime pagine (centrali): due giocatori, max 3 schemi "
                              "ciascuno. Da DataVolley incolla blocchi di al massimo 3 schemi per riga."),
        ("Stampa", "Ogni foglio è già impostato su A4 verticale, 1 pagina. File > Stampa > Stampa intera cartella "
                   "(questo foglio di istruzioni è escluso se lo nascondi o lo deselezioni)."),
        ("Colonna Z nascosta", "Contiene le formule di servizio per la tabella Attacco: non cancellarla."),
    ]
    for i, (a, b) in enumerate(rows, start=2):
        ws.cell(i, 2, a).font = F(13 if b is None else 10, True, RED_D if b is None else INK)
        if b:
            ws.cell(i, 3, b).font = F(10)
            ws.cell(i, 3).alignment = Alignment(wrap_text=True, vertical="top")
            ws.cell(i, 2).alignment = Alignment(vertical="top")
            ws.row_dimensions[i].height = 30
    ws.sheet_properties.tabColor = YEL

# ===================================================================== MAIN
def read_old(path, avversario, gara, header_info=True, basi=True):
    """Legge un foglio gara nel vecchio formato (orizzontale) e restituisce i dati per il nuovo."""
    src = openpyxl.load_workbook(path)
    ws = src["Analisi Generale"]
    ok = lambda v: v not in (None, 0, "0", "")
    serv = {}
    for r in range(26, 39):
        nm = ws.cell(r, 3).value
        if ok(nm): serv[nm] = (ws.cell(r, 5).value, ws.cell(r, 6).value)
    roster = []
    for r in range(7, 21):
        n, cg, ru = ws.cell(r, 6).value, ws.cell(r, 7).value, ws.cell(r, 8).value
        if not ok(cg): continue
        b, z = serv.get(cg, (None, None))
        roster.append(dict(n=n, cognome=cg, ruolo=ru, battuta=b, zona=z))
    # ruolo senza numero (es. "O") -> primo numero libero (O1), così la formazione lo trova
    used = {p["ruolo"] for p in roster}
    for p in roster:
        ru = str(p["ruolo"] or "")
        if len(ru) == 1 and ru.isalpha():
            k = 1
            while f"{ru}{k}" in used: k += 1
            p["ruolo"] = f"{ru}{k}"; used.add(p["ruolo"])
    att = {ws.cell(r, 3).value: ws.cell(r, 5).value for r in range(54, 65) if ok(ws.cell(r, 5).value)}
    rice = {}
    for r in range(43, 49):
        vals = [ws.cell(r, c).value for c in (3, 4, 5, 6)]
        if not any(ok(v) for v in vals): continue          # riga vuota: schieramento non confermato
        p, sch = ws.cell(r, 2).value.split(" ", 1)
        rice[p] = [sch.strip("()")] + vals
    note_rice = [ws.cell(r, 8).value for r in range(42, 46) if ok(ws.cell(r, 8).value)]
    notes = {}
    if basi:
        b = src["Basi"]
        for c in ("I43", "O43", "I49", "O49", "I55", "O55"):
            if ok(b[c].value):
                t = b[c].value.strip(); notes[t[:2]] = t
    d = dict(avversario=avversario, data=None, gara=gara, roster=roster, attacco=att,
             ricezione=rice, note_rice=note_rice,
             zone={4: "O1", 3: "C2", 2: "S1", 5: "S2", 6: "C1", 1: "P1"})
    if header_info:
        d["p_rice"] = (ws["E6"].value or "").replace("RICE", "").strip()
        d["p_batt"] = (ws["E7"].value or "").replace("BATTUTA", "").strip()
    return d, notes

def example_images():
    z = zipfile.ZipFile(SRC)
    g = lambda i: z.read(f"xl/media/image{i}.png")
    return {"rice": g(2), "ctr": g(1), "basi1": [g(4)], "basi2": [g(3)],
            "O1": [g(5), g(6)], "S3": [g(7)], "S1": [g(8), g(9)], "S2": [g(10)],
            "C1": [g(12)], "C2": [g(11)]}

def new_wb():
    wb = openpyxl.Workbook()
    normal = wb._named_styles["Normal"]
    normal.font = Font(name=FONT, size=10)
    wb._fonts[0] = Font(name=FONT, size=10)
    return wb

def read_a4(path):
    """Legge i dati compilati da un foglio gara già nel formato A4 (Analisi Generale costruita da
    build_analisi), per rigenerarlo con l'ultima versione del template."""
    ws = openpyxl.load_workbook(path)["Analisi Generale"]
    ok = lambda v: v not in (None, "")
    R0 = ROSTER_FIRST
    roster = []
    for r in range(R0, R0 + ROSTER_ROWS):
        p = dict(n=ws.cell(r, 1).value, cognome=ws.cell(r, 3).value, ruolo=ws.cell(r, 9).value,
                 battuta=ws.cell(r, 11).value, zona=ws.cell(r, 18).value)
        if ok(p["n"]) or ok(p["cognome"]): roster.append(p)
    # posizioni fisse del layout A4 (vedi build_analisi)
    lab1 = next(r for r in range(R0, ws.max_row) if ws.cell(r, 1).value == "ZONA 4"); lab2 = lab1 + 2
    zone = {}
    for lab, zs in ((lab1, (4, 3, 2)), (lab2, (5, 6, 1))):
        for k, z in enumerate(zs):
            v = ws.cell(lab, 4 + 4 * k).value
            if ok(v): zone[z] = v
    rice = {}
    rot = next(r for r in range(lab2, ws.max_row) if ws.cell(r, 1).value == "ROT.") + 1
    for r in range(rot, rot + 6):
        rice[ws.cell(r, 1).value] = [ws.cell(r, c).value for c in (3, 6, 10, 14, 18)]
    note_rice = [ws.cell(r, 6).value for r in range(rot + 6, rot + 10)]
    while note_rice and not ok(note_rice[-1]): note_rice.pop()
    # indicazioni attacco: righe nell'ordine dei non-liberi della rosa -> chiave per cognome
    a0 = next(r for r in range(rot, ws.max_row + 1)
              if ws.cell(r, 3).value == "COGNOME" and ws.cell(r, 8).value == "RUOLO") + 1
    nonlib = [p for p in roster if not str(p.get("ruolo") or "").startswith("L")]
    att = {}
    for i in range(ATT_ROWS):
        t = ws.cell(a0 + i, 10).value
        if ok(t) and i < len(nonlib): att[nonlib[i]["cognome"]] = t
        elif ok(t): print("  ATTENZIONE: nota attacco senza giocatore (riga %d): %s" % (a0 + i, t))
    return dict(avversario=ws["D4"].value, data=ws["N4"].value, gara=ws["S4"].value, roster=roster,
                zone=zone, p_rice=ws.cell(lab1 + 1, 14).value, p_batt=ws.cell(lab1 + 1, 20).value,
                ricezione=rice, note_rice=note_rice, attacco=att)

def pagine_direzioni(roster):
    """Una pagina per ogni schiacciatore/opposto della rosa, i centrali a coppie: nessuno resta fuori."""
    codes = sorted(str(p["ruolo"]) for p in roster if p.get("ruolo"))
    singoli = [c for c in codes if c[0] == "S"] + [c for c in codes if c[0] == "O"]
    cen = [c for c in codes if c[0] == "C"]
    return singoli, [tuple(cen[i:i + 2]) for i in range(0, len(cen), 2)]

def build(path, d, notes, imgs, singoli=("S1", "S2", "S3", "O1"), centrali=(("C1", "C2"),), istruzioni=True):
    # 1° passaggio: misura l'altezza della pagina Analisi; 2°: larghezza colonne per riempire l'A4
    probe = build_analisi(new_wb(), d)
    H = probe.y_of(probe.r)
    col_pt = H * ROW_PRINT * PRINT_RATIO / NCOL
    wb = new_wb()
    a = build_analisi(wb, d, col_pt)
    assert a.ws.cell(ROSTER_FIRST, 1).coordinate == "A8"
    print("Analisi: altezza %.0f pt, colonna %.2f pt, scala stampa ~%.0f%%" % (H, a.col_pt, 100 * 798.8 / H))
    build_distribuzione(wb, imgs)
    build_basi(wb, imgs, notes)
    n = 0
    for n, code in enumerate(singoli, start=1):
        build_direzioni_singolo(wb, n, code, imgs)
    for k, pair in enumerate(centrali, start=n + 1):
        build_direzioni(wb, k, [(c, c) for c in pair], imgs)
    if istruzioni: build_istruzioni(wb)
    wb.active = 0
    try:
        wb.save(path); print("salvato", path)
    except PermissionError:
        print("NON salvato (file aperto in Excel?):", path)

if __name__ == "__main__":
    BANNER = banner_png()
    if len(sys.argv) == 3 and sys.argv[1] == "--aggiorna":
        # rigenera un foglio A4 già compilato con l'ultima versione del template (pagine grafici vuote):
        # una sola pagina Direzioni per tipo (singolo / centrali), le altre si duplicano in Excel
        src = os.path.abspath(sys.argv[2])
        d = read_a4(src)
        singoli, centrali = pagine_direzioni(d["roster"])
        singoli, centrali = singoli[:1] or ["S1"], centrali[:1] or [("C1", "C2")]
        print("Direzioni attacco:", singoli, centrali)
        build(src, d, {}, {}, singoli, centrali, istruzioni=False)
        sys.exit(0)
    d, notes = read_old(SRC, "CORIGLIANO", "AQUILA - CORIGLIANO")
    d["p_rice"] = "P5 / P6"
    build(os.path.join(OUT_DIR, "Foglio Gara AQUILA-CORIGLIANO (A4).xlsx"), d, notes, example_images())
    empty = dict(zone={4: "O1", 3: "C2", 2: "S1", 5: "S2", 6: "C1", 1: "P1"})
    build(os.path.join(OUT_DIR, "Foglio Gara - TEMPLATE A4.xlsx"), empty, {}, {})
    # Santa Teresa: partenze e note Basi nel file sorgente sono rimaste quelle di Corigliano -> non copiate
    base = os.path.dirname(OUT_DIR)
    st = os.path.join(base, "Foglio Gara SANTA TERESA-AQUILA.xlsx")
    out_st = os.path.join(base, "Foglio Gara SANTA TERESA-AQUILA (A4).xlsx")
    if not os.path.exists(st) or os.path.exists(out_st):   # mai sovrascrivere un foglio già compilato a mano
        sys.exit(0)
    d, notes = read_old(st, "SANTA TERESA", "SANTA TERESA - AQUILA", header_info=False, basi=False)
    for p in d["roster"]:
        if p["battuta"] == "FLOAT DAa 5": p["battuta"] = "FLOAT DA 5"
    build(out_st, d, notes, {})
