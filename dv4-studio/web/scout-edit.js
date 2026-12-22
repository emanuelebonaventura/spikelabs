"use strict";
/* Rilevazione, seconda parte: elenco codici selezionabile, modifica di un codice (come la finestra di
 * modifica di DV4, con le direzioni sul campo), inserimento ed eliminazione, F12 = tempo dal video,
 * annulla del fine azione ricostruito dalle righe (funziona anche dopo aver riaperto la partita). */
const RE_CODE = /^[*a](\d\d[SREABDF]|\$\$&)/;
let giraModifica = null;   // ridisegna il campo della finestra di modifica quando si gira il campo
let dialogoMenu = null;   // il menu dei campi della finestra di modifica aperta
document.addEventListener("keydown", (e) => {
  if (e.key !== "Escape" || $("#dlg").classList.contains("hidden") || !$("#m-ok")) return;
  e.preventDefault(); e.stopPropagation();
  if (dialogoMenu && dialogoMenu.aperto()) return dialogoMenu.chiudi();      // il primo Esc chiude il menu
  chiudiDialog();
}, true);
const ESTESO = {
  A: [["H", "attacco forte"], ["P", "top spin / piazzato"], ["T", "pallonetto"]],
  B: [["A", "assistenza"], ["T", "tentativo"]],
  R: [["L", "a sinistra"], ["R", "a destra"], ["W", "bassa"], ["O", "mani alte"], ["M", "a mezza altezza"]],
  D: [["S", "su attacco"], ["C", "su copertura"], ["B", "dopo tocco del muro"], ["E", "di emergenza"]],
};
const GIOCATORI = {
  A: [["0", "senza muro"], ["1", "muro a 1"], ["2", "muro a 2"], ["3", "muro a 3"]],
  B: [["0", "no muro"], ["1", "muro a 1"], ["2", "muro a 2"], ["3", "muro a 3"], ["4", "muro aperto"]],
  R: [["1", "a 2, sinistra"], ["2", "a 2, destra"], ["3", "a 3, sinistra"], ["4", "a 3, centro"], ["5", "a 3, destra"],
    ["6", "a 4, sinistra"], ["7", "a 4, centro-sinistra"], ["8", "a 4, centro-destra"], ["9", "a 4, destra"]],
};
const SPECIALI = {
  A: { "#": [["S", "mani fuori di lato"], ["O", "mani fuori lungo"], ["F", "toccata a muro poi a terra"], ["X", "diretta a terra"], ["N", "palla tocca rete"]],
    "!": [["C", "toccato dal muro"], ["N", "palla tocca rete"]], "-": [["C", "toccato dal muro"], ["N", "palla tocca rete"]], "+": [["C", "toccato dal muro"], ["N", "palla tocca rete"]],
    "=": [["S", "fuori di lato"], ["O", "fuori lungo"], ["N", "in rete"], ["I", "tocco della rete"], ["Z", "chiamata arbitrale"]] },
  B: { "=": [["S", "mani fuori di lato"], ["O", "mani fuori lungo"], ["F", "toccata a muro poi a terra"], ["X", "palla tra le mani"], ["N", "mano-rete"], ["I", "invasione"], ["P", "no salto"], ["Z", "chiamata arbitrale"]] },
  R: { "=": [["U", "non giocabile"], ["X", "trattenuta"], ["P", "fallo di posizione"], ["Z", "chiamata arbitrale"]] },
  D: { "=": [["U", "non giocabile"], ["X", "trattenuta"], ["P", "fallo di posizione"], ["Z", "chiamata arbitrale"]] },
  F: { "=": [["U", "non giocabile"], ["X", "trattenuta"], ["P", "fallo di posizione"], ["Z", "chiamata arbitrale"]] },
  E: { "=": [["U", "inattaccabile"], ["I", "tocco della rete"], ["Z", "chiamata arbitrale"]] },
  S: { "#": [["N", "palla tocca rete"]], "=": [["O", "fuori lunga"], ["L", "fuori a sinistra"], ["R", "fuori a destra"], ["N", "in rete"], ["Z", "chiamata arbitrale"]] },
};
const SKN = { S: "Battuta", R: "Ricezione", E: "Alzata", A: "Attacco", B: "Muro", D: "Difesa", F: "Free ball" };

// ------------------------------------------------------------------ elenco codici
R.selRow = null;
function isCodeRow(r) { return RE_CODE.test(r.code); }
function selectRow(i, scroll = true, vai = true) {
  R.selRow = i;
  $$("#codes .r").forEach((el) => el.classList.toggle("sel", Number(el.dataset.i) === i));
  const el = $(`#codes .r[data-i="${i}"]`);
  if (el && scroll) portaInVista(el);
  // con il video: si va al tempo del codice
  const r = R.P.rows[i];
  if (vai && IMP.posizionaVideo && r && R.dati.video_ok && r.f[12] !== "" && r.f[12] !== undefined) vaiAlCodice(Number(r.f[12]));
}
/* riga dell'elenco codici in vista (l'utente 2026-10-18: "lo mette troppo in alto, non capisco dove sono"): se è fuori
 * dalla fascia centrale (20-80% dell'altezza) va al centro, con il contesto sopra e sotto; con le frecce, finché la
 * riga resta nella fascia, l'elenco non si muove. sempre = al centro comunque (salti). Più passate perché le righe
 * fuori vista non sono impaginate (content-visibility) e le loro altezze sono stimate. */
function portaInVista(el, sempre = false) {
  const box = $("#codes");
  const b = box.getBoundingClientRect(), r = el.getBoundingClientRect();
  const testa = 26;                                     // intestazione fissa delle colonne
  const alto = b.height - testa, pos = r.top - b.top - testa;
  if (!sempre && pos >= alto * 0.2 && pos + r.height <= alto * 0.8) return;
  fissaRiga(el, testa + (alto - r.height) / 2);         // al centro, corretto anche nei fotogrammi dopo
}
/* il video al tempo di un codice, qualche secondo prima (impostazione "secondiPrima") */
function vaiAlCodice(t) {
  video.currentTime = Math.max(0, t - (Number(IMP.secondiPrima) || 0));
}
/* clic e doppio clic sulle righe: un solo ascoltatore sull'elenco (le righe si ridisegnano anche una per una in
 * renderCodes); la riga di intestazione non ha data-i e non si seleziona */
function wireCodes() {
  const box = $("#codes");
  if (box.dataset.clic) return;
  box.dataset.clic = "1";
  const rigaDi = (e) => { const el = e.target.closest(".r[data-i]"); return el && box.contains(el) ? Number(el.dataset.i) : null; };
  // il clic porta il fuoco sull'elenco: da lì ↑ ↓ passano al codice prima o dopo
  box.addEventListener("click", (e) => {
    const k = rigaDi(e);
    if (k === null) return;
    if (R.asg && RE_00.test(R.P.rows[k].code)) return asgVai(k);
    selectRow(k, false); box.focus({ preventScroll: true });
  });
  box.addEventListener("dblclick", (e) => { const k = rigaDi(e); if (k !== null) { selectRow(k, false); modifica(k); } });
}
/* tasti dell'elenco codici: Pag↑/Pag↓ scorrono, il resto passa dal layout (tasti.js) */
document.addEventListener("keydown", (e) => {
  if (!R.P || !$("#dlg").classList.contains("hidden")) return;
  const rows = R.P.rows;
  if (e.key === "PageUp" || e.key === "PageDown") {
    e.preventDefault();
    let i = R.selRow ?? rows.length;
    const step = e.key === "PageUp" ? -1 : 1;
    do { i += step; } while (i >= 0 && i < rows.length && !navigabile(i));   // con una ricerca: solo i trovati
    if (i >= 0 && i < rows.length) selectRow(i);
    return;
  }
  // nell'elenco (dopo un clic su un codice): ↑ ↓ codice prima / dopo, Inizio / Fine primo e ultimo,
  // Invio apre la modifica, Esc torna al quadro di rilevazione
  const nellElenco = document.activeElement === $("#codes");
  if (nellElenco && !e.ctrlKey && !e.shiftKey && !e.altKey && ["ArrowUp", "ArrowDown", "Home", "End"].includes(e.key)) {
    e.preventDefault();
    const step = (e.key === "ArrowUp" || e.key === "End") ? -1 : 1;
    let i = e.key === "Home" ? -1 : e.key === "End" ? rows.length : R.selRow ?? (step > 0 ? -1 : rows.length);
    do { i += step; } while (i >= 0 && i < rows.length && !navigabile(i));   // con una ricerca: solo i trovati
    if (i >= 0 && i < rows.length) selectRow(i);
    return;
  }
  if (nellElenco && e.key === "Enter" && !e.ctrlKey && R.selRow !== null) { e.preventDefault(); modifica(R.selRow); return; }
  if (e.key === "Escape" && R.selRow !== null) {
    R.selRow = null; $$("#codes .r").forEach((el) => el.classList.remove("sel"));
    if (nellElenco) input.focus();
  }
});
Object.assign(Tasti.azioni, {
  "assegna-00": () => asgAvvia(),
  "tempo-video": () => tempoDalVideo(),
  "allinea-dopo": () => allineaDaQuiComando(),
  "annulla-allinea": () => annullaAllineamento(),
  modifica: () => { if (R.selRow !== null && !input.value.trim()) modifica(R.selRow); else if (R.selRow === null) toast("Nessun codice selezionato nell'elenco"); },
  inserisci: () => inserisci(R.selRow ?? R.P.rows.length - 1),
  /* Canc: toglie il codice selezionato. Se nel quadro stai scrivendo un codice (non il numero del
   * battitore proposto) Canc resta il Canc normale del testo. */
  togli: () => {
    const scrivendo = document.activeElement === input && input.value.trim() && !(R.attesaS && input.value === R.proposta);
    if (scrivendo || R.ins) return false;
    if (R.selRow === null) { toast("Nessun codice selezionato nell'elenco"); return true; }
    elimina(R.selRow); return true;
  },
});
/* mette il tempo del video sul codice selezionato, o sull'ultimo dell'azione in corso, e porta con sé
 * i codici collegati: battuta e ricezione hanno lo stesso tempo; sull'attacco l'alzata subito prima va
 * mezzo secondo indietro, muro e difese subito dopo prendono il tempo dell'attacco. */
function tempiCollegati(cod, i, tv) {
  const t = Math.floor(tv), sk = (j) => (cod[j] ? cod[j].skill : null), out = [[i, t]];
  if (!IMP.f12Collegati) return out;
  if (sk(i) === "S" && sk(i + 1) === "R") out.push([i + 1, t]);
  if (sk(i) === "R" && sk(i - 1) === "S") out.push([i - 1, t]);
  if (sk(i) === "A") {
    if (sk(i - 1) === "E") out.push([i - 1, Math.max(0, Math.floor(tv - (Number(IMP.alzataAnticipo) || 0)))]);   // secondi interi, troncati come DV4
    for (let j = i + 1; sk(j) === "B" || sk(j) === "D"; j++) out.push([j, t]);
  }
  return out;
}
/* tempo del video (tv, con i decimali) sulla riga i e sui codici collegati della stessa azione */
function tempiRighe(i, tv) {
  const rows = R.P.rows;
  // l'azione è il blocco di codici fra due righe che non sono codici (punto, rotazione…)
  let a = i, b = i;
  while (a > 0 && isCodeRow(rows[a - 1])) a--;
  while (b < rows.length - 1 && isCodeRow(rows[b + 1])) b++;
  const cod = rows.slice(a, b + 1).map((r) => (/^[*a]\d\d[SREABDF]/.test(r.code) ? { skill: r.code[3] } : {}));
  const fatti = tempiCollegati(cod, i - a, tv);
  const ultimo = a + Math.max(...fatti.map(([j]) => j));        // l'ultimo codice sincronizzato
  const succ = attacchiSuccessivi(rows, a, b, i, tv);
  const scrivi = ([j, t]) => { const r = rows[a + j]; r.f[12] = String(t); r.f[11] = "1"; return `${r.code.slice(0, 6)} ${fmtT(t)}`; };
  const testi = fatti.map(scrivi);
  succ.forEach(([j, t]) => scrivi([j - a, t]));
  const nA = succ.filter(([j]) => rows[j].code[3] === "A").length;
  if (nA) testi.push(nA === 1 ? "1 attacco successivo allineato" : `${nA} attacchi successivi allineati`);
  return { ultimo, testi };
}
/* F12 su un attacco: gli attacchi seguenti dello stesso scambio a intervallo fisso, ognuno con alzata, muro e
 * difese collegati (richiesta dell'utente 2026-10-25, per gli scambi lunghi). Intervalli dall'errore quadratico
 * minimo sui 12 file di addestramento (tempi verificati): 4,0 s se attacca l'altra squadra (media 3,72, dev.std
 * 1,16, 742 coppie), 4,5 s se riattacca la stessa (media 4,76, dev.std 2,17, 334). Sulla partita del 17/10
 * rilevata dal vivo, F12 simulato sull'attacco e confronto con il file corretto: errore quadratico sugli attacchi
 * seguenti 1,80 s lasciandoli come scritti, 1,83 s spostandoli della stessa correzione, 1,44 s tutti a intervallo
 * fisso, 1,28 s (entro 1 s 79% → 86%) tenendo il tempo scritto quando cade fra 2,5 e 7 s dopo l'attacco precedente
 * già allineato (nei file verificati quasi tutti gli intervalli stanno fra 3 e 7 s) e mettendo l'intervallo fisso
 * solo negli altri casi. Un attacco tenuto com'è lascia com'erano anche i suoi codici collegati.
 * PR e attacchi di seconda del palleggiatore (P2, PP) arrivano prima: media ~3 s, 1-5 s (66 coppie), quindi
 * intervallo a parte (3 s) e tempo scritto plausibile già da 1 s (sul 17/10 il PR scritto 2 s dopo il PP era
 * giusto); con questo 1,25 s, entro 1 s 87%. */
const F12_PLAUSIBILE = [2.5, 7], F12_DI_SECONDA = new Set(["PR", "P2", "PP"]);
function attacchiSuccessivi(rows, a, b, i, tv) {
  const sk = (j) => (/^[*a]\d\d[SREABDF]/.test(rows[j].code) ? rows[j].code[3] : ""), sq = (j) => rows[j].code[0];
  if (!IMP.f12Successivi || sk(i) !== "A") return [];
  const out = [], ant = Number(IMP.alzataAnticipo) || 0;
  let t = tv, prec = i;
  for (let j = i + 1; j <= b; j++) {
    if (sk(j) !== "A") continue;
    const seconda = F12_DI_SECONDA.has(rows[j].code.slice(6, 8));
    const g = seconda ? Number(IMP.f12Seconda) || 3 : sq(j) === sq(prec) ? Number(IMP.f12Stessa) || 4.5 : Number(IMP.f12Altra) || 4;
    prec = j;
    const scritto = Number(rows[j].f[12]), min = seconda ? 1 : F12_PLAUSIBILE[0];
    if (rows[j].f[12] !== "" && scritto - t >= min && scritto - t <= F12_PLAUSIBILE[1]) { t = scritto; continue; }
    t += g;
    out.push([j, Math.floor(t)]);
    if (!IMP.f12Collegati) continue;
    // alzata come l'alzata automatica: arrotondata, ma troncata se l'attacco cade sul secondo intero
    if (sk(j - 1) === "E" && j - 1 > i) out.push([j - 1, Math.max(0, Math.floor(t - ant))]);
    for (let k = j + 1; k <= b && (sk(k) === "B" || sk(k) === "D"); k++) out.push([k, Math.floor(t)]);
  }
  return out;
}
/* Allinea da qui in poi (l'utente 2026-11-27: "in rilevazione F12 o comunque un'opzione per tenere lo stesso ritmo
 * ma riallineare tutto quello che viene dopo, da dove dico io"; nel manuale di DV4, 9.1.4.3 voce 8, F12 allinea "il
 * codice evidenziato e di conseguenza tutti i codici successivi"). Il codice selezionato prende il timecode del
 * video e tutte le righe seguenti (codici, punti, rotazioni, cambi…) si spostano dello stesso scarto: le distanze
 * fra i codici restano quelle scritte. Se il codice è un attacco con l'alzata subito prima, o una ricezione con la
 * battuta subito prima, si sposta anche quella. fino = "partita" | "set". */
