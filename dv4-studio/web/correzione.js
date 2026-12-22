"use strict";
// Preferenze (pagina Preferenze → Post-scout): soglia del confronto A/B e fiducia delle proposte automatiche
const SOGLIA_AB = Number(Pref.get("cr.sogliaAB")) || 2;
const FIDUCIA = (Number(Pref.get("cr.fiducia")) || 90) / 100;
/* Correzione dei file rilevati con altri programmi (richiesta dell'utente 2026-10-13): alzate, basi,
 * combinazioni d'attacco, arrivi e direzioni, colpo H/P/T, timecode. Il lavoro va in "<nome> - corretto.dvw"
 * (lo scout non si tocca); cosa è stato confermato sta nel registro "<nome> - corretto.correzione.json",
 * perché quei programmi scrivono M e H fissi su tutti gli attacchi e i campi pieni non vogliono dire niente.
 *
 * Proposte (misurate sulle 9 partite di DV4 Sync dell'utente, una lasciata fuori alla volta):
 *  - combinazione da zona di partenza + ruolo (posizione rispetto al palleggiatore) + fase + ricezione:
 *    giusta al primo colpo 66%, fra le prime tre 97,5%;
 *  - base da combinazione dell'attacco + rotazione + ricezione: 56%, fra le prime tre 82%;
 *  - arrivo della battuta da chi riceve (ruolo, posto, rotazione, zona di battuta): 68%, fra le prime tre 87%.
 * Basi e arrivi delle battute confermati in questa partita si sommano allo storico (vedi combina). */
$("#nav").innerHTML = nav("/correzione");
const SE = ScoutEngine;
const video = $("#video");
const SECONDA = { 1: "9", 6: "8", 5: "7" };          // altri programmi scrivono la seconda linea come 1, 6, 5
const CAMPI = [["comb", "Combinazione"], ["base", "Base"], ["arr", "Arrivo e direzione"], ["est", "Colpo H/P/T"], ["dopo", "Dopo l'attacco"], ["t", "Timecode"]];
const SIGLA = { comb: "C", base: "K", arr: "↘", est: "H", dopo: "B", t: "T", zp: "Z" };
/* muro e difesa dopo l'attacco: di serie su tutti gli attacchi (anche A#: difesa o muro sbagliati degli avversari).
 * Da completare solo dove un tocco c'è per forza (+ − !) o dove c'è un 00; su A# A= A/ senza tocchi è già a posto.
 * Preferenza "solo su + − !" per mostrarla solo dove lo scambio continua. */
const DOPO_SOLO_CONTINUA = !!Pref.get("cr.dopoSoloContinua");
const TITOLO = Object.assign(Object.fromEntries(CAMPI), { zp: "Zona di partenza" });
const EST = { H: "forte", P: "piazzato", T: "pallonetto" };
const C = {
  stagione: "", lista: [], d: null, righe: [], reg: { A: {}, S: {} }, combo: new Map(), call: new Map(),
  A: [], S: [], cur: 0, pass: store.get("cr.passata", "A"), squadra: "tutte", filtro: store.get("cr.filtro", "tutti"), vis: [],
  autoAvanti: store.get("cr.autoAvanti", true),
  campi: Object.assign({ comb: true, base: true, arr: true, est: true, dopo: true, t: false }, store.get("cr.campi", {})),
  passo: 2, mst: null, mstT: null,
  dirty: false, salvaT: null, clip: null, mod: null, evE: "#",
};

// ------------------------------------------------------------------ righe e scambi
const isCod = (s) => /^[*a]\d\d[SREABDF]/.test(s || "");
const isPunto = (s) => /^[*a]p\d/.test(s || "");
const lineup = (f, t) => (t === "*" ? f.slice(14, 20) : f.slice(20, 26)).map((x) => parseInt(x, 10));
/* posizione del palleggiatore: nella partita da correggere vale il giocatore in campo con ruolo palleggiatore
 * nella rosa (se è uno solo), perché i programmi dei colleghi sbagliano la riga P dopo i cambi
 * (JON-TIE: dopo c17:27 scrivono *P8, cioè l'opposto). Per lo storico (C.pall vuoto) vale il campo 9-10. */
const sposFile = (f, t) => parseInt(t === "*" ? f[9] : f[10], 10) || 0;
function spos(f, t) {
  const P = C.pall && C.pall[t];
  if (P && P.size) {
    const L = lineup(f, t), k = L.map((n, i) => (P.has(n) ? i + 1 : 0)).filter(Boolean);
    if (k.length === 1) return k[0];
  }
  return sposFile(f, t);
}
function posto(f, t, num) { const i = lineup(f, t).indexOf(num); return i < 0 ? 0 : i + 1; }
/* ruolo = distanza in rotazione dal palleggiatore (0 palleggiatore, 3 opposto, 1/4 e 2/5 le coppie); x = fuori (libero) */
function ruolo(f, t, num) { const p = posto(f, t, num), s = spos(f, t); return p && s ? String((((p - s) % 6) + 6) % 6) : "x"; }
const tempo = (f) => (f && /^\d+$/.test(String(f[12] ?? "").trim()) ? parseInt(f[12], 10) : null);

/* scambi: righe di codice fra un punto e l'altro, con set e punteggio prima dello scambio */
function scambi(rows) {
  const out = [];
  let cur = [], pt = "0-0", set = "1";
  // fine = timecode della riga del punto (fine azione), per lo spezzone "fino al fine azione"
  const chiudi = (fine = null) => { if (cur.length) out.push({ codes: cur, pt, set, fine }); cur = []; };
  rows.forEach((f, i) => {
    const s = f[0] || "";
    if (isPunto(s)) { chiudi(tempo(f)); const m = /p(\d+):(\d+)/.exec(s); if (m) pt = `${+m[1]}-${+m[2]}`; return; }
    if (/^\*\*\d+set/.test(s)) { chiudi(); pt = "0-0"; return; }
    if (!isCod(s)) return;
    const c = SE.parseNormalized(s);
    if (!c) return;
    if (!cur.length) set = String(f[8] || set);
    cur.push({ i, f, c });
  });
  chiudi();
  return out;
}
/* per ogni scambio: attacchi (con alzata, fase, ricezione), alzate (con l'attacco che segue), battute (con chi riceve) */
function contesto(sc) {
  const L = sc.codes, S0 = L.find((x) => x.c.skill === "S"), server = S0 ? S0.c.team : null;
  const rq = {};
  for (const x of L) if (x.c.skill === "R") rq[x.c.team] = x.c.eval;
  const att = [], alz = [], batt = [];
  let primo = true;
  L.forEach((x, k) => {
    const c = x.c;
    if (c.skill === "A") {
      const fase = c.team === server ? "p" : primo ? "r" : "s";
      primo = false;
      let e = null;
      for (let j = k - 1; j >= 0; j--) {
        const y = L[j];
        if (y.c.team !== c.team || y.c.skill === "A") break;
        if (y.c.skill === "E") { e = y; break; }
      }
      const dopo = [];
      for (let j = k + 1; j < L.length && "BD".includes(L[j].c.skill); j++) dopo.push(L[j]);
      att.push({ x, e, dopo, fase, rq: rq[c.team] || "", z: SECONDA[c.start] || c.start || "", ruolo: ruolo(x.f, c.team, c.player), t: c.team });
    }
    if (c.skill === "E") {
      const nxt = L.slice(k + 1).find((y) => y.c.team === c.team && y.c.skill === "A");
      alz.push({ x, nxt, rot: String(spos(x.f, c.team)), rq: rq[c.team] || "" });
    }
    if (c.skill === "S") {
      const r = L.slice(k + 1).find((y) => y.c.skill === "R");
      const b = { x, r, zp: c.start || "", t: c.team };
      if (r) Object.assign(b, { ruolo: ruolo(r.f, r.c.team, r.c.player), ppos: String(posto(r.f, r.c.team, r.c.player)), rot: String(spos(r.f, r.c.team)) });
      batt.push(b);
    }
  });
  return { att, alz, batt };
}

// ------------------------------------------------------------------ proposte
function Tab(livelli) { return { livelli, t: livelli.map(() => new Map()) }; }
function aggiungi(T, x, y, w = 1) {
  T.livelli.forEach((L, i) => {
    const k = L.map((a) => x[a] ?? "").join("|");
    let m = T.t[i].get(k);
    if (!m) T.t[i].set(k, (m = new Map()));
    m.set(y, (m.get(y) || 0) + w);
  });
}
/* distribuzione al primo livello con almeno min casi: [{v, p}], n */
function dist(T, x, min) {
  for (let i = 0; i < T.livelli.length; i++) {
    const m = T.t[i].get(T.livelli[i].map((a) => x[a] ?? "").join("|"));
    if (!m) continue;
    const n = [...m.values()].reduce((s, v) => s + v, 0);
    if (n >= min) return { n, v: [...m.entries()].map(([v, k]) => ({ v, p: k / n })).sort((a, b) => b.p - a.p) };
  }
  return { n: 0, v: [] };
}
/* storico + partita: le conferme di questa partita si sommano allo storico, a pieno dopo 5 casi.
 * Misurato simulando la correzione sulle 9 partite dell'utente (ogni partita imparata dalle altre 8):
 * basi 50,5% → 53,5% al primo colpo, battute 68,3% → 69,9% (prime tre 86,7% → 90,6%); combinazioni
 * nessun guadagno (68,3% → 65-68% con qualsiasi peso, anche sulle squadre avversarie), quindi lì non si usa. */
function combina(g, l, w = 1, ammessa = null) {
  w *= Math.min(1, l.n / 5);
  const s = new Map();
  for (const x of g.v) if (!ammessa || ammessa(x.v)) s.set(x.v, (s.get(x.v) || 0) + x.p);
  for (const x of l.v) if (!ammessa || ammessa(x.v)) s.set(x.v, (s.get(x.v) || 0) + w * x.p);
  const tot = [...s.values()].reduce((a, b) => a + b, 0) || 1;
  return [...s.entries()].map(([v, k]) => ({ v, p: k / tot })).sort((a, b) => b.p - a.p).slice(0, 3);
}
const LIV = {
  comb: [["z", "ruolo", "fase", "rq"], ["z", "ruolo", "fase"], ["z", "ruolo"], ["z"], ["ruolo", "fase"]],
  call: [["nxt", "rot", "rq"], ["nxt", "rq"], ["nxt"], ["rot", "rq"], ["rq"]],
  batt: [["ruolo", "rot", "zp", "ppos"], ["ruolo", "rot", "ppos"], ["ruolo", "ppos"], ["ruolo"]],
};
const LIV_M = {
  comb: [["t", "z", "ruolo", "fase"], ["t", "z", "ruolo"]],
  call: [["t", "nxt", "rq"], ["t", "nxt"]],
  batt: [["t", "ruolo", "ppos", "rot"], ["t", "ruolo", "ppos"]],
};
function allena(storico) {
  const M = { comb: Tab(LIV.comb), call: Tab(LIV.call), batt: Tab(LIV.batt), zp: new Map(), file: 0 };
  const ev = new Map();
  for (const fl of storico) {
    const rows = fl.righe.map((l) => l.split(";"));
    let usato = false;
    for (const sc of scambi(rows)) {
      const k = contesto(sc);
      for (const a of k.att) if (a.z && C.combo.has(a.x.c.combo)) { aggiungi(M.comb, a, a.x.c.combo); usato = true; }
      for (const e of k.alz) {
        ev.set(e.x.c.eval, (ev.get(e.x.c.eval) || 0) + 1);
        if (/^K/.test(e.x.c.combo) && C.call.has(e.x.c.combo)) aggiungi(M.call, { nxt: e.nxt ? e.nxt.c.combo : "", rot: e.rot, rq: e.rq }, e.x.c.combo);
      }
      for (const b of k.batt) {
        if (b.r && b.r.c.end) aggiungi(M.batt, b, b.r.c.end);
        if (ZP.includes(b.zp)) M.zp.set(b.zp, (M.zp.get(b.zp) || 0) + 1);
      }
    }
    if (usato) M.file++;
  }
  if (ev.size) C.evE = [...ev.entries()].sort((a, b) => b[1] - a[1])[0][0] || "#";
  return M;
}
/* tabelle della partita: solo quello che è stato confermato a mano */
function tabellePartita() {
  const T = { comb: Tab(LIV_M.comb), call: Tab(LIV_M.call), batt: Tab(LIV_M.batt) };
  for (const a of C.A) {
    const r = C.reg.A[a.n] || {};
    if (r.comb === "c" && a.x.c.combo) aggiungi(T.comb, a, a.x.c.combo);
    if (r.base === "c" && a.e && /^K/.test(a.e.c.combo)) aggiungi(T.call, { t: a.t, nxt: a.x.c.combo, rq: a.rq }, a.e.c.combo);
  }
  for (const b of C.S) if ((C.reg.S[b.n] || {}).arr === "c" && b.r && b.x.c.end) aggiungi(T.batt, { ...b, t: b.r.c.team }, b.x.c.end);
  C.loc = T;
}
/* attacco del palleggiatore: solo P2, PP, PR (l'utente 2026-10-15; nelle partite dell'utente 59 attacchi del
 * palleggiatore su 65: PP 48, P2 7, PR 4). PP non è mai usato da altri giocatori (PR sì: rigore, 76 volte). */
// elenco modificabile nelle Preferenze (Post-scout → Regole dello scout), in ordine di frequenza: i pesi seguono l'ordine
const COMB_PALL = (Pref.get("cr.combPalleggiatore") || []).map((c, i) => [String(c).toUpperCase(), [48, 7, 4][i] || 2]);
const COMB_PALL_TOT = COMB_PALL.reduce((t, [, k]) => t + k, 0) || 1;
/* palla alta (V) o veloce (X) dalla stessa zona: il punteggio del video (motore, palla_alta.py) sposta il rapporto fra le
 * due, la somma resta quella del contesto. Il 2% di margine lascia passare una combinazione mai vista in quel contesto. */
function pesaPalla(s, alta) {
  if (alta === null || alta === undefined) return;
  for (const z of ["5", "6", "8", "P"]) {
    const v = s.get("V" + z) || 0, x = s.get("X" + z) || 0, tot = v + x;
    if (!tot || !C.combo.has("V" + z) || !C.combo.has("X" + z)) continue;
    const o = ((v + 0.02 * tot) / (x + 0.02 * tot)) * Math.exp(alta);
    s.set("V" + z, (tot * o) / (1 + o)); s.set("X" + z, tot / (1 + o));
  }
}
function propComb(a) {
  const pall = a.x.c.player === setterDi(a.x.f, a.t);
  const ammessa = (v) => C.combo.has(v) && (pall ? COMB_PALL.some(([c]) => c === v) : v !== "PP");
  const s = new Map(dist(C.mod.comb, a, 5).v.filter((x) => ammessa(x.v)).map((x) => [x.v, x.p]));
  pesaPalla(s, a.alta);
  // palleggiatore senza storico sufficiente: frequenze generali, con peso minore di quelle del contesto
  if (pall) for (const [c, k] of COMB_PALL) if (ammessa(c) && !s.has(c)) s.set(c, (0.1 * k) / COMB_PALL_TOT);
  const tot = [...s.values()].reduce((x, y) => x + y, 0) || 1;
  return [...s.entries()].map(([v, k]) => ({ v, p: k / tot })).sort((x, y) => y.p - x.p).slice(0, 3);
}
function propCall(a) {
  const centro = attaccoAlCentro(a);
  // centrale senza combinazione: la base si stima dalla sua combinazione più probabile
  const nxt = a.x.c.combo || (centro && (propComb(a).find((p) => comboDelCentrale(p.v)) || {}).v) || "";
  const x = { nxt, rot: String(spos(a.e ? a.e.f : a.x.f, a.t)), rq: a.rq, t: a.t };
  const comp = basiCompatibili(a);
  const r = combina(dist(C.mod.call, x, 5), dist(C.loc.call, x, 3), 1, comp ? (v) => comp.includes(v) : centro ? (v) => v !== "KE" : null);
  // basi compatibili mai viste in questo contesto: in coda, con probabilità minima
  if (comp) for (const k of comp) if (!r.some((p) => p.v === k)) r.push({ v: k, p: 0 });
  return r.slice(0, 3);
}
/* pulsanti delle proposte con il valore attuale sempre fra le tre (l'utente 2026-11-12: "la base che seleziono non
 * sempre si vede in viola se non era fra le opzioni"): se il codice scritto non è proposto prende il posto della terza */
function conAttuale(props, cur, ok) {
  if (!cur || !ok(cur) || props.some((p) => p.v === cur)) return props;
  const out = props.slice(0, 2);
  out.push({ v: cur, p: null });
  return out;
}
const opzComb = (a) => conAttuale(propComb(a), a.x.c.combo, (v) => C.combo.has(v));
const opzCall = (a) => conAttuale(propCall(a), a.e && a.e.c.combo, (v) => C.call.has(v));
const propBatt = (b) => (b.r ? combina(dist(C.mod.batt, b, 5), dist(C.loc.batt, { ...b, t: b.r.c.team }, 2)) : []);
/* zona di partenza della battuta (l'utente 2026-10-18: "nelle battute manca la zona di partenza"; AQ26 - JON 172 su 174
 * senza). Dal battitore: le sue battute della stessa partita che hanno la zona (dal file o confermate), poi le zone più
 * usate nelle partite dello storico. Misurato sulle 9 partite di Sync, ogni partita in ordine imparando dalle battute
 * già confermate: giusta al primo colpo 72%, fra le prime tre 85% (il battitore usa la sua zona nel 79% dei casi). */
const ZP = ["1", "5", "6", "7", "9"];
function propZp(b) {
  const s = new Map();
  for (const y of C.S) if (y !== b && y.x.c.team === b.x.c.team && y.x.c.player === b.x.c.player && ZP.includes(y.x.c.start)) s.set(y.x.c.start, (s.get(y.x.c.start) || 0) + 1);
  const nl = [...s.values()].reduce((a, v) => a + v, 0);
  const g = C.mod.zp.size ? C.mod.zp : new Map([["1", 4], ["5", 4], ["6", 2], ["7", 1], ["9", 1]]);
  const ng = [...g.values()].reduce((a, v) => a + v, 0);
  // le battute dello stesso battitore in questa partita contano più dello storico (che decide solo senza di esse)
  const out = ZP.map((z) => ({ v: z, p: (nl ? (s.get(z) || 0) / nl : 0) * 3 + (g.get(z) || 0) / ng }));
  const tot = out.reduce((a, x) => a + x.p, 0) || 1;
  return out.map((x) => ({ v: x.v, p: x.p / tot })).sort((a, b2) => b2.p - a.p).slice(0, 3);
}
/* zona di partenza sulla battuta e sulla ricezione collegata; con un arrivo già messo, partenza della direzione rifatta */
function partenzaS(b, z) {
  cambia(b.x, (c) => { c.start = z; });
  if (b.r) cambia(b.r, (c) => { c.start = z; });
  b.zp = z;
  const p0 = SE.puntoPartenza("S", z);
  for (const x of [b.x, b.r].filter(Boolean)) { const f = C.righe[x.i]; if (f[6] && p0) f[4] = p0; }
  return true;
}
/* la base si chiede sulle alzate del primo attacco dopo ricezione #, +, ! e − (decisione dell'utente) */
const vuoleBase = (a) => a.fase === "r" && !!a.rq && "#+!-".includes(a.rq) && !(!a.e && a.x.c.player === setterDi(a.x.f, a.t));

// ------------------------------------------------------------------ abbinamento per scambio
/* firma di un attacco o di una battuta: set, punteggio prima dello scambio, squadra, giocatore, timecode */
const firmaDi = (x) => `${x.sc.set}|${x.sc.pt}|${x.x.c.team}|${x.x.c.player}|${tempo(x.x.f) ?? ""}`;
/* livelli dell'abbinamento: firma intera (il timecode distingue due attacchi dello stesso giocatore nello stesso
 * scambio); senza timecode (timecode cambiato, file sync); senza punteggio (punto aggiunto o tolto prima); solo
 * set e squadra (giocatore cambiato); alla fine, in un tratto rimasto senza ancore con lo stesso numero di voci,
 * per posizione */
const pezzi = (s, k) => { const p = s.split("|"); return k.map((i) => p[i] ?? "").join("|"); };
const LIV_FIRMA = [(s) => s, (s) => pezzi(s, [0, 1, 2, 3]), (s) => pezzi(s, [0, 2, 3]), (s) => pezzi(s, [0, 2])];
/* abbina due elenchi di firme (prima / dopo una modifica, oppure file sync / file aperto):
 * m[i] = indice in b della voce i di a, −1 se non c'è più (attacco tolto) */
function allinea(a, b) {
  const m = new Array(a.length).fill(-1);
  const giro = (a0, a1, b0, b1, L) => {
    if (a0 >= a1 || b0 >= b1) return;
    if (L === LIV_FIRMA.length) {
      if (a1 - a0 === b1 - b0) for (let k = 0; k < a1 - a0; k++) m[a0 + k] = b0 + k;
      return;
    }
    const ka = a.slice(a0, a1).map(LIV_FIRMA[L]), kb = b.slice(b0, b1).map(LIV_FIRMA[L]);
    const n = ka.length, q = kb.length, W = q + 1, D = new Uint16Array((n + 1) * W);
    for (let i = n - 1; i >= 0; i--) for (let j = q - 1; j >= 0; j--)
      D[i * W + j] = ka[i] === kb[j] ? D[(i + 1) * W + j + 1] + 1 : Math.max(D[(i + 1) * W + j], D[i * W + j + 1]);
    let i = 0, j = 0, pi = 0, pj = 0;
    while (i < n && j < q) {
      if (ka[i] === kb[j]) { giro(a0 + pi, a0 + i, b0 + pj, b0 + j, L + 1); m[a0 + i] = b0 + j; i++; j++; pi = i; pj = j; }
      else if (D[(i + 1) * W + j] >= D[i * W + j + 1]) i++;
      else j++;
    }
    giro(a0 + pi, a1, b0 + pj, b1, L + 1);
  };
  giro(0, a.length, 0, b.length, 0);
  return m;
}
function rimappa(R, m) {
  const out = {};
  for (const [k, v] of Object.entries(R || {})) { const j = m[+k]; if (j >= 0) out[j] = v; }
  return out;
}
/* il registro ha le chiavi per ordine di attacchi e battute: se il file è cambiato dall'ultimo salvataggio
 * (attacco inserito o tolto qui o in Rilevazione sul file corretto, giocatore cambiato…) le chiavi seguono
 * l'attacco, non la posizione. Le firme salvate dicono com'era il file. */
