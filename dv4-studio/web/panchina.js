"use strict";
/* Panchina: pagina pubblica in sola lettura con la partita in corso di rilevazione (server: panchina.py).
 * Si aggiorna da sola ogni 2 s; il video dal vivo è HLS (hls.js dove il browser non lo legge da solo). */
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const S = { v: null, versione: 0, vista: "partita", numSet: "tot", palSq: "a", palFase: "tutte", palSet: "tutti", palRot: "tutte", raFiltro: "tutte", offTesto: "Video in pausa (solo dati)", hls: null, live: true, timer: null, tab: false, videoDisp: false, vidOff: false, vidGen: 0, replayN: 0, nativo: false };
const SQ = { "*": "home", a: "away" };
const VAL_OK = "#", VAL_KO = "=/";
const pct = (a, b) => (b ? Math.round((100 * a) / b) + "%" : "—");
const video = $("#video");

async function get(url) {
  const ac = typeof AbortController !== "undefined" ? new AbortController() : null;
  const to = ac ? setTimeout(() => ac.abort(), 10000) : null;
  try {
    const r = await fetch(url, { cache: "no-store", credentials: "same-origin", priority: "high", signal: ac ? ac.signal : undefined });
    if (r.status === 401) { if (r.body && r.body.cancel) r.body.cancel().catch(() => {}); const e = new Error("pin"); e.pin = true; throw e; }
    if (!r.ok) { if (r.body && r.body.cancel) r.body.cancel().catch(() => {}); throw new Error("HTTP " + r.status); }
    return await r.json();
  } finally {
    if (to) clearTimeout(to);
  }
}

// ------------------------------------------------------------------ accesso
function login() {
  $("#app").classList.add("hidden"); $("#login").classList.remove("hidden");
  setTimeout(() => $("#pin").focus(), 50);
}
async function entra() {
  const pin = $("#pin").value.trim();
  if (!pin || $("#b-pin").disabled) return;
  // rete della palestra assente o lenta: messaggio in #pin-msg invece di un errore silenzioso
  const ac = typeof AbortController !== "undefined" ? new AbortController() : null;
  const to = ac ? setTimeout(() => ac.abort(), 10000) : null;
  $("#b-pin").disabled = true; $("#pin-msg").textContent = "";
  let r;
  try {
    r = await fetch("/api/login", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ pin }), credentials: "same-origin", signal: ac ? ac.signal : undefined });
  } catch (e) {
    $("#pin-msg").textContent = e && e.name === "AbortError" ? "Il PC non risponde (tempo scaduto): verificare la connessione e riprovare"
      : "Connessione assente: verificare la rete e riprovare";
    return;
  } finally {
    if (to) clearTimeout(to);
    $("#b-pin").disabled = false;
  }
  const j = await r.json().catch(() => ({}));
  if (!r.ok) { $("#pin-msg").textContent = j.errore || "Accesso non riuscito"; $("#pin").select(); return; }
  $("#pin").value = ""; $("#pin-msg").textContent = "";
  avvio();
}
$("#b-pin").onclick = entra;
$("#pin").addEventListener("keydown", (e) => { if (e.key === "Enter") entra(); });

// ------------------------------------------------------------------ segnalazioni al PC (diario)
/* Il tablet ricorda i suoi buchi di connessione e gli errori del video e li manda al PC appena torna in linea
 * (POST /api/segnala → diario di SpikeLabs, eventi "panchina-tablet-…"): così si capisce da che parte era il problema. */
const SEG = { coda: [], buco: null };
const rete = () => { const c = navigator.connection || {}; return { online: navigator.onLine, rete: c.effectiveType || "", downlink: c.downlink ?? null, rtt: c.rtt ?? null, visibile: document.visibilityState }; };
const oraIt = () => new Date().toLocaleTimeString("it-IT", { hour12: false });
function segnala(tipo, dati) {
  SEG.coda.push({ tipo, ora_tablet: oraIt(), ...rete(), ...dati });
  if (SEG.coda.length > 30) SEG.coda.splice(0, SEG.coda.length - 30);
}
async function inviaSegnalazioni() {
  if (!SEG.coda.length) return;
  const evs = SEG.coda.splice(0, 20);
  try {
    const r = await fetch("/api/segnala", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(evs), credentials: "same-origin", keepalive: true });
    if (!r.ok && r.status !== 401 && r.status !== 429) SEG.coda.unshift(...evs);
  } catch (e) { SEG.coda.unshift(...evs); }
}
document.addEventListener("visibilitychange", () => segnala(document.visibilityState === "visible" ? "visibile" : "nascosta", {}));
window.addEventListener("offline", () => segnala("offline", {}));

