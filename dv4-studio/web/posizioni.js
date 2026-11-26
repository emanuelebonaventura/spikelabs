"use strict";
/* Posizioni in ricezione e in difesa (richiesta dell'utente 2026-11-03): per ogni battuta o attacco avversario
 * l'utente ferma il video sull'istante giusto (il colpo d'attacco, o poco prima della battuta) e preme Invio;
 * il server dà i giocatori della squadra che riceve o difende in quell'istante, che si salvano per l'azione.
 * Coordinate della squadra: X 0-900 da sinistra guardando la rete, D 0-900 distanza dalla rete.
 * 2026-11-04: per ogni azione c'è anche la stima all'istante proposto, e ogni pallino ha il giocatore della
 * formazione (rotazione dello scout, libero al posto del centrale di seconda linea); l'assegnazione impara
 * dalle azioni revisionate nella stessa rotazione. */

const P = { path: null, x: null, sel: null, reg: { azioni: {}, colori: {} }, stime: {}, chiaveStime: "", idx: {} };
const ZONA_C = { 4: [150, 150], 3: [450, 150], 2: [750, 150], 7: [150, 450], 8: [450, 450], 9: [750, 450], 5: [150, 750], 6: [450, 750], 1: [750, 750] };
// da dove parte, visto da chi riceve o difende (rete in alto): l'attaccante in 4 sta alla nostra destra
const PART_ATT = { 4: 780, 3: 450, 2: 120, 7: 780, 8: 450, 9: 120 };
const PART_BAT = { 1: 120, 9: 285, 6: 450, 7: 615, 5: 780 };
// posizione tipo di ogni posto in campo, prima di avere azioni revisionate
const TIPO_POS = {
  ricezione: { 4: [120, 260], 3: [450, 120], 2: [780, 260], 5: [160, 620], 6: [450, 680], 1: [740, 620] },
  difesa: { 4: [130, 110], 3: [450, 80], 2: [770, 110], 5: [150, 700], 6: [450, 790], 1: [750, 700] },
};
const SPEZ_PRIMA = 2.5, SPEZ_DOPO = 1.5;
const VIOLA = "#c58cff", GRIGIO = "#b9b3c2", ARANCIO = "#ff8a4c", GIALLO = "#ffd54a";
const RUOLO = ["P", "S1", "C", "O", "S2", "C"];        // dal palleggiatore in avanti nell'ordine di rotazione

const tipo = () => $("#tipo .on").dataset.t;
const sq = () => $("#squadra .on")?.dataset.s || "*";
const nomeSq = (s) => P.x?.squadre[s]?.nome || (s === "*" ? "Casa" : "Ospite");
const cognome = (team, n) => P.x?.giocatori[team]?.[String(n)] || "";
const mmss = (s) => `${Math.floor(s / 3600)}:${String(Math.floor((s % 3600) / 60)).padStart(2, "0")}:${(s % 60).toFixed(1).padStart(4, "0")}`;
const voce = (a) => P.reg.azioni?.[a.id];
const gSel = () => { const v = $("#f-gioc").value; return v ? Number(v) : null; };

/* ------------------------------------------------------------------ chi è in campo */
function liberiDi(s) {
  return Object.entries(P.x.rosa?.[s] || {}).filter(([, g]) => g.L).map(([n]) => Number(n));
}
/* il libero in uso: quello più presente nelle azioni revisionate, se no il primo della rosa */
function liberoDi(s) {
  const L = liberiDi(s);
  if (L.length < 2) return L[0] ?? null;
  const c = {};
  Object.values(P.reg.azioni || {}).forEach((v) => v.sq === s && v.giocatori.forEach((g) => { if (L.includes(g.n)) c[g.n] = (c[g.n] || 0) + 1; }));
  return L.slice().sort((p, q) => (c[q] || 0) - (c[p] || 0))[0];
}
/* giocatori in campo nell'azione: [{n, p (posto 1-6), ruolo}]; il libero prende il posto del centrale di seconda
 * linea, tranne quando quel centrale batte (difesa nello scambio in cui la squadra è al servizio) */
function inCampo(a) {
  if (!a.form || a.form.length !== 6) return [];
  const out = a.form.map((n, i) => ({ n, p: i + 1, ruolo: a.rot ? RUOLO[(i + 1 - a.rot + 6) % 6] : "" })).filter((g) => g.n != null);
  const lib = liberoDi(a.sq);
  if (lib != null && a.rot) {
    const cent = out.find((g) => [5, 6, 1].includes(g.p) && g.ruolo === "C");
    const batte = a.tipo === "difesa" && a.batte === a.sq && cent?.p === 1;
    if (cent && !batte) { cent.sostituito = cent.n; cent.n = lib; cent.ruolo = "L"; }
  }
  return out;
}
const liberoIn = (a) => inCampo(a).find((q) => q.ruolo === "L")?.n ?? null;

/* posizione attesa di un giocatore: media delle azioni revisionate nella stessa rotazione (e zona di partenza),
 * se no la posizione tipo del suo posto */
