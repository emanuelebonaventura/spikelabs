"""Genera 'AQUILA - Incroci formazioni.xlsx': tutte le situazioni Aquila Px contro Avversario Py,
partendo da AQUILA.xlsx (rosa in 'NUMERI DI MAGLIA').

  FORMAZIONI    formazioni in P1 (palleggiatore in zona 1), liberi, rotazione di partenza avversaria
  INCROCI       6 pagine, una per rotazione Aquila: i 6 campi contro le rotazioni avversarie
                (le posizioni sono le stesse in battuta e in ricezione: un campo per incrocio)
  SEQUENZA SET  6 pagine, una per rotazione di partenza Aquila: le 12 situazioni del set
                se batte per prima Aquila (sinistra) e se batte per primo l'avversario (destra)
  CALCOLI       (nascosto) chi sta in quale zona in ogni rotazione

Uso: python genera_incroci.py [file_di_uscita.xlsx]
"""
import os, sys
import openpyxl
from openpyxl.styles import Font, PatternFill, Alignment, Border, Side
from openpyxl.worksheet.datavalidation import DataValidation
from openpyxl.formatting.rule import FormulaRule
from openpyxl.utils import get_column_letter as CL
from openpyxl.worksheet.properties import PageSetupProperties
from openpyxl.worksheet.pagebreak import Break

SP = os.path.dirname(os.path.abspath(__file__))
SRC = os.path.join(SP, "..", "AQUILA.xlsx")
OUT = sys.argv[1] if len(sys.argv) > 1 else os.path.join(SP, "..", "AQUILA - Incroci formazioni.xlsx")
DROP = ["FOGLIO FORMAZIONI", "DISTRIBUZIONE", "Foglio1"]      # fogli di AQUILA.xlsx che non servono

# ---------------------------------------------------------------- tema (come genera_foglio_gara.py)
RED = "B3141C"; RED_D = "7F0E14"; YEL = "F6B800"; YEL_L = "FFF4CC"; YEL_XL = "FFFBEE"
INK = "222222"; GREY = "6B6B6B"; LINE = "BFBFBF"; WHITE = "FFFFFF"
OPP = "3A3F4B"; OPP_L = "E6E8EC"
ROLE_FILL = {"P": "FFE08A", "S": "CDE8B5", "O": "F9C4A8", "C": "BFD9F2", "L": "D9D9D9"}
FONT = "Arial"

def F(size=10, bold=False, color=INK, italic=False):
    return Font(name=FONT, size=size, bold=bold, color=color, italic=italic)
def fill(c): return PatternFill("solid", start_color=c, end_color=c)
thin = Side(style="thin", color=LINE); med = Side(style="medium", color=INK)
CENTER = Alignment(horizontal="center", vertical="center", wrap_text=True)
LEFTA = Alignment(horizontal="left", vertical="center", wrap_text=True, indent=1)
FIT = Alignment(horizontal="center", vertical="center", shrink_to_fit=True)   # una riga, rimpicciolisce se serve

ROT_ORDER = [1, 6, 5, 4, 3, 2]     # P1 -> P6 -> P5 -> P4 -> P3 -> P2

# esempio: Aquila = sestetto di partenza set 1 vs JON (17-10-2026); Palermo = formazione tipo del Foglio Gara
AQUILA_P1 = [("P", 18), ("S1", 2), ("C2", 5), ("O", 4), ("S2", 11), ("C1", 7)]
AQUILA_L = 17
OPP_NAME = "PALERMO"
OPP_P1 = [("P", 11, "BONFRATE"), ("S1", 6, "FIJALKA"), ("C2", 9, "RANELI"),
          ("O", 7, "BEGHELLI"), ("S2", 5, "FERRO"), ("C1", 17, "MARCATTI")]
OPP_LIB = (27, "FRITTITTA")

FM = "FORMAZIONI"
OPPN = f"{FM}!$C$4"
OPP3 = f"LEFT({OPPN},3)"
B0 = "CALCOLI!$T$3"                # indice (P1=0, P6=1, ...) della rotazione di partenza avversaria

# Situazione n (1..12) del set: rotazione = partenza + offset (indici P1=0, P6=1, ...); chiave = Aquila batte per prima.
# Al cambio palla ruota la squadra che conquista il servizio.
AOFF = {1: [0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5], 0: [0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6]}
BOFF = {1: [0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6], 0: [0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5]}

