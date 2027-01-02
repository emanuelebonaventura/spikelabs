"use strict";
/* Schermata iniziale (come quella di DataVolley 4): stagione attiva e tutte le sue partite.
 * Le partite sono i .dvw nella cartella scout/ della stagione e nelle sue sottocartelle, e basta.
 * Da qui si apre una partita per rilevarla (/scout?path=) o per il post-scout col video (/correzione?path=: correzione e tempi). */
$("#nav").innerHTML = nav("/");
const H = { stagione: null, lista: [], sel: null, F: {} };

/* Filtri delle partite: restano finché non si svuotano (richiesta dell'utente 2026-11-02), uno per stagione,
 * in localStorage partite.filtri.<stagione>. val(x) = i valori della partita per quel filtro. */
const norm = (v) => String(v ?? "").trim().toLowerCase();
const FILTRI = [
  { k: "squadra", tutti: "Tutte le squadre", val: (x) => [AliasSq.nome(x.casa), AliasSq.nome(x.ospite)] },
  { k: "comp", tutti: "Tutte le competizioni", val: (x) => [x.competizione] },
  { k: "fase", tutti: "Tutte le fasi", val: (x) => [x.fase] },
  { k: "cartella", tutti: "Tutte le cartelle", val: (x) => [x.cartella] },
  { k: "stato", tutti: "Post-scout: tutti gli stati", val: (x) => [statoPostScout(x)],
    ordine: ["Preparazione da completare", "Revisione da iniziare", "Revisione in corso", "Completata"] },
  { k: "video", tutti: "Video: tutti", val: (x) => [x.video_ok ? "Video collegato" : x.video ? "Video non trovato" : "Video assente"],
    ordine: ["Video collegato", "Video non trovato", "Video assente"] },
];
function statoPostScout(x) {
  if (x.post_fine || x.completata) return "Completata";
  if (x.corretto) return "Revisione in corso";
  return x.video_ok && x.sync ? "Revisione da iniziare" : "Preparazione da completare";
}
function passaFiltri(x, salta) {
  const q = norm(H.F.q);
  if (q && ![x.casa, x.ospite, AliasSq.nome(x.casa), AliasSq.nome(x.ospite), x.competizione, x.fase, x.data, x.file, x.cartella].join(" ").toLowerCase().includes(q)) return false;
  return FILTRI.every((f) => f.k === salta || !H.F[f.k] || (!x.errore && f.val(x).some((v) => norm(v) === H.F[f.k])));
}
/* voci di un filtro: tutte quelle della stagione, ognuna col numero di partite che trova con gli altri filtri */
function vociFiltro(f) {
  const voci = new Map();
  for (const x of H.lista) {
    if (x.errore) continue;
    const altri = passaFiltri(x, f.k);
    for (const v of new Set(f.val(x).filter((t) => norm(t)))) {
      const c = voci.get(norm(v)) || { t: String(v).trim(), n: 0 };
      if (altri) c.n++;
      voci.set(norm(v), c);
    }
  }
  const pos = (t) => f.ordine.indexOf(t);
  return [...voci].sort((a, b) => (f.ordine ? pos(a[1].t) - pos(b[1].t) : a[1].t.localeCompare(b[1].t, "it")));
}
function salvaFiltri() { if (H.stagione) store.set("partite.filtri." + H.stagione, H.F); }
function filtriAttivi() { return (norm(H.F.q) ? 1 : 0) + FILTRI.filter((f) => H.F[f.k]).length; }
function svuotaFiltri() { H.F = {}; $("#cerca").value = ""; salvaFiltri(); disegna(); $("#cerca").focus(); }
function disegnaFiltri() {
  const fuoco = document.activeElement?.dataset?.f;
  $("#filtri").innerHTML = FILTRI.map((f) => {
    const voci = vociFiltro(f);
    if (voci.length < 2 && !H.F[f.k]) return "";   // una voce sola non filtra niente
    return `<select data-f="${f.k}" class="${H.F[f.k] ? "on" : ""}"><option value="">${esc(f.tutti)}</option>${voci.map(([v, c]) =>
      `<option value="${esc(v)}" ${v === H.F[f.k] ? "selected" : ""}>${esc(c.t)} (${c.n})</option>`).join("")}</select>`;
  }).join("");
  $$("#filtri select").forEach((el) => el.onchange = () => {
    if (el.value) H.F[el.dataset.f] = el.value; else delete H.F[el.dataset.f];
    salvaFiltri(); disegna();
  });
  if (fuoco) $(`#filtri select[data-f="${fuoco}"]`)?.focus();
  $("#cerca").classList.toggle("on", !!norm(H.F.q));
  const n = filtriAttivi();
  $("#f-svuota").classList.toggle("hidden", !n);
  $("#f-svuota").textContent = `Svuota filtri (${n})`;
}