function attesa(a, g) {
  const rev = Object.entries(P.reg.azioni || {}).filter(([id, v]) => v.tipo === a.tipo && v.sq === a.sq && id !== a.id);
  const prendi = (pred) => {
    const pt = [];
    rev.forEach(([id, v]) => { const b = P.idx[id]; if (b && pred(b)) { const q = v.giocatori.find((x) => x.n === g.n); if (q) pt.push(q); } });
    return pt.length ? [pt.reduce((s, q) => s + q.X, 0) / pt.length, pt.reduce((s, q) => s + q.D, 0) / pt.length] : null;
  };
  return prendi((b) => b.rot === a.rot && b.zp === a.zp) || prendi((b) => b.rot === a.rot) || tipoPos(a, g);
}
/* senza revisioni: in difesa il posto in campo; in ricezione conta il ruolo (schiacciatori e libero ricevono
 * dalla linea dietro anche se sono in prima linea, palleggiatore e centrale a rete, opposto fuori ricezione) */
function tipoPos(a, g) {
  const [x, d] = TIPO_POS[a.tipo][g.p];
  if (a.tipo !== "ricezione" || !g.ruolo) return [x, d];
  const avanti = [2, 3, 4].includes(g.p);
  if (["S1", "S2", "L"].includes(g.ruolo)) return [x, 600];
  if (g.ruolo === "O") return [x, avanti ? 200 : 780];
  return [x, 150];                                     // palleggiatore e centrale
}

/* assegna i giocatori in campo ai pallini con la distanza minima dalla posizione attesa (ricerca completa:
 * sei giocatori e pochi pallini); il pallino che il server riconosce dal colore va al libero */
function assegna(a, gioc) {
  const C = inCampo(a);
  const G = gioc.map((p) => ({ ...p, n: null }));
  if (!C.length) return G;
  const lib = C.find((g) => g.ruolo === "L");
  const conL = G.some((q) => q.L);
  const att = C.map((g) => attesa(a, g));
  const costo = (ci, gi) => {
    const p = G[gi], [x, d] = att[ci];
    let c = Math.hypot(p.X - x, p.D - d);
    if (p.L && C[ci] !== lib) c += 300;
    if (!p.L && C[ci] === lib && conL) c += 200;
    return c;
  };
  const SALTA = 320;                                   // giocatore senza pallino (coperto o non rilevato)
  let meglio = Infinity, scelta = null;
  const usati = new Array(G.length).fill(false), cur = [];
  (function giro(ci, tot) {
    if (tot >= meglio) return;
    if (ci === C.length) { meglio = tot; scelta = cur.slice(); return; }
    for (let gi = 0; gi < G.length; gi++) if (!usati[gi]) {
      usati[gi] = true; cur[ci] = gi; giro(ci + 1, tot + costo(ci, gi)); usati[gi] = false;
    }
    cur[ci] = -1; giro(ci + 1, tot + SALTA);
  })(0, 0);
  (scelta || []).forEach((gi, ci) => { if (gi >= 0) G[gi].n = C[ci].n; });
  return G;
}

/* le posizioni dell'azione: quelle revisionate, se no la stima con l'assegnazione */
function posizioni(a) {
  const v = voce(a);
  if (v) return { ...v, stima: false, giocatori: v.giocatori.some((g) => g.n != null) ? v.giocatori : assegna(a, v.giocatori) };
  const s = P.stime[a.id];
  if (!s || !s.giocatori?.length) return null;
  if (!s._ass || s._rev !== P.nRev) { s._ass = assegna(a, s.giocatori); s._rev = P.nRev; }
  return { t: s.t, tv: a.prop, sq: a.sq, tipo: a.tipo, largo: s.largo, giocatori: s._ass, stima: true };
}

async function caricaStime(forza) {
  const t = tipo(), s = sq(), k = `${t}|${s}`;
  if (!forza && k === P.chiaveStime) return;
  P.chiaveStime = k;
  const L = P.x.azioni.filter((a) => a.tipo === t && a.sq === s && a.vicina && !P.stime[a.id]);
  if (!L.length) return;
  $("#n-elenco").textContent = "Calcolo delle stime…";
  P.caricando = k; disegnaCampo();
  try { Object.assign(P.stime, await api("/api/posizioni/stime", { path: P.path, sq: s, azioni: L.map((a) => ({ id: a.id, t: a.prop })) })); }
  catch (e) { P.chiaveStime = ""; toast("Stime non disponibili: " + e.message, true); }   // al prossimo cambio si riprova
  if (P.caricando === k) P.caricando = null;
  if (`${tipo()}|${sq()}` === k) { opzioniFiltri(); disegnaElenco(); disegnaCampo(); disegnaSovra(); }
}