// ------------------------------------------------------------------ aggiornamento
let giroAttivo = false, eraOffline = false;
async function giro() {
  if (giroAttivo) return;
  giroAttivo = true;
  let pausa = 2000;
  let j = null;
  try {
    j = await get("/api/stato?v=" + S.versione);
  } catch (e) {
    giroAttivo = false;
    if (e.pin) { clearTimeout(S.timer); S.timer = null; eraOffline = false; return login(); }
    if (!SEG.buco) SEG.buco = { da: Date.now(), ora: oraIt(), errore: String(e.name === "AbortError" ? "timeout 10 s" : e.message || e), tentativi: 0, ...rete() };
    SEG.buco.tentativi++;
    eraOffline = true;
    $("#agg").textContent = "Connessione interrotta…";
    if (S.hls && S.live && !S.vidOff) $("#v-stato").textContent = "Connessione interrotta…";
    clearTimeout(S.timer);
    S.timer = setTimeout(giro, 3000);
    return;
  }
  try {
    S.voff = Number(j.video_off) || 0;
    const ripreso = eraOffline;
    eraOffline = false;
    if (SEG.buco) {
      const b = SEG.buco; SEG.buco = null;
      segnala("buco", { inizio: b.ora, durata_s: Math.round((Date.now() - b.da) / 1000), errore: b.errore, tentativi: b.tentativi,
        online_inizio: b.online, rete_inizio: b.rete, rtt_inizio: b.rtt, visibile_inizio: b.visibile });
    }
    inviaSegnalazioni();
    if (j.vuota) {
      $("#tabellone").innerHTML = `<div class="small" style="grid-column:1/-1">Nessuna partita in rilevazione.</div>`;
      $("#agg").textContent = "";
      videoOn(j.video);
    } else {
      if (!j.uguale) { S.v = j; S.versione = j.versione; disegna(); }
      else if (S.v) { $("#agg").textContent = "aggiornato " + S.v.aggiornato; }
      // al rientro da un buco di segnale: ricostruisce l'HLS dal bordo live (evita buchi nel buffer MediaSource)
      if (ripreso && j.video && S.live && !S.vidOff && S.vista === "partita") {
        videoDistruggi();
      }
      if (ripreso) tabellinoVista(true);
      videoOn(j.video); fissi();
    }
  } finally {
    giroAttivo = false;
  }
  clearTimeout(S.timer);
  S.timer = setTimeout(giro, pausa);
}
window.addEventListener("online", () => {
  if ($("#app").classList.contains("hidden")) return;
  clearTimeout(S.timer);
  giro();
});
/* schermo acceso mentre la Panchina è in vista (Screen Wake Lock). Il browser lo offre solo in HTTPS (link pubblico) o
 * su localhost; in rete locale (http://IP:porta) non c'è e lo schermo segue le impostazioni del tablet. Il blocco cade
 * quando la pagina va in secondo piano: si richiede al ritorno visibile e al primo tocco. */
let schermo = null, schermoChiesto = false;
async function schermoAcceso() {
  if (schermo || schermoChiesto || !navigator.wakeLock || document.visibilityState !== "visible" || $("#app").classList.contains("hidden")) return;
  schermoChiesto = true;
  try {
    schermo = await navigator.wakeLock.request("screen");
    schermo.addEventListener("release", () => { schermo = null; });
  } catch (e) { /* negato (risparmio energetico, pagina non attiva): si riprova al prossimo tocco o rientro */ }
  schermoChiesto = false;
}
document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") schermoAcceso(); });
document.addEventListener("pointerdown", schermoAcceso, { passive: true });
async function avvio() {
  $("#login").classList.add("hidden"); $("#app").classList.remove("hidden");
  if (ls.get("pn.soloDati") === "1" && !S.vidOff) soloDati(true);
  schermoAcceso();
  clearTimeout(S.timer);
  giro();
}