/* Piano dello spostamento. Il gruppo (codice scelto + battuta/ricezione o alzata collegate) va a tempo nuovo − vecchio.
 * Le righe dopo il gruppo si spostano dello stesso scarto, tranne quando il primo codice dopo il gruppo ha già un
 * timecode prima di quello del gruppo (l'utente 2026-11-27, Gibellina – Sicily: battuta del 21-23 già portata con F12
 * a 2:10:35 e i suoi attacchi rimasti a 2:09:37: Shift+F12 dava +1 s a tutto e gli attacchi restavano indietro).
 * In quel caso il ritmo originale fra il gruppo e il resto non c'è più: il primo codice dopo riparte dal gruppo con
 * l'intervallo tipico della partita fra quei due fondamentali (mediana delle coppie in ordine, 0-10 s; di serie 2 s)
 * e il resto lo segue con le distanze scritte. */
function pianoAllinea(i, tv) {
  const rows = R.P.rows, sk = (j) => (rows[j] && /^[*a]\d\d[SREABDF]/.test(rows[j].code) ? rows[j].code[3] : "");
  const tempo = (j) => (rows[j] && rows[j].f[12] !== "" && rows[j].f[12] != null ? Number(rows[j].f[12]) : null);
  const nuovo = Math.floor(tv), d = nuovo - tempo(i);
  let da = i, a = i;
  if ((sk(i) === "A" && sk(i - 1) === "E") || (sk(i) === "R" && sk(i - 1) === "S")) da = i - 1;
  if (sk(i) === "S" && sk(i + 1) === "R") a = i + 1;
  if (sk(i) === "A") while (sk(a + 1) === "B" || sk(a + 1) === "D") { if (tempo(a + 1) !== tempo(i)) break; a++; }
  let r0 = a + 1;
  while (r0 < rows.length && tempo(r0) === null) r0++;
  let dResto = d, ritmo = null;
  if (r0 < rows.length && tempo(r0) < tempo(a)) {
    // il primo codice dopo è fuori ordine: intervallo tipico fra il fondamentale del gruppo e quello del codice dopo
    const s1 = sk(a), s2 = sk(r0) || null, gap = [];
    for (let k = 0; k < rows.length - 1; k++) {
      if (sk(k) !== s1 || (s2 ? sk(k + 1) !== s2 : isCodeRow(rows[k + 1]))) continue;
      const g = tempo(k + 1) - tempo(k);
      if (tempo(k) !== null && tempo(k + 1) !== null && g >= 0 && g <= 10) gap.push(g);
    }
    gap.sort((x, y) => x - y);
    ritmo = gap.length >= 5 ? gap[Math.floor(gap.length / 2)] : 2;
    dResto = nuovo + ritmo - tempo(r0);
  }
  return { da, a, r0, d, dResto, ritmo, nuovo };
}
/* Allineamento dall'orario dei codici (l'utente 2026-12-05: "se non c'è un video collegato e quel video viene da
 * qualsiasi altro scout mi devi dare la possibilità di allineare i codici partendo da un inizio, esattamente come
 * fa DataVolley 4, e seguire l'orologio interno per avere la sync già pronta con quello che ho fatto in live").
 * È "Allinea tutti i codici dal selezionato in poi" del manuale di DV4 (9.1.4.3 voce 2) su codici senza timecode:
 * ogni riga ha l'orario del PC in cui è stata scritta (campo 7, hh.mm.ss), quindi il codice selezionato prende il
 * timecode del video e ogni riga seguente timecode = timecode scelto + (orario della riga − orario del selezionato).
 * Vale anche per gli scout dei colleghi con l'orario relativo all'inizio della partita (00.00.33): conta solo la
 * differenza. Le alzate prendono l'anticipo dell'alzata rispetto all'attacco che segue (con l'orario sarebbero nello
 * stesso secondo), come Smart Time di DV4 (E = A − 1 s). */
/* Distanze misurate sulle 5 partite rilevate dal vivo con il video (GIR, JON, PAL27, LET27, SCI; 959 scambi):
 * ultimo codice → riga del punto mediana 6 s (q25-75 5-8), battuta → primo attacco 4 s (3-5), attacco → attacco
 * 4 s (altra squadra) e 4 s (stessa, media 4,5). */
const ORARIO_FINE = 6, ORARIO_BATTUTA = 4;
function secOrario(s) {
  const m = /^(\d{1,2})\.(\d\d)\.(\d\d)$/.exec(String(s || "").trim());
  return m ? Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]) : null;
}
function pianoOrario(i, tv, fino) {
  const rows = R.P.rows, s0 = secOrario(rows[i].f[7]), nuovo = Math.floor(tv), set = rows[i].f[8];
  if (s0 === null) return null;
  const sk = (j) => (rows[j] && /^[*a]\d\d[SREABDF]/.test(rows[j].code) ? rows[j].code[3] : "");
  let da = i;
  if ((sk(i) === "A" && sk(i - 1) === "E") || (sk(i) === "R" && sk(i - 1) === "S")) da = i - 1;
  const nuovi = new Map();
  let sovr = 0;
  for (let k = da; k < rows.length; k++) {
    if (fino === "set" && k > i && rows[k].f[8] !== set && rows[k].f[8] !== "") break;
    const s = secOrario(rows[k].f[7]);
    if (s === null) continue;
    let d = s - s0;
    if (d < -43200) d += 86400;                          // partita a cavallo della mezzanotte
    if (d > 43200) d -= 86400;
    const t = nuovo + d;
    if (t < 0) continue;
    nuovi.set(k, t);
  }
  /* Un codice inserito dopo (Ins, modifica a partita finita) ha l'orario dell'inserimento, non dello scambio: se
   * cade fuori dallo scambio (prima del punto precedente o dopo il punto che lo chiude) prende il timecode della
   * riga prima. */
  {
    const chiusi = [...nuovi.keys()].filter((k) => /^[*a]p\d/.test(rows[k].code)).sort((x, y) => x - y);
    let prec = null, ultimoT = null;
    for (const k of [...nuovi.keys()].sort((x, y) => x - y)) {
      if (/^[*a]p\d/.test(rows[k].code)) { prec = nuovi.get(k); ultimoT = prec; continue; }
      const p = chiusi.find((c) => c > k), t = nuovi.get(k);
      const fuori = (p !== undefined && t > nuovi.get(p)) || (prec !== null && t < prec - 2);
      if (fuori && ultimoT !== null) { nuovi.set(k, ultimoT); }
      ultimoT = nuovi.get(k);
    }
  }
  /* Fino al 2026-12-05 SpikeLabs scriveva come orario di tutti i codici di uno scambio quello del fine azione: in
   * quelle partite (e negli scambi scritti tutti insieme al punto) i codici hanno l'orario del punto. Lì si stimano
   * all'indietro dal punto come Smart Time di DV4 (9.1.4.4): ultimo codice = punto − 6 s, attacchi e free ball
   * a intervallo fisso (4 s se attacca l'altra squadra, 4,5 s se riattacca la stessa, 4 s dalla battuta al primo
   * attacco), ricezione = battuta, muro e difesa = attacco prima, alzata = attacco dopo − anticipo. */
  const punti = [];
  for (let k = da; k < rows.length; k++) if (/^[*a]p\d/.test(rows[k].code) && nuovi.has(k)) punti.push(k);
  let stimati = 0;
  for (const p of punti) {
    let a0 = p - 1;
    while (a0 >= 0 && !/^[*a]p\d|^[*a]z|^\*\*\d/.test(rows[a0].code)) a0--;
    const cod = [];
    for (let k = a0 + 1; k < p; k++) if (sk(k) && nuovi.has(k)) cod.push(k);
    if (!cod.length || cod.some((k) => rows[k].f[7] !== rows[p].f[7])) continue;
    const tP = nuovi.get(p), chiavi = cod.filter((k) => "SAF".includes(sk(k)));
    const tk = new Map();
    let t = tP - ORARIO_FINE;
    for (let j = chiavi.length - 1; j >= 0; j--) {
      tk.set(chiavi[j], Math.max(0, t));
      const prev = chiavi[j - 1];
      if (prev === undefined) break;
      const cur = chiavi[j];
      t -= sk(prev) === "S" ? ORARIO_BATTUTA : rows[prev].code[0] === rows[cur].code[0] ? Number(IMP.f12Stessa) || 4.5 : Number(IMP.f12Altra) || 4;
    }
    let ult = chiavi.length ? tk.get(chiavi[0]) : Math.max(0, tP - ORARIO_FINE);
    for (const k of cod) {
      if (tk.has(k)) { ult = tk.get(k); nuovi.set(k, Math.floor(ult)); continue; }
      if (sk(k) === "E") { const dopo = chiavi.find((c) => c > k); if (dopo !== undefined) { nuovi.set(k, Math.floor(tk.get(dopo))); continue; } }
      nuovi.set(k, Math.floor(ult));
    }
    for (let k = a0 + 1; k < p; k++) if (!sk(k) && nuovi.has(k)) nuovi.set(k, Math.floor(ult));   // $$& = ultimo codice
    stimati++;
  }
  // il codice selezionato resta esattamente al timecode del video: se la stima l'ha spostato, si sposta tutto
  const sp = nuovi.has(i) ? nuovo - nuovi.get(i) : 0;
  if (sp) for (const [k, t] of nuovi) nuovi.set(k, Math.max(0, t + sp));
  /* Stesse regole del vivo (motore, "Timecode derivati"): dal video prendono il tempo solo battuta, attacco e free
   * ball; ricezione = battuta, muro e difesa = ultimo attacco o free ball, alzata = attacco dopo della stessa squadra
   * meno l'anticipo, $$& = codice prima. Senza, la ricezione usciva al secondo in cui era stata scritta (prova del
   * 5/12: 1 s dopo la battuta) invece che con la battuta come dal vivo. */
  const ant = IMP.alzataAnticipo ?? 0.5;
  const ordine = [...nuovi.keys()].sort((x, y) => x - y);
  if (IMP.tempiDerivati !== false) {
    let ultS = null, ultColpo = null, prec = null;
    for (let n = 0; n < ordine.length; n++) {
      const k = ordine[n], s = sk(k);
      if (!s) {
        if (/^[*a]\$\$&/.test(rows[k].code) && prec !== null) nuovi.set(k, prec);
        else if (/^[*a]p\d|^[*a]z|^\*\*/.test(rows[k].code)) { ultS = null; ultColpo = null; }
        prec = nuovi.get(k); continue;
      }
      if (s === "S") ultS = nuovi.get(k);
      else if (s === "A" || s === "F") ultColpo = nuovi.get(k);
      else if (s === "R" && ultS !== null) nuovi.set(k, ultS);
      else if ((s === "B" || s === "D") && ultColpo !== null) nuovi.set(k, ultColpo);
      else if (s === "E") {
        const j = ordine.slice(n + 1).find((x) => "AFE".includes(sk(x)) || !sk(x));
        if (j !== undefined && sk(j) === "A" && rows[j].code[0] === rows[k].code[0])
          nuovi.set(k, Math.max(0, Math.floor(nuovi.get(j) - ant)));
      }
      prec = nuovi.get(k);
    }
  }
  for (const k of nuovi.keys()) if (rows[k].f[12] !== "" && rows[k].f[12] != null) sovr++;
  return { nuovi, sovr, nuovo, da, stimati, scambi: punti.length };
}
function allineaOrario(i, tv, fino) {
  const rows = R.P.rows, P = pianoOrario(i, tv, fino), vecchi = [];
  for (const [k, t] of P.nuovi) {
    vecchi.push([k, rows[k].f[12] == null ? "" : rows[k].f[12]]);
    rows[k].f[12] = String(t);
    if (isCodeRow(rows[k])) rows[k].f[11] = "1";
  }
  return { n: vecchi.length, vecchi };
}
async function allineaOrarioComando(i, fino) {
  const rows = R.P.rows, tv = tVideo();
  if (secOrario(rows[i].f[7]) === null) return toast("Il codice selezionato non ha né timecode né orario", true);
  const p = { set: pianoOrario(i, tv, "set"), partita: pianoOrario(i, tv, "partita") };
  if (!fino) {
    const sv = (x) => (x.sovr ? ` · ${x.sovr} con timecode da sostituire` : "");
    fino = await scelta("Allinea da qui in poi · orario dei codici",
      `<code>${esc(rows[i].code.replace(/~+$/, ""))}</code> (orario ${esc(rows[i].f[7])}) → ${fmtT(Math.floor(tv))}.<br>
       Le righe seguenti prendono il timecode dalla differenza di orario con questo codice, cioè dal ritmo della
       rilevazione dal vivo; le alzate ${String(Number(IMP.alzataAnticipo) || 0.5).replace(".", ",")} s prima dell'attacco. Precisione legata
       al ritardo di digitazione: affinare con F12 dove serve.${p.partita.stimati
         ? `<br>${p.partita.stimati} scambi su ${p.partita.scambi} hanno tutti i codici con l'orario del fine azione
            (rilevazione precedente al 5/12/2026 o codici confermati al punto): timecode stimati all'indietro dal punto
            (ultimo codice ${ORARIO_FINE} s prima, attacchi ogni 4 s, dal ritmo delle rilevazioni dal vivo).` : ""}`,
      [{ v: "set", t: `Fino alla fine del set ${rows[i].f[8]} (${p.set.nuovi.size} righe${sv(p.set)})` },
       { v: "partita", t: `Fino alla fine della partita (${p.partita.nuovi.size} righe${sv(p.partita)})`, primaria: true }]);
    if (!fino) return;
  }
  const r = allineaOrario(i, tv, fino);
  R.undoAllinea = r.vecchi;
  R.dirty = true; render(); salva(true); selectRow(i, false, false);
  toast(`Timecode dall'orario dei codici · ${r.n} righe ${fino === "set" ? "fino alla fine del set" : "fino alla fine della partita"} · ${Tasti.etichetta(Tasti.tastoDi("annulla-allinea")) || "Annulla allineamento"} per annullare`);
}
/* Primo codice utile per l'allineamento (DV4 9.1.4.3 voce 1, "Vai in cima alla lista"): la prima battuta. */
function primoCodiceUtile() {
  const rows = R.P.rows;
  // la prima battuta senza timecode (partita senza video, o video perso a metà), se no il primo codice senza
  const senza = (r) => r.f[12] === "" || r.f[12] == null;
  let k = rows.findIndex((r) => /^[*a]\d\dS/.test(r.code) && senza(r));
  if (k < 0) k = rows.findIndex((r) => isCodeRow(r) && senza(r));
  return k;
}
function allineaDaQui(i, tv, fino) {
  const rows = R.P.rows, P = pianoAllinea(i, tv), set = rows[i].f[8], vecchi = [];
  for (let k = P.da; k < rows.length; k++) {
    if (fino === "set" && k > i && rows[k].f[8] !== set && rows[k].f[8] !== "") break;
    if (rows[k].f[12] === "" || rows[k].f[12] == null) continue;
    const dk = k <= P.a ? P.d : P.dResto;
    if (!dk) continue;
    vecchi.push([k, rows[k].f[12]]);
    rows[k].f[12] = String(Math.max(0, Number(rows[k].f[12]) + dk));
    if (isCodeRow(rows[k])) rows[k].f[11] = "1";
  }
  return { d: P.d, dResto: P.dResto, ritmo: P.ritmo, n: vecchi.length, vecchi };
}
async function allineaDaQuiComando(fino) {
  if (!R.dati.video_ok && !recQui()) return toast("Video non collegato alla partita", true);
  const rows = R.P.rows, i = R.selRow;
  if (i === null || !rows[i]) return toast("Nessun codice selezionato nell'elenco");
  if (rows[i].f[12] === "" || rows[i].f[12] == null) return allineaOrarioComando(i, fino);
  const tv = tVideo(), P = pianoAllinea(i, tv), d = P.d, sg = (x) => `${x >= 0 ? "+" : "−"}${Math.abs(x)} s`;
  if (!d && !P.dResto) return toast("Timecode già allineato al video");
  if (!fino) {
    const conta = (f) => { let n = 0; for (let k = i; k < rows.length; k++) { if (f === "set" && rows[k].f[8] !== rows[i].f[8] && rows[k].f[8] !== "") break; if (rows[k].f[12] !== "") n++; } return n; };
    const resto = P.ritmo === null
      ? `(${sg(d)}). Le righe seguenti si spostano dello stesso scarto; le distanze fra i codici restano invariate.`
      : `(${sg(d)}). I codici dopo avevano un timecode precedente (fuori ordine): <code>${esc(rows[P.r0].code.replace(/~+$/, ""))}</code> `
        + `riparte ${P.ritmo} s dopo (intervallo tipico della partita) e le righe seguenti si spostano con lui (${sg(P.dResto)}), distanze invariate.`;
    fino = await scelta("Allinea da qui in poi",
      `<code>${esc(rows[i].code.replace(/~+$/, ""))}</code> da ${fmtT(Number(rows[i].f[12]))} a ${fmtT(Math.floor(tv))} ` + resto,
      [{ v: "set", t: `Fino alla fine del set ${rows[i].f[8]} (${conta("set")} righe)` },
       { v: "partita", t: `Fino alla fine della partita (${conta("partita")} righe)`, primaria: true },
       ...(secOrario(rows[i].f[7]) !== null ? [{ v: "orario", t: "Dall'orario dei codici…" }] : [])]);
    if (!fino) return;
    if (fino === "orario") return allineaOrarioComando(i);
  }
  const r = allineaDaQui(i, tv, fino);
  R.undoAllinea = r.vecchi;
  R.dirty = true; render(); salva(true); selectRow(i, false, false);
  toast(`Timecode ${r.ritmo === null ? sg(r.d) : `${sg(r.d)} sul codice, ${sg(r.dResto)} sulle righe seguenti`} · ${r.n} righe ${fino === "set" ? "fino alla fine del set" : "fino alla fine della partita"} · ${Tasti.etichetta(Tasti.tastoDi("annulla-allinea")) || "Annulla allineamento"} per annullare`);
}
function annullaAllineamento() {
  if (!R.undoAllinea || !R.undoAllinea.length) return toast("Nessun allineamento da annullare");
  for (const [k, v] of R.undoAllinea) if (R.P.rows[k]) R.P.rows[k].f[12] = v;
  const n = R.undoAllinea.length;
  R.undoAllinea = null;
  R.dirty = true; render(); salva(true);
  toast(`Allineamento annullato: ${n} righe riportate al timecode di prima`);
}
function tempoDalVideo() {
  if (!R.dati.video_ok && !recQui()) return toast("Video non collegato alla partita", true);
  const tv = tVideo(), rows = R.P.rows;
  if (IMP.f12Tutti && R.selRow !== null && rows[R.selRow] && isCodeRow(rows[R.selRow])) return allineaDaQuiComando("partita");
  if (R.selRow !== null && rows[R.selRow] && !/^[*a]\d\d[SREABDF]/.test(rows[R.selRow].code)) {
    // punto, rotazione, $$&, time-out: il timecode del video sulla riga (e sulle righe automatiche che la seguono)
    const n = tempoRigaAuto(R.selRow, Math.floor(tv), true);
    R.dirty = true; render(); salva(true); selectRow(R.selRow, false, false);
    toast(`Timecode ${fmtT(Math.floor(tv))} su ${n} ${n === 1 ? "riga" : "righe"}`);
  } else if (R.selRow !== null && rows[R.selRow] && isCodeRow(rows[R.selRow])) {
    const { ultimo, testi } = tempiRighe(R.selRow, tv);
    R.dirty = true; render(); salva(true); toast("Timecode assegnato a " + testi.join(" · "));
    // come l'opzione di DV4 "Dopo l'allineamento posiziona il video sul prossimo codice": si passa al codice
    // dopo quelli appena sincronizzati (alzata, muro e difese collegati sono già a posto)
    let k = ultimo + 1;
    while (k < rows.length && !isCodeRow(rows[k])) k++;
    if (IMP.f12Prossimo && k < rows.length) selectRow(k);
    else selectRow(R.selRow, false, false);       // il video resta dove hai premuto F12
  } else if (R.P.rally.length) {
    const ra = R.P.rally, ult = ra.length - 1;
    const fatti = tempiCollegati(ra, ult, tv).map(([j, t]) => {
      ra[j].time = t;
      if (j === ult) ra[j].tv = tv; else delete ra[j].tv;      // il tempo esatto serve all'alzata automatica
      return `${ra[j].skill} ${fmtT(t)}`;
    });
    render(); toast("Timecode nell'azione in corso: " + fatti.join(" · "));
  }
}
/* timecode delle righe che non sono codici dei fondamentali (l'utente 2026-11-23, sullo screenshot del punto
 * "Punto CUS UNICAL CS 10-8 12:53" e della rotazione "az1 12:53": "questi timecode devono essere modificabili").
 * insieme = anche le righe automatiche subito dopo (rotazione, palleggiatore, time-out…) che avevano lo stesso timecode. */