# colonne di CALCOLI (righe 2..37 = rotazione k 1..6 x zona 1..6)
CA = dict(idx="D", role="E", lib="F", lab="G", name="H", raw="I", full="J")    # Aquila
CB = dict(idx="K", role="L", lib="M", lab="N", name="O", raw="P", full="Q")    # avversario


def calc_row(k, z): return 1 + (k - 1) * 6 + z


def setup_page(ws, landscape=False):
    ws.sheet_view.showGridLines = False
    ps = ws.page_setup
    ps.paperSize = ws.PAPERSIZE_A4; ps.orientation = "landscape" if landscape else "portrait"
    ps.fitToWidth = 1; ps.fitToHeight = 0
    ws.sheet_properties.pageSetUpPr = PageSetupProperties(fitToPage=True)
    m = ws.page_margins
    m.left = m.right = 0.25; m.top = m.bottom = 0.3; m.header = m.footer = 0
    ws.print_options.horizontalCentered = True


def box(ws, r1, c1, r2, c2, side):
    for r in range(r1, r2 + 1):
        for c in range(c1, c2 + 1):
            b = ws.cell(r, c).border
            ws.cell(r, c).border = Border(
                left=side if c == c1 else b.left, right=side if c == c2 else b.right,
                top=side if r == r1 else b.top, bottom=side if r == r2 else b.bottom)


def merge(ws, r, c1, c2, value, font, fll=None, align=CENTER, r2=None):
    r2 = r2 or r
    if c2 > c1 or r2 > r:
        ws.merge_cells(start_row=r, start_column=c1, end_row=r2, end_column=c2)
    cell = ws.cell(r, c1, value)
    cell.font = font; cell.alignment = align
    if fll:
        for rr in range(r, r2 + 1):
            for c in range(c1, c2 + 1):
                ws.cell(rr, c).fill = fll
    return cell


def role_colors(ws, rng, anchor, role_expr):
    """colore di sfondo secondo il ruolo; role_expr ricava la lettera del ruolo dalla cella anchor."""
    for k, col in ROLE_FILL.items():
        ws.conditional_formatting.add(rng, FormulaRule(formula=[f'{role_expr(anchor)}="{k}"'], fill=fill(col)))


