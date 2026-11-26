"use strict";
/* SpikeLabs — revisione degli spezzoni. Tutto lo stato vive in S; il file .dvw si tocca solo dal server. */

$("#nav").innerHTML = nav("/revisione");
const SKILL = { S: "Battuta", R: "Ricezione", E: "Alzata", A: "Attacco", B: "Muro", D: "Difesa", F: "Free ball", "&": "Azione" };
const KEY = new Set(["A", "F"]);                 // le azioni che si cercano nel video

const S = {
  partite: [], name: null, path: null, data: null,
  rows: new Map(),        // riga del file → {r, rally, ri}
  items: [],              // righe navigabili (ordine attuale)
  curRow: null, edits: {}, rev: {}, revSaved: {},
  setFilter: null, order: store.get("order", "partita"),
  clipEnd: null, dirty: false, drag: null,
};
const video = $("#video");

// ------------------------------------------------------------------ utilità
function fmt(t) {
  if (t === null || t === undefined || isNaN(t)) return "—";
  t = Math.max(0, t);
  const h = Math.floor(t / 3600), m = Math.floor((t % 3600) / 60), s = Math.floor(t % 60);
  return (h ? h + ":" + String(m).padStart(2, "0") : m) + ":" + String(s).padStart(2, "0");
}
const eff = (r) => (r.row in S.edits ? S.edits[r.row] : r.t);
const teamName = (team) => {
  const n = S.data ? S.data.teams[team === "*" ? 0 : 1] || "" : "";
  return n.length > 18 ? n.split(/\s+/).slice(0, 2).join(" ") : n;
};
const who = (r) => {
  if (r.player === null) return "";
  const k = r.team + String(r.player).padStart(2, "0");
  return "#" + r.player + (S.data.players[k] ? " " + S.data.players[k] : "");
};
function confClass(r) {
  if (r.livello) return r.livello;
  if (r.sicurezza === undefined || r.sicurezza === null) return null;
  return r.sicurezza >= 4.29 ? "alta" : r.sicurezza >= 2.85 ? "media" : "bassa";   // soglie di sincronizza.py
}
const CONF_LABEL = { alta: "Alta", media: "Media", bassa: "Bassa" };

// ------------------------------------------------------------------ caricamento
/* La revisione lavora sulle partite della stagione scelta in alto. Senza ?path= si apre l'elenco:
 * per ogni scout, se nella stessa cartella c'è "<nome> - sync.dvw" la versione sync c'è (si rivede
 * quella), se no è da fare (si parte dallo scout e il primo salvataggio la crea). */
