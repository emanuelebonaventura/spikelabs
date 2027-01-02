"use strict";
/* Scout automatico (/bozza?path=). I dati inseriti qui (risultati, punteggi segnati sul video, formazioni, cambi)
 * vanno al motore (dv4-vision-tracker/bozza.py), che ricostruisce battute e attacchi; BozzaRighe scrive le righe del .dvw.
 * Salvataggio automatico in .spikelabs/<partita>.bozza.json. */
$("#nav").outerHTML = nav("/bozza");
const B = { path: null, d: null, dati: null, s: 0, vista: "dati", att: 0, ric: null, manca: [], timer: null, ferma: null };
const SQ = ["*", "a"];
/* errori attesi sulle battute per set secondo quanti punteggi sono stati segnati (ricerca/bozza_informazioni.py) */
const ERRORI = [5.7, 4.7, 4.4, 2.4, 1.7, 1.3];
const PUNTEGGI = 4;
const DUBBIO = 0.6;         // sotto questa sicurezza metà delle battute è sbagliata, sopra 0,99 il 92% è giusto
const hms = (t) => `${Math.floor(t / 3600)}:${String(Math.floor(t / 60) % 60).padStart(2, "0")}:${String(Math.floor(t) % 60).padStart(2, "0")}`;
const nome = (t) => B.d.squadre[t].nome || (t === "*" ? "Casa" : "Ospite");
const sigla = (t) => B.d.squadre[t].codice || nome(t).slice(0, 3).toUpperCase();
const num = (v) => Math.max(0, Math.min(99, parseInt(v, 10) || 0));
const setVuoto = () => ({ ris: [0, 0], batte: null, form: { "*": [0, 0, 0, 0, 0, 0], a: [0, 0, 0, 0, 0, 0] }, pal: { "*": 0, a: 0 }, punti: [], eventi: [] });
const giocati = () => B.dati.set.filter((s) => s.ris[0] + s.ris[1] > 0);
const video = $("#v");

// ------------------------------------------------------------------ salvataggio
let _salva = null;
function modificato() {
  $("#save-state").textContent = "da salvare"; $("#save-state").classList.add("dirty");
  clearTimeout(_salva); _salva = setTimeout(salva, 500);
}
/* solo i set giocati: le righe vuote della tabella non contano */
const datiOra = () => ({ ...B.dati, set: giocati() });
async function salva() {
  clearTimeout(_salva); _salva = null;
  try { await api("/api/bozza/salva", { path: B.path, dati: datiOra() }); $("#save-state").textContent = "salvato"; $("#save-state").classList.remove("dirty"); }
  catch (e) { toast("Salvataggio non riuscito: " + e.message, true); }
}
window.primaDiUscire = async () => { if (_salva) await salva(); };
window.addEventListener("pagehide", () => { if (_salva) navigator.sendBeacon("/api/bozza/salva", new Blob([JSON.stringify({ path: B.path, dati: datiOra() })], { type: "application/json" })); });

// ------------------------------------------------------------------ video
function vai(t, fine = null) {
  B.ferma = fine;
  video.currentTime = Math.max(0, t);
  if (fine !== null) video.play().catch(() => {});
}
video.addEventListener("loadedmetadata", () => { $("#t-slider").max = video.duration; });
video.addEventListener("timeupdate", () => {
  $("#t-slider").value = video.currentTime; $("#t-lbl").textContent = hms(video.currentTime);
  if (B.ferma !== null && video.currentTime >= B.ferma) { B.ferma = null; video.pause(); }
});
for (const ev of ["play", "pause"]) video.addEventListener(ev, () => { $("#b-play").textContent = video.paused ? "▶" : "⏸"; });
video.addEventListener("error", () => { if (video.getAttribute("src")) messaggioVideo("Video della partita non riproducibile."); });
const suona = () => { B.ferma = null; if (video.paused) video.play().catch(() => {}); else video.pause(); };
$("#b-play").onclick = suona;
$("#t-slider").oninput = (e) => vai(Number(e.target.value));
$("#v-vel").onchange = (e) => { video.playbackRate = Number(e.target.value); };
$$(".bz-tempo button[data-d]").forEach((b) => b.onclick = () => { B.ferma = null; video.currentTime += Number(b.dataset.d); });
function messaggioVideo(t) { $("#v-msg").innerHTML = t; $("#v-msg").classList.toggle("hidden", !t); }