function riallineaRegistro() {
  const nuove = { A: C.A.map(firmaDi), S: C.S.map(firmaDi) };
  const F = C.reg.firme;
  C.mappa = null;
  if (F && Array.isArray(F.A) && Array.isArray(F.S) && (F.A.join(";") !== nuove.A.join(";") || F.S.join(";") !== nuove.S.join(";"))) {
    const mA = allinea(F.A, nuove.A), mS = allinea(F.S, nuove.S);
    C.reg.A = rimappa(C.reg.A, mA); C.reg.S = rimappa(C.reg.S, mS);
    const su = (D, m) => D && new Set([...D].map((n) => m[n]).filter((j) => j >= 0));
    C.tDubbi = su(C.tDubbi, mA); C.sDubbi = su(C.sDubbi, mS);
    C.mappa = { A: mA, S: mS };
  }
  const cambiate = !F || C.mappa;
  C.reg.firme = nuove;
  // registro riallineato (o senza firme): si salva subito, così le firme sul disco descrivono il file
  if (cambiate && C.d && C.d.esiste) sporca();
}
/* stime del motore abbinate per scambio: [{t, liv}] per ogni attacco (o battuta) del file aperto, null se non c'è */
function stimeAbbinate(stime, fondamentale, elenco) {
  if (!stime || !C.motore.righe) return elenco.length === (stime || []).length ? stime : null;
  const S = [];
  for (const sc of scambi(C.motore.righe.map((f) => { const g = f.slice(); while (g.length < 26) g.push(""); return g; })))
    for (const x of sc.codes) if (x.c.skill === fondamentale) S.push(firmaDi({ x, sc }));
  if (S.length !== stime.length) return elenco.length === stime.length ? stime : null;
  const m = allinea(S, elenco.map(firmaDi)), out = new Array(elenco.length).fill(null);
  m.forEach((j, k) => { if (j >= 0) out[j] = stime[k]; });
  return out;
}

// ------------------------------------------------------------------ attacchi non scritti (motore)
/* Scambi in cui il motore vede un'azione che i codici non spiegano (sincronizza.cerca_mancanti: guadagno del
 * piazzamento con un'azione libera in più). Misurato togliendo attacchi veri dalle partite di addestramento: soglia 4
 * = 46% degli attacchi tolti ritrovati nel punto giusto, 4% degli scambi intatti segnalati. Si mostrano sopra la
 * soglia delle Preferenze (cr.sogliaMancanti); sparisce se nello scambio ci sono più A/F di quando è stato cercato
 * (attacco aggiunto) o se si segna "Nessun attacco mancante" (registro: mancanti[set|punteggio] = "no"). Ogni
 * scambio si mostra sull'attacco più vicino al momento indicato. */
const SOGLIA_MANCANTI = Number(Pref.get("cr.sogliaMancanti")) || 4;
function sospetti() {
  C.sosp = []; C.sospPerN = new Map();
  const M = (C.motore && C.motore.mancanti) || [];
  const no = C.reg.mancanti || {};
  for (const e of M) {
    if (e.gain < SOGLIA_MANCANTI) continue;
    const key = `${e.set}|${e.pt}`;
    if (no[key]) continue;
    const sc = C.scambi.find((s) => s.set === String(e.set) && s.pt === e.pt);
    if (!sc) continue;
    if (sc.codes.filter((x) => "AF".includes(x.c.skill)).length > e.naf) continue;   // attacco già aggiunto
    // attacco su cui mostrarlo: nello scambio l'ultimo prima del momento, altrimenti il più vicino nella partita
    const nello = C.A.filter((a) => a.sc === sc);
    let a = nello.filter((x) => (tempo(x.x.f) ?? 0) <= e.t).pop() || nello[0];
    if (!a) a = C.A.reduce((m, x) => (m && Math.abs((tempo(m.x.f) ?? 1e9) - e.t) <= Math.abs((tempo(x.x.f) ?? 1e9) - e.t) ? m : x), null);
    if (!a) continue;
    const s = { key, sc, t: e.t, team: e.team, gain: e.gain, a };
    C.sosp.push(s);
    if (!C.sospPerN.has(a.n)) C.sospPerN.set(a.n, s);
  }
}
const sospettoDi = (it) => (C.pass === "A" && it && C.sospPerN ? C.sospPerN.get(it.n) : null);
function nessunMancante(s) {
  C.reg.mancanti = Object.assign(C.reg.mancanti || {}, { [s.key]: "no" });
  sospetti(); sporca(); disegnaTutto();
}
/* ricerca nel motore (sync invariato): poi la partita si rilegge e si torna sullo stesso attacco */
async function cercaMancanti() {
  try { await api("/api/motore/mancanti", { path: C.d.path }); }
  catch (e) { return toast(e.message, true); }
  toast("Ricerca degli attacchi non scritti avviata");
  const bp = $("#b-persi-cerca");
  bp.dataset.lavoro = "1"; bp.disabled = true;
  const fine = () => { delete bp.dataset.lavoro; bp.disabled = false; };
  const giro = async () => {
    const s = await api("/api/motore/stato?path=" + encodeURIComponent(C.d.path)).catch(() => null);
    const l = s && s.lavoro;
    if (l && l.stato === "in corso") { $("#b-persi-cerca").textContent = l.messaggio || "Ricerca in corso…"; return setTimeout(giro, 2000); }
    fine();
    if (l && l.stato === "errore") { toast("Ricerca non riuscita: " + (l.messaggio || ""), true); return disegnaTutto(); }
    await salvaSeServe();
    const firme = items().map(firmaDi), k = C.cur;
    C.passoRitorno = C.passo;
    await apri(C.d.path, () => { const m = allinea(firme, items().map(firmaDi)); return m[k] >= 0 ? m[k] : 0; });
    C.filtro = C.sosp.length ? "persi" : C.filtro;
    disegnaTutto();
    toast(`${C.sosp.length} scambi con un possibile attacco non scritto`);
  };
  setTimeout(giro, 1500);
}

// ------------------------------------------------------------------ apertura
function analizza() {
  C.A = []; C.S = [];
  for (const sc of scambi(C.righe)) {
    const k = contesto(sc);
    for (const a of k.att) { a.n = C.A.length; a.sc = sc; C.A.push(a); }
    for (const b of k.batt) { b.n = C.S.length; b.sc = sc; C.S.push(b); }
  }
  riallineaRegistro();
  C.scambi = scambi(C.righe);
  sospetti();
  // zona di partenza prima della combinazione scelta (vedi applicaCombo)
  for (const a of C.A) { const z0 = (C.reg.A[a.n] || {}).z0; if (z0 !== undefined) a.z = z0; }
  // tempi del motore abbinati per scambio: un attacco inserito dopo la sincronizzazione resta senza stima,
  // gli altri la tengono
  const T = C.motore && stimeAbbinate(C.motore.tempi, "A", C.A);
  C.motoreOk = !!T && T.filter(Boolean).length >= C.A.length * 0.5;
  if (C.motoreOk) C.A.forEach((a, k) => { if (T[k]) { a.tm = T[k][0]; a.tmLiv = T[k][1]; a.alta = T[k][2] ?? null; } });
  if (!C.tDubbi) C.tDubbi = conPassata("A", () => new Set(C.A.filter((a) => (C.reg.A[a.n] || {}).t || dubbioT(a)).filter((a) => a.tm !== undefined).map((a) => a.n)));
  // battute ritrovate nel video dal motore (scout dei colleghi con la battuta non allineata, 2026-11-16): A = scout, B = motore
  const B = C.motore && stimeAbbinate(C.motore.battute, "S", C.S);
  C.batOk = !!B && B.some((x) => x && x[0] !== null);
  if (C.batOk) C.S.forEach((b, k) => { if (B[k]) { b.tm = B[k][0]; b.tmLiv = B[k][1]; } });
  if (!C.sDubbi) C.sDubbi = conPassata("S", () => new Set(C.S.filter((b) => b.tm !== undefined && b.tm !== null && ((C.reg.S[b.n] || {}).t || dubbioT(b))).map((b) => b.n)));
  // due attacchi dello stesso scambio sullo stesso secondo: il timecode è da decidere (A/B o F12), se non è già confermato
  for (const a of C.A) {
    const t = tempo(a.x.f);
    if (t !== null && (C.reg.A[a.n] || {}).t !== "c" && C.A.some((b) => b !== a && b.sc === a.sc && tempo(b.x.f) === t)) C.tDubbi.add(a.n);
  }
  tabellePartita();
}
async function apri(path, ritorno = null) {
  $("#scelta").classList.add("hidden"); $("#lavoro").classList.remove("hidden");
  $("#azione").innerHTML = `<span class="small">Apertura della partita e calcolo delle proposte…</span>`;
  let d;
  try { d = await api("/api/correzione/apri?path=" + encodeURIComponent(path)); }
  catch (e) { toast(e.message, true); return elenco(); }
  Conflitto.chiudi();
  C.d = d; C.righe = d.righe.map((f) => { const g = f.slice(); while (g.length < 26) g.push(""); return g; });
  C.reg = Object.assign({ A: {}, S: {} }, d.registro || {});
  C.motore = d.motore || null; C.tDubbi = null; C.sDubbi = null;
  C.combo = new Map((d.tab_combinazioni || []).map((c) => [c.codice.toUpperCase(), c]));
  C.call = new Map((d.tab_chiamate || []).map((c) => [c.codice.toUpperCase(), c]));
  C.pall = null;
  C.mod = allena(d.storico || []);
  C.pall = {};
  for (const t of ["*", "a"]) C.pall[t] = new Set(((d.squadre[t] || {}).giocatori || []).filter((g) => String(g.ruolo) === "5").map((g) => g.numero));
  C.dirty = false;
  store.set("cr.ultima", d.path); store.set("partita.attiva", d.path);
  history.replaceState(null, "", "/correzione?path=" + encodeURIComponent(d.path));
  $("#titolo").textContent = `${d.squadre["*"].nome || "?"} – ${d.squadre.a.nome || "?"}`;
  applicaColoriPartita(d.squadre);
  const nf = (x) => esc((x || "").split(/[\\/]/).pop());
  $("#dove").innerHTML = (d.esiste ? `Aperto: <b>File corretto</b> · ${nf(d.aperto)}<br>Origine: Scout · ${nf(d.path)}`
    : `Aperto: <b>Scout</b> · ${nf(d.path)}<br>Salvataggio in: <b>File corretto</b> · ${nf(d.salva_in)} <span class="crea">(creato al primo salvataggio)</span>`)
    + `<br>Timecode B: ${C.motore ? "stima del motore" : "nessuna stima del motore"}`
    + `<br>Proposte da ${C.mod.file} partite (stagione e addestramento)`;
  if (!C.combo.size) toast("La partita non è in una stagione con combinazioni: le proposte non sono disponibili", true);
  C.squadra = store.get("cr.squadra." + d.path, "tutte");
  $$("#squadra button").forEach((b) => { if (b.dataset.s !== "tutte") b.textContent = sq(b.dataset.s); b.title = b.dataset.s === "tutte" ? "Attacchi e battute di entrambe le squadre" : "Solo attacchi e battute di " + sq(b.dataset.s); });
  analizza();
  registroDaFile();
  automaticiScaduti();
  C.mst = await api("/api/motore/stato?path=" + encodeURIComponent(d.path)).catch(() => null);
  C.passo = C.passoRitorno || passoIniziale();   // tornando dalla Rilevazione si resta nel passo di prima
  C.passoRitorno = null;
  if (C.passo === 2) preparaAuto();
  C.cur = 0;
  setupVideo();
  disegnaTutto();
  vaiA(ritorno ? ritorno() : primoDaFare(), true);
  aggiornaStato();
}

// ------------------------------------------------------------------ Rilevazione sul file corretto
/* Correzioni libere come in Rilevazione (l'utente 2026-12-06: "se mi accorgo che c'è un errore dobbiamo poter
 * fixare al volo, come faccio in rilevazione"): la Rilevazione vera, incorporata, sul File corretto e già sul
 * codice scelto. Tornando qui la partita si rilegge; registro e stime seguono gli attacchi (abbinamento per
 * scambio), e si torna allo stesso attacco o battuta. */
async function apriRilevazione(riga) {
  const it = items()[C.cur];
  if (riga === undefined) riga = it ? it.x.i : 0;
  C.dirty = true;                                      // crea il file corretto se non c'è ancora
  await salva();
  if (C.dirty) return toast("Salvataggio non riuscito: Rilevazione non aperta", true);
  video.pause();
  C.ril = { firme: items().map(firmaDi), k: C.cur, pass: C.pass, passo: C.passo };
  // video del Post-scout se è vicino al codice scelto, altrimenti il timecode del codice (1 s prima)
  const tr = tempo(C.righe[riga] || []), tv = video.currentTime || 0;
  const t = Math.max(0, Math.floor(tr === null || Math.abs(tv - tr) < 20 ? tv : tr - 1));
  $("#ril-frame").src = `/scout?incorporato=1&path=${encodeURIComponent(C.d.salva_in)}&riga=${riga}&t=${t}`;
  $("#ril").classList.remove("hidden");
}
async function chiudiRilevazione() {
  const w = $("#ril-frame").contentWindow;
  try { if (w && w.primaDiUscire) await w.primaDiUscire(); }
  catch (e) { toast("Salvataggio della Rilevazione non riuscito: " + e.message, true); return; }
  $("#ril").classList.add("hidden");
  $("#ril-frame").src = "about:blank";
  const r = C.ril; C.ril = null;
  if (r) { C.pass = r.pass; C.passoRitorno = r.passo; }
  await apri(C.d.path, r && (() => {
    const m = allinea(r.firme, items().map(firmaDi));
    for (let k = r.k; k >= 0; k--) if (m[k] >= 0) return m[k];   // attacco tolto: quello prima
    return 0;
  }));
}
$("#ril-chiudi").onclick = chiudiRilevazione;

/* Una sola schermata anche per le partite rilevate dall'utente (2026-10-15, la Revisione video è unita qui):
 * alla prima apertura (registro vuoto), per la squadra che ha le combinazioni su almeno metà degli attacchi
 * il file è suo e completo, quindi i campi già pieni valgono come confermati. Restano da fare i campi vuoti
 * e i tempi lontani dalla proposta del motore. Nei file dei colleghi (combinazioni assenti) non cambia niente. */
function registroDaFile() {
  if (Object.keys(C.reg.A).length || Object.keys(C.reg.S).length) return;
  for (const t of ["*", "a"]) {
    const A = C.A.filter((a) => a.t === t);
    if (!A.length || A.filter((a) => a.x.c.combo).length < A.length / 2) continue;
    for (const a of A) {
      const r = {};
      if (a.x.c.combo) r.comb = "c";
      if (a.e && /^K/.test(a.e.c.combo)) r.base = "c";
      if (a.x.c.end) r.arr = "c";
      if (a.x.c.ext) r.est = "c";
      if (Object.keys(r).length) C.reg.A[a.n] = r;
    }
    for (const b of C.S.filter((b) => b.t === t)) if (b.x.c.end) C.reg.S[b.n] = { arr: "c" };
    C.fileSuo = (C.fileSuo || []).concat(t);
  }
}

// ------------------------------------------------------------------ percorso a passi
/* Post-scout in tre passi (l'utente 2026-10-15: "il processo è troppo contorto, chi fa cosa"; "così mi guardo due
 * volte lo stesso spezzone" → tempi e completamento in un passo solo):
 *   1 Prepara: lo fa il programma (analisi del video e tempi; a te solo la calibrazione, una volta)
 *   2 Rivedi gli attacchi: tocca a te, un attacco alla volta, il momento A/B solo dove serve e poi il resto
 *   3 Fine: file corretto pronto, e se i tempi sono giusti la partita insegna al programma */
function statoPrepara() {
  const s = C.mst;
  if (!s) return { ok: false, t: "stato non disponibile" };
  const lav = s.lavoro && s.lavoro.stato === "in corso";
  const corso = (s.passi || []).filter((p) => p.stato === "incorso");
  if (C.prepAvvio) return { ok: false, run: true, t: "avvio preparazione…" };
  if (corso.length || lav) {
    if (corso.length) return { ok: false, run: true, t: `analisi del video ${Math.min(...corso.map((p) => p.pct))}%` };
    const pct = s.lavoro.avanzamento || 0;
    return { ok: false, run: true, t: pct > 2 ? `timecode ${pct}%` : (s.lavoro.messaggio || "timecode in elaborazione…") };
  }
  if (C.motoreOk || s.sync) return { ok: true, t: "fatto" };
  if (!s.video_ok) return { ok: false, t: "video assente" };
  if (s.lavoro && s.lavoro.stato === "errore") return { ok: false, err: true, t: "errore" };
  if ((s.passi || []).some((p) => p.stato === "errore")) return { ok: false, err: true, t: "errore analisi" };
  if (!s.calibrazione.fatta) return { ok: false, t: "calibrazione del campo richiesta" };
  return { ok: false, t: "da completare" };
}
function passoIniziale() {
  if ((C.reg || {}).fine) return 3;
  const sp = statoPrepara();
  return sp.ok || store.get("cr.saltaPrep." + C.d.path, false) ? 2 : 1;
}
function nDaFare() { return items().filter((it) => !completo(it)).length; }
function disegnaPassi() {
  if (!C.d) return;
  const sp = statoPrepara(), L = items(), n = nDaFare();
  const P = [
    { k: 1, t: "Preparazione", d: "automatico · " + sp.t, ok: sp.ok },
    { k: 2, t: C.pass === "A" ? "Revisione attacchi" : "Revisione battute", d: `manuale · ${n ? n + " da completare su " + L.length : "completato"}`, ok: !n },
    { k: 3, t: "Chiusura", d: "salvataggio e addestramento del modello (opzionale)", ok: !!(C.reg || {}).fine || (C.passo === 3 && C.pass === "A" && !n) },
  ];
  $("#passi").innerHTML = P.map((p) => `<button class="cr-passo ${p.ok ? "fatto" : ""} ${C.passo === p.k ? "ora" : ""}" data-k="${p.k}"><span class="n">${p.ok ? "✓" : p.k}</span><b>${p.t}</b><small>${esc(p.d)}</small></button>`).join("");
  $$("#passi .cr-passo").forEach((b) => b.onclick = () => vaiPasso(Number(b.dataset.k)));
  const solo = C.passo !== 2;
  $(".cr-sx").classList.toggle("solo-pannello", solo);
  $("#pannello").classList.toggle("hidden", !solo);
  if (C.passo === 1) disegnaPrepara(); else if (C.passo === 3) disegnaFine();
}
function vaiPasso(k) {
  C.passo = k;
  if (k === 2) preparaAuto(); else video.pause();
  disegnaTutto();
  if (k === 2) { vaiA(primoDaFare(), true); $("#q").focus(); }
}
/* le alzate mancanti e la seconda linea 1/6/5 le mette il programma da solo entrando nel passo 2 */
function preparaAuto() {
  const manc = LA().filter((a) => !a.e && !SENZA_ALZATA.has(a.x.c.combo) && setterDi(a.x.f, a.t) && a.x.c.player !== setterDi(a.x.f, a.t));
  const sec = LA().filter((a) => !a.x.c.combo && SECONDA[a.x.c.start]);
  if (!manc.length && !sec.length) return momentiSicuri();
  for (const a of sec) cambia(a.x, (c) => { c.start = SECONDA[c.start]; });
  for (const a of manc.slice().sort((x, y) => y.x.i - x.x.i)) {
    const f = C.righe[a.x.i], st = setterDi(f, a.t), t = tempo(f), g = f.slice();
    g[0] = SE.toString({ ...SE.emptyCode(), team: a.t, player: st, skill: "E", type: a.x.c.type || "H", eval: C.evE });
    g[1] = g[2] = g[3] = g[4] = g[5] = g[6] = "";
    let prec = null;
    for (let j = a.x.i - 1; j >= 0 && prec === null; j--) if (isCod(C.righe[j][0])) prec = tempo(C.righe[j]);
    g[12] = t === null ? "" : String(Math.min(t, Math.max(t - 1, prec ?? 0)));
    C.righe.splice(a.x.i, 0, g);
  }
  const cur = C.cur;
  analizza(); C.cur = cur; sporca();
  const nm = momentiSicuri(true);
  toast(`Inserite ${manc.length} alzate mancanti${sec.length ? ` e ${sec.length} zone di seconda linea` : ""}${nm ? ` , ${nm} timecode della stima motore applicati (affidabilità alta, filtro Automatiche)` : ""}`);
}
/* momenti con stima alta: sulle scelte dell'utente in PAP-JON (2026-10-15) B 6 volte su 6 con stima alta, 5 su 6 media,
 * 5 su 9 bassa. Con stima alta il programma sceglie B da solo ("Automatico", filtro Automatiche); il tasto A lo annulla. */