const RV = { stagione: "", lista: [] };
function startPath() {
  const qs = new URLSearchParams(location.search);
  const p = qs.get("path");
  if (p) { history.replaceState(null, "", "/revisione"); return p; }
  return null;
}
async function elenco() {
  if (S.dirty && !(await confermaTema("Correzioni non salvate", "Le correzioni non salvate di questa partita si perdono.", "Continua senza salvare", true))) return;
  S.dirty = false; S.data = null; S.path = null;
  video.pause();
  $("#lavoro").classList.add("hidden"); $("#scelta").classList.remove("hidden");
  $("#rv-stagione").textContent = RV.stagione || "—";
  $("#rv-righe").innerHTML = `<tr><td colspan="6" class="small" style="padding:20px">Carico le partite…</td></tr>`;
  RV.lista = RV.stagione ? await api("/api/home?stagione=" + encodeURIComponent(RV.stagione)).catch(() => []) : [];
  disegnaElenco();
}
function disegnaElenco() {
  const q = $("#rv-cerca").value.trim().toLowerCase();
  const ultima = store.get("rev.ultima", "");
  const L = RV.lista.filter((x) => !x.errore && x.codici && (!q || [x.casa, x.ospite, x.data, x.file, x.cartella].join(" ").toLowerCase().includes(q)));
  $("#rv-vuoto").classList.toggle("hidden", L.length > 0);
  $("#rv-vuoto").innerHTML = !RV.stagione ? `Crea prima una stagione in <a href="/squadre" style="color:var(--accent)">Stagioni e squadre</a>.`
    : RV.lista.length ? "Nessuna partita con questo filtro." : `Nessuna partita in questa stagione. Si aggiungono dalla schermata <a href="/" style="color:var(--accent)">Partite</a>.`;
  $("#rv-righe").innerHTML = L.map((x) => {
    const video = !x.video ? `<span class="badge no">Assente</span>` : x.video_ok ? `<span class="badge ok">Collegato</span>` : `<span class="badge warn" title="${esc(x.video)}">Non trovato</span>`;
    const sync = x.sync ? `<span class="badge ok">Presente</span><div class="m-file">${esc(x.sync.split(/[\\/]/).pop())}</div>`
      : `<span class="badge warn">Assente</span><div class="m-file">Generato al primo salvataggio</div>`;
    const ctl = x.sync ? (x.stimate ? `${x.controllate} / ${x.stimate}` : String(x.controllate || 0)) : "—";
    const sel = ultima && (ultima === x.path || ultima === x.sync) ? "sel" : "";
    return `<tr data-p="${esc(x.path)}" class="${sel}">
      <td>${esc(x.data)}</td>
      <td><div class="m-teams">${esc(x.casa)}<span class="vs">–</span>${esc(x.ospite)}</div><div class="m-file">${esc(doveFile(x))}</div></td>
      <td>${video}</td><td>${sync}</td><td>${ctl}</td>
      <td class="acts"><button class="primary" data-a="rivedi" ${x.video_ok ? "" : "disabled title='Video non disponibile'"}>${x.sync ? "Apri file sync" : "Avvia revisione"}</button>${x.sync ? `<button data-a="orig" ${x.video_ok ? "" : "disabled"}>Apri scout</button>` : ""}</td></tr>`;
  }).join("");
  $$("#rv-righe tr").forEach((tr) => {
    const x = RV.lista.find((y) => y.path === tr.dataset.p);
    tr.onclick = (e) => {
      const a = e.target.closest("button")?.dataset.a;
      if (a === "orig") openPath(x.path);
      else if (a === "rivedi") openPath(x.sync || x.path);
    };
    tr.ondblclick = (e) => { if (!e.target.closest("button") && x.video_ok) openPath(x.sync || x.path); };
  });
}
async function openPath(path) {
  if (!path) return elenco();
  if (S.dirty && !(await confermaTema("Correzioni non salvate", "Le correzioni non salvate di questa partita si perdono.", "Continua senza salvare", true))) { $("#sel-file").value = encodeURIComponent(S.path); return; }
  $("#list").innerHTML = `<div class="small" style="padding:16px">Carico la partita…</div>`;
  let data;
  try { data = await api(`/api/partita?path=${encodeURIComponent(path)}`); }
  catch (e) { toast("Non riesco ad aprire il file: " + e.message, true); return; }
  S.data = data; S.path = path; S.name = data.name;
  store.set("rev.ultima", path); store.set("partita.attiva", path);
  $("#scelta").classList.add("hidden"); $("#lavoro").classList.remove("hidden");
  $("#titolo").textContent = data.titolo;
  // dove sta il file aperto e dove vanno le correzioni: sempre in vista
  const d = data.dove;
  $("#rv-dove").innerHTML = d ? `${esc(d.stagione)} › scout${d.cartella ? " › " + esc(d.cartella) : ""} › <b>${esc(d.file)}</b>`
    + (RV.stagione && d.stagione !== RV.stagione ? ` <span class="badge warn">Fuori dalla stagione attiva</span>` : "")
    : `<span class="badge warn">Esterno alle stagioni</span> ${esc(path)}`;
  const sp = String(data.salva_in).split(/[\\/]/).pop();
  $("#rv-salva").innerHTML = data.originale ? `Scout originale · correzioni salvate in <b>${esc(sp)}</b>${data.files.some((f) => f.tipo === "sync") ? "" : " (generato al primo salvataggio)"}`
    : `File sync · correzioni salvate in questo file`;
  const sel = $("#sel-file");
  sel.innerHTML = data.files.map((f) => `<option value="${encodeURIComponent(f.path)}">${esc2(f.etichetta)}</option>`).join("");
  sel.value = encodeURIComponent(path);
  S.edits = {}; S.rev = {}; S.revSaved = {}; S.dirty = false;
  S.rows = new Map();
  S.data.rallies.forEach((ra, ri) => ra.rows.forEach((r) => {
    S.rows.set(r.row, { r, rally: ra, ri });
    if (r.stato) { S.rev[r.row] = r.stato; S.revSaved[r.row] = r.stato; }
  }));
  buildSetFilter();
  setupVideo();
  rebuild();
  const last = store.get("cur." + path, null);
  const first = S.items.find((x) => x === last) ?? S.items[0];
  if (first !== undefined) { select(first, false); seekToCurrent(); }
  updateSaveState();
  const haSync = data.files.some((f) => f.tipo === "sync");
  $("#btn-sync").classList.toggle("hidden", !data.sincronizzabile);
  $("#btn-sync").disabled = haSync;
  $("#btn-sync").title = haSync ? "File sync già presente: la rigenerazione sovrascriverebbe le correzioni"
    : "Stima dei timecode di attacchi e free ball dall'analisi video di DV4 Sync; genera il file sync";
}
const esc2 = (t) => String(t ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

// ------------------------------------------------------------------ video
let pollTimer = null;
function setupVideo() {
  const msg = $("#video-msg");
  clearInterval(pollTimer);
  if (S.data.video) {
    msg.classList.add("hidden");
    const src = S.data.video_url;
    if (!video.src.endsWith(src)) video.src = src;
    video.playbackRate = parseFloat($("#o-rate").value);
    return;
  }
  video.removeAttribute("src"); video.load();
  msg.classList.remove("hidden");
  if (S.data.conversione) {
    msg.innerHTML = `<div class="box"><div>Questo video è in un formato che la finestra non legge (XVID/AVI).<br>Lo converto una volta in MP4, con gli stessi tempi: circa 10-15 minuti.</div>
      <button class="primary" id="btn-conv">Converti il video</button><div class="bar"><i id="conv-bar"></i></div><div id="conv-msg" class="small"></div></div>`;
    $("#btn-conv").onclick = async () => {
      if (S.data.conv.tipo === "partita") await api("/api/converti", { name: S.data.conv.chiave });
      else await api("/api/converti-file", { path: S.data.conv.path });
      pollJobs();
    };
    pollJobs();
  } else {
    msg.innerHTML = `<div class="box">Video non trovato per questa partita.</div>`;
  }
}
function pollJobs() {
  clearInterval(pollTimer);
  const key = S.data.conv && S.data.conv.chiave, path = S.path;
  pollTimer = setInterval(async () => {
    const jobs = await api("/api/lavori").catch(() => ({}));
    const j = jobs[key];
    if (!j || path !== S.path) return;
    if (j.tipo === "conversione") {
      const bar = $("#conv-bar"), m = $("#conv-msg");
      if (bar) bar.style.width = j.avanzamento + "%";
      if (m) m.textContent = j.messaggio || "";
      if (j.stato === "fatto") { clearInterval(pollTimer); const keep = S.curRow; await openPath(S.path); if (keep !== null) select(keep, false); toast("Video pronto"); }
      if (j.stato === "errore") { clearInterval(pollTimer); toast(j.messaggio, true); }
    }
  }, 2000);
}
function playClip() {
  const it = S.rows.get(S.curRow);
  if (!it || !S.data.video) return;
  let t = eff(it.r);
  if (t === null || t === undefined) t = serveTime(it.rally);
  if (t === null || t === undefined) return;
  const pre = parseFloat($("#o-pre").value), post = parseFloat($("#o-post").value);
  video.currentTime = Math.max(0, t - pre);
  S.clipEnd = t + post;
  video.play().catch(() => {});
}
function playRally() {
  // tutto lo scambio: da 1 s prima della battuta a 2 s dopo l'ultima azione / il punto
  const it = S.rows.get(S.curRow);
  if (!it || !S.data.video) return;
  const rng = rallyRange(it.rally);
  if (!rng) return;
  video.currentTime = Math.max(0, rng[0] + 1);
  S.clipEnd = rng[1] - 1;
  video.play().catch(() => {});
}
function seekToCurrent() {
  // posiziona il video sull'azione senza farlo partire (all'apertura)
  const it = S.rows.get(S.curRow);
  if (!it || !S.data.video) return;
  const t = eff(it.r) ?? serveTime(it.rally);
  if (t === null || t === undefined) return;
  const go = () => { video.currentTime = Math.max(0, t - parseFloat($("#o-pre").value)); };
  if (video.readyState >= 1) go(); else video.addEventListener("loadedmetadata", go, { once: true });
}
function serveTime(rally) {
  const s = rally.rows.find((r) => r.skill === "S");
  return s ? eff(s) : null;
}
function tick() {
  if (S.clipEnd !== null && video.currentTime >= S.clipEnd) { video.pause(); S.clipEnd = null; }
  drawHead();
  const ov = $("#overlay .clock");
  if (ov) ov.textContent = fmt(video.currentTime) + "  ·  " + video.currentTime.toFixed(1) + " s";
  requestAnimationFrame(tick);
}

// ------------------------------------------------------------------ lista
function buildSetFilter() {
  const sets = [...new Set(S.data.rallies.map((r) => r.set))];
  const box = $("#f-set");
  box.innerHTML = `<button data-s="" class="${S.setFilter === null ? "on" : ""}">Tutti i set</button>` +
    sets.map((s) => `<button data-s="${s}" class="${S.setFilter === s ? "on" : ""}">Set ${s}</button>`).join("");
  if (S.setFilter !== null && !sets.includes(S.setFilter)) S.setFilter = null;
  box.querySelectorAll("button").forEach((b) => b.onclick = () => {
    S.setFilter = b.dataset.s === "" ? null : parseInt(b.dataset.s, 10);
    box.querySelectorAll("button").forEach((x) => x.classList.toggle("on", x === b));
    rebuild();
  });
}
function visibleRow(r, ra) {
  if (S.setFilter !== null && ra.set !== S.setFilter) return false;
  if ($("#f-solo").checked && !KEY.has(r.skill)) return false;
  if ($("#f-nascondi").checked && S.rev[r.row] === "ok" && r.row !== S.curRow) return false;
  return true;
}
function rebuild() {
  const items = [];
  S.data.rallies.forEach((ra) => ra.rows.forEach((r) => { if (visibleRow(r, ra)) items.push(r.row); }));
  if (S.order === "dubbie") {
    const key = (row) => { const r = S.rows.get(row).r; return r.sicurezza === undefined || r.sicurezza === null ? 9 : r.sicurezza; };
    items.sort((a, b) => key(a) - key(b) || a - b);
  }
  S.items = items;
  renderList();
  updateProgress();
}
function rowHtml(r, ra, flat) {
  const derived = !KEY.has(r.skill) && r.skill !== "S";
  const c = confClass(r);
  const changed = r.row in S.edits;
  const st = S.rev[r.row];
  const prefix = flat ? `<span class="small">S${ra.set}·${ra.number} </span>` : "";
  return `<div class="row ${derived ? "derived" : ""} ${r.row === S.curRow ? "cur" : ""}" data-row="${r.row}">
    <span class="t ${changed ? "changed" : ""}" title="${changed ? "nel file: " + fmt(r.t) : ""}">${fmt(eff(r))}${changed && r.t !== null ? `<sup>${eff(r) - r.t > 0 ? "+" : ""}${eff(r) - r.t}</sup>` : ""}</span>
    <span class="sk" style="background:var(--${r.skill === "&" ? "amp" : r.skill})">${r.skill}</span>
    <span class="who">${prefix}<span class="tm ${r.team === "*" ? "home" : "away"}">${teamName(r.team).split(" ")[0]}</span>${SKILL[r.skill] || r.skill} ${who(r)}${r.eval ? " " + r.eval : ""}</span>
    <span class="conf ${c || ""}">${c ? CONF_LABEL[c] : ""}</span>
    <span class="st ${st || ""}">${st === "ok" ? "✓" : st === "dubbio" ? "?" : ""}</span></div>`;
}
function renderList() {
  const list = $("#list");
  const vis = new Set(S.items);
  let html = "";
  if (S.order === "dubbie") {
    html = S.items.map((row) => { const it = S.rows.get(row); return rowHtml(it.r, it.rally, true); }).join("");
  } else {
    for (const ra of S.data.rallies) {
      if (!ra.rows.some((r) => vis.has(r.row))) continue;
      const serve = ra.rows.find((r) => r.skill === "S");
      const sc = ra.score ? `<span class="score">${ra.winner === "*" ? `<span class="w">${ra.score[0]}</span>` : ra.score[0]}–${ra.winner === "a" ? `<span class="w">${ra.score[1]}</span>` : ra.score[1]}</span>` : "";
      html += `<div class="rally"><div class="rally-head" data-row="${serve ? serve.row : ra.rows[0].row}"><b>Set ${ra.set} · scambio ${ra.number}</b>` +
        (serve ? `batte <span class="tm ${serve.team === "*" ? "home" : "away"}">${teamName(serve.team)}</span>` : "") + sc + `</div>` +
        ra.rows.filter((r) => vis.has(r.row) || (!$("#f-solo").checked && (S.setFilter === null || ra.set === S.setFilter))).map((r) => rowHtml(r, ra, false)).join("") + `</div>`;
    }
  }
  list.innerHTML = html || `<div class="small" style="padding:16px">Niente da mostrare con questi filtri.</div>`;
  list.querySelectorAll(".row, .rally-head").forEach((el) => el.onclick = () => select(parseInt(el.dataset.row, 10)));
}
function refreshRow(row) {
  const el = document.querySelector(`.row[data-row="${row}"]`);
  if (!el) return;
  const it = S.rows.get(row);
  el.outerHTML = rowHtml(it.r, it.rally, S.order === "dubbie");
  const nel = document.querySelector(`.row[data-row="${row}"]`);
  if (nel) nel.onclick = () => select(row);
}
function updateProgress() {
  let tot = 0, ok = 0, dub = 0, low = 0;
  S.data.rallies.forEach((ra) => ra.rows.forEach((r) => {
    if (!KEY.has(r.skill)) return;
    tot++; if (S.rev[r.row] === "ok") ok++; if (S.rev[r.row] === "dubbio") dub++;
    if (confClass(r) === "bassa" && !S.rev[r.row]) low++;
  }));
  $("#progress").innerHTML = `<b>${ok}</b>/${tot} controllati` + (low ? ` · <span class="conf bassa">${low} incerte</span>` : "") +
    (dub ? ` · ${dub} dubbie` : "");
}

// ------------------------------------------------------------------ selezione
function select(row, play = true) {
  if (!S.rows.has(row)) return;
  const prev = S.curRow;
  S.curRow = row;
  store.set("cur." + S.path, row);
  if (prev !== null) refreshRow(prev);
  refreshRow(row);
  const el = document.querySelector(`.row[data-row="${row}"]`);
  if (el) el.scrollIntoView({ block: "nearest" });
  renderTimeline(); renderDetail(); renderOverlay();
  if (play) playClip();
}
function move(delta) {
  if (!S.items.length) return;
  let i = S.items.indexOf(S.curRow);
  if (i < 0) {   // l'azione corrente non è nel filtro: si riparte dalla più vicina nel file
    i = S.items.findIndex((r) => r > S.curRow);
    if (delta < 0) i = i < 0 ? S.items.length - 1 : i - 1; else if (i < 0) i = S.items.length - 1;
    return select(S.items[Math.max(0, i)]);
  }
  const j = Math.min(S.items.length - 1, Math.max(0, i + delta));
  if (j !== i) select(S.items[j]); else toast(delta > 0 ? "Ultima azione" : "Prima azione");
}

// ------------------------------------------------------------------ modifiche
function setTime(row, t) {
  const it = S.rows.get(row);
  if (!it || t === null || isNaN(t)) return;
  t = Math.max(0, Math.round(t));
  setEdit(it.r, t);
  if ($("#o-regole").checked) applyRules(it.rally);
  markDirty();
  it.rally.rows.forEach((r) => refreshRow(r.row));
  renderTimeline(); renderDetail(); renderOverlay();
}
function setEdit(r, t) {
  if (t === r.t) delete S.edits[r.row]; else S.edits[r.row] = t;
}
function applyRules(ra) {
  // stesse regole di DV4 e di sincronizza.py: R = S, E = attacco successivo − 1, B/D = ultimo attacco
  const rows = ra.rows;
  const s = rows.find((r) => r.skill === "S");
  let last = null;
  rows.forEach((r, i) => {
    if (r.skill === "R" && s && eff(s) !== null) setEdit(r, eff(s));
    if (KEY.has(r.skill)) last = eff(r);
    if (r.skill === "E") {
      const nxt = rows.slice(i + 1).find((u) => KEY.has(u.skill));
      if (nxt && eff(nxt) !== null) setEdit(r, eff(nxt) - 1);
    }
    if ((r.skill === "B" || r.skill === "D") && last !== null) setEdit(r, last);
  });
}
function setState(row, st) {
  if (S.rev[row] === st) delete S.rev[row]; else S.rev[row] = st;
  markDirty(); refreshRow(row); updateProgress(); renderDetail();
}
function markDirty() { S.dirty = true; updateSaveState(); }
function updateSaveState() {
  const n = Object.keys(S.edits).length;
  const revChanged = JSON.stringify(S.rev) !== JSON.stringify(S.revSaved);
  S.dirty = n > 0 || revChanged;
  const el = $("#save-state");
  el.classList.toggle("dirty", S.dirty);
  el.textContent = S.dirty ? (n ? `${n} tempi cambiati` : "da salvare") : (S.data && S.data.originale ? "si salva nel file sync" : "tutto salvato");
}
async function save() {
  if (!S.data) return;
  const rev = { ...S.rev };
  Object.keys(S.revSaved).forEach((k) => { if (!(k in rev)) rev[k] = null; });
  try {
    const res = await api("/api/salva", { name: S.name || "", path: S.path, changes: S.edits, revisione: rev });
    toast(`Salvato: ${res.righe_cambiate} tempi in “${res.salvato.split(/[\\/]/).pop()}”`);
    const keep = S.curRow;
    S.dirty = false;
    await openPath(res.salvato);
    if (keep !== null) setTimeout(() => select(keep, false), 50);
  } catch (e) { toast("Salvataggio non riuscito: " + e.message, true); }
}

// ------------------------------------------------------------------ linea del tempo
function rallyRange(ra) {
  const ts = ra.rows.map(eff).filter((t) => t !== null && t !== undefined);
  if (ra.point_t !== null && ra.point_t !== undefined) ts.push(ra.point_t);
  if (!ts.length) return null;
  return [Math.min(...ts) - 2, Math.max(...ts) + 3];
}
function renderTimeline() {
  const tl = $("#timeline");
  const it = S.rows.get(S.curRow);
  if (!it) { tl.innerHTML = ""; return; }
  const rng = rallyRange(it.rally);
  if (!rng) { tl.innerHTML = `<div class="small">Questo scambio non ha tempi.</div>`; return; }
  const [a, b] = rng, pct = (t) => (100 * (t - a)) / (b - a);
  let html = `<div class="axis"></div>`;
  for (let t = Math.ceil(a); t <= b; t++) if ((t - Math.ceil(a)) % 2 === 0) html += `<div class="tick" style="left:${pct(t)}%">${fmt(t)}</div>`;
  const cur = it.r, ct = eff(cur);
  if (ct !== null) {
    const pre = parseFloat($("#o-pre").value), post = parseFloat($("#o-post").value);
    html += `<div class="clip" style="left:${pct(ct - pre)}%;width:${pct(ct + post) - pct(ct - pre)}%"></div>`;
  }
  it.rally.rows.forEach((r) => {
    const t = eff(r);
    if (t === null || t === undefined) return;
    if (r.row in S.edits && r.t !== null) html += `<div class="ghost" style="left:${pct(r.t)}%" title="tempo di prima: ${fmt(r.t)}"></div>`;
    const derived = !KEY.has(r.skill) && r.skill !== "S";
    html += `<div class="mk ${derived ? "derived" : ""} ${r.row === S.curRow ? "cur" : ""}" data-row="${r.row}" style="left:${pct(t)}%;background:var(--${r.skill === "&" ? "amp" : r.skill});color:var(--${r.skill === "&" ? "amp" : r.skill})" title="${SKILL[r.skill] || r.skill} ${who(r)} · ${fmt(t)}"><span style="color:#111">${r.skill}</span></div>`;
  });
  html += `<div class="head" id="tl-head"></div>`;
  tl.innerHTML = html;
  tl.dataset.a = a; tl.dataset.b = b;
  tl.querySelectorAll(".mk:not(.derived)").forEach((m) => m.onmousedown = (ev) => {
    ev.stopPropagation();
    const row = parseInt(m.dataset.row, 10);
    if (row !== S.curRow) select(row, false);
    S.drag = { row, moved: false };
  });
}
function tlTime(ev) {
  const tl = $("#timeline"), box = tl.getBoundingClientRect();
  const a = parseFloat(tl.dataset.a), b = parseFloat(tl.dataset.b);
  return a + ((ev.clientX - box.left) / box.width) * (b - a);
}
$("#timeline").addEventListener("mousedown", (ev) => {
  if (S.drag || !$("#timeline").dataset.a) return;
  video.currentTime = Math.max(0, tlTime(ev)); S.clipEnd = null;
});
window.addEventListener("mousemove", (ev) => {
  if (!S.drag) return;
  const t = Math.round(tlTime(ev));
  const it = S.rows.get(S.drag.row);
  if (eff(it.r) !== t) { S.drag.moved = true; setTime(S.drag.row, t); video.currentTime = t; S.clipEnd = null; }
});
window.addEventListener("mouseup", () => { if (S.drag) { const moved = S.drag.moved; S.drag = null; if (moved) playClip(); } });
function drawHead() {
  const tl = $("#timeline"), h = $("#tl-head");
  if (!h || !tl.dataset.a) return;
  const a = parseFloat(tl.dataset.a), b = parseFloat(tl.dataset.b), t = video.currentTime;
  h.style.display = t >= a && t <= b ? "block" : "none";
  h.style.left = (100 * (t - a)) / (b - a) + "%";
}

// ------------------------------------------------------------------ dettagli
function renderOverlay() {
  const it = S.rows.get(S.curRow);
  if (!it) { $("#overlay").innerHTML = ""; return; }
  const r = it.r;
  $("#overlay").innerHTML = `<div class="big"><span class="tm ${r.team === "*" ? "home" : "away"}">${teamName(r.team)}</span> · ${SKILL[r.skill] || r.skill} ${who(r)}</div>
    <div>Set ${it.rally.set} · scambio ${it.rally.number} · tempo azione <b>${fmt(eff(r))}</b></div><div class="clock"></div>`;
}
function renderDetail() {
  const it = S.rows.get(S.curRow);
  if (!it) { $("#detail").innerHTML = ""; return; }
  const r = it.r, c = confClass(r);
  const st = S.rev[r.row];
  $("#detail").innerHTML = `<div class="h">${SKILL[r.skill] || r.skill} · <span class="tm ${r.team === "*" ? "home" : "away"}">${teamName(r.team)}</span> ${who(r)} <span class="small">${r.code}</span></div>
    <div>Tempo: <b>${fmt(eff(r))}</b> (${eff(r) ?? "—"} s)</div>
    <div>Nel file: <b>${fmt(r.t)}</b>${r.row in S.edits ? ` → spostato di <b>${eff(r) - r.t > 0 ? "+" : ""}${eff(r) - r.t} s</b>` : ""}</div>
    <div>Stima del programma: <b>${r.stima !== undefined ? r.stima.toFixed(1) + " s" : "—"}</b></div>
    <div>Affidabilità della stima: <b class="conf ${c || ""}">${c ? CONF_LABEL[c] : "—"}</b>${c === "bassa" ? ` <span class="small">(${r.prob !== undefined && r.prob < 0.3 ? "riconoscimento video debole" : "candidato alternativo nello scambio"})</span>` : ""}</div>
    <div>Stato: <b class="st ${st || ""}">${st === "ok" ? "✓ giusto" : st === "dubbio" ? "? dubbia" : "da controllare"}</b></div>`;
}

// ------------------------------------------------------------------ comandi
function curTime() { const it = S.rows.get(S.curRow); return it ? eff(it.r) : null; }
const actions = {
  next: () => move(1),
  prev: () => move(-1),
  replay: () => playClip(),
  rally: () => playRally(),
  play: () => { S.clipEnd = null; video.paused ? video.play() : video.pause(); },
  minus: () => { const t = curTime(); if (t !== null) { setTime(S.curRow, t - 1); playClip(); } },
  plus: () => { const t = curTime(); if (t !== null) { setTime(S.curRow, t + 1); playClip(); } },
  here: () => { setTime(S.curRow, Math.round(video.currentTime)); toast("Tempo messo a " + fmt(Math.round(video.currentTime))); },
  ok: () => {
    const row = S.curRow; if (row === null) return;
    S.rev[row] = "ok"; markDirty(); refreshRow(row); updateProgress(); renderDetail();
    const i = S.items.indexOf(row);
    if ($("#f-nascondi").checked) { rebuild(); const nxt = S.items.find((r, k) => k >= i && r !== row); if (nxt !== undefined) select(nxt); }
    else move(1);
  },
  doubt: () => { if (S.curRow !== null) setState(S.curRow, "dubbio"); },
};
$("#c-next").onclick = actions.next; $("#c-prev").onclick = actions.prev;
$("#c-replay").onclick = actions.replay; $("#c-rally").onclick = actions.rally; $("#c-play").onclick = actions.play;
$("#c-minus").onclick = actions.minus; $("#c-plus").onclick = actions.plus; $("#c-here").onclick = actions.here;
$("#c-ok").onclick = actions.ok; $("#c-doubt").onclick = actions.doubt;
$("#btn-save").onclick = save;
$("#btn-help").onclick = () => $("#help").classList.toggle("hidden");
$("#sel-file").onchange = () => openPath(decodeURIComponent($("#sel-file").value));
$("#f-solo").onchange = () => { store.set("solo", $("#f-solo").checked); rebuild(); };
$("#f-nascondi").onchange = () => { store.set("nascondi", $("#f-nascondi").checked); rebuild(); };
document.querySelectorAll("#f-ordine button").forEach((b) => {
  b.classList.toggle("on", b.dataset.v === S.order);
  b.onclick = () => {
    S.order = b.dataset.v; store.set("order", S.order);
    document.querySelectorAll("#f-ordine button").forEach((x) => x.classList.toggle("on", x === b));
    rebuild();
    if (S.order === "dubbie" && S.items.length) select(S.items[0]);
  };
});
for (const id of ["o-pre", "o-post", "o-rate"]) {
  const el = $("#" + id);
  const key = id === "o-post" ? "o-post5" : id;     // nuova chiave: il vecchio valore (3 s) tagliava il colpo d'attacco
  el.value = String(store.get(key, el.value));
  el.onchange = () => { store.set(key, el.value); video.playbackRate = parseFloat($("#o-rate").value); renderTimeline(); };
}
$("#o-regole").checked = store.get("regole", true);
$("#o-regole").onchange = () => store.set("regole", $("#o-regole").checked);
$("#f-solo").checked = store.get("solo", true);
$("#f-nascondi").checked = store.get("nascondi", false);
video.playbackRate = parseFloat($("#o-rate").value);
video.addEventListener("play", () => $("#c-play").textContent = "❚❚");
video.addEventListener("pause", () => $("#c-play").textContent = "▶︎");

document.addEventListener("keydown", (ev) => {
  const tag = (ev.target.tagName || "").toLowerCase();
  if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === "s") { ev.preventDefault(); save(); return; }
  if (tag === "input" || tag === "textarea") return;
  if (tag === "select" && ["ArrowUp", "ArrowDown"].includes(ev.key)) return;
  const k = ev.key;
  const map = {
    ArrowDown: actions.next, ArrowUp: actions.prev, Enter: actions.ok,
    ArrowLeft: () => ev.shiftKey ? (video.currentTime -= 1, S.clipEnd = null) : actions.minus(),
    ArrowRight: () => ev.shiftKey ? (video.currentTime += 1, S.clipEnd = null) : actions.plus(),
    " ": actions.play, r: actions.replay, R: actions.rally, t: actions.here, T: actions.here,
    d: actions.doubt, D: actions.doubt, "?": () => $("#help").classList.toggle("hidden"),
    Escape: () => $("#help").classList.add("hidden"),
    ",": () => { video.pause(); S.clipEnd = null; video.currentTime -= 1 / 30; },
    ".": () => { video.pause(); S.clipEnd = null; video.currentTime += 1 / 30; },
  };
  if (map[k]) { ev.preventDefault(); if (tag === "select") ev.target.blur(); map[k](); }
});
// dopo un clic i pulsanti perdono il fuoco: altrimenti Spazio/Invio li ripremerebbero oltre al comando da tastiera
document.addEventListener("click", (ev) => { const b = ev.target.closest && ev.target.closest("button"); if (b) b.blur(); });
window.addEventListener("beforeunload", (ev) => { if (S.dirty) { ev.preventDefault(); ev.returnValue = ""; } });