// ------------------------------------------------------------------ punteggi sul video
/* punteggi consigliati di un set: inizio, un terzo, due terzi, fine; restano quelli senza un punteggio segnato vicino */
function consigliati(s) {
  const [a, b] = s.ris, tot = a + b;
  if (tot < 4) return [];
  return [0, tot / 3, (2 * tot) / 3, tot - 3].filter((k) => !s.punti.some((p) => Math.abs(p.casa + p.ospite - k) <= Math.max(2, tot / 8)))
    .map((k) => [Math.round((k * a) / tot), Math.round((k * b) / tot)]);
}
function disegnaSegna() {
  const s = B.dati.set[B.s], c = s ? consigliati(s) : [];
  if (!s || !(s.ris[0] + s.ris[1])) { $("#sotto").innerHTML = `<div class="bz-riq"><p class="small">Risultati dei set da inserire per primi, nella colonna a destra.</p></div>`; return; }
  const pr = c[0] || [0, 0];
  $("#sotto").innerHTML = `<div class="bz-riq bz-segna">
    <label>Set<select id="sg-set">${B.dati.set.map((x, i) => (x.ris[0] + x.ris[1] ? `<option value="${i}" ${i === B.s ? "selected" : ""}>${i + 1}</option>` : "")).join("")}</select></label>
    <label>${esc(nome("*"))}<input id="sg-c" type="number" min="0" max="60" value="${pr[0]}"></label>
    <label>${esc(nome("a"))}<input id="sg-o" type="number" min="0" max="60" value="${pr[1]}"></label>
    <label>In battuta<span class="seg" id="sg-b">${SQ.map((t) => `<button type="button" data-t="${t}">${esc(sigla(t))}</button>`).join("")}</span></label>
    <button id="sg-ok" class="primary" title="Invio">Segna</button>
    <p class="small">Video in pausa su una battuta, punteggio prima della battuta, squadra in battuta. ${c.length
      ? `Consigliati per il set ${B.s + 1}: ${c.map((x) => `${x[0]}–${x[1]}`).join(", ")} (o vicini).` : `Set ${B.s + 1}: punteggi sufficienti.`}</p></div>`;
  let batte = null;
  $("#sg-set").onchange = (e) => scegliSet(Number(e.target.value));
  $$("#sg-b button").forEach((b) => b.onclick = () => { batte = b.dataset.t; $$("#sg-b button").forEach((x) => x.classList.toggle("on", x === b)); });
  const segna = () => {
    const casa = num($("#sg-c").value), ospite = num($("#sg-o").value);
    if (!batte) return toast("Squadra in battuta da indicare", true);
    if (casa > s.ris[0] || ospite > s.ris[1] || casa + ospite >= s.ris[0] + s.ris[1]) return toast(`Punteggio oltre il risultato del set (${s.ris[0]}–${s.ris[1]})`, true);
    const t = Math.round(video.currentTime * 10) / 10, altri = s.punti.filter((p) => p.casa + p.ospite !== casa + ospite);
    if (altri.some((p) => (p.casa + p.ospite < casa + ospite) !== (p.t < t) || (p.t < t ? p.casa > casa || p.ospite > ospite : p.casa < casa || p.ospite < ospite)))
      return toast("Punteggio non in ordine con gli altri segnati nel set", true);
    s.punti = [...altri, { t, casa, ospite, batte }].sort((x, y) => x.t - y.t);
    modificato(); disegna();
  };
  $("#sg-ok").onclick = segna;
  $$("#sotto input").forEach((i) => i.onkeydown = (e) => { if (e.key === "Enter") { e.preventDefault(); segna(); } });
}
function scegliSet(i) { B.s = i; disegna(); }