function momentiSicuri(zitto) {
  if (!C.motoreOk) return;
  const L = conPassata("A", () => {
    const X = !Pref.get("cr.bAutomatico") ? [] : LA().filter((a) => a.tmLiv === "alta" && dubbioT(a) && !regDi(a).t && fraIVicini(a, a.tm));
    for (const a of X) { metteMotore(a, a.tm); setReg(a, "t", "a"); }
    return X;
  });
  // battute ritrovate nel video con affidabilità alta: B automatico anche lì (insieme ai suoi attacchi, se no l'ordine salta)
  const LB = !C.batOk ? [] : conPassata("S", () => {
    const X = !Pref.get("cr.bAutomatico") ? [] : LS().filter((b) => b.tmLiv === "alta" && dubbioT(b) && !regDi(b).t);
    for (const b of X) { metteMotore(b, b.tm); setReg(b, "t", "a"); }
    return X;
  });
  if (L.length || LB.length) sporca();
  if ((L.length || LB.length) && !zitto) {
    toast(`${L.length + LB.length} timecode della stima motore applicati (affidabilità alta${LB.length ? `, di cui ${LB.length} battute` : ""}) · verifica dal filtro Automatiche`);
  }
  return L.length + LB.length;
}
/* un tempo applicato in automatico deve stare fra l'attacco prima e quello dopo dello stesso scambio (l'utente
 * 2026-10-18, AQ26 - JON set 2 sul 6-10: a11AH-V5 portato in automatico a 3165, lo stesso secondo di *11AH#V5) */
function fraIVicini(a, m) {
  const L = C.A.filter((b) => b.sc === a.sc), k = L.indexOf(a);
  const tp = k > 0 ? tempo(L[k - 1].x.f) : null, tn = k < L.length - 1 ? tempo(L[k + 1].x.f) : null;
  return (tp === null || m > tp) && (tn === null || m < tn);
}
/* tempi automatici di un file sync vecchio: se il file sync è stato rigenerato e propone un altro tempo, si torna
 * a quello dello scout (t0) e l'attacco torna da decidere; momentiSicuri riapplica la proposta nuova se è sicura.
 * Successo con AQ26 - JON: i tempi automatici venivano dal file sync con i lati del campo invertiti. */
function automaticiScaduti() {
  if (!C.motoreOk) return 0;
  let n = 0;
  for (const a of C.A) {
    const r = C.reg.A[a.n];
    if (!r || r.t !== "a" || a.tm === null || a.tm === undefined) continue;
    // ancora valido: uguale alla stima attuale e fra l'attacco prima e quello dopo
    if (tempo(a.x.f) === a.tm && fraIVicini(a, a.tm)) continue;
    if (r.t0) {
      C.righe[a.x.i][12] = String(r.t0.a);
      if (a.e) C.righe[a.e.i][12] = r.t0.e !== undefined ? r.t0.e : String(Math.max(0, r.t0.a - 1));
      a.dopo.forEach((y, k) => { if (r.t0.d[k] !== undefined) C.righe[y.i][12] = r.t0.d[k]; });
    }
    delete r.t; delete r.t0;
    n++;
  }
  if (C.batOk) for (const b of C.S) {
    const r = C.reg.S[b.n];
    if (!r || r.t !== "a" || b.tm === null || b.tm === undefined || tempo(b.x.f) === b.tm) continue;
    if (r.t0) { C.righe[b.x.i][12] = String(r.t0.a); if (b.r && r.t0.r !== undefined) C.righe[b.r.i][12] = r.t0.r; }
    delete r.t; delete r.t0;
    n++;
  }
  if (n) { sporca(); toast(`${n} timecode automatici di una stima precedente del motore riportati allo scout: da validare con la stima attuale`); }
  return n;
}
function disegnaPrepara() {
  const s = C.mst || { passi: [], calibrazione: {} }, sp = statoPrepara();
  const ic = (ok, run, err) => `<i class="${ok ? "ok" : err ? "err" : run ? "run" : ""}">${ok ? "✓" : err ? "!" : run ? "…" : ""}</i>`;
  const an = s.passi || [], anOk = an.length > 0 && an.every((p) => p.stato === "fatto");
  const anCorso = an.filter((p) => p.stato === "incorso"), anRun = anCorso.length > 0;
  const anErr = !anRun && an.some((p) => p.stato === "errore");
  const anPct = anRun ? Math.min(...anCorso.map((p) => p.pct)) : 0;
  const anTxt = anOk ? "fatta"
    : anRun ? anCorso.map((p) => `${p.titolo} ${p.testo || p.pct + "%"}`).join(" · ")
    : anErr ? "errore nell'analisi" : "non eseguita";
  const lav = s.lavoro || null;
  const lavRun = !!(lav && lav.stato === "in corso");
  const tempiRun = !!C.prepAvvio || (lavRun && (!anRun || lav.tipo === "sincronizzazione"));
  const tempiErr = !tempiRun && !!(lav && lav.stato === "errore");
  const tempiOk = (C.motoreOk || !!s.sync) && !tempiRun;
  const tempiPct = lavRun ? (lav.avanzamento || 0) : 0;
  const tempiTxt = tempiOk ? "pronti"
    : C.prepAvvio ? "avvio…"
    : tempiRun ? (tempiPct > 2 ? `${tempiPct}%` : "in corso…")
    : tempiErr ? "errore"
    : anOk ? "pronti per la stima" : "dopo l'analisi";
  const inCorso = !!C.prepAvvio || anRun || lavRun;
  const progPct = anRun ? anPct : tempiPct;
  const indet = !!C.prepAvvio || (!anRun && tempiRun && tempiPct <= 2);
  const progMsg = C.prepAvvio ? (anOk ? "Avvio stima dei timecode…" : "Avvio preparazione della partita…")
    : anRun ? `Analisi del video: ${anTxt}`
    : tempiRun ? (lav.messaggio || "Stima dei timecode in corso…") : "";
  const errMsg = tempiErr ? (lav.messaggio || "Errore durante la stima dei timecode")
    : anErr ? "Errore durante l'analisi del video. Riprova con Prepara la partita." : "";
  const statoBox = inCorso
    ? `<div class="cr-prep-box" id="pp-stato">
         <div class="cr-prep-riga"><span class="cr-prep-msg">${esc(progMsg)}</span>${!indet ? `<span class="cr-prep-pct">${progPct}%</span>` : ""}</div>
         <div class="bar${indet ? " indet" : ""}"><i style="width:${indet ? 35 : progPct}%"></i></div>
         <div class="chi">${anRun ? "Elaborazione in background: SpikeLabs può essere chiuso. La pagina si aggiorna al termine." : "Elaborazione in corso: la pagina passa automaticamente alla revisione al termine."}</div>
       </div>`
    : errMsg
      ? `<div class="cr-prep-box err" id="pp-stato"><b>Preparazione non riuscita</b><div class="small">${esc(errMsg)}</div></div>`
      : "";
  const btnLbl = C.prepAvvio ? "Avvio in corso…" : anRun ? "Analisi in corso…" : tempiRun ? "Stima timecode in corso…" : "Prepara la partita";
  $("#pannello").innerHTML = `<div><h2>1 · Preparazione della partita</h2><div class="chi">Elaborazione automatica. Richiesta solo la calibrazione del campo, una volta per video.</div></div>
    <div class="righe">
      <div class="rg">${ic(s.video_ok)}<span>Video della partita</span><span class="small">${s.video_ok ? "collegato" : "manca: collegalo dalla Rilevazione"}</span></div>
      <div class="rg">${ic(s.calibrazione.fatta)}<span>Calibrazione del campo <span class="small">· manuale</span></span><span>${s.calibrazione.fatta ? `<span class="small">fatto</span>` : `<button id="pp-cal" class="primary">Calibra il campo</button>`}</span></div>
      <div class="rg">${ic(anOk, anRun, anErr)}<span>Analisi del video <span class="small">· giocatori, palla, movimento</span></span><span class="small">${esc(anTxt)}</span></div>
      <div class="rg">${ic(tempiOk, tempiRun, tempiErr)}<span>Timecode stimati dal motore</span><span class="small">${esc(tempiTxt)}</span></div>
      <div class="rg">${ic(false)}<span>Alzate mancanti <span class="small">· inserite automaticamente all'avvio della revisione</span></span><span></span></div>
    </div>
    ${statoBox}
    <div class="azioni">${sp.ok ? `<button class="primary" id="pp-vai">Revisione degli attacchi</button>`
      : `<button class="primary" id="pp-via" ${s.video_ok && s.calibrazione.fatta && !inCorso ? "" : "disabled"}>${btnLbl}</button>
         <button id="pp-salta" title="Revisione senza i timecode stimati dal motore">Revisione senza stima motore</button>`}</div>`;
  const cal = $("#pp-cal"); if (cal) cal.onclick = () => { location.href = `/calibrazione?path=${encodeURIComponent(C.d.path)}&torna=${encodeURIComponent(location.pathname + location.search)}`; };
  const via = $("#pp-via");
  if (via) via.onclick = async () => {
    if (C.prepAvvio) return;
    const prima = !!(C.mst && C.mst.sync);
    C.prepAvvio = true;
    disegnaPassi();
    try {
      C.mst = await api("/api/motore/prepara", { path: C.d.path });
      C.prepAvvio = false;
      const lavOra = C.mst && C.mst.lavoro && C.mst.lavoro.stato === "in corso";
      if (!prima && C.mst && C.mst.sync && !lavOra) {
        await salvaSeServe();
        toast("Timecode stimati dal motore disponibili");
        return apri(C.d.path);
      }
      toast(anOk ? "Stima dei timecode avviata" : "Preparazione della partita avviata");
      disegnaPassi();
    } catch (e) {
      C.prepAvvio = false;
      disegnaPassi();
      toast(e.message, true);
    }
  };
  const sa = $("#pp-salta"); if (sa) sa.onclick = () => { store.set("cr.saltaPrep." + C.d.path, true); vaiPasso(2); };
  const vai = $("#pp-vai"); if (vai) vai.onclick = () => vaiPasso(2);
  clearTimeout(C.mstT);
  if (!sp.ok) {
    const path = C.d.path;
    const attesa = tempiRun ? 1000 : anRun ? 2500 : 4000;
    C.mstT = setTimeout(async () => {
      if (C.passo !== 1 || !C.d || C.d.path !== path) return;
      const prima = !!(C.mst && C.mst.sync);
      const primaErr = !!(C.mst && C.mst.lavoro && C.mst.lavoro.stato === "errore");
      C.mst = await api("/api/motore/stato?path=" + encodeURIComponent(path)).catch(() => C.mst);
      if (C.passo !== 1 || !C.d || C.d.path !== path) return;
      const lavOra = !!(C.mst && C.mst.lavoro && C.mst.lavoro.stato === "in corso");
      if (!prima && C.mst && C.mst.sync && !lavOra) {
        await salvaSeServe();
        toast("Timecode stimati dal motore disponibili");
        return apri(path);
      }
      if (!primaErr && C.mst && C.mst.lavoro && C.mst.lavoro.stato === "errore") {
        toast("Preparazione non riuscita: " + (C.mst.lavoro.messaggio || "errore"), true);
      }
      disegnaPassi();
    }, attesa);
  }
}
function disegnaFine() {
  // i conti non dipendono dal fondamentale aperto: con Battute aperto si leggevano gli attacchi nel registro delle battute
  const nA = LA().length, fA = conPassata("A", () => LA().filter(completo).length);
  const nS = LS().length, fS = conPassata("S", () => LS().filter(completo).length);
  const s = C.mst || {}, ins = !!s.insegna;
  $("#pannello").innerHTML = `<div><h2>3 · Chiusura</h2><div class="chi">Il lavoro è salvato in «${esc((C.d.salva_in || "").split(/[\\/]/).pop())}». Lo scout originale non è cambiato.</div></div>
    <div class="righe">
      <div class="rg"><i class="${fA === nA ? "ok" : ""}">${fA === nA ? "✓" : ""}</i><span>Attacchi revisionati</span><span class="small">${fA} su ${nA}</span></div>
      <div class="rg"><i class="${fS === nS ? "ok" : ""}">${fS === nS ? "✓" : ""}</i><span>Battute revisionate <span class="small">· zone di partenza e arrivo (opzionale)</span></span><span class="small">${fS} su ${nS} · <a href="#" id="pf-batt" style="color:var(--accent)">revisione battute</a></span></div>
    </div>
    <div><b>Usare la partita per l'addestramento del modello?</b><div class="chi">Solo con i timecode degli attacchi validati: migliora la stima, soprattutto in impianti nuovi.</div>
      <div class="seg" id="pf-ins" style="margin-top:6px"><button data-v="si" class="${ins ? "on" : ""}">Sì, timecode validati</button><button data-v="no" class="${ins ? "" : "on"}">No</button></div></div>
    <div class="azioni"><button class="primary" id="pf-partite">Torna alle partite</button><button id="pf-rivedi">Riapri la revisione attacchi</button></div>`;
  if (fA === nA && !(C.reg || {}).fine) { C.reg.fine = true; sporca(); }
  $("#pf-partite").onclick = async () => { await salvaSeServe(); location.href = "/"; };
  $("#pf-rivedi").onclick = () => { C.reg.fine = false; sporca(); C.pass = "A"; vaiPasso(2); };
  $("#pf-batt").onclick = (e) => { e.preventDefault(); C.pass = "S"; store.set("cr.passata", "S"); vaiPasso(2); };
  $$("#pf-ins button").forEach((b) => b.onclick = async () => {
    try { C.mst = await api("/api/motore/insegna", { path: C.d.path, usa: b.dataset.v === "si" }); disegnaFine(); toast(b.dataset.v === "si" ? "Partita inclusa nel prossimo addestramento del modello" : "Partita esclusa dall'addestramento"); }
    catch (e) { toast(e.message, true); }
  });
}

// ------------------------------------------------------------------ stato dei campi
/* squadra da correggere: "*" casa, "a" ospite, "tutte" (scelta per partita); attacchi e battute di chi esegue */
const diSq = (it) => C.squadra === "tutte" || it.t === C.squadra;
const LA = () => C.A.filter(diSq), LS = () => C.S.filter(diSq);
const items = () => (C.pass === "A" ? LA() : LS());
/* per i controlli sull'altro fondamentale: regDi, campiDi e completo leggono C.pass */
function conPassata(p, fn) {
  const c = C.pass;
  C.pass = p;
  try { return fn(); } finally { C.pass = c; }
}
const campiAttivi = () => (C.pass === "A" ? CAMPI.filter(([k]) => C.campi[k]).map(([k]) => k) : ["zp", "arr", ...(C.campi.t ? ["t"] : [])]);
/* battuta sbagliata: l'arrivo non è richiesto e non si propone (in rete non c'è); fuori si può mettere con "5 1" o col clic */
const senzaArrivo = (it) => C.pass === "S" && it.x.c.eval === "=";
function campiDi(it) {
  // la base solo dove serve: alzata del primo attacco dopo ricezione # + ! −
  const k = campiAttivi().filter((k) => (k !== "base" || vuoleBase(it)) && (k !== "arr" || !senzaArrivo(it)) && (k !== "dopo" || serveDopo(it)));
  // il timecode si decide anche dove il motore propone un tempo lontano 2 s o più (richiesta 2026-10-15)
  if (daDecidereT(it) && !k.includes("t")) k.push("t");
  return k;
}
/* tempo proposto dal motore (il "- sync.dvw" della partita): solo se è lontano almeno 2 s da quello del file */
const tMotore = (it) => (it.tm !== undefined && it.tm !== null ? it.tm : null);
/* momento del file: quello dello scout anche dopo aver scelto B (salvato in t0 nel registro) */
const tFile = (it) => { const r = regDi(it); return r.t0 ? r.t0.a : tempo(it.x.f); };
const dubbioT = (it) => { const m = tMotore(it), t = tFile(it); return m !== null && t !== null && Math.abs(m - t) >= SOGLIA_AB; };
/* A/B si chiede dove il momento è da decidere e c'è la proposta del programma (anche con la spunta "Timecode
 * di tutti gli attacchi" sugli attacchi vicini: prima lì compariva solo "F12", senza confronto) */
const conAB = (it) => tMotore(it) !== null && tMotore(it) !== tFile(it) && (dubbioT(it) || campiDi(it).includes("t"));
/* file e programma sullo stesso secondo: il momento non è in dubbio (prima chiedeva A/B con A = B, niente da vedere) */
const tUguale = (it) => tMotore(it) !== null && tMotore(it) === tFile(it);
/* timecode non ancora deciso con una stima del motore diversa dallo scout: si guarda e si conferma la stima (B),
 * l'utente corregge solo se serve (2026-10-25: "quello del motore sarebbe ottimale, poi se serve fixare fixo io") */
const bDiPartenza = (it) => !regDi(it).t && tMotore(it) !== null && tMotore(it) !== tempo(it.x.f)
  && (daDecidereT(it) || campiDi(it).includes("t"));
/* timecode mostrato: la stima del motore finché non si decide, poi quello del file */
const tVisto = (it) => (bDiPartenza(it) ? tMotore(it) : tempo(it.x.f));
/* gli attacchi col tempo da decidere si fissano all'apertura: decisi (motore o file) restano nel conto come fatti */
const daDecidereT = (it) => { const D = C.pass === "A" ? C.tDubbi : C.sDubbi; return !!D && D.has(it.n); };
/* filtro "Momenti A/B": gli attacchi col momento ancora da scegliere */
const momentoAperto = (it) => daDecidereT(it) && !regDi(it).t;
/* timecode deciso: A (scout), B (stima del motore) o F12 (manuale); null se non deciso */
function sceltaT(it) {
  if (!regDi(it).t) return null;
  const t = tempo(it.x.f);
  return t === tMotore(it) ? "B" : t === tFile(it) ? "A" : "F12";
}
const regDi = (it) => (C.pass === "A" ? C.reg.A : C.reg.S)[it.n] || {};
function setReg(it, k, v) {
  const R = C.pass === "A" ? C.reg.A : C.reg.S;
  R[it.n] = Object.assign(R[it.n] || {}, { [k]: v });
}
/* il colpo già scritto nel file vale come fatto (l'utente 2026-10-15: "molte spike sono H, se non lo confermo
 * resta da completare"): si tocca solo se è P o T */
// scout = stima motore non vale come confermato (l'utente 2026-10-25: nelle partite rilevate dal vivo il timecode
// dello scout può essere sbagliato anche se coincide con la stima): si conferma con Invio o si corregge
const fatto = (it, k) => regDi(it)[k] || (k === "est" && C.pass === "A" && it.x.c.ext ? "f"
  : k === "zp" && C.pass === "S" && ZP.includes(it.x.c.start) ? "f"
  // tocchi già scritti, tutti con il giocatore: valgono come fatti (difese 00 = da completare)
  : k === "dopo" && C.pass === "A" && it.dopo && it.dopo.every((y) => y.c.player) && (it.dopo.length || !continua(it)) ? "f" : "");
const completo = (it) => campiDi(it).every((k) => fatto(it, k));
const automatico = (it) => campiDi(it).some((k) => regDi(it)[k] === "a");
/* dopo un tasto o un clic, se l'attacco è completo si passa da soli al successivo (spunta in Opzioni avanzate) */
function avantiSeCompleto() {
  const it = items()[C.cur];
  if (it && C.autoAvanti && completo(it)) avanti(); else disegnaTutto();
}
function primoDaFare() {
  const L = items(), i = L.findIndex((it) => !completo(it));
  return i < 0 ? 0 : i;
}

// ------------------------------------------------------------------ modifiche sulle righe
function cambia(x, fn) {
  const c = SE.parseNormalized(C.righe[x.i][0]);
  fn(c);
  C.righe[x.i][0] = SE.toString(c);
  x.c = c; x.f = C.righe[x.i];
}
function sporca() {
  C.dirty = true; aggiornaStato();
  clearTimeout(C.salvaT); C.salvaT = setTimeout(salva, 1500);
}
/* attacchi senza alzata (PR = rigore: nelle partite di DV4 67 su 67 senza alzata prima) */
const SENZA_ALZATA = new Set(["PR"]);
/* toglie una riga di codice e scala gli indici delle righe dopo negli scambi già analizzati (attacchi e battute
 * tengono i riferimenti {i, f, c} di sc.codes), così chi sta lavorando su C.A / C.S non resta indietro di una riga */
function togliRiga(i) {
  C.righe.splice(i, 1);
  const visti = new Set();
  for (const a of [...C.A, ...C.S]) {
    const sc = a.sc;
    if (!sc || visti.has(sc)) continue;
    visti.add(sc);
    sc.codes = sc.codes.filter((x) => x.i !== i);
    sc.codes.forEach((x) => { if (x.i > i) x.i--; });
  }
}
function applicaCombo(a, code) {
  const cb = C.combo.get(code);
  if (!cb) return false;
  // PR: l'alzata davanti (messa dal programma o dallo scout) si toglie
  if (SENZA_ALZATA.has(cb.codice) && a.e && a.e.c.skill === "E") { togliRiga(a.e.i); a.e = null; }
  // le proposte si fanno sulla zona di partenza dello scout, non su quella della combinazione scelta (l'utente
  // 2026-11-12, centrale: scelta X7, che parte da 4, le proposte diventavano quelle del posto 4, X5 100%).
  // La zona di prima resta nel registro (z0), così vale anche riaprendo il file corretto.
  const R = C.reg.A[a.n] || (C.reg.A[a.n] = {});
  if (R.z0 === undefined) R.z0 = a.z;
  cambia(a.x, (c) => {
    c.combo = cb.codice;
    if (cb.tipo) c.type = cb.tipo;
    if (cb.zona) c.start = String(cb.zona);
  });
  if (a.e) cambia(a.e, (c) => { if (cb.tipo) c.type = cb.tipo; const s = (cb.attaccante || "").replace("-", ""); if (s) c.target = s; });
  a.z = R.z0;
  // la partenza della direzione è il punto della combinazione
  if (cb.punto && C.righe[a.x.i][6]) C.righe[a.x.i][4] = cb.punto;
  collegatiA(a);                                      // partenza cambiata: muro di fronte e difese
  return true;
}
/* basi compatibili con il primo tempo del centrale (l'utente 2026-10-15): X1 → K1 o KM (spostata in 2),
 * X7 → K7, X2 → K2, XC e XD → KC o KP (spostata verso 4: primo tempo in zona 4, C o doppia C).
 * Nelle 9 partite di Sync: X1 → K1 70, KM 6 · X7 → K7 34/34 · X2 → K2 16/17 · XC → KC 76/78 · XD → KC 19, KP 8. */