// ------------------------------------------------------------------ sincronizzazione dal video
$("#btn-sync").onclick = async () => {
  if (!S.data) return;
  if (!(await confermaTema("Genera file sync", "Stima dei timecode di attacchi e free ball e generazione del file sync nella cartella dello scout. Richiede l'analisi video di DV4 Sync.", "Genera"))) return;
  const btn = $("#btn-sync");
  btn.disabled = true; btn.textContent = "Sincronizzo… 0%";
  let name;
  try { name = (await api("/api/sincronizza", { path: S.path })).chiave; }
  catch (e) { btn.disabled = false; btn.textContent = "Genera sincronizzazione"; return toast(e.message, true); }
  const t = setInterval(async () => {
    const j = (await api("/api/lavori").catch(() => ({})))[name];
    if (!j) return;
    btn.textContent = `Sincronizzo… ${j.avanzamento}%`;
    if (j.stato !== "in corso") {
      clearInterval(t); btn.disabled = false; btn.textContent = "Genera sincronizzazione";
      if (j.stato === "fatto") {
        toast(j.messaggio || "File sync generato");
        await openPath(S.data.salva_in);
      } else toast("Sincronizzazione non riuscita: " + j.messaggio, true);
    }
  }, 1500);
};

// ------------------------------------------------------------------ avvio
$("#btn-elenco").onclick = () => elenco();
$("#rv-cerca").oninput = disegnaElenco;
requestAnimationFrame(tick);
(async () => {
  RV.stagione = await selettoreStagione($("#sel-stagione"), (n) => { RV.stagione = n; elenco(); });
  await openPath(startPath());
})().catch((e) => toast("Errore: " + e.message, true));