// ------------------------------------------------------------------ pannello Dati
function righeVideo() {
  const m = B.d.motore, torna = encodeURIComponent("/bozza?path=" + encodeURIComponent(B.path));
  const r = (ok, t, x) => `<div class="bz-r"><span class="${ok ? "bz-ok" : "bz-no"}">${ok ? "✓" : "●"}</span><span class="grow">${t}</span>${x || ""}</div>`;
  const corso = m.passi.some((p) => p.stato === "incorso"), pct = Math.min(...m.passi.map((p) => p.pct));
  const cal = `<a href="/calibrazione?path=${encodeURIComponent(B.path)}&torna=${torna}"><button>${m.calibrazione.fatta ? "Ricalibra" : "Calibra"}</button></a>`;
  return r(m.calibrazione.fatta, m.calibrazione.fatta ? "Linee del campo: calibrazione fatta" : "Linee del campo: calibrazione richiesta", m.video_ok ? cal : "")
    + r(m.analizzata, m.analizzata ? "Analisi del video: completata" : corso ? `Analisi del video in corso: ${pct}%` : "Analisi del video: da eseguire (in sottofondo, circa un quarto della durata della partita)",
      !m.analizzata && !corso && m.calibrazione.fatta ? `<button id="b-analisi">Avvia</button>` : "");
}
function disegnaDati() {
  const s = B.dati.set[B.s], fe = s && BozzaRighe.formazioneErrata(s, B.d.squadre);
  const riga = (x, i) => {
    const n = x.punti.length, gioc = x.ris[0] + x.ris[1] > 0, f = gioc && !BozzaRighe.formazioneErrata(x, B.d.squadre);
    return `<tr data-s="${i}" class="${i === B.s ? "on" : ""}"><td>${i + 1}</td>${[0, 1].map((k) => `<td><input type="number" min="0" max="60" data-k="${k}" value="${x.ris[k] || ""}"></td>`).join("")}
      <td class="${gioc ? (n >= PUNTEGGI ? "bz-ok" : "bz-no") : ""}">${gioc ? `${n} di ${PUNTEGGI}` : ""}</td><td class="${f ? "bz-ok" : "bz-no"}">${gioc ? (f ? "✓" : "da inserire") : ""}</td></tr>`;
  };
  const campo = (t) => {
    const L = s.form[t], cella = (p) => `<input type="number" min="0" max="99" data-t="${t}" data-p="${p}" value="${L[p - 1] || ""}" placeholder="P${p}" title="Posto ${p}" class="${L[p - 1] && L[p - 1] === s.pal[t] ? "pall" : ""}">`;
    return `<div><b style="color:var(--${t === "*" ? "home" : "away"})">${esc(nome(t))}</b>
      <div class="pos">${[4, 3, 2, 5, 6, 1].map(cella).join("")}</div>
      <label>Palleggiatore <input type="number" min="0" max="99" data-t="${t}" data-pal="1" value="${s.pal[t] || ""}"></label>
      <div class="rosa">${(B.d.squadre[t].giocatori || []).map((g) => `<b>${g.numero}</b> ${esc(g.cognome || "")}${g.libero ? " (L)" : ""}`).join(" · ")}</div></div>`;
  };
  const ev = (e, i) => `<div class="bz-r"><span class="t">${e.casa}–${e.ospite}</span><span style="color:var(--${e.sq === "*" ? "home" : "away"})">${esc(sigla(e.sq))}</span>
    <span class="grow">${e.tipo === "T" ? "time-out" : e.tipo === "P" ? `palleggiatore ${e.n}` : `cambio: esce ${e.esce}, entra ${e.entra}`}</span><button data-ev="${i}" title="Elimina">✕</button></div>`;
  $("#pannello").innerHTML = `
    <h3>Risultati dei set</h3>
    <table class="bz-set"><thead><tr><th>Set</th><th>${esc(sigla("*"))}</th><th>${esc(sigla("a"))}</th><th>Punteggi segnati</th><th>Formazioni</th></tr></thead><tbody>${B.dati.set.map(riga).join("")}</tbody></table>
    ${B.d.proposta.length ? `<p class="small">Scout già presente nella partita: <a href="#" id="b-prendi" style="color:var(--accent)">importa risultati, formazioni, cambi e time-out</a>. Lo scout resta invariato.</p>` : ""}
    <h3>Video</h3>${righeVideo()}
    ${s && s.ris[0] + s.ris[1] ? `
    <h3>Punteggi segnati · set ${B.s + 1}</h3>
    ${s.punti.map((p, i) => `<div class="bz-r"><a href="#" class="t" data-vai="${p.t}">${hms(p.t)}</a><b>${p.casa}–${p.ospite}</b><span class="grow">in battuta ${esc(nome(p.batte))}</span><button data-pt="${i}" title="Elimina">✕</button></div>`).join("") || `<p class="small">Nessun punteggio segnato. Sotto il video: pausa su una battuta, punteggio, Segna.</p>`}
    <h3>Formazioni iniziali · set ${B.s + 1}${B.s ? `<button id="b-copia">Copia dal set ${B.s}</button>` : ""}</h3>
    <div class="bz-form">${SQ.map(campo).join("")}</div>
    ${fe ? `<p class="small bz-no">${esc(fe[0].toUpperCase() + fe.slice(1))}</p>` : ""}
    <h3>Cambi e time-out · set ${B.s + 1}</h3>
    ${s.eventi.map(ev).join("") || `<p class="small">Facoltativi. Senza i cambi il numero di chi batte e di chi attacca resta quello della formazione iniziale.</p>`}
    <div class="bz-ev"><select id="ev-tipo"><option value="C">Cambio</option><option value="T">Time-out</option><option value="P">Palleggiatore</option></select>
      <select id="ev-sq">${SQ.map((t) => `<option value="${t}">${esc(sigla(t))}</option>`).join("")}</select>
      <span class="small">sul</span><input id="ev-c" type="number" min="0" placeholder="${esc(sigla("*"))}"><input id="ev-o" type="number" min="0" placeholder="${esc(sigla("a"))}">
      <input id="ev-e" type="number" min="0" placeholder="esce"><input id="ev-n" type="number" min="0" placeholder="entra"><button id="ev-ok">Aggiungi</button></div>` : ""}`;
  const P = $("#pannello");
  $$("tr[data-s]", P).forEach((tr) => {
    tr.onclick = (e) => { if (e.target.tagName !== "INPUT" && B.s !== Number(tr.dataset.s)) scegliSet(Number(tr.dataset.s)); };
    $$("input", tr).forEach((i) => i.onchange = () => { const k = Number(tr.dataset.s); B.dati.set[k].ris[Number(i.dataset.k)] = num(i.value); modificato(); ridisegna(i); });
  });
  const pr = $("#b-prendi"); if (pr) pr.onclick = (e) => { e.preventDefault(); importa(); };
  const ba = $("#b-analisi"); if (ba) ba.onclick = async () => { try { await api("/api/motore/avvia", { path: B.path }); await stato(); } catch (e) { toast(e.message, true); } };
  if (!s) return;
  $$("[data-vai]", P).forEach((a) => a.onclick = (e) => { e.preventDefault(); vai(Number(a.dataset.vai)); });
  $$("[data-pt]", P).forEach((b) => b.onclick = () => { s.punti.splice(Number(b.dataset.pt), 1); modificato(); disegna(); });
  $$("[data-ev]", P).forEach((b) => b.onclick = () => { s.eventi.splice(Number(b.dataset.ev), 1); modificato(); disegna(); });
  const co = $("#b-copia"); if (co) co.onclick = () => { const q = B.dati.set[B.s - 1]; s.form = structuredClone(q.form); s.pal = { ...q.pal }; modificato(); disegna(); };
  $$(".bz-form input", P).forEach((i) => i.onchange = () => {
    if (i.dataset.pal) s.pal[i.dataset.t] = num(i.value); else s.form[i.dataset.t][Number(i.dataset.p) - 1] = num(i.value);
    modificato(); ridisegna(i);
  });
  const tipo = $("#ev-tipo"); if (!tipo) return;
  const campi = () => { $("#ev-e").classList.toggle("hidden", tipo.value !== "C"); $("#ev-n").classList.toggle("hidden", tipo.value === "T"); $("#ev-n").placeholder = tipo.value === "P" ? "numero" : "entra"; };
  tipo.onchange = campi; campi();
  $("#ev-ok").onclick = () => {
    const e = { tipo: tipo.value, sq: $("#ev-sq").value, casa: num($("#ev-c").value), ospite: num($("#ev-o").value) };
    if (e.casa > s.ris[0] || e.ospite > s.ris[1]) return toast(`Punteggio oltre il risultato del set (${s.ris[0]}–${s.ris[1]})`, true);
    if (e.tipo === "C") { e.esce = num($("#ev-e").value); e.entra = num($("#ev-n").value); if (!e.esce || !e.entra) return toast("Numeri del cambio mancanti", true); }
    if (e.tipo === "P") { e.n = num($("#ev-n").value); if (!e.n) return toast("Numero del palleggiatore mancante", true); }
    s.eventi.push(e); s.eventi.sort((x, y) => x.casa + x.ospite - y.casa - y.ospite);
    modificato(); disegna();
  };
}
/* ridisegno dopo un campo: il fuoco resta sul campo che lo aveva (Tab passa al successivo) */
function ridisegna() {
  setTimeout(() => {
    const campi = () => $$("#pannello input, #pannello select"), i = campi().indexOf(document.activeElement);
    disegna();
    const el = campi()[i]; if (el) { el.focus(); if (el.select) el.select(); }
  }, 0);
}
/* all'apertura i dati dello scout si propongono senza salvare: il file della bozza nasce alla prima modifica */
function importa(apertura = false) {
  B.d.proposta.slice(0, 5).forEach((p, i) => { B.dati.set[i] = { ...structuredClone(p), punti: (B.dati.set[i] || {}).punti || [] }; });
  if (apertura) return;
  modificato(); disegna(); toast("Dati importati dallo scout");
}