async function avvio() {
  const nome = await selettoreStagione($("#sel-stagione"), carica);
  await carica(nome);
  api("/api/backup").then((s) => {
    const av = avvisoBackup(s);                          // una volta per avvio dell'app; il resto in Preferenze
    if (av && !sessionStorage.getItem("avviso-backup")) { sessionStorage.setItem("avviso-backup", "1"); toast(av + " · Preferenze → Copie di sicurezza", true); }
  }).catch(() => {});
  // dal menu Post-scout → "Analisi video e sincronizzazione": la finestra sulla partita attiva
  if (new URLSearchParams(location.search).get("analisi")) {
    history.replaceState(null, "", "/");
    const att = store.get("partita.attiva", "");
    if (H.lista.some((x) => x.path === att)) { H.sel = att; disegna(); analisiVideo(att); }
    else toast("Selezionare la partita nell'elenco, poi la colonna «Lavorazione»");
  }
}
async function carica(stagione) {
  H.stagione = stagione;
  H.F = stagione ? store.get("partite.filtri." + stagione, {}) : {};
  $("#cerca").value = H.F.q || "";
  $("#a-nuova").disabled = $("#a-importa").disabled = !stagione;
  if (!stagione) {
    $("#righe").innerHTML = "";
    $("#season-info").innerHTML = "";
    H.lista = []; disegna(); return;
  }
  $("#righe").innerHTML = `<tr><td colspan="8" class="small" style="padding:20px">Caricamento partite…</td></tr>`;
  [H.lista] = await Promise.all([api("/api/home?stagione=" + encodeURIComponent(stagione)), AliasSq.carica()]);
  // un valore salvato che nella stagione non c'è più (partita rimossa) non deve nascondere tutto
  for (const f of FILTRI) if (H.F[f.k] && !vociFiltro(f).some(([v]) => v === H.F[f.k])) delete H.F[f.k];
  salvaFiltri();
  const st = await api("/api/stagione?nome=" + encodeURIComponent(stagione)).catch(() => null);
  $("#season-info").innerHTML = st ? `<b>${esc(st.nome)}</b><br>${Object.keys(st.squadre).length} squadre · ${st.combinazioni.length} combinazioni · ${st.chiamate.length} chiamate` +
    (st.origine ? `<br>importata da DV4` : "") + `<br><a href="#" id="apri-cart" style="color:var(--accent)">Apri la cartella delle partite</a>` : "";
  const ac = $("#apri-cart");
  if (ac) ac.onclick = (e) => { e.preventDefault(); if (H.lista[0]) api("/api/apri-cartella", { path: H.lista[0].path }); else toast("Nessuna partita nella stagione", true); };
  disegna();
}
function disegna() {
  const L = H.lista.filter((x) => passaFiltri(x));
  if (H.sel && !L.some((x) => x.path === H.sel)) H.sel = null;
  disegnaFiltri();
  const parola = (n) => (n === 1 ? "partita" : "partite");
  $("#conta").textContent = L.length < H.lista.length ? `${L.length} di ${H.lista.length} ${parola(H.lista.length)}` : `${L.length} ${parola(L.length)}`;
  $("#vuoto").classList.toggle("hidden", L.length > 0);
  $("#vuoto").innerHTML = H.lista.length ? `Nessuna partita con questi filtri.<br><br><button onclick="svuotaFiltri()">Svuota filtri</button>` :
    (!H.stagione ? `Nessuna stagione: creazione in <a href="/squadre" style="color:var(--accent)">Stagioni e squadre</a>.` : `Nessuna partita in questa stagione.<br><br><button class="primary" onclick="nuovaPartita()">+ Nuova partita</button> &nbsp; <button onclick="importa()">Importa partite</button>`);
  $("#righe").innerHTML = L.map((x) => {
    if (x.errore) return `<tr data-p="${esc(x.path)}"><td></td><td colspan="4"><span class="m-file">${esc(x.file)}</span> <span class="badge warn">File non leggibile: ${esc(x.errore)}</span></td><td></td></tr>`;
    const res = x.set_casa !== "" || x.set_ospite !== "" ? `${x.set_casa}–${x.set_ospite}` : "";
    const st = lavorazione(x);
    return `<tr data-p="${esc(x.path)}" class="${x.path === H.sel ? "sel" : ""}">
      <td>${esc(x.data)}<div class="m-file">${esc((x.ora || "").slice(0, 5).replace(".", ":"))}</div></td>
      <td><div class="m-teams">${esc(x.casa)}<span class="vs">–</span>${esc(x.ospite)}</div><div class="m-file">${esc(doveFile(x))}</div></td>
      <td><div class="m-res">${res}</div><div class="m-par">${esc((x.parziali || []).join("  "))}</div></td>
      <td>${esc(x.competizione)}<div class="m-file">${esc([x.fase, x.giornata ? "giornata " + x.giornata : ""].filter(Boolean).join(" · "))}</div></td>
      <td class="lav-cella" data-a="analisi">${st.html}</td>
      <td class="acts"><button data-a="rileva">Rilevazione</button><button class="primary" data-a="prossimo" title="${esc(st.prossimo.d)}">${esc(st.prossimo.t)}</button><button class="more" data-a="menu">⋯</button></td></tr>`;
  }).join("");
  $$("#righe tr").forEach((tr) => {
    tr.onclick = (e) => {
      H.sel = tr.dataset.p; store.set("partita.attiva", H.sel); $$("#righe tr").forEach((r) => r.classList.toggle("sel", r === tr));
      const a = e.target.closest("button")?.dataset.a || e.target.closest("td.lav-cella")?.dataset.a;
      if (a === "analisi") analisiVideo(tr.dataset.p);
      if (a === "prossimo") prossimo(H.lista.find((x) => x.path === tr.dataset.p));
      if (a === "rileva") rileva(tr.dataset.p);
      if (a === "rivedi") rivedi(tr.dataset.p);
      if (a === "menu") menu(e, H.lista.find((x) => x.path === tr.dataset.p));
    };
    tr.ondblclick = (e) => { if (!e.target.closest("button")) rileva(tr.dataset.p); };
  });
}
/* ------------------------------------------------------------------ lavorazione della partita
 * Una colonna sola al posto di Codici, Video, File sync e Analisi video (l'utente 2026-10-15, sulla schermata:
 * "c'è un po' di confusione, non so cosa sto guardando, non è immediato e chiaro"). Quattro passi in ordine,
 * verde = fatto, giallo = tocca a te, viola = in corso, grigio = non ancora; sulla riga un solo pulsante col
 * prossimo passo. Clic sulla colonna = finestra dell'analisi video. */
function lavorazione(x) {
  // partita segnata a mano come completata (l'utente 2026-11-23: rilevata dal video, il post-scout non serve):
  // niente passi da fare, un solo segno verde
  if (x.completata) {
    const il = x.completata_il ? new Date(x.completata_il).toLocaleDateString("it-IT") : "";
    return { html: `<div class="lav"><span class="lav-p ok" title="Segnata come completata dal menu ⋯"><i></i>Completata</span></div>
      <div class="m-file">Segnata manualmente${il ? " il " + esc(il) : ""} · ${x.codici || 0} codici</div>`,
      prossimo: { t: "Post-scout", d: "Apertura del Post-scout (la partita resta completata)", f: () => rivedi(x.path) } };
  }
  // gli stessi tre passi della pagina Post-scout (2026-10-15): 1 Prepara (programma), 2 Rivedi (tu), 3 Fine
  const an = x.analisi || {}, P = [];
  if (!x.video_ok) P.push({ s: "todo", t: "1 Preparazione", d: x.video ? "Video non trovato (spostato o rinominato)" : "Video non collegato (collegamento dalla Rilevazione)" });
  else if (x.sync) P.push({ s: "ok", t: "1 Preparazione", d: "Pronta: il programma propone i momenti" });
  else if (an.stato === "incorso") P.push({ s: "run", t: `1 Preparazione ${an.pct || 0}%`, d: "Analisi del video in corso" });
  else if (an.stato === "dacalibrare") P.push({ s: "todo", t: "1 Preparazione", d: "Calibrazione del campo richiesta" });
  else P.push({ s: "todo", t: "1 Preparazione", d: an.stato === "pronta" ? "Analisi completata · sincronizzazione mancante" : "Preparazione automatica da avviare" });
  P.push(x.post_fine ? { s: "ok", t: "2 Revisione", d: "Rivista" }
    : x.corretto ? { s: "run", t: "2 Revisione", d: `In corso · ${x.post_confermati || 0} attacchi revisionati` }
      : { s: "off", t: "2 Revisione", d: "Revisione da iniziare" });
  P.push(x.post_fine ? { s: "ok", t: "3 Chiusura", d: "Completata" } : { s: "off", t: "3 Chiusura", d: "" });
  const ora = P.find((p) => p.s !== "ok") || P[P.length - 1];
  const html = `<div class="lav">${P.map((p) => `<span class="lav-p ${p.s}" title="${esc(p.d)}"><i></i>${esc(p.t)}</span>`).join("")}</div>
    <div class="m-file">${esc(ora.d || "Completata")} · ${x.codici || 0} codici</div>`;
  const pr = !x.video_ok ? { t: "Collega video", d: "Collegamento del video dalla Rilevazione", f: () => rileva(x.path) }
    : { t: x.post_fine ? "Revisione" : "Post-scout", d: "Preparazione, revisione degli attacchi, chiusura", f: () => rivedi(x.path) };
  return { html, prossimo: pr };
}
function prossimo(x) { if (x) lavorazione(x).prossimo.f(); }

