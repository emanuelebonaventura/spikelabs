"""Rifà il foglio FORMAZIONI di AQUILA.xlsx: tagliandi da dare agli arbitri, stampa A4 orizzontale in bianco e nero.
Ogni blocco ha i set 1-2-3 su una riga e i set 4-5 sotto (con logo, avversario e data nella casella libera);
in pagina ci sono due blocchi uguali. Gli altri fogli del file non vengono toccati."""
import io, os, sys
from PIL import Image as PILImage
import openpyxl
from openpyxl.styles import Font, PatternFill, Alignment, Border, Side
from openpyxl.drawing.image import Image as XLImage
from openpyxl.drawing.spreadsheet_drawing import OneCellAnchor, AnchorMarker
from openpyxl.drawing.xdr import XDRPositiveSize2D
from openpyxl.utils import get_column_letter as CL
from openpyxl.worksheet.properties import PageSetupProperties

SP = os.path.dirname(os.path.abspath(__file__))
FILE = os.path.join(os.path.dirname(SP), "AQUILA.xlsx")
SHEET = "FOGLIO FORMAZIONI"
TEAM = "AQUILA BRONTE VOLLEY"
BLOCKS = 2                            # quante volte ripetere i 5 set nella pagina

# ---------------------------------------------------------------- tema (solo neri e grigi: stampa B/N)
BLACK = "000000"; DARK = "262626"; GREY = "7F7F7F"; LIGHT = "E6E6E6"; WHITE = "FFFFFF"
FONT = "Arial"
def F(size=10, bold=False, color=BLACK, italic=False):
    return Font(name=FONT, size=size, bold=bold, color=color, italic=italic)
def fill(c): return PatternFill("solid", start_color=c, end_color=c)
thin = Side(style="thin", color=BLACK); med = Side(style="medium", color=BLACK)
thick = Side(style="thick", color=BLACK); cut = Side(style="dashed", color=GREY)
none = Side(style=None)
CENTER = Alignment(horizontal="center", vertical="center")

# colonne (pt): margine | tagliando (6) | spazio (2) | tagliando (6) | spazio (2) | tagliando (6) | margine
SLIP_W = 41; GAP = [11, 10]
COLS = [6] + [SLIP_W] * 6 + GAP + [SLIP_W] * 6 + GAP + [SLIP_W] * 6 + [6]
SLOTS = [2, 10, 18]                   # prima colonna di ciascun tagliando
CUT_COLS = [8, 16]                    # colonne con la linea di taglio verticale sul bordo destro