// ------------------------------------------------------------------ ricostruzione
function rigenera() {
  B.ric = null; B.ricErr = null; B.manca = []; B.vecchia = false;
  const r = B.d.risultato, dati = datiOra();
  if (!r) return;
  if (r.errore) { B.ricErr = r.errore; return; }
  if (r.set.length !== dati.set.length || r.set.some((x, i) => x.ris.join() !== dati.set[i].ris.join())) { B.ricErr = "Risultati dei set cambiati: ricostruzione da ripetere."; return; }
  const firma = (punti) => JSON.stringify(punti.map((x) => x.map((p) => [p.t, p.casa, p.ospite, p.batte])));
  B.vecchia = !!r.punti && firma(r.punti) !== firma(dati.set.map((x) => x.punti));      // punteggi cambiati dopo la ricostruzione
  // set senza formazioni: si vedono battute e squadre, senza numeri; il file si scrive solo con tutte le formazioni
  const finta = { form: { "*": [1, 2, 3, 4, 5, 6], a: [1, 2, 3, 4, 5, 6] }, pal: { "*": 1, a: 1 }, eventi: [] };
  B.manca = dati.set.map((x) => BozzaRighe.formazioneErrata(x, B.d.squadre));
  dati.set = dati.set.map((x, i) => (B.manca[i] ? { ...x, ...finta } : x));
  try {
    B.ric = BozzaRighe.genera({ risultato: r, dati, squadre: B.d.squadre, combinazioni: B.d.combinazioni, chiamate: B.d.chiamate, tabelle: (B.st || {}).tabelle,
      tipo: ((B.st || {}).opzioni || {}).tipo_default, ruoli: B.d.ruoli, ora: B.d.meta.ora,
      opzioni: { alzataAuto: B.imp.alzataAuto, alzataAnticipo: Number(B.imp.alzataAnticipo) || 0, difesaAuto: B.imp.difesaAuto, muroAuto: B.imp.muroAuto,
        tempiDerivati: B.imp.tempiDerivati, difensoreZona: B.imp.difensoreDallaZona } });
  } catch (e) { B.ricErr = e.message; }
}
function disegnaRic() {
  if (!B.ric) { $("#pannello").innerHTML = `<p class="small" style="margin-top:14px">${esc(B.ricErr || "Nessuna ricostruzione: inserire i dati e avviare con Ricostruisci.")}</p>`; return; }
  const R = B.ric, sc = R.scambi.filter((x) => x.set === B.s), cls = (t) => (t === "*" ? "h" : "a");
  const dubbi = sc.filter((x) => x.sicuro < DUBBIO).length;
  $("#pannello").innerHTML = `<h3>Set</h3><div class="sets">${B.d.risultato.set.map((x, i) => `<button data-s="${i}" class="${i === B.s ? "on" : ""}">${i + 1} · ${x.ris.join("–")}</button>`).join("")}</div>
    <p class="small" style="margin-top:8px">${sc.length} scambi, ${dubbi} con battuta incerta (in giallo). Battuta sbagliata: video sul punto giusto e punteggio segnato di nuovo, poi Ricostruisci. Clic su un attacco: scelta dell'attaccante.</p>
    ${B.manca[B.s] ? `<p class="small bz-no">Set ${B.s + 1}: ${esc(B.manca[B.s])}. Numeri di battuta e attacco non disponibili.</p>` : ""}
    ${R.avvisi.length ? `<p class="small bz-no">${R.avvisi.map(esc).join("<br>")}</p>` : ""}
    ${sc.map((x) => `<div class="bz-sc ${x.sicuro < DUBBIO ? "dubbio" : ""}"><span class="p" data-sc="${x.scambio}" title="Riprende questo punteggio sotto il video">${x.casa}–${x.ospite}</span><span class="t" data-vai="${x.t - 1}">${hms(x.t)}</span>
      <span class="bz-cod"><button class="bat ${cls(x.batte)}" data-vai="${x.t - 1}" title="Battuta">${B.manca[B.s] ? "" : x.n}S</button>${R.attacchi.map((a, i) => (a.set === B.s && a.scambio === x.scambio
        ? `<button class="att ${cls(a.sq)} ${a.fatto ? "fatto" : ""} ${a.via ? "via" : ""} ${i === B.att ? "on" : ""}" data-att="${i}">${B.manca[B.s] ? "" : a.n}A</button>` : "")).join("")}</span></div>`).join("")}`;
  const P = $("#pannello");
  $$("[data-s]", P).forEach((b) => b.onclick = () => { B.s = Number(b.dataset.s); B.att = Math.max(0, R.attacchi.findIndex((a) => a.set === B.s)); disegna(); });
  $$("[data-vai]", P).forEach((b) => b.onclick = () => vai(Number(b.dataset.vai), Number(b.dataset.vai) + 4));
  $$("[data-sc]", P).forEach((b) => b.onclick = () => {
    const x = sc.find((y) => y.scambio === Number(b.dataset.sc));
    B.vista = "dati"; disegna(); vai(x.t - 1);
    $("#sg-c").value = x.casa; $("#sg-o").value = x.ospite; $(`#sg-b [data-t="${x.batte}"]`).click();
  });
  $$("[data-att]", P).forEach((b) => b.onclick = () => vaiAttacco(Number(b.dataset.att)));
}
function vaiAttacco(i) {
  const a = B.ric.attacchi[i];
  if (!a) return;
  B.att = i; B.s = a.set; disegna();
  vai(a.t - 2, a.t + 1.5);
  const b = $(`#pannello [data-att="${i}"]`); if (b) b.scrollIntoView({ block: "center" });
}
function disegnaAttacco() {
  const R = B.ric, a = R && R.attacchi[B.att];
  if (!a || B.manca[a.set]) { $("#sotto").innerHTML = ""; return; }
  const g = (n) => { const x = (B.d.squadre[a.sq].giocatori || []).find((y) => y.numero === n); return x ? " " + esc(x.cognome || "") : ""; };
  const fatti = R.attacchi.filter((x) => x.fatto).length;
  $("#sotto").innerHTML = `<div class="bz-riq bz-att"><b>Set ${a.set + 1} · ${a.casa}–${a.ospite}</b><span style="color:var(--${a.sq === "*" ? "home" : "away"})">Attacco ${esc(nome(a.sq))}${a.via ? " (eliminato)" : ""}</span>
    <span class="cand">${a.candidati.map((n) => `<button data-n="${n}" class="${n === a.n ? "primary" : ""}">${n}${g(n)}</button>`).join("")}</span>
    <input id="at-n" type="number" min="0" max="99" placeholder="${a.n}"><button id="at-ok" title="Invio">Conferma</button>
    <button id="at-sq" title="F2">Altra squadra</button><button id="at-via" title="Canc">${a.via ? "Ripristina" : "Elimina"}</button>
    <p class="small">${fatti} di ${R.attacchi.length} attacchi rivisti. Invio: conferma e passa al successivo · numero e Invio: altro giocatore · F2: altra squadra · Canc: elimina · ↑ ↓: precedente e successivo · Spazio: video</p></div>`;
  const i = $("#at-n");
  i.focus({ preventScroll: true });
  $$("#sotto [data-n]").forEach((b) => b.onclick = () => scegli({ n: Number(b.dataset.n) }));
  $("#at-ok").onclick = () => scegli({ n: i.value === "" ? a.n : num(i.value) });
  $("#at-sq").onclick = () => scegli({ a: a.sq === "*" ? "a" : "*", n: null }, false);
  $("#at-via").onclick = () => scegli({ via: !a.via }, !a.via);
  i.onkeydown = (e) => {
    const f = { Enter: "#at-ok", F2: "#at-sq", Delete: "#at-via" }[e.key];
    if (f) { e.preventDefault(); $(f).click(); }
    else if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); vaiAttacco(B.att + (e.key === "ArrowDown" ? 1 : -1)); }
    else if (e.key === " ") { e.preventDefault(); suona(); }
  };
}
function scegli(campi, avanti = true) {
  const a = B.ric.attacchi[B.att], S = B.dati.scelte || (B.dati.scelte = []);
  const k = S.findIndex((x) => x.sq === a.da && Math.abs(x.t - a.t) <= 1.5), prima = k >= 0 ? S[k] : { t: a.t, sq: a.da, n: a.n };
  const nuova = { ...prima, via: false, ...campi };
  if (k >= 0) S[k] = nuova; else S.push(nuova);
  modificato(); rigenera();
  if (avanti && B.att + 1 < B.ric.attacchi.length) vaiAttacco(B.att + 1); else disegna();
}