// ------------------------------------------------------------------ disegno
function disegna() {
  const v = S.v;
  $("#agg").textContent = "aggiornato " + v.aggiornato;
  tabellone(v); formazioni(v); corso(v); scambi(v);
  if (S.vista === "numeri") numeri(v);
  if (S.vista === "pall") pall(v);
  fissi();
}
/* altezza di tabellone e schede quando restano fissi in cima: il video non va più alto dello spazio che resta */
function fissi() {
  const tab = $("#tabellone"), nav = $("#nav"), de = document.documentElement.style;
  de.setProperty("--tab-h", tab.offsetHeight + "px");
  const st = (el) => getComputedStyle(el).position === "sticky";
  de.setProperty("--fisso", ((st(tab) ? tab.offsetHeight : 0) + (st(nav) ? nav.offsetHeight : 0)) + "px");
}
addEventListener("resize", fissi);
addEventListener("orientationchange", () => setTimeout(fissi, 200));
function tabellone(v) {
  const st = v.stato, sq = v.squadre;
  const lato = (t, cls) => `<div class="pn-sq ${SQ[t]} ${cls}"><div class="nm">${cls === "dx" && st.serving === t && !st.finished ? `<span class="srv"></span>` : ""}${esc(sq[t].nome)}${cls === "sx" && st.serving === t && !st.finished ? `<span class="srv"></span>` : ""}</div>
    <div class="tc">Time-out ${st.timeouts ? st.timeouts[t] : 0} · Cambi ${st.subs ? st.subs[t] : 0}</div></div>`;
  $("#tabellone").innerHTML = lato("*", "sx") + `<div class="pn-sc"><div class="st">${st.finished ? "Finale" : "Set " + st.set}</div>
      <div class="pt">${st.score["*"]}<i>–</i>${st.score.a}</div><div class="sw">${st.setsWon["*"]} – ${st.setsWon.a} <span class="small">set</span></div></div>` + lato("a", "dx")
    + `<div class="pn-parz">${(v.parziali || []).map((p, i) => `<span>${i + 1}° <b class="${p["*"] > p.a ? "v" : ""}">${p["*"]}</b>-<b class="${p.a > p["*"] ? "v" : ""}">${p.a}</b></span>`).join(" · ")}</div>`;
}
function formazioni(v) {
  const campo = (t) => {
    const L = v.formazioni[t] || [];
    const p = (pos) => { const x = L[pos - 1] || {}; return `<div class="p ${x.pal ? "pal" : ""}"><span class="ps">P${pos}</span><b>${esc(x.num || "·")}</b><span>${esc(x.nome || "")}</span></div>`; };
    return `<div class="pn-court ${SQ[t]}"><div class="t">${esc(v.squadre[t].nome)}</div><div class="g"><div class="rete"></div>${[4, 3, 2, 5, 6, 1].map(p).join("")}</div></div>`;
  };
  $("#form").innerHTML = campo("*") + campo("a");
}
function codice(c) {
  const cls = VAL_OK.includes(c.val) && c.val ? "ok" : VAL_KO.includes(c.val) && c.val ? "ko" : "";
  return `<span class="pn-cod ${SQ[c.sq]}"><b>${esc(c.num)}</b> ${esc(c.nome)} · ${esc(c.fond)}${c.extra ? ` <span class="x">${esc(c.extra)}</span>` : ""} <span class="v ${cls}">${esc(c.val)}</span></span>`;
}
function corso(v) { $("#corso").innerHTML = (v.in_corso || []).map(codice).join("") || `<span class="small">—</span>`; }
/* filtro delle ultime azioni (S.raFiltro): tutte (le ultime 20 del server), ultime 5, punti di una squadra */
function scambi(v) {
  const rep = v.video && v.scambi.some((r) => r.t !== null && r.t !== undefined);
  $("#replay-nota").textContent = rep ? "· Replay disponibile" : "";
  const mia = miaSquadra(v), avv = mia === "*" ? "a" : "*";
  const filtri = [["tutte", "Tutte"], ["5", "Ultime 5"], [mia, "Punti " + v.squadre[mia].nome], [avv, "Punti " + v.squadre[avv].nome]];
  if (!filtri.some(([k]) => k === S.raFiltro)) S.raFiltro = "tutte";
  $("#ra-filtro").innerHTML = filtri.map(([k, t]) => `<button data-v="${k}" class="${k === S.raFiltro ? "on" : ""}">${esc(t)}</button>`).join("");
  $$("#ra-filtro button").forEach((b) => b.onclick = () => { S.raFiltro = b.dataset.v; scambi(S.v); });
  const vedi = (r, i) => S.raFiltro === "tutte" || (S.raFiltro === "5" ? i < 5 : r.vince === S.raFiltro);
  $("#scambi").innerHTML = v.scambi.map((r, i) => !vedi(r, i) ? "" : `<div class="pn-ra"><div class="h"><span class="small">Set ${r.set}</span>
      <span class="sc">${esc(r.dopo)}</span>${r.vince ? `<span class="w ${SQ[r.vince]}">punto ${esc(v.squadre[r.vince].nome)}</span>` : ""}
      ${rep && r.t !== null && r.t !== undefined ? `<button data-i="${i}">▶ Replay</button>` : ""}</div>
      <div class="c">${r.codici.map(codice).join("")}</div></div>`).join("")
    || `<div class="small">${v.scambi.length ? "Nessuna azione con questo filtro." : "Nessuna azione registrata."}</div>`;
  $$("#scambi button").forEach((b) => b.onclick = () => replay(v.scambi[Number(b.dataset.i)]));
}