const BASI_PRIMO_TEMPO = Pref.get("cr.basiPrimoTempo") || {};   // Preferenze → Post-scout → Regole dello scout
function basiCompatibili(a) {
  const L = BASI_PRIMO_TEMPO[a.x.c.combo];
  const k = L ? L.filter((c) => C.call.has(c)) : [];
  return k.length ? k : null;
}
/* attacco al centro = primo tempo del centrale: combinazione della tabella o con attaccante C; senza combinazione,
 * partenza da zona 3 di un giocatore diverso dal palleggiatore (nei file dell'utente da zona 3: KC 131, K1 103,
 * KP 11, KM 10, K7 8) */
const comboDelCentrale = (v) => !!BASI_PRIMO_TEMPO[v] || /C/.test((C.combo.get(v) || {}).attaccante || "");
function attaccoAlCentro(a) {
  const k = a.x.c.combo;
  return k ? comboDelCentrale(k) : a.x.c.start === "3" && a.x.c.player !== setterDi(a.x.f, a.t);
}
/* alla conferma della combinazione: una sola base compatibile → impostata e confermata; due → la più probabile
 * dal contesto (ricezione, rotazione), segnata Automatica. Non sovrascrive una base compatibile già confermata.
 * Se la combinazione scelta non è del centrale, la base messa in automatico si toglie. */
function baseSpeculare(a, stato) {
  if (!a.e || !vuoleBase(a)) return false;
  const comp = basiCompatibili(a), r = regDi(a), k0 = a.e.c.combo;
  if (!comp && !attaccoAlCentro(a)) {
    if (r.base === "a") { cambia(a.e, (c) => { c.combo = ""; }); delete r.base; }
    return false;
  }
  if (r.base === "c" && (comp ? comp.includes(k0) : /^K/.test(k0))) return false;
  const uno = comp && comp.length === 1, p = uno ? comp[0] : (propCall(a)[0] || {}).v;
  if (!p || !applicaBase(a, p)) return false;
  setReg(a, "base", uno ? stato : "a");
  return true;
}
/* all'arrivo su un attacco al centro la base è già selezionata (l'utente 2026-11-01), segnata Automatica; Invio la
 * conferma, 4-6 la cambiano. Una base già presente nel file o confermata resta. */
/* true se ha cambiato la partita (base automatica messa) */
function baseAlCentro(a) {
  if (C.pass !== "A" || C.passo !== 2 || !C.campi.base || !a || !a.e || !vuoleBase(a) || !attaccoAlCentro(a)) return false;
  if (regDi(a).base || /^K/.test(a.e.c.combo)) return false;
  if (baseSpeculare(a, "a")) { tabellePartita(); sporca(); return true; }
  return false;
}
function applicaBase(a, code) {
  if (!a.e || !C.call.has(code)) return false;
  cambia(a.e, (c) => { c.combo = C.call.get(code).codice; });
  return true;
}
function partenzaA(a) {
  const cb = C.combo.get(a.x.c.combo);
  return (cb && cb.punto) || SE.puntoPartenza("A", a.x.c.start) || "";
}
/* direzione dell'attacco: dal clic (p2, p1) o, se manca, dal centro della zona di arrivo */
function direzioneA(a, p2, p1) {
  const f = C.righe[a.x.i];
  if (p2) {
    const z = SE.zonaArrivo(p2);
    cambia(a.x, (c) => { c.end = z.zona; c.sub = z.sub; });
  }
  const arr = p2 || f[6] || SE.puntoArrivo(a.x.c.end, a.x.c.sub);
  if (!arr) return false;
  f[4] = partenzaA(a) || f[4]; f[6] = arr;
  f[5] = p1 !== undefined ? p1 : f[5] || "-1-1";
  collegatiA(a);
  return true;
}
/* Direzioni collegate, come la Rilevazione a ogni salvataggio (direzioniCollegate in scout-edit.js, stessa preferenza
 * "Direzioni collegate" di impostazioni.json): i muri e le difese subito dopo l'attacco seguono la sua direzione.
 * Muro → zona a rete di fronte alla partenza (MURO_DI_FRONTE); difesa (di tutte e due le squadre, come nei file di
 * DV4) → partenza, arrivo, sottozona e coordinate (campi 4-6) dell'attacco. Solo se l'attacco ha una direzione: un
 * attacco senza zone non cancella quelle dei tocchi. Il giocatore non si cambia (lo decide "Dopo l'attacco"). */
let DIREZIONI_COLLEGATE = true;
api("/api/impostazioni").then((j) => { DIREZIONI_COLLEGATE = ((j && j.valori) || {}).direzioniCollegate !== false; }).catch(() => {});
function collegatiA(a) {
  if (!DIREZIONI_COLLEGATE || !a || !a.sc) return;
  const fa = C.righe[a.x.i], c0 = a.x.c;
  if (!(c0.start || c0.end || fa[4] || fa[6])) return;
  const L = a.sc.codes, k = L.indexOf(a.x);
  if (k < 0) return;
  for (let j = k + 1; j < L.length && "BD".includes(L[j].c.skill); j++) {
    const y = L[j];
    if (y.c.skill === "B") {
      if (MURO_DI_FRONTE[c0.start]) cambia(y, (c) => { c.end = MURO_DI_FRONTE[c0.start]; });
    } else {
      cambia(y, (c) => { c.start = c0.start; c.end = c0.end; c.sub = c0.sub; });
      const g = C.righe[y.i];
      g[4] = fa[4]; g[5] = fa[5]; g[6] = fa[6];
    }
  }
}
function arrivoS(b, zona, sub, p2) {
  const z = p2 ? SE.zonaArrivo(p2) : { zona, sub: sub || "" };
  if (!z.zona) return false;
  const p0 = SE.puntoPartenza("S", b.x.c.start) || C.righe[b.x.i][4];
  const pa = p2 || SE.puntoArrivo(z.zona, z.sub);
  cambia(b.x, (c) => { c.end = z.zona; c.sub = z.sub; });
  if (b.r) cambia(b.r, (c) => { c.start = b.x.c.start; c.end = z.zona; c.sub = z.sub; });
  for (const x of [b.x, b.r].filter(Boolean)) { const f = C.righe[x.i]; f[4] = p0; f[5] = "-1-1"; f[6] = pa; }
  return true;
}

// ------------------------------------------------------------------ giocatore (G, N12)
/* numero di maglia del codice in revisione (l'utente 2026-10-15: lo scout del collega sbaglia i numeri).
 * Cambia solo il campo giocatore del codice; formazioni e altri codici restano. */
function giocatoriDi(t) { return ((C.d.squadre[t] || {}).giocatori || []).slice().sort((a, b) => a.numero - b.numero); }
/* chi = "x" attaccante (o battitore), "e" alzatore dell'alzata collegata all'attacco (l'utente 2026-10-25:
 * "posso modificare anche chi alza?") */
function impostaGiocatore(it, n, chi = "x") {
  const x = it[chi];
  if (!x) return false;
  const t = x.c.team;
  if (!giocatoriDi(t).some((g) => g.numero === n)) { toast(`Numero ${n} non presente nella rosa di ${sq(t)}`, true); return false; }
  if (n === x.c.player) return true;
  const prima = x.c.player, cur = C.cur;
  cambia(x, (c) => { c.player = n; });
  analizza(); C.cur = cur; tabellePartita(); sporca();
  toast(`${chi === "e" ? "Alzatore" : "Giocatore"} ${String(prima).padStart(2, "0")} → ${String(n).padStart(2, "0")} ${nome(t, n)}`);
  return true;
}
// ------------------------------------------------------------------ valutazione (tasti del layout, X5+ nel quadro)
/* l'utente 2026-11-02: "se in correzione voglio cambiare da ! a +". Cambia solo la valutazione del codice; la ricezione
 * segue la battuta dalla tabella dei codici composti (1.330 su 1.330 nelle partite dell'utente); muro e difese dopo
 * l'attacco non si toccano (A+ può avere muro − o /, e la difesa può non esserci): si segnalano. */
const VAL = ["#", "+", "!", "-", "/", "="];
const COLS_VAL = ["=", "/", "-", "!", "+", "#"];   // colonne della tabella dei codici composti
const COMPOSTI = SE.parseComposti();
/* di chi è il punto secondo i codici dello scambio: ultimo codice decisivo (come il controllo della Rilevazione) */
function vincitoreDaiCodici(sc) {
  for (let j = sc.codes.length - 1; j >= 0; j--) {
    const c = sc.codes[j].c;
    if (c.eval === "#" && "SAB".includes(c.skill)) return c.team;
    if (c.eval === "=" || (c.eval === "/" && "AB".includes(c.skill))) return altraSq(c.team);
  }
  return null;
}
function puntoDelloScambio(sc) {
  for (let i = sc.codes[sc.codes.length - 1].i + 1; i < C.righe.length; i++) {
    const s = C.righe[i][0] || "";
    if (isPunto(s)) return s[0];
    if (isCod(s) || /^\*\*\d+set/.test(s)) return null;
  }
  return null;
}
function impostaValutazione(it, v) {
  if (!it || it.x.c.eval === v) return;
  const prima = it.x.c.eval || "—", cur = C.cur, sc = it.sc;
  cambia(it.x, (c) => { c.eval = v; });
  const note = [];
  if (it.r) {
    const ok = COMPOSTI.table[2][COLS_VAL.indexOf(v)] || "", rv = ok[0];
    if (rv && !ok.includes(it.r.c.eval)) { cambia(it.r, (c) => { c.eval = rv; }); note.push(`ricezione ${rv}`); }
    else if (!rv) note.push(`ricezione ${codBreve(it.r.f[0])} da verificare`);
  }
  if (C.pass === "A" && it.dopo && it.dopo.length) note.push(`tocchi da verificare (Ins): ${it.dopo.map((y) => codBreve(y.f[0])).join(" ")}`);
  const vince = vincitoreDaiCodici(sc), punto = puntoDelloScambio(sc);
  const contro = vince && punto && vince !== punto;
  if (contro) note.push(`punto registrato a ${sq(punto)}, codici a favore di ${sq(vince)}`);
  analizza(); C.cur = cur; sporca();
  toast(`Valutazione ${prima} → ${v}${note.length ? " · " + note.join(" · ") : ""}`, contro);
}
/* il carattere della valutazione di un tasto: dal layout (ù → #, ì → =), oppure il carattere stesso (# con AltGr) */
function tastoValutazione(e) {
  const ch = Tasti.carattere(e);
  if (ch && VAL.includes(ch)) return ch;
  return (!e.ctrlKey && !e.altKey) || e.getModifierState("AltGraph") ? (VAL.includes(e.key) ? e.key : null) : null;
}
function cambiaGiocatore(chi = "x") {
  const it = items()[C.cur];
  if (!it) return;
  const x = it[chi];
  if (!x) return toast(chi === "e" ? "Attacco senza alzata: l'alzatore non è modificabile" : "Nessun codice", true);
  const t = x.c.team, campo = lineup(x.f, t).map(Number), pall = setterDi(x.f, t);
  // alzata: prima il palleggiatore in campo, poi i palleggiatori della rosa, poi gli altri in campo
  const peso = (g) => (chi === "e" ? (g.numero === pall) * 4 + (String(g.ruolo) === "5") * 2 : 0) + campo.includes(g.numero);
  const G = giocatoriDi(t).sort((a, b) => peso(b) - peso(a) || a.numero - b.numero);
  const RUOLO = { 1: "L", 2: "S", 3: "O", 4: "C", 5: "P" };
  dialog(`<h2>${chi === "e" ? "Alzatore" : "Giocatore"} · ${esc(codBreve(x.f[0]))}</h2>
    <p class="note">${esc(sq(t))} · in campo: ${campo.filter(Boolean).join(" ") || "—"}${chi === "e" ? ` · palleggiatore in campo: ${pall || "—"} · attacco ${esc(codBreve(it.x.f[0]))}` : ""}. Numero + Invio, oppure selezione dall'elenco. Esc annulla.</p>
    <input type="text" id="g-num" class="cr-gnum" inputmode="numeric" autocomplete="off" value="" placeholder="${x.c.player}">
    <div class="cr-glista">${G.map((g) => `<button data-n="${g.numero}" class="${g.numero === x.c.player ? "on" : ""} ${campo.includes(g.numero) ? "" : "fuori"}">
      <b>${String(g.numero).padStart(2, "0")}</b> ${esc(g.cognome || g.nome || "")} <span class="small">${RUOLO[g.ruolo] || ""}${campo.includes(g.numero) ? " · in campo" : ""}${chi === "e" && g.numero === pall ? " · palleggiatore" : ""}</span></button>`).join("")}</div>
    <div class="row-actions"><div class="grow"></div><button onclick="chiudiDialog()">Annulla</button><button class="primary" id="g-ok">Applica</button></div>`);
  const inp = $("#g-num"), fine = (n) => { if (impostaGiocatore(it, n, chi)) { chiudiDialog(); disegnaTutto(); $("#q").focus(); } };
  const evid = () => $$(".cr-glista button").forEach((b) => b.classList.toggle("sel", inp.value !== "" && b.dataset.n === String(Number(inp.value))));
  inp.oninput = () => { inp.value = inp.value.replace(/\D/g, "").slice(0, 2); evid(); };
  inp.onkeydown = (e) => { if (e.key === "Enter") { e.preventDefault(); e.stopPropagation(); if (inp.value) fine(Number(inp.value)); } };
  $$(".cr-glista button").forEach((b) => b.onclick = () => fine(Number(b.dataset.n)));
  $("#g-ok").onclick = () => inp.value && fine(Number(inp.value));
  inp.focus();
}

// ------------------------------------------------------------------ tocchi dopo l'attacco (Ins)
/* muro, difesa o copertura collegati all'attacco in revisione (l'utente 2026-10-25: "mi serve spesso, collegato a
 * quell'attacco"). Si scrivono come nel quadro della Rilevazione (a05B#, B#, D+, *07D!); senza squadra muro e
 * difesa sono degli avversari; senza numero il giocatore è proposto per specializzazione (muro di fronte alla
 * partenza dell'attacco, difesa nella zona di arrivo), altrimenti 00. Zone come nei composti: muro nella zona
 * a rete di fronte, difesa con partenza e arrivo dell'attacco. Timecode = attacco (muro e difese collegati).
 * Il registro va per ordine di attacchi e battute: inserire tocchi B/D non lo sposta. */
let parserTocchi = null;
const MURO_DI_FRONTE = { 4: "2", 3: "3", 2: "4", 7: "2", 8: "3", 9: "4" };
function chiDifende(a, team, zona) {
  const f = a.x.f, G = giocatoriDi(team);
  const ruoli = Object.fromEntries(G.map((g) => [g.numero, Number(g.ruolo) || 0]));
  const lib = G.filter((g) => g.libero || String(g.ruolo) === "1").map((g) => g.numero);
  const S0 = a.sc.codes.find((y) => y.c.skill === "S");
  return SE.difensore(zona, lineup(f, team), spos(f, team), ruoli, lib[0], !!S0 && S0.c.team === team) || 0;
}
function toccoDa(a, tok) {
  if (!parserTocchi) parserTocchi = new SE.Partita({ squadre: C.d.squadre, combinazioni: C.d.tab_combinazioni || [], chiamate: C.d.tab_chiamate || [] });
  tok = SE.maiuscole(tok);
  const conSq = /^[*a]/.test(tok), conNum = /^[*a]?\d/.test(tok);
  if (/\./.test(tok)) throw new Error(`${tok}: un tocco alla volta, senza codici composti`);
  const c = parserTocchi.parseCode(tok, { skill: "D" });
  if (!"BD".includes(c.skill)) throw new Error(`${tok}: solo muro (B) o difesa (D)`);
  const avv = a.t === "*" ? "a" : "*";
  if (!conSq) c.team = avv;
  if (!c.type) c.type = a.x.c.type || "H";
  if (c.skill === "B" && !c.end && MURO_DI_FRONTE[a.x.c.start]) c.end = MURO_DI_FRONTE[a.x.c.start];
  if (c.skill === "D" && c.team === avv && !c.start && !c.end) { c.start = a.x.c.start; c.end = a.x.c.end; c.sub = c.sub || a.x.c.sub; }
  if (!conNum) c.player = c.skill === "B" ? chiDifende(a, c.team, c.end) : c.team === avv && c.end ? chiDifende(a, c.team, c.end) : 0;
  if (c.player && !giocatoriDi(c.team).some((g) => g.numero === c.player)) throw new Error(`${tok}: numero ${c.player} non presente nella rosa di ${sq(c.team)}`);
  delete c._evalGiven;
  return c;
}
function inserisciTocchi(a, codici) {
  const fa = C.righe[a.x.i];
  for (const c of codici) {
    // il muro subito dopo l'attacco (e dopo altri muri), la difesa dopo muri e difese già presenti
    let j = a.x.i + 1;
    while (j < C.righe.length && isCod(C.righe[j][0]) && "BD".includes(C.righe[j][0][3]) && (c.skill === "D" || C.righe[j][0][3] === "B")) j++;
    const g = fa.slice();
    g[0] = SE.toString(c);
    g[1] = g[2] = g[3] = g[4] = g[5] = g[6] = "";
    // difesa: direzione dell'attacco, come nei file della stagione
    if (c.skill === "D" && c.team !== a.t && fa[6]) { g[4] = fa[4]; g[5] = fa[5]; g[6] = fa[6]; }
    C.righe.splice(j, 0, g);
  }
}
/* ---- riga "Dopo l'attacco": muro e difesa dell'attacco in revisione, giocatore con un clic */
const continua = (a) => "+-!".includes(a.x.c.eval);
const serveDopo = (a) => C.pass === "A" && !!a && (!DOPO_SOLO_CONTINUA || continua(a));
const avvDi = (a) => (a.t === "*" ? "a" : "*");
/* giocatore proposto per un tocco: muro di fronte alla partenza dell'attacco, difesa nella zona di arrivo */
function propostaTocco(a, y) {
  if (y.c.skill === "B") return chiDifende(a, y.c.team, y.c.end || MURO_DI_FRONTE[a.x.c.start]);
  const z = y.c.end || a.x.c.end;
  return y.c.team !== a.t && z ? chiDifende(a, y.c.team, z) : 0;
}
/* giocatori fra cui scegliere: in campo (P1-P6) e liberi della rosa, in ordine di numero */
function sceltaTocco(a, team) {
  const campo = lineup(a.x.f, team).map(Number).filter(Boolean);
  const lib = giocatoriDi(team).filter((g) => g.libero || String(g.ruolo) === "1").map((g) => g.numero);
  return [...new Set([...campo, ...lib])].sort((x, y) => x - y);
}
/* dopo una modifica dei tocchi: si rianalizza restando sullo stesso attacco; se nessun tocco è 00 il campo è confermato */
function dopoAggiornato(nAtt) {
  const cur = C.cur;
  analizza(); C.cur = cur; tabellePartita();
  const a = C.A[nAtt];
  if (a && a.dopo.length && a.dopo.every((y) => y.c.player)) C.reg.A[nAtt] = Object.assign(C.reg.A[nAtt] || {}, { dopo: "c" });
  sporca();
}
/* difesa degli avversari senza arrivo: zone e direzione dell'attacco, come nella Rilevazione */
function zoneDifesa(a, y) {
  if (y.c.skill !== "D" || y.c.team === a.t || y.c.end || !a.x.c.end) return;
  cambia(y, (c) => { c.start = a.x.c.start; c.end = a.x.c.end; c.sub = a.x.c.sub; });
  const fa = C.righe[a.x.i], g = C.righe[y.i];
  if (fa[6]) { g[4] = fa[4]; g[5] = fa[5]; g[6] = fa[6]; }
}
function giocatoreTocco(a, i, n) {
  const y = a.dopo.find((z) => z.i === i);
  if (!y) return false;
  if (!giocatoriDi(y.c.team).some((g) => g.numero === n)) { toast(`Numero ${n} non presente nella rosa di ${sq(y.c.team)}`, true); return false; }
  cambia(y, (c) => { c.player = n; });
  zoneDifesa(a, y);
  dopoAggiornato(a.n);
  return true;
}
/* tocco aggiunto: "B" muro o "D" difesa degli avversari, con il giocatore dato o proposto (come Ins) */
function aggiungiTocco(a, skill, n = null, val = "", team = null) {
  const avv = team || avvDi(a);
  // valutazione dalla tabella dei codici composti (righe A/B e A/D): A# → D=, A/ → B#, A− → D+…
  if (!val) val = ((COMPOSTI.table[skill === "B" ? 0 : 1] || [])[COLS_VAL.indexOf(a.x.c.eval)] || "")[0] || "";
  let c;
  try { c = toccoDa(a, `${avv === "*" ? "*" : "a"}${n ? String(n).padStart(2, "0") : ""}${skill}${val}`); }
  catch (e) { toast(e.message, true); return false; }
  inserisciTocchi(a, [c]);
  dopoAggiornato(a.n);
  return true;
}
function togliTocco(a, i) { togliRiga(i); dopoAggiornato(a.n); }
/* quadro: B11 / D7 (anche con la valutazione, B11+): giocatore del muro o della difesa degli avversari; se il tocco
 * non c'è si aggiunge. Con la squadra (*D2, aD2, *02D/, a06D): il tocco di quella squadra (difesa o copertura); se
 * c'è solo quello dell'altra squadra passa a questa (inversione) */