def build(ws, logo):
    H = {}
    def row(h):
        r = len(H) + 1; H[r] = h; ws.row_dimensions[r].height = h; return r
    def box(r1, c1, c2, value=None, font=None, fil=None, align=CENTER, r2=None, out=thin):
        """Cella (unita) con bordo esterno `out`."""
        r2 = r2 or r1
        if c2 > c1 or r2 > r1:
            ws.merge_cells(start_row=r1, start_column=c1, end_row=r2, end_column=c2)
        a = ws.cell(r1, c1)
        if value is not None: a.value = value
        if font: a.font = font
        a.alignment = align
        for rr in range(r1, r2 + 1):
            for cc in range(c1, c2 + 1):
                x = ws.cell(rr, cc)
                if fil: x.fill = fil
                if out:
                    x.border = Border(left=out if cc == c1 else none, right=out if cc == c2 else none,
                                      top=out if rr == r1 else none, bottom=out if rr == r2 else none)
        return a

    for c, w in enumerate(COLS, start=1):
        ws.column_dimensions[CL(c)].width = round(w / 0.75 / 7, 3)
    ws.sheet_view.showGridLines = False

    def slip(c0, n, rows):
        bar, net, f1, f2, lib = rows
        box(bar, c0, c0 + 4, TEAM, F(8.5, True, WHITE), fill(BLACK),
            Alignment(horizontal="left", vertical="center", indent=1))
        box(bar, c0 + 5, c0 + 5, f"SET {n}", F(9.5, True), fill(WHITE), out=med)
        box(net, c0, c0 + 5, None, None, fill(DARK), out=None)            # rete
        # campo: prima linea IV III II, seconda linea V VI I (numeri romani come sul tagliando ufficiale)
        for rr, labs in ((f1, ("IV", "III", "II")), (f2, ("V", "VI", "I"))):
            for k, lab in enumerate(labs):
                box(rr, c0 + 2 * k, c0 + 2 * k + 1, lab, F(7.5, True, GREY), None,
                    Alignment(horizontal="left", vertical="top", indent=1))
        for rr in (f1, f2):                                              # contorno + linea dei 3 m
            for cc in range(c0, c0 + 6):
                b = ws.cell(rr, cc).border
                ws.cell(rr, cc).border = Border(
                    left=thick if cc == c0 else b.left, right=thick if cc == c0 + 5 else b.right,
                    top=thick if rr == f1 else b.top, bottom=thick if rr == f2 else (med if rr == f1 else b.bottom))
        box(lib, c0, c0 + 1, "LIBERO", F(7, True), fill(LIGHT))
        box(lib, c0 + 2, c0 + 3, None, F(12, True), None, out=med)
        box(lib, c0 + 4, c0 + 5, None, F(12, True), None, out=med)

    def info(c0, rows):
        """Casella libera accanto ai set 4-5: logo, squadra, avversario, data."""
        bar, net, f1, f2, lib = rows
        box(bar, c0 + 2, c0 + 5, TEAM, F(10.5, True), None,
            Alignment(horizontal="left", vertical="center", indent=1), out=None)
        box(net, c0 + 2, c0 + 5, None, out=None)
        box(f1, c0 + 2, c0 + 5, "FORMAZIONI DI PARTENZA", F(7, True, GREY), None,
            Alignment(horizontal="left", vertical="top", indent=1), out=None)
        for rr, lab in ((f2, "AVVERSARIO"), (lib, "DATA")):
            box(rr, c0, c0 + 1, lab, F(7, True, GREY), None,
                Alignment(horizontal="left", vertical="bottom", indent=1), out=None)
            box(rr, c0 + 2, c0 + 5, None, F(10, True), None,
                Alignment(horizontal="left", vertical="bottom", indent=1), out=None)
            for cc in range(c0 + 2, c0 + 6):
                ws.cell(rr, cc).border = Border(bottom=thin)
        logos.append((bar, c0))

    logos = []; cut_rows = []; last = None
    for b in range(BLOCKS):
        for sets in ((1, 2, 3), (4, 5, None)):
            top = row(9); cut_rows.append(top)
            rows = (row(17), None, None, None, None)
            row(3); net = row(3); f1 = row(37); f2 = row(37); row(4); lib = row(17)
            rows = (rows[0], net, f1, f2, lib)
            last = row(9)
            for c0, n in zip(SLOTS, sets):
                slip(c0, n, rows) if n else info(c0, rows)
            for cc in CUT_COLS:                                          # taglio verticale
                for rr in range(top, last + 1):
                    ws.cell(rr, cc).border = Border(right=cut)
    end = row(4); cut_rows.append(end)
    for rr in cut_rows[1:-1]:                                            # taglio orizzontale
        for cc in range(1, len(COLS) + 1):
            b = ws.cell(rr, cc).border
            ws.cell(rr, cc).border = Border(left=b.left, top=cut)
        s = ws.cell(rr, 1); s.value = "✂"; s.font = Font(name="Segoe UI Symbol", size=7, color=GREY)
        s.alignment = Alignment(horizontal="left", vertical="top")

    # ------------------------------------------------ logo in scala di grigi nella casella info
    if logo:
        im = PILImage.open(io.BytesIO(logo)).convert("LA")
        buf = io.BytesIO(); im.save(buf, "PNG"); data = buf.getvalue()
        size = 2 * SLIP_W - 10; emu = 12700
        for r, c0 in logos:
            img = XLImage(io.BytesIO(data))
            img.anchor = OneCellAnchor(_from=AnchorMarker(col=c0 - 1, colOff=int(2 * emu), row=r - 1, rowOff=0),
                                       ext=XDRPositiveSize2D(int(size * emu), int(size * emu)))
            ws.add_image(img)

    # ------------------------------------------------ stampa A4 orizzontale, 1 pagina
    ps = ws.page_setup
    ps.paperSize = ws.PAPERSIZE_A4; ps.orientation = "landscape"; ps.fitToWidth = 1; ps.fitToHeight = 1
    ws.sheet_properties.pageSetUpPr = PageSetupProperties(fitToPage=True)
    m = ws.page_margins; m.left = m.right = 0.3; m.top = m.bottom = 0.3; m.header = m.footer = 0
    ws.print_options.horizontalCentered = True; ws.print_options.verticalCentered = True
    ws.print_area = f"A1:{CL(len(COLS))}{len(H)}"
    print("altezza %.0f pt, larghezza %.0f pt (A4 orizzontale utile ~799 x 552)" % (sum(H.values()), sum(COLS)))

if __name__ == "__main__":
    path = sys.argv[1] if len(sys.argv) > 1 else FILE
    wb = openpyxl.load_workbook(path)
    pos = wb.sheetnames.index(SHEET)
    del wb[SHEET]
    ws = wb.create_sheet(SHEET, pos)
    with open(os.path.join(SP, "logo_aquila.png"), "rb") as f:
        build(ws, f.read())
    for w in wb:                       # un solo foglio selezionato (niente fogli raggruppati)
        w.sheet_view.tabSelected = w is ws
    wb.active = pos
    wb.save(path); print("salvato", path)