/* numeri veloci: per squadra, tutta la partita o il set */
function numeri(v) {
  const sets = ["tot", ...(v.set_giocati || []).map(String)];
  if (!sets.includes(S.numSet)) S.numSet = "tot";
  $("#num-set").innerHTML = sets.map((s) => `<button data-v="${s}" class="${s === S.numSet ? "on" : ""}">${s === "tot" ? "Partita" : "Set " + s}</button>`).join("");
  $$("#num-set button").forEach((b) => b.onclick = () => { S.numSet = b.dataset.v; numeri(S.v); });
  const box = (t) => {
    const n = v.numeri[t], q = (n.squadra || {})[S.numSet] || {}, f = (n.fasi || {})[S.numSet] || {};
    const eff = q.a_tot ? Math.round((100 * (q.a_pt - q.a_err - q.a_mur)) / q.a_tot) + "%" : "—";
    const kv = [["Punti", q.punti], ["Ricezione", `${q.r_tot || 0} · pos ${pct(q.r_pos, q.r_tot)} · prf ${pct(q.r_prf, q.r_tot)}`],
      ["Errori in ricezione", q.r_err], ["Attacco", `${q.a_tot || 0} · punto ${pct(q.a_pt, q.a_tot)}`], ["Attacco: errori / murati", `${q.a_err || 0} / ${q.a_mur || 0}`],
      ["Efficienza in attacco", eff], ["Battuta", `${q.s_tot || 0} · ace ${q.s_pt || 0} · errori ${q.s_err || 0}`], ["Muri punto", q.b_pt],
      ["Break point", `${f.bp ?? "—"} su ${f.battute ?? "—"} battute (${pct(f.bp, f.battute)})`], ["Cambio palla", `${f.cp ?? "—"} su ${f.ricezioni ?? "—"} ricezioni (${pct(f.cp, f.ricezioni)})`],
      ["Primo attacco dopo ricezione + #", `${f.att1p_tot ?? 0} · punto ${pct(f.att1p_pt, f.att1p_tot)}`], ["Contrattacco", `${f.ca_tot ?? 0} · punto ${pct(f.ca_pt, f.ca_tot)}`]];
    const rot = (n.rotazioni || {})[S.numSet] || {};
    const rotH = ["1", "6", "5", "4", "3", "2"].filter((r) => rot[r]).map((r) => `<tr><td>P${r}</td><td>${rot[r].fatti}</td><td>${rot[r].subiti}</td><td>${rot[r].fatti - rot[r].subiti > 0 ? "+" : ""}${rot[r].fatti - rot[r].subiti}</td></tr>`).join("");
    const gioc = (n.giocatori || []).map((g) => ({ ...g, x: g[S.numSet === "tot" ? "tot" : S.numSet] })).filter((g) => g.x && (g.x.punti || g.x.a_tot || g.x.r_tot || g.x.s_tot))
      .sort((a, b) => (b.x.punti || 0) - (a.x.punti || 0));
    const gH = gioc.map((g) => `<tr><td>${esc(g.num)} ${esc(g.nome)}</td><td>${g.x.punti}</td><td>${g.x.a_pt}/${g.x.a_tot}<i>${pct(g.x.a_pt, g.x.a_tot)}</i></td><td>${g.x.r_tot ? `${pct(g.x.r_pos, g.x.r_tot)}<i>${g.x.r_tot}</i>` : "—"}</td><td>${g.x.s_pt}/${g.x.s_err}</td></tr>`).join("");
    return `<div class="pn-box ${SQ[t]}"><h4>${esc(v.squadre[t].nome)}</h4><div class="pn-kv">${kv.map(([k, x]) => `<span>${k}</span><b>${x ?? 0}</b>`).join("")}</div>
      ${rotH ? `<h3>Rotazioni (palleggiatore in)</h3><table class="pn-t"><tr><th>Rot.</th><th>Fatti</th><th>Subiti</th><th>Diff.</th></tr>${rotH}</table>` : ""}
      ${gH ? `<h3>Giocatori</h3><table class="pn-t"><tr><th>Giocatore</th><th>Pt</th><th>Attacco</th><th>Ric. pos</th><th>Ace/err</th></tr>${gH}</table>` : ""}</div>`;
  };
  $("#numeri").innerHTML = `<div class="pn-num">${box("*")}${box("a")}</div>`;
}

/* distribuzione del palleggiatore per rotazione: F C B P S */
const CAT = ["F", "C", "B", "P", "S"];
const ls = { get: (k) => { try { return localStorage.getItem(k); } catch (e) { return null; } },
  set: (k, x) => { try { localStorage.setItem(k, x); } catch (e) { /* senza memoria del browser vale per questa visita */ } } };
S.palAdesso = ls.get("pn.adesso") === "1";
if (S.palAdesso) S.palFase = "auto";
/* squadra in panchina (quella dell'utente): scelta ricordata per nome (localStorage pn.mia); se non c'è, la
 * squadra di riferimento delle Preferenze (v.mia_squadra: nome che la contiene o codice che comincia così, come
 * Pref.eMia), se no la squadra di casa */