function righeAutoCollegate(i) {
  const rows = R.P.rows, out = [i], t0 = rows[i].f[12];
  for (let k = i + 1; k < rows.length && !RE_CODE.test(rows[k].code) && !/^[*a]p\d|^\*\*\d/.test(rows[k].code); k++) {
    if (rows[k].f[12] !== t0) break;
    out.push(k);
  }
  return out;
}
function tempoRigaAuto(i, t, insieme) {
  const righe = insieme ? righeAutoCollegate(i) : [i];
  for (const k of righe) R.P.rows[k].f[12] = String(Math.max(0, Math.floor(t)));
  return righe.length;
}
function leggiTempo(s) {
  s = String(s).trim().replace(",", ".");
  if (!s) return null;
  if (/^\d+(\.\d+)?$/.test(s)) return Math.floor(Number(s));
  const p = s.split(":").map(Number);
  if (p.some((x) => !Number.isFinite(x) || x < 0) || p.length > 3) return null;
  return Math.floor(p.reduce((a, x) => a * 60 + x, 0));
}
function modificaTempo(i) {
  const row = R.P.rows[i];
  const pt = /^([*a])p(\d+):(\d+)/.exec(row.code);
  const nome = pt ? `Punto ${(R.dati.squadre[pt[1]] || {}).nome || ""} ${+pt[2]}–${+pt[3]}`
    : /^[*a]z\d/.test(row.code) ? `Rotazione ${row.code}` : /\$\$&/.test(row.code) ? `Codice automatico ${row.code}`
    : /^[*a]T/.test(row.code) ? `Time-out ${row.code}` : /^\*\*\d/.test(row.code) ? `Fine set ${row.code}` : row.code;
  const ha = row.f[12] !== "" && row.f[12] !== undefined;
  const coll = righeAutoCollegate(i).slice(1);
  const vid = R.dati.video_ok || recQui();
  // rotazione corretta a mano (non quella automatica dopo il punto né quella del nuovo palleggiatore): si può eliminare
  const prec = R.P.rows[i - 1];
  const zMano = /^[*a]z\d$/.test(row.code) && prec && !(RE_PUNTO.test(prec.code) && prec.code[0] === row.code[0])
    && !new RegExp(`^\\${row.code[0]}P\\d+$`).test(prec.code);
  dialog(`<h2>Timecode</h2>
    <p class="note"><b>${esc(nome)}</b>${row.f[7] ? ` · orario ${esc(row.f[7])}` : ""}</p>
    <div class="form" style="grid-template-columns:1fr"><label>Timecode del video (m:ss, h:mm:ss o secondi)
      <span style="display:flex;gap:8px;align-items:center"><button id="mt-meno">−1 s</button>
        <input type="text" id="mt-t" value="${ha ? fmtT(Number(row.f[12])) : ""}" placeholder="nessun timecode" style="flex:1;text-align:center">
        <button id="mt-piu">+1 s</button></span></label></div>
    <div class="row-actions" style="margin-top:0">${vid ? `<button id="mt-f12">Timecode dal video (F12)</button><button id="mt-vai" ${ha ? "" : "disabled"}>Vai al timecode</button>` : ""}</div>
    ${coll.length ? `<label class="small" style="display:flex;gap:8px;align-items:center;margin-top:8px"><input type="checkbox" id="mt-ins" checked>
      Applica anche alle righe automatiche seguenti con lo stesso timecode: ${coll.map((k) => esc(R.P.rows[k].code)).join(" · ")}</label>` : ""}
    <div class="row-actions">${zMano ? `<button id="mt-del" style="color:var(--bad)">Elimina la rotazione</button>` : ""}
      ${/^\*\*\d/.test(row.code) ? "" : `<button id="mt-evt">＋ Punto o time-out dopo…</button>`}
      <div class="grow"></div><button onclick="chiudiDialog()">Annulla</button><button class="primary" id="mt-ok">Salva</button></div>`);
  if ($("#mt-evt")) $("#mt-evt").onclick = () => { chiudiDialog(); inserisciEvento(i); };
  if (zMano) $("#mt-del").onclick = () => {
    chiudiDialog();
    const set = Number(row.f[8]), chiave = row.f.join(";");
    modificaPunti(set, "Rotazione eliminata", `Rotazione corretta a mano <code class="cod">${esc(row.code)}</code> eliminata.`, (righe) => {
      const k = righe.findIndex((x) => x.f.join(";") === chiave);
      if (k < 0) throw new Error("Riga della rotazione non trovata");
      righe.splice(k, 1);
    });
  };
  const inp = $("#mt-t");
  const sposta = (d) => { const t = leggiTempo(inp.value); inp.value = fmtT(Math.max(0, (t ?? Math.floor(tVideo())) + d)); };
  $("#mt-meno").onclick = () => sposta(-1);
  $("#mt-piu").onclick = () => sposta(1);
  if ($("#mt-f12")) $("#mt-f12").onclick = () => { inp.value = fmtT(Math.floor(tVideo())); };
  if ($("#mt-vai")) $("#mt-vai").onclick = () => { const t = leggiTempo(inp.value); if (t !== null) vaiAlCodice(t); };
  const ok = () => {
    const t = leggiTempo(inp.value);
    if (t === null) return toast("Timecode non valido", true);
    const n = tempoRigaAuto(i, t, !!($("#mt-ins") && $("#mt-ins").checked));
    chiudiDialog(); R.dirty = true; render(); salva(true); selectRow(i, false, false);
    toast(`Timecode ${fmtT(t)} su ${n} ${n === 1 ? "riga" : "righe"}`);
  };
  $("#mt-ok").onclick = ok;
  inp.onkeydown = (e) => { if (e.key === "Enter") { e.preventDefault(); ok(); } };
  setTimeout(() => { inp.focus(); inp.select(); }, 0);
}
/* ================= punti, time-out e rotazioni a mano (l'utente 2026-12-04: "mi devi dare la possibilità di
 * cambiare qualsiasi cosa dentro la rilevazione, non solo i cambi o i fondamentali, ma un cartellino o ad esempio
 * un fine punto o un tempo"). Il punto si riassegna, si elimina o si aggiunge dopo un codice; il set si ricalcola. */
const RE_PUNTO = /^([*a])p(\d+):(\d+)/;
const altraSq = (t) => (t === "*" ? "a" : "*");
const nomeSq = (t) => (R.dati.squadre[t] || {}).nome || (t === "*" ? "Casa" : "Ospite");
const padN = (n) => String(n).padStart(2, "0");
const copiaRighe = () => R.P.rows.map((r) => ({ code: r.code, f: [...r.f] }));
/* le righe z scritte dal programma subito dopo un punto (rotazione al cambio palla): si rifanno nel ricalcolo */
function togliZAuto(rows, set) {
  return rows.filter((r, i) => !(Number(r.f[8]) === set && /^[*a]z\d$/.test(r.code) && i > 0
    && RE_PUNTO.test(rows[i - 1].code) && rows[i - 1].code[0] === r.code[0]));
}
/* Ricalcolo di un set dalle righe di punto: punteggi, rotazione al cambio palla (righe z), formazione in campo
 * (campi 14-25) e posizione dei palleggiatori (campi 9-10) di ogni riga; per gli scambi con la riga di punto
 * segnata _rifai anche le righe $$& e i segni p/s del campo 1. I codici dei fondamentali non cambiano.
 * Le righe z automatiche vanno tolte prima (togliZAuto). Errore se il set finirebbe in un altro punto. */