/* ------------------------------------------------------------------ analisi video
 * Il motore (prima l'app DV4 Sync) dentro SpikeLabs (richiesta dell'utente 2026-10-15: un solo programma):
 * calibrazione del campo, giocatori, palla e movimento, poi la sincronizzazione dei tempi di attacchi e
 * free ball. Tutto in una finestra, dalla colonna "Analisi video" o dal pulsante a sinistra. */
function cellaAnalisi(a) {
  if (!a) return `<span class="badge no">—</span>`;
  return {
    novideo: `<span class="badge no">Senza video</span>`,
    dacalibrare: `<span class="badge warn">Da calibrare</span>`,
    dafare: `<span class="badge warn">Da analizzare</span>`,
    incorso: `<span class="badge">In corso ${a.pct || 0}%</span>`,
    errore: `<span class="badge warn">Errore</span>`,
    pronta: `<span class="badge ok">Pronta</span>`,
  }[a.stato] || "";
}
const AV = { path: null, timer: null, cambio: undefined };   // cambio: undefined = non toccato
async function analisiVideo(path) {
  if (!path) return toast("Nessuna partita selezionata", true);
  const x = H.lista.find((y) => y.path === path);
  AV.path = path; AV.cambio = undefined; AV.battute = undefined;
  clearTimeout(AV.timer);
  dialog(`<h2>Analisi video</h2><p class="note">${esc(x ? x.casa + " – " + x.ospite : "")}</p><div id="av"><span class="small">Lettura dello stato…</span></div>`);
  await aggiornaAV();
}
async function aggiornaAV() {
  if (!AV.path || $("#dlg").classList.contains("hidden") || !$("#av")) return;
  let s;
  try { s = await api("/api/motore/stato?path=" + encodeURIComponent(AV.path)); }
  catch (e) { $("#av").innerHTML = `<p class="note">${esc(e.message)}</p>`; return; }
  disegnaAV(s);
  const lavora = s.passi.some((p) => p.stato === "incorso") || (s.lavoro && s.lavoro.stato === "in corso")
    || (s.modello && s.modello.lavoro && s.modello.lavoro.stato === "in corso");
  AV.timer = setTimeout(aggiornaAV, lavora ? 3000 : 6000);
}
function disegnaAV(s) {
  if (!s.video_ok) {
    $("#av").innerHTML = `<p class="note">Video non collegato o non trovato: collegamento dalla Rilevazione.</p>
      <div class="row-actions"><div class="grow"></div><button id="av-chiudi">Chiudi</button></div>`;
    $("#av-chiudi").onclick = chiudiAV; return;
  }
  const cal = s.calibrazione;
  const riga = (n, ok, titolo, corpo, azione = "") => `<div class="av-r"><span class="n ${ok ? "ok" : ""}">${ok ? "✓" : n}</span><b>${titolo}</b><span>${corpo}</span><span>${azione}</span></div>`;
  const passo = (p, n) => riga(n, p.stato === "fatto", esc(p.titolo),
    p.stato === "incorso" ? `<div class="bar"><i style="width:${p.pct}%"></i></div><span class="small">${esc(p.testo)}</span>`
      : `<span class="small">${{ fatto: "Fatto", dafare: "Non eseguito", bloccato: "Calibrazione richiesta", errore: "Errore: ripetere con Analizza" }[p.stato] || esc(p.testo)}</span>`);
  const job = s.lavoro && s.lavoro.tipo === "sincronizzazione" ? s.lavoro : null;
  const syncTxt = job && job.stato === "in corso" ? `<div class="bar"><i style="width:${job.avanzamento || 0}%"></i></div><span class="small">${esc(job.messaggio || "")}</span>`
    : job && job.stato === "errore" ? `<span class="small">Errore: ${esc(job.messaggio || "")}</span>`
      : s.sync ? `<span class="small">Timecode stimati dal motore${s.nel_motore ? " · la rigenerazione conserva i timecode validati o corretti manualmente" : ""}</span>`
        : `<span class="small">${s.analizzata ? "Pronto per la generazione" : "Disponibile dopo l'analisi"}</span>`;
  const cc = AV.cambio !== undefined ? AV.cambio : s.cambio_campo;
  const ccv = cc === true ? "si" : cc === false ? "no" : "auto";
  const daFare = s.passi.some((p) => p.stato === "dafare" || p.stato === "errore");
  const bt = AV.battute !== undefined ? AV.battute : s.battute;
  const btv = bt === true ? "si" : bt === false ? "no" : "auto";
  $("#av").innerHTML = `<div class="av-passi">
      ${riga(1, cal.fatta, "Calibrazione", cal.fatta ? `<span class="small">Fatta${cal.errore != null ? ` · errore medio ${String(cal.errore.toFixed(2)).replace(".", ",")} px` : ""}</span>` : `<span class="small">Linee del campo nel video (operazione manuale, una volta per video)</span>`,
        `<button id="av-cal">${cal.fatta ? "Ricalibra" : "Calibra"}</button>`)}
      ${cal.fatta && s.chiave ? `<div class="av-ant"><img src="/api/calibra/anteprima?chiave=${encodeURIComponent(s.chiave)}&v=${cal.errore}" alt="Campo proiettato sul fotogramma" onerror="this.parentNode.remove()"></div>` : ""}
      ${s.passi.map((p, i) => passo(p, i + 2)).join("")}
      ${riga(5, !!s.sync && !(job && job.stato === "in corso"), "Sincronizzazione", syncTxt,
        `<button id="av-sync" ${s.analizzata && !(job && job.stato === "in corso") ? "" : "disabled"}>${s.sync ? "Rigenera" : "Sincronizza"}</button>`)}
    </div>
    <div class="av-r" style="grid-template-columns:156px 1fr"><b>Cambio di campo</b><div class="seg" id="av-cc">
      <button data-v="auto" class="${ccv !== "no" ? "on" : ""}" title="Cambio campo a ogni set e all'8° punto del 5° set">Regolamentare</button><button data-v="no" class="${ccv === "no" ? "on" : ""}" title="Le squadre non cambiano campo (amichevole)">Nessuno</button></div></div>
    <div class="av-r" style="grid-template-columns:156px 1fr"><b>Timecode battute</b><div><div class="seg" id="av-bt">
      <button data-v="auto" class="${btv === "auto" ? "on" : ""}" title="Ogni battuta dello scout controllata nel video: spostate solo le battute con il colpo rilevato con sicurezza in un altro punto; con poche battute visibili nel punto scritto, ricerca di tutte le battute nel video">Automatico</button><button data-v="no" class="${btv === "no" ? "on" : ""}" title="Timecode di battuta e ricezione dello scout invariati">Da scout</button><button data-v="si" class="${btv === "si" ? "on" : ""}" title="Tutte le battute ricercate nel video: S e R prendono il timecode del colpo rilevato">Ricerca nel video</button></div>
      <div class="small" style="margin-top:4px">${testoBattute(s.quota_battute, btv)}</div></div></div>
    ${riquadroModello(s)}
    <p class="note">Le analisi proseguono anche dopo la chiusura della finestra o di SpikeLabs. ${s.analizzata ? "" : "Giocatori e palla si avviano subito; il movimento richiede la calibrazione."}</p>
    <div class="row-actions"><div class="grow"></div><button id="av-chiudi">Chiudi</button>
      <button class="primary" id="av-via" ${daFare ? "" : "disabled"}>Analizza</button></div>`;
  $("#av-chiudi").onclick = chiudiAV;
  $$("#av-ins button").forEach((b) => b.onclick = async () => {
    try { disegnaAV(await api("/api/motore/insegna", { path: AV.path, usa: b.dataset.v === "si" })); } catch (e) { toast(e.message, true); }
  });
  const ra = $("#av-riaddestra");
  if (ra) ra.onclick = async () => {
    try { await api("/api/modello/addestra", {}); toast("Riaddestramento avviato (alcuni minuti)"); clearTimeout(AV.timer); aggiornaAV(); } catch (e) { toast(e.message, true); }
  };
  $("#av-cal").onclick = () => { store.set("partita.attiva", AV.path); location.href = `/calibrazione?path=${encodeURIComponent(AV.path)}&torna=${encodeURIComponent("/?analisi=1")}`; };
  $$("#av-cc button").forEach((b) => b.onclick = () => { AV.cambio = { si: true, no: false, auto: null }[b.dataset.v]; disegnaAV({ ...s }); });
  $$("#av-bt button").forEach((b) => b.onclick = () => { AV.battute = { si: true, no: false, auto: null }[b.dataset.v]; disegnaAV({ ...s }); });
  const cambio = () => (AV.cambio === undefined ? "non cambiare" : AV.cambio);
  $("#av-via").onclick = async () => {
    try { const r = await api("/api/motore/avvia", { path: AV.path, cambio_campo: cambio() }); toast(r.avviati.length ? "Analisi avviata" : "Nessuna elaborazione da avviare"); disegnaAV(r); carica(H.stagione); }
    catch (e) { toast(e.message, true); }
  };
  $("#av-sync").onclick = async () => {
    try { await api("/api/motore/sincronizza", { path: AV.path, cambio_campo: cambio(), battute: AV.battute === undefined ? "non cambiare" : AV.battute }); toast("Sincronizzazione avviata"); clearTimeout(AV.timer); aggiornaAV(); }
    catch (e) { toast(e.message, true); }
  };
}
/* riallineamento dei timecode di battuta (sincronizzazione): quota dello scout e scelta */
function testoBattute(q, v) {
  const pct = q == null ? null : Math.round(q * 100);
  const scout = pct == null ? "" : `Ricezioni a più di 1 s dalla battuta: ${pct}%`;
  const auto = pct == null ? "" : pct > 20 ? " · in automatico: ricerca di tutte le battute nel video" : " · in automatico: controllo di ogni battuta nel video";
  if (v === "auto") return (scout + auto) || "Controllo di ogni battuta nel video, spostate solo quelle rilevate con sicurezza in un altro punto";
  if (v === "no") return (scout ? scout + " · " : "") + "S e R invariati, attacchi stimati dalla battuta dello scout";
  return (scout ? scout + " · " : "") + "S e R dal colpo rilevato nel video; vale alla prossima sincronizzazione";
}
/* il modello che stima i tempi: questa partita gli insegna? e da quante partite ha imparato */
function riquadroModello(s) {
  const M = s.modello || {}, job = M.lavoro && M.lavoro.stato === "in corso" ? M.lavoro : null;
  const data = M.creato ? new Date(M.creato).toLocaleDateString("it-IT") : "—";
  const nuove = (M.insegnano || []).filter((n) => !(M.partite || []).includes(n)).length;
  const fonte = s.corretto ? "dal file corretto (timecode validati nel Post-scout)" : "dallo scout (timecode della rilevazione)";
  return `<div class="av-mod">
    <div class="av-r" style="grid-template-columns:156px 1fr"><b>Addestramento</b><div><div class="seg" id="av-ins">
      <button data-v="si" class="${s.insegna ? "on" : ""}">Includi la partita</button><button data-v="no" class="${s.insegna ? "" : "on"}">Escludi</button></div>
      <div class="small" style="margin-top:4px">${s.insegna ? "Timecode di addestramento " + fonte : "Includere solo partite con timecode degli attacchi validati"}</div></div></div>
    <div class="av-r" style="grid-template-columns:156px 1fr auto"><b>Modello</b>
      <span>${job ? `<div class="bar"><i style="width:${job.avanzamento || 0}%"></i></div><span class="small">${esc(job.messaggio || "")}</span>`
        : `<span class="small">Addestrato su ${(M.partite || []).length} partite (${M.attacchi || "?"} attacchi) il ${data}${nuove ? ` · <b>${nuove} ${nuove === 1 ? "partita" : "partite"}</b> non ancora nell'addestramento` : ""}${M.lavoro && M.lavoro.stato === "errore" ? ` · errore: ${esc(M.lavoro.messaggio || "")}` : ""}</span>`}</span>
      <button id="av-riaddestra" ${job ? "disabled" : ""}>Riaddestra</button></div></div>`;
}
function chiudiAV() { clearTimeout(AV.timer); AV.path = null; chiudiDialog(); carica(H.stagione); }