/* ------------------------------------------------------------------ campo */
function campoSVG(a, v, opt = {}) {
  const g = v ? v.giocatori : [];
  const parti = [];
  const tratt = v?.stima ? ` stroke-dasharray="26 16"` : "";
  parti.push(`<rect x="0" y="0" width="900" height="900" fill="#1c1b1d" stroke="${v?.stima ? "#8c8496" : "#5c5764"}" stroke-width="${v?.stima ? 6 : 4}"${tratt}/>`);
  parti.push(`<line x1="0" y1="300" x2="900" y2="300" stroke="#4a4652" stroke-width="3" stroke-dasharray="14 10"/>`);
  parti.push(`<line x1="-40" y1="0" x2="940" y2="0" stroke="#e6e1e3" stroke-width="10"/>`);
  const px = a.tipo === "difesa" ? PART_ATT[a.zp] : PART_BAT[a.zp];
  if (px != null) parti.push(`<circle cx="${px}" cy="${a.tipo === "difesa" ? -70 : -120}" r="${opt.mini ? 34 : 26}" fill="${ARANCIO}"/>`);
  if (ZONA_C[a.za]) { const [zx, zy] = ZONA_C[a.za], d = opt.mini ? 40 : 30; parti.push(`<path d="M${zx - d} ${zy - d}L${zx + d} ${zy + d}M${zx + d} ${zy - d}L${zx - d} ${zy + d}" stroke="${ARANCIO}" stroke-width="${opt.mini ? 16 : 12}" stroke-linecap="round"/>`); }
  const lib = liberoIn(a), sel = gSel();
  g.forEach((p, i) => {
    const isL = p.n != null ? p.n === lib : p.L, isS = sel != null && p.n === sel;
    if (opt.mini && !opt.compagni && !isS && !(sel == null && isL)) return;
    const r = isS || isL ? (opt.mini ? 58 : 48) : (opt.mini ? 44 : 38);
    const col = isS ? GIALLO : isL ? VIOLA : GRIGIO;
    parti.push(`<g class="g" data-i="${i}"><circle cx="${p.X}" cy="${p.D}" r="${r}" fill="${col}"/>` +
      (opt.mini && !isS && !isL ? "" : `<text x="${p.X}" y="${p.D + (opt.mini ? 18 : 15)}" text-anchor="middle" font-size="${opt.mini ? 50 : 42}" font-weight="700" fill="#141215">${p.n ?? "?"}</text>`) + `</g>`);
  });
  if (opt.media) {
    const [mx, md] = opt.media;
    parti.push(`<circle cx="${mx}" cy="${md}" r="70" fill="none" stroke="${sel != null ? GIALLO : VIOLA}" stroke-width="12"/>`);
  }
  return `<svg viewBox="-60 -170 1020 1100" xmlns="http://www.w3.org/2000/svg">${parti.join("")}</svg>`;
}

function disegnaCampo() {
  const a = P.sel, v = a && posizioni(a);
  $("#menu-g").classList.add("hidden");
  $("#campo").innerHTML = a ? campoSVG(a, v) : "";
  $("#campo-tit").textContent = !v ? "Campo" : v.stima ? "Campo · stima non revisionata" : "Campo · revisionato";
  const mancano = v ? inCampo(a).filter((g) => !v.giocatori.some((p) => p.n === g.n)).map((g) => g.n) : [];
  $("#campo-info").innerHTML = !a ? "" : !v
    ? (a.vicina && P.caricando ? "Calcolo delle stime in corso…" : a.vicina ? "Stima non disponibile: fermare il video sull'istante corretto e premere Invio." : "Metà campo lontana: nessuna stima.")
    : `Istante ${mmss(v.t)} · ${v.giocatori.length} rilevati` + (mancano.length ? ` · non rilevati: ${mancano.join(", ")}` : "") +
      (v.stima ? " · Invio a video fermo sull'istante proposto conferma la stima" : "");
  $("#b-togli").disabled = !(a && voce(a));
  $("#b-conferma").disabled = !v || !v.stima;
  $$("#campo .g").forEach((el) => el.addEventListener("click", (e) => menuGiocatore(Number(el.dataset.i), e)));
}

/* clic su un pallino: menu con i giocatori in campo; la scelta si salva come revisione */
function menuGiocatore(i, e) {
  const a = P.sel, v = a && posizioni(a);
  if (!v) return;
  const C = inCampo(a), cur = v.giocatori[i].n;
  const altri = Object.keys(P.x.rosa?.[a.sq] || {}).map(Number).filter((n) => !C.some((g) => g.n === n)).sort((p, q) => p - q);
  const voceM = (n, et) => `<button data-n="${n}" class="${n === cur ? "on" : ""}"><b>${n == null ? "—" : n}</b> <span>${esc(et)}</span></button>`;
  const m = $("#menu-g");
  m.innerHTML = `<div class="t">Pallino: giocatore</div>` + C.map((g) => voceM(g.n, `${cognome(a.sq, g.n)} · ${g.ruolo === "L" ? "libero" : `P${g.p}${g.ruolo ? " " + g.ruolo : ""}`}`)).join("") +
    (altri.length ? `<details><summary>Altri della rosa</summary>${altri.map((n) => voceM(n, cognome(a.sq, n))).join("")}</details>` : "") +
    voceM(null, "nessuno (staff, avversario, doppione)");
  const box = $(".ps-campo-box").getBoundingClientRect();
  m.style.top = Math.max(40, e.clientY - box.top + 12) + "px";
  m.classList.remove("hidden");
  $$("#menu-g button").forEach((b) => b.addEventListener("click", () => assegnaA(i, b.dataset.n === "null" ? null : Number(b.dataset.n))));
}