function toccoDalQuadro(a, skill, n, val, team = null) {
  if (team && skill === "B" && team === a.t) { toast("Muro: solo della squadra che non attacca", true); return false; }
  let y = a.dopo.find((z) => z.c.skill === skill && (team ? z.c.team === team : skill === "B" || z.c.team !== a.t));
  if (!y && team && skill === "D") {
    const altro = a.dopo.filter((z) => z.c.skill === "D" && z.c.team !== team);
    if (altro.length === 1) {
      if (!giocatoriDi(team).some((g) => g.numero === n)) { toast(`Numero ${n} non presente nella rosa di ${sq(team)}`, true); return false; }
      y = altro[0];
      cambia(y, (c) => { c.team = team; });
    }
  }
  if (!y) return aggiungiTocco(a, skill, n, val, team);
  if (val && y.c.eval !== val) cambia(y, (c) => { c.eval = val; });
  return giocatoreTocco(C.A[a.n], y.i, n);
}
function toccoDopo() {
  let a = items()[C.cur];
  if (!a || C.pass !== "A") return toast("Tocchi dopo l'attacco: disponibili nel fondamentale Attacchi", true);
  const nAtt = a.n;
  const avv = a.t === "*" ? "a" : "*";
  const dopo = () => { const L = a.sc.codes, k = L.indexOf(a.x), out = []; for (let j = k + 1; j < L.length && "BD".includes(L[j].c.skill); j++) out.push(L[j]); return out; };
  const pre = (t) => (t === "*" ? "*" : "a");
  const disegna = () => {
    const D = dopo();
    $("#tc-lista").innerHTML = D.length ? D.map((y) => `<div class="cr-tc"><span class="cod ${y.c.team === "*" ? "home" : "away"}">${esc(codBreve(y.f[0]))}</span>
      <span>${y.c.skill === "B" ? "Muro" : y.c.team === a.t ? "Copertura" : "Difesa"} · ${String(y.c.player).padStart(2, "0")} ${esc(nome(y.c.team, y.c.player))}</span>
      <button class="ghost" data-i="${y.i}" title="Rimuove il tocco">✕</button></div>`).join("") : `<span class="small">Nessun tocco dopo l'attacco.</span>`;
    $$("#tc-lista [data-i]").forEach((b) => b.onclick = () => { togliRiga(Number(b.dataset.i)); aggiorna(); });
  };
  const aggiorna = () => { const cur = C.cur; analizza(); C.cur = cur; tabellePartita(); sporca(); a = C.A[nAtt]; disegna(); disegnaTutto(); };
  const mBlocco = chiDifende(a, avv, MURO_DI_FRONTE[a.x.c.start]), mDif = a.x.c.end ? chiDifende(a, avv, a.x.c.end) : 0;
  dialog(`<h2>Tocchi dopo l'attacco · ${esc(codBreve(a.x.f[0]))}</h2>
    <p class="note">${esc(sq(a.t))} · ${a.x.c.player} ${esc(nome(a.t, a.x.c.player))} · set ${esc(a.sc.set)} · ${esc(a.sc.pt)}. Scambio: ${a.sc.codes.map((y) => y === a.x ? `<b>${esc(codBreve(y.f[0]))}</b>` : esc(codBreve(y.f[0]))).join(" ")}</p>
    <div id="tc-lista" class="cr-tcl"></div>
    <div class="cr-tcb">
      <button data-p="${pre(avv)}${mBlocco ? String(mBlocco).padStart(2, "0") : ""}B">Muro ${esc(sq(avv))}${mBlocco ? ` · ${mBlocco}` : ""}</button>
      <button data-p="${pre(avv)}${mDif ? String(mDif).padStart(2, "0") : ""}D">Difesa ${esc(sq(avv))}${mDif ? ` · ${mDif}` : ""}</button>
      <button data-p="${pre(a.t)}D">Copertura ${esc(sq(a.t))}</button>
    </div>
    <input type="text" id="tc-q" class="cr-tcq" autocomplete="off" spellcheck="false" placeholder="a05B# · B# · D+ · *07D! (più tocchi separati da spazio)">
    <div id="tc-msg" class="small"></div>
    <p class="note">Senza squadra: avversari. Senza numero: giocatore proposto per specializzazione (muro di fronte alla partenza, difesa nella zona di arrivo), altrimenti 00. Timecode dell'attacco. Invio inserisce, Esc chiude.</p>
    <div class="row-actions"><div class="grow"></div><button onclick="chiudiDialog(); $('#q').focus()">Chiudi</button><button class="primary" id="tc-ok">Inserisci</button></div>`);
  const inp = $("#tc-q");
  const leggi = () => inp.value.trim().split(/\s+/).filter(Boolean).map((t) => toccoDa(a, t));
  const anteprima = () => { try { const L = leggi(); $("#tc-msg").innerHTML = L.map((c) => esc(codBreve(SE.toString(c)))).join(" "); } catch (e) { $("#tc-msg").innerHTML = `<span class="err">${esc(e.message)}</span>`; } };
  const ok = () => {
    let L;
    try { L = leggi(); } catch (e) { $("#tc-msg").innerHTML = `<span class="err">${esc(e.message)}</span>`; return; }
    if (!L.length) return;
    inserisciTocchi(a, L);
    inp.value = ""; $("#tc-msg").textContent = "";
    aggiorna();
    toast(`${L.length === 1 ? "1 tocco inserito" : L.length + " tocchi inseriti"} dopo ${codBreve(a.x.f[0])}`);
    inp.focus();
  };
  inp.oninput = () => { const p = inp.selectionStart; inp.value = inp.value.split(" ").map((t) => SE.maiuscole(t)).join(" "); inp.setSelectionRange(p, p); anteprima(); };
  inp.onkeydown = (e) => { if (e.key === "Enter") { e.preventDefault(); e.stopPropagation(); ok(); } };
  $$(".cr-tcb [data-p]").forEach((b) => b.onclick = () => { const v = inp.value.trim(); inp.value = (v ? v + " " : "") + b.dataset.p; inp.focus(); anteprima(); });
  $("#tc-ok").onclick = ok;
  disegna();
  inp.focus();
}

// ------------------------------------------------------------------ conferma (Invio, 1-3)
/* applica i token del quadro, completa i campi attivi con la prima proposta e passa al successivo */
function leggiQuadro(testo) {
  const out = { comb: null, base: null, est: null, zona: null, sub: "", zp: null, num: null, val: null, tocchi: [], err: [] };
  const token = testo.trim().toUpperCase().split(/\s+/).filter(Boolean)
    // valutazione attaccata al token (X5+); "5-" nelle battute resta la sola partenza
    .flatMap((t) => (t.length > 1 && VAL.includes(t.slice(-1)) && !(C.pass === "S" && /^[15679]-$/.test(t)) ? [t.slice(0, -1), t.slice(-1)] : [t]));
  for (const t of token) {
    if (!VAL.includes(t)) out._ultimoTocco = false;
    if (VAL.includes(t) && out.tocchi.length && out._ultimoTocco) { out.tocchi[out.tocchi.length - 1].val = t; out._ultimoTocco = false; }
    else if (VAL.includes(t)) out.val = t;
    else if (/^N\d{1,2}$/.test(t)) out.num = Number(t.slice(1));
    // battute: due cifre come nel codice, partenza e arrivo (51, 51C); "5-" solo la partenza
    else if (C.pass === "S" && /^[15679][1-9][A-D]?$/.test(t)) { out.zp = t[0]; out.zona = t[1]; out.sub = t[2] || ""; }
    else if (C.pass === "S" && /^[15679]-$/.test(t)) out.zp = t[0];
    else if (/^K[A-Z0-9]$/.test(t) && C.call.has(t)) out.base = t;
    else if (C.combo.has(t)) out.comb = t;
    else if (C.pass === "A" && /^[BD]\d{1,2}$/.test(t)) { out.tocchi.push({ skill: t[0], n: Number(t.slice(1)), val: "" }); out._ultimoTocco = true; continue; }
    // come in Rilevazione e in DV4: numero davanti senza prefisso = squadra di casa (7D!, 15B). "7D" non è un arrivo
    else if (C.pass === "A" && /^\d{1,2}[BD]$/.test(t)) { out.tocchi.push({ skill: t.slice(-1), n: Number(t.slice(0, -1)), val: "", team: "*" }); out._ultimoTocco = true; continue; }
    // con la squadra: *D2 / AD2, o come in DV4 *02D / A06D
    else if (C.pass === "A" && /^[*A]([BD]\d{1,2}|\d{1,2}[BD])$/.test(t)) {
      const m = /^([*A])(?:([BD])(\d{1,2})|(\d{1,2})([BD]))$/.exec(t);
      out.tocchi.push({ skill: m[2] || m[5], n: Number(m[3] || m[4]), val: "", team: m[1] === "*" ? "*" : "a" }); out._ultimoTocco = true; continue;
    }
    else if (/^[HPT]$/.test(t)) out.est = t;
    // battute, due zone separate da spazio (l'utente: "5 5", "5 1"): la prima è la partenza, la seconda l'arrivo
    else if (C.pass === "S" && /^[1-9][A-D]?$/.test(t) && out.zona && !out.zp && !out.sub && /^[15679]$/.test(out.zona)) { out.zp = out.zona; out.zona = t[0]; out.sub = t[1] || ""; }
    else if (/^[1-9][A-D]?$/.test(t)) { out.zona = t[0]; out.sub = t[1] || ""; }
    else out.err.push(t);
  }
  // battuta sbagliata (in rete, l'utente 2026-11-01): un numero solo è la partenza; "5 1" resta partenza e arrivo
  const it = C.pass === "S" ? items()[C.cur] : null;
  if (it && (out.val || it.x.c.eval) === "=" && out.zona && !out.zp && !out.sub && ZP.includes(out.zona)) { out.zp = out.zona; out.zona = null; }
  return out;
}
function conferma(opz = {}) {
  let it = items()[C.cur];
  if (!it) return;
  // filtro Momenti A/B: Invio sceglie solo il momento (quello attuale), gli altri campi non si toccano
  if (C.filtro === "momenti" && !(opz.testo ?? $("#q").value).trim()) {
    if (daDecidereT(it)) { if (bDiPartenza(it)) metteMotore(it, tMotore(it)); setReg(it, "t", "c"); }
    sporca();
    if (opz.resta) { disegnaTutto(); return; }
    return avanti();
  }
  const q = leggiQuadro(opz.testo ?? $("#q").value);
  if (q.err.length) { $("#q-msg").innerHTML = `<span class="err">Non riconosciuto: ${esc(q.err.join(" "))}</span>`; return; }
  if (q.num !== null && !impostaGiocatore(it, q.num)) return;
  // giocatore e valutazione rifanno l'analisi: l'azione va riletta
  if (q.val) impostaValutazione(items()[C.cur], q.val);
  it = items()[C.cur];
  const campi = campiDi(it);
  if (C.pass === "A") {
    const a = it;
    if (q.zona) {
      // zona scritta a mano: la direzione di prima non vale più, si rifà dal centro della zona nuova
      cambia(a.x, (c) => { c.end = q.zona; c.sub = q.sub; });
      C.righe[a.x.i][5] = C.righe[a.x.i][6] = "";
    }
    if (q.comb) { applicaCombo(a, q.comb); setReg(a, "comb", "c"); if (!q.base) baseSpeculare(a, "c"); }
    else if (campi.includes("comb")) {
      if (!a.x.c.combo) { const p = propComb(a)[0]; if (p) applicaCombo(a, p.v); }
      if (a.x.c.combo) { setReg(a, "comb", "c"); if (!q.base) baseSpeculare(a, "c"); }
    }
    if (q.base && applicaBase(a, q.base)) setReg(a, "base", "c");
    else if (campi.includes("base") && a.e) {
      if (!/^K/.test(a.e.c.combo)) { const p = propCall(a)[0]; if (p) applicaBase(a, p.v); }
      if (/^K/.test(a.e.c.combo)) setReg(a, "base", "c");
    }
    if (q.est) { cambia(a.x, (c) => { c.ext = q.est; }); setReg(a, "est", "c"); }
    else if (campi.includes("est")) { if (!a.x.c.ext) cambia(a.x, (c) => { c.ext = "H"; }); setReg(a, "est", "c"); }
    // l'arrivo risulta fatto solo se c'è: senza zona resta da completare (clic sul campo o zona nel quadro)
    if ((campi.includes("arr") || q.zona) && a.x.c.end) { direzioneA(a, null); setReg(a, "arr", "c"); }
    if (campi.includes("t")) { if (bDiPartenza(a)) metteMotore(a, tMotore(a)); setReg(a, "t", "c"); }
    // muro e difesa: B11 / D7 dal quadro; con Invio i tocchi ancora 00 prendono il giocatore proposto
    for (const tc of q.tocchi) if (!toccoDalQuadro(C.A[a.n], tc.skill, tc.n, tc.val, tc.team)) return;
    if (campi.includes("dopo")) {
      const A2 = C.A[a.n];
      for (const y of A2.dopo) if (!y.c.player) { const p = propostaTocco(A2, y); if (p) { cambia(y, (c) => { c.player = p; }); zoneDifesa(A2, y); } }
      dopoAggiornato(a.n);
      const A3 = C.A[a.n];
      if (A3.dopo.some((y) => !y.c.player)) { $("#q-msg").innerHTML = `<span class="err">Tocco 00 senza proposta: giocatore da indicare</span>`; disegnaTutto(); return; }
      setReg(A3, "dopo", "c");
    }
  } else {
    const b = it;
    // zona di partenza: scritta nel quadro, oppure la prima proposta se il file non l'ha (quella del file resta "Da scout")
    const daFile = ZP.includes(b.x.c.start);
    if (q.zp) partenzaS(b, q.zp);
    else if (!daFile) { const p = propZp(b)[0]; if (p) partenzaS(b, p.v); }
    if ((q.zp || !daFile) && ZP.includes(b.x.c.start)) setReg(b, "zp", "c");
    if (q.zona) arrivoS(b, q.zona, q.sub);
    else if (!b.x.c.end) { const p = senzaArrivo(b) ? null : propBatt(b)[0]; if (p) arrivoS(b, p.v, ""); }
    else if (!C.righe[b.x.i][6]) arrivoS(b, b.x.c.end, b.x.c.sub);
    if (b.x.c.end) setReg(b, "arr", "c");
    if (campi.includes("t")) { if (bDiPartenza(b)) metteMotore(b, tMotore(b)); setReg(b, "t", "c"); }
  }
  $("#q").value = ""; $("#q-msg").textContent = "";
  tabellePartita();
  sporca();
  if (opz.resta) { disegnaTutto(); return; }
  avanti();
}
function avanti() {
  const L = items();
  let j = C.cur + 1;
  if (C.filtro === "mancanti") while (j < L.length && completo(L[j])) j++;
  if (C.filtro === "momenti") while (j < L.length && !momentoAperto(L[j])) j++;
  if (C.filtro === "persi") while (j < L.length && !sospettoDi(L[j])) j++;
  disegnaTutto();
  if (j < L.length) vaiA(j, true);
  else if (C.filtro !== "momenti" && C.filtro !== "persi" && L.every(completo)) { vaiA(C.cur, false); vaiPasso(3); }
  else { toast(C.filtro === "momenti" && !L.some(momentoAperto) ? "Timecode validati" : "Fine dell'elenco"); vaiA(C.cur, false); }
}
function scegli(k) {
  const it = items()[C.cur];
  if (!it) return;
  if (C.pass === "A") {
    // 1-3 applicano la combinazione e restano sull'attacco (direzione, base, colpo); Invio conferma e passa al successivo
    if (k <= 3) { const p = opzComb(it)[k - 1]; if (p && applicaCombo(it, p.v)) { setReg(it, "comb", "c"); baseSpeculare(it, "c"); tabellePartita(); sporca(); avantiSeCompleto(); } return; }
    if (!vuoleBase(it) || !it.e) return toast(it.e ? "Base non richiesta per questa ricezione" : "Alzata mancante: Preparazione automatica", true);
    const p = opzCall(it)[k - 4];
    if (p) { applicaBase(it, p.v); setReg(it, "base", "c"); tabellePartita(); sporca(); avantiSeCompleto(); }
  } else if (k <= 3) {
    const p = propBatt(it)[k - 1];
    if (p && arrivoS(it, p.v, "")) { setReg(it, "arr", "c"); tabellePartita(); sporca(); avantiSeCompleto(); }
  } else {
    // 4-6: zona di partenza
    const p = propZp(it)[k - 4];
    if (p && partenzaS(it, p.v)) { setReg(it, "zp", "c"); sporca(); avantiSeCompleto(); }
  }
}

// ------------------------------------------------------------------ disegno
function disegnaTutto() { disegnaRiepilogo(); disegnaCampi(); disegnaElenco(); disegnaAzione(); disegnaCampo(); disegnaPassi(); }
function nome(t, n) {
  const g = ((C.d.squadre[t] || {}).giocatori || []).find((x) => x.numero === n);
  return g ? (g.cognome || g.nome || "") : "";
}
const sq = (t) => (C.d.squadre[t] || {}).nome || (t === "*" ? "Casa" : "Ospite");
const codBreve = (s) => String(s || "").replace(/~+$/, "");
function fuoriOrdine() {
  const out = [];
  let prec = null;
  C.righe.forEach((f, i) => {
    if (!isCod(f[0])) return;
    const t = tempo(f);
    if (t === null) return;
    if (prec && t < prec.t) out.push({ i, t, prima: prec.t });
    prec = { t };
  });
  return out;
}
function disegnaRiepilogo() {
  const nc = C.righe.filter((f) => isCod(f[0])), ct = nc.filter((f) => tempo(f) !== null).length, fo = fuoriOrdine();
  // quanti confermati (c) e automatici (a) per un campo
  const A = LA(), S = LS();
  const R = (L, k, f) => {
    const M = L.filter(f || (() => true)), reg = L === S ? C.reg.S : C.reg.A, x = { n: M.length, c: 0, a: 0 };
    for (const it of M) { const v = (reg[it.n] || {})[k]; if (v === "c") x.c++; if (v === "a") x.a++; }
    return x;
  };
  const v = (x) => `<span class="${x.c + x.a >= x.n && x.n ? "ok" : ""}">${x.c} / ${x.n}</span>${x.a ? ` <span class="warn">· ${x.a} automatiche</span>` : ""}`;
  // i PR non hanno alzata (l'utente 2026-10-18): fuori dal conteggio delle alzate
  const conAlz = A.filter((a) => !SENZA_ALZATA.has(a.x.c.combo));
  const alz = conAlz.filter((a) => a.e || a.x.c.player === lineup(a.x.f, a.t)[spos(a.x.f, a.t) - 1]).length;
  const nb = A.filter(vuoleBase), nbE = nb.filter((a) => a.e);
  const dub = A.filter(daDecidereT), dubOk = dub.filter((a) => (C.reg.A[a.n] || {}).t).length;
  const mot = C.motoreOk ? `<div class="rr"><span>Tempi motore</span><span>${dub.length ? `<span class="${dubOk === dub.length ? "ok" : "warn"}">${dubOk} / ${dub.length}</span> distanti ${SOGLIA_AB} s o più` : `<span class="ok">tutti entro ${SOGLIA_AB} s dallo scout</span>`}</span></div>`
    : `<div class="rr"><span>Tempi motore</span><span class="small">${C.motore ? "stima del motore con attacchi diversi: rigenerare" : "Partite → Analisi video → Sincronizza"}</span></div>`;
  $("#riepilogo").innerHTML = `
    <div class="rr"><span>Timecode</span><span><span class="${ct === nc.length ? "ok" : "warn"}">${ct} / ${nc.length}</span>${fo.length ? ` · <a id="r-fo">${fo.length} fuori ordine</a>` : ""}</span></div>${C.pass === "A" ? mot : ""}
    <div class="rr"><span>Alzate</span><span class="${alz === conAlz.length ? "ok" : "warn"}">${alz} / ${conAlz.length} attacchi</span>${A.length > conAlz.length ? ` <span class="small">· ${A.length - conAlz.length} PR senza alzata</span>` : ""}</div>
    <div class="rr"><span>Combinazione</span><span>${v(R(A, "comb"))}</span></div>
    <div class="rr"><span>Base</span><span>${v(R(A, "base", vuoleBase))}${nbE.length < nb.length ? ` <span class="warn">· ${nb.length - nbE.length} senza alzata</span>` : ""}</span></div>
    <div class="rr"><span>Arrivo/dir.</span><span>${v(R(A, "arr"))}</span></div>
    <div class="rr"><span>Colpo H/P/T</span><span>${v(R(A, "est"))}</span></div>
    <div class="rr"><span>Dopo l'attacco</span><span>${conPassata("A", () => { const M = A.filter(serveDopo), ok = M.filter((a) => fatto(a, "dopo")).length, z = M.filter((a) => a.dopo.some((y) => !y.c.player)).length; return `<span class="${ok === M.length ? "ok" : ""}">${ok} / ${M.length}</span>${z ? ` <span class="warn">· ${z} con 00</span>` : ""}`; })}</span></div>
    <div class="rr"><span>Battute</span><span>${v(R(S, "arr", (b) => b.x.c.eval !== "="))} arrivi</span></div>
    <div class="rr"><span></span><span>${v(R(S, "zp", (b) => !ZP.includes(b.x.c.start) || (C.reg.S[b.n] || {}).zp))} partenze</span></div>`;
  const a = $("#r-fo");
  if (a) a.onclick = () => mostraFuoriOrdine(fo);
}
function mostraFuoriOrdine(fo) {
  dialog(`<h2>Timecode fuori ordine</h2><p class="note">Codici con un timecode minore del codice precedente. Clic per posizionare il video in quel punto.</p>
    <table class="cr-lista-tc">${fo.map((x) => { const f = C.righe[x.i]; return `<tr data-t="${x.t}"><td>set ${esc(f[8])}</td><td class="cod">${esc(codBreve(f[0]))}</td><td>${fmtT(x.t)}</td><td class="small">prima ${fmtT(x.prima)}</td></tr>`; }).join("")}</table>
    <div class="row-actions"><div class="grow"></div><button class="primary" onclick="chiudiDialog()">Chiudi</button></div>`);
  $$("#dlg-card tr").forEach((tr) => tr.onclick = () => { video.currentTime = Math.max(0, Number(tr.dataset.t) - 2); video.play().catch(() => {}); C.clip = null; });
}
function disegnaCampi() {
  $("#campi-box").classList.toggle("hidden", C.pass !== "A");
  $("#campi").innerHTML = CAMPI.map(([k, t]) => `<label><input type="checkbox" data-k="${k}" ${C.campi[k] ? "checked" : ""}> ${k === "t" ? "Timecode (tutti gli attacchi)" : t}</label>`).join("")
    + `<label title="Dopo 1-6, clic sul campo, colpo, A/B o F12: con tutti i campi completati si passa all'attacco successivo"><input type="checkbox" id="auto-avanti" ${C.autoAvanti ? "checked" : ""}> Avanzamento automatico a record completo</label>`;
  $("#auto-avanti").onchange = (e) => { C.autoAvanti = e.target.checked; store.set("cr.autoAvanti", C.autoAvanti); $("#q").focus(); };
  $$("#campi input[data-k]").forEach((el) => el.onchange = () => { C.campi[el.dataset.k] = el.checked; store.set("cr.campi", C.campi); disegnaTutto(); $("#q").focus(); });
  $$("#passata button").forEach((b) => b.classList.toggle("on", b.dataset.p === C.pass));
  $$("#squadra button").forEach((b) => b.classList.toggle("on", b.dataset.s === C.squadra));
  const okP = C.pass === "A" ? C.motoreOk : C.batOk, D = C.pass === "A" ? C.tDubbi : C.sDubbi;
  const nm = okP ? (C.pass === "A" ? LA() : LS()).filter(momentoAperto).length : 0, fm = $("#f-momenti");
  fm.classList.toggle("hidden", !(okP && D && D.size));
  fm.textContent = `▶ Timecode da validare (A/B): ${nm}`;
  if (C.filtro === "momenti" && fm.classList.contains("hidden")) C.filtro = "tutti";
  // attacchi non scritti: filtro se il motore ha cercato, altrimenti il pulsante per cercarli
  const fp = $("#f-persi"), bp = $("#b-persi-cerca"), cercato = !!(C.motore && C.motore.mancanti);
  fp.classList.toggle("hidden", !cercato || C.pass !== "A");
  fp.textContent = `▶ Possibili attacchi mancanti: ${(C.sosp || []).length}`;
  bp.classList.toggle("hidden", !C.motoreOk || C.pass !== "A");
  if (!bp.dataset.lavoro) bp.textContent = cercato ? "Ripeti la ricerca degli attacchi mancanti" : "Cerca attacchi mancanti nel video";
  if (C.filtro === "persi" && fp.classList.contains("hidden")) C.filtro = "tutti";
  $$("#filtro button, #f-momenti, #f-persi").forEach((b) => b.classList.toggle("on", b.dataset.f === C.filtro));
}
/* indici delle voci in elenco con il filtro scelto; quella aperta resta sempre */
function visibiliElenco(L) {
  return L.map((it, k) => k).filter((k) => C.filtro === "tutti" || (C.filtro === "persi" ? !!sospettoDi(L[k]) : C.filtro === "momenti" ? momentoAperto(L[k])
    : C.filtro === "mancanti" ? !completo(L[k]) : automatico(L[k])) || k === C.cur);
}
function rigaElenco(L, k) {
  const it = L[k];
  const dots = campiDi(it).map((c) => `<i class="${({ f: "c", u: "c" })[fatto(it, c)] || fatto(it, c) || ""}" title="${TITOLO[c]}">${SIGLA[c]}</i>`).join("");
  return `<div class="cr-it ${k === C.cur ? "cur" : ""}" data-k="${k}"><span class="n">${k + 1}</span><span class="sc">S${it.sc.set} ${it.sc.pt}</span>
      <span class="cd ${it.x.c.team === "*" ? "home" : "away"}">${esc(codBreve(it.x.f[0]))}</span><span class="cr-dots">${dots}</span></div>`;
}
function disegnaElenco() {
  const L = items();
  C.vis = visibiliElenco(L);
  // da completare: si contano quelli veri, non la riga aperta, che resta in elenco anche se è completa
  const nVis = C.filtro === "mancanti" ? `${L.filter((it) => !completo(it)).length} da completare su`
    : C.filtro === "persi" ? `${L.filter((it) => sospettoDi(it)).length} con un possibile attacco mancante su` : `${C.vis.length} su`;
  $("#n-elenco").textContent = `${nVis} ${L.length} ${C.pass === "A" ? "attacchi" : "battute"}${C.squadra === "tutte" ? "" : " · " + sq(C.squadra)}`;
  $("#elenco").innerHTML = C.vis.map((k) => rigaElenco(L, k)).join("");
  seguiCorrente();
}
/* l'elenco resta fermo mentre si avanza; quando la voce corrente arriva a due righe dal fondo (o esce in alto)
 * salta una volta e la rimette in seconda riga, con gli attacchi successivi in vista. Solo #elenco scorre
 * (non scrollIntoView, che muove anche i contenitori esterni) */