function rileva(path) { location.href = "/scout?path=" + encodeURIComponent(path); }
function rivedi(path) {
  const x = H.lista.find((y) => y.path === path);
  location.href = "/correzione?path=" + encodeURIComponent(x ? x.path : path);
}
function menu(e, x) {
  document.querySelectorAll(".menu").forEach((m) => m.remove());
  const m = document.createElement("div");
  m.className = "menu";
  const voci = [["Rilevazione", () => rileva(x.path)],
    ["Post-scout: correzione e timecode", () => rivedi(x.path)],
    ["Scout automatico", () => { location.href = "/bozza?path=" + encodeURIComponent(x.path); }, !x.video_ok],
    ["Tabellino della partita", () => { location.href = "/tabellino?path=" + encodeURIComponent(x.path); }],
    ["Montaggio video delle azioni", () => { location.href = "/montaggi?path=" + encodeURIComponent(x.corretto || x.path); }, !x.video_ok || !x.con_tempo],
    ["Apri la cartella del file", () => api("/api/apri-cartella", { path: x.path })]];
  voci.push([x.completata ? "Rimuovi il segno «Completata»" : "Segna come completata", async () => {
    try {
      await api("/api/home/completata", { path: x.path, completata: !x.completata });
      toast(x.completata ? "Partita riaperta: stato di lavorazione ripristinato" : "Partita segnata come completata");
      carica(H.stagione);
    } catch (err) { toast(err.message, true); }
  }]);
  voci.push(["Converti nelle combinazioni della stagione…",
    () => convertiDvw(x.path, H.stagione, () => carica(H.stagione)).catch((e) => toast(e.message, true))]);
  voci.push(["Versioni precedenti…", () => versioniPartita(x).catch((e) => toast(e.message, true))]);
  voci.push(["Rimuovi dalla stagione (cestino della stagione)", async () => {
    if (!(await confermaTema("Rimuovi dalla stagione", `«${esc(x.casa)} – ${esc(x.ospite)}»: il file non viene eliminato ma spostato nella cartella «cestino» della stagione.`, "Rimuovi", true))) return;
    await api("/api/home/togli", { path: x.path }); toast("Spostata nel cestino della stagione"); carica(H.stagione);
  }, false, "danger"]);
  m.innerHTML = voci.map(([t, , dis, cls], i) => `<button data-i="${i}" ${dis ? "disabled" : ""} class="${cls || ""}">${esc(t)}</button>`).join("");
  document.body.appendChild(m);
  const r = e.target.getBoundingClientRect();
  m.style.left = Math.min(window.innerWidth - 240, r.right - 220) + "px"; m.style.top = r.bottom + 4 + "px";
  m.querySelectorAll("button").forEach((b) => b.onclick = (ev) => { ev.stopPropagation(); m.remove(); voci[Number(b.dataset.i)][1](); });
  setTimeout(() => document.addEventListener("click", () => m.remove(), { once: true }), 0);
}
/* versioni precedenti dello scout e del file corretto (salvataggi.py): il ripristino conserva la versione attuale */
const MOTIVO_VER = { "": "Salvataggio", originale: "Copia originale", sostituita: "Sostituita dopo un conflitto", scartata: "Modifiche non salvate, scartate dopo un conflitto",
  timecode: "Prima dello spostamento dei timecode", squadre: "Prima della modifica squadra", dati: "Prima della modifica dei dati partita", conversione: "Prima della conversione delle combinazioni",
  "copia-da-pc": "Prima della copia da un altro PC", ripristino: "Prima di un ripristino" };