// ------------------------------------------------------------------ piede: stato e comandi
function disegnaPiede() {
  const l = B.d.lavoro, g = giocati(), corso = l && l.stato === "in corso", m = B.d.motore;
  const att = Math.round(g.reduce((x, s) => x + ERRORI[Math.min(s.punti.length, ERRORI.length - 1)], 0));
  const manca = g.map((s, i) => [i, consigliati(s)]).filter(([, c]) => c.length);
  const pronta = B.ric && !B.vecchia, senza = B.manca.findIndex(Boolean);
  const serve = !m.video_ok ? "Video non collegato alla partita" : !g.length ? "Risultati dei set da inserire" : !m.calibrazione.fatta ? "Calibrazione del campo richiesta" : "";
  let testo;
  if (corso) testo = `<b>${esc(l.messaggio)}</b><div>${m.analizzata ? "Dati modificabili anche durante il lavoro" : "L'analisi prosegue anche a pagina chiusa"}</div>`;
  else if (l && l.stato === "errore") testo = `<b class="bz-no">Ricostruzione non riuscita</b><div>${esc(l.messaggio)}</div>`;
  else if (B.d.risultato && B.d.risultato.errore) testo = `<b class="bz-no">Ricostruzione non riuscita</b><div>${esc(B.d.risultato.errore)}</div>`;
  else if (serve) testo = `<b>${serve}</b>`;
  else {
    // dopo la ricostruzione contano le battute che il motore stesso dà per incerte; prima, la media delle misure
    const inc = B.ric ? g.map((_, i) => B.ric.scambi.filter((x) => x.set === i && x.sicuro < DUBBIO).length) : null, tot = g.reduce((x, s) => x + s.ris[0] + s.ris[1], 0);
    const utili = inc ? manca.filter(([i]) => inc[i]) : manca;
    testo = `<b>${inc ? `Battute incerte: ${inc.reduce((x, y) => x + y, 0)} su ${tot}` : `Errori attesi sulle battute: circa ${att} su ${tot}`}</b>
      <div>${utili.length ? "Punteggi da aggiungere: " + utili.map(([i, c]) => `set ${i + 1} (${c.map((x) => x.join("–")).join(", ")})`).join(" · ") : inc ? "Nessun altro punteggio necessario" : "Punteggi sufficienti in tutti i set"}</div>`;
    if (B.vecchia) testo = `<b class="bz-no">Punteggi segnati dopo l'ultima ricostruzione</b><div>Ricostruzione da ripetere per tenerne conto</div>`;
  }
  $("#piede").innerHTML = `<span class="txt">${testo}</span>${corso ? `<div class="bar"><i style="width:${l.avanzamento || 0}%"></i></div>` : ""}<div class="grow"></div>
    ${B.d.file ? `<button id="p-apri">Apri lo scout in Rilevazione</button>` : ""}
    <button id="p-crea" class="${pronta ? "" : "primary"}" ${corso || serve ? "disabled" : ""}>Ricostruisci</button>
    <button id="p-scrivi" class="${pronta ? "primary" : ""}" ${B.ric && !corso && senza < 0 ? "" : "disabled"} title="${senza >= 0 ? `Set ${senza + 1}: ${esc(B.manca[senza])}` : ""}">Crea scout</button>`;
  $("#p-crea").onclick = ricostruisci; $("#p-scrivi").onclick = scrivi;
  const a = $("#p-apri"); if (a) a.onclick = () => apriBozza(B.d.file);
}
async function ricostruisci() {
  clearTimeout(_salva); _salva = null;
  try { Object.assign(B.d, await api("/api/bozza/crea", { path: B.path, dati: datiOra() })); B.attesa = true; $("#save-state").textContent = "salvato"; $("#save-state").classList.remove("dirty"); }
  catch (e) { return toast(e.message, true); }
  disegnaPiede(); programma();
}
async function scrivi() {
  try {
    if (_salva) await salva();
    const e = await api("/api/bozza/scrivi", { path: B.path, righe: B.ric.righe });
    B.d.file = e.file; disegnaPiede();
    const v = await scelta("Scout creato", `${esc(e.file.split(/[\\/]/).pop())}<br>${B.ric.scambi.length} scambi, ${B.ric.attacchi.filter((a) => !a.via).length} attacchi. Ricezioni con giocatore 00, zone e combinazioni da completare in Rilevazione.`,
      [{ v: "apri", t: "Apri in Rilevazione", primaria: true }], "Chiudi");
    if (v === "apri") apriBozza(e.file);
  } catch (e) { toast("Creazione non riuscita: " + e.message, true); }
}
function apriBozza(f) { store.set("partita.attiva", f); location.href = "/scout?path=" + encodeURIComponent(f); }