let seguiAtteso = false;
function seguiCorrente() {
  if (seguiAtteso) return;
  seguiAtteso = true;
  requestAnimationFrame(() => {      // dopo il ridisegno; più chiamate nello stesso fotogramma = un solo calcolo
    seguiAtteso = false;
    const el = $("#elenco"), cur = el && el.querySelector(".cur");
    if (!cur) return;
    const y = cur.getBoundingClientRect().top - el.getBoundingClientRect().top + el.scrollTop;   // posizione nell'elenco
    const h = cur.offsetHeight || 26;
    if (y < el.scrollTop + h * 0.5 || y + h > el.scrollTop + el.clientHeight - h * 2) el.scrollTop = Math.max(0, y - h);
  });
}
/* clic su una voce dell'elenco: un solo ascoltatore sul contenitore (le righe si rifanno spesso) */
$("#elenco").addEventListener("click", (e) => {
  const el = e.target.closest(".cr-it");
  if (!el || !$("#elenco").contains(el)) return;
  vaiA(Number(el.dataset.k), true); $("#q").focus();
});
/* navigazione (↑/↓, clic, Invio dopo la conferma): con le stesse voci visibili l'elenco non si ricostruisce, si rifanno
 * la riga di prima e quella aperta; riepilogo, campi e passi non dipendono dalla voce aperta */
function spostaCur(prima) {
  const L = items(), vis = visibiliElenco(L);
  if (vis.length !== C.vis.length || vis.some((k, i) => k !== C.vis[i])) disegnaElenco();
  else {
    for (const k of new Set([prima, C.cur])) {
      const el = $(`#elenco .cr-it[data-k="${k}"]`);
      if (el && L[k]) el.outerHTML = rigaElenco(L, k);
    }
    seguiCorrente();
  }
  disegnaAzione(); disegnaCampo();
}
function chipStato(v) { return v === "c" ? `<span class="st c">Confermato</span>` : v === "a" ? `<span class="st a">Automatico</span>` : v === "f" ? `<span class="st c">Da scout</span>` : v === "u" ? `<span class="st c">Scout = stima motore</span>` : `<span class="st">Da completare</span>`; }
function disegnaAzione() {
  const it = items()[C.cur];
  if (!it) { $("#azione").innerHTML = `<span class="small">Nessun ${C.pass === "A" ? "attacco" : "battuta"} nel file.</span>`; $("#proposte").innerHTML = $("#proposte-campo").innerHTML = $("#proposte-alto").innerHTML = ""; return; }
  const c = it.x.c, r = regDi(it), L = items();
  // codici dello scambio: clic = video a quel codice, doppio clic = Rilevazione sul file corretto a quella riga
  const seq = it.sc.codes.map((y) => `<span class="sq-c${y === it.x ? " on" : ""}" data-i="${y.i}" title="${esc(y.f[0])}${tempo(y.f) === null ? "" : " · " + fmtT(tempo(y.f))} · clic: video · doppio clic: modifica in Rilevazione">${esc(codBreve(y.f[0]))}</span>`).join(" ");
  const fase = { r: "dopo ricezione", s: "contrattacco", p: "contrattacco della squadra al servizio" }[it.fase] || "";
  const t = tempo(it.x.f);
  // colonna delle domande a schede (2026-11-11, l'utente: "vedo un po' di confusione in questi tasti"):
  // titolo, valore e stato su una riga, sotto i pulsanti in griglia a tutta larghezza
  $("#azione").innerHTML = `<div class="h"><span class="cod ${c.team === "*" ? "home" : "away"}">${esc(codBreve(it.x.f[0]))}</span>
      <b>${c.player} ${esc(nome(c.team, c.player))}</b></div>
    <div class="small">${esc(sq(c.team))} · ${C.pass === "A" ? "Attacco" : "Battuta"} ${C.cur + 1} di ${L.length} · Set ${esc(it.sc.set)} · ${esc(it.sc.pt)} · ${tVisto(it) === null ? "senza timecode" : fmtT(tVisto(it))}</div>
    <div class="small">${C.pass === "A" ? `${fase}${it.rq ? ` · ricezione ${esc(it.rq)}` : ""} · partenza ${esc(c.start || "—")}${it.e ? ` · alzata ${esc(codBreve(it.e.f[0]))} ${esc(nome(it.e.c.team, it.e.c.player))}` : " · <span class='err'>senza alzata</span>"}`
      : `ricezione ${it.r ? esc(codBreve(it.r.f[0])) + " " + esc(nome(it.r.c.team, it.r.c.player)) : "—"}`}</div>
    <div class="seq">${seq}<button class="ghost cr-seqril" id="b-ril" title="Rilevazione sul file corretto su questo codice: modifica, Ins, Canc, F12, punti, cambi (Ctrl+E; doppio clic su un codice dello scambio)">✎ Rilevazione</button></div>${(() => {
      const s = sospettoDi(it);
      if (!s) return "";
      return `<div class="cr-persi"><b>Possibile attacco non scritto</b> · ${esc(sq(s.team))} · set ${esc(s.sc.set)} · ${esc(s.sc.pt)} · ${fmtT(Math.floor(s.t))}
        <div class="cr-persi-b"><button id="ps-guarda" title="Riproduce dal momento indicato dal motore (2 s prima)">▶ Guarda</button>
        <button id="ps-ril" title="Rilevazione sul file corretto in questo scambio (Ctrl+E): Ins per inserire l'attacco">✎ Inserisci in Rilevazione</button>
        <button id="ps-no" title="Lo scambio non ha attacchi mancanti: non viene più segnalato">Nessun attacco mancante</button></div></div>`;
    })()}`;
  const pct = (p) => p.p === null ? "manuale" : `${Math.round(p.p * 100)}%`;
  const bott = (props, base, fmt) => props.map((p, i) => `<button data-k="${base + i}" class="cr-opz ${fmt.on(p.v) ? "on" : ""}" title="${esc(p.v)} ${esc(fmt.d(p.v))} · ${pct(p)}">${C.pass === "A" ? `<kbd>${base + i}</kbd>` : ""}<b>${esc(p.v)}</b><span class="d">${esc(fmt.d(p.v))}</span><span class="p">${pct(p)}</span></button>`).join("");
  // una scheda: titolo · valore attuale · stato, poi il contenuto
  const sez = (tit, val, stato, corpo, cls = "") => `<div class="cr-pr ${cls}"><div class="cr-pt"><span class="tt">${tit}</span>${val ? `<span class="vl">${val}</span>` : ""}${stato || ""}</div>${corpo ? `<div class="vv">${corpo}</div>` : ""}</div>`;
  // scheda su una riga sola: titolo, pulsanti, stato
  const riga = (tit, corpo, stato = "") => `<div class="cr-pr cr-pr1"><div class="cr-pt"><span class="tt">${tit}</span><div class="cr-in">${corpo}</div>${stato}</div></div>`;
  // ordine dell'azione (l'utente 2026-12-06: "a primo impatto non so dove guardare"): Momento · Alzata · Attacco ·
  // Dopo l'attacco; ogni scheda da completare è evidenziata, quelle fatte sono attenuate
  const stato = (k, v = fatto(it, k)) => (campiDi(it).includes(k) ? (v ? "ok" : "da") : "");
  const scheda = (tit, val, chip, corpo, st = "", nota = "") => sez(tit, val, chip, corpo, `cr-s-${st || "n"}`).replace('<div class="cr-pr', `<div title="${esc(nota)}" class="cr-pr`);
  const blocco = (tit, x) => (x ? `<div class="cr-blk"><div class="cr-blk-t">${tit}</div>${x}</div>` : "");
  const numeri = (x, attr, prop = 0) => `<div class="cr-dg">${sceltaTocco({ x }, x.c.team).map((n) => `<button ${attr}="${n}" class="${n === x.c.player ? "on" : ""}${n === prop && n !== x.c.player ? " prop" : ""}" title="${n} ${esc(nome(x.c.team, n))}${n === prop ? " · proposto" : ""}">${n}</button>`).join("")}</div>`;
  const chi = (x) => `<b>${x.c.player ? x.c.player : "00"} ${esc(nome(x.c.team, x.c.player))}</b>`;
  const valutaz = scheda("Valutazione", "", "", `<div class="cr-in">${VAL.map((v) => `<button data-val="${esc(v)}" class="${c.eval === v ? "on" : ""}" title="${esc(v)} · ${esc(descValutazione(c.skill, v))}"><b>${esc(v)}</b></button>`).join("")}</div>`);
  let momento = "";
  if (C.campi.t || daDecidereT(it)) {
    const a = it, m = tMotore(a);
    const sc = sceltaT(a), SC = { A: "A · scout", B: "B · stima motore", F12: "manuale (F12)" };
    const st = r.t === "a" ? "B automatico (affidabilità alta)"
      : sc ? `Scelto ${SC[sc]}` : "In riproduzione B · Invio conferma B";
    const tv = tVisto(a);
    const sposta = tv === null ? "" : `<span class="cr-tsp"><button id="t-meno" title="Timecode un secondo prima, con i codici collegati (F10)">−1 s</button>`
      + `<b>${fmtT(tv)}</b><button id="t-piu" title="Timecode un secondo dopo, con i codici collegati (F11)">+1 s</button></span>`;
    const ab = conAB(a) ? `<div class="cr-g2"><button class="f" id="guarda-a" title="Riproduci dal timecode dello scout">▶ A · scout</button>`
      + `<button class="m" id="guarda-b" title="Riproduci dal timecode stimato dal motore">▶ B · motore</button>`
      + `<button id="tieni-a" class="${sc === "A" ? "on" : ""}" title="Conferma il timecode dello scout (tasto A)"><kbd>A</kbd> Conferma A</button>`
      + `<button id="usa-motore" class="${sc === "B" ? "on" : !sc ? "primary" : ""}" title="Applica il timecode stimato dal motore (tasto B o Shift+F12)"><kbd>B</kbd> Conferma B</button></div>`
      + `<div class="small cr-tnota">${st} · F12 manuale</div>`
      : `<div class="small">${tUguale(a) && !r.t ? "Scout = stima motore · " : bDiPartenza(a) ? "Stima motore · Invio conferma · " : ""}F12 timecode manuale${m !== null && m !== t && !bDiPartenza(a) ? ` · ⇧F12 stima motore` : ""}</div>`;
    momento = scheda("Timecode", sposta, chipStato(fatto(a, "t")), ab, stato("t"));
  }
  let h = blocco("Momento", momento), hs = "", hc = "";
  if (C.pass === "A") {
    const a = it, campi = campiDi(a);
    // ---- alzata: alzatore (palleggiatore in campo proposto) e base
    // ---- sopra il campo: alzatore e attaccante; nella colonna delle domande base, combinazione e tocchi
    let gioc = "", alz = "";
    if (a.e) gioc += scheda("Alzatore", chi(a.e), "", numeri(a.e, "data-alz", setterDi(a.e.f, a.e.c.team)), "", "Clic sul numero (Shift+G: elenco della rosa)");
    if (C.campi.base) {
      const k = a.e && a.e.c.combo;
      // base non richiesta (contrattacco, ricezione scarsa): nessuna scheda
      if (!campi.includes("base")) { /* niente */ }
      else if (!a.e) alz += scheda("Base", `<span class="small err">alzata mancante: Preparazione automatica</span>`, "", "", "da");
      else alz += scheda("Base", `<b>${esc(k || "—")}</b> ${esc(k && C.call.get(k) ? C.call.get(k).descrizione : "")}`, chipStato(r.base),
        `<div class="cr-gl">${bott(opzCall(a), 4, { on: (v) => v === k, d: (v) => (C.call.get(v) || {}).descrizione || "" })}</div>`, stato("base"));
    }
    gioc += scheda("Attaccante", chi(a.x), "", numeri(a.x, "data-gx"), "", "Clic sul numero (G: elenco della rosa; N12 nel quadro)");
    hs += blocco("Giocatori", gioc);
    h += blocco("Alzata", alz);
    // ---- attacco
    let att = "";
    if (C.campi.comb) {
      const cb = C.combo.get(a.x.c.combo);
      att += scheda("Combinazione", `<b>${esc(a.x.c.combo || "—")}</b> ${esc(cb ? cb.descrizione : "")}`, chipStato(r.comb),
        `<div class="cr-gl">${bott(opzComb(a), 1, { on: (v) => v === a.x.c.combo, d: (v) => (C.combo.get(v) || {}).descrizione || "" })}</div>`, stato("comb"));
    }
    h += blocco("Attacco", att);
    // ---- sotto il campo: colpo, arrivo, valutazione
    let sulCampo = "";
    if (C.campi.est) sulCampo += scheda("Colpo", "", chipStato(fatto(a, "est")), `<div class="cr-in">${["H", "P", "T"].map((x) => `<button data-est="${x}" class="${a.x.c.ext === x ? "on" : ""}" title="${x} · ${EST[x]}"><b>${x}</b></button>`).join("")}</div>`, stato("est"));
    if (C.campi.arr) {
      const f = a.x.f;
      sulCampo += scheda("Arrivo", `<b>${esc(a.x.c.end ? a.x.c.end + (a.x.c.sub || "") : "—")}</b> <span class="small">${f[6] ? "direzione presente" : a.x.c.end ? "direzione dal centro della zona" : "clic sul campo"}</span>`, chipStato(r.arr), "", stato("arr", r.arr));
    }
    sulCampo += valutaz;
    hc += blocco("Colpo, arrivo, valutazione", sulCampo);
    // ---- dopo l'attacco: muro e difesa degli avversari, coperture
    if (C.campi.dopo && serveDopo(a)) {
      const avv = avvDi(a), D = a.dopo;
      const tipo = (y) => (y.c.skill === "B" ? "Muro" : y.c.team === a.t ? "Copertura" : "Difesa");
      const righe = D.map((y) => {
        const p = propostaTocco(a, y);
        const pills = sceltaTocco(a, y.c.team).map((n) => `<button data-dt="${y.i}" data-n="${n}" class="${n === y.c.player ? "on" : ""}${n === p && n !== y.c.player ? " prop" : ""}" title="${n} ${esc(nome(y.c.team, n))}${n === p ? " · proposto" : ""}">${n}</button>`).join("");
        return `<div class="cr-dopo"><span class="dt">${tipo(y)} ${esc(y.c.eval || "")}</span><span class="cod ${y.c.team === "*" ? "home" : "away"}${y.c.player ? "" : " z00"}">${y.c.player ? y.c.player + " " + esc(nome(y.c.team, y.c.player)) : "00"}</span>
          <div class="cr-dg">${pills}</div><button class="ghost cr-dx0" data-dtx="${y.i}" title="Rimuove ${esc(codBreve(y.f[0]))}">✕</button>
          <div class="cr-dv">${COLS_VAL.slice().reverse().map((v) => `<button data-dv="${y.i}" data-v="${esc(v)}" class="${v === y.c.eval ? "on" : ""}" title="Segno ${esc(v)}">${esc(v)}</button>`).join("")}${y.c.skill === "D"
            ? `<button data-dsq="${y.i}" title="${y.c.team === a.t ? "Diventa difesa di " + esc(sq(avv)) : "Diventa copertura di " + esc(sq(a.t))} (giocatore da scegliere)">⇄ ${y.c.team === a.t ? "Difesa" : "Copertura"}</button>` : ""}</div></div>`;
      }).join("");
      const manca = [];
      if (!D.some((y) => y.c.skill === "B")) { const p = chiDifende(a, avv, MURO_DI_FRONTE[a.x.c.start]); manca.push(`<button data-dadd="B" title="Muro di ${esc(sq(avv))} (quadro: B${p || "11"})">＋ Muro${p ? " " + p : ""}</button>`); }
      if (!D.some((y) => y.c.skill === "D" && y.c.team === avv)) { const p = a.x.c.end ? chiDifende(a, avv, a.x.c.end) : 0; manca.push(`<button data-dadd="D" title="Difesa di ${esc(sq(avv))} (quadro: D${p || "7"})">＋ Difesa${p ? " " + p : ""}</button>`); }
      h += blocco("Dopo l'attacco", scheda(D.length ? `${D.length} ${D.length === 1 ? "tocco" : "tocchi"}` : "Nessun tocco", "", chipStato(fatto(a, "dopo")),
        `${righe}${manca.length ? `<div class="cr-dadd">${manca.join("")}</div>` : ""}`, stato("dopo"),
        "Quadro: B11 muro · D7 difesa (anche B11+) · Invio = giocatore proposto sui 00 · Ins: coperture e altri tocchi"));
    }
  } else {
    const b = it;
    const ZN = { 1: "posto 1", 5: "posto 5", 6: "posto 6", 7: "fra 5 e 6", 9: "fra 6 e 1" };
    hs += blocco("Giocatori", scheda("Battitore", chi(b.x), "", numeri(b.x, "data-gx"), "", "Clic sul numero (G: elenco della rosa)"));
    let zone = valutaz + scheda("Partenza", `<b>${esc(b.x.c.start || "—")}</b>`, chipStato(fatto(b, "zp")),
      `<div class="cr-gl">${bott(propZp(b), 4, { on: (v) => v === b.x.c.start, d: (v) => ZN[v] || "" })}</div>`, stato("zp"));
    zone += scheda(`Arrivo${senzaArrivo(b) ? " (facoltativo)" : ""}`, `<b>${esc(b.x.c.end ? b.x.c.end + (b.x.c.sub || "") : "—")}</b>`, senzaArrivo(b) && !r.arr ? "" : chipStato(r.arr),
      `<div class="cr-gl cr-gl3">${bott(propBatt(b), 1, { on: (v) => v === b.x.c.end, d: () => "" })}</div>`, stato("arr", r.arr));
    hc += blocco("Valutazione e zone", zone);
  }
  $("#proposte").innerHTML = h;
  $("#proposte-campo").innerHTML = hc;
  $("#proposte-alto").innerHTML = hs;
  $("#q").placeholder = C.pass === "A" ? "X5 K1 P + · Invio conferma" : (senzaArrivo(it) ? "5 (partenza) o 5 1 (partenza arrivo) · Invio conferma" : "5 1 (partenza arrivo) · Invio conferma");
  $$(".cr-prop [data-k]").forEach((el) => el.onclick = () => { scegli(Number(el.dataset.k)); $("#q").focus(); });
  $("#b-ril").onclick = () => apriRilevazione();
  const sp = sospettoDi(it);
  if (sp) {
    $("#ps-guarda").onclick = () => { C.clip = null; video.currentTime = Math.max(0, sp.t - 2); video.play().catch(() => {}); $("#q").focus(); };
    $("#ps-ril").onclick = () => { const L = sp.sc.codes, x = L.filter((y) => (tempo(y.f) ?? 0) <= sp.t).pop() || L[0]; video.currentTime = Math.max(0, sp.t - 2); apriRilevazione(x.i); };
    $("#ps-no").onclick = () => { nessunMancante(sp); if (C.filtro === "persi") avanti(); };
  }
  // scambi lunghi: l'elenco dei codici ha un'altezza massima e scorre da solo; si parte dalla riga del codice in revisione
  const sqOn = $("#azione .sq-c.on");
  if (sqOn) sqOn.parentElement.scrollTop = Math.max(0, sqOn.offsetTop - 16);
  $$("#azione .sq-c").forEach((el) => {
    const i = Number(el.dataset.i), t = tempo(C.righe[i]);
    el.onclick = () => { if (t === null) return; C.clip = null; video.currentTime = Math.max(0, t - 1); video.play().catch(() => {}); };
    el.ondblclick = () => apriRilevazione(i);
  });
  const um = $("#usa-motore");
  if (um) um.onclick = () => { usaMotore(); $("#q").focus(); };
  const ta = $("#tieni-a");
  if (ta) ta.onclick = () => { tieniA(); $("#q").focus(); };
  const tm = $("#t-meno"), tp = $("#t-piu");
  if (tm) tm.onclick = () => { spostaT(-1); $("#q").focus(); };
  if (tp) tp.onclick = () => { spostaT(1); $("#q").focus(); };
  const ga = $("#guarda-a"), gb = $("#guarda-b");
  if (ga) ga.onclick = () => { guardaDa(tFile(it)); $("#q").focus(); };
  if (gb) gb.onclick = () => { guardaDa(tMotore(it)); $("#q").focus(); };
  $$(".cr-prop [data-val]").forEach((el) => el.onclick = () => { impostaValutazione(it, el.dataset.val); disegnaTutto(); $("#q").focus(); });
  $$(".cr-prop [data-dt]").forEach((el) => el.onclick = () => {
    if (giocatoreTocco(it, Number(el.dataset.dt), Number(el.dataset.n))) avantiSeCompleto();
    $("#q").focus();
  });
  $$(".cr-prop [data-gx]").forEach((el) => el.onclick = () => { if (impostaGiocatore(it, Number(el.dataset.gx), "x")) disegnaTutto(); $("#q").focus(); });
  $$(".cr-prop [data-alz]").forEach((el) => el.onclick = () => { if (impostaGiocatore(it, Number(el.dataset.alz), "e")) disegnaTutto(); $("#q").focus(); });
  // segno del tocco e cambio di squadra della difesa (difesa ↔ copertura, giocatore a 00)
  $$(".cr-prop [data-dv]").forEach((el) => el.onclick = () => {
    const y = it.dopo.find((z) => z.i === Number(el.dataset.dv));
    if (y && y.c.eval !== el.dataset.v) { cambia(y, (c) => { c.eval = el.dataset.v; }); dopoAggiornato(it.n); disegnaTutto(); }
    $("#q").focus();
  });
  $$(".cr-prop [data-dsq]").forEach((el) => el.onclick = () => {
    const y = it.dopo.find((z) => z.i === Number(el.dataset.dsq));
    if (y) { cambia(y, (c) => { c.team = c.team === "*" ? "a" : "*"; c.player = 0; }); dopoAggiornato(it.n); disegnaTutto(); }
    $("#q").focus();
  });
  $$(".cr-prop [data-dtx]").forEach((el) => el.onclick = () => { togliTocco(it, Number(el.dataset.dtx)); disegnaTutto(); $("#q").focus(); });
  $$(".cr-prop [data-dadd]").forEach((el) => el.onclick = () => { if (aggiungiTocco(it, el.dataset.dadd)) disegnaTutto(); $("#q").focus(); });
  $$(".cr-prop [data-est]").forEach((el) => el.onclick = () => {
    cambia(it.x, (c) => { c.ext = el.dataset.est; }); setReg(it, "est", "c"); sporca(); avantiSeCompleto(); $("#q").focus();
  });
}
/* lati del campo come nella Rilevazione (sinistra = in basso): di partenza quelli scelti là; cambio a ogni set e a 8 punti
 * nel quinto, salvo le amichevoli senza cambio. "Inverti lati" vale dal set dell'azione in poi (cr.lati.<path>: set → squadra in basso). */