async function assegnaA(i, n) {
  const a = P.sel, v = posizioni(a);
  const g = v.giocatori.map((p) => ({ ...p }));
  const prima = g[i].n;
  if (n != null) g.forEach((p, k) => { if (k !== i && p.n === n) p.n = prima; });   // scambio con chi lo aveva
  g[i].n = n;
  const L = liberiDi(a.sq);
  g.forEach((p) => { p.L = p.n != null && L.includes(p.n); });
  const imparaL = n != null && L.includes(n) ? { sq: a.sq, t: v.t, box: g[i].box } : null;
  await salva(a, { t: v.t, tv: v.tv, sq: a.sq, tipo: a.tipo, largo: v.largo, giocatori: g }, imparaL);
  toast(imparaL ? "Libero indicato: la tinta della maglia si usa per le stime" : `Pallino assegnato: ${n ?? "nessuno"}`);
}

/* riquadri sul video, con i numeri dei giocatori (solo a video fermo sull'istante delle posizioni) */
function disegnaSovra() {
  const cv = $("#sovra"), vid = $("#video");
  const w = vid.clientWidth, h = vid.clientHeight;
  Object.assign(cv.style, { left: vid.offsetLeft + "px", top: vid.offsetTop + "px", width: w + "px", height: h + "px" });
  cv.width = w; cv.height = h;
  const c = cv.getContext("2d");
  c.clearRect(0, 0, w, h);
  const a = P.sel, v = a && posizioni(a);
  if (!v || !vid.paused || Math.abs(vid.currentTime - v.tv) > 0.06 || !vid.videoWidth) return;
  // l'immagine dentro l'elemento è adattata (contain): bande nere ai lati o sopra e sotto (2026-11-03: riquadri spostati)
  const s = Math.min(w / vid.videoWidth, h / vid.videoHeight);
  const k = s * (vid.videoWidth / (v.largo || vid.videoWidth));
  const ox = (w - vid.videoWidth * s) / 2, oy = (h - vid.videoHeight * s) / 2;
  const lib = liberoIn(a), sel = gSel();
  v.giocatori.forEach((p) => {
    const [x0, y0, x1, y1] = [p.box[0] * k + ox, p.box[1] * k + oy, p.box[2] * k + ox, p.box[3] * k + oy];
    const col = sel != null && p.n === sel ? GIALLO : p.n != null && p.n === lib ? VIOLA : GRIGIO;
    c.strokeStyle = col; c.lineWidth = col === GRIGIO ? 2 : 3;
    c.setLineDash(v.stima ? [6, 4] : []);
    c.strokeRect(x0, y0, x1 - x0, y1 - y0);
    c.setLineDash([]);
    const et = String(p.n ?? "?");
    c.font = "bold 13px Segoe UI";
    const tw = c.measureText(et).width + 10;
    c.fillStyle = col; c.fillRect(x0, y0 - 18, tw, 18);
    c.fillStyle = "#141215"; c.fillText(et, x0 + 5, y0 - 4);
  });
}

/* ------------------------------------------------------------------ filtri ed elenco */
const FILTRI = ["#f-set", "#f-rot", "#f-chi", "#f-val", "#f-zona", "#f-za", "#f-comb", "#f-stato"];
const VAL_NOME = { "#": "#", "+": "+", "!": "!", "-": "−", "/": "/", "=": "=" };

function base() {
  const t = tipo(), s = sq(), lont = $("#f-lontana").checked;
  return P.x ? P.x.azioni.filter((a) => a.tipo === t && a.sq === s && (lont || a.vicina)) : [];
}
function passa(a, salta) {
  const f = (id) => (id === salta ? "" : $(id).value);
  const g = salta === "#f-gioc" ? null : gSel();
  return (!f("#f-set") || String(a.set) === f("#f-set")) && (!f("#f-rot") || String(a.rot) === f("#f-rot")) &&
    (!f("#f-chi") || `${a.esegue}${a.num}` === f("#f-chi")) && (!f("#f-val") || a.val === f("#f-val")) &&
    (!f("#f-zona") || a.zp === f("#f-zona")) && (!f("#f-za") || a.za === f("#f-za")) &&
    (!f("#f-comb") || a.comb === f("#f-comb")) &&
    (!f("#f-stato") || (f("#f-stato") === "riv") === !!voce(a)) &&
    (g == null || inCampo(a).some((q) => q.n === g));
}
function filtrate() { return base().filter((a) => passa(a)); }