# ---------------------------------------------------------------- FORMAZIONI
def build_formazioni(wb):
    """14 colonne: Aquila A..G (zona A-B, ruolo C, n° D, cognome E-G), avversario I..N (ruolo I, n° J, cognome K-N)."""
    ws = wb.create_sheet(FM, 0)
    setup_page(ws)
    for c in range(1, 15):
        ws.column_dimensions[CL(c)].width = 7.2
    inp = fill(YEL_L); inpf = F(11, True, "0000FF")
    rosa = lambda r: (f"=IF(D{r}=\"\",\"\",IFERROR(TRIM(INDEX('NUMERI DI MAGLIA'!$B:$B,"
                      f"MATCH(D{r},'NUMERI DI MAGLIA'!$C:$C,0))),\"? non in rosa\"))")

    ws.row_dimensions[1].height = 30
    merge(ws, 1, 1, 14, "INCROCI FORMAZIONI  ·  AQUILA vs AVVERSARIO", F(15, True, YEL), fill(RED))
    merge(ws, 2, 1, 14, "Compila le celle gialle: INCROCI e SEQUENZA SET si aggiornano da soli.",
          F(9, False, GREY, True))

    ws.row_dimensions[4].height = 22
    merge(ws, 4, 1, 2, "AVVERSARIO", F(10, True), align=LEFTA)
    merge(ws, 4, 3, 7, OPP_NAME, inpf, inp, LEFTA)

    ws.row_dimensions[6].height = 20
    merge(ws, 6, 1, 7, "AQUILA  ·  formazione in P1", F(10, True, YEL), fill(RED))
    merge(ws, 6, 9, 14, f'={OPPN}&"  ·  formazione in P1"', F(10, True, WHITE), fill(OPP))
    for c1, c2, t in [(1, 2, "ZONA"), (3, 3, "RUOLO"), (4, 4, "N°"), (5, 7, "COGNOME"),
                      (9, 9, "RUOLO"), (10, 10, "N°"), (11, 14, "COGNOME")]:
        merge(ws, 7, c1, c2, t, F(8, True, GREY))
    lines = [(f"Zona {i + 1}",) + AQUILA_P1[i] + OPP_P1[i] for i in range(6)]
    lines.append(("Libero", "L", AQUILA_L, "L") + OPP_LIB)
    for i, (zona, role, num, orole, onum, oname) in enumerate(lines):
        r = 8 + i; ws.row_dimensions[r].height = 20
        merge(ws, r, 1, 2, zona, F(10, True), align=LEFTA)
        merge(ws, r, 3, 3, role, F(10, True, "0000FF"), inp)
        merge(ws, r, 4, 4, num, inpf, inp)
        merge(ws, r, 5, 7, rosa(r), F(10, True), align=LEFTA)
        merge(ws, r, 9, 9, orole, F(10, True, "0000FF"), inp)
        merge(ws, r, 10, 10, onum, inpf, inp)
        merge(ws, r, 11, 14, oname, inpf, inp, LEFTA)
        for c in list(range(1, 8)) + list(range(9, 15)):
            ws.cell(r, c).border = Border(bottom=thin)
    for col in "CI":
        role_colors(ws, f"{col}8:{col}14", f"{col}8", lambda a: f"LEFT({a},1)")

    ws.row_dimensions[16].height = 20
    merge(ws, 16, 1, 14, "OPZIONI", F(10, True, YEL), fill(RED))
    for r, lab, val, lst, note in [
            (17, "Avversario parte in", "P1", '"P1,P6,P5,P4,P3,P2"',
             '="SEQUENZA SET: "&' + OPPN + '&" parte in "&E17&", Aquila in tutte le 6 rotazioni"'),
            (18, "Libero al posto dei centrali in 2ª linea", "SI", '"SI,NO"', None)]:
        ws.row_dimensions[r].height = 20
        merge(ws, r, 1, 4, lab, F(10, True), align=LEFTA)
        merge(ws, r, 5, 6, val, inpf, inp)
        dv = DataValidation(type="list", formula1=lst, allow_blank=False); ws.add_data_validation(dv)
        dv.add(f"E{r}")
        if note:
            merge(ws, r, 7, 14, note, F(9, False, GREY, True), align=LEFTA)

    r = 20
    ws.row_dimensions[r].height = 20
    merge(ws, r, 1, 14, "COME SI LEGGE", F(10, True, YEL), fill(RED))
    notes = [
        "P1 = palleggiatore in zona 1. Ordine di rotazione: P1 → P6 → P5 → P4 → P3 → P2 → P1.",
        "Formazione in P1: chi sta in ogni zona quando il palleggiatore è in zona 1. I cognomi Aquila arrivano da NUMERI DI MAGLIA.",
        "INCROCI: una pagina per ogni rotazione Aquila, con i 6 campi contro le rotazioni avversarie. "
        "Aquila sotto, avversario sopra: ognuno ha davanti chi trova a rete (la loro zona 4 contro la nostra zona 2).",
        "In battuta e in ricezione le posizioni di rotazione sono le stesse, per questo c'è un campo solo per incrocio. "
        "L = libero al posto del centrale in 2ª linea (quando il centrale è in zona 1 batte lui, poi entra il libero).",
        "SEQUENZA SET: una pagina per ogni rotazione di partenza di Aquila. A sinistra batte per prima Aquila, "
        "a destra batte per primo l'avversario. Per ogni situazione: chi batte e chi è a rete, uno davanti all'altro.",
        "Al cambio palla ruota la squadra che conquista il servizio. Dopo la situazione n° 12 si ricomincia dalla n° 1.",
        "Esempio precaricato: Aquila = sestetto set 1 contro JON (17-10-2026); Palermo = formazione tipo del Foglio Gara AQUILA-PALERMO.",
    ]
    for t in notes:
        r += 1
        merge(ws, r, 1, 14, t, F(9, False, INK), align=Alignment(wrap_text=True, vertical="center"))
        ws.row_dimensions[r].height = 30
    ws.print_area = f"A1:N{r}"
    return ws