const altraSq = (t) => (t === "*" ? "a" : "*");
const cambioCampo = () => !C.mst || C.mst.cambio_campo !== false;
function latoInizioSet(set) {
  const m = store.get("cr.lati." + C.d.path, {});
  let da = 1, t = store.get("scout.lati." + C.d.path, "*");
  for (let s = set; s >= 1; s--) if (m[s]) { da = s; t = m[s]; break; }
  return cambioCampo() && (set - da) % 2 ? altraSq(t) : t;
}
function squadraInBasso(it) {
  const set = Number(it.sc.set) || 1, t = latoInizioSet(set);
  return set === 5 && cambioCampo() && Math.max(...String(it.sc.pt).split("-").map(Number)) >= 8 ? altraSq(t) : t;
}
function invertiLati() {
  const it = items()[C.cur];
  if (!it) return;
  const set = Number(it.sc.set) || 1, m = store.get("cr.lati." + C.d.path, {});
  m[set] = altraSq(latoInizioSet(set));
  store.set("cr.lati." + C.d.path, m);
  disegnaCampo();
}
function disegnaCampo() {
  const it = items()[C.cur];
  if (!it) { $("#campo").innerHTML = ""; return; }
  const f = C.righe[it.x.i], c = it.x.c;
  const p0 = f[4] || (C.pass === "A" ? partenzaA(it) : SE.puntoPartenza("S", c.start));
  const p1 = f[5] && f[5] !== "-1-1" ? f[5] : "";
  const p2 = f[6] || "";
  const der = !p2 && c.end ? SE.puntoArrivo(c.end, c.sub) : "";
  // ogni squadra ha il suo lato: se chi esegue sta in alto il disegno è ruotato; le coordinate nel file restano nel sistema di chi esegue
  const giu = squadraInBasso(it), gi = c.team !== giu;
  const P = [p0, p1, p2 || der].map((x) => Campo.xy(x)).filter(Boolean).map((p) => (gi ? Campo.giraXY(p[0], p[1]) : p));
  let s = "";
  if (P.length >= 2) {
    s += `<polyline points="${P.map((p) => p.join(",")).join(" ")}" fill="none" stroke="${p2 ? "#ffb870" : "#9f86ff"}" stroke-width="${p2 ? 1 : 0.7}" ${p2 ? "" : `stroke-dasharray="2 1.5"`} stroke-linejoin="round"/>`;
    const e = P[P.length - 1];
    s += `<circle cx="${e[0]}" cy="${e[1]}" r="2" fill="${p2 ? "#ffb870" : "none"}" stroke="${p2 ? "#ffb870" : "#9f86ff"}" stroke-width=".6"/>`;
  }
  if (P[0]) s += `<circle cx="${P[0][0]}" cy="${P[0][1]}" r="1.6" fill="#e6e1e3"/>`;
  $("#campo").innerHTML = Campo.svg(s, { righe: [2, 98], sottozone: true, girato: gi });
  $("#campo-nota").textContent = `In basso ${sq(giu)} · in alto ${sq(altraSq(giu))} · ${C.pass === "A" ? "Ctrl+clic = muro, poi clic = arrivo" : "clic = arrivo"} · clic destro = rimuovi`;
  const svg = $("#campo svg");
  const punto = (ev) => { const pt = svg.createSVGPoint(); pt.x = ev.clientX; pt.y = ev.clientY; const p = pt.matrixTransform(svg.getScreenCTM().inverse()); const [x, y] = gi ? Campo.giraXY(p.x, p.y) : [p.x, p.y]; return Campo.code(x, y); };
  svg.onclick = (ev) => {
    const k = punto(ev);
    if (C.pass === "A") {
      // come nella Rilevazione: Ctrl+clic = punto del muro (deviazione) in qualsiasi ordine; di solito prima il muro, poi il clic dell'arrivo
      if (ev.ctrlKey) { const g = C.righe[it.x.i]; g[4] = partenzaA(it) || g[4]; g[5] = k; collegatiA(it); }
      else { direzioneA(it, k); setReg(it, "arr", "c"); }
    } else { arrivoS(it, null, null, k); setReg(it, "arr", "c"); }
    tabellePartita(); sporca();
    // dopo il muro (Ctrl+clic) si resta sull'attacco: manca ancora il clic dell'arrivo
    if (ev.ctrlKey) disegnaTutto(); else avantiSeCompleto();
    $("#q").focus();
  };
  svg.oncontextmenu = (ev) => {
    ev.preventDefault();
    for (const x of [it.x, C.pass === "S" ? it.r : null].filter(Boolean)) { const g = C.righe[x.i]; g[4] = g[5] = g[6] = ""; }
    sporca(); disegnaTutto();
  };
}

// ------------------------------------------------------------------ video
function fmtT(t) { if (t === null || t === undefined) return "—"; const h = Math.floor(t / 3600), m = Math.floor((t % 3600) / 60), s = Math.floor(t % 60); return (h ? h + ":" + String(m).padStart(2, "0") : m) + ":" + String(s).padStart(2, "0"); }
let pollTimer = null;
function setupVideo() {
  const msg = $("#video-msg"), d = C.d;
  clearInterval(pollTimer);
  if (d.video_url) {
    msg.classList.add("hidden");
    if (video.dataset.src !== d.video_url) { video.dataset.src = d.video_url; video.src = d.video_url; }
    video.playbackRate = parseFloat($("#v-rate").value);
    return;
  }
  video.removeAttribute("src"); video.dataset.src = ""; video.load();
  msg.classList.remove("hidden");
  if (d.conversione) {
    msg.innerHTML = `<div class="box"><div>Formato video non riproducibile dal browser (XVID/AVI): conversione in MP4 con gli stessi tempi, circa 10-15 minuti.</div>
      <button class="primary" id="btn-conv">Converti il video</button><div class="bar"><i id="conv-bar"></i></div><div id="conv-msg" class="small"></div></div>`;
    $("#btn-conv").onclick = async () => {
      if (d.conv.tipo === "partita") await api("/api/converti", { name: d.conv.chiave });
      else await api("/api/converti-file", { path: d.conv.path });
      pollJobs();
    };
    pollJobs();
  } else msg.innerHTML = `<div class="box">Video non trovato per questa partita.</div>`;
}
function pollJobs() {
  clearInterval(pollTimer);
  const key = C.d.conv && C.d.conv.chiave, path = C.d.path;
  pollTimer = setInterval(async () => {
    const j = (await api("/api/lavori").catch(() => ({})))[key];
    if (!j || !C.d || path !== C.d.path) return;
    if ($("#conv-bar")) $("#conv-bar").style.width = j.avanzamento + "%";
    if ($("#conv-msg")) $("#conv-msg").textContent = j.messaggio || "";
    if (j.stato === "fatto") { clearInterval(pollTimer); await salvaSeServe(); apri(path); toast("Video pronto"); }
    if (j.stato === "errore") { clearInterval(pollTimer); toast(j.messaggio, true); }
  }, 2000);
}
function tempoClip(it) {
  let t = tempo(it.x.f);
  if (t === null) for (const y of it.sc.codes) if (tempo(y.f) !== null) { t = tempo(y.f); break; }
  return t;
}
function suona() {
  const it = items()[C.cur];
  if (!it || !C.d.video_url) return;
  // timecode non deciso con la stima del motore: lo spezzone è quello della stima (▶ A rivede lo scout)
  const t = bDiPartenza(it) ? tMotore(it) : tempoClip(it);
  if (t === null) return;
  const pre = parseFloat($("#v-pre").value) || 0, post = parseFloat($("#v-post").value) || 0;
  const t0 = t, t1 = t;
  // fino al fine azione: il punto + 1 s, ma mai meno dei secondi "dopo"
  const fine = $("#v-fine").checked && it.sc.fine !== null && it.sc.fine >= t1 ? Math.max(t1 + post, it.sc.fine + 1) : t1 + post;
  C.clip = [Math.max(0, t0 - pre), fine];
  disegnaStriscia(it);
  const go = () => { video.currentTime = C.clip[0]; video.play().catch(() => {}); };
  if (video.readyState >= 1) go(); else video.addEventListener("loadedmetadata", go, { once: true });
}
/* A (file) e B (motore) sul video: scritta grande nel secondo indicato, striscia con le tacche sotto il video */
function momentiAB(it) {
  if (!it || !conAB(it) || regDi(it).t || tFile(it) === null || tFile(it) === tMotore(it)) return null;
  return { f: tFile(it), m: tMotore(it) };
}
function disegnaStriscia(it) {
  const ab = momentiAB(it), st = $("#striscia");
  if (!ab || !C.clip) { st.classList.add("hidden"); st.innerHTML = ""; return; }
  const [c0, c1] = C.clip, x = (t) => `${Math.max(0, Math.min(100, (100 * (t - c0)) / Math.max(1, c1 - c0)))}%`;
  st.innerHTML = `<div class="tk f" style="left:${x(ab.f + 0.5)}" data-t="${ab.f}"><b>A · scout</b></div>`
    + `<div class="tk m" style="left:${x(ab.m + 0.5)}" data-t="${ab.m}"><b>B · stima motore</b></div><div class="ph" id="ph"></div>`;
  st.classList.remove("hidden");
  st.onclick = (e) => {
    const tk = e.target.closest(".tk");
    if (tk) return guardaDa(Number(tk.dataset.t));
    const r = st.getBoundingClientRect();
    video.currentTime = c0 + ((e.clientX - r.left) / r.width) * (c1 - c0); video.play().catch(() => {});
  };
}
function aggiornaAB() {
  const el = $("#marca");
  if (!el || !C.d) return;
  const it = items()[C.cur], ab = momentiAB(it), now = video.currentTime;
  const lab = ab && now >= ab.f && now < ab.f + 1 ? "f" : ab && now >= ab.m && now < ab.m + 1 ? "m" : "";
  el.className = "cr-marca " + (lab || "hidden");
  el.textContent = lab === "f" ? "A · SCOUT" : lab === "m" ? "B · STIMA MOTORE" : "";
  const ph = $("#ph");
  if (ph && C.clip) ph.style.left = `${(100 * (now - C.clip[0])) / Math.max(1, C.clip[1] - C.clip[0])}%`;
}
/* rivedi da un momento: 1 s prima, dentro lo spezzone (che resta in loop) */
function guardaDa(t) {
  if (t === null || t === undefined) return;
  // fuori dallo spezzone (timecode già deciso): lo spezzone si allarga fino a comprenderlo
  if (C.clip && (t - 1 < C.clip[0] || t > C.clip[1])) C.clip = [Math.max(0, Math.min(C.clip[0], t - 1)), Math.max(C.clip[1], t + (parseFloat($("#v-post").value) || 0))];
  video.currentTime = Math.max(C.clip ? C.clip[0] : 0, t - 1);
  video.play().catch(() => {});
}
video.addEventListener("timeupdate", () => {
  aggiornaAB();
  const clk = $("#clock");
  if (clk) clk.textContent = fmtT(video.currentTime) + "." + String(Math.floor((video.currentTime % 1) * 10));
  if (C.clip && video.currentTime >= C.clip[1]) {
    const loop = $("#v-loop");
    if (loop && loop.checked) video.currentTime = C.clip[0]; else { video.pause(); C.clip = null; }
  }
});
video.addEventListener("play", () => { const b = $("#v-play"); if (b) b.textContent = "❚❚"; });
video.addEventListener("pause", () => { const b = $("#v-play"); if (b) b.textContent = "▶︎"; });
function vaiA(k, play) {
  const L = items();
  if (!L.length) { disegnaTutto(); return; }
  const prima = C.cur;
  C.cur = Math.max(0, Math.min(L.length - 1, k));
  $("#q").value = ""; $("#q-msg").textContent = "";
  // tutti i chiamanti che cambiano la partita ridisegnano prima; qui tutto solo se la base automatica la cambia
  if (baseAlCentro(L[C.cur])) disegnaTutto();
  else spostaCur(prima);
  if (play) suona();
}
function muovi(d) {
  const i = C.vis.indexOf(C.cur);
  const j = i < 0 ? C.vis.findIndex((k) => k > C.cur) : i + d;
  if (j >= 0 && j < C.vis.length) vaiA(C.vis[j], true);
}
/* F12: timecode del video sul codice e sui collegati (alzata mezzo secondo prima, muro e difese = attacco; ricezione = battuta) */
function f12() {
  const it = items()[C.cur];
  if (!it || !C.d.video_url) return;
  const tv = video.currentTime, t = Math.floor(tv);
  tieniT0(it);
  C.righe[it.x.i][12] = String(t);
  if (C.pass === "A") {
    if (it.e) C.righe[it.e.i][12] = String(Math.max(0, Math.floor(tv - 0.5)));
    for (const y of it.dopo) C.righe[y.i][12] = String(t);
  } else if (it.r) C.righe[it.r.i][12] = String(t);
  setReg(it, "t", "c");
  sporca(); disegnaTutto(); suona();
  toast(`Timecode manuale impostato: ${fmtT(t)}`);
}

/* −1 / +1 s sul timecode dell'attacco (o della battuta), con i collegati come F12; lo spezzone riparte dal nuovo
 * timecode, così ripetendo si vede il momento prima (l'utente 2026-10-25: "troppo avanti, non riesco a portarlo indietro") */
function spostaT(d) {
  const it = items()[C.cur];
  if (!it) return;
  if (bDiPartenza(it)) metteMotore(it, tMotore(it));      // si sposta il timecode che si sta guardando (stima motore)
  const t = tempo(it.x.f);
  if (t === null) return toast("Codice senza timecode: F12 dalla posizione del video", true);
  const nuovo = Math.max(0, t + d);
  tieniT0(it);
  const sposta = (y) => { const v = tempo(y.f); if (v !== null) C.righe[y.i][12] = String(Math.max(0, v + (nuovo - t))); };
  C.righe[it.x.i][12] = String(nuovo);
  if (C.pass === "A") { if (it.e) sposta(it.e); for (const y of it.dopo) sposta(y); } else if (it.r) sposta(it.r);
  setReg(it, "t", "c");
  sporca(); disegnaTutto(); suona();
}

/* Shift+F12: il tempo proposto dal motore sull'attacco e sui collegati (alzata = attacco − 1 s come DV4,
 * muro e difese = attacco), poi lo spezzone riparte da lì per vederlo subito. */
function tieniA() {
  const it = items()[C.cur];
  if (!it || !conAB(it)) return;
  const t0 = regDi(it).t0;
  if (t0) {
    C.righe[it.x.i][12] = String(t0.a);
    if (it.e) C.righe[it.e.i][12] = t0.e !== undefined ? t0.e : String(Math.max(0, t0.a - 1));
    (it.dopo || []).forEach((y, k) => { if (t0.d[k] !== undefined) C.righe[y.i][12] = t0.d[k]; });
    if (it.r && t0.r !== undefined) C.righe[it.r.i][12] = t0.r;
    delete regDi(it).t0;
  }
  setReg(it, "t", "c"); sporca(); toast("Timecode confermato: A (scout)");
  if (C.autoAvanti && completo(it)) avanti(); else { disegnaTutto(); suona(); }
}
/* prima di mettere il tempo del programma si tengono quelli del file, così A li rimette */
function tieniT0(it) {
  if (regDi(it).t0) return;
  const t = tempo(it.x.f);
  if (t === null) return;
  setReg(it, "t0", { a: t, e: it.e ? C.righe[it.e.i][12] : undefined, d: (it.dopo || []).map((y) => C.righe[y.i][12]),
    r: it.r ? C.righe[it.r.i][12] : undefined });
}
function metteMotore(it, m) {
  tieniT0(it);
  C.righe[it.x.i][12] = String(m);
  if (it.e) C.righe[it.e.i][12] = String(Math.max(0, m - 1));
  for (const y of it.dopo || []) C.righe[y.i][12] = String(m);
  if (it.r) C.righe[it.r.i][12] = String(m);        // battuta: la ricezione nello stesso secondo
}
function usaMotore() {
  const it = items()[C.cur], m = it ? tMotore(it) : null;
  if (m === null) return toast("Stima del motore non disponibile per questo attacco", true);
  metteMotore(it, m);
  setReg(it, "t", "c");
  sporca(); toast("Timecode confermato: B (stima motore)");
  if (C.autoAvanti && completo(it)) avanti(); else { disegnaTutto(); suona(); }
}