function ricalcolaSetPunti(rows, set) {
  const target = (R.P.o.punteggio || [25, 15])[set >= 5 ? 1 : 0];
  const nel = rows.filter((r) => Number(r.f[8]) === set);
  const lineup = {}, setter = {}, shown = {};
  for (const r of nel.filter((x) => /LUp$/.test(x.code))) {
    const m = /^([*a])([Pz])(\d+)/.exec(r.code);
    if (m[2] === "P") {
      setter[m[1]] = Number(m[3]);
      if (m[1] === "*") { lineup["*"] = r.f.slice(14, 20).map(Number); lineup.a = r.f.slice(20, 26).map(Number); }
    } else shown[m[1]] = m[3];
  }
  if (!lineup["*"] || lineup["*"].some((x) => !x) || lineup.a.some((x) => !x)) throw new Error(`Set ${set}: formazioni di inizio set non trovate`);
  const pos = (t) => lineup[t].indexOf(setter[t]) + 1;
  // chi batte per primo: la prima battuta del set, se no dalla rotazione dopo il primo punto
  let serving = null;
  for (let k = 0; k < nel.length && !serving; k++) {
    const r = nel[k];
    if (/^[*a]\d\dS/.test(r.code)) serving = r.code[0];
    else if (RE_PUNTO.test(r.code)) {
      const z = nel[k + 1];
      serving = z && /^[*a]z\d$/.test(z.code) && z.code[0] === r.code[0] ? altraSq(r.code[0]) : r.code[0];
    }
  }
  serving = serving || "*";
  const fine = rows.some((r) => r.code === `**${set}set`);
  const ultimoPunto = [...nel].reverse().find((r) => RE_PUNTO.test(r.code));
  const avvisi = [];
  let server = serving, finito = null;
  const score = { "*": 0, a: 0 }, out = [], buf = [];
  const fissa = (r) => {
    if (r.f[14] !== "" && r.f[14] !== undefined) for (let j = 0; j < 6; j++) { r.f[14 + j] = String(lineup["*"][j]); r.f[20 + j] = String(lineup.a[j]); }
    r.f[9] = String(shown["*"] ?? ""); r.f[10] = String(shown.a ?? "");
  };
  const flush = () => { out.push(...buf); buf.length = 0; };
  for (const r of rows) {
    // fuori dal set, inizio set, e la riga di fine del set prima (ha già il numero del set seguente nel campo 8)
    if (Number(r.f[8]) !== set || /LUp$/.test(r.code) || /^\*\*\d+set/.test(r.code)) { flush(); out.push(r); continue; }
    let m;
    if ((m = RE_PUNTO.exec(r.code))) {
      const w = m[1], l = altraSq(w);
      if (finito && !avvisi.length) avvisi.push(`Con questa modifica il set ${set} risulterebbe già finito sul ${finito}, ma dopo ci sono altri punti.`);
      if (r._rifai) {
        // scambio da rifare: via le $$& vecchie, segni p/s e $$& come alla chiusura del punto dal vivo
        for (let k = buf.length - 1; k >= 0; k--) if (/^[*a]\$\$&/.test(buf[k].code)) buf.splice(k, 1);
        const cod = buf.filter((x) => /^[*a]\d\d[SREABDF]/.test(x.code));
        const esito = w === server ? "p" : "s", segnati = { [w]: false, [l]: false };
        let haW = false, haL = false;
        for (const x of cod) {
          x.f[1] = "";
          const c = ScoutEngine.parseNormalized(x.code);
          const vince = c.team === w && c.eval === "#" && "SAB".includes(c.skill);
          const perde = c.team === l && (c.eval === "=" || (c.eval === "/" && "AB".includes(c.skill)));
          if (vince) haW = true;
          if (perde) haL = true;
          if ((vince || perde) && !segnati[c.team]) { segnati[c.team] = true; x.f[1] = esito; }
        }
        const rif = cod[cod.length - 1] || r;
        for (const [t, ev, ha] of [[w, "#", haW], [l, "=", haL]]) {
          if (ha) continue;
          const f = [...rif.f];
          f[0] = `${t}$$&H${ev}`; f[1] = esito; f[2] = ""; f[3] = ""; f[4] = ""; f[5] = ""; f[6] = "";
          const x = { code: f[0], f };
          fissa(x); buf.push(x);
        }
        delete r._rifai;
      }
      score[w]++;
      r.code = r.f[0] = `${w}p${padN(score["*"])}:${padN(score.a)}`;
      fissa(r); flush(); out.push(r);
      const over = score[w] >= target && score[w] - score[l] >= 2;
      // nessuna rotazione solo dopo l'ultimo punto di un set chiuso (come alla fine del set dal vivo)
      const chiude = r === ultimoPunto && (fine || over);
      if (w !== serving && !chiude) {
        const L = lineup[w]; lineup[w] = [...L.slice(1), L[0]];
        shown[w] = String(pos(w));
        const f = [...r.f]; f[0] = `${w}z${pos(w)}`; f[1] = ""; f[2] = "";
        const z = { code: f[0], f }; fissa(z); out.push(z);
      }
      serving = server = w;
      if (over && !finito) finito = `${score["*"]}-${score.a}`;
      continue;
    }
    if ((m = /^([*a])c(\d+):(\d+)/.exec(r.code))) {
      const t = m[1], o = Number(m[2]), n = Number(m[3]), j = lineup[t].indexOf(o);
      if (j < 0) throw new Error(`Set ${set}, cambio ${o}→${n}: il ${o} non risulterebbe in campo`);
      lineup[t][j] = n;
      if (setter[t] === o) setter[t] = n;
    } else if ((m = /^([*a])P(\d+)$/.exec(r.code))) setter[m[1]] = Number(m[2]);
    else if ((m = /^([*a])z(\d)$/.exec(r.code))) {
      const t = m[1], prec = buf[buf.length - 1] || out[out.length - 1];
      if (prec && new RegExp(`^\\${t}P\\d+$`).test(prec.code)) {          // posizione del nuovo palleggiatore
        r.code = r.f[0] = `${t}z${pos(t)}`;
      } else if (lineup[t].includes(setter[t])) {                         // rotazione corretta a mano
        for (let k = 0; k < 6 && pos(t) !== Number(m[2]); k++) { const L = lineup[t]; lineup[t] = [...L.slice(1), L[0]]; }
      }
      shown[t] = String(Number(/z(\d)/.exec(r.code)[1]));
    }
    fissa(r); buf.push(r);
  }
  flush();
  const chiuso = score["*"] !== score.a && Math.max(score["*"], score.a) >= target && Math.abs(score["*"] - score.a) >= 2;
  if (fine && !chiuso) avvisi.push(`Il set ${set} resta chiuso nel file ma il punteggio finale ${score["*"]}-${score.a} non è un punteggio di fine set.`);
  if (!fine && finito) avvisi.push(`Il set ${set} risulterebbe finito sul ${finito}.`);
  return { rows: out, score, avvisi };
}
/* applica una modifica ai punti di un set: mod(righe) cambia la copia (dopo togliZAuto); poi conferma e salva */
async function modificaPunti(set, titolo, descr, mod) {
  let prima, dopo;
  try {
    const base = togliZAuto(copiaRighe(), set);
    prima = ricalcolaSetPunti(base.map((r) => ({ code: r.code, f: [...r.f] })), set);
    const righe = togliZAuto(copiaRighe(), set);
    mod(righe);
    dopo = ricalcolaSetPunti(righe, set);
  } catch (e) { return toast(e.message, true); }
  const orig = new Set(R.P.rows.map((r) => r.f.join(";")));
  const giaDiverse = prima.rows.filter((r) => Number(r.f[8]) === set && !orig.has(r.f.join(";"))).length;
  const cambiate = dopo.rows.filter((r) => Number(r.f[8]) === set && !orig.has(r.f.join(";"))).length;
  const testo = `${descr}<br>Set ${set}: punteggio finale ${prima.score["*"]}-${prima.score.a} → <b>${dopo.score["*"]}-${dopo.score.a}</b>. `
    + `Si ricalcolano punteggi, rotazioni e formazioni in campo delle righe seguenti del set (${cambiate} righe cambiate); i codici dei fondamentali restano invariati.`
    + dopo.avvisi.map((a) => `<br><span style="color:var(--warn)">${esc(a)}</span>`).join("")
    + (giaDiverse ? `<br><span style="color:var(--warn)">Attenzione: ${giaDiverse} righe del set non corrispondevano già al ricalcolo (correzioni a mano di rotazioni o formazioni) e vengono riallineate.</span>` : "");
  if (!(await scelta(titolo, testo, [{ t: "Applica", v: 1, primaria: true }]))) return;
  const rally = R.P.rally;
  R.P.riprendi(dopo.rows.map((r) => r.f));
  if (set === R.P.set) R.P.rally = rally;
  R.selRow = null; R.dirty = true; render(); salva(true);
  toast(`${titolo}: set ${set} ${dopo.score["*"]}-${dopo.score.a}`);
}
function codiciScambio(i) {
  const rows = R.P.rows, out = [];
  for (let k = i - 1; k >= 0 && !RE_PUNTO.test(rows[k].code) && !/LUp$/.test(rows[k].code) && rows[k].f[8] === rows[i].f[8]; k--)
    if (/^[*a]\d\d[SREABDF]/.test(rows[k].code)) out.unshift(rows[k].code.replace(/~+$/, ""));
  return out;
}
function modificaPunto(i) {
  const r = R.P.rows[i], m = RE_PUNTO.exec(r.code), w = m[1], set = Number(r.f[8]);
  const cod = codiciScambio(i);
  dialog(`<h2>Punto ${esc(nomeSq(w))} ${+m[2]}–${+m[3]}</h2>
    <p class="note">Set ${set}${r.f[12] !== "" && r.f[12] !== undefined ? " · timecode " + fmtT(Number(r.f[12])) : ""}${r.f[7] ? " · orario " + esc(r.f[7]) : ""}</p>
    <p class="small">Codici dello scambio: ${cod.length ? cod.map((c) => `<code class="cod">${esc(c)}</code>`).join(" ") : "nessuno"}</p>
    <div class="row-actions" style="flex-wrap:wrap">
      <button id="pt-sw">Assegna il punto a ${esc(nomeSq(altraSq(w)))}</button>
      <button id="pt-del" style="color:var(--bad)">Elimina il punto</button>
      <button id="pt-t">Timecode…</button>
      <button id="pt-evt">＋ Punto o time-out dopo…</button>
      <div class="grow"></div><button onclick="chiudiDialog()">Chiudi</button></div>
    <p class="small">Eliminando il punto i codici dello scambio passano allo scambio seguente. Per un punto dimenticato: selezionare l'ultimo codice dello scambio e «＋ Punto o time-out dopo…».</p>`);
  const segna = (righe) => { const k = righe.findIndex((x) => x.f.join(";") === r.f.join(";")); if (k < 0) throw new Error("Riga del punto non trovata"); return k; };
  $("#pt-t").onclick = () => modificaTempo(i);
  $("#pt-evt").onclick = () => { chiudiDialog(); inserisciEvento(i); };
  $("#pt-sw").onclick = () => { chiudiDialog(); modificaPunti(set, "Punto riassegnato",
    `Punto ${+m[2]}–${+m[3]} assegnato a <b>${esc(nomeSq(altraSq(w)))}</b> invece che a ${esc(nomeSq(w))}.`,
    (righe) => { const k = segna(righe); righe[k].code = righe[k].f[0] = altraSq(w) + righe[k].code.slice(1); righe[k]._rifai = true; }); };
  $("#pt-del").onclick = () => { chiudiDialog(); modificaPunti(set, "Punto eliminato",
    `Punto ${esc(nomeSq(w))} ${+m[2]}–${+m[3]} eliminato${cod.length ? `: i ${cod.length} codici dello scambio passano allo scambio seguente` : ""}.`,
    (righe) => {
      const k = segna(righe);
      righe.splice(k, 1);
      const nx = righe.findIndex((x, j) => j >= k && RE_PUNTO.test(x.code) && Number(x.f[8]) === set);
      if (nx >= 0) righe[nx]._rifai = true;
      else for (let j = k - 1; j >= 0 && !RE_PUNTO.test(righe[j].code) && !/LUp$/.test(righe[j].code); j--)   // ultimo punto del set in corso
        if (/^[*a]\$\$&/.test(righe[j].code)) righe.splice(j, 1);
    }); };
}
function modificaTimeout(i) {
  const r = R.P.rows[i], t = r.code[0];
  dialog(`<h2>Time-out ${esc(nomeSq(t))}</h2>
    <p class="note">Set ${esc(r.f[8])}${r.f[12] !== "" && r.f[12] !== undefined ? " · timecode " + fmtT(Number(r.f[12])) : ""}${r.f[7] ? " · orario " + esc(r.f[7]) : ""}</p>
    <div class="row-actions" style="flex-wrap:wrap">
      <button id="to-sw">Assegna a ${esc(nomeSq(altraSq(t)))}</button>
      <button id="to-del" style="color:var(--bad)">Elimina il time-out</button>
      <button id="to-t">Timecode…</button>
      <div class="grow"></div><button onclick="chiudiDialog()">Chiudi</button></div>`);
  const fatto = (msg) => {
    const rally = R.P.rally, set = Number(r.f[8]);
    chiudiDialog(); R.P.riprendi(R.P.rows.map((x) => x.f)); if (set === R.P.set) R.P.rally = rally;
    R.dirty = true; render(); salva(true); toast(msg);
  };
  $("#to-t").onclick = () => modificaTempo(i);
  $("#to-sw").onclick = () => { r.code = r.f[0] = `${altraSq(t)}T`; fatto(`Time-out assegnato a ${nomeSq(altraSq(t))}`); };
  $("#to-del").onclick = () => { R.P.rows.splice(i, 1); fatto(`Time-out ${nomeSq(t)} eliminato`); };
}
/* punto o time-out dimenticati: dopo la riga selezionata */
async function inserisciEvento(i) {
  const r = R.P.rows[i];
  if (!r) return toast("Nessuna riga selezionata", true);
  const set = Number(r.f[8]);
  if (/^\*\*\d+set/.test(r.code)) return toast("Selezionare una riga dentro il set", true);
  const v = await scelta("Inserisci dopo la riga selezionata",
    `Dopo <code class="cod">${esc(r.code.replace(/~+$/, ""))}</code> (set ${set}${r.f[12] !== "" && r.f[12] !== undefined ? ", " + fmtT(Number(r.f[12])) : ""}). `
    + `Un punto chiude lo scambio con i codici fino a questa riga; i codici seguenti passano allo scambio dopo.`,
    [{ t: `Punto ${nomeSq("*")}`, v: "p*" }, { t: `Punto ${nomeSq("a")}`, v: "pa" },
     { t: `Time-out ${nomeSq("*")}`, v: "T*" }, { t: `Time-out ${nomeSq("a")}`, v: "Ta" }]);
  if (!v) return;
  const nuova = (code) => { const f = [...r.f]; f[0] = code; f[1] = ""; f[2] = ""; f[3] = ""; f[4] = ""; f[5] = ""; f[6] = ""; return { code, f }; };
  if (v[0] === "T") {
    const rally = R.P.rally;
    R.P.rows.splice(i + 1, 0, nuova(`${v[1]}T`));
    R.P.riprendi(R.P.rows.map((x) => x.f)); if (set === R.P.set) R.P.rally = rally;
    R.dirty = true; render(); salva(true); selectRow(i + 1, true, false);
    return toast(`Time-out ${nomeSq(v[1])} inserito`);
  }
  const t = v[1], chiave = r.f.join(";");
  modificaPunti(set, "Punto inserito", `Punto <b>${esc(nomeSq(t))}</b> inserito dopo <code class="cod">${esc(r.code.replace(/~+$/, ""))}</code>.`, (righe) => {
    const k = righe.findIndex((x) => x.f.join(";") === chiave);
    if (k < 0) throw new Error("Riga selezionata non trovata");
    const k2 = k;        // dopo una riga di punto la z automatica è già tolta: il punto nuovo va subito dopo
    const p = nuova(`${t}p00:00`); p._rifai = true;
    righe.splice(k2 + 1, 0, p);
    const nx = righe.findIndex((x, j) => j > k2 + 1 && RE_PUNTO.test(x.code) && Number(x.f[8]) === set);
    if (nx >= 0) righe[nx]._rifai = true;
  });
}
function elimina(i) {
  const r = R.P.rows[i];
  if (r && RE_PUNTO.test(r.code)) return modificaPunto(i);
  if (r && /^[*a]T$/.test(r.code)) return modificaTimeout(i);
  if (r && /^[*a]z\d$/.test(r.code)) return modificaTempo(i);                                 // rotazione a mano: "Elimina"
  if (r && (/^[*a]c\d+:\d+/.test(r.code) || leggiCartellino(r.code))) return modifica(i);   // finestra con "Elimina"
  if (!r || !isCodeRow(r)) return toast("Eliminazione consentita solo per i codici (non punti, rotazioni o cambi)", true);
  // conferma nella pagina (non la finestrella del browser): Invio toglie, Esc lascia stare
  const c = ScoutEngine.parseNormalized(r.code);
  const g = ((R.dati.squadre[c.team] || {}).giocatori || []).find((x) => x.numero === c.player);
  dialog(`<h2>Eliminare il codice?</h2>
    <p style="margin:6px 0 4px"><code class="cod" style="font-size:18px">${esc(r.code.replace(/~+$/, ""))}</code></p>
    <p class="small">${esc(SKN[c.skill] || "")}${g ? " · " + esc(g.cognome) : ""}${r.f[12] !== "" && r.f[12] !== undefined ? " · " + fmtT(Number(r.f[12])) : ""}</p>
    <div class="row-actions"><div class="grow"></div><button id="del-no">Annulla <kbd>Esc</kbd></button>
      <button class="primary" id="del-ok" style="background:var(--bad);color:#2b0000">Elimina <kbd>Invio</kbd></button></div>`);
  $("#dlg-card").style.maxWidth = "440px";
  const chiudi = () => { document.removeEventListener("keydown", tasti, true); $("#dlg-card").style.maxWidth = "860px"; chiudiDialog(); };
  const togli = () => {
    chiudi();
    R.P.rows.splice(i, 1);
    // resta selezionato il codice dopo (o quello prima), così con Canc si tolgono più codici di fila
    let k = Math.min(i, R.P.rows.length - 1);
    while (k >= 0 && !isCodeRow(R.P.rows[k])) k--;
    R.selRow = k >= 0 ? k : null; R.dirty = true; render(); if (R.selRow !== null) selectRow(R.selRow); salva(true);
    toast("Eliminato " + r.code.replace(/~+$/, ""));
    if (R.asg) { R.asg.storia = []; asgSeguente(i - 1, 1); }
  };
  const tasti = (e) => {
    if (e.key === "Enter") { e.preventDefault(); e.stopPropagation(); togli(); }
    else if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); chiudi(); }
  };
  document.addEventListener("keydown", tasti, true);
  $("#del-ok").onclick = togli; $("#del-no").onclick = chiudi;
  $("#del-ok").focus();
}
/* Ins (o "Inserisci un codice dopo"): il quadro passa in modalità inserimento. Si scrive come sempre,
 * con i tasti del layout, le combinazioni e i codici composti; Invio mette i codici nell'elenco dopo
 * il codice scelto, Esc torna alla rilevazione normale. */
function inserisci(dopo) {
  const rows = R.P.rows;
  if (dopo === null || dopo === undefined || dopo < 0) dopo = rows.length - 1;
  asgFine();
  if (input.value === R.proposta && R.attesaS) pulisci();    // il numero del battitore proposto non serve qui
  R.ins = { dopo };
  const r = rows[dopo];
  $("#ins-bar").innerHTML = `<span>Inserisci dopo</span><code>${esc(r ? r.code.replace(/~+$/, "") : "inizio")}</code>`
    + `<span><kbd>Invio</kbd> inserisce · <kbd>Esc</kbd> annulla</span><button class="ghost" id="ins-x">Annulla</button>`;
  $("#ins-bar").classList.remove("hidden");
  input.classList.add("ins"); input.dataset.ph = input.placeholder; input.placeholder = "codice da inserire, es. a9AT#X5 o 7D+";
  $("#ins-x").onclick = () => { fineInserisci(); input.focus(); };
  input.focus();
  anteprima();
}
function fineInserisci() {
  if (!R.ins) return;
  R.ins = null;
  $("#ins-bar").classList.add("hidden");
  input.classList.remove("ins"); if (input.dataset.ph) input.placeholder = input.dataset.ph;
  pulisci();
  if (R.P && R.P.inSet && !R.P.rally.length) prefillServe();
}
/* chiamata da conferma() quando il quadro è in modalità inserimento.
 * Tempo del codice nuovo: quello del codice selezionato (dopo cui si inserisce), oppure — se è collegato —
 * con le stesse regole di F12: ricezione = battuta, muro e difese = attacco, alzata = attacco − 1
 * (nel file i secondi sono interi, quindi il mezzo secondo diventa un secondo). */