function miaSquadra(v) {
  const n = ls.get("pn.mia");
  const q = String(v.mia_squadra || "").trim().toLowerCase();
  const t = ["*", "a"].find((x) => n && v.squadre[x].nome === n)
    || ["*", "a"].find((x) => q && (String(v.squadre[x].nome || "").toLowerCase().includes(q)
      || String(v.squadre[x].codice || "").toLowerCase().startsWith(q)));
  return t || "*";
}
/* rotazione in cui la squadra è adesso in campo = posizione attuale del suo palleggiatore (formazione della Rilevazione) */
function rotAttuale(v, t) { const x = (v.formazioni[t] || []).find((p) => p.pal); return x ? String(x.pos) : ""; }
const FASE_NOME = { tutte: "tutti gli attacchi", ric: "primo attacco dopo ricezione", rbuona: "dopo ricezione # +", rscarsa: "dopo ricezione ! −", contr: "contrattacco" };
function pall(v) {
  const adesso = S.palAdesso, mia = miaSquadra(v), avv = mia === "*" ? "a" : "*";
  let rotNow = "", faseNow = "";
  if (adesso) {
    S.palSq = avv; rotNow = rotAttuale(v, avv); S.palRot = rotNow || "tutte";
    faseNow = v.stato.serving === avv ? "contr" : "ric";
  }
  if (!adesso && S.palFase === "auto") S.palFase = "tutte";
  const fase = S.palFase === "auto" ? faseNow : S.palFase;
  $("#pal-adesso").innerHTML = `<button id="b-adesso" class="${adesso ? "primary" : ""}">● Avversario · rotazione attuale</button>`
    + (adesso ? `<span class="small">Squadra in panchina</span><div class="seg" id="pal-mia">${["*", "a"].map((t) => `<button data-v="${t}" class="${t === mia ? "on" : ""}">${esc(v.squadre[t].nome)}</button>`).join("")}</div>` : "");
  $("#b-adesso").onclick = () => { S.palAdesso = !S.palAdesso; ls.set("pn.adesso", S.palAdesso ? "1" : "0"); S.palFase = S.palAdesso ? "auto" : "tutte"; if (!S.palAdesso) S.palRot = "tutte"; pall(S.v); };
  $$("#pal-mia button").forEach((b) => b.onclick = () => { ls.set("pn.mia", v.squadre[b.dataset.v].nome); pall(S.v); });
  $("#pal-sq").classList.toggle("hidden", adesso);
  $("#pal-fase [data-v=auto]").classList.toggle("hidden", !adesso);
  $("#pal-ora").classList.toggle("hidden", !adesso);
  if (adesso) {
    const stato = v.stato.finished ? "partita conclusa" : v.stato.serving === avv ? "al servizio · break" : "in ricezione · cambio palla";
    $("#pal-ora").innerHTML = rotNow
      ? `<span class="small">Avversario · formazione attuale</span><b>${esc(v.squadre[avv].nome)} · palleggiatore in P${rotNow}</b><span class="small">${stato} · filtro: ${FASE_NOME[fase] || ""}${S.palFase === "auto" ? " (fase attuale)" : ""}</span>`
      : `<span class="small">Avversario</span><b>${esc(v.squadre[avv].nome)}</b><span class="small">Rotazione attuale non disponibile (palleggiatore non indicato)</span>`;
  }
  $("#pal-sq").innerHTML = ["*", "a"].map((t) => `<button data-v="${t}" class="${t === S.palSq ? "on" : ""}">${esc(v.squadre[t].nome)}</button>`).join("");
  const sets = ["tutti", ...(v.set_giocati || []).map(String)];
  if (!sets.includes(S.palSet)) S.palSet = "tutti";
  $("#pal-set").innerHTML = sets.map((s) => `<button data-v="${s}" class="${s === S.palSet ? "on" : ""}">${s === "tutti" ? "Tutti i set" : "Set " + s}</button>`).join("");
  $$("#pal-fase button").forEach((b) => b.classList.toggle("on", b.dataset.v === S.palFase));
  $$("#pal-sq button").forEach((b) => b.onclick = () => { S.palSq = b.dataset.v; pall(S.v); });
  $$("#pal-set button").forEach((b) => b.onclick = () => { S.palSet = b.dataset.v; pall(S.v); });
  const L = (v.distribuzione[S.palSq] || []).filter((a) => a.cat && (S.palSet === "tutti" || String(a.set) === S.palSet) && (
    fase === "tutte" || (fase === "ric" && a.fase === "ricezione") || (fase === "rbuona" && a.fase === "ricezione" && "#+".includes(a.ric) && a.ric)
    || (fase === "rscarsa" && a.fase === "ricezione" && "!-".includes(a.ric) && a.ric) || (fase === "contr" && a.fase !== "ricezione")));
  const ora = rotAttuale(v, S.palSq), oraTag = `<span class="now" title="Rotazione attuale">● attuale</span>`;
  const riga = (nome, M, cls = "") => {
    const n = M.length, c = CAT.map((k) => M.filter((a) => a.cat === k).length), mx = Math.max(...c);
    return `<tr class="${cls}"><td>${nome}</td><td>${n}</td>${c.map((x) => `<td class="${x && x === mx ? "max" : ""}">${x ? `${pct(x, n)}<i>${x}</i>` : "·"}</td>`).join("")}</tr>`;
  };
  const rot = ["1", "6", "5", "4", "3", "2"].map((r) => [r, L.filter((a) => a.rot === r)]).filter(([, M]) => M.length);
  // campo come le formazioni: % degli attacchi per zona di partenza, filtrabile per posizione del palleggiatore
  $("#pal-rot").innerHTML = ["tutte", "1", "6", "5", "4", "3", "2"].map((r) => `<button data-v="${r}" class="${r === S.palRot ? "on" : ""}">${r === "tutte" ? "Tutte" : "P" + r}${r === ora ? `<span class="now" title="Rotazione attuale">●</span>` : ""}</button>`).join("");
  // scegliere un'altra rotazione a mano esce dalla rotazione attuale
  $$("#pal-rot button").forEach((b) => b.onclick = () => { if (S.palAdesso && b.dataset.v !== rotNow) { S.palAdesso = false; ls.set("pn.adesso", "0"); if (S.palFase === "auto") S.palFase = fase; } S.palRot = b.dataset.v; pall(S.v); });
  const C = S.palRot === "tutte" ? L : L.filter((a) => a.rot === S.palRot);
  // zona di partenza; con un server non ancora riavviato manca: si ricava dalla categoria (F 4, C 3, B 2, P pipe)
  const zDi = (a) => a.z || { F: "4", C: "3", B: "2", P: "8" }[a.cat] || "";
  const n = C.length, conta = (z) => C.filter((a) => zDi(a) === z && a.cat !== "S").length;
  const zone = [["4", "4"], ["3", "3"], ["2", "2"], ["7", "5"], ["8", "6 · pipe"], ["9", "1"]];
  const mx = Math.max(1, ...zone.map(([z]) => conta(z)));
  const cella = ([z, nome]) => {
    const k = conta(z);
    return `<div class="p dz ${k && k === mx ? "pal" : ""}" style="--q:${(k / mx).toFixed(2)}"><span class="ps">${nome}</span><b>${k ? pct(k, n) : "·"}</b><span>${k ? k + " att." : ""}</span></div>`;
  };
  const s = C.filter((a) => a.cat === "S").length, senza = C.filter((a) => a.cat !== "S" && !zone.some(([z]) => z === zDi(a))).length;
  $("#pal-campo").innerHTML = n ? `<div class="pn-court pn-dist ${SQ[S.palSq]}"><div class="t">${esc(v.squadre[S.palSq].nome)} · ${S.palRot === "tutte" ? "tutte le rotazioni" : "palleggiatore in P" + S.palRot}${S.palRot === ora ? " · adesso" : ""} · ${n} attacchi</div>
      <div class="g"><div class="rete"></div>${zone.map(cella).join("")}</div>
      <div class="small pn-dnota">${s ? `Attacco del palleggiatore ${pct(s, n)} (${s})` : ""}${s && senza ? " · " : ""}${senza ? `senza zona ${senza}` : ""}</div></div>`
    : `<div class="small">Nessun attacco con questo filtro.</div>`;
  $("#pall").innerHTML = L.length ? `<table class="pn-t"><tr><th>Rotazione</th><th>Attacchi</th>${CAT.map((k) => `<th>${k}</th>`).join("")}</tr>
    ${rot.map(([r, M]) => riga("P" + r + (r === ora ? oraTag : ""), M, r === S.palRot ? "sel" : "")).join("")}${riga("Totale", L, "tot")}</table>` : "";
}
$$("#pal-fase button").forEach((b) => b.onclick = () => { S.palFase = b.dataset.v; pall(S.v); });