# ---------------------------------------------------------------- CALCOLI
def build_calc(wb):
    ws = wb.create_sheet("CALCOLI")
    hdr = {"A": "rotazione P", "B": "zona"}
    for team, cols in (("AQ", CA), ("AV", CB)):
        for key, col in cols.items():
            hdr[col] = f"{team} {key}"
    for col, h in hdr.items():
        ws[f"{col}1"] = h; ws[f"{col}1"].font = F(9, True)
    lib_on = f'{FM}!$E$18="SI"'
    teams = [(CA, "C", "D", "E", "$D$14", "$E$14"), (CB, "I", "J", "K", "$J$14", "$K$14")]
    for k in range(1, 7):
        for z in range(1, 7):
            r = calc_row(k, z)
            ws[f"A{r}"] = k; ws[f"B{r}"] = z
            for c, rc, nc, mc, lnum, lname in teams:
                i, ro, li = f"{c['idx']}{r}", f"{c['role']}{r}", f"{c['lib']}{r}"
                num, nam = f"INDEX({FM}!${nc}$8:${nc}$13,{i})", f"INDEX({FM}!${mc}$8:${mc}$13,{i})"
                ws[i] = f"=MOD(B{r}-A{r},6)+1"                  # in P1 stava in zona idx
                ws[ro] = f"=INDEX({FM}!${rc}$8:${rc}$13,{i})"
                ws[li] = (f"=AND({lib_on},{FM}!{lnum}<>\"\",LEFT({ro},1)=\"C\","
                          f"OR(B{r}=1,B{r}=5,B{r}=6))")
                ws[f"{c['lab']}{r}"] = f"=IF({num}=\"\",\"\",IF({li},{FM}!{lnum}&\"  L\",{num}&\"  \"&{ro}))"
                ws[f"{c['name']}{r}"] = f"=IF({li},{FM}!{lname},{nam})&\"\""
                ws[f"{c['raw']}{r}"] = f"=IF({num}=\"\",\"\",{num}&\" \"&{nam})"        # senza libero (chi batte)
                ws[f"{c['full']}{r}"] = f"=IF({num}=\"\",\"\",{ro}&\"   \"&{num}&\" \"&{nam})"   # prima linea
    ws["S2"] = "partenza avversario (P)"; ws["T2"] = f"=VALUE(MID({FM}!$E$17,2,1))"
    ws["S3"] = "indice partenza (P1=0)"; ws["T3"] = "=MOD(1-T2,6)"
    ws.sheet_state = "hidden"
    return ws


# ---------------------------------------------------------------- INCROCI
ZW = 11.43          # larghezza colonna zona (80 px)
GW = 1.57           # colonna di separazione
H = dict(title=20, team=16, num=42, name=24, net=10, gap=16)
COURT_ROWS = 12


def court(ws, top, lc, ka, kb):
    """Campo completo: avversario sopra, rete, Aquila sotto."""
    cell = lambda col, k, z: f"=CALCOLI!${col}${calc_row(k, z)}"
    r = top
    ws.row_dimensions[r].height = H["title"]
    merge(ws, r, lc, lc + 2, f'="AQUILA P{ka}   vs   "&{OPPN}&" P{kb}"', F(11, True, INK))
    r += 1; ws.row_dimensions[r].height = H["team"]
    merge(ws, r, lc, lc + 2, f'={OPPN}&"  P{kb}"', F(9, True, WHITE), fill(OPP))
    cells = []
    for team, zones in [("B", [1, 6, 5]), ("B", [2, 3, 4]), ("NET", None), ("A", [4, 3, 2]), ("A", [5, 6, 1])]:
        r += 1
        if team == "NET":
            ws.row_dimensions[r].height = H["net"]
            merge(ws, r, lc, lc + 2, "R E T E", F(7, True, WHITE), fill(INK))
            continue
        ws.row_dimensions[r].height = H["num"]; ws.row_dimensions[r + 1].height = H["name"]
        c, k, bg = (CA, ka, YEL_XL) if team == "A" else (CB, kb, OPP_L)
        for i, z in enumerate(zones):
            col = lc + i
            c1 = ws.cell(r, col, cell(c["lab"], k, z)); c1.font = F(18, True); c1.alignment = CENTER
            c2 = ws.cell(r + 1, col, cell(c["name"], k, z)); c2.font = F(10, True, INK); c2.alignment = FIT
            c1.fill = c2.fill = fill(bg)
            c1.border = Border(left=thin, right=thin, top=thin); c2.border = Border(left=thin, right=thin, bottom=thin)
            cells.append((r, col))
        r += 1
    r += 1; ws.row_dimensions[r].height = H["team"]
    merge(ws, r, lc, lc + 2, f'="AQUILA  P{ka}"', F(9, True, YEL), fill(RED))
    box(ws, top + 1, lc, r, lc + 2, med)
    for rr, cc in cells:
        a = f"${CL(cc)}${rr}"
        role_colors(ws, f"{CL(cc)}{rr}:{CL(cc)}{rr + 1}", a, lambda x: f'MID({x},FIND("  ",{x}&"  ")+2,1)')
    assert r == top + COURT_ROWS - 1