function tempoInserito(c, prima, dopo, tSel) {
  const sk = (r) => (r && /^[*a]\d\d[SREABDF]/.test(r.code) ? r.code[3] : null);
  const t = (r) => (r && r.f[12] !== "" && r.f[12] !== undefined ? Number(r.f[12]) : null);
  if (c.skill === "R" && sk(prima[prima.length - 1]) === "S") return t(prima[prima.length - 1]) ?? tSel;
  if (c.skill === "S" && sk(dopo) === "R") return t(dopo) ?? tSel;
  if (c.skill === "B" || c.skill === "D") {
    let k = prima.length - 1;
    while (k >= 0 && (sk(prima[k]) === "B" || sk(prima[k]) === "D")) k--;
    if (k >= 0 && sk(prima[k]) === "A") return t(prima[k]) ?? tSel;
  }
  if (c.skill === "E" && sk(dopo) === "A" && t(dopo) !== null) return Math.max(0, Math.floor(t(dopo) - (Number(IMP.alzataAnticipo) || 0)));
  return tSel;
}
function inserisciDalQuadro(txt) {
  const dopo = R.ins.dopo, rows = R.P.rows;
  const base = rows[dopo] || rows[rows.length - 1];
  const tBase = base && base.f[12] !== "" && base.f[12] !== undefined ? Number(base.f[12])
    : R.dati.video_ok ? Math.floor(video.currentTime) : null;          // il codice cliccato non ha tempo: quello del video
  const prima = rows.slice(Math.max(0, dopo - 8), dopo + 1), succ = rows[dopo + 1];
  const nuove = [];
  let palleggio = false;
  try {
    txt.split(/\s+/).forEach((tok) => {
      /* cambio di palleggiatore (l'utente 2026-10-18: "qui devo mettere àP27"): riga P e la sua posizione z,
       * poi si ricalcola la posizione del palleggiatore nel resto del set */
      const mp = /^(a?)P(\d+)$/.exec(tok);
      if (mp) {
        const t = mp[1] ? "a" : "*", n = Number(mp[2]), o = t === "*" ? 14 : 20;
        const f = base ? [...base.f] : new Array(26).fill("");
        if (!f.slice(o, o + 6).map(Number).includes(n)) throw new Error(`il ${n} non risulta in campo in quel momento`);
        for (let j = 1; j <= 6; j++) f[j] = "";
        f[0] = `${t}P${n}`;
        const z = [...f]; z[0] = `${t}z1`;
        nuove.push({ code: f[0], f }, { code: z[0], f: z });
        palleggio = true;
        return;
      }
      for (const c of R.P.parseToken(tok)) {
        if (c.call) { c.team = c.team || base?.code[0] || "*"; c.player = R.P.setter[c.team] ?? 0; }
        const f = base ? [...base.f] : new Array(26).fill("");
        if (!c.type) c.type = R.P.o.default.type;
        if (!c.eval) c.eval = R.P.o.default.eval;
        if (c.player === null || c.player === undefined) c.player = 0;
        f[0] = ScoutEngine.toString(c); f[1] = ""; f[2] = ""; f[3] = ""; f[4] = ""; f[5] = ""; f[6] = "";
        const t = IMP.insTempo === "video" && R.dati.video_ok ? Math.floor(video.currentTime) : tempoInserito(c, [...prima, ...nuove], succ, tBase);
        f[12] = t === null || t === undefined ? "" : String(t); f[11] = f[12] === "" ? "" : "1";
        nuove.push({ code: f[0], f });
      }
    });
  } catch (e) { toast("Codice non valido: " + e.message, true); return false; }
  rows.splice(dopo + 1, 0, ...nuove);
  if (palleggio) {
    try { ricalcolaFormazioni(Number(nuove[0].f[8])); }
    catch (e) { rows.splice(dopo + 1, nuove.length); toast(e.message, true); return false; }
  }
  R.dirty = true; fineInserisci(); render(); selectRow(dopo + nuove.length, true); salva(true);
  // dopo l'inserimento il fuoco va all'elenco codici sul codice inserito: le frecce scorrono da lì
  // (richiesta dell'utente 2026-10-25); Esc torna al quadro
  R.vaiElenco = true;
  const fatte = R.P.rows.slice(dopo + 1, dopo + 1 + nuove.length);      // dopo il ricalcolo le righe sono nuove
  toast("Inseriti: " + fatte.map((r) => r.code.slice(0, 6) + (r.f[12] !== "" ? " " + fmtT(Number(r.f[12])) : "")).join(" · "));
  return true;
}
/* Assegnazione rapida dei giocatori 00 (richiesta dell'utente 2026-11-01: "scorrere velocemente tutti i da assegnare"):
 * il quadro passa in modalità assegnazione, numero + Invio scrive il giocatore e porta al 00 seguente, con lo spezzone
 * dell'azione in loop. Cambia solo il campo giocatore del codice. */
const RE_00 = /^[*a]00[SREABDF]/;
const ASG_PRIMA = 0;                            // secondi dello spezzone prima del timecode del codice
// durata dello spezzone, regolabile dalla barra e ricordata su questo PC (l'utente: "5 s sono pochi")
function asgDurata() {
  const v = Number(store.get("scout.asgDurata", 8));
  return v >= 3 && v <= 30 ? v : 8;
}
function asgCambiaDurata(d) {
  const v = Math.min(30, Math.max(3, asgDurata() + d));
  store.set("scout.asgDurata", v);
  if (R.asg.fin !== null) R.asg.fin = R.asg.ini + ASG_PRIMA + v;
  asgBar();
  input.focus({ preventScroll: true });
}
function asgElenco() { return R.P.rows.reduce((l, r, i) => { if (RE_00.test(r.code)) l.push(i); return l; }, []); }
function asgAvvia() {
  if (!R.P || R.asg) return;
  if (R.ins) return toast("Inserimento in corso: Invio inserisce, Esc annulla", true);
  if (input.value.trim() && !(R.attesaS && input.value === R.proposta)) return toast("Quadro non vuoto: confermare o cancellare il testo prima dell'assegnazione", true);
  const l = asgElenco();
  if (!l.length) return toast("Nessun giocatore da assegnare");
  pulisci();
  if (cercaAttiva()) { togliRicerca(); render(); }
  R.asg = { i: l[0], storia: [], ini: null, fin: null };
  input.classList.add("ins"); input.dataset.ph = input.placeholder; input.placeholder = "numero di maglia";
  $("#ins-bar").classList.remove("hidden");
  asgVai(l[0]);
}
function asgFine() {
  if (!R.asg) return;
  if (R.asg.ini !== null) video.pause();
  R.asg = null;
  $("#ins-bar").classList.add("hidden");
  input.classList.remove("ins"); if (input.dataset.ph) input.placeholder = input.dataset.ph;
  pulisci();
  if (R.P && R.P.inSet && !R.P.rally.length) prefillServe();
  if (R.asgRidisegna) { R.asgRidisegna = false; render(); }
  input.focus();
}
function asgVai(i) {
  R.asg.i = i; R.asg.sq = R.P.rows[i].code[0];            // squadra a cui si assegna: di partenza quella del codice
  input.value = ""; R.tokTimes = []; R.tokTv = []; R.tokOra = []; R.lastTokens = 0;
  selectRow(i, false, false); evidenzia(i);
  // le altezze delle righe fuori vista sono stime (content-visibility): se a impaginazione finita è scivolata, si rimette
  setTimeout(() => { const el = R.asg && R.asg.i === i ? $(`#codes .r[data-i="${i}"]`) : null; if (el) portaInVista(el); }, 500);
  asgBar(); asgAnteprima(); asgVideo();
  input.focus({ preventScroll: true });
}
function asgVideo() {
  const t = R.P.rows[R.asg.i].f[12];
  if (!R.dati.video_ok || t === "" || t === undefined) { R.asg.ini = R.asg.fin = null; return; }
  R.asg.ini = Math.max(0, Number(t) - ASG_PRIMA); R.asg.fin = Number(t) + asgDurata();
  video.currentTime = R.asg.ini;
  const p = video.play(); if (p) p.catch(() => {});
}
// fine dello spezzone: si riparte. Solo se ci arriva da solo: un salto più avanti fatto con i tasti del video resta lì
video.addEventListener("timeupdate", () => {
  if (!R.asg || R.asg.fin === null || video.paused) return;
  if (video.currentTime >= R.asg.fin && video.currentTime < R.asg.fin + 1.2) video.currentTime = R.asg.ini;
});
/* difensore proposto per specializzazione, dalla zona di arrivo del codice o dell'attacco avversario prima */
function asgProposta(i) {
  const rows = R.P.rows, d = rows[i], c = ScoutEngine.parseNormalized(d.code);
  if (c.skill !== "D" && c.skill !== "B") return 0;
  const sk = (r) => (r && /^[*a]\d\d[SREABDF]/.test(r.code) ? r.code[3] : null);
  let k = i - 1;
  while (sk(rows[k]) === "B" || sk(rows[k]) === "D") k--;
  const att = sk(rows[k]) === "A" ? ScoutEngine.parseNormalized(rows[k].code) : null;
  if (att && att.team === c.team) return 0;     // copertura: nessuna zona da cui ricavarlo
  const zona = c.end || (att && att.end);
  if (!zona) return 0;
  let s = i;
  while (s > 0 && isCodeRow(rows[s - 1]) && sk(rows[s]) !== "S") s--;
  const t = c.team, base = t === "*" ? 14 : 20;
  const lineup = [0, 1, 2, 3, 4, 5].map((j) => Number(d.f[base + j]) || 0);
  return ScoutEngine.difensore(zona, lineup, d.f[t === "*" ? 9 : 10], R.P.ruoli(t),
    ScoutEngine.liberoInUso(rows, t, d.f[8], R.P.liberi(t)), sk(rows[s]) === "S" && rows[s].code[0] === t) || 0;
}
function asgBar() {
  const A = R.asg, rows = R.P.rows, r = rows[A.i], c = ScoutEngine.parseNormalized(r.code);
  const sq = A.sq || c.team, cambia = sq !== c.team;
  const rosa = (R.dati.squadre[sq] || {}).giocatori || [];
  const cogn = (n) => (rosa.find((g) => g.numero === n) || {}).cognome || "";
  const base = sq === "*" ? 14 : 20, prop = cambia ? 0 : asgProposta(A.i);
  A.prop = prop;
  // in campo in quel momento e liberi, in ordine di numero
  const voci = [1, 2, 3, 4, 5, 6].map((p) => [Number(r.f[base + p - 1]) || 0, "P" + p]).filter(([n]) => n);
  R.P.liberi(sq).forEach((n) => { if (!voci.some(([x]) => x === n)) voci.push([n, "L"]); });
  const nomeSq = (t) => (R.dati.squadre[t] || {}).nome || (t === "*" ? "Casa" : "Ospite");
  voci.sort((a, b) => a[0] - b[0]);
  let k = A.i - 1;
  while (k >= 0 && !isCodeRow(rows[k])) k--;
  const prec = k >= 0 && rows[k].f[8] === r.f[8] ? rows[k].code.replace(/~+$/, "") : "";
  const n = asgElenco().length, u = A.storia[A.storia.length - 1];
  $("#ins-bar").innerHTML = `<div class="asg"><div class="asg-r"><b>Assegnazione giocatore · ${n} da assegnare</b><code>${esc(r.code.replace(/~+$/, ""))}</code>`
    + `<span>${esc(SKN[c.skill] || "")} · set ${esc(r.f[8])}${prec ? ` · dopo <code>${esc(prec)}</code>` : ""}</span>`
    + `<span class="asg-sq" title="Squadra che ha toccato la palla (Tab)">Squadra ${["*", "a"].map((t) => `<button data-sq="${t}" class="${t === sq ? "on" : ""}">${esc(nomeSq(t))}</button>`).join("")}</span>`
    + (cambia ? `<span class="asg-cambio">Squadra del codice: ${esc(nomeSq(c.team))} → ${esc(nomeSq(sq))}</span>` : "")
    + `<span class="asg-dur">Spezzone <button id="asg-dm" title="Spezzone più corto">−</button><b>${asgDurata()} s</b><button id="asg-dp" title="Spezzone più lungo">+</button></span>`
    + `<button class="ghost" id="asg-x">Esci</button></div>`
    + `<div class="asg-g">${voci.map(([g, p]) => `<button class="asg-c${g === prop ? " on" : ""}" data-n="${g}"><i>${p}</i><b>${g}</b>${esc(cogn(g))}</button>`).join("")}</div>`
    + `<div class="asg-r small"><span><kbd>Invio</kbd> ${prop ? `assegna (vuoto: ${prop})` : "assegna"} · <kbd>Tab</kbd> squadra · <kbd>12/</kbd> numero e valutazione · <kbd>7B</kbd> <kbd>7B+</kbd> muro sull'attacco (corregge quello esistente) · <kbd>↓</kbd> <kbd>↑</kbd> altro 00 · <kbd>R</kbd> riproduci · <kbd>Canc</kbd> elimina · <kbd>Esc</kbd> esci</span>`
    + (u ? `<span class="asg-u">Ultimo: <code>${esc(rows[u.i].code.replace(/~+$/, ""))}</code> <kbd>Ctrl+Z</kbd> annulla</span>` : "") + `</div></div>`;
  $("#asg-x").onclick = () => asgFine();
  $("#asg-dm").onclick = () => asgCambiaDurata(-1);
  $("#asg-dp").onclick = () => asgCambiaDurata(1);
  $$("#ins-bar .asg-c").forEach((b) => b.onclick = () => asgAssegna(Number(b.dataset.n)));
  $$("#ins-bar .asg-sq button").forEach((b) => b.onclick = () => asgSquadra(b.dataset.sq));
}
/* Squadra del codice da assegnare (richiesta dell'utente 2026-11-29: dopo un A− con muro + la difesa automatica
 * degli avversari a volte è in realtà una D/ della squadra che ha attaccato): cambia i giocatori proposti, e
 * all'assegnazione il codice passa all'altra squadra. */
function asgSquadra(t) {
  if (!R.asg) return;
  R.asg.sq = t || (R.asg.sq === "*" ? "a" : "*");
  asgBar(); asgAnteprima();
  input.focus({ preventScroll: true });
}
/* Muro dimenticato dal vivo (richiesta dell'utente 2026-11-01): "7B" o "7B+" nel quadro lo inserisce dopo l'attacco
 * dello scambio, prima delle difese, e si resta sullo stesso 00. Misurato su 12 partite (1.002 muri): stesso timecode
 * dell'attacco 86%, stesso tipo 94%, zona di fronte alla partenza dell'attacco 97%; valutazione dalla tabella dei codici
 * composti (A− → B+ 212/214, A/ → B# 190/190, A# → B= 341/353). Il giocatore si scrive: quello di fronte è giusto solo
 * nel 53%. */