async function versioniPartita(x) {
  const r = await api("/api/partita/versioni?path=" + encodeURIComponent(x.path));
  const V = r.versioni;
  const sint = (v) => `${v.codici} codici${v.punteggio ? " · " + esc(v.punteggio) : ""}`;
  dialog(`<h2>Versioni precedenti</h2><p class="note">${esc(x.casa)} – ${esc(x.ospite)} · ${esc(x.data)}. Prima di ogni ripristino la versione attuale viene conservata nell'elenco.</p>
    ${Object.entries(r.attuali).map(([t, v]) => `<p class="small"><b>${esc(t)} attuale</b> · ${sint(v)}</p>`).join("")}
    ${V.length ? `<div class="imp-lista">${V.map((v, i) => `<div class="imp-r ver-r"><span>${esc(v.quando)}</span>
      <span><b>${esc(v.tipo)}</b> · ${sint(v)}<br><span class="m-file">${esc(MOTIVO_VER[v.motivo] || v.motivo)}</span></span>
      <button class="ghost small" data-i="${i}">Ripristina</button></div>`).join("")}</div>` : `<p>Nessuna versione precedente: la prima nasce alla prossima modifica.</p>`}
    <div class="row-actions"><div class="grow"></div><button onclick="chiudiDialog()">Chiudi</button></div>`);
  $$("#dlg-card [data-i]").forEach((b) => b.onclick = async () => {
    // dentro una finestra: conferma con una seconda pressione
    if (!b.dataset.conferma) { b.dataset.conferma = "1"; b.textContent = "Conferma"; b.classList.add("pericolo"); return; }
    const v = V[+b.dataset.i];
    try {
      const e = await api("/api/partita/ripristina", { path: v.path, id: v.id });
      const pr = testoPropagato(e.propagato);
      chiudiDialog(); toast(`${v.tipo} del ${v.quando} ripristinato${pr.testo}`, pr.errore); carica(H.stagione);
    } catch (err) { toast(err.message, true); }
  });
}
function nuovaPartita() { location.href = "/scout?nuova=1"; }

/* Importa: da un file .dvw del PC, oppure dalle partite di addestramento del motore. In tutti e due i casi il file
 * si copia nella stagione (scout/ o una sua sottocartella): da lì in poi si lavora solo sulla copia. */