function opzioniFiltri() {
  const t = tipo(), B = base();
  const opz = (id, valori, nome) => {
    const el = $(id), v = el.value;
    const conta = {};
    B.filter((a) => passa(a, id)).forEach((a) => { const k = valori(a); if (k !== "" && k != null) conta[k] = (conta[k] || 0) + 1; });
    const chiavi = Object.keys(conta).sort((p, q) => (isNaN(p) || isNaN(q) ? String(p).localeCompare(q) : p - q));
    if (v && !chiavi.includes(v)) chiavi.push(v);
    el.innerHTML = `<option value="">tutti</option>` + chiavi.map((k) => `<option value="${esc(k)}" ${k === v ? "selected" : ""}>${esc(nome(k))} (${conta[k] || 0})</option>`).join("");
    el.classList.toggle("on", !!v);
  };
  opz("#f-set", (a) => a.set, (k) => `Set ${k}`);
  opz("#f-rot", (a) => a.rot, (k) => `P${k}`);
  opz("#f-chi", (a) => `${a.esegue}${a.num}`, (k) => `${k.slice(1)} ${cognome(k[0], k.slice(1))}`);
  opz("#f-val", (a) => a.val, (k) => VAL_NOME[k] || k);
  opz("#f-zona", (a) => a.zp, (k) => k);
  opz("#f-za", (a) => a.za, (k) => k);
  opz("#f-comb", (a) => a.comb, (k) => k);
  $("#f-stato").classList.toggle("on", !!$("#f-stato").value);
  $("#f-comb-lab").classList.toggle("hidden", t !== "difesa");
  $("#f-chi-lab").textContent = t === "difesa" ? "Attaccante" : "Battitore";
  // giocatori della squadra analizzata in campo nelle azioni filtrate
  const gv = $("#f-gioc").value, conta = {}, ruolo = {};
  B.filter((a) => passa(a, "#f-gioc")).forEach((a) => inCampo(a).forEach((q) => { conta[q.n] = (conta[q.n] || 0) + 1; if (q.ruolo === "L") ruolo[q.n] = "libero"; }));
  const nn = Object.keys(conta).map(Number).sort((p, q) => p - q);
  if (gv && !nn.includes(Number(gv))) nn.push(Number(gv));
  $("#f-gioc").innerHTML = `<option value="">tutti i giocatori</option>` + nn.map((n) => `<option value="${n}" ${String(n) === gv ? "selected" : ""}>${n} ${esc(cognome(sq(), n))}${ruolo[n] ? " · " + ruolo[n] : ""} (${conta[n] || 0})</option>`).join("");
  $("#f-gioc").classList.toggle("on", !!gv);
  const attivi = FILTRI.filter((id) => $(id).value).length + (gv ? 1 : 0);
  $("#f-azzera").classList.toggle("hidden", !attivi);
  $("#f-azzera").textContent = `Svuota filtri (${attivi})`;
}

function disegnaElenco() {
  const L = filtrate();
  const riv = L.filter(voce).length, st = L.filter((a) => !voce(a) && P.stime[a.id]?.giocatori?.length).length;
  $("#n-elenco").textContent = `${L.length} ${tipo() === "difesa" ? "attacchi avversari" : "battute avversarie"} · revisionate ${riv} · stime ${st}`;
  $("#elenco").innerHTML = L.map((a) => {
    const r = voce(a), s = P.stime[a.id]?.giocatori?.length;
    return `<div class="ps-it ${a === P.sel ? "cur" : ""} ${a.vicina ? "" : "lont"}" data-id="${a.id}" title="${a.vicina ? "" : "Metà campo lontana dalla telecamera: rilevamento poco affidabile"}">
    <span class="sc">S${a.set} · ${a.scambio}</span><span class="cd">${esc(a.codice.slice(0, 9))} ${esc(cognome(a.esegue, a.num))}</span><span class="ok ${r ? "" : "st"}" title="${r ? "Revisionata" : s ? "Stima" : ""}">${r ? "✓" : s ? "~" : ""}</span></div>`;
  }).join("") || `<div class="empty">Nessuna azione con questi filtri</div>`;
  $$("#elenco .ps-it").forEach((el) => el.addEventListener("click", () => scegli(P.idx[el.dataset.id])));
  if ($("#vista .on").dataset.v === "tutte") disegnaTutte();
}

function descrivi(a) {
  const att = `${a.esegue === "*" ? nomeSq("*") : nomeSq("a")} n. ${a.num} ${cognome(a.esegue, a.num)}`;
  const cosa = a.tipo === "difesa" ? `Attacco ${a.comb || ""} da ${a.zp || "?"} a ${a.za || "?"}` : `Battuta da ${a.zp || "?"} a ${a.za || "?"}`;
  return `<b>Set ${a.set} · scambio ${a.scambio}</b> · ${esc(cosa)} ${esc(a.val)} · ${esc(att)} · <span class="cd">${esc(a.codice)}</span>` +
    ` · ${a.tipo === "difesa" ? "difende" : "riceve"} ${esc(nomeSq(a.sq))}${a.rot ? ` in P${a.rot}` : ""}`;
}

async function scegli(a) {
  if (!a) return;
  P.sel = a;
  $("#azione").innerHTML = descrivi(a);
  const v = voce(a);
  $("#nota").textContent = !a.vicina ? "Squadra nella metà campo lontana dalla telecamera: rilevamento poco affidabile."
    : v ? "Posizioni revisionate: Invio su un altro istante le sostituisce; clic su un pallino per cambiare il giocatore."
    : a.tipo === "difesa" ? "Stima all'istante proposto (colpo d'attacco). Istante non corretto: fermare il video al colpo e premere Invio."
    : "Stima all'istante proposto (poco prima del colpo di battuta). Istante non corretto: fermare il video con i ricevitori fermi e premere Invio.";
  disegnaElenco(); disegnaCampo();
  $(`#elenco .ps-it[data-id="${a.id}"]`)?.scrollIntoView({ block: "nearest" });
  const vid = $("#video");
  if (v) { vid.pause(); vid.currentTime = v.tv; }
  else spezzone();
}