const RE_MURO = /^([*a]?)(\d{1,2})?B([=\-/+#!]?)$/i;   // il prefisso della squadra si può scrivere (a7B), non serve
function asgAttacco(i) {
  const rows = R.P.rows, sk = (r) => (r && /^[*a]\d\d[SREABDF]/.test(r.code) ? r.code[3] : null);
  let k = i - 1;
  while (sk(rows[k]) === "B" || sk(rows[k]) === "D") k--;
  if (sk(rows[k]) !== "A") return null;
  let pos = k + 1;
  while (sk(rows[pos]) === "B") pos++;
  const at = ScoutEngine.parseNormalized(rows[k].code);
  return { k, pos, at, squadra: at.team === "*" ? "a" : "*" };
}
function asgMuro(n, ev, pref) {
  const A = R.asg, rows = R.P.rows, q = asgAttacco(A.i);
  if (!q) return toast("Nessun attacco prima di questo codice: muro non inserito", true);
  if (pref && pref.toLowerCase() !== q.squadra) return toast(`Muro non inserito: l'attacco è di ${(R.dati.squadre[q.at.team] || {}).nome || ""}, il muro è della squadra opposta`, true);
  const nome = (R.dati.squadre[q.squadra] || {}).nome || "";
  if (!((R.dati.squadre[q.squadra] || {}).giocatori || []).some((g) => g.numero === n)) return toast(`Il ${n} non è nella rosa di ${nome}`, true);
  // C'è già un muro su quell'attacco: si corregge quello (giocatore, e valutazione se scritta) invece di aggiungerne
  // un secondo (l'utente 2026-11-15: voleva cambiare chi aveva toccato a muro e gliene è stato aggiunto uno in più).
  // Un secondo muro vero sullo stesso attacco si aggiunge con Ins.
  const esist = q.pos - q.k - 1;
  if (esist > 1) return toast("Sull'attacco ci sono già più muri: correggerli con la modifica del codice", true);
  if (esist === 1) {
    const r = rows[q.k + 1], x = ScoutEngine.parseNormalized(r.code), prima = r.code.replace(/~+$/, "");
    A.storia.push({ i: q.k + 1, code: r.code, resta: true });
    x.player = n;
    if (ev) x.eval = ev;
    r.code = r.f[0] = ScoutEngine.toString(x);
    asgRiga(q.k + 1); salva(true);
    asgResta();
    return toast(`Muro corretto: ${prima} → ${r.code.replace(/~+$/, "")}`);
  }
  const c = { ...ScoutEngine.emptyCode(), team: q.squadra, player: n, skill: "B", type: q.at.type,
    eval: ev || R.P.composti.secondFromFirst(0, q.at.eval) || "+", end: MURO_DI_FRONTE[q.at.start] || "" };
  const f = [...rows[q.k].f];
  f[0] = ScoutEngine.toString(c);
  for (let j = 1; j <= 6; j++) f[j] = "";
  rows.splice(q.pos, 0, { code: f[0], f });
  A.storia.forEach((s) => { if (s.i >= q.pos) s.i++; });
  if (A.i >= q.pos) A.i++;
  A.storia.push({ i: q.pos, ins: true });
  // solo la riga nuova nell'elenco, come asgRiga
  R.codiciChiavi = null; R.firmaCodici = null;
  $$("#codes .r[data-i]").forEach((el) => { if (Number(el.dataset.i) >= q.pos) el.dataset.i = Number(el.dataset.i) + 1; });
  const att = $(`#codes .r[data-i="${q.k}"]`), dopo = $(`#codes .r[data-i="${q.pos + 1}"]`);
  if (att && dopo) {
    const el = document.createElement("div"), t = att.querySelector(".t");
    el.className = `r ${q.squadra === "*" ? "home" : "away"}${att.classList.contains("alt") ? " alt" : ""}`;
    el.dataset.i = q.pos; el.title = `${descr(f[0])} — ${f[0]}`;
    el.innerHTML = rigaCodice(rows[q.pos], c) + (t ? t.outerHTML : "");
    dopo.before(el);
    wireCodes();
  }
  R.nRighe = rows.length;
  asgRiga(A.i); salva(true);
  asgResta();
  toast("Muro inserito: " + f[0].replace(/~+$/, ""));
}
// si resta sullo stesso codice, con lo spezzone che continua
function asgResta() {
  input.value = ""; R.tokTimes = []; R.tokTv = []; R.tokOra = []; R.lastTokens = 0;
  selectRow(R.asg.i, false, false); evidenzia(R.asg.i);
  asgBar(); asgAnteprima();
  input.focus({ preventScroll: true });
}
function asgAnteprima() {
  const mu = RE_MURO.exec(input.value.trim());
  if (mu) {
    const q = asgAttacco(R.asg.i);
    if (!q) { $("#preview").innerHTML = `<span class="w">⚠ Nessun attacco prima di questo codice</span>`; return; }
    if (mu[1] && mu[1].toLowerCase() !== q.squadra) { $("#preview").innerHTML = `<span class="w">⚠ L'attacco è di ${esc((R.dati.squadre[q.at.team] || {}).nome || "")}: il muro è della squadra opposta</span>`; return; }
    if (!mu[2]) { $("#preview").innerHTML = `<span class="small">Muro di ${esc((R.dati.squadre[q.squadra] || {}).nome || "")}: numero di maglia obbligatorio (es. 7B)</span>`; return; }
    const n = Number(mu[2]), base = q.squadra === "*" ? 14 : 20, f = R.P.rows[q.k].f;
    const g = ((R.dati.squadre[q.squadra] || {}).giocatori || []).find((x) => x.numero === n);
    const ev = mu[3] || R.P.composti.secondFromFirst(0, q.at.eval) || "+";
    const pos = f.slice(base, base + 6).map(Number).indexOf(n) + 1, esist = q.pos - q.k - 1;
    const vecchio = esist === 1 ? ScoutEngine.parseNormalized(R.P.rows[q.k + 1].code) : null;
    if (esist > 1) { $("#preview").innerHTML = `<span class="w">⚠ Sull'attacco ci sono già più muri: correggerli con la modifica del codice</span>`; return; }
    const evMostra = vecchio && !mu[3] ? vecchio.eval : ev;
    $("#preview").innerHTML = !g ? `<span class="w">⚠ Il ${n} non è nella rosa</span>`
      : (vecchio ? `<span class="small">Muro esistente ${vecchio.player} ${esc(vecchio.eval)} →</span>` : "")
      + `<span class="ch ${[2, 3, 4].includes(pos) ? "" : "warn"}">${vecchio ? "" : "Muro "}${n} ${esc(g.cognome)} ${esc(evMostra)}</span>` + ([2, 3, 4].includes(pos) ? "" : `<span class="w">⚠ non in prima linea in quel momento</span>`);
    return;
  }
  const m = RE_ASG.exec(input.value.trim());
  if (!m) { $("#preview").innerHTML = ""; return; }
  const r = R.P.rows[R.asg.i], n = Number(m[2]), t = m[1] ? m[1].toLowerCase() : R.asg.sq, base = t === "*" ? 14 : 20;
  const g = ((R.dati.squadre[t] || {}).giocatori || []).find((x) => x.numero === n);
  const campo = r.f.slice(base, base + 6).map(Number).includes(n) || R.P.liberi(t).includes(n);
  const nuovo = t !== r.code[0] ? `<span class="small">${esc((R.dati.squadre[t] || {}).nome || "")}</span>` : "";
  $("#preview").innerHTML = !g ? `<span class="w">⚠ Il ${n} non è nella rosa di ${esc((R.dati.squadre[t] || {}).nome || "")}</span>`
    : nuovo + `<span class="ch ${campo ? "" : "warn"}">${n} ${esc(g.cognome)}${m[3] ? " " + esc(m[3]) : ""}</span>` + (campo ? "" : `<span class="w">⚠ non in campo in quel momento</span>`);
}
// numero di maglia, con prefisso della squadra facoltativo (a12 = ospite) e valutazione facoltativa (12/)
const RE_ASG = /^([*a]?)(\d{1,2})([=\-/+#!]?)$/i;
function asgConferma() {
  const txt = input.value.trim(), m = RE_ASG.exec(txt), mu = RE_MURO.exec(txt);
  if (mu) return mu[2] ? asgMuro(Number(mu[2]), mu[3], mu[1]) : toast("Muro: numero di maglia obbligatorio (es. 7B)", true);
  if (!txt && R.asg.prop) return asgAssegna(R.asg.prop);
  if (!m) return toast("Numero di maglia obbligatorio", true);
  asgAssegna(Number(m[2]), m[1] ? m[1].toLowerCase() : null, m[3] || "");
}
function asgAssegna(n, squadra, ev) {
  const i = R.asg.i, r = R.P.rows[i], t = squadra || R.asg.sq || r.code[0];
  if (!((R.dati.squadre[t] || {}).giocatori || []).some((g) => g.numero === n)) return toast(`Il ${n} non è nella rosa di ${(R.dati.squadre[t] || {}).nome || ""}`, true);
  R.asg.storia.push({ i, code: r.code, coords: [r.f[4], r.f[5], r.f[6]] });
  const x = ScoutEngine.parseNormalized(r.code);
  if (t !== x.team) {
    // le zone della difesa automatica sono quelle dell'attacco avversario: per l'altra squadra non valgono
    const q = asgAttacco(i);
    if (q && x.start === q.at.start && x.end === q.at.end) {
      x.start = ""; x.end = ""; x.sub = ""; r.f[4] = ""; r.f[5] = ""; r.f[6] = "";
    }
    x.team = t;
  }
  x.player = n;
  if (ev) x.eval = ev;
  r.code = r.f[0] = ScoutEngine.toString(x);
  asgRiga(i); salva(true);
  asgSeguente(i, 1);
}
/* aggiorna solo la riga cambiata: ridisegnare tutto l'elenco a ogni numero farebbe scivolare la riga da centrare
 * (le altezze tornano stime). L'elenco intero si ridisegna uscendo. */
function asgRiga(i) {
  const r = R.P.rows[i], el = $(`#codes .r[data-i="${i}"]`);
  R.dirty = true; R.asgRidisegna = true; R.codiciChiavi = null; R.firmaCodici = null;
  $("#save-state").textContent = "da salvare"; $("#save-state").classList.add("dirty");
  const b = $("#n-rows .n-00");
  if (b) b.textContent = `${asgElenco().length} da assegnare (00)`;
  if (!el) return;
  const t = el.querySelector(".t");
  el.innerHTML = rigaCodice(r, ScoutEngine.parseNormalized(r.code)) + (t ? t.outerHTML : "");
  el.classList.toggle("z00", RE_00.test(r.code));
}
function asgAnnulla() {
  const u = R.asg.storia.pop();
  if (!u) return toast("Nessuna assegnazione da annullare");
  if (u.ins) {                                   // muro inserito: si toglie la riga
    R.P.rows.splice(u.i, 1);
    R.codiciChiavi = null; R.firmaCodici = null;
    const el = $(`#codes .r[data-i="${u.i}"]`);
    if (el) el.remove();
    $$("#codes .r[data-i]").forEach((x) => { if (Number(x.dataset.i) > u.i) x.dataset.i = Number(x.dataset.i) - 1; });
    R.asg.storia.forEach((s) => { if (s.i > u.i) s.i--; });
    if (R.asg.i > u.i) R.asg.i--;
    R.nRighe = R.P.rows.length;
    asgRiga(R.asg.i); salva(true);
    return asgResta();
  }
  const r = R.P.rows[u.i];
  r.code = r.f[0] = u.code;
  if (u.coords) [r.f[4], r.f[5], r.f[6]] = u.coords;
  asgRiga(u.i); salva(true);
  if (u.resta) return asgResta();                // muro corretto: si resta sul 00 di prima
  asgVai(u.i);
}
/* il 00 seguente (verso = 1) o precedente (−1) rispetto alla riga da, poi ricomincia; finiti i 00 si esce */
function asgSeguente(da, verso) {
  const l = asgElenco();
  if (!l.length) { asgFine(); return toast("Assegnazione completata: nessun giocatore 00"); }
  const k = verso > 0 ? l.find((j) => j > da) ?? l[0] : [...l].reverse().find((j) => j < da) ?? l[l.length - 1];
  asgVai(k);
}
/* tasti in modalità assegnazione: torna true se il tasto è stato usato. Nel quadro valgono solo le cifre */
function asgTasto(e, dentro) {
  if (e.key === "Enter" && !e.ctrlKey && (dentro || !document.activeElement || document.activeElement.id !== "codes")) { e.preventDefault(); asgConferma(); return true; }
  if (e.ctrlKey || e.altKey || e.metaKey) return false;
  if (!dentro) { if (/^\d$/.test(e.key)) input.focus(); return false; }
  if (e.key === "Tab" && !e.shiftKey) { e.preventDefault(); asgSquadra(); return true; }
  if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); asgSeguente(R.asg.i, e.key === "ArrowDown" ? 1 : -1); return true; }
  if (e.key.length !== 1 || /^\d$/.test(e.key)) return false;
  if (/^[bBaA*]$/.test(e.key) || "=-/+#!a*".includes(Tasti.carattere(e) || "~")) return false;   // muro: 7B+, a7B
  e.preventDefault();
  if (e.key === "r" || e.key === "R") asgVideo();
  return true;
}

// ------------------------------------------------------------------ annulla il fine azione (dalle righe)
/* Toglie l'ultimo punto e i codici della sua azione e li rimette NEL QUADRO, scritti come li avevi
 * scritti tu (richiesta dell'utente: "se annullo mi devi rimettere tutto nel quadro di rilevazione per
 * come lo avevo scritto, se no si crea un casino e aggiungo punti sopra punti"). Ogni codice tiene il
 * suo tempo. Se il testo scritto non c'è (partita rilevata su un altro PC, o con DV4) lo ricompone dai codici. */
function testoDaCodice(c) {
  if (c.unassigned) return null;                                 // $$& li rimette il programma al punto
  if (c.skill === "E" && /^K/.test(c.combo || "")) return (c.team === "a" ? "a" : "") + c.combo + (c.eval || "");
  const est = c.ext || c.players || c.special || c.custom;       // codice esteso: le zone vanno scritte con i "~"
  const q = (x) => x || "~";
  let t = (c.team === "a" ? "a" : "") + (c.player ?? "");
  if (c.skill === "A" && c.combo) {
    t += c.combo + (c.eval || "") + (est ? q(c.end) + q(c.sub) : (c.end || "") + (c.sub || ""));
  } else {
    t += c.skill + (c.type || "") + (c.eval || "");
    if (est) t += q(c.start) + q(c.end) + q(c.sub);
    else { t += c.start && c.end ? c.start + c.end : c.end || c.start || ""; t += c.sub || ""; }
  }
  if (est) t += q(c.ext) + q(c.players) + (c.custom ? q(c.special) + c.custom : c.special || "");
  return c.custom ? t : t.replace(/~+$/, "");
}
function annulla() {
  if (R.asg) return asgAnnulla();
  const P = R.P, rows = P.rows;
  const scritto = input.value.trim();
  if (scritto && !(R.attesaS && input.value === R.proposta) && !/^a?\d+S?$/.test(scritto))
    return toast("Codice in scrittura nel quadro: confermarlo o cancellarlo prima di annullare il punto", true);
  let i = rows.length - 1;
  while (i >= 0 && !/^[*a]p\d/.test(rows[i].code)) i--;
  if (i < 0) return toast("Nessun punto da annullare");
  let j = i - 1;
  while (j >= 0 && isCodeRow(rows[j])) j--;
  const azione = rows.slice(j + 1, i).filter((r) => /^[*a]\d\d[SREABDF]/.test(r.code)).map((r) => {
    const c = ScoutEngine.parseNormalized(r.code);
    c.time = r.f[12] === "" || r.f[12] === undefined ? null : Number(r.f[12]);
    c.coords = [r.f[4], r.f[5], r.f[6]];
    if (r.f[7]) c.clock = r.f[7];
    return c;
  });
  const salvato = (store.get("scout.scritto." + R.path, {}) || {})[chiaveScritto(rows[i])];
  // codici già confermati con Invio nell'azione in corso, se ce n'erano: vanno in coda al testo
  const inCorso = P.rally.map((c) => [testoDaCodice(c), c.time ?? null, c]).filter((x) => x[0]);
  // l'alzata subito prima dell'attacco della stessa squadra non si scrive: la rimette il programma
  // (tipo e attaccante servito dalla combinazione); con la chiamata resta "K1", che il programma completa
  const daScrivere = azione.filter((c, k) => !(c.skill === "E" && !/^K/.test(c.combo || "")
    && azione[k + 1] && azione[k + 1].skill === "A" && azione[k + 1].team === c.team));
  let voci = salvato && salvato.length ? salvato
    : daScrivere.map((c) => [testoDaCodice(c), c.time, c]).filter((x) => x[0]);
  voci = [...voci, ...inCorso];
  // penalità (scambio fatto solo di $$&, preceduto dalla riga del cartellino): si toglie anche il cartellino
  const ca = j >= 0 ? leggiCartellino(rows[j].code) : null;
  const penalita = !!(ca && ca.def.pen && !azione.length);
  const keep = rows.slice(0, penalita ? j : j + 1).map((r) => r.f);
  P.riprendi(keep);
  P.rally = [];
  const battuta = azione.find((c) => c.skill === "S");
  if (battuta) P.serving = battuta.team;            // all'inizio del set le righe non dicono chi batte
  R.selRow = null; R.dirty = true; R.scritto = []; R.scrittoToccato = false;
  pulisci();
  input.value = voci.map((v) => v[0]).join(" ");
  R.tokTimes = voci.map((v) => v[1]); R.tokTv = voci.map(() => null); R.tokOra = voci.map((v) => v[3] || (v[2] && v[2].clock) || null); R.lastTokens = voci.length;   // orario del codice come scritto
  // se confermi il testo senza cambiarlo valgono i codici originali, con coordinate e tutto quello che
  // il testo non sa dire (es. zona di partenza cambiata a mano su una combinazione)
  R.tokCodici = voci.map((v) => (v[2] ? { txt: v[0], c: v[2] } : null));
  render(); anteprima(); salva(true);
  input.focus(); input.selectionStart = input.selectionEnd = input.value.length;
  if (penalita) { prefillServe(); return toast(`Penalità annullata: rimossi punto e cartellino (${ca.def.et.toLowerCase()} · ${destCartellino(ca.team, ca.dest)})`); }
  toast(salvato ? "Punto annullato: azione ripristinata nel quadro come inserita" : "Punto annullato: azione ripristinata nel quadro (ricomposta dai codici)");
}

// ------------------------------------------------------------------ modifica di un codice
function modifica(i) {
  const row = R.P.rows[i];
  if (row && /^[*a]c\d+:\d+/.test(row.code)) return modificaCambio(i);
  if (row && leggiCartellino(row.code)) return cartellino(null, i);
  if (row && RE_PUNTO.test(row.code)) return modificaPunto(i);
  if (row && /^[*a]T$/.test(row.code)) return modificaTimeout(i);
  if (row && !/^[*a]\d\d[SREABDF]/.test(row.code)) return modificaTempo(i);   // punto, rotazione, $$&, time-out, fine set: solo il timecode
  if (!row || !/^[*a]\d\d[SREABDF]/.test(row.code)) return toast("Si modificano i codici dei fondamentali, i cambi e i cartellini (non punti, rotazioni o $$&)", true);
  const c = ScoutEngine.parseNormalized(row.code);
  const f = [...row.f];
  const st = { mode: "start", coords: [f[4] || "", f[5] && f[5] !== "-1-1" ? f[5] : "", f[6] || ""], proposta: false };
  if (!st.coords[0] && !st.coords[2] && "SAR".includes(c.skill)) {
    // vecchi .dvw: DV4 scrive le coordinate solo su battute e attacchi. Se il codice non le ha
    // ma ha le zone, disegniamo lo stesso la direzione, ricavata dal centro delle zone.
    const p0 = ScoutEngine.puntoPartenza(c.skill, c.start), p2 = ScoutEngine.puntoArrivo(c.end, c.sub);
    if (p0 || p2) { st.coords = [p0, "", p2]; st.proposta = true; }
  }
  /* attacco con una combinazione: la partenza è sempre il punto della combinazione (come in DV4), anche se
   * nel file ce n'è un'altra, e il primo clic sul campo mette l'arrivo. Cambia solo se la partenza la
   * clicchi tu in modalità Partenza. */
  const puntoComb = (k) => { const cb = (R.dati.combinazioni || []).find((x) => x.codice === k); return cb && cb.punto ? cb : null; };
  const daComb = (cb) => {
    if (!cb) return false;
    if (st.coords[0] && !st.proposta && !st.daComb && st.coords[0] !== cb.punto) st.partenzaFile = st.coords[0];
    st.coords[0] = cb.punto; st.daComb = cb.codice;
    return true;
  };
  if (c.skill === "A") daComb(puntoComb(c.combo));
  const rosaT = (t) => (R.dati.squadre[t].giocatori || []).slice().sort((a, b) => a.numero - b.numero);
  // campi ibridi: si scrive il codice (X5, 17, A, /, 4…) oppure si sceglie dal menu che compare scrivendo
  const H = (id, label, extra = "") => `<label id="m-${id}-l">${label}<input id="m-${id}" class="hyb" autocomplete="off" spellcheck="false" ${extra}><span class="hyb-d" id="m-${id}-d"></span></label>`;
  $("#dlg-card").classList.add("edit");
  dialog(`<h2>Modifica codice <span class="pill" id="m-prev"></span></h2>
    <p class="small" style="margin:-4px 0 10px">Ogni campo accetta il codice diretto (es. combinazione <b>X5</b>, giocatore <b>17</b>, valutazione <b>/</b>) oppure la selezione dal menu. Tab passa al campo dopo, Invio salva.</p>
    <div class="edit-grid">
      <div>
        <div class="form">
          ${H("team", "Squadra")}${H("player", "Giocatore")}${H("skill", "Fondamentale")}
          ${H("type", "Tipo")}${H("eval", "Valutazione")}${H("combo", "Combinazione")}
          ${H("target", "Attaccante servito")}${H("start", "Zona partenza")}${H("end", "Zona arrivo")}
          ${H("sub", "Sottozona")}${H("ext", "Tipo esteso")}${H("pl", "Giocatori")}
          ${H("spec", "Speciale")}
          <label>Caratteri personali<input type="text" id="m-custom" maxlength="5" value="${esc(c.custom)}"></label>
          <label>Timecode (s)<span style="display:flex;gap:4px"><input type="number" id="m-time" value="${esc(f[12])}" style="width:90px"><button id="m-tm">−1</button><button id="m-tp">+1</button></span></label>
        </div>
        <div class="row-actions" style="margin-top:0">
          <button id="m-f12" ${R.dati.video_ok ? "" : "disabled"} title="Timecode del video sul codice (F12)">⏱ Timecode dal video (F12)</button>
          <button id="m-go" ${R.dati.video_ok ? "" : "disabled"}>▶ Vai al timecode</button>
        </div>
      </div>
      <div>
        <div style="display:flex;gap:8px;align-items:center"><div class="seg" id="m-mode"><button data-m="start" class="on">Partenza</button><button data-m="mid">Deviazione</button><button data-m="end">Arrivo</button></div>
          <div class="grow"></div><button id="m-gira" title="Scambia le squadre fra i due lati del campo (vale anche per la schermata principale)">⇄ Inverti lati</button></div>
        <div class="edit-court" id="m-court"></div>
        <div class="small m-riga" id="m-nota"></div>
        <div class="small m-riga">Clic: partenza e arrivo · Ctrl+clic: muro · In basso: <span id="m-lati"></span> · <a href="#" id="m-clr" style="color:var(--accent)">Cancella</a></div>
      </div>
    </div>
    <div class="row-actions"><button id="m-del" style="color:var(--bad)">Elimina il codice</button><button id="m-ins">Inserisci un codice dopo</button><button id="m-evt">＋ Punto o time-out dopo…</button><div class="grow"></div><button onclick="chiudiDialog()">Annulla</button><button class="primary" id="m-ok">Salva</button></div>`);
  const $m = (id) => $("#m-" + id);
  const allowed = {};
  const ORDINE = ["team", "player", "skill", "type", "eval", "combo", "target", "start", "end", "sub", "ext", "pl", "spec", "custom"];
  const setList = (id, list) => {
    allowed[id] = list;
    desc(id);
  };
  const keyOf = (id, v) => {
    const t = String(v ?? "").trim();
    if (!t) return "";
    const hit = (allowed[id] || []).find(([k]) => String(k).toUpperCase() === t.toUpperCase());
    return hit ? String(hit[0]) : null;                  // null = valore non valido
  };
  const desc = (id) => {
    const el = $m(id), d = $m(id + "-d");
    if (!el || !d) return;
    const k = keyOf(id, el.value);
    el.classList.toggle("bad", k === null);
    const hit = k ? (allowed[id] || []).find(([x]) => String(x) === k) : null;
    d.textContent = el.disabled ? "" : hit ? hit[1] : k === null ? "non valido" : "";
    d.title = d.textContent;                                // testo intero se la colonna lo taglia
  };
  const setVal = (id, v) => { $m(id).value = v ?? ""; desc(id); };
  /* Menu dei campi ibridi (al posto della tendina del browser, che con un valore già scritto mostrava
   * solo quello): entrando nel campo si vedono tutte le voci con quella attuale evidenziata; scrivendo
   * si filtrano (codice che comincia così, o descrizione che lo contiene). */
  const menu = { id: null, voci: [], sel: -1, attivo: false, el: document.createElement("div") };
  menu.el.className = "hyb-pop hidden";
  $("#dlg").appendChild(menu.el);
  const chiudiMenu = () => { menu.id = null; menu.el.classList.add("hidden"); };
  const apriMenu = (id, filtro) => {
    const el = $m(id), tutte = allowed[id] || [];
    if (!el || el.disabled || !tutte.length || document.activeElement !== el) return chiudiMenu();
    const cur = keyOf(id, el.value);
    const f = String(filtro || "").trim().toUpperCase();
    // se nel campo c'è ancora il valore di prima (appena entrato) si vedono tutte
    let voci = !f || f === String(cur || "").toUpperCase() && menu.id !== id ? tutte
      : tutte.filter(([k, d]) => String(k).toUpperCase().startsWith(f) || String(d).toUpperCase().includes(f));
    if (!voci.length) voci = tutte;
    menu.attivo = voci !== tutte && !keyOf(id, el.value);     // stai scrivendo qualcosa che non è ancora un codice
    menu.id = id; menu.voci = voci;
    menu.sel = Math.max(0, voci.findIndex(([k]) => String(k) === cur));
    menu.el.innerHTML = voci.map(([k, d], n) => `<div class="o${n === menu.sel ? " on" : ""}${String(k) === cur ? " cur" : ""}" data-n="${n}"><b>${esc(k)}</b><span>${esc(d)}</span></div>`).join("");
    const r = el.getBoundingClientRect();
    const sotto = window.innerHeight - r.bottom;
    menu.el.style.left = r.left + "px";
    menu.el.style.minWidth = Math.max(r.width, 240) + "px";
    if (sotto < 220 && r.top > sotto) { menu.el.style.top = ""; menu.el.style.bottom = (window.innerHeight - r.top + 2) + "px"; menu.el.style.maxHeight = Math.min(320, r.top - 10) + "px"; }
    else { menu.el.style.bottom = ""; menu.el.style.top = (r.bottom + 2) + "px"; menu.el.style.maxHeight = Math.min(320, sotto - 10) + "px"; }
    menu.el.classList.remove("hidden");
    menu.el.querySelectorAll(".o").forEach((o) => o.onmousedown = (e) => { e.preventDefault(); scegliMenu(Number(o.dataset.n)); });
    const on = menu.el.querySelector(".o.on"); if (on) on.scrollIntoView({ block: "nearest" });
  };
  const muoviMenu = (d) => {
    if (!menu.voci.length) return;
    menu.sel = (menu.sel + d + menu.voci.length) % menu.voci.length; menu.attivo = true;
    menu.el.querySelectorAll(".o").forEach((o, n) => o.classList.toggle("on", n === menu.sel));
    const on = menu.el.querySelector(".o.on"); if (on) on.scrollIntoView({ block: "nearest" });
  };
  const scegliMenu = (n) => {
    const id = menu.id, v = menu.voci[n];
    if (!id || !v) return;
    const el = $m(id);
    chiudiMenu();
    el.value = String(v[0]);
    el.dispatchEvent(new Event("input"));                   // come se l'avessi scritto: descrizione, campi collegati, campo dopo
    el.dispatchEvent(new Event("change"));
    if (document.activeElement === el) { chiudiMenu(); el.select(); }
  };
  $("#dlg-card").addEventListener("scroll", chiudiMenu, { passive: true });
  dialogoMenu = { aperto: () => !!menu.id, chiudi: chiudiMenu, via: () => menu.el.remove() };
  const enable = (id, on) => { $m(id).disabled = !on; if (!on) $m(id).value = ""; $m(id + "-l").classList.toggle("off", !on); desc(id); };
  const val = (id) => ($m(id).disabled ? "" : keyOf(id, $m(id).value) || "");
  setList("team", [["*", R.dati.squadre["*"].nome], ["a", R.dati.squadre.a.nome]]);
  setList("skill", Object.entries(SKN));
  setList("type", [["H", "alta / float"], ["M", "mezza / jump float"], ["Q", "veloce / salto"], ["T", "tesa"], ["U", "super"], ["N", "fast"], ["O", "altro"]]);
  setList("eval", valutazioniDi(c.skill));                 // il significato cambia col fondamentale
  setList("target", [["F", "front"], ["B", "back"], ["C", "centro"], ["P", "pipe"], ["S", "palleggiatore"]]);
  const ZONE = [1, 2, 3, 4, 5, 6, 7, 8, 9].map((z) => [String(z), "zona " + z]);
  setList("start", ZONE); setList("end", ZONE);
  setList("sub", [["A", "A"], ["B", "B"], ["C", "C"], ["D", "D"]]);
  setVal("team", c.team); setVal("skill", c.skill); setVal("type", c.type || "H"); setVal("eval", c.eval || "+");
  setVal("target", c.target); setVal("start", c.start); setVal("end", c.end); setVal("sub", c.sub);
  const fillPlayers = () => {
    const t = val("team") || c.team;
    const list = rosaT(t).map((g) => [String(g.numero), `${g.cognome} ${g.nome || ""}`.trim()]);
    if (!list.some(([k]) => Number(k) === c.player)) list.push([String(c.player), ""]);
    setList("player", list);
    if (!$m("player").value) setVal("player", String(c.player));
  };
  const fillDep = () => {
    const sk = val("skill") || c.skill, ev = val("eval");
    const isA = sk === "A", isE = sk === "E";
    setList("eval", valutazioniDi(sk)); desc("eval");
    $m("combo-l").firstChild.textContent = isE ? "Chiamata" : "Combinazione";
    const list = isE ? (R.dati.chiamate || []).map((k) => [k.codice, k.descrizione]) : isA ? (R.dati.combinazioni || []).map((k) => [k.codice, k.descrizione]) : [];
    setList("combo", list); enable("combo", isA || isE); if (isA || isE) setVal("combo", keyOf("combo", $m("combo").value) === null ? "" : $m("combo").value || c.combo);
    enable("target", isE);
    setList("ext", ESTESO[sk] || []); enable("ext", !!ESTESO[sk]); if (ESTESO[sk]) setVal("ext", $m("ext").value || c.ext);
    setList("pl", GIOCATORI[sk] || []); enable("pl", !!GIOCATORI[sk]); if (GIOCATORI[sk]) setVal("pl", $m("pl").value || c.players);
    const sp = (SPECIALI[sk] || {})[ev] || [];
    setList("spec", sp); enable("spec", sp.length > 0); if (sp.length) setVal("spec", keyOf("spec", $m("spec").value) === null ? "" : $m("spec").value || c.special);
  };
  // scrivendo: maiuscole, descrizione accanto, e se il codice è completo (nessun altro inizia così) si passa al campo dopo
  ORDINE.forEach((id, n) => {
    const el = $m(id);
    if (!el || !el.classList.contains("hyb")) return;
    el.addEventListener("focus", () => { el.select(); apriMenu(id, ""); });
    el.addEventListener("mousedown", () => { if (!menu.id) setTimeout(() => apriMenu(id, ""), 0); });
    el.addEventListener("input", () => {
      if (id !== "team") el.value = el.value.toUpperCase();
      const k = keyOf(id, el.value);
      apriMenu(id, el.value);
      desc(id);
      if (id === "skill" || id === "team") fillDep();
      if (id === "team") fillPlayers();
      if (id === "eval") fillDep();
      if (id === "combo" && k && val("skill") === "A") {
        const cb = (R.dati.combinazioni || []).find((x) => x.codice === k);
        if (cb) { setVal("type", cb.tipo); if (cb.zona) setVal("start", String(cb.zona)); }
        if (daComb(puntoComb(k))) { setMode("end"); court(); }
      }
      prev();
      const altri = (allowed[id] || []).filter(([x]) => String(x).toUpperCase().startsWith(el.value.toUpperCase()));
      if (k && altri.length === 1) {
        let m = n + 1;
        while (m < ORDINE.length && $m(ORDINE[m]) && $m(ORDINE[m]).disabled) m++;
        if (m < ORDINE.length && $m(ORDINE[m])) $m(ORDINE[m]).focus();
      }
    });
    el.addEventListener("keydown", (e) => {
      // menu aperto: ↑ ↓ scorrono le voci, Invio sceglie quella evidenziata, Esc chiude il menu
      if (menu.id === id && (e.key === "ArrowDown" || e.key === "ArrowUp")) {
        e.preventDefault(); muoviMenu(e.key === "ArrowDown" ? 1 : -1); return;
      }
      if (e.key === "Enter") {
        e.preventDefault(); e.stopPropagation();
        // Invio sceglie dal menu solo se ti ci sei mosso con le frecce o stai filtrando; se no salva
        if (menu.id === id && menu.attivo && menu.voci[menu.sel] && String(menu.voci[menu.sel][0]) !== keyOf(id, el.value)) return scegliMenu(menu.sel);
        e.stopPropagation();                         // se no lo stesso Invio arriva all'elenco e riapre la modifica
        chiudiMenu(); $m("ok").click();
      }
      if (e.key === "Tab") chiudiMenu();
    });
    el.addEventListener("blur", () => setTimeout(() => { if (menu.id === id && document.activeElement !== el) chiudiMenu(); }, 0));
  });
  const read = () => ({ ...ScoutEngine.emptyCode(), team: val("team") || c.team, player: Number(val("player") || c.player), skill: val("skill") || c.skill,
    type: val("type") || "H", eval: val("eval") || "+", combo: val("combo"), target: val("target"),
    start: val("start"), end: val("end"), sub: val("sub"), ext: val("ext"),
    players: val("pl"), special: val("spec"), custom: $m("custom").value.trim() });
  const prev = () => { $m("prev").textContent = ScoutEngine.toString(read()); };
  /* Il campo rispetta i lati della schermata principale: in basso la squadra di sinistra.
   * Se chi esegue sta dall'altra parte il disegno è girato (le coordinate nel file restano
   * sempre quelle di DV4, nel sistema della squadra che esegue). */
  const mo = momentoRiga(i);                   // i lati sono quelli del set (e del punteggio) di questo codice
  const latoQui = (l) => lato(l, mo.set, mo.punti);
  const girato = () => (val("team") || c.team) !== latoQui("sx");
  const court = () => {
    const gi = girato();
    const pts = st.coords.map((x) => { const p = Campo.xy(x); return p && gi ? Campo.giraXY(p[0], p[1]) : p; });
    const sq = (t) => esc(R.dati.squadre[t].nome);
    $m("lati").innerHTML = `<b>${sq(latoQui("sx"))}</b>`;
    let inner = "";
    const col = st.proposta ? "#9f86ff" : "#ffcf70";
    const seq = [pts[0], pts[1], pts[2]].filter(Boolean);
    for (let k = 0; k < seq.length - 1; k++) inner += k === seq.length - 2 ? Campo.freccia(seq[k][0], seq[k][1], seq[k + 1][0], seq[k + 1][1], col, 1.1)
      : `<line x1="${seq[k][0]}" y1="${seq[k][1]}" x2="${seq[k + 1][0]}" y2="${seq[k + 1][1]}" stroke="${col}" stroke-width="1.1"/>`;
    [["P", pts[0]], ["D", pts[1]], ["A", pts[2]]].forEach(([l, p]) => { if (p) inner += `<circle cx="${p[0]}" cy="${p[1]}" r="2.2" fill="${col}"/><text x="${p[0] + 3.5}" y="${p[1] - 2}" class="cod">${l}</text>`; });
    $m("court").innerHTML = Campo.svg(st.proposta ? `<g opacity="0.75" stroke-dasharray="2 1.6">${inner}</g>` : inner,
      { righe: [0, 100], sottozone: true, girato: gi });
    const nota = $m("nota");
    if (st.daComb) nota.innerHTML = `Partenza: punto della combinazione <b>${esc(st.daComb)}</b>.` +
      (st.partenzaFile ? " Sostituisce la partenza registrata nel file." : "") +
      (st.proposta && st.coords[2] ? ` Arrivo ricavato dalle zone: <a href="#" id="m-usa" style="color:var(--accent)">conferma</a> oppure clic sul campo.` : " Clic sul campo: arrivo.");
    else if (st.proposta) nota.innerHTML = `Direzione ricavata dalle zone del codice. ` +
      `<a href="#" id="m-usa" style="color:var(--accent)">Conferma</a> oppure clic sul campo.`;
    else nota.innerHTML = "";
    if ($m("usa")) $m("usa").onclick = (e) => { e.preventDefault(); st.proposta = false; court(); prev(); };
    const svg = $m("court").querySelector("svg");
    svg.style.cursor = "crosshair";
    svg.onclick = (ev) => {
      const pt = svg.createSVGPoint(); pt.x = ev.clientX; pt.y = ev.clientY;
      const p = pt.matrixTransform(svg.getScreenCTM().inverse());
      const [px, py] = gi ? Campo.giraXY(p.x, p.y) : [p.x, p.y];      // dal disegno girato alle coordinate di DV4
      const code = Campo.code(px, py);
      const k = { start: 0, mid: 1, end: 2 }[ev.ctrlKey ? "mid" : st.mode];
      st.proposta = false;                       // appena tocchi il campo la direzione diventa vera
      st.coords[k] = code;
      if (k === 0) { st.daComb = false; st.partenzaFile = null; }   // partenza cliccata a mano: vale la tua
      const sk = val("skill");
      if (k === 0 && "SA".includes(sk)) {
        const z = ScoutEngine.zonaPartenza(sk, code), cur = val("start");
        // 7 e 9 della battuta le sceglie lo scoutman (DV4 dal punto ricava solo 5, 6 e 1): non le cancello
        if (!(sk === "S" && ((cur === "7" && z === "5") || (cur === "9" && z === "1")))) setVal("start", z);
      }
      if (k === 2) { const z = ScoutEngine.zonaArrivo(code); setVal("end", z.zona); setVal("sub", z.sub); }
      if (st.mode === "start" && k === 0) setMode("end");
      prev(); court();
    };
  };
  const setMode = (m) => { st.mode = m; $$("#m-mode button").forEach((b) => b.classList.toggle("on", b.dataset.m === m)); };
  $$("#m-mode button").forEach((b) => b.onclick = () => setMode(b.dataset.m));
  // "Gira il campo" qui e nella schermata principale è la stessa cosa
  $m("gira").onclick = () => giraCampo();
  giraModifica = () => { if ($m("court")) court(); };
  $m("team").addEventListener("input", () => court());
  $m("clr").onclick = (e) => {
    e.preventDefault(); st.coords = ["", "", ""]; st.proposta = false; st.daComb = false; st.partenzaFile = null;
    if (val("skill") === "A" && daComb(puntoComb(val("combo")))) setMode("end"); else setMode("start");
    court();
  };
  fillPlayers(); fillDep(); prev(); court();
  // battuta o attacco con la partenza già presente: si modifica prima l'arrivo (richiesta dell'utente 2026-11-23)
  if (st.daComb || ("SA".includes(c.skill) && (st.coords[0] || c.start))) setMode("end");
  setTimeout(() => $m("player").focus(), 30);
  $$("#dlg-card input").forEach((el) => el.addEventListener("change", () => { if (el.classList.contains("hyb")) { const id = el.id.slice(2); const k = keyOf(id, el.value); if (k) el.value = k; desc(id); } prev(); }));
  $m("custom").oninput = prev;
  $m("tm").onclick = () => { $m("time").value = Math.max(0, Number($m("time").value || 0) - 1); };
  $m("tp").onclick = () => { $m("time").value = Number($m("time").value || 0) + 1; };
  // F12 qui: al salvataggio il tempo va anche sui codici collegati (ricezione, alzata, muro, difese)
  $m("f12").onclick = () => { st.tv = tVideo(); $m("time").value = Math.floor(st.tv); };
  $m("go").onclick = () => { if ($m("time").value !== "") { vaiAlCodice(Number($m("time").value)); video.play(); } };
  $m("del").onclick = () => { chiudiDialog(); elimina(i); };
  $m("ins").onclick = () => { chiudiDialog(); inserisci(i); };
  $m("evt").onclick = () => { chiudiDialog(); inserisciEvento(i); };
  $m("ok").onclick = () => {
    const bad = ORDINE.filter((id) => $m(id) && $m(id).classList.contains("bad"));
    if (bad.length) return toast("Valori non validi in: " + bad.map((id) => $m(id + "-l").firstChild.textContent).join(", "), true);
    const nc = read();
    const code = ScoutEngine.toString(nc);
    row.code = code; row.f[0] = code;
    const has = !st.proposta && (st.coords[0] || st.coords[2]);   // la direzione proposta non si scrive
    row.f[4] = has ? st.coords[0] || "" : ""; row.f[5] = has ? (st.coords[1] || "-1-1") : ""; row.f[6] = has ? st.coords[2] || "" : "";
    row.f[12] = $m("time").value === "" ? "" : String(Math.round(Number($m("time").value)));
    row.f[11] = row.f[12] === "" ? "" : "1";
    const collegati = [...valutazioniCollegate(i), ...direzioniCollegate(i, nc)];
    if (st.tv !== undefined && row.f[12] === String(Math.floor(st.tv))) collegati.push(...tempiRighe(i, st.tv).slice(1));
    R.dirty = true; chiudiDialog(); render(); selectRow(i, false, false); salva(true);   // il video resta dov'è
    if (collegati.length) toast("Aggiornati anche: " + collegati.join(" · "));
    if (R.asg) { if (RE_00.test(code)) asgVai(i); else asgSeguente(i, 1); }
  };
}
/* Le direzioni passano ai codici collegati, come le scrive DataVolley (misurato sulle 9 partite di
 * Stagione scorsa/Sync):
 *  - battuta e ricezione: stesse zone, sottozona e coordinate (1.330 su 1.330), in tutti e due i versi;
 *  - attacco → muro subito dopo: la zona del muro è quella di fronte alla partenza dell'attacco
 *    (4→2, 2→4, 3→3, 9→4, 8→3, 7→2: 98,5%, anche quando c'è il punto di deviazione);
 *  - attacco → difese dopo l'attacco (e dopo il muro): stessa partenza, arrivo, sottozona e coordinate
 *    dell'attacco (nelle partite della stagione 148 difese con le coordinate dell'attacco, 42 senza, 10 diverse).
 * Si fa a ogni salvataggio, anche con Invio senza aver cambiato niente (richiesta dell'utente: serve per
 * riallineare i collegati); muro e difese solo se l'attacco ha una direzione, così un attacco senza zone non
 * cancella quelle scritte a mano sulla difesa. Torna l'elenco dei codici toccati. */
/* Valutazioni collegate (tabella «Effetti consentiti», IMP.effettiCollegati): battuta → ricezione, attacco → muro,
 * attacco → difesa dell'altra squadra nella riga subito dopo. Se la coppia non è consentita cambia l'altro codice:
 * modificato il primo, il secondo prende la valutazione predefinita (primo carattere della cella); modificato il
 * secondo, il primo prende la prima valutazione la cui cella contiene quella del secondo. Coppia già consentita
 * o cella vuota: nessuna modifica. Torna l'elenco dei codici toccati. */
function valutazioniCollegate(i) {
  if (!IMP.valutazioniCollegate) return [];
  const rows = R.P.rows, tab = effettiTabella(IMP.effettiCollegati), fatti = [];
  const metti = (r, ev) => {
    const x = ScoutEngine.parseNormalized(r.code);
    if (!ev || x.eval === ev) return;
    x.eval = ev;
    r.code = r.f[0] = ScoutEngine.toString(x);
    fatti.push(r.code.slice(0, 6));
  };
  const ev = (r) => r.code[5];
  for (const dir of [1, -1]) {
    const k = effettiCoppia(rows, i, dir);
    if (!k || effettoAmmesso(tab, k.coppia, ev(rows[k.p]), ev(rows[k.s]))) continue;
    if (dir > 0) metti(rows[k.s], tab[k.coppia][ev(rows[k.p])][0]);
    else metti(rows[k.p], EFFETTI_VAL.find((e) => (tab[k.coppia][e] || "").includes(ev(rows[k.s]))));
  }
  return fatti;
}
const MURO_DI_FRONTE = { 4: "2", 3: "3", 2: "4", 7: "2", 8: "3", 9: "4" };
// regola vecchia (fino al 2026-10-12): il difensore era chi stava in quel posto della rotazione. Serve solo
// a riconoscere le difese assegnate dal programma con quella regola, per correggerle
const POSTO_DELLA_ZONA = { 1: 1, 2: 2, 3: 3, 4: 4, 5: 5, 6: 6, 7: 5, 8: 6, 9: 1 };
function direzioniCollegate(i, nc) {
  if (!IMP.direzioniCollegate) return [];
  const rows = R.P.rows, row = rows[i], fatti = new Map();      // riga → codice finale (una voce per riga)
  const skillDi = (r) => (r && /^[*a]\d\d[SREABDF]/.test(r.code) ? r.code[3] : null);
  const scrivi = (r, fn) => {
    const x = ScoutEngine.parseNormalized(r.code);
    fn(x);
    const code = ScoutEngine.toString(x);
    if (code !== r.code) { r.code = r.f[0] = code; fatti.set(r, code.slice(0, 6)); }
  };
  const copiaTutto = (r) => {
    scrivi(r, (x) => { x.start = nc.start; x.end = nc.end; x.sub = nc.sub; });
    r.f[4] = row.f[4]; r.f[5] = row.f[5]; r.f[6] = row.f[6];
  };
  if (nc.skill === "S" && skillDi(rows[i + 1]) === "R") copiaTutto(rows[i + 1]);
  if (nc.skill === "R" && skillDi(rows[i - 1]) === "S") copiaTutto(rows[i - 1]);
  const direzione = nc.start || nc.end || row.f[4] || row.f[6];
  if (nc.skill === "A" && direzione) {
    for (let j = i + 1; skillDi(rows[j]) === "B" || skillDi(rows[j]) === "D"; j++) {
      if (skillDi(rows[j]) === "B") scrivi(rows[j], (x) => { if (MURO_DI_FRONTE[nc.start]) x.end = MURO_DI_FRONTE[nc.start]; });
      else {
        copiaTutto(rows[j]);                         // la difesa ha la stessa direzione dell'attacco
        // difesa degli avversari: il difensore di quella zona per specializzazione (ScoutEngine.difensore),
        // dalla formazione scritta nella riga (campi 14-19 casa, 20-25 ospite = P1..P6) e dalla posizione del
        // palleggiatore (campo 9 casa, 10 ospite). Si cambia solo se è 00 o se è quello che avrebbe messo la
        // regola vecchia (posto in rotazione): un altro giocatore l'ha scelto lo scoutman e resta
        const d = rows[j];
        const t = d.code[0], base = t === "*" ? 14 : 20;
        const lineup = [0, 1, 2, 3, 4, 5].map((k) => Number(d.f[base + k]) || 0);
        const ora = parseInt(d.code.slice(1, 3), 10);
        const automatico = ora === 0 || (POSTO_DELLA_ZONA[nc.end] && ora === lineup[POSTO_DELLA_ZONA[nc.end] - 1]);
        if (IMP.difensoreDallaZona && automatico && t !== row.code[0] && nc.end) {
          let s = j;                                   // chi batte in questo scambio
          while (s > 0 && isCodeRow(rows[s - 1]) && skillDi(rows[s]) !== "S") s--;
          const batte = skillDi(rows[s]) === "S" ? rows[s].code[0] : null;
          const n = ScoutEngine.difensore(nc.end, lineup, d.f[t === "*" ? 9 : 10], R.P.ruoli(t),
            ScoutEngine.liberoInUso(rows, t, d.f[8], R.P.liberi(t)), batte === t);
          if (n) scrivi(d, (x) => { x.player = n; });
        }
      }
    }
  }
  return [...fatti.values()];
}
$("#ct-mod").onclick = () => (R.selRow === null ? toast("Nessun codice selezionato nell'elenco") : modifica(R.selRow));
$("#ct-ins").onclick = () => inserisci(R.selRow ?? R.P.rows.length - 1);
$("#ct-del").onclick = () => (R.selRow === null ? toast("Nessun codice selezionato nell'elenco") : elimina(R.selRow));
$("#ct-f12").onclick = () => tempoDalVideo();
$("#ct-dopo").onclick = () => allineaDaQuiComando();

// ultimo script della pagina: la partita si apre quando tutte le funzioni di scout*.js ci sono
avvio().catch((e) => toast(e.message, true));