// ------------------------------------------------------------------ viste
$$("#nav button").forEach((b) => b.onclick = () => {
  const prev = S.vista;
  S.vista = b.dataset.v;
  $$("#nav button").forEach((x) => x.classList.toggle("on", x === b));
  $$(".pn-v").forEach((s) => s.classList.toggle("hidden", s.dataset.v !== S.vista));
  tabellinoVista();
  // fuori dalla scheda Partita il video è nascosto: ferma l'HLS per risparmiare banda; al rientro riparte pulito dal vivo
  if (S.vista === "partita" && prev !== "partita") videoOn(S.videoDisp);
  else if (S.vista !== "partita") videoDistruggi();
  if (S.v) disegna();
});

/* Tabellino (iframe /tabellino?incorporato=1&live=1, si aggiorna da solo ogni 15 s): caricato all'apertura della
 * scheda e tolto (about:blank) all'uscita, così fuori dalla scheda non interroga il PC e al rientro è subito aggiornato.
 * Pagina non arrivata (rete assente: l'iframe ha la pagina d'errore del browser, senza tabellino.js) → ricaricata
 * al rientro della rete (giro) o riaprendo la scheda. */
const tabFrame = $("#tab-frame");
const tabellinoOk = () => { try { return !!tabFrame.contentDocument.querySelector('script[src*="tabellino.js"]'); } catch (e) { return false; } };
function tabellinoVista(ricarica) {
  if (S.vista !== "tabellino") {
    if (S.tab) { tabFrame.src = "about:blank"; S.tab = false; }
    return;
  }
  if (!S.tab || (ricarica && !tabellinoOk())) { tabFrame.src = "/tabellino?incorporato=1&live=1"; S.tab = true; }
}