function spezzone() {
  const a = P.sel, vid = $("#video");
  if (!a) return;
  P.fine = a.prop + SPEZ_DOPO;
  P.fermaA = a.prop;                                  // lo spezzone si ferma sull'istante proposto
  vid.currentTime = Math.max(0, a.prop - SPEZ_PRIMA);
  vid.playbackRate = Number($("#vel").value);
  vid.play().catch(() => {});
}

/* ------------------------------------------------------------------ istante */
async function istante() {
  const a = P.sel, vid = $("#video");
  if (!a) return;
  vid.pause();
  const tv = vid.currentTime;
  const p = posizioni(a);
  if (p && p.stima && Math.abs(tv - a.prop) < 0.06) return confermaStima();
  let r;
  try { r = await api(`/api/posizioni/campo?path=${encodeURIComponent(P.path)}&t=${tv.toFixed(3)}&sq=${encodeURIComponent(a.sq)}`); }
  catch (e) { return toast(e.message, true); }
  if (!r.giocatori.length) return toast(r.errore || "Nessun giocatore rilevato in questo istante", true);
  await salva(a, { t: r.t, tv, sq: a.sq, tipo: a.tipo, largo: r.largo, giocatori: assegna(a, r.giocatori) });
  vid.currentTime = tv;
  toast(`Posizioni salvate: ${r.giocatori.length} giocatori`);
}

async function confermaStima() {
  const a = P.sel, p = a && posizioni(a);
  if (!p || !p.stima) return;
  await salva(a, { t: p.t, tv: p.tv, sq: a.sq, tipo: a.tipo, largo: p.largo, giocatori: p.giocatori });
  toast("Stima confermata");
  prossima(1);
}

async function salva(a, v, libero) {
  try { P.reg = (await api("/api/posizioni/salva", { path: P.path, id: a.id, voce: v, libero })).registro; }
  catch (e) { return toast("Salvataggio non riuscito: " + e.message, true); }
  P.reg.azioni = P.reg.azioni || {};
  P.nRev = (P.nRev || 0) + 1;                          // le stime si riassegnano con le revisioni nuove
  if (libero) { P.stime = {}; caricaStime(true); }     // tinta del libero nuova: stime da rifare
  opzioniFiltri(); disegnaElenco(); disegnaCampo(); disegnaSovra();
}

/* ------------------------------------------------------------------ tutte le posizioni */
function disegnaTutte() {
  const conStime = $("#t-stime").checked;
  const L = filtrate().map((a) => [a, posizioni(a)]).filter(([, v]) => v && (conStime || !v.stima));
  const comp = $("#t-compagni").checked, g = gSel();
  const chi = g != null ? `n. ${g} ${cognome(sq(), g)}` : "libero";
  $("#t-media-lab").textContent = `posizione media (${chi})`;
  let media = null;
  if ($("#t-media").checked) {
    const pt = L.map(([a, v]) => v.giocatori.find((p) => p.n != null && p.n === (g != null ? g : liberoIn(a)))).filter(Boolean);
    if (pt.length) media = [pt.reduce((s, q) => s + q.X, 0) / pt.length, pt.reduce((s, q) => s + q.D, 0) / pt.length];
  }
  const riv = L.filter(([, v]) => !v.stima).length;
  $("#t-n").textContent = `${L.length} azioni · revisionate ${riv} · stime ${L.length - riv} · in evidenza: ${chi}`;
  $("#griglia").innerHTML = L.map(([a, v]) => `<div class="ps-mini ${v.stima ? "stima" : ""}" data-id="${a.id}"><div class="t"><span>S${a.set} · ${a.scambio} · ${a.rot ? "P" + a.rot + " · " : ""}${esc(a.codice.slice(0, 9))}</span><b>${v.stima ? "stima" : "✓"}</b></div>${campoSVG(a, v, { mini: true, compagni: comp, media })}</div>`).join("")
    || `<div class="empty">Nessuna posizione con questi filtri</div>`;
  $$("#griglia .ps-mini").forEach((el) => el.addEventListener("click", () => { vista("rev"); scegli(P.idx[el.dataset.id]); }));
}

function vista(v) {
  $$("#vista button").forEach((b) => b.classList.toggle("on", b.dataset.v === v));
  $("#rev").classList.toggle("hidden", v !== "rev");
  $("#tutte").classList.toggle("hidden", v !== "tutte");
  if (v === "tutte") disegnaTutte();
  else disegnaSovra();
}