function importa() {
  if (!H.stagione) return toast("Nessuna stagione selezionata", true);
  dialog(`<h2>Importa partite nella stagione ${esc(H.stagione)}</h2>
    <p class="note">Il file viene copiato nella cartella delle partite della stagione; l'originale resta invariato.</p>
    <label class="imp-cart">Sottocartella <span class="small">facoltativa (es. Andata, Amichevoli)</span>
      <input type="text" id="imp-cart" placeholder="nessuna: direttamente nella cartella delle partite"></label>
    <div class="imp-scelte">
      <button id="imp-file"><b>File .dvw dal PC…</b><small>uno o più file, con le loro combinazioni e chiamate</small></button>
      <button id="imp-sync"><b>Partite di addestramento…</b><small>scout con timecode validati e video collegato</small></button>
      <button id="imp-rete"><b>Da un altro PC in rete…</b><small>partite con file corretto, registri e video; condivisione di questo PC</small></button>
    </div>
    <div class="row-actions"><div class="grow"></div><button onclick="chiudiDialog()">Annulla</button></div>`);
  $("#imp-file").onclick = async () => {
    const cartella = $("#imp-cart").value.trim();
    chiudiDialog();
    const { path } = await api("/api/scegli", { tipo: "dvw-multi" });
    const paths = Array.isArray(path) ? path : path ? [path] : [];
    if (!paths.length) return;
    const r = await api("/api/home/importa", { stagione: H.stagione, paths, cartella });
    toast(`Importate ${r.importati.length} partite nella stagione`);
    await carica(H.stagione);
    // le combinazioni e le basi del file possono essere diverse da quelle della stagione
    tabelleDiverse(r.importati, H.stagione, () => carica(H.stagione), { sulPosto: true }).catch(() => {});
  };
  $("#imp-sync").onclick = () => importaDv4Sync($("#imp-cart").value.trim());
  $("#imp-rete").onclick = () => importaRete();
}
async function importaDv4Sync(cartella) {
  const L = await api("/api/dv4sync/elenco?stagione=" + encodeURIComponent(H.stagione));
  dialog(`<h2>Partite di addestramento</h2>
    <p class="note">Copia dello scout della partita (con i timecode) con il percorso del video collegato.
      Le stime dei timecode del modello non vengono copiate: si generano da Analisi video e modello.</p>
    <div class="imp-lista">${L.map((x) => `<label class="imp-r ${x.gia ? "gia" : ""}"><input type="checkbox" value="${esc(x.nome)}" ${x.gia ? "disabled" : ""}>
      <span>${esc(x.data)}</span><span><b>${esc(x.casa)} – ${esc(x.ospite)}</b><br><span class="m-file">${esc(x.file)}</span></span>
      <span>${x.gia ? `<span class="badge">Già nella stagione</span>` : x.video_ok ? `<span class="badge ok">Video collegato</span>` : `<span class="badge warn">Video non trovato</span>`}</span></label>`).join("") || `<p>Nessuna partita di addestramento.</p>`}</div>
    <p class="small">Destinazione: <b>${esc(H.stagione)}</b> · ${esc(cartella ? "scout · " + cartella : "scout")}</p>
    <div class="row-actions"><button id="ds-tutte">Seleziona tutte</button><div class="grow"></div><button onclick="chiudiDialog()">Annulla</button><button class="primary" id="ds-ok">Importa</button></div>`);
  $("#ds-tutte").onclick = () => $$("#dlg .imp-r input:not(:disabled)").forEach((el) => { el.checked = true; });
  $("#ds-ok").onclick = async () => {
    const nomi = $$("#dlg .imp-r input:checked").map((el) => el.value);
    if (!nomi.length) return toast("Nessuna partita selezionata", true);
    try {
      const r = await api("/api/home/importa-dv4sync", { stagione: H.stagione, nomi, cartella });
      chiudiDialog(); toast(`Importate ${r.importati.length} partite nella stagione`);
      await carica(H.stagione);
      tabelleDiverse(r.importati, H.stagione, () => carica(H.stagione), { sulPosto: true }).catch(() => {});
    } catch (e) { toast(e.message, true); }
  };
}
$("#a-nuova").onclick = nuovaPartita;
$("#a-importa").onclick = importa;
$("#a-sync").onclick = () => analisiVideo(H.sel);

/* Cartelle dei video di questo PC (due PC, l'utente 2026-10-16: ogni PC ha la sua copia dei video, anche in cartelle
 * diverse). Un video scritto nel .dvw che su questo PC non esiste si ritrova per nome del file in queste cartelle
 * (sottocartelle comprese); il .dvw non cambia. L'impostazione è di questo PC (%LOCALAPPDATA%\SpikeLabs\pc.json). */
async function cartelleVideo() {
  let st = await api("/api/pc");
  const cart = [...st.cartelle_video];
  const disegna = () => {
    $("#pc-cart").innerHTML = cart.map((c, i) => `<div class="pc-c"><span class="cod">${esc(c)}</span><button data-i="${i}" title="Rimuovi la cartella">✕</button></div>`).join("")
      || `<div class="small">Nessuna cartella: solo i percorsi registrati nei .dvw.</div>`;
    $$("#pc-cart button").forEach((b) => b.onclick = () => { cart.splice(Number(b.dataset.i), 1); disegna(); });
  };
  const esito = () => {
    const m = st.mancanti;
    $("#pc-esito").innerHTML = `<b>${st.trovati}</b> video collegati trovati su questo PC${st.per_nome ? ` (${st.per_nome} ritrovati per nome)` : ""} · `
      + (m.length ? `<span class="warn"><b>${m.length}</b> ${m.length === 1 ? "non trovato" : "non trovati"}</span>` : "nessuno mancante")
      + (m.length ? `<div class="pc-manc">${m.slice(0, 40).map((x) => `<div><span class="small">${esc(x.stagione)} · ${esc(x.partita)}</span><br><span class="cod">${esc(x.video)}</span></div>`).join("")}${m.length > 40 ? `<div class="small">e altri ${m.length - 40}</div>` : ""}</div>` : "");
  };
  dialog(`<h2>Cartelle dei video · ${esc(st.pc || "questo PC")}</h2>
    <p class="note">Ogni PC ha la propria copia dei video. Se il percorso registrato nella partita non esiste su questo PC, il video viene cercato per nome di file in queste cartelle e nelle sottocartelle. Il file .dvw non viene modificato.</p>
    <div id="pc-cart"></div>
    <div class="row-actions"><button id="pc-add">+ Aggiungi cartella…</button></div>
    <div class="note" id="pc-esito"></div>
    <div class="row-actions"><div class="grow"></div><button onclick="chiudiDialog()">Chiudi</button><button class="primary" id="pc-ok">Salva e controlla</button></div>`);
  disegna(); esito();
  $("#pc-add").onclick = async () => {
    const { path } = await api("/api/scegli", { tipo: "cartella", iniziale: cart[cart.length - 1] || "" });
    if (path && !cart.includes(path)) { cart.push(path); disegna(); }
  };
  $("#pc-ok").onclick = async () => {
    $("#pc-esito").textContent = "Controllo dei video in corso…";
    try { st = await api("/api/pc", { cartelle_video: cart }); esito(); toast("Cartelle dei video salvate per questo PC"); carica(H.stagione); }
    catch (e) { toast("Salvataggio non riuscito: " + e.message, true); }
  };
}
$("#a-pc").onclick = () => cartelleVideo();
$("#cerca").oninput = () => { H.F.q = $("#cerca").value; salvaFiltri(); disegna(); };
$("#f-svuota").onclick = svuotaFiltri;
avvio().catch((e) => toast(e.message, true));