// ------------------------------------------------------------------ video dal vivo e replay
function caricaHls() {
  if (window.Hls) return Promise.resolve(true);
  return new Promise((ok) => {
    const s = document.createElement("script");
    s.src = "/web/lib/hls.min.js";
    s.onload = () => ok(true); s.onerror = () => ok(false);
    document.head.appendChild(s);
  });
}
function videoDistruggi() {
  // generazione nuova: un videoOn() ancora in attesa di hls.js e un replay in attesa del video si fermano
  S.vidGen++; S.replayN++; S.nativo = false;
  if (S.hls) { S.hls.destroy(); S.hls = null; }
  delete video.dataset.on;
  video.pause();
  video.removeAttribute("src");
  try { video.load(); } catch (e) {}
  S.live = true; fineReplay = null;
  $("#b-live").classList.add("hidden");
}
/* inizio (s, facoltativo): il lettore nuovo parte da lì invece che dal vivo (replay chiesto in "Solo dati") */
async function videoOn(on, inizio) {
  S.videoDisp = !!on;
  $("#video-box").classList.toggle("hidden", !on);
  $("#no-video").classList.toggle("hidden", !!on);
  if (!on) { videoDistruggi(); return; }
  if (S.vidOff) { videoDistruggi(); $("#v-stato").textContent = S.offTesto; return; }
  if (S.vista !== "partita") return;
  if (S.hls || video.dataset.on) return;
  video.dataset.on = "1";
  const gen = S.vidGen;
  const src = "/hls/live.m3u8";
  const conHls = (await caricaHls()) && window.Hls && Hls.isSupported();
  // durante il caricamento di hls.js: "Solo dati", altra scheda o video non più disponibile → nessun lettore
  if (gen !== S.vidGen || S.vidOff || S.vista !== "partita" || !S.videoDisp) {
    if (gen === S.vidGen) delete video.dataset.on;
    return;
  }
  if (conHls) {
    S.hls = new Hls({
      startPosition: inizio ?? -1,
      liveSyncDurationCount: 3,
      // niente liveMaxLatencyDurationCount: con 8 pezzi (16 s) hls.js riportava al live ogni replay più vecchio
      // dopo un istante (l'utente 2026-11-28); il rientro al live lo fa la pagina solo durante la diretta
      maxBufferLength: 12,
      maxMaxBufferLength: 24,
      backBufferLength: 300,
      fragLoadingTimeOut: 10000,
      fragLoadingMaxRetry: 3,
      fragLoadingRetryDelay: 1000,
      fragLoadingMaxRetryTimeout: 4000,
      manifestLoadingTimeOut: 8000,
      manifestLoadingMaxRetry: 3,
      manifestLoadingRetryDelay: 1000,
      manifestLoadingMaxRetryTimeout: 4000,
      levelLoadingTimeOut: 8000,
      levelLoadingMaxRetry: 3,
      levelLoadingRetryDelay: 1000,
      levelLoadingMaxRetryTimeout: 4000,
    });
    let reteRetry = 0, mediaRetry = 0;
    S.hls.loadSource(src); S.hls.attachMedia(video);
    S.hls.on(Hls.Events.MANIFEST_PARSED, () => {
      reteRetry = 0; mediaRetry = 0;
      if (S.live && !S.vidOff) $("#v-stato").textContent = "Dal vivo";
      video.play().catch(() => {});
    });
    S.hls.on(Hls.Events.FRAG_LOADED, () => {
      reteRetry = 0;
      if (S.live && !S.vidOff && !eraOffline && $("#v-stato").textContent !== "Dal vivo") $("#v-stato").textContent = "Dal vivo";
    });
    // recupero dolce su reti mobili instabili prima di distruggere e ricostruire il lettore
    S.hls.on(Hls.Events.ERROR, (ev, d) => {
      if (!S.hls || S.vidOff || S.vista !== "partita") return;
      if (d.fatal) segnala("video", { dettaglio: d.details, tipo_errore: d.type, codice: d.response && d.response.code, live: S.live });
      if (!d.fatal) {
        if (S.live && (d.type === Hls.ErrorTypes.NETWORK_ERROR || d.details === "bufferStalledError")) {
          $("#v-stato").textContent = eraOffline ? "Connessione interrotta…" : "Caricamento video…";
        }
        return;
      }
      if (d.type === Hls.ErrorTypes.NETWORK_ERROR && reteRetry < 3) {
        reteRetry++;
        $("#v-stato").textContent = "Riconnessione video…";
        setTimeout(() => { if (S.hls && !S.vidOff && S.vista === "partita") S.hls.startLoad(S.live ? -1 : undefined); }, 1000 * reteRetry);
        return;
      }
      if (d.type === Hls.ErrorTypes.MEDIA_ERROR && mediaRetry < 2) {
        mediaRetry++;
        S.hls.recoverMediaError();
        return;
      }
      if (videoKo()) return;
      $("#v-stato").textContent = "Riavvio del video…";
      videoDistruggi();
      setTimeout(() => videoOn(S.videoDisp), 2500);
    });
  } else if (video.canPlayType("application/vnd.apple.mpegurl")) {
    S.nativo = true;
    video.src = src; video.play().catch(() => {});
  } else { $("#v-stato").textContent = "Video non supportato da questo browser"; }
}
/* HLS nativo (Safari, iPad/iPhone): non c'è hls.js che recupera da solo. Errore → segnalazione e lettore ricostruito
 * con attese crescenti (2, 4 … 10 s); fermo più di 10 s in diretta → sorgente ricaricata dal vivo */
let nativoRetry = 0, nativoBlocco = null;
const nativoAttivo = () => S.nativo && !S.hls && !!video.dataset.on && !S.vidOff && S.vista === "partita";
video.addEventListener("error", () => {
  if (!nativoAttivo()) return;
  segnala("video", { dettaglio: "hls-nativo", codice: video.error ? video.error.code : null, live: S.live });
  if (videoKo()) return;
  nativoRetry = Math.min(nativoRetry + 1, 5);
  $("#v-stato").textContent = "Riavvio del video…";
  videoDistruggi();
  setTimeout(() => videoOn(S.videoDisp), 2000 * nativoRetry);
});
const nativoFermo = () => {
  if (!nativoAttivo() || nativoBlocco) return;
  if (S.live && !video.paused) $("#v-stato").textContent = eraOffline ? "Connessione interrotta…" : "Caricamento video…";
  nativoBlocco = setTimeout(() => {
    nativoBlocco = null;
    if (!nativoAttivo() || !S.live || video.paused || video.readyState >= 3) return;
    segnala("video", { dettaglio: "hls-nativo-fermo", live: true });
    video.src = "/hls/live.m3u8"; video.play().catch(() => {});
  }, 10000);
};
video.addEventListener("stalled", nativoFermo);
video.addEventListener("waiting", nativoFermo);
video.addEventListener("playing", () => { nativoRetry = 0; if (nativoBlocco) { clearTimeout(nativoBlocco); nativoBlocco = null; } });
video.addEventListener("playing", () => {
  if (S.live && !S.vidOff && !eraOffline) $("#v-stato").textContent = "Dal vivo";
});
/* "Solo dati": la scelta del pulsante resta sul tablet (localStorage pn.soloDati, riapplicata in avvio()). Il lettore
 * ricostruito per errori fatali VIDEO_KO_MAX volte in VIDEO_KO_FINESTRA ms → video sospeso da solo (non ricordato):
 * la rete non regge il video, i dati continuano ad arrivare; "Attiva video" riprova. */