/* ------------------------------------------------------------------ apertura */
async function elencoPartite(stagione) {
  $("#lavoro").classList.add("hidden"); $("#scelta").classList.remove("hidden");
  $("#ps-righe").innerHTML = `<tr><td colspan="6" class="m-file" style="padding:20px">Caricamento partite…</td></tr>`;
  P.lista = [];
  try { P.lista = stagione ? await api(`/api/posizioni/elenco?stagione=${encodeURIComponent(stagione)}`) : []; } catch (e) { toast(e.message, true); }
  P.stagione = stagione;
  disegnaPartite();
}

function disegnaPartite() {
  const q = $("#ps-cerca").value.trim().toLowerCase(), ultima = store.get("pos.ultima", "");
  const L = P.lista.filter((x) => !q || [x.titolo, x.data, x.file, x.cartella].join(" ").toLowerCase().includes(q));
  $("#ps-vuoto").classList.toggle("hidden", L.length > 0);
  $("#ps-vuoto").textContent = !P.stagione ? "Nessuna stagione: creazione in Stagioni e squadre." : P.lista.length ? "Nessuna partita con questo filtro." : "Nessuna partita in questa stagione.";
  const conta = (n) => n ? `<b>${n}</b> <span class="m-file">posizioni</span>` : `<span class="m-file">—</span>`;
  $("#ps-righe").innerHTML = L.map((x) => {
    const an = x.analisi ? `<span class="badge ok">Eseguita</span>` : x.video ? `<span class="badge warn">Non eseguita</span>` : `<span class="badge no">Video assente</span>`;
    const lib = x.liberi ? `<div class="m-file">Libero riconosciuto · ${x.liberi} ${x.liberi === 1 ? "squadra" : "squadre"}</div>` : "";
    const fatte = x.ricezioni + x.difese;
    const btn = x.analisi ? `<button class="primary" data-a="apri">${fatte ? "Riprendi" : "Avvia revisione"}</button>`
      : x.video ? `<button data-a="analisi">Analisi video</button>` : "";
    const dove = [x.cartella, x.file].filter(Boolean).join(" · ");
    return `<tr data-p="${esc(x.path)}" class="${ultima === x.path ? "sel" : ""} ${x.analisi ? "" : "ps-off"}"><td>${esc(x.data)}</td>
      <td><div class="m-teams">${esc(x.titolo).replace(" – ", '<span class="vs">–</span>')}</div><div class="m-file">${esc(dove)}</div></td>
      <td>${an}${lib}</td><td>${conta(x.ricezioni)}</td><td>${conta(x.difese)}</td><td class="acts">${btn}</td></tr>`;
  }).join("");
  const apriP = (p) => { store.set("pos.ultima", p); location.href = "/posizioni?path=" + encodeURIComponent(p); };
  const analisi = (p) => { store.set("partita.attiva", p); location.href = "/?analisi=1"; };
  $$("#ps-righe tr[data-p]").forEach((tr) => {
    const x = P.lista.find((y) => y.path === tr.dataset.p);
    tr.onclick = (e) => { const b = e.target.closest("button"); if (b) (b.dataset.a === "apri" ? apriP : analisi)(x.path); };
    tr.ondblclick = () => (x.analisi ? apriP : x.video ? analisi : () => {})(x.path);
  });
}
$("#ps-cerca").oninput = disegnaPartite;

async function apri(path) {
  $("#scelta").classList.add("hidden"); $("#lavoro").classList.remove("hidden");
  try { P.x = await api("/api/posizioni/apri?path=" + encodeURIComponent(path)); }
  catch (e) { toast(e.message, true); $("#titolo").textContent = e.message; return; }
  P.path = P.x.path;
  P.reg = P.x.registro || {}; P.reg.azioni = P.reg.azioni || {};
  P.idx = Object.fromEntries(P.x.azioni.map((a) => [a.id, a]));
  $("#titolo").textContent = `${nomeSq("*")} – ${nomeSq("a")}`;
  const s0 = store.get("pos.sq." + P.path, Object.keys(P.x.squadre).find((k) => Pref.eMia(P.x.squadre[k].nome, P.x.squadre[k].codice)) || "*");
  $("#squadra").innerHTML = ["*", "a"].map((s) => `<button data-s="${s}" class="${s === s0 ? "on" : ""}">${esc(P.x.squadre[s].codice || nomeSq(s))}</button>`).join("");
  $$("#squadra button").forEach((b) => b.addEventListener("click", () => {
    $$("#squadra button").forEach((x) => x.classList.toggle("on", x === b)); store.set("pos.sq." + P.path, b.dataset.s); cambiaFiltri();
  }));
  if (!P.x.video_url) toast(P.x.conversione ? "Video in conversione: riprovare tra qualche minuto" : "Video non disponibile", true);
  else $("#video").src = P.x.video_url;
  cambiaFiltri();
}

function cambiaFiltri() {
  opzioniFiltri();
  disegnaElenco();
  caricaStime();
  const L = filtrate();
  if (!P.sel || !L.includes(P.sel)) scegli(L.find((a) => !voce(a)) || L[0]);
}

/* ------------------------------------------------------------------ comandi */
function sposta(d) { const v = $("#video"); v.pause(); P.fermaA = null; v.currentTime = Math.max(0, v.currentTime + d); }
function prossima(d) {
  const L = filtrate(), i = L.indexOf(P.sel);
  const a = L[Math.min(L.length - 1, Math.max(0, i + d))];
  if (a && a !== P.sel) scegli(a);
}