/* Partite da un altro PC in rete locale (condivisione.py). Sul PC che ha le partite si accende la condivisione
 * (sola lettura, solo rete locale, PIN mostrato qui e scritto una volta sull'altro PC); su questo si sceglie il PC,
 * la stagione e le partite, che si copiano nella stessa sottocartella della stagione di questo PC. */
const RETE = { ip: "", nome: "", stagione: "", partite: [] };
const STATO_RETE = {
  nuova: ["Nuova", "ok"], uguale: ["Già uguale", ""], aggiornata: ["Più recente sull'altro PC", "ok"],
  piu_recente_qui: ["Più recente su questo PC", "warn"], modificata: ["Modificata su entrambi i PC", "warn"],
  "non valida": ["Percorso non valido", "warn"],
};
const mbRete = (b) => b >= 1e9 ? (b / 1e9).toFixed(1).replace(".", ",") + " GB" : Math.max(1, Math.round(b / 1e6)) + " MB";

async function importaRete() {
  dialog(`<div class="rete-dlg"><h2>Partite da un altro PC in rete</h2>
    <div class="rete-qui" id="rete-qui"><span class="small">Lettura dello stato…</span></div>
    <h3>Altro PC</h3>
    <div class="rete-pc"><button id="rete-cerca">Cerca nella rete</button>
      <input type="text" id="rete-ip" placeholder="indirizzo IP (es. 192.168.1.20)"><button id="rete-apri">Collega</button></div>
    <div id="rete-trovati" class="rete-trovati"></div>
    <div id="rete-lista"></div>
    <div class="row-actions"><div class="grow"></div><button onclick="chiudiDialog()">Chiudi</button></div></div>`);
  statoQui();
  $("#rete-cerca").onclick = cercaPc;
  $("#rete-apri").onclick = () => apriPc($("#rete-ip").value.trim());
  $("#rete-ip").onkeydown = (e) => { if (e.key === "Enter") apriPc(e.target.value.trim()); };
  cercaPc();
}

async function statoQui() {
  if (!$("#rete-qui")) return;
  const s = await api("/api/condivisione?fw=1").catch(() => null);
  const box = $("#rete-qui");
  if (!s || !box) return;
  const fw = s.firewall === false ? `<div><span class="small" style="color:var(--bad)">Firewall di Windows: porta TCP 8790 non consentita, gli altri PC potrebbero non raggiungere questo</span>
      <button class="ghost small" id="rete-fw">Consenti nel firewall…</button></div>` : "";
  box.innerHTML = `<div><b>Questo PC (${esc(s.nome)})</b> · condivisione delle partite
      ${s.attiva ? `<span class="badge ok">Attiva</span> <span class="small">${esc(s.indirizzi.join(", "))} · sola lettura, rete locale</span>`
        : `<span class="badge">Disattivata</span> <span class="small">da attivare sul PC che ha le partite</span>`}
      <button class="${s.attiva ? "ghost" : "primary"} small" id="rete-on">${s.attiva ? "Disattiva" : "Attiva"}</button></div>
    ${s.attiva ? `<div class="rete-pin">${s.richiedi_pin ? `PIN da scrivere sull'altro PC: <b>${esc(s.pin)}</b> <button class="ghost small" id="rete-pin-nuovo">Nuovo PIN</button>` : `<span class="small">Accesso senza PIN: chiunque nella rete locale può copiare le partite</span>`}
      <label class="small"><input type="checkbox" id="rete-pin-si" ${s.richiedi_pin ? "checked" : ""}> Richiedi il PIN</label></div>` : ""}
    ${s.attiva && s.collegati.length ? `<div class="small">Collegati nell'ultimo minuto: ${esc(s.collegati.join(", "))}</div>` : ""}
    ${s.errore ? `<div class="small" style="color:var(--bad)">${esc(s.errore)}</div>` : ""}
    ${s.attiva ? fw : ""}`;
  $("#rete-on").onclick = async () => {
    const r = await api("/api/condivisione", { azione: s.attiva ? "disattiva" : "attiva" }).catch((e) => ({ errore: e.message }));
    if (r.errore) toast(r.errore, true);
    statoQui();
  };
  const pinCmd = (azione, valore) => api("/api/condivisione", { azione, valore }).catch((e) => toast(e.message, true)).then(statoQui);
  if ($("#rete-pin-si")) $("#rete-pin-si").onchange = (e) => pinCmd("richiedi-pin", e.target.checked);
  if ($("#rete-pin-nuovo")) $("#rete-pin-nuovo").onclick = () => pinCmd("nuovo-pin");
  const b = $("#rete-fw");
  if (b) b.onclick = async () => {
    // dentro un'altra finestra: conferma con una seconda pressione
    if (!b.dataset.conferma) { b.dataset.conferma = "1"; b.textContent = "Confermare: Windows chiede l'autorizzazione di amministratore"; return; }
    const r = await api("/api/condivisione", { azione: "firewall" });
    if (!r.ok) return toast("Autorizzazione non concessa", true);
    setTimeout(statoQui, 4000);
  };
}

async function cercaPc() {
  const box = $("#rete-trovati");
  if (!box) return;
  box.innerHTML = `<span class="small">Ricerca dei PC con SpikeLabs e la condivisione attiva…</span>`;
  const r = await api("/api/condivisione", { azione: "cerca" }).catch((e) => ({ errore: e.message }));
  if (!$("#rete-trovati")) return;
  if (r.errore) { box.innerHTML = `<span class="small">${esc(r.errore)}</span>`; return; }
  box.innerHTML = r.pc.length ? r.pc.map((p) => `<button class="ghost small" data-ip="${esc(p.ip)}">${esc(p.nome)} · ${esc(p.ip)}</button>`).join(" ")
    : `<span class="small">Nessun PC trovato. Sull'altro PC: Partite → Importa partite → Da un altro PC in rete → Attiva. In alternativa, indirizzo IP a mano.</span>`;
  box.querySelectorAll("[data-ip]").forEach((b) => { b.onclick = () => apriPc(b.dataset.ip); });
}