// ------------------------------------------------------------------ stato del motore
async function stato() {
  const p = B.path;
  let s;
  try { s = await api("/api/bozza/stato?path=" + encodeURIComponent(p)); } catch { return programma(); }
  if (p !== B.path) return;
  const prima = JSON.stringify(B.d.motore), finito = B.attesa && s.lavoro && s.lavoro.stato !== "in corso";
  Object.assign(B.d, s);
  if (finito) {
    B.attesa = false; rigenera();
    if (s.lavoro.stato === "fatto" && !(s.risultato || {}).errore) { B.vista = "ric"; B.att = Math.max(0, B.ric ? B.ric.attacchi.findIndex((a) => a.set === B.s) : 0); }
    else toast((s.risultato || {}).errore || s.lavoro.messaggio, true);
    disegna();
  } else if (prima !== JSON.stringify(s.motore) && B.vista === "dati" && !$("#pannello").contains(document.activeElement)) disegna();
  else disegnaPiede();
  programma();
}
function programma() {
  clearTimeout(B.timer);
  const m = B.d.motore, lavora = B.attesa || (B.d.lavoro && B.d.lavoro.stato === "in corso") || m.passi.some((p) => p.stato === "incorso");
  if (lavora) B.timer = setTimeout(stato, 1500);
}