function guida() {
  $("#dlg").innerHTML = `<div class="card"><h3>Comandi</h3><table class="small">
    <tr><td><b>Invio</b></td><td>posizioni nell'istante del video (e salvataggio)</td></tr>
    <tr><td><b>Spazio</b></td><td>riproduci / pausa</td></tr>
    <tr><td><b>← →</b></td><td>indietro / avanti 0,1 s · con Shift 1 s</td></tr>
    <tr><td><b>↓ ↑</b></td><td>azione seguente / precedente</td></tr>
    <tr><td><b>R</b></td><td>riproduci lo spezzone dall'inizio</td></tr>
    <tr><td><b>Invio</b> sull'istante proposto</td><td>conferma della stima e azione seguente</td></tr>
    <tr><td><b>Clic su un pallino</b></td><td>assegnazione del giocatore (il libero insegna la tinta della maglia)</td></tr></table>
    <div class="ps-r" style="margin-top:12px"><div class="grow"></div><button id="dlg-ok" class="primary">Chiudi</button></div></div>`;
  $("#dlg").classList.remove("hidden");
  $("#dlg-ok").onclick = () => $("#dlg").classList.add("hidden");
}

document.addEventListener("keydown", (e) => {
  if (!P.x || e.target.closest?.("input, select, textarea")) return;
  if (!$("#dlg").classList.contains("hidden")) { if (e.key === "Escape") $("#dlg").classList.add("hidden"); return; }
  const v = $("#video");
  const k = e.key;
  if (k === " ") { e.preventDefault(); P.fermaA = null; v.paused ? (v.playbackRate = Number($("#vel").value), v.play()) : v.pause(); }
  else if (k === "ArrowLeft") { e.preventDefault(); sposta(e.shiftKey ? -1 : -0.1); }
  else if (k === "ArrowRight") { e.preventDefault(); sposta(e.shiftKey ? 1 : 0.1); }
  else if (k === "ArrowDown") { e.preventDefault(); prossima(1); }
  else if (k === "ArrowUp") { e.preventDefault(); prossima(-1); }
  else if (k === "Enter") { e.preventDefault(); istante(); }
  else if (k === "r" || k === "R") spezzone();
  else if (k === "?") guida();
});

(async function avvio() {
  $("#nav").innerHTML = nav("/posizioni");
  const vid = $("#video");
  vid.addEventListener("timeupdate", () => {
    $("#ora").textContent = mmss(vid.currentTime);
    if (P.fermaA != null && !vid.paused && vid.currentTime >= P.fermaA) { vid.pause(); vid.currentTime = P.fermaA; P.fermaA = null; }
  });
  ["pause", "play", "seeked", "loadedmetadata"].forEach((ev) => vid.addEventListener(ev, () => { $("#b-play").textContent = vid.paused ? "▶" : "❚❚"; $("#ora").textContent = mmss(vid.currentTime); disegnaSovra(); }));
  window.addEventListener("resize", disegnaSovra);
  $("#b-m1").onclick = () => sposta(-1); $("#b-m01").onclick = () => sposta(-0.1);
  $("#b-p1").onclick = () => sposta(1); $("#b-p01").onclick = () => sposta(0.1);
  $("#b-play").onclick = () => { P.fermaA = null; vid.paused ? (vid.playbackRate = Number($("#vel").value), vid.play()) : vid.pause(); };
  $("#vel").onchange = () => { vid.playbackRate = Number($("#vel").value); };
  $("#b-spezzone").onclick = spezzone;
  $("#b-istante").onclick = istante;
  $("#b-togli").onclick = () => P.sel && salva(P.sel, null);
  $("#b-conferma").onclick = confermaStima;
  $("#f-azzera").onclick = () => { [...FILTRI, "#f-gioc"].forEach((id) => { $(id).value = ""; }); cambiaFiltri(); disegnaCampo(); disegnaSovra(); };
  document.addEventListener("click", (e) => { if (!e.target.closest("#menu-g, #campo .g")) $("#menu-g").classList.add("hidden"); });
  $("#b-elenco").onclick = () => { location.href = "/posizioni"; };
  $("#btn-help").onclick = guida;
  $$("#tipo button").forEach((b) => b.addEventListener("click", () => { $$("#tipo button").forEach((x) => x.classList.toggle("on", x === b)); cambiaFiltri(); }));
  $$("#vista button").forEach((b) => b.addEventListener("click", () => vista(b.dataset.v)));
  [...FILTRI, "#f-gioc", "#f-lontana"].forEach((s) => $(s).addEventListener("change", () => { cambiaFiltri(); disegnaCampo(); disegnaSovra(); }));
  ["#t-media", "#t-compagni", "#t-stime"].forEach((s) => $(s).addEventListener("change", disegnaTutte));
  const path = new URLSearchParams(location.search).get("path");
  const st = await selettoreStagione($("#sel-stagione"), (n) => { if (!path) elencoPartite(n); else location.href = "/posizioni"; });
  if (path) apri(path); else elencoPartite(st);
})();