async function apriPc(ip, pin = "") {
  if (!ip) return toast("Indirizzo IP mancante", true);
  const box = $("#rete-lista");
  box.innerHTML = `<p class="small">Collegamento a ${esc(ip)}…</p>`;
  const r = await api("/api/condivisione", { azione: "stagioni", ip, pin }).catch((e) => ({ errore: e.message }));
  if (!$("#rete-lista")) return;
  if (r.errore) { box.innerHTML = `<p class="small" style="color:var(--bad)">${esc(r.errore)}</p>`; return; }
  Object.assign(RETE, { ip, nome: r.nome });
  $("#rete-ip").value = ip;
  if (r.pin) {
    box.innerHTML = `<div class="rete-st"><label>PIN di ${esc(r.nome)} <input type="text" id="rete-pin" inputmode="numeric" maxlength="6" autocomplete="off" placeholder="6 cifre"></label>
        <button class="primary" id="rete-pin-ok">Continua</button></div>
      <p class="small" ${r.motivo ? `style="color:var(--bad)"` : ""}>${r.motivo ? esc(r.motivo) + ". " : ""}Il PIN è mostrato su ${esc(r.nome)}, in questa stessa finestra.</p>`;
    const via = () => { const v = $("#rete-pin").value.trim(); if (/^\d{6}$/.test(v)) apriPc(ip, v); else toast("PIN di 6 cifre", true); };
    $("#rete-pin-ok").onclick = via;
    $("#rete-pin").onkeydown = (e) => { if (e.key === "Enter") via(); };
    $("#rete-pin").focus();
    return;
  }
  const opz = (L, sel) => L.map((x) => `<option ${x === sel ? "selected" : ""}>${esc(x)}</option>`).join("");
  const pref = r.stagioni.includes(H.stagione) ? H.stagione : r.stagioni[0];
  box.innerHTML = `<div class="rete-st"><label>Stagione su ${esc(r.nome)} <select id="rete-st">${opz(r.stagioni, pref)}</select></label>
      <label>Destinazione su questo PC <select id="rete-loc">${opz(r.locali, H.stagione)}</select></label></div>
    <div id="rete-partite"></div>`;
  $("#rete-st").onchange = elencoRete;
  $("#rete-loc").onchange = elencoRete;
  elencoRete();
}

async function elencoRete() {
  const box = $("#rete-partite");
  RETE.stagione = $("#rete-st").value;
  const locale = $("#rete-loc").value;
  box.innerHTML = `<p class="small">Lettura delle partite di ${esc(RETE.nome)}…</p>`;
  const r = await api("/api/condivisione", { azione: "elenco", ip: RETE.ip, stagione: RETE.stagione, locale }).catch((e) => ({ errore: e.message }));
  if (!$("#rete-partite")) return;
  if (r.errore) { box.innerHTML = `<p class="small" style="color:var(--bad)">${esc(r.errore)}</p>`; return; }
  const L = RETE.partite = r.partite;
  if (!L.length) { box.innerHTML = `<p>Nessuna partita nella stagione ${esc(RETE.stagione)} di ${esc(RETE.nome)}.</p>`; return; }
  box.innerHTML = `<div class="imp-lista">${L.map((x, i) => {
    const [t, c] = STATO_RETE[x.stato] || [x.stato, ""];
    const pre = x.stato === "nuova" || x.stato === "aggiornata";
    const lav = x.files.reduce((a, f) => a + f.byte, 0);
    const vid = !x.video ? `<span class="small">Nessun video</span>`
      : x.video_stato === "presente" ? `<span class="small">Video già su questo PC</span>`
        : `<span class="small">Video da copiare · ${mbRete(x.video.byte)}</span>`;
    return `<label class="imp-r rete-r ${x.stato === "uguale" ? "gia" : ""}"><input type="checkbox" data-i="${i}" ${pre ? "checked" : ""} ${x.stato === "non valida" ? "disabled" : ""}>
      <span>${esc(x.data)}</span>
      <span><b>${esc(x.casa)} – ${esc(x.ospite)}</b>${x.set_casa !== "" ? ` <span class="small">${esc(x.set_casa)}-${esc(x.set_ospite)}</span>` : ""}<br>
        <span class="m-file">${esc(x.cartella ? x.cartella + " · " : "")}${esc(x.partita.split("/").pop())} · ${x.files.length} file, ${mbRete(lav)}</span></span>
      <span class="rete-stato"><span class="badge ${c}">${esc(t)}</span>${vid}</span></label>`;
  }).join("")}</div>
    <p class="small">Le partite si copiano nella stessa sottocartella della stagione <b>${esc(locale)}</b>. La versione di questo PC sostituita resta fra le versioni precedenti della partita.</p>
    <div class="row-actions"><button id="rete-tutte">Seleziona tutte</button><button id="rete-nessuna">Nessuna</button>
      <label class="small"><input type="checkbox" id="rete-video" checked> Copia anche i video</label>
      <span class="small" id="rete-tot"></span><div class="grow"></div><button class="primary" id="rete-ok">Copia su questo PC</button></div>
    <div class="small" id="rete-av"></div>`;
  const tot = () => {
    const sel = $$("#rete-partite input[data-i]:checked").map((el) => L[+el.dataset.i]);
    const conV = $("#rete-video").checked;
    const b = sel.reduce((a, x) => a + x.files.reduce((s, f) => s + f.byte, 0) + (conV && x.video_stato === "da_copiare" ? x.video.byte : 0), 0);
    $("#rete-tot").textContent = `${sel.length} partite · fino a ${mbRete(b)}`;
    const avv = sel.filter((x) => x.stato === "piu_recente_qui" || x.stato === "modificata").length;
    $("#rete-ok").textContent = avv ? `Copia su questo PC (${avv} sostituiscono modifiche di questo PC)` : "Copia su questo PC";
  };
  box.querySelectorAll("input").forEach((el) => { el.onchange = tot; });
  $("#rete-tutte").onclick = () => { $$("#rete-partite input[data-i]:not(:disabled)").forEach((el) => { el.checked = true; }); tot(); };
  $("#rete-nessuna").onclick = () => { $$("#rete-partite input[data-i]").forEach((el) => { el.checked = false; }); tot(); };
  tot();
  $("#rete-ok").onclick = async () => {
    const partite = $$("#rete-partite input[data-i]:checked").map((el) => L[+el.dataset.i].partita);
    if (!partite.length) return toast("Nessuna partita selezionata", true);
    const j = await api("/api/condivisione", { azione: "importa", ip: RETE.ip, stagione: RETE.stagione, locale, partite, video: $("#rete-video").checked })
      .catch((e) => ({ errore: e.message }));
    if (j.errore) return toast(j.errore, true);
    $("#rete-ok").disabled = true;
    const t = setInterval(async () => {
      const lav = (await api("/api/lavori").catch(() => ({})))[j.chiave];
      if (!lav) return;
      const av = $("#rete-av");
      if (av) av.textContent = `Copia in corso: ${lav.avanzamento}% · ${lav.messaggio}`;
      if (lav.stato === "in corso") return;
      clearInterval(t);
      if (lav.stato === "fatto") {
        toast("Copia completata: " + lav.messaggio);
        if (locale === H.stagione) carica(H.stagione);
        if ($("#rete-partite")) elencoRete();
      } else { toast("Copia non riuscita: " + lav.messaggio, true); if ($("#rete-ok")) $("#rete-ok").disabled = false; }
    }, 1000);
  };
}