const VIDEO_KO_MAX = 4, VIDEO_KO_FINESTRA = 120000;
let videoKoT = [];
function soloDati(on, testo) {
  S.vidOff = on;
  $("#b-voff").textContent = on ? "Attiva video" : "Solo dati";
  video.classList.toggle("hidden", on);
  S.offTesto = testo || "Video in pausa (solo dati)";
  if (on) { videoDistruggi(); $("#v-stato").textContent = S.offTesto; }
  fissi();
}
function videoKo() {
  const ora = Date.now();
  videoKoT = videoKoT.filter((t) => ora - t < VIDEO_KO_FINESTRA);
  videoKoT.push(ora);
  if (videoKoT.length < VIDEO_KO_MAX) return false;
  videoKoT = [];
  segnala("video-sospeso", { errori: VIDEO_KO_MAX, finestra_s: VIDEO_KO_FINESTRA / 1000 });
  soloDati(true, "Video sospeso dopo errori ripetuti: solo dati. Attiva video per riprovare");
  return true;
}
$("#b-voff").onclick = () => {
  const on = !S.vidOff;
  ls.set("pn.soloDati", on ? "1" : "");
  videoKoT = [];
  soloDati(on);
  if (!on) { $("#v-stato").textContent = "Caricamento video…"; videoOn(S.videoDisp); }
};
let fineReplay = null;
function replay(r) {
  if (r.t === null || r.t === undefined) return;
  // fino al fine azione (il tempo della riga del punto) più un secondo; senza, fino all'ultimo codice + 3 s
  const ultimo = Math.max(r.t, ...r.codici.map((c) => c.t).filter((x) => x !== null && x !== undefined));
  const fine = r.fine !== null && r.fine !== undefined && r.fine >= r.t ? r.fine + 1 : ultimo + 3;
  // tempi della registrazione → tempi del video del tablet (che comincia dopo, se la Panchina è stata accesa dopo)
  const off = S.voff || 0;
  if (r.t - off < -1) { torna(); $("#v-stato").textContent = "Replay non disponibile: azione precedente all'avvio del video della Panchina"; return; }
  const inizio = Math.max(0, r.t - 3 - off), fineR = fine - off;
  // da "Solo dati" (o senza lettore) il video riparte già dal punto del replay; il salto si fa a video pronto
  let nuovo = false;
  if (S.vidOff || (!S.hls && !video.dataset.on)) {
    soloDati(false);
    videoOn(S.videoDisp, inizio);
    nuovo = true;
  }
  const id = ++S.replayN;                 // un replay nuovo (o la distruzione del lettore) annulla quello in attesa
  const titolo = `Replay · set ${r.set} · ${r.dopo}`;
  S.live = false; fineReplay = null; $("#b-live").classList.remove("hidden");
  const parti = () => {
    if (id !== S.replayN || S.live) return;
    $("#v-stato").textContent = titolo;
    if (Math.abs(video.currentTime - inizio) > 1) video.currentTime = inizio;
    fineReplay = fineR;
    video.play().catch(() => {});
  };
  if (!nuovo && video.readyState >= 1) parti();
  else {
    $("#v-stato").textContent = "Caricamento replay…";
    video.addEventListener("loadeddata", parti, { once: true });
  }
  $("#video-box").scrollIntoView({ behavior: "smooth", block: "start" });
}
function torna() {
  S.live = true; fineReplay = null; $("#b-live").classList.add("hidden"); $("#v-stato").textContent = "Dal vivo";
  if (S.hls && S.hls.liveSyncPosition) video.currentTime = S.hls.liveSyncPosition;
  else if (video.seekable.length) video.currentTime = video.seekable.end(video.seekable.length - 1) - 4;
  video.play().catch(() => {});
}
$("#b-live").onclick = torna;
// proporzioni vere del flusso (16:9 di solito): niente bande nere aggiunte dal riquadro
video.addEventListener("loadedmetadata", () => {
  if (video.videoWidth && video.videoHeight) $("#video-box").style.setProperty("--ar", `${video.videoWidth} / ${video.videoHeight}`);
});
/* schermo intero sul riquadro (video + barra con replay e ritorno al live); iPhone: schermo intero del solo video */
$("#b-fs").onclick = () => {
  const box = $("#video-box");
  if (document.fullscreenElement || document.webkitFullscreenElement) return (document.exitFullscreen || document.webkitExitFullscreen).call(document);
  const rq = box.requestFullscreen || box.webkitRequestFullscreen;
  if (rq) { const pr = rq.call(box); if (pr && pr.catch) pr.catch(() => {}); }
  else if (video.webkitEnterFullscreen) video.webkitEnterFullscreen();
};
const fsCambia = () => { $("#b-fs").textContent = (document.fullscreenElement || document.webkitFullscreenElement) ? "✕ Esci dallo schermo intero" : "⤢ Schermo intero"; };
document.addEventListener("fullscreenchange", fsCambia);
document.addEventListener("webkitfullscreenchange", fsCambia);
video.addEventListener("timeupdate", () => {
  if (S.live && !S.vidOff && !eraOffline && !video.paused && video.readyState >= 3 && $("#v-stato").textContent !== "Dal vivo") {
    $("#v-stato").textContent = "Dal vivo";
  }
  if (fineReplay !== null && video.currentTime >= fineReplay) torna();
  // in diretta, se il video resta indietro di molto (rete lenta), si rientra al live; mai durante un replay
  if (S.live && S.hls && S.hls.liveSyncPosition && video.currentTime < S.hls.liveSyncPosition - 20) video.currentTime = S.hls.liveSyncPosition;
});

avvio();