def build_incroci(wb, idx):
    ws = wb.create_sheet("INCROCI", idx)
    setup_page(ws)
    for i, w in enumerate([ZW, ZW, ZW, GW, ZW, ZW, ZW, GW, ZW, ZW, ZW]):
        ws.column_dimensions[CL(i + 1)].width = w
    r = 1
    for p, ka in enumerate(ROT_ORDER):
        ws.row_dimensions[r].height = 30
        merge(ws, r, 1, 11, f'="AQUILA IN P{ka}   ·   contro le 6 rotazioni di "&{OPPN}', F(15, True, YEL), fill(RED))
        r += 1; ws.row_dimensions[r].height = 18
        merge(ws, r, 1, 11, f'="Aquila sotto, "&{OPPN}&" sopra: ognuno ha davanti chi trova a rete.  '
                            f'Le posizioni valgono sia in battuta sia in ricezione.  L = libero"',
              F(9, False, RED_D, True), fill(YEL_L))
        r += 1; ws.row_dimensions[r].height = 10; r += 1
        for half in range(2):
            for slot in range(3):
                court(ws, r, 1 + slot * 4, ka, ROT_ORDER[half * 3 + slot])
            r += COURT_ROWS
            ws.row_dimensions[r].height = H["gap"]; r += 1
        if p < 5:
            ws.row_breaks.append(Break(id=r - 1))
    ws.print_area = f"A1:K{r - 1}"
    return ws


# ---------------------------------------------------------------- SEQUENZA SET
# per lato: n° | squadra e rotazione | 3 giocatori a rete | chi batte
SEQ_W = [4, 8, 17, 17, 17, 15]       # A4 orizzontale, i due casi affiancati
SEQ_GAP = 2.5
HCOL = 16           # colonna helper nascosta (P): rotazione avversaria di ogni situazione, sinistra e destra