// ------------------------------------------------------------------ preparazione automatica
function setterDi(f, t) { const s = spos(f, t); return s ? lineup(f, t)[s - 1] : null; }
function prepara() {
  const manc = LA().filter((a) => !a.e && !SENZA_ALZATA.has(a.x.c.combo) && setterDi(a.x.f, a.t) && a.x.c.player !== setterDi(a.x.f, a.t));
  const sec = LA().filter((a) => !a.x.c.combo && SECONDA[a.x.c.start]);
  const sicure = LA().filter((a) => !a.x.c.combo && !(C.reg.A[a.n] || {}).comb && (propComb(a)[0] || {}).p >= FIDUCIA);
  dialog(`<h2>Preparazione automatica</h2>
    <p class="note">Operazioni su ${C.squadra === "tutte" ? "entrambe le squadre" : esc(sq(C.squadra))}. Le proposte inserite risultano «Automatiche» e restano da controllare (filtro Automatiche).</p>
    <div class="cr-campi" style="display:grid;gap:8px;margin:10px 0">
      <label><input type="checkbox" id="pp-alz" ${manc.length ? "checked" : "disabled"}> Alzate mancanti: <b>${manc.length}</b> <span class="small">(palleggiatore in campo, timecode = attacco − 1 s, valutazione ${esc(C.evE)})</span></label>
      <label><input type="checkbox" id="pp-sec" ${sec.length ? "checked" : "disabled"}> Seconda linea 1 / 6 / 5 → 9 / 8 / 7: <b>${sec.length}</b> attacchi</label>
      <label><input type="checkbox" id="pp-comb" ${sicure.length ? "checked" : "disabled"}> Combinazioni con fiducia ≥ 90%: <b>${sicure.length}</b> attacchi</label>
      <label><input type="checkbox" id="pp-base" checked> Basi con fiducia ≥ 90% (dopo le alzate e le combinazioni)</label>
    </div>
    <div class="row-actions"><div class="grow"></div><button onclick="chiudiDialog()">Annulla</button><button class="primary" id="pp-ok">Applica</button></div>`);
  $("#pp-ok").onclick = () => {
    const n = { alz: 0, sec: 0, comb: 0, base: 0 };
    if ($("#pp-sec").checked) for (const a of sec) { cambia(a.x, (c) => { c.start = SECONDA[c.start]; }); n.sec++; }
    if ($("#pp-alz").checked) {
      // dal fondo, così gli indici delle righe prima restano buoni
      for (const a of manc.slice().sort((x, y) => y.x.i - x.x.i)) {
        const f = C.righe[a.x.i], st = setterDi(f, a.t), t = tempo(f);
        const g = f.slice();
        g[0] = SE.toString({ ...SE.emptyCode(), team: a.t, player: st, skill: "E", type: a.x.c.type || "H", eval: C.evE });
        g[1] = g[2] = g[3] = g[4] = g[5] = g[6] = "";
        // un secondo prima dell'attacco, ma non prima del codice che la precede (i timecode restano in ordine)
        let prec = null;
        for (let j = a.x.i - 1; j >= 0 && prec === null; j--) if (isCod(C.righe[j][0])) prec = tempo(C.righe[j]);
        g[12] = t === null ? "" : String(Math.min(t, Math.max(t - 1, prec ?? 0)));
        C.righe.splice(a.x.i, 0, g);
        n.alz++;
      }
    }
    analizza();
    if ($("#pp-comb").checked) for (const a of LA()) {
      if (a.x.c.combo || (C.reg.A[a.n] || {}).comb) continue;
      const p = propComb(a)[0];
      if (p && p.p >= FIDUCIA && applicaCombo(a, p.v)) { setReg(a, "comb", "a"); n.comb++; if (baseSpeculare(a, "a")) n.base++; }
    }
    if ($("#pp-base").checked) for (const a of LA()) {
      if (!vuoleBase(a) || !a.e || /^K/.test(a.e.c.combo) || (C.reg.A[a.n] || {}).base) continue;
      const p = propCall(a)[0];
      if (p && p.p >= FIDUCIA && applicaBase(a, p.v)) { setReg(a, "base", "a"); n.base++; }
    }
    chiudiDialog();
    analizza(); sporca(); disegnaTutto();
    toast(`${n.alz} alzate · ${n.sec} zone di seconda linea · ${n.comb} combinazioni · ${n.base} basi`);
  };
}

// ------------------------------------------------------------------ salvataggio
Diario.contesto = () => ({
  partita: C.d ? (C.d.path || "").split(/[\\/]/).pop() : "",
  passo: C.pass, cur: C.cur, righe: C.righe ? C.righe.length : 0,
  dirty: !!C.dirty, salva_in_volo: C._salvaInVolo || 0,
  video_t: video && Number.isFinite(video.currentTime) ? +video.currentTime.toFixed(1) : null,
});
function aggiornaStato() {
  const el = $("#stato");
  if (!el) return;
  el.textContent = C.dirty ? "● modifiche da salvare" : C.d && C.d.esiste ? "salvato" : "nessuna modifica";
  el.classList.toggle("dirty", C.dirty);
}
function salva() {
  const p = (C.codaSalva || Promise.resolve()).then(() => _salvaOra());
  C.codaSalva = p.catch(() => {});
  return p;
}
async function _salvaOra(sovrascrivi = false) {
  clearTimeout(C.salvaT);
  if (!C.d || !C.dirty) return true;
  if (Conflitto.aperto && !sovrascrivi) return false;      // in attesa della scelta nella striscia
  const d = C.d;
  const t0 = performance.now();
  C._salvaInVolo = (C._salvaInVolo || 0) + 1;
  if (C._salvaInVolo > 1) Diario.evento("salvataggio-concorrente", { in_volo: C._salvaInVolo, file: (d.path || "").split(/[\\/]/).pop() }, true);
  const partita = partitaOra();
  let ok = false;
  try {
    C.dirty = false;
    const esito = await api("/api/correzione/salva", { path: d.path, partita, registro: C.reg, versione: d.versione, sovrascrivi });
    d.versione = esito.versione;
    d.esiste = true;
    ok = true;
    const cr = $("#dove .crea"); if (cr) cr.remove();
    Diario.evento("salvataggio", { file: (d.path || "").split(/[\\/]/).pop(), durata_ms: Math.round(performance.now() - t0) });
  } catch (e) {
    C.dirty = true;
    if (e.dati && e.dati.conflitto) conflittoCorrezione(true);
    else {
    Diario.evento("salvataggio-errore", { file: (d.path || "").split(/[\\/]/).pop(), errore: String(e.message || e), durata_ms: Math.round(performance.now() - t0) }, true);
    toast("Salvataggio non riuscito: " + e.message, true);
    }
  } finally {
    C._salvaInVolo = Math.max(0, (C._salvaInVolo || 1) - 1);
  }
  aggiornaStato();
  return ok;
}
async function salvaSeServe() { return C.dirty ? salva() : true; }
function partitaOra() {
  const d = C.d;
  return { meta: d.meta, squadre: d.squadre, combinazioni: d.tab_combinazioni, chiamate: d.tab_chiamate, video: d.video, righe: C.righe, durate: d.durate };
}
/* file corretto (o scout) cambiato in un'altra finestra: la versione non scelta resta fra le versioni precedenti */
function conflittoCorrezione(modifiche) {
  Conflitto.mostra({ modifiche,
    ricarica: async () => {
      if (C.dirty) await api("/api/partita/scarta", { path: C.d.salva_in, partita: partitaOra(), registro: C.reg });
      C.dirty = false;
      await apri(C.d.path);
    },
    sostituisci: async () => { if (!(await _salvaOra(true))) throw new Error("salvataggio non riuscito"); } });
}
Conflitto.sorveglia(async () => {
  if (!C.d || C.ril) return;                                // con la Rilevazione aperta qui sopra il file cambia da lì
  const d = C.d, leggi = async () => { await (C.codaSalva || Promise.resolve()); return api("/api/partita/versione?tipo=correzione&path=" + encodeURIComponent(d.path)); };
  const diversa = (r) => C.d === d && !C.ril && !C.dirty && r.versione !== d.versione;
  if (diversa(await leggi()) && diversa(await leggi())) conflittoCorrezione(false);
});
window.primaDiUscire = async () => {
  video.pause();
  if (C.d && (C.dirty || C._salvaInVolo)) {
    const ok = await salva();
    if (!ok) throw new Error("salvataggio Post-scout non riuscito");
  }
};

// ------------------------------------------------------------------ elenco delle partite
async function elenco() {
  await salvaSeServe();
  C.d = null; video.pause(); clearInterval(pollTimer);
  history.replaceState(null, "", "/correzione");
  $("#lavoro").classList.add("hidden"); $("#scelta").classList.remove("hidden");
  $("#cr-righe").innerHTML = `<tr><td colspan="5" class="small" style="padding:20px">Caricamento partite…</td></tr>`;
  C.lista = C.stagione ? await api("/api/home?stagione=" + encodeURIComponent(C.stagione)).catch(() => []) : [];
  disegnaLista();
}
function disegnaLista() {
  const q = $("#cr-cerca").value.trim().toLowerCase(), ultima = store.get("cr.ultima", "");
  const L = C.lista.filter((x) => !x.errore && x.codici && (!q || [x.casa, x.ospite, x.data, x.file, x.cartella].join(" ").toLowerCase().includes(q)));
  $("#cr-vuoto").classList.toggle("hidden", L.length > 0);
  $("#cr-vuoto").textContent = !C.stagione ? "Nessuna stagione: creazione in Stagioni e squadre." : C.lista.length ? "Nessuna partita con questo filtro." : "Nessuna partita in questa stagione.";
  $("#cr-righe").innerHTML = L.map((x) => {
    const video = !x.video ? `<span class="badge no">Assente</span>` : x.video_ok ? `<span class="badge ok">Collegato</span>` : `<span class="badge warn" title="${esc(x.video)}">Non trovato</span>`;
    const cor = x.corretto ? `<span class="badge ok">Presente</span><div class="m-file">${esc(x.corretto.split(/[\\/]/).pop())}</div>` : `<span class="badge warn">Assente</span><div class="m-file">Generato al primo salvataggio</div>`;
    return `<tr data-p="${esc(x.path)}" class="${ultima === x.path ? "sel" : ""}"><td>${esc(x.data)}</td>
      <td><div class="m-teams">${esc(x.casa)}<span class="vs">–</span>${esc(x.ospite)}</div><div class="m-file">${esc(doveFile(x))}</div></td>
      <td>${video}</td><td>${cor}</td><td class="acts"><button class="primary">${x.corretto ? "Riprendi la correzione" : "Avvia correzione"}</button></td></tr>`;
  }).join("");
  $$("#cr-righe tr").forEach((tr) => { tr.onclick = (e) => { if (e.target.closest("button")) apri(tr.dataset.p); }; tr.ondblclick = () => apri(tr.dataset.p); });
}
$("#cr-cerca").oninput = disegnaLista;

// ------------------------------------------------------------------ comandi
$("#b-elenco").onclick = () => elenco();
$("#b-salva").onclick = () => { C.dirty = true; salva().then((ok) => { if (ok) toast("Salvato"); }); };
$("#b-prepara").onclick = () => prepara();
$$("#passata button").forEach((b) => b.onclick = () => { C.pass = b.dataset.p; store.set("cr.passata", C.pass); C.cur = 0; disegnaTutto(); vaiA(primoDaFare(), true); $("#q").focus(); });
$$("#squadra button").forEach((b) => b.onclick = () => { C.squadra = b.dataset.s; store.set("cr.squadra." + C.d.path, C.squadra); C.cur = 0; disegnaTutto(); vaiA(primoDaFare(), true); $("#q").focus(); });
$$("#filtro button, #f-momenti, #f-persi").forEach((b) => b.onclick = () => { C.filtro = b.dataset.f; if (C.filtro !== "momenti" && C.filtro !== "persi") store.set("cr.filtro", C.filtro); disegnaTutto(); $("#q").focus(); });
$("#b-persi-cerca").onclick = () => cercaMancanti();
$("#v-prev").onclick = () => muovi(-1);
$("#v-next").onclick = () => muovi(1);
$("#v-replay").onclick = () => suona();
$("#v-play").onclick = () => (video.paused ? video.play().catch(() => {}) : video.pause());
$("#v-rate").onchange = () => { video.playbackRate = parseFloat($("#v-rate").value); };
// spezzone: i valori scelti restano (di partenza 1 s prima e 5 s dopo)
const SPEZ = store.get("cr.spezzone", { pre: 1, post: 5, fine: false });
$("#v-pre").value = SPEZ.pre; $("#v-post").value = SPEZ.post; $("#v-fine").checked = !!SPEZ.fine;
for (const id of ["#v-pre", "#v-post", "#v-fine"]) $(id).onchange = () => {
  store.set("cr.spezzone", { pre: parseFloat($("#v-pre").value) || 0, post: parseFloat($("#v-post").value) || 0, fine: $("#v-fine").checked });
  testoSpez(); suona();
};
function testoSpez() {
  $("#v-spez-txt").textContent = `−${$("#v-pre").value} / +${$("#v-post").value} s${$("#v-fine").checked ? " · fine azione" : ""}`;
}
testoSpez();
// il riquadro dello spezzone si chiude cliccando fuori
document.addEventListener("mousedown", (e) => { const d = $(".cr-piu"); if (d.open && !d.contains(e.target)) d.open = false; });
$("#v-f12").onclick = () => f12();
$("#campo-gira").onclick = () => { invertiLati(); $("#q").focus(); };
// grandezza del video: altezza massima in vh (− / + / maniglia) e modalità larga senza la colonna di sinistra
function videoH(v) {
  v = Math.max(30, Math.min(100, Math.round(v)));
  document.documentElement.style.setProperty("--cr-vh", v >= 100 ? "100%" : v + "vh");
  store.set("cr.videoH2", v);
}
function videoLargo(on) {
  $("#lavoro").classList.toggle("largo", on);
  $("#v-largo").classList.toggle("on", on);
  store.set("cr.videoLargo", on);
}
// di partenza il video riempie l'altezza libera (100); − / + lo riducono o lo riportano pieno
videoH(store.get("cr.videoH2", 100));
videoLargo(!!store.get("cr.videoLargo", false));
const vhOra = () => { const v = store.get("cr.videoH2", 100); return v >= 100 ? Math.round($(".cr-video").getBoundingClientRect().height / innerHeight * 100) : v; };
$("#v-meno").onclick = () => videoH(vhOra() - 6);
$("#v-piu").onclick = () => { if (store.get("cr.videoH2", 100) < 100) videoH(vhOra() + 6 >= 88 ? 100 : vhOra() + 6); };
$("#v-largo").onclick = () => videoLargo(!$("#lavoro").classList.contains("largo"));
video.addEventListener("dblclick", () => videoLargo(!$("#lavoro").classList.contains("largo")));
$("#btn-help").onclick = () => $("#help").classList.remove("hidden");
/* clic nel quadro = si scrive: ogni tasto va nel testo (niente scorciatoie) fino a Invio, Esc o uscita dal quadro */
let scrivo = false;
$("#q").addEventListener("mousedown", () => { scrivo = true; });
$("#q").addEventListener("blur", () => { scrivo = false; });
$("#q").addEventListener("input", () => {
  const el = $("#q"), p = el.selectionStart;
  el.value = el.value.toUpperCase(); el.setSelectionRange(p, p);
  const q = leggiQuadro(el.value);
  $("#q-msg").innerHTML = q.err.length ? `<span class="err">${esc(q.err.join(" "))}?</span>` : [q.comb && `combinazione ${esc(q.comb)}`, q.base && `base ${esc(q.base)}`, q.val && `valutazione ${esc(q.val)}`, q.est && esc(EST[q.est]), q.zp && `partenza ${esc(q.zp)}`, q.zona && `arrivo ${esc(q.zona)}${esc(q.sub)}`, q.num !== null && `giocatore ${esc(q.num)}`,
    ...q.tocchi.map((tc) => `${tc.skill === "B" ? "muro" : "difesa"} ${tc.n}${tc.team ? " " + esc(sq(tc.team)) : ""}${tc.val ? " " + esc(tc.val) : ""}`)].filter(Boolean).join(" · ");
});
document.addEventListener("keydown", (e) => {
  if ($("#lavoro").classList.contains("hidden")) return;
  if (!$("#ril").classList.contains("hidden")) return;   // tasti alla Rilevazione incorporata
  if (!$("#dlg").classList.contains("hidden") || !$("#help").classList.contains("hidden")) {
    if (e.key === "Escape") { chiudiDialog(); $("#help").classList.add("hidden"); $("#q").focus(); }
    return;
  }
  const inQ = document.activeElement === $("#q"), vuoto = !$("#q").value;
  if (document.activeElement && document.activeElement.tagName === "INPUT" && !inQ) return;
  if (document.activeElement && document.activeElement.tagName === "SELECT") return;
  if (e.ctrlKey && (e.key === "s" || e.key === "S")) { e.preventDefault(); C.dirty = true; salva().then((ok) => { if (ok) toast("Salvato"); }); return; }
  if (e.key === "F12") { e.preventDefault(); if (e.shiftKey) usaMotore(); else f12(); return; }
  // F10 / F11 = timecode −1 / +1 s, come i tasti del video in Rilevazione (richiesta dell'utente 2026-10-25)
  if (e.key === "F10" || e.key === "F11") { e.preventDefault(); spostaT(e.key === "F10" ? -1 : 1); return; }
  if (e.key === "Insert") { e.preventDefault(); toccoDopo(); return; }
  if (e.ctrlKey && (e.key === "e" || e.key === "E")) { e.preventDefault(); apriRilevazione(); return; }
  if (e.key === "Enter") { e.preventDefault(); scrivo = false; conferma(); return; }
  if (e.key === "Escape") { scrivo = false; $("#q").value = ""; $("#q-msg").textContent = ""; return; }
  const libero = vuoto && !(inQ && scrivo);   // quadro vuoto e non scelto con il clic: valgono le scorciatoie
  // valutazione: a quadro vuoto cambia subito; con testo nel quadro il tasto del layout scrive il suo carattere (ù → #)
  const chVal = tastoValutazione(e);
  if (chVal && libero) { e.preventDefault(); impostaValutazione(items()[C.cur], chVal); disegnaTutto(); return; }
  if (chVal && chVal !== e.key) {
    e.preventDefault();
    const el = $("#q"), p = el.selectionStart ?? el.value.length, f = el.selectionEnd ?? p;
    el.value = el.value.slice(0, p) + chVal + el.value.slice(f); el.focus(); el.setSelectionRange(p + 1, p + 1);
    el.dispatchEvent(new Event("input", { bubbles: true }));
    return;
  }
  // altri caratteri del codice secondo il layout dei tasti della Rilevazione (à → a, ò → *): sempre nel quadro
  const chCod = !e.ctrlKey && !e.altKey ? Tasti.carattere(e) : null;
  if (chCod && chCod !== e.key) {
    e.preventDefault();
    const el = $("#q"), p = el.selectionStart ?? el.value.length, f = el.selectionEnd ?? p;
    el.value = el.value.slice(0, p) + chCod + el.value.slice(f); el.focus(); el.setSelectionRange(p + chCod.length, p + chCod.length);
    el.dispatchEvent(new Event("input", { bubbles: true }));
    return;
  }
  if (!libero) { if (!inQ) $("#q").focus(); return; }
  // battute: i numeri si scrivono nel quadro ("5 5", "5 1C", l'utente 2026-10-18); proposte con il clic o Invio a quadro vuoto
  if (/^[1-6]$/.test(e.key) && !e.ctrlKey && !e.altKey && C.pass === "A") { e.preventDefault(); scegli(Number(e.key)); return; }
  // A / B = il momento, dove file e programma non sono d'accordo (nessun codice comincia con A o B)
  if (/^[aAbB]$/.test(e.key) && !e.ctrlKey && !e.altKey && items()[C.cur] && conAB(items()[C.cur])) {
    e.preventDefault(); if (/[aA]/.test(e.key)) tieniA(); else usaMotore(); return;
  }
  if (e.key === "ArrowDown") { e.preventDefault(); muovi(1); return; }
  if (e.key === "ArrowUp") { e.preventDefault(); muovi(-1); return; }
  if (e.key === "ArrowLeft" || e.key === "ArrowRight") { e.preventDefault(); C.clip = null; video.currentTime = Math.max(0, video.currentTime + (e.key === "ArrowLeft" ? -1 : 1) * (e.shiftKey ? 5 : 1)); return; }
  if (e.key === " ") { e.preventDefault(); video.paused ? video.play().catch(() => {}) : video.pause(); return; }
  if (e.key === "r" || e.key === "R") { e.preventDefault(); suona(); return; }
  if ((e.key === "g" || e.key === "G") && !e.ctrlKey && !e.altKey) { e.preventDefault(); cambiaGiocatore(e.shiftKey && C.pass === "A" ? "e" : "x"); return; }
  if (!inQ && e.key.length === 1) $("#q").focus();
});
window.addEventListener("beforeunload", (ev) => { if (C.dirty && !window._spikelabsUscita) { salva(); ev.preventDefault(); ev.returnValue = ""; } });

async function avvio() {
  Tasti.carica();
  C.stagione = await selettoreStagione($("#sel-stagione"), async (n) => { C.stagione = n; elenco(); });
  const p = new URLSearchParams(location.search).get("path");
  if (p) return apri(p);
  elenco();
}
avvio().catch((e) => toast(e.message, true));