// ------------------------------------------------------------------ apertura
function disegna() {
  const y = $(".bz-side").scrollTop;
  $$("#viste button").forEach((b) => b.classList.toggle("on", b.dataset.v === B.vista));
  if (B.vista === "dati") { disegnaDati(); disegnaSegna(); rigenera(); } else { disegnaRic(); disegnaAttacco(); }
  disegnaPiede();
  $(".bz-side").scrollTop = y;
}
$$("#viste button").forEach((b) => b.onclick = () => { B.vista = b.dataset.v; disegna(); });
document.addEventListener("keydown", (e) => {
  if (!B.d || /INPUT|SELECT|TEXTAREA|BUTTON/.test(e.target.tagName) || !$("#dlg").classList.contains("hidden")) return;
  if (e.key === " ") { e.preventDefault(); suona(); }
  else if (e.key === "ArrowLeft" || e.key === "ArrowRight") { e.preventDefault(); video.currentTime += (e.key === "ArrowRight" ? 1 : -1) * (e.shiftKey ? 10 : 1); }
});
async function apri(path) {
  if (_salva) await salva();
  clearTimeout(B.timer); video.pause();
  B.path = path; B.s = 0; B.att = 0; B.vista = "dati"; B.attesa = false;
  store.set("partita.attiva", path);
  history.replaceState(null, "", "/bozza?path=" + encodeURIComponent(path));
  B.d = await api("/api/bozza/dati?path=" + encodeURIComponent(path));
  B.dati = B.d.dati || { set: [], scelte: [] };
  B.dati.set = B.dati.set.map((x) => ({ ...setVuoto(), ...x }));
  while (B.dati.set.length < 5) B.dati.set.push(setVuoto());
  $("#titolo").textContent = `${nome("*")} – ${nome("a")}`;
  $("#file").textContent = [B.d.meta.data, path.split(/[\\/]/).pop()].filter(Boolean).join(" · ");
  $("#save-state").textContent = ""; $("#save-state").classList.remove("dirty");
  const v = B.d.video;
  if (v.url) { messaggioVideo(""); video.src = v.url; } else { video.removeAttribute("src"); messaggioVideo(v.file ? "Video non riproducibile nel browser: conversione dalla Rilevazione." : "Video non collegato: collegamento dalla Rilevazione."); }
  if (!B.d.dati && B.d.proposta.length) importa(true);
  if (B.d.lavoro && B.d.lavoro.stato === "in corso") B.attesa = true;
  disegna(); programma();
}
async function stagione(n, path) {
  B.st = n ? await api("/api/stagione?nome=" + encodeURIComponent(n)) : null;
  const L = n ? (await api("/api/home?stagione=" + encodeURIComponent(n))).filter((x) => !x.errore) : [];
  const sel = $("#sel-partita");
// prima le partite ancora senza codici; con uno scout già presente la ricostruzione va in una partita separata
  const voce = (x) => `<option value="${esc(x.path)}">${esc([x.data, `${x.casa} – ${x.ospite}`].filter(Boolean).join(" · "))}</option>`;
  const auto = (x) => / - automatico( \(\d+\))?\.dvw$/i.test(x.path);
  sel.innerHTML = [["Senza scout", L.filter((x) => !x.codici && !auto(x))], ["Create da Scout automatico", L.filter(auto)], ["Con scout già presente", L.filter((x) => x.codici && !auto(x))]]
    .filter(([, g]) => g.length).map(([t, g]) => `<optgroup label="${t}">${g.map(voce).join("")}</optgroup>`).join("") || `<option value="">(nessuna partita)</option>`;
  const q = L.some((x) => x.path === path) ? path : (L[0] || {}).path;
  sel.value = q || "";
  sel.onchange = () => apri(sel.value).catch((e) => toast(e.message, true));
  if (q) await apri(q); else { $("#pannello").innerHTML = `<p class="small" style="margin-top:14px">Nessuna partita nella stagione: creazione con “+ Nuovo scout”.</p>`; $("#piede").innerHTML = ""; $("#sotto").innerHTML = ""; }
}
$("#b-nuovo").onclick = async () => { if (_salva) await salva(); location.href = "/scout?nuova=1&poi=bozza"; };
(async () => {
  B.imp = { ...IMPOSTAZIONI_DEF };
  try { Object.assign(B.imp, (await api("/api/impostazioni")).valori || {}); } catch { /* restano i predefiniti */ }
  const path = new URLSearchParams(location.search).get("path") || store.get("partita.attiva", "");
  const n = await selettoreStagione($("#sel-stagione"), (x) => stagione(x).catch((e) => toast(e.message, true)));
  await stagione(n, path);
})().catch((e) => toast(e.message, true));