def build_sequenza(wb, idx):
    ws = wb.create_sheet("SEQUENZA SET", idx)
    setup_page(ws, landscape=True)
    widths = SEQ_W + [SEQ_GAP] + SEQ_W
    for i, w in enumerate(widths):
        ws.column_dimensions[CL(i + 1)].width = w
    for c in (HCOL, HCOL + 1):
        ws.column_dimensions[CL(c)].hidden = True
    last = len(widths)
    r = 1
    for p, ka0 in enumerate(ROT_ORDER):
        a0 = ROT_ORDER.index(ka0)
        ws.row_dimensions[r].height = 26
        merge(ws, r, 1, last, f'="AQUILA PARTE IN P{ka0}   ·   "&{OPPN}&" parte in "&{FM}!$E$17',
              F(15, True, YEL), fill(RED))
        r += 1; ws.row_dimensions[r].height = 16
        merge(ws, r, 1, last, "Al cambio palla ruota chi conquista il servizio  ·  per ogni situazione: "
                              "chi batte e chi è a rete, uno davanti all'altro  ·  dopo il n° 12 si ricomincia dal n° 1",
              F(9, False, RED_D, True), fill(YEL_L))
        r += 1; ws.row_dimensions[r].height = 6
        r += 1; ws.row_dimensions[r].height = 22
        sides = [(1, 1), (len(SEQ_W) + 2, 0)]           # (prima colonna, Aquila batte per prima)
        for lc, f in sides:
            merge(ws, r, lc, lc + 5, "BATTE PER PRIMA AQUILA" if f else f'="BATTE PER PRIMO "&{OPPN}',
                  F(12, True, YEL if f else WHITE), fill(RED if f else OPP))
        r += 1; ws.row_dimensions[r].height = 14
        for lc, f in sides:
            for i, t in enumerate(["N°", "ROT.", "A RETE  (uno davanti all'altro)", "", "", "BATTE"]):
                merge(ws, r, lc + i, lc + i, t, F(8, True, GREY))
            ws.merge_cells(start_row=r, start_column=lc + 2, end_row=r, end_column=lc + 4)
        r += 1
        for n in range(12):
            top, bot = r, r + 1
            ws.row_dimensions[top].height = 18; ws.row_dimensions[bot].height = 18
            for s, (lc, f) in enumerate(sides):
                ka = ROT_ORDER[(a0 + AOFF[f][n]) % 6]
                hb = f"${CL(HCOL + s)}${top}"
                ws[hb.replace("$", "")] = f"=MOD(-({B0}+{BOFF[f][n]}),6)+1"     # rotazione avversaria
                aq_serves = (n % 2 == 0) == bool(f)
                merge(ws, top, lc, lc, n + 1, F(14, True, WHITE), fill(INK), r2=bot)
                # riga sopra: avversario (zone 2-3-4 viste da noi), riga sotto: Aquila (zone 4-3-2)
                merge(ws, top, lc + 1, lc + 1, f'={OPP3}&" P"&{hb}', F(10, True, WHITE), fill(OPP))
                merge(ws, bot, lc + 1, lc + 1, f"AQ P{ka}", F(10, True, YEL), fill(RED))
                for i, z in enumerate([2, 3, 4]):
                    c = ws.cell(top, lc + 2 + i, f"=INDEX(CALCOLI!${CB['full']}$2:${CB['full']}$37,({hb}-1)*6+{z})")
                    c.font = F(9, True); c.alignment = FIT; c.fill = fill(OPP_L)
                for i, z in enumerate([4, 3, 2]):
                    c = ws.cell(bot, lc + 2 + i, f"=CALCOLI!${CA['full']}${calc_row(ka, z)}")
                    c.font = F(9, True); c.alignment = FIT; c.fill = fill(YEL_XL)
                for rr in (top, bot):
                    for i in range(3):
                        ws.cell(rr, lc + 2 + i).border = Border(left=thin, right=thin, top=thin, bottom=thin)
                    role_colors(ws, f"{CL(lc + 2)}{rr}:{CL(lc + 4)}{rr}", f"{CL(lc + 2)}{rr}", lambda x: f"LEFT({x},1)")
                srv = (f'="● "&CALCOLI!${CA["raw"]}${calc_row(ka, 1)}' if aq_serves else
                       f'="● "&INDEX(CALCOLI!${CB["raw"]}$2:${CB["raw"]}$37,({hb}-1)*6+1)')
                merge(ws, top if not aq_serves else bot, lc + 5, lc + 5, srv,
                      F(9, True, YEL if aq_serves else WHITE), fill(RED if aq_serves else OPP), FIT)
                other = bot if not aq_serves else top
                ws.cell(other, lc + 5).fill = fill(WHITE)
                box(ws, top, lc, bot, lc + 5, med)
            r += 2
            ws.row_dimensions[r].height = 4; r += 1
        if p < 5:
            ws.row_breaks.append(Break(id=r - 1))
    ws.print_area = f"A1:{CL(last)}{r - 1}"
    return ws


def fix_rosa(wb):
    """Nella rosa due righe hanno nome e cognome invertiti, e Pohnitzsch non ha il numero (2 nei file .dvw)."""
    ws = wb["NUMERI DI MAGLIA"]
    for r in range(2, ws.max_row + 1):
        a, b = (ws.cell(r, 1).value or "").strip(), (ws.cell(r, 2).value or "").strip()
        if a in ("POHNITZSCH", "SCHILIRO'"):
            ws.cell(r, 1, b); ws.cell(r, 2, a)
        if a == "POHNITZSCH" and ws.cell(r, 3).value is None:
            ws.cell(r, 3, 2)


def main():
    wb = openpyxl.load_workbook(SRC)
    for name in DROP:
        if name in wb.sheetnames:
            del wb[name]
    fix_rosa(wb)
    build_formazioni(wb)
    build_incroci(wb, 1)
    build_sequenza(wb, 2)
    build_calc(wb)
    for ws in wb.worksheets:
        ws.sheet_view.tabSelected = False
    wb.active = 0
    wb.worksheets[0].sheet_view.tabSelected = True
    wb.save(OUT)
    print("salvato", os.path.abspath(OUT))


if __name__ == "__main__":
    main()
