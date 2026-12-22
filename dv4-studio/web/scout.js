"use strict";
/* Rilevazione (manuale DV4 cap. 4): quadro rilevazione, fine azione, formazioni, cambi, time-out,
 * con o senza video. Il motore è in scout-engine.js; qui c'è solo l'interfaccia. */
$("#nav").innerHTML = nav("/scout");
const SKILL = { S: "Battuta", R: "Ricezione", E: "Alzata", A: "Attacco", B: "Muro", D: "Difesa", F: "Free ball" };
const R = { info: null, nome: null, st: null, path: null, dati: null, P: null, dirty: false, tokTimes: [], tokTv: [], tokOra: [], lastTokens: 0, scritto: [], scrittoToccato: false, conv: null };
const video = $("#video");

// ------------------------------------------------------------------ scelta della partita
async function avvio() {
  await Tasti.carica();
  await caricaImpostazioni();
  Tasti.dopoSalva = etichetteVideo;
  etichetteVideo();
  R.info = await api("/api/stagioni");
  const sel = $("#sel-stagione");
  sel.innerHTML = R.info.stagioni.map((n) => `<option>${esc(n)}</option>`).join("") || `<option value="">(nessuna stagione)</option>`;
  const want = store.get("stagione", null);
  if (want && R.info.stagioni.includes(want)) sel.value = want;
  sel.onchange = () => caricaStagione(sel.value);
  if (sel.value) await caricaStagione(sel.value);
  const qs = new URLSearchParams(location.search);
  // incorporata nel Post-scout (sul file corretto, posizionata su una riga): non cambia la partita "ultima aperta"
  // né la sessione della Rilevazione, e non ha la barra di navigazione
  if (qs.get("incorporato")) {
    R.incorporato = { riga: qs.get("riga") === null ? null : Number(qs.get("riga")), t: qs.get("t") === null ? null : Number(qs.get("t")) };
    document.body.classList.add("incorporato");
  }
  if (qs.get("path")) { if (!R.incorporato) history.replaceState(null, "", "/scout"); apriPartita(qs.get("path")); }
  else if (qs.get("nuova")) { history.replaceState(null, "", "/scout"); $("#btn-nuova").click(); }
  else {
    const ultima = store.get("scout.ultima", "");
    if (ultima && (R.elenco || []).some((x) => x.path === ultima)) apriPartita(ultima, true);   // si riprende solo se della stagione scelta
    else location.replace("/");   // nessuna partita aperta nella stagione: l'elenco è la schermata Partite
  }
}
async function caricaStagione(nome) {
  if (!nome) { R.elenco = []; $("#partite").innerHTML = `<div class="empty">Nessuna stagione: creazione in <a href="/squadre" style="color:var(--accent)">Stagioni e squadre</a>.</div>`; return; }
  R.nome = nome; store.set("stagione", nome);
  R.st = await api("/api/stagione?nome=" + encodeURIComponent(nome));
  const L = await api("/api/scout/elenco?stagione=" + encodeURIComponent(nome));
  R.elenco = L;
  $("#partite").innerHTML = L.map((x) => `<div class="item" data-p="${esc(x.path)}"><div><div>${esc(x.titolo)}</div><div class="small">${esc(x.data)} · ${esc(doveFile(x))}</div></div></div>`).join("") ||
    `<div class="empty">Nessuna partita rilevata in questa stagione.</div>`;
  $$("#partite .item").forEach((el) => el.onclick = () => apriPartita(el.dataset.p));
}
/* Un .dvw fuori dalle stagioni: si propone di copiarlo nella stagione scelta (si lavora sulla copia,
 * come per tutte le partite della stagione); aprirlo dov'è resta possibile. */
$("#btn-apri").onclick = async () => {
  const { path } = await api("/api/scegli", { tipo: "dvw" });
  if (!path) return;
  if (/[\\/]dv4-studio[\\/]stagioni[\\/]/i.test(path) || !R.nome) return apriPartita(path);
  dialog(`<h2>File fuori dalla stagione</h2>
    <p class="note"><b>${esc(path.split(/[\\/]/).pop())}</b> non è nella stagione <b>${esc(R.nome)}</b>.
      Importandolo si copia nella cartella delle partite della stagione e si lavora sulla copia: l'originale non si tocca,
      e la partita compare in Partite, Post-scout, Analisi e Montaggi.</p>
    <div class="row-actions"><button id="ap-no">Annulla</button><div class="grow"></div>
      <button id="ap-cosi">Apri senza importare</button><button class="primary" id="ap-imp">Importa nella stagione e apri</button></div>`);
  $("#ap-no").onclick = chiudiDialog;
  $("#ap-cosi").onclick = () => { chiudiDialog(); apriPartita(path); };
  $("#ap-imp").onclick = async () => {
    chiudiDialog();
    try {
      const r = await api("/api/home/importa", { stagione: R.nome, paths: [path] });
      const imp = r.importati[0];
      await caricaStagione(R.nome);
      // combinazioni e basi diverse dalla stagione: si decide prima di aprire (la conversione riscrive la copia importata)
      await new Promise((ok) => tabelleDiverse([imp], R.nome, null, { out: imp, fine: ok }).then((c) => { if (!c) ok(); }, () => ok()));
      await apriPartita(imp);
    } catch (e) { toast(e.message, true); }
  };
};
$("#btn-nuova").onclick = () => {
  if (!R.st) return toast("Nessuna stagione selezionata", true);
  const sq = Object.values(R.st.squadre).sort((a, b) => a.nome.localeCompare(b.nome));
  if (sq.length < 2) return toast("Almeno due squadre richieste nella stagione", true);
  const oggi = new Date();
  const anno = oggi.getMonth() >= 6 ? oggi.getFullYear() : oggi.getFullYear() - 1;
  const opt = sq.map((t) => `<option value="${esc(t.codice)}">${esc(t.nome)} (${esc(t.codice)})</option>`).join("");
  dialog(`<h2>Nuova partita</h2>
    <div class="form" style="grid-template-columns:1fr 1fr">
      <label>Squadra di casa<span class="n-sq"><select id="n-casa">${opt}</select><input type="color" id="n-col-casa" title="Colore della squadra di casa"></span></label>
      <label>Squadra ospite<span class="n-sq"><select id="n-osp">${opt}</select><input type="color" id="n-col-osp" title="Colore della squadra ospite"></span></label>
      <p class="note n-col-nota" id="n-col-nota"></p>
      <label>Data<input type="date" id="n-data" value="${oggi.toISOString().slice(0, 10)}"></label>
      <label>Ora<input type="time" id="n-ora" value="${String(oggi.getHours()).padStart(2, "0")}:00"></label>
      <label>Annata<input type="text" id="n-annata" value="${anno}/${anno + 1}"></label>
      <label>Giornata<input type="text" id="n-giornata"></label>
      <label>Competizione<input type="text" id="n-comp" value="${esc(store.get("scout.comp", ""))}"></label>
      <label>Fase<input type="text" id="n-fase"></label>
    </div>
    <div class="form" style="grid-template-columns:1fr">
      <label>Video<span style="display:flex;gap:8px;align-items:center"><input type="text" id="n-video" placeholder="nessuno: rilevazione live senza video" style="flex:1" readonly><button id="n-vsc">Seleziona…</button><button id="n-vno">Nessuno</button></span></label>
    </div>
    <div class="row-actions"><div class="grow"></div><button onclick="chiudiDialog()">Annulla</button><button class="primary" id="n-ok">Crea e inizia</button></div>`);
  if (sq[1]) $("#n-osp").value = sq[1].codice;
  const aq = sq.find((t) => /aquila/i.test(t.nome));
  if (aq) $("#n-casa").value = aq.codice;
  // colore: proposto quello usato l'ultima volta per la squadra nella stagione
  const colSq = () => { $("#n-col-casa").value = coloreProposto((R.st.squadre[$("#n-casa").value] || {}).colore, "*");
    $("#n-col-osp").value = coloreProposto((R.st.squadre[$("#n-osp").value] || {}).colore, "a"); notaColori(); };
  const notaColori = () => { $("#n-col-nota").textContent = notaColoriSimili($("#n-col-casa").value, $("#n-col-osp").value); };
  $("#n-casa").onchange = colSq; $("#n-osp").onchange = colSq;
  $("#n-col-casa").oninput = notaColori; $("#n-col-osp").oninput = notaColori;
  colSq();
  $("#n-vsc").onclick = async () => { const { path } = await api("/api/scegli", { tipo: "video" }); if (path) $("#n-video").value = path; };
  $("#n-vno").onclick = () => { $("#n-video").value = ""; };
  $("#n-ok").onclick = async () => {
    if ($("#n-casa").value === $("#n-osp").value) return toast("Casa e ospite sono la stessa squadra", true);
    const d = $("#n-data").value.split("-");
    const meta = { data: `${d[2]}/${d[1]}/${d[0]}`, ora: $("#n-ora").value.replace(":", ".") + ".00", annata: $("#n-annata").value.trim(),
      competizione: $("#n-comp").value.trim(), fase: $("#n-fase").value.trim(), giornata: $("#n-giornata").value.trim() };
    store.set("scout.comp", meta.competizione);
    try {
      const colori = { "*": toTcolor($("#n-col-casa").value), a: toTcolor($("#n-col-osp").value) };
      const { path } = await api("/api/scout/nuova", { stagione: R.nome, casa: $("#n-casa").value, ospite: $("#n-osp").value, meta, colori, video: $("#n-video").value });
      R.inApertura = true; chiudiDialog(); await apriPartita(path);
    } catch (e) { toast(e.message, true); R.inApertura = false; }
  };
};

// ------------------------------------------------------------------ apertura
async function apriPartita(path, ripresa = false) {
  try { R.dati = await api("/api/scout/apri?path=" + encodeURIComponent(path)); }
  catch (e) {
    if (ripresa) { store.set("scout.ultima", ""); location.replace("/"); return; }   // la partita di prima non c'è più: si torna alle Partite
    return toast("Apertura non riuscita: " + e.message, true);
  }
  R.path = path;
  if (!R.incorporato) { store.set("scout.ultima", path); store.set("partita.attiva", path); }
  if (!/[\\/]dv4-studio[\\/]stagioni[\\/]/i.test(path))
    toast("File fuori dalle stagioni di SpikeLabs: al primo salvataggio viene creata una copia .bak", false);
  const tab = R.st || {};
  const P = new ScoutEngine.Partita({ squadre: R.dati.squadre, combinazioni: R.dati.combinazioni, chiamate: R.dati.chiamate,
    tabelle: tab.tabelle || {}, default: { skill: "A", type: (tab.opzioni || {}).tipo_default || "H", eval: "+" },
    ...opzioniMotore() });
  P.riprendi(R.dati.righe || []);
  P.videoTime = () => tCodice();
  R.P = P; R.dirty = false; R.nRighe = 0;
  $("#scelta").classList.add("hidden"); $("#rilev").classList.remove("hidden");
  // data per prima: su schermi stretti il titolo si accorcia dalla fine (nomi delle squadre), la data resta
  $("#match-title").textContent = [R.dati.meta.data, `${R.dati.squadre["*"].nome} – ${R.dati.squadre.a.nome}`].filter(Boolean).join(" · ");
  $("#match-title").title = $("#match-title").textContent + " · " + path + " · clic: dati della partita";
  applicaColoriPartita(R.dati.squadre);
  // file aperto e altre versioni della partita: si salva prima di cambiare
  selettoreFile($("#file-ver"), path, async (p) => {
    if (R.dirty) await salva();
    if (/ - corretto\.dvw$/i.test(p)) toast("File corretto aperto: le modifiche vanno in questo file", false);
    apriPartita(p);
  });
  $("#n-home").textContent = R.dati.squadre["*"].nome; $("#n-away").textContent = R.dati.squadre.a.nome;
  $("#cmd-n-home").textContent = R.dati.squadre["*"].nome; $("#cmd-n-away").textContent = R.dati.squadre.a.nome;
  setupVideo();
  render();
  if (!P.inSet && !P.finished) setTimeout(() => formazioni(), 50);
  else prefillServe();
  if (R.incorporato) { posizionaIncorporata(); return; }   // fuoco sull'elenco codici, sul codice scelto
  riprendiSessione();
  $("#input").focus();
}
/* Rilevazione incorporata: video dove era il Post-scout, codice scelto selezionato al centro dell'elenco */
function posizionaIncorporata() {
  const { riga, t } = R.incorporato;
  if (t !== null && !Number.isNaN(t)) R.tRipresa = t;
  if (riga !== null && R.P.rows[riga]) {
    selectRow(riga, true, false); evidenzia(riga); $("#codes").focus();
    // l'elenco si impagina dopo (righe con altezza stimata, video che si carica): si ricentra finché
    // il codice è ancora quello scelto e fuori dalla fascia centrale
    for (const ms of [300, 900, 2000]) setTimeout(() => {
      const el = $(`#codes .r[data-i="${riga}"]`);
      if (R.selRow === riga && el) portaInVista(el);
    }, ms);
  }
}
/* Sessione di lavoro: cambiando pagina (Tabellino, Analisi…) e tornando in Rilevazione si ritrova la partita
 * com'era: posizione del video, testo nel quadro con i suoi timecode, azione in corso. Le righe sono già nel
 * file (salvataggio automatico); qui c'è solo quello che non è ancora un punto. */
function salvaSessione() {
  if (!R.P || !R.path || R.incorporato) return;
  store.set("scout.sessione", { path: R.path, t: R.dati && R.dati.video_ok ? video.currentTime : null,
    val: input.value, tokTimes: R.tokTimes, tokTv: R.tokTv, tokOra: R.tokOra, lastTokens: R.lastTokens, attesaS: R.attesaS, proposta: R.proposta,
    rally: R.P.rally, scritto: R.scritto, serving: R.P.serving, righe: R.P.rows.length });
}
function riprendiSessione() {
  const s = store.get("scout.sessione", null);
  if (!s || s.path !== R.path || s.righe !== R.P.rows.length) return;   // file cambiato nel frattempo: non si rimette niente
  if (s.t !== null && s.t !== undefined) R.tRipresa = s.t;
  if (s.rally && s.rally.length) { R.P.rally = s.rally; R.P.serving = s.serving; }
  if (s.scritto) R.scritto = s.scritto;
  if (s.val) {
    input.value = s.val; R.tokTimes = s.tokTimes || []; R.tokTv = s.tokTv || []; R.tokOra = s.tokOra || []; R.lastTokens = s.lastTokens || 0;
    R.attesaS = !!s.attesaS; R.proposta = s.proposta;
  }
  render();
}
window.addEventListener("pagehide", salvaSessione);
// cambiando pagina dalla barra in alto: prima si salva (niente avviso del browser), poi si va
$("#nav").addEventListener("click", async (e) => {
  const a = e.target.closest("a[href]");
  if (!a || !R.P || !R.dirty) return;
  e.preventDefault();
  const ok = await salva(true);
  if (ok) location.href = a.href;
});
document.addEventListener("visibilitychange", () => { if (document.visibilityState === "hidden") salvaSessione(); });
// "Esci da SpikeLabs" (comune.js): prima si salva la partita aperta
window.primaDiUscire = async () => {
  salvaSessione();
  if (R.P && R.dirty) {
    const ok = await salva(true);
    if (!ok) throw new Error("salvataggio Rilevazione non riuscito");
  }
};
/* Da dove viene il tempo dei codici: dal video aperto, oppure — se si sta registrando
 * dalla telecamera (pagina Video o pulsante qui sotto) — dai secondi passati dall'inizio
 * della registrazione. Così rilevando dal vivo il .dvw esce già sincronizzato col file. */
// la registrazione vale per questa partita se è partita da qui, o se la partita non ha video
function recQui() { return REC.on && (REC.partita === R.path || !(R.dati && R.dati.video)); }
function syncOn() { return recQui() || !!(R.dati && R.dati.video && R.dati.video_ok && $("#sync").checked && video.readyState >= 1); }
// con «Timecode dal video visualizzato» (visione in differita) il tempo è quello del video in diretta mostrato
function tOra() { return recQui() ? (LIVE.tc && liveVisibile() && REC.liveOff !== null ? live.currentTime + (REC.liveOff || 0) : REC.secondi()) : video.currentTime; }
// istante del video per F12: durante la registrazione quello di tOra(), se no il video aperto
function tVideo() { return recQui() ? tOra() : video.currentTime; }
// i tempi nel file sono secondi interi: si tronca come DV4 (2026-11-09), così il codice non cade mai dopo il
// momento premuto e tornando sul codice il video riparte prima dell'azione (nei file di DV4 il colpo cade nel
// secondo scritto o in quello dopo, mai prima)
function tCodice() { return syncOn() ? Math.floor(tOra()) : null; }
function tEsatto() { return syncOn() ? tOra() : null; }     // con i decimali, per l'alzata mezzo secondo prima
function setupVideo() {
  const box = $("#video-box");
  $("#no-video").classList.toggle("hidden", !!R.dati.video);
  if (!R.dati.video) { box.classList.add("hidden"); video.removeAttribute("src"); $("#mode").textContent = "senza video · nessun timecode"; return; }
  box.classList.remove("hidden");
  if (R.dati.video_ok) {
    video.src = "/media?path=" + encodeURIComponent(R.dati.video);
    $("#mode").textContent = "con video · timecode dal video";
    video.addEventListener("loadedmetadata", () => {
      const lastT = [...R.P.rows].reverse().find((r) => r.f[12] !== "" && r.f[12] !== undefined);
      if (R.tRipresa !== undefined) { video.currentTime = R.tRipresa; R.tRipresa = undefined; }   // dove eri prima di cambiare pagina
      else if (lastT) video.currentTime = Number(lastT.f[12]);
    }, { once: true });
  } else if (!R.dati.video_conversione) {
    // il file indicato nel .dvw non c'è su questo PC (es. scout fatto su un altro computer)
    box.classList.add("hidden"); video.removeAttribute("src"); $("#no-video").classList.remove("hidden");
    $("#nv-msg").textContent = "Video indicato nello scout non trovato su questo PC: " + R.dati.video;
    $("#mode").textContent = "video non trovato · rilevazione senza timecode";
    $("#mode").title = R.dati.video;
  } else {
    $("#mode").textContent = "video da convertire";
    video.removeAttribute("src");
    if (R.dati.video_conversione) {
      toast("Formato video non riproducibile: conversione in corso (circa 2-10 minuti)");
      api("/api/converti-file", { path: R.dati.video }).then((r) => { R.conv = r.chiave; pollConv(); });
    }
  }
}
/* ------------------------------------------------------------------ dimensione del video
 * altezza in % dell'altezza della finestra (si trascina anche la maniglia sotto il video),
 * "largo" nasconde tabellone/campo ed elenco codici e dà al video tutta la larghezza. */
const LARGO = ["normale", "senza campo", "solo video"];
const VID = { h: store.get("scout.videoH2", 100), largo: store.get("scout.videoLargo", 0), salto: store.get("scout.videoSalto2", 2) };
function applicaVideo() {
  // video pieno (2026-11-11): 100 = il video prende tutta l'altezza libera sopra quadro e azione in corso
  VID.h = Math.max(18, Math.min(100, Math.round(VID.h)));
  if (VID.h > 94) VID.h = 100;
  VID.largo = (VID.largo + 3) % 3;
  document.documentElement.style.setProperty("--vh", VID.h + "vh");
  $("#rilev").classList.toggle("vpieno", VID.h === 100);
  for (const id of ["#v-size", "#live-size"]) $(id).textContent = VID.h === 100 ? "pieno" : VID.h + "%";
  $("#rilev").classList.toggle("vwide1", VID.largo === 1);
  $("#rilev").classList.toggle("vwide2", VID.largo === 2);
  for (const id of ["#v-wide", "#live-wide"]) {      // stessi comandi per il video e per la diretta
    $(id).classList.toggle("on", VID.largo > 0);
    $(id).title = `Larghezza del video: ${LARGO[VID.largo]} → ${LARGO[(VID.largo + 1) % 3]}. ` +
      "Livello 1 nasconde tabellone e campo, livello 2 anche l'elenco codici. Anche doppio clic sul video.";
  }
  store.set("scout.videoH2", VID.h); store.set("scout.videoLargo", VID.largo);
}
/* ---------------------------------------------------------------- spostarsi nel video
 * salto piccolo (regolabile, predefinito 2 s) e salto grande (10 s), avanti/indietro veloce
 * tenendo premuto il tasto, rotellina sul video, salto allo scambio (battuta) prima o dopo. */
function salta(d) { if (!R.dati || !R.dati.video_ok) return; video.currentTime = Math.max(0, Math.min(video.duration || 1e9, video.currentTime + d)); mostraTempo(); }
function mostraTempo() { $("#v-tempo").textContent = fmtT(video.currentTime); }
video.addEventListener("timeupdate", mostraTempo);
function cambiaSalto(v) {
  VID.salto = Math.max(1, Math.min(60, Math.round(Number(v) || 2)));
  $("#v-salto").value = VID.salto; store.set("scout.videoSalto2", VID.salto);
  if (typeof etichetteVideo === "function") etichetteVideo();
}
/* avanti veloce: il video va a 4x finché si tiene premuto. Indietro veloce: torna a scatti. */
const FF = { t: null, rate: 1 };
function veloce(verso) {
  if (!R.dati || !R.dati.video_ok || FF.t) return;
  if (verso > 0) { FF.rate = video.playbackRate; video.playbackRate = 4; video.play().catch(() => {}); FF.t = "avanti"; }
  else { FF.t = setInterval(() => salta(-0.6), 100); video.pause(); }
}
function fermaVeloce() {
  if (!FF.t) return;
  if (FF.t === "avanti") video.playbackRate = FF.rate || 1; else clearInterval(FF.t);
  FF.t = null;
}
document.addEventListener("keyup", fermaVeloce);
window.addEventListener("blur", fermaVeloce);
/* rotellina sul video: un giro = 1 s (10 s con Shift) */
$("#video-box").addEventListener("wheel", (e) => {
  if (!R.dati || !R.dati.video_ok) return;
  e.preventDefault();
  salta((e.deltaY > 0 ? -1 : 1) * (e.shiftKey ? 10 : 1));
}, { passive: false });
/* battuta dello scambio prima / dopo, dai tempi già scritti nelle righe */
function scambio(verso) {
  if (!R.dati || !R.dati.video_ok || !R.P) return;
  const t = video.currentTime;
  const tempi = R.P.rows.filter((r) => /^[*a]\d\dS/.test(r.code) && r.f[12] !== "" && r.f[12] !== undefined)
    .map((r) => Number(r.f[12])).sort((a, b) => a - b);
  const next = verso > 0 ? tempi.find((x) => x > t + 0.5) : [...tempi].reverse().find((x) => x < t - 1.5);
  if (next === undefined) return toast(verso > 0 ? "Ultima battuta con timecode" : "Prima battuta con timecode");
  video.currentTime = Math.max(0, next - 2); mostraTempo();
}
function videoAlto(d) {
  // da "pieno" il primo − parte dall'altezza attuale del video
  if (VID.h === 100) {
    if (d > 0) return;                                     // già pieno: + non fa niente
    const vb = $("#video-box"), el = vb.classList.contains("hidden") || vb.classList.contains("coperto") ? $("#live") : video;
    VID.h = Math.round(el.offsetHeight / innerHeight * 100);   // offsetHeight: senza lo zoom
  }
  VID.h += d; applicaVideo();
}
function videoLargo(v) { VID.largo = v === undefined ? VID.largo + 1 : Number(v); applicaVideo(); }
$("#v-piu").onclick = () => videoAlto(6);
$("#v-min").onclick = () => videoAlto(-6);
$("#v-wide").onclick = () => videoLargo();
$("#v-size").onclick = () => { VID.h = 100; applicaVideo(); };   // clic sulla percentuale = video pieno
$("#v-size").style.cursor = "pointer";
// diretta (2026-12-06, l'utente su un 15 pollici: "il video in diretta non si vede completamente e non mi hai mai
// dato possibilità di zoomare"): stessi − / + / pieno / ⤢ del video
$("#live-piu").onclick = () => videoAlto(6);
$("#live-min").onclick = () => videoAlto(-6);
$("#live-wide").onclick = () => videoLargo();
$("#live-size").onclick = () => { VID.h = 100; applicaVideo(); };
$("#live-size").title = "Clic: video pieno";
/* ------------------------------------------------------------------ zoom del video e della diretta
 * ingrandimento digitale: pulsante 1× → 1,5× → 2× → 3×, Ctrl+rotellina attorno al puntatore (fino a 4×),
 * trascinare per spostarsi. Il video ingrandito resta dentro il suo riquadro. */
function zoomabile(el, btn) {
  const Z = { s: 1, x: 0, y: 0 };
  const applica = () => {
    if (Z.s <= 1.001) { Z.s = 1; Z.x = 0; Z.y = 0; }
    const mx = (Z.s - 1) * el.offsetWidth / 2, my = (Z.s - 1) * el.offsetHeight / 2;
    Z.x = Math.max(-mx, Math.min(mx, Z.x)); Z.y = Math.max(-my, Math.min(my, Z.y));
    el.style.transform = Z.s === 1 ? "" : `translate(${Z.x}px, ${Z.y}px) scale(${Z.s})`;
    el.classList.toggle("zoom", Z.s > 1);
    btn.textContent = "🔍 " + String(+Z.s.toFixed(2)).replace(".", ",") + "×";
    btn.classList.toggle("on", Z.s > 1);
  };
  const porta = (s, cx, cy) => {                       // il punto sotto il puntatore resta fermo
    const ns = Math.max(1, Math.min(4, s)), k = ns / Z.s;
    if (cx !== undefined) {
      const r = el.getBoundingClientRect(), ox = r.left + r.width / 2, oy = r.top + r.height / 2;
      Z.x += (cx - ox) * (1 - k); Z.y += (cy - oy) * (1 - k);
    } else { Z.x *= k; Z.y *= k; }
    Z.s = ns; applica();
  };
  btn.onclick = () => porta([1.5, 2, 3].find((v) => v > Z.s + 0.01) || 1);
  el.addEventListener("wheel", (e) => {
    if (!e.ctrlKey) return;                             // senza Ctrl la rotellina resta quella di sempre
    e.preventDefault(); e.stopPropagation();
    porta(Z.s * (e.deltaY < 0 ? 1.15 : 1 / 1.15), e.clientX, e.clientY);
  }, { passive: false });
  let tr = null;
  el.addEventListener("pointerdown", (e) => {
    if (Z.s === 1 || e.button !== 0) return;
    e.preventDefault(); el.setPointerCapture(e.pointerId);
    tr = { x: e.clientX, y: e.clientY }; el.classList.add("trascina");
  });
  el.addEventListener("pointermove", (e) => {
    if (!tr) return;
    Z.x += e.clientX - tr.x; Z.y += e.clientY - tr.y; tr = { x: e.clientX, y: e.clientY }; applica();
  });
  const fine = () => { tr = null; el.classList.remove("trascina"); };
  el.addEventListener("pointerup", fine); el.addEventListener("pointercancel", fine);
  new ResizeObserver(() => { if (Z.s > 1) applica(); }).observe(el);
  return { reset: () => porta(1) };
}
const ZOOM_VIDEO = zoomabile(video, $("#v-zoom"));
/* audio del video: preferenza di questo PC (localStorage scout.videoMuto), vale per tutte le partite */
function applicaMuto() {
  video.muted = !!store.get("scout.videoMuto", false);
  $("#v-muto").textContent = video.muted ? "🔇" : "🔊";
  $("#v-muto").classList.toggle("on", video.muted);
  $("#v-muto").title = video.muted ? "Audio del video: disattivato · clic per attivare" : "Audio del video: attivo · clic per disattivare";
}
function videoMuto() { store.set("scout.videoMuto", !video.muted); applicaMuto(); }
$("#v-muto").onclick = () => videoMuto();
video.addEventListener("volumechange", () => { if (video.muted !== !!store.get("scout.videoMuto", false)) { store.set("scout.videoMuto", video.muted); applicaMuto(); } });
applicaMuto();
video.ondblclick = () => videoLargo();
$("#v-salto").onchange = () => cambiaSalto($("#v-salto").value);
$("#vgrip").onpointerdown = (e) => {                     // trascina per cambiare l'altezza
  e.preventDefault(); $("#vgrip").setPointerCapture(e.pointerId);
  if (VID.h === 100) VID.h = Math.round(video.offsetHeight / innerHeight * 100);
  const y0 = e.clientY, h0 = VID.h;
  const mv = (ev) => { VID.h = h0 + 100 * (ev.clientY - y0) / window.innerHeight; applicaVideo(); };
  const up = () => { $("#vgrip").removeEventListener("pointermove", mv); $("#vgrip").removeEventListener("pointerup", up); };
  $("#vgrip").addEventListener("pointermove", mv); $("#vgrip").addEventListener("pointerup", up);
};
applicaVideo();
cambiaSalto(VID.salto);

function pollConv() {
  const t = setInterval(async () => {
    const j = (await api("/api/lavori").catch(() => ({})))[R.conv];
    if (!j) return;
    $("#mode").textContent = `conversione del video ${j.avanzamento ? j.avanzamento + "%" : (j.messaggio || "")}`;
    if (j.stato !== "in corso") { clearInterval(t); if (j.stato === "fatto") { R.dati.video_ok = true; setupVideo(); toast("Video pronto"); } else toast(j.messaggio, true); }
  }, 2000);
}

// ------------------------------------------------------------------ lati del campo
/* Quale squadra sta a sinistra (richiesta dell'utente: "se una squadra si trova dall'altro lato
 * il campo si inverte"). Come da regolamento si cambia campo a ogni set e, nel quinto, quando una
 * squadra arriva a 8. "Gira il campo" cambia il lato di partenza: vale per questa partita, su
 * questo PC. In basso nella finestra di modifica c'è la squadra di sinistra. */
const altra = (t) => (t === "*" ? "a" : "*");
function latiChiave() { return "scout.lati." + (R.path || "nuova"); }
/* set e punti: di partenza quelli in corso; la finestra di modifica passa quelli del codice */
function lato(l, set, punti) {
  const P = R.P;
  if (set === undefined && P) { set = P.finished ? 0 : P.set; punti = P.score; }
  let sx = store.get(latiChiave(), "*");
  if (set && set % 2 === 0) sx = altra(sx);
  if (set === 5 && punti && Math.max(punti["*"], punti.a) >= 8) sx = altra(sx);
  return l === "sx" ? sx : altra(sx);
}
/* set e punteggio al momento della riga i (il punteggio dall'ultima riga di punto prima) */
function momentoRiga(i) {
  const rows = R.P.rows, set = Number(rows[i] && rows[i].f[8]) || R.P.set;
  for (let k = i - 1; k >= 0; k--) {
    const m = /^[*a]p(\d+):(\d+)/.exec(rows[k].code);
    if (Number(rows[k].f[8]) !== set) break;
    if (m) return { set, punti: { "*": Number(m[1]), a: Number(m[2]) } };
  }
  return { set, punti: { "*": 0, a: 0 } };
}
/* tabellino della partita aperta, in una finestra sopra la rilevazione (la pagina Tabellino incorporata):
 * prima si salva, così i numeri comprendono l'ultimo punto */
async function tabellino() {
  if (!R.path) return;
  if (R.dirty) await salva(true);
  $("#tab-frame").src = "/tabellino?incorporato=1&path=" + encodeURIComponent(R.path);
  $("#tab-dlg").classList.remove("hidden");
  $("#tab-frame").focus();
}
function chiudiTabellino() { $("#tab-dlg").classList.add("hidden"); $("#tab-frame").src = "about:blank"; input.focus(); }
$("#tab-chiudi").onclick = chiudiTabellino;
$("#tab-stampa").onclick = () => { const w = $("#tab-frame").contentWindow; w.focus(); w.print(); };
window.addEventListener("message", (e) => { if (e.data === "chiudi-tabellino") chiudiTabellino(); });
document.addEventListener("keydown", (e) => { if (e.key === "Escape" && !$("#tab-dlg").classList.contains("hidden")) { e.preventDefault(); e.stopPropagation(); chiudiTabellino(); } }, true);
/* orientamento del campo (di questo PC): orizzontale = squadra di sinistra a sinistra; verticale = il campo
 * ruotato di 90° in senso antiorario, squadra di sinistra in basso, rete orizzontale */
function campoVerticale() {
  store.set("scout.campoVerticale", !store.get("scout.campoVerticale", false));
  render();
}
/* punteggi finali dei set chiusi: l'ultima riga di punto prima di ogni fine set (**Nset) */
function parziali(rows) {
  const out = [];
  let ult = null;
  for (const r of rows) {
    const m = /^[*a]p(\d+):(\d+)/.exec(r.code);
    if (m) ult = { "*": Number(m[1]), a: Number(m[2]) };
    else if (/^\*\*\dset/.test(r.code) && ult) { out.push(ult); ult = null; }
  }
  return out;
}
function giraCampo() {
  store.set(latiChiave(), altra(store.get(latiChiave(), "*")));
  render();
  const n = (t) => R.dati.squadre[t].nome;
  toast(store.get("scout.campoVerticale", false) ? `In basso ${n(lato("sx"))}, in alto ${n(lato("dx"))}` : `A sinistra ${n(lato("sx"))}, a destra ${n(lato("dx"))}`);
  if (typeof giraModifica === "function") giraModifica();
}

// ------------------------------------------------------------------ disegno
function nomeG(team, n) {
  const g = (R.dati.squadre[team].giocatori || []).find((x) => x.numero === n);
  return g ? g.cognome : "";
}
function render() {
  const P = R.P;
  pulsantiPunto();
  $("#s-home").textContent = P.score["*"]; $("#s-away").textContent = P.score.a;
  // set vinti e parziali, nell'ordine dei lati (sinistra – destra) come il tabellone
  const sx = lato("sx"), dx = altra(sx);
  $("#sw-l").textContent = P.setsWon[sx]; $("#sw-r").textContent = P.setsWon[dx];
  $("#c-home").textContent = P.subs["*"]; $("#c-away").textContent = P.subs.a;
  $("#t-home").textContent = P.timeouts["*"]; $("#t-away").textContent = P.timeouts.a;
  $("#set-n").textContent = P.finished ? "Finale" : `Set ${P.set} in corso`;
  $("#srv-home").classList.toggle("on", !P.finished && P.serving === "*");
  $("#srv-away").classList.toggle("on", !P.finished && P.serving === "a");
  $("#parziali").innerHTML = parziali(P.rows).map((p, i) => {
    const l = p[sx], r = p[dx], cls = (a, b) => (a > b ? "v" : "");
    return `<span class="parz" title="Set ${i + 1}"><i>${i + 1}</i><b class="${cls(l, r)}">${l}</b>–<b class="${cls(r, l)}">${r}</b></span>`;
  }).join("");
  // campo: ogni squadra sta dal suo lato (cambia a ogni set, o con "Gira il campo"); rete al centro
  const pos = {
    sx: { 4: [75, 18], 3: [75, 50], 2: [75, 82], 5: [25, 18], 6: [25, 50], 1: [25, 82] },
    dx: { 2: [25, 18], 3: [25, 50], 4: [25, 82], 1: [75, 18], 6: [75, 50], 5: [75, 82] },
  };
  // verticale = orizzontale ruotato di 90° in senso antiorario: (x, y) -> (y, 100 - x), sinistra in basso
  const vert = store.get("scout.campoVerticale", false);
  const xy = (x, y) => (vert ? `left:${y}%;top:${100 - x}%` : `left:${x}%;top:${y}%`);
  let html = "";
  for (const l of vert ? ["dx", "sx"] : ["sx", "dx"]) {
    const team = lato(l), cls = team === "*" ? "home" : "away";
    const l3 = l === "sx" ? 66 : 34;
    html += `<div class="half"><div class="line3" style="${vert ? `top:${100 - l3}%` : `left:${l3}%`}"></div>`;
    (P.lineup[team] || []).forEach((n, i) => {
      if (!n && n !== 0) return;
      const [x, y] = pos[l][i + 1];
      html += `<div class="p ${cls} ${P.setter[team] === n ? "setter" : ""}" style="${xy(x, y)}" title="P${i + 1}">${n}<small>${esc(nomeG(team, n))}</small></div>`;
    });
    if (P.serving === team) html += `<div class="ball" style="${xy(l === "sx" ? (vert ? -3 : -6) : vert ? 103 : 106, pos[l][1][1])}">🏐</div>`;
    const lib = P.liberi(team);
    if (lib.length) html += `<div class="lib" style="${vert ? (l === "sx" ? "bottom:4px;left:6px" : "top:4px;left:6px") : l === "sx" ? "left:4px" : "right:4px"}">Libero ${lib.join(", ")}</div>`;
    html += `</div>`;
  }
  $("#court").innerHTML = html;
  $("#court").classList.toggle("vert", vert);
  $("#b-vert").textContent = vert ? "Campo orizzontale" : "Campo verticale";
  $("#cmd-sq").classList.toggle("girato", lato("sx") === "a");   // le colonne delle squadre seguono i lati
  $(".board").classList.toggle("girato", lato("sx") === "a");   // il tabellone segue i lati
  // azione in corso
  $("#rally").innerHTML = P.rally.map((c, i) => `<span class="ch" data-i="${i}" title="Clic per rimuovere">${esc(c.call ? c.combo : ScoutEngine.toString({ ...c, type: c.type || "~", player: c.player ?? 0 }).replace(/~+$/, ""))}</span>`).join("") || `<span class="small">—</span>`;
  // togliendo un codice a mano il testo scritto non corrisponde più: all'annulla si ricompone dai codici
  $$("#rally .ch").forEach((el) => el.onclick = () => { P.rally.splice(Number(el.dataset.i), 1); R.scrittoToccato = true; render(); $("#input").focus(); });
  renderCodes();
  $("#save-state").textContent = R.dirty ? "da salvare" : "salvato";
  $("#save-state").classList.toggle("dirty", R.dirty);
  panchinaInvia();
  overlayInvia();
}
function descr(code) {
  const m = /^([*a])(\d\d)([SREABDF])(.)(.)/.exec(code);
  if (!m) return "";
  const n = parseInt(m[2], 10);
  return `${SKILL[m[3]] || ""} ${n} ${nomeG(m[1], n)}`;
}

/* ------------------------------------------------------------------ elenco codici
 * Come il Quadro Elenco Codici di DataVolley (manuale 4.5): il codice normalizzato non si
 * legge tutto attaccato (*04AT#X5~45BH2), quindi si spezza in colonne — codice, combinazione,
 * zone con la freccia, caratteristiche estese — e le informazioni in più (fase, set,
 * posizione dei palleggiatori, orario) si accendono con il pulsante, come fa DV4. */
const COL_INFO = { on: store.get("scout.codiciInfo", false) };
const EVAL_CLS = { "#": "ev-top", "+": "ev-piu", "!": "ev-med", "-": "ev-men", "/": "ev-bad", "=": "ev-bad" };

function cellaZone(c) {
  if (!c.start && !c.end) return "";
  const a = c.start || "·", b = c.end || "·";
  return `${esc(a)}<i>→</i>${esc(b)}${c.sub ? `<u>${esc(c.sub)}</u>` : ""}`;
}
function cellaEsteso(c) {
  return [c.ext, c.players, c.special, c.custom].filter(Boolean).map(esc).join(" ");
}
function rigaCodice(r, c) {
  const nome = nomeG(c.team, c.player);
  const base = `${c.team}${String(c.player).padStart(2, "0")}${c.skill}${c.type || ""}`;
  const ev = c.eval || "";
  return `<span class="cod">${esc(base)}<b class="${EVAL_CLS[ev] || ""}">${esc(ev)}</b></span>`
    + `<span class="cmb">${esc(c.combo || "")}${c.target ? `<i>${esc(c.target)}</i>` : ""}</span>`
    + `<span class="zon">${cellaZone(c)}</span>`
    + (COL_INFO.on ? `<span class="est">${cellaEsteso(c)}</span>`
      + `<span class="fas">${esc(r.f[1] || "")} ${esc(r.f[2] || "")}</span>`
      + `<span class="rot">${esc(r.f[9] || "")}<i>/</i>${esc(r.f[10] || "")}</span>` : "")
    + `<span class="nom">${esc(nome)}</span>`;
}
/* errori che si riconoscono dal codice e dalla formazione scritta nella riga (campi 14-19 casa, 20-25 ospite
 * = P1..P6): richiesta dell'utente, segnati in rosso nell'elenco. Misurate sulle partite vere: 29 casi su
 * 10.154 codici, tutti da controllare davvero. Torna il motivo, o "". */
function anomalia(r) {
  const m = /^([*a])(\d\d)([SREABDF])/.exec(r.code);
  if (!m || r.code.includes("$$&")) return "";
  const t = m[1], n = parseInt(m[2], 10), sk = m[3];
  if (n === 0) return "";
  const rosa = (R.dati.squadre[t] || {}).giocatori || [];
  const g = rosa.find((x) => x.numero === n);
  if (rosa.length && !g) return `Il ${n} non è nella rosa`;
  const lib = !!(g && g.libero);
  const base = t === "*" ? 14 : 20;
  const lu = [0, 1, 2, 3, 4, 5].map((k) => parseInt(r.f[base + k], 10) || 0);
  if (!lu.some(Boolean)) return "";
  const i = lu.indexOf(n), dietro = i >= 0 && [0, 4, 5].includes(i);   // P1, P5, P6
  if (!lib && i < 0) return `Il ${n} non è in campo`;
  if (sk === "B" && (lib || dietro)) return lib ? "Muro del libero" : `Muro di un giocatore di seconda linea (P${i + 1})`;
  if (sk === "A") {
    const z = r.code[9];
    if (lib) return "Attacco del libero";
    if (dietro && "432".includes(z)) return `Attacco da zona ${z} di un giocatore di seconda linea (P${i + 1})`;
  }
  if (sk === "S") {
    if (lib) return "Battuta del libero";
    if (lu[0] !== n) return `Battuta del ${n} con il ${lu[0]} in P1`;
  }
  return "";
}
/* controlli sullo scambio intero, presi dalla "Verifica dati" di DV4 (messaggi trovati nel suo log su questo PC:
 * "Errata sequenza: [Battuta] [Ricezione]", "ad Attacco/ deve seguire un Muro# sq opposta", "Errata progressione
 * Punteggio", "Battuta non trovata!", più la congruenza del punto del manuale). Misurati sulle 13 partite vere:
 * 2 casi, tutti e due errori veri. Torna {indice di riga: motivo}. */
function erroriSequenza(rows) {
  const out = new Map(), prec = {}, tabEff = effettiTabella(IMP.effettiCollegati);
  let azione = [];
  const tocco = (c) => /^([*a])(\d\d|\$\$&)([SREABDF]?)(.)(.)/.exec(c);
  rows.forEach((r, i) => {
    const c = r.code;
    const m = /^([*a])\d\d[SREABDF]/.test(c) || /^[*a]\$\$&/.test(c) ? tocco(c) : null;
    if (m) { azione.push({ i, t: m[1], sk: m[3] || "&", v: c.includes("$$&") ? c[5] : m[5] }); return; }
    const p = /^([*a])p(\d+):(\d+)/.exec(c);
    if (p) {
      const s = r.f[8], h = +p[2], a = +p[3], [ph, pa] = prec[s] || [0, 0], vinc = p[1];
      if (!((vinc === "*" && h === ph + 1 && a === pa) || (vinc === "a" && h === ph && a === pa + 1))) out.set(i, `Punteggio non consecutivo: prima ${ph}-${pa}`);
      prec[s] = [h, a];
      const cs = azione.filter((x) => x.sk !== "&");
      if (cs.length && !cs.some((x) => x.sk === "S")) out.set(i, "Scambio senza battuta");
      cs.forEach((x, k) => {
        const n = cs[k + 1];
        if (x.sk === "S" && !"#=".includes(x.v) && !(n && n.sk === "R" && n.t !== x.t)) out.set(x.i, "Dopo la battuta manca la ricezione dell'altra squadra");
        if (x.sk === "A" && x.v === "/" && !(n && n.sk === "B" && n.v === "#" && n.t !== x.t)) out.set(x.i, "Attacco murato: manca il muro # dell'altra squadra");
        else if (n && n.t !== x.t && n.i === x.i + 1) {
          const cp = EFFETTI_COPPIE.find(([, a, b]) => a === x.sk && b === n.sk);
          if (cp && !effettoAmmesso(tabEff, cp[0], x.v, n.v) && !out.has(n.i))
            out.set(n.i, `Effetto non consentito: ${x.sk}${x.v} seguito da ${n.sk}${n.v} (consentite: ${[...tabEff[cp[0]][x.v]].map((e) => n.sk + e).join(" ")})`);
        }
        if (x.sk === "E" && n && n.sk === "A" && n.t === x.t && rows[n.i].code.slice(6, 8) === "PR") out.set(x.i, "Alzata prima di un PR: il PR non ha alzata");
      });
      // il punto deve andare a chi ha fatto l'ultimo codice decisivo (# di battuta, attacco o muro), o all'altra squadra se è un errore
      const dec = azione.filter((x) => (x.v === "#" && "SAB&".includes(x.sk)) || x.v === "=" || (x.v === "/" && "AB".includes(x.sk)));
      if (dec.length) {
        const x = dec[dec.length - 1], chi = x.v === "#" ? x.t : x.t === "*" ? "a" : "*";
        if (chi !== vinc && !out.has(i)) out.set(i, `Punto alla squadra sbagliata: l'ultimo codice decisivo è ${rows[x.i].code.slice(0, 6)}`);
      }
      azione = [];
      return;
    }
    if (/^\*\*|>LUp$/.test(c)) azione = [];
  });
  return out;
}
/* Ricerca codice come in DataVolley (Quadro Elenco Codici, manuale 4.5 e 9.6.1): una casella per ogni posizione
 * del codice normalizzato, vuota = qualsiasi. R.cercaP[k] è il carattere cercato nella posizione k. */
R.cercaP = new Array(15).fill("");
/* ricerca avanzata (come i filtri di Montaggi e Analisi): per ogni filtro un insieme di valori; dentro un filtro
 * basta uno dei valori (o), fra filtri diversi devono valere tutti (e). Si somma alla ricerca a caselle. */
R.avanz = {};
const avanzAttiva = () => Object.values(R.avanz).some((s) => s && s.size);
R.regole = { regole: [], modo: "e" };                     // regole sui codici (regole.js)
const cercaAttiva = () => R.cercaP.some(Boolean) || avanzAttiva() || Regole.attive(R.regole).length > 0;
/* per le regole: ogni riga di codice conosce il suo scambio (codici in ordine) e la sua posizione */
function contestoRighe() {
  const rows = R.P.rows, L = [], pos = [];
  let cur = [];
  rows.forEach((r, i) => {
    if (/^[*a]\d\d[SREABDF]/.test(r.code)) { pos[i] = cur.length; L[i] = cur; cur.push(r.code); }
    else if (/^[*a]p\d|^\*\*|>LUp$/.test(r.code)) cur = [];
  });
  R.ctx = { L, pos };
}
// il valore di un codice per ogni filtro avanzato
const AV_VALORE = {
  squadra: (r) => r.code[0], fond: (r) => r.code[3], val: (r) => r.code[5], tipo: (r) => r.code[4],
  giocatore: (r) => r.code.slice(0, 3), comb: (r) => (r.code.slice(6, 8) || "").replace(/~/g, ""),
  partenza: (r) => (r.code[9] || "").replace("~", ""), arrivo: (r) => (r.code[10] || "").replace("~", ""),
  est: (r) => (r.code[12] || "").replace("~", ""), set: (r) => String(r.f[8] || ""),
  rot: (r) => String(r.f[r.code[0] === "*" ? 9 : 10] || "").trim(),
};
function corrisponde(r, i) {
  if (!/^[*a]\d\d[SREABDF]/.test(r.code)) return false;
  if (i !== undefined && R.ctx && R.ctx.L[i] && !Regole.filtro(R.regole, R.ctx.L[i], R.ctx.pos[i])) return false;
  if (!R.cercaP.every((ch, k) => !ch || (k === 0 ? r.code[0] === ch : (r.code[k] || "~").toUpperCase() === ch))) return false;
  return Object.entries(R.avanz).every(([k, s]) => !s || !s.size || s.has(AV_VALORE[k](r)));
}
// i codici su cui ci si muove con le frecce: tutti, o solo quelli trovati se c'è una ricerca
/* "Mostra nella partita" (richiesta dell'utente 2026-10-18: dal codice trovato alla sua posizione): la ricerca resta,
 * ma l'elenco torna completo con i trovati evidenziati; R.vistaPartita si azzera quando cambia la ricerca */
R.vistaPartita = false;
const filtroElenco = () => cercaAttiva() && !R.vistaPartita;
function navigabile(i) { const r = R.P.rows[i]; return isCodeRow(r) && (!filtroElenco() || corrisponde(r, i)); }
function vaiPosizione() {
  if (!R.P || !cercaAttiva()) return toast("Nessuna ricerca attiva");
  if (R.vistaPartita) {
    R.vistaPartita = false; renderCodes();
    if (R.selRow !== null && corrisponde(R.P.rows[R.selRow], R.selRow)) evidenzia(R.selRow);
    return;
  }
  if (R.selRow === null) return toast("Selezionare un codice fra i trovati", true);
  const k = R.selRow;
  R.vistaPartita = true; renderCodes(); selectRow(k, false, false); evidenzia(k);
  $("#codes").focus({ preventScroll: true });
}
/* firma di tutto ciò che l'elenco mostra (righe, selezione, colonne ⓘ, ricerca, rose): durante uno scambio i codici
 * vanno nel quadro dell'azione e le righe non cambiano, ma render() arriva a ogni codice. Firma uguale = elenco già
 * giusto: 0,3 ms invece di ~30 ms (1.675 righe) */
function firmaCodici() {
  return [R.P.rows.map((r) => r.f.join("\t")).join("\n"), R.selRow, R.nRighe, COL_INFO.on, R.vistaPartita,
    JSON.stringify([R.cercaP, R.regole, R.avanz], (k, v) => (v instanceof Set ? [...v] : v)), JSON.stringify(R.dati.squadre)].join("\u0001");
}
function renderCodes() {
  const rows = R.P.rows;
  if (firmaCodici() === R.firmaCodici && $("#codes").childElementCount) {
    if (R.selRow === null) $("#codes").scrollTop = $("#codes").scrollHeight;
    return;
  }
  /* righe nuove (punto, cambio, time-out…): l'elenco va in fondo e la selezione vecchia si toglie,
   * se no restava ferma sul codice cliccato prima e anche F12 finiva su quello. Con Ins il codice
   * inserito viene selezionato subito dopo (selectRow), quindi resta visibile. */
  const cresciute = rows.length > (R.nRighe || 0);
  R.nRighe = rows.length;
  if (cresciute) R.selRow = null;
  // con una ricerca: solo i codici trovati; se no tutta la partita (prima solo le ultime 600 righe: in una
  // partita lunga il primo set non si raggiungeva, segnalato dall'utente il 2026-10-18)
  const tutte = rows.map((r, i) => i);
  contestoRighe();
  /* il codice selezionato resta dov'era dopo il ridisegno (modifica, F12, Ins…): prima l'elenco si ridisegnava e
   * saltava altrove, e l'utente perdeva il filo (2026-10-18). Si misura la sua distanza dalla cima prima e la si
   * rimette dopo. Con una ricerca il codice modificato resta nell'elenco anche se non corrisponde più ("fuori"). */
  const box0 = $("#codes"), elSel = R.selRow !== null ? box0.querySelector(`.r[data-i="${R.selRow}"]`) : null;
  const ancora = elSel ? elSel.getBoundingClientRect().top - box0.getBoundingClientRect().top : null;
  const fuori = (i) => filtroElenco() && i === R.selRow && isCodeRow(rows[i]) && !corrisponde(rows[i], i);
  const idx = filtroElenco() ? tutte.filter((i) => corrisponde(rows[i], i) || fuori(i)) : tutte;
  const trovato = cercaAttiva() && R.vistaPartita ? (i) => corrisponde(rows[i], i) : () => false;
  const bv = $("#cerca-vai");
  if (bv) {
    bv.classList.toggle("hidden", !cercaAttiva());
    bv.textContent = R.vistaPartita ? "↩ Trovati" : "↦ Posizione";
    bv.title = R.vistaPartita ? "Torna all'elenco dei soli codici trovati (Ctrl+G)" : "Elenco completo, centrato sul codice selezionato; i trovati restano evidenziati (Ctrl+G)";
  }
  const visibile = new Set(idx);
  descriviRicerca(filtroElenco() || !cercaAttiva() ? idx.length : tutte.filter((i) => corrisponde(rows[i], i)).length);
  const seq = erroriSequenza(rows);
  const errA = rows.map((r, i) => seq.get(i) || anomalia(r));
  const errore = (i) => errA[i];
  const errori = rows.reduce((s, r, i) => s + (errore(i) ? 1 : 0), 0);
  // giocatore 00 (difese e coperture automatiche, o codici senza numero): da assegnare, in arancione
  const da00 = (i) => /^[*a]00[SREABDF]/.test(rows[i].code) && !errore(i);
  const n00 = rows.reduce((s, r, i) => s + (da00(i) ? 1 : 0), 0);
  $("#n-rows").innerHTML = `${rows.length} righe` + (errori ? ` · <b class="n-err">${errori} da controllare</b>` : "")
    + (n00 ? ` · <b class="n-00">${n00} da assegnare (00)</b>` : "");
  $("#codes").classList.toggle("info", COL_INFO.on);
  $("#rilev").classList.toggle("codici-info", COL_INFO.on);   // colonna più larga: ci stanno i nomi
  // intestazione delle colonne, come in DV4 (pc rd S *z az): resta in cima mentre si scorre
  const hdr = `<div class="r hdr"><span>codice</span><span title="combinazione d'attacco o chiamata, e attaccante servito">comb</span>`
    + `<span title="zona di partenza → zona di arrivo e sottozona">zone</span>`
    + (COL_INFO.on ? `<span title="tipo esteso, giocatori a muro, secondo fondamentale">est</span>`
      + `<span title="punto/cambio palla e attacco dopo ricezione o difesa">fase</span>`
      + `<span title="posizione in campo del palleggiatore di casa e di quello ospite">pall</span>` : "")
    + `<span>giocatore</span><span title="timecode del video; in assenza, orario di rilevazione">tempo</span></div>`;
  /* scambi ben separati (richiesta dell'utente: "non capisco mai quando finisce un punto e ne inizia un altro"):
   * i codici di uno scambio hanno lo sfondo alternato (uno sì e uno no), il punto è una fascia del colore di chi
   * l'ha fatto, con il punteggio, e dopo la fascia c'è uno stacco */
  const scambio = [];
  let ns = 0;
  rows.forEach((r, i) => { scambio[i] = ns; if (/^[*a]p\d|^\*\*\d/.test(r.code)) ns++; });
  const riga = (i) => {
    const r = rows[i];
    const cod = r.code;
    let cls = "";
    const ca = cod[0] === ">" ? leggiCartellino(cod) : null;
    if (ca) cls = "cart";
    else if (/^[*a]p\d/.test(cod)) cls = "pt";
    else if (/^\*\*/.test(cod)) cls = "set";
    else if (/^[*a](z|P|c|T)|>/.test(cod)) cls = "auto";
    else if (cod[0] === "*") cls = "home"; else if (cod[0] === "a") cls = "away";
    if (scambio[i] % 2) cls += " alt";
    if (trovato(i)) cls += " trov";
    if (fuori(i)) cls += " fuori";
    const vid = r.f[12] !== "" && r.f[12] !== undefined;
    const t = vid ? fmtT(Number(r.f[12])) : (r.f[7] || "");
    // le righe $$& (codice vincente/perdente messo dal programma) non si spezzano in colonne
    const c = (cls.startsWith("home") || cls.startsWith("away")) && !cod.includes("$$&") ? ScoutEngine.parseNormalized(cod) : null;
    const pt = /^([*a])p(\d+):(\d+)/.exec(cod);
    if (pt) cls += pt[1] === "*" ? " pt-casa" : " pt-osp";
    const dentro = c ? rigaCodice(r, c)
      : ca ? `<span class="cod lungo cartx"><i class="cart-ico ${ca.def.ico}"></i><b>${esc(ca.def.et)}</b>`
        + `<span>${esc(destCartellino(ca.team, ca.dest))} · ${esc((R.dati.squadre[ca.team] || {}).nome || "")}</span></span>`
      : pt ? `<span class="cod lungo ptx"><span class="pt-chi">Punto ${esc((R.dati.squadre[pt[1]] || {}).nome || "")}</span>`
        + `<span class="pt-sc"><b class="${pt[1] === "*" ? "su" : ""}">${+pt[2]}</b>–<b class="${pt[1] === "a" ? "su" : ""}">${+pt[3]}</b></span></span>`
      : `<span class="cod lungo">${esc(cod)}</span>`;
    const err = errore(i), z = !err && da00(i);
    const tit = (fuori(i) ? "Non corrisponde più alla ricerca\n" : "") + (err ? `⚠ ${err}\n` : z ? "Giocatore da assegnare (00)\n" : "") + (c ? `${descr(cod)} — ${cod}` : cod);
    return `<div class="r ${cls} ${err ? "err" : ""} ${z ? "z00" : ""} ${i === R.selRow ? "sel" : ""}" data-i="${i}" title="${esc(tit)}">`
      + dentro + `<span class="t ${vid ? "vid" : ""}">${esc(t)}</span></div>`;
  };
  /* Senza ricerca l'elenco si aggiorna riga per riga: chiave = tutto ciò da cui dipende l'HTML di una riga (campi,
   * scambio pari/dispari, errore, 00, selezione; colonne ⓘ e rose in R.codiciCtx). Si ridisegnano solo le righe con la
   * chiave cambiata e si aggiungono/tolgono quelle in fondo: chiusura di un punto ~3 ms invece di ~30 ms (1.300 righe).
   * Più di 300 righe cambiate (Ins a metà partita, set ricalcolato), ricerca attiva o elenco toccato da fuori
   * (R.codiciChiavi = null) → ricostruzione intera. */
  const box = $("#codes");
  const ctx = (COL_INFO.on ? "i" : "") + JSON.stringify(R.dati.squadre);
  const chiave = (i) => `${rows[i].f.join("\t")}|${scambio[i] % 2}|${errA[i]}|${da00(i) ? 1 : 0}|${i === R.selRow ? 1 : 0}`;
  const K = R.codiciChiavi, nuove = cercaAttiva() ? null : idx.map(chiave);
  let parziale = false;
  if (nuove && K && R.codiciCtx === ctx && box.childElementCount === K.length + 1) {
    const cambiate = [];
    for (let i = 0; i < Math.min(K.length, nuove.length); i++) if (K[i] !== nuove[i]) cambiate.push(i);
    if (cambiate.length + Math.abs(nuove.length - K.length) <= 300) {
      const el = box.children;                          // el[0] = intestazione, el[i + 1] = riga i
      cambiate.forEach((i) => { el[i + 1].outerHTML = riga(i); });
      while (box.childElementCount > nuove.length + 1) box.lastElementChild.remove();
      if (nuove.length > K.length) box.insertAdjacentHTML("beforeend", idx.slice(K.length).map(riga).join(""));
      parziale = true;
    }
  }
  if (!parziale) {
    box.innerHTML = hdr + idx.map(riga).join("") + (filtroElenco() && !idx.length ? '<div class="empty" style="padding:14px">Nessun codice trovato</div>' : "");
  }
  R.codiciChiavi = nuove; R.codiciCtx = ctx;
  R.firmaCodici = firmaCodici();
  if (R.selRow === null) box.scrollTop = box.scrollHeight;
  else {
    const el = box.querySelector(`.r[data-i="${R.selRow}"]`);
    if (el && ancora !== null) fissaRiga(el, ancora);
    else if (el) portaInVista(el, true);
  }
  wireCodes();
  // clic su "N da controllare": il prossimo codice segnato dopo quello selezionato (poi ricomincia dall'inizio)
  const prossimo = (el, prova, testo, primo = false) => {
    if (!el) return;
    el.style.cursor = "pointer"; el.title = primo ? "Vai al primo" : "Vai al prossimo";
    el.onclick = () => {
      const da = R.selRow === null || primo ? -1 : R.selRow;
      let k = rows.findIndex((r, j) => j > da && prova(j));
      if (k < 0) k = rows.findIndex((r, j) => prova(j));
      if (!visibile.has(k)) return toast(`${testo(k)} · ${rows[k].code} (riga ${k + 1}, fuori dall'elenco mostrato)`, true);
      selectRow(k); evidenzia(k); $("#codes").focus({ preventScroll: true }); toast(testo(k), true);
    };
  };
  prossimo($("#n-rows .n-err"), errore, errore);
  // "N da assegnare" apre l'assegnazione rapida, dal primo della partita (scout-edit.js)
  const b00 = $("#n-rows .n-00");
  if (b00) { b00.style.cursor = "pointer"; b00.title = `Assegnazione rapida (${Tasti.etichetta(Tasti.tastoDi("assegna-00"))})`; b00.onclick = () => asgAvvia(); }
}
/* tiene una riga a "ancora" px dalla cima dell'elenco. Le righe nuove hanno l'altezza stimata (content-visibility) e
 * nei fotogrammi dopo il ridisegno vengono impaginate con quella vera, spostando tutto: si corregge per ~0,4 s,
 * a meno che nel frattempo l'utente scorra lui (rotellina, trascinamento, tasti) */
let fissaN = 0;
function fissaRiga(el, ancora) {
  const box = $("#codes"), mio = ++fissaN, fine = performance.now() + 400;
  const stop = () => { fissaN++; };
  box.addEventListener("wheel", stop, { once: true, passive: true });
  box.addEventListener("pointerdown", stop, { once: true });
  const giro = () => {
    if (mio !== fissaN || !el.isConnected) return;
    for (let n = 0; n < 5; n++) {
      const d = el.getBoundingClientRect().top - box.getBoundingClientRect().top - ancora;
      if (Math.abs(d) < 1) break;
      const prima = box.scrollTop; box.scrollTop += d; if (box.scrollTop === prima) break;
    }
    if (performance.now() < fine) requestAnimationFrame(giro);
  };
  giro();
}
function fmtT(t) { const h = Math.floor(t / 3600), m = Math.floor((t % 3600) / 60), s = Math.floor(t % 60); return (h ? h + ":" + String(m).padStart(2, "0") : m) + ":" + String(s).padStart(2, "0"); }

// ------------------------------------------------------------------ quadro rilevazione
const input = $("#input");
input.addEventListener("input", () => {
  // nel quadro si scrive in maiuscolo, tranne la "a" degli avversari all'inizio di ogni codice
  const su = input.value.split(/(\s+)/).map((x) => (/\s/.test(x) ? x : ScoutEngine.maiuscole(x))).join("");
  if (su !== input.value) {
    const a = input.selectionStart, b = input.selectionEnd;
    input.value = su; input.setSelectionRange(a, b);
  }
  const txt = input.value;
  const toks = txt.trim() ? txt.trim().split(/\s+/) : [];
  /* Tempo del video di ogni codice: come in DV4 lo prende il tasto del fondamentale, cioè il primo
   * carattere dopo la squadra e il numero (S, A, la X di X5, o la valutazione se l'attacco è senza A:
   * 14#). Prima lo prendeva la prima cifra del numero, che si scrive in anticipo: l'attacco usciva
   * sempre prima del colpo. I codici rimessi nel quadro dall'annulla tengono il loro tempo. */
  if (toks.length > R.lastTokens) for (let i = R.lastTokens; i < toks.length; i++) { R.tokTimes[i] = null; R.tokTv[i] = null; R.tokOra[i] = null; }
  R.tokTimes.length = toks.length; R.tokTv.length = toks.length; R.tokOra.length = toks.length; R.lastTokens = toks.length;
  toks.forEach((tok, i) => {
    const pronto = IMP.tempoAl === "inizio" || (/^[*a]?\d*[^\d]/.test(tok.replace(/^[*a](?=\d)/, "")) && !/^[*a]$/.test(tok));
    const libero = pronto && !(R.attesaS && i === 0 && tok === R.proposta);
    if (R.tokTimes[i] === null && libero) { R.tokTimes[i] = tCodice(); R.tokTv[i] = tEsatto(); }
    // l'orario a parte: senza video il timecode resta vuoto e verrebbe ripreso a ogni tasto (prova del 5/12)
    if (R.tokOra[i] == null && libero) R.tokOra[i] = Date.now();
  });
  if (R.attesaS && (!toks.length || /^a?\d+[A-Za-z]/.test(toks[0] || ""))) R.attesaS = false;
  anteprima();
});
/* Il numero del battitore proposto dopo il punto (es. "14") è solo un suggerimento: se scrivi una
 * lettera (la S) si aggiunge, se cominci con un numero o con il prefisso della squadra lo sostituisci.
 * Senza questo, scrivendo "14S.20-" sopra il "14" proposto usciva "1414S.20-" (attacco + muro). */
function sostituisciProposta(txt) {
  if (!R.attesaS || !txt || input.value !== R.proposta) return false;
  if (!/^[0-9a*]/.test(txt)) return false;
  input.value = txt; input.selectionStart = input.selectionEnd = txt.length;
  R.attesaS = false; R.tokTimes = []; R.tokTv = []; R.tokOra = []; R.lastTokens = 0;       // il codice nuovo prende il tempo adesso
  input.dispatchEvent(new Event("input", { bubbles: true }));
  return true;
}
input.addEventListener("beforeinput", (e) => {
  if (e.inputType === "insertText" && sostituisciProposta(e.data)) e.preventDefault();
});
Tasti.primaDiScrivere = sostituisciProposta;
Tasti.propostaIntatta = () => !!(R.attesaS && input.value === R.proposta);
function anteprima() {
  if (R.asg) return asgAnteprima();
  const txt = input.value.trim();
  if (R.attesaS && /^a?\d+$/.test(txt)) { $("#preview").innerHTML = `<span class="small">batte il ${esc(txt.replace(/^a/, ""))} · timecode alla S (battuta) oppure codice completo</span>`; return; }
  if (!txt || comando(txt, true)) { $("#preview").innerHTML = txt ? `<span class="small">comando: ${esc(txt)}</span>` : ""; return; }
  const a = R.P.anteprima(txt);
  $("#preview").innerHTML = a.map((x) => x.codici.map((c) => `<span class="ch ${x.avvisi.length ? "warn" : ""}">${esc(c)}</span>`).join("") +
    x.avvisi.map((w) => `<span class="w">⚠ ${esc(w)}</span>`).join("")).join("");
}
function conferma() {
  const txt = input.value.trim();
  if (R.ins) return txt ? inserisciDalQuadro(txt) : true;
  if (R.asg) { asgConferma(); return false; }
  if (!txt) return true;
  if (comando(txt)) { pulisci(); riproponiBattuta(true); return true; }
  // il numero del battitore proposto, lasciato com'è: è la battuta di chi doveva battere (senza la S
  // un numero da solo sarebbe un attacco, il fondamentale predefinito)
  if (R.attesaS && input.value === R.proposta) { input.value = R.proposta + "S"; return conferma(); }
  const toks = txt.split(/\s+/);
  try {
    toks.forEach((tok, i) => {
      const orig = (R.tokCodici || [])[i];
      const cs = orig && orig.txt === tok ? [{ ...orig.c }] : R.P.parseToken(tok);
      let t = R.tokTimes[i] ?? tCodice(), tv = R.tokTv[i] ?? tEsatto();
      // il tuo ritardo di digitazione su battuta, attacco e free ball: si toglie al tempo del tasto
      // (non ai codici rimessi nel quadro dall'annulla, che hanno già il loro tempo giusto)
      const rit = !orig && cs[0] ? Number((IMP.ritardo || {})[cs[0].skill]) || 0 : 0;
      if (rit && t !== null && t !== undefined) {
        if (tv !== null && tv !== undefined) { tv = Math.max(0, tv - rit); t = Math.floor(tv); } else t = Math.max(0, Math.floor(t - rit));
      }
      // orario del codice (campo 7) = momento in cui è stato scritto, con la stessa compensazione del ritardo:
      // è l'orologio interno che permette di allineare dopo un video qualsiasi (Allinea da qui · orario dei codici)
      // (un orario già scritto, stringa, viene da un codice rimesso nel quadro dall'annulla: resta quello)
      const ms = (R.tokOra || [])[i] ?? Date.now(), d = new Date(typeof ms === "number" ? ms - rit * 1000 : 0);
      const ora = typeof ms === "string" ? ms : `${String(d.getHours()).padStart(2, "0")}.${String(d.getMinutes()).padStart(2, "0")}.${String(d.getSeconds()).padStart(2, "0")}`;
      cs.forEach((c) => { c.time = t; if (tv !== null && tv !== undefined) c.tv = tv; if (!c.clock) c.clock = ora; R.P.rally.push(c); });
      if (cs.length) R.scritto.push({ tok, c: cs[0] });   // com'è stato scritto: serve all'annulla del punto
    });
  } catch (e) { toast("Codice non valido: " + e.message, true); return false; }
  pulisci(); render(); return true;
}
function pulisci() { input.value = ""; R.tokTimes = []; R.tokTv = []; R.tokOra = []; R.tokCodici = []; R.lastTokens = 0; R.attesaS = false; $("#preview").innerHTML = ""; }
/* dopo un cambio (o un altro comando) chi batte può essere cambiato: la proposta della battuta si rifà se nel
 * quadro c'è ancora la proposta non toccata (o niente) e l'azione non è iniziata */
function battutaIntatta() { return !input.value.trim() || (!!R.proposta && input.value === R.proposta); }
function riproponiBattuta(intatta) {
  if (!intatta || !R.P || !R.P.inSet || R.P.rally.length || R.ins || R.asg) return;
  pulisci(); prefillServe();
}
function prefillServe() {
  const P = R.P;
  if (!P.inSet || !P.serving) return;
  const n = P.battitore();
  if (n === null || n === undefined) return;
  if (IMP.battuta === "no") return;
  if (IMP.battuta === "numeroS") {
    // numero + S (DV4 "Battuta automatica" 2): la battuta prende il tempo adesso, alla fine dell'azione prima
    input.value = R.proposta = (P.serving === "a" ? "a" : "") + n + "S";
    R.tokTimes = [tCodice()]; R.tokTv = [tEsatto()]; R.tokOra = [Date.now()]; R.lastTokens = 1; R.attesaS = false;
    return anteprima();
  }
  // solo il numero: la S la scrivi tu nel momento della battuta, ed è lì che il codice prende il tempo
  input.value = R.proposta = (P.serving === "a" ? "a" : "") + n;
  R.tokTimes = [null]; R.tokTv = [null]; R.tokOra = [null]; R.lastTokens = 1; R.attesaS = true;
  anteprima();
}
async function punto(team) {
  const P = R.P;
  if (!P.inSet) return toast("Formazioni del set mancanti", true);
  if (R.ins) return toast("Inserimento in corso nell'elenco: Invio inserisce, Esc annulla", true);
  if (R.asg) return toast("Assegnazione giocatori in corso: Esc per uscire", true);
  const prima = { rally: P.rally.length, scritto: R.scritto.length, val: input.value, tokTimes: [...(R.tokTimes || [])], tokTv: [...(R.tokTv || [])], tokOra: [...(R.tokOra || [])],
    tokCodici: [...(R.tokCodici || [])], lastTokens: R.lastTokens, attesaS: R.attesaS };
  if (!conferma()) return;
  /* punto alla squadra giusta (richiesta dell'utente: "se metto punto alla squadra interna ma ho messo a12A# mi
   * devi bloccare"): l'ultimo codice decisivo dello scambio (# di battuta, attacco o muro; = di chiunque; / di
   * attacco o muro) dice di chi è il punto. Se non torna il punto non si dà, e il quadro resta com'era scritto. */
  const dec = P.rally.filter((c) => !c.unassigned && ((c.eval === "#" && "SAB".includes(c.skill)) || c.eval === "=" || (c.eval === "/" && "AB".includes(c.skill))));
  const x = dec[dec.length - 1];
  if (x) {
    const chi = x.eval === "#" ? x.team : x.team === "*" ? "a" : "*";
    if (chi !== team) {
      P.rally.length = prima.rally; R.scritto.length = prima.scritto;
      input.value = prima.val; R.tokTimes = prima.tokTimes; R.tokTv = prima.tokTv; R.tokOra = prima.tokOra; R.tokCodici = prima.tokCodici;
      R.lastTokens = prima.lastTokens; R.attesaS = prima.attesaS;
      anteprima(); render(); input.focus();
      const cod = `${x.team}${String(x.player ?? 0).padStart(2, "0")}${x.skill}${x.type || ""}${x.eval}`;
      return toast(`Punto non assegnato: con ${cod} il punto è di ${R.dati.squadre[chi].nome}. Correggere il codice o assegnare il punto all'altra squadra.`, true);
    }
  }
  if (!P.rally.length && !(await confermaTema("Punto senza codici", "Nessun codice in questa azione.", `Assegna il punto a ${R.dati.squadre[team].nome}`))) { input.focus(); return; }
  if (!P.serving) { const sv = P.rally.find((c) => c.skill === "S"); if (sv) P.serving = sv.team; else return toast("Battuta non assegnata: usare \"Cambia battuta\" oppure S / aS", true); }
  try { P.puntoA(team); } catch (e) { return toast(e.message, true); }
  ricordaScritto();
  R.dirty = true;
  if (!P.inSet) fineSet();
  render(); salva(true);
  if (P.inSet) prefillServe();
}
/* Il testo dell'azione com'era scritto nel quadro, per ogni punto: con "Annulla punto" torna nel quadro
 * così com'era (con i tempi di ogni codice), invece di finire fra i codici dell'azione in corso.
 * Sta in questo PC (localStorage scout.scritto.<file>), la chiave è set + riga del punto. */
function chiaveScritto(r) { return `${r.f[8]}:${r.code}`; }
function ricordaScritto() {
  const rows = R.P.rows;
  let k = rows.length - 1;
  while (k >= 0 && !/^[*a]p\d/.test(rows[k].code)) k--;
  const voci = R.scritto; R.scritto = [];
  if (k < 0 || !voci.length || R.scrittoToccato) { R.scrittoToccato = false; return; }
  const tutto = store.get("scout.scritto." + R.path, {});
  tutto[chiaveScritto(rows[k])] = voci.map((v) => [v.tok, v.c.time ?? null, null, v.c.clock || null]);   // [3] = orario del codice
  store.set("scout.scritto." + R.path, tutto);
}
function fineSet() {
  const P = R.P, s = P.set - 1;
  // durata del set dall'orologio delle righe
  const rows = P.rows.filter((r) => Number(r.f[8]) === s && /^\d\d\.\d\d\.\d\d$/.test(r.f[7]));
  if (rows.length > 1) {
    const sec = (x) => { const [h, m, ss] = x.split(".").map(Number); return h * 3600 + m * 60 + ss; };
    R.dati.durate = { ...(R.dati.durate || {}), [String(s)]: String(Math.max(1, Math.round((sec(rows[rows.length - 1].f[7]) - sec(rows[0].f[7])) / 60))) };
  }
  if (P.finished) { toast(`Fine partita: ${P.setsWon["*"]}-${P.setsWon.a}. Per un set aggiuntivo (amichevole): "Formazioni".`); return; }
  toast(`Fine set ${s}. Formazioni da inserire per il set ${P.set}.`);
  setTimeout(() => formazioni(), 300);
}
function comando(txt, solo_verifica = false) {
  const P = R.P;
  let m;
  if ((m = /^(a?)C(\d+)\.(\d+)((?:\s+\d+\.\d+)*)$/i.exec(txt))) {
    if (solo_verifica) return true;
    const team = m[1] ? "a" : "*";
    const pairs = [[m[2], m[3]], ...m[4].trim().split(/\s+/).filter(Boolean).map((x) => x.split("."))];
    try {
      // doppio cambio scritto (C6.7 8.9): se esce il palleggiatore, nuovo palleggiatore = chi entra con ruolo 5
      applicaCambi(team, pairs.map(([o, n]) => [Number(o), Number(n)]));
      R.dirty = true; render(); salva(true); toast(`Cambio ${team === "*" ? "casa" : "ospite"}: ${pairs.map((p) => p.join("→")).join(", ")}`);
    } catch (e) { toast(e.message, true); }
    return true;
  }
  if ((m = /^(a?)T$/i.exec(txt))) { if (solo_verifica) return true; P.timeout(m[1] ? "a" : "*"); R.dirty = true; render(); salva(true); return true; }
  if ((m = /^(a?)P(\d+)$/.exec(txt))) { if (solo_verifica) return true; P.palleggiatore(m[1] ? "a" : "*", Number(m[2])); R.dirty = true; render(); salva(true); return true; }
  if ((m = /^(a?)S$/.exec(txt))) { if (solo_verifica) return true; P.serving = m[1] ? "a" : "*"; render(); prefillServe(); return true; }
  if (/^FORM$/i.test(txt)) { if (solo_verifica) return true; formazioni(); return true; }
  return false;
}

/* ---------------------------------------------------------------- tasti (layout modificabile)
 * Tutti i tasti passano dal layout di tasti.js: i caratteri del codice si scrivono nel quadro,
 * le funzioni eseguono queste azioni. */
Object.assign(Tasti.azioni, {
  // i tasti sx/dx valgono per la squadra che sta da quel lato del campo, come in DV4
  "fine-sx": () => { punto(lato("sx")); input.focus(); },
  "fine-dx": () => { punto(lato("dx")); input.focus(); },
  conferma: () => {
    conferma();
    // dopo il tasto: se il fuoco passa all'elenco durante lo stesso Invio, l'elenco lo prende come "apri la modifica"
    if (R.vaiElenco) { R.vaiElenco = false; setTimeout(() => $("#codes").focus({ preventScroll: true }), 0); } else input.focus();
  },
  annulla: () => { const t = input.value.trim(); if (!t || /^a?\d+S?$/.test(t)) annulla(); },
  "rot-sx+": () => ruotaSubito(lato("sx"), 1), "rot-sx-": () => ruotaSubito(lato("sx"), -1),
  "rot-dx+": () => ruotaSubito(lato("dx"), 1), "rot-dx-": () => ruotaSubito(lato("dx"), -1),
  form: () => formazioni(),
  "to-sx": () => comando(lato("sx") === "*" ? "T" : "aT"), "to-dx": () => comando(lato("dx") === "*" ? "T" : "aT"),
  "cambio-sx": () => cambio(lato("sx")), "cambio-dx": () => cambio(lato("dx")),
  "cartellino-sx": () => cartellino(lato("sx")), "cartellino-dx": () => cartellino(lato("dx")),
  "squadra-sx": () => modificaSquadra(lato("sx")), "squadra-dx": () => modificaSquadra(lato("dx")),
  "gira-campo": () => giraCampo(),
  "campo-verticale": () => campoVerticale(),
  "tabellino": () => tabellino(),
  battuta: () => { R.P.serving = R.P.serving === "*" ? "a" : "*"; render(); prefillServe(); input.focus(); },
  "lib-dif-sx": () => difesaLibero(lato("sx"), 0), "lib-dif-dx": () => difesaLibero(lato("dx"), 0),
  "lib2-dif-sx": () => difesaLibero(lato("sx"), 1), "lib2-dif-dx": () => difesaLibero(lato("dx"), 1),
  salva: () => salva(),
  aiuto: () => $("#help").classList.toggle("hidden"),
  "v-play": () => conVideo(() => (video.paused ? video.play() : video.pause())),
  "v-indietro": () => salta(-VID.salto),
  "v-avanti": () => salta(VID.salto),
  "v-indietro10": () => salta(-10),
  "v-avanti10": () => salta(10),
  "v-ff": () => veloce(1),
  "v-rew": () => veloce(-1),
  "v-scambio-": () => scambio(-1),
  "v-scambio+": () => scambio(1),
  "v-fotogramma-": () => salta(-1 / 25),
  "v-fotogramma+": () => salta(1 / 25),
  "v-velocita": () => conVideo(() => { video.playbackRate = video.playbackRate === 1 ? 0.5 : video.playbackRate === 0.5 ? 2 : 1; toast("Velocità " + video.playbackRate + "x"); }),
  "v-piu": () => videoAlto(6), "v-min": () => videoAlto(-6), "v-wide": () => videoLargo(), "v-muto": () => videoMuto(),
});
function conVideo(fn) { if (R.dati && R.dati.video_ok) fn(); }
function ruotaSubito(team, verso) {
  if (!R.P.inSet || (R.P.lineup[team] || []).length < 6) return toast("Set non avviato", true);
  R.P.ruota(team, verso); R.dirty = true; render(); salva(true); input.focus();
}
/* difesa del libero: mette nel quadro il codice del libero in campo, pronto per la valutazione */
function difesaLibero(team, i) {
  const n = (R.P.liberi(team) || [])[i];
  if (n === undefined) return toast(`Nessun ${i ? "secondo " : ""}libero in campo`, true);
  input.focus();
  if (input.value && !input.value.endsWith(" ")) Tasti.scrivi(" ");
  Tasti.scrivi((team === "a" ? "a" : "") + n + "D");
}
document.addEventListener("keydown", (e) => {
  if (!R.P || !$("#dlg").classList.contains("hidden")) return;       // nei dialoghi i tasti sono normali
  if (!$("#help").classList.contains("hidden")) {
    if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); $("#help").classList.add("hidden"); }
    return;
  }
  const dentro = document.activeElement === input;
  const ae = document.activeElement;
  if (!dentro && ae && /^(INPUT|SELECT|TEXTAREA)$/.test(ae.tagName)) return;
  if (e.key === "Escape") { if (R.ins) fineInserisci(); asgFine(); return; }
  if (R.asg && asgTasto(e, dentro)) return;
  // nell'elenco dei codici frecce, Inizio/Fine e Invio servono per muoversi e modificare (scout-edit.js)
  if (ae && ae.id === "codes" && !e.ctrlKey && !e.shiftKey && !e.altKey && ["ArrowUp", "ArrowDown", "Home", "End", "Enter"].includes(e.key)) return;
  Tasti.gestisci(e, dentro);
}, true);

/* i due pulsanti del punto seguono i lati del campo, come i tasti < e , (fine azione sinistra e destra):
 * a sinistra la squadra che sta a sinistra, con il suo nome e il suo colore (prima dicevano "casa" e
 * "ospite" anche col campo girato, e il tasto < dava il punto all'ospite) */
$("#pt-home").onclick = () => { punto(lato("sx")); input.focus(); };
$("#pt-away").onclick = () => { punto(lato("dx")); input.focus(); };
function pulsantiPunto() {
  if (!R.P || !R.dati) return;
  const nome = (t) => (R.dati.squadre[t] || {}).nome || (t === "*" ? "casa" : "ospite");
  const sx = lato("sx"), dx = lato("dx");
  $("#pt-sx-n").textContent = nome(sx); $("#pt-dx-n").textContent = nome(dx);
  $("#pt-home").classList.toggle("pth", sx === "*"); $("#pt-home").classList.toggle("pta", sx === "a");
  $("#pt-away").classList.toggle("pth", dx === "*"); $("#pt-away").classList.toggle("pta", dx === "a");
}
$("#b-undo").onclick = () => { annulla(); input.focus(); };
$("#b-form").onclick = () => formazioni();
$("#b-to-h").onclick = () => { comando("T"); input.focus(); };
$("#b-to-a").onclick = () => { comando("aT"); input.focus(); };
$("#b-ruota-h").onclick = () => ruotaSubito("*", 1);
$("#b-ruota-h2").onclick = () => ruotaSubito("*", -1);
$("#b-ruota-a").onclick = () => ruotaSubito("a", 1);
$("#b-ruota-a2").onclick = () => ruotaSubito("a", -1);
$("#b-vert").onclick = () => { campoVerticale(); input.focus(); };
$("#b-tab").onclick = () => tabellino();
$("#b-serve").onclick = () => { R.P.serving = R.P.serving === "*" ? "a" : "*"; render(); prefillServe(); input.focus(); };
$("#b-cambio-h").onclick = () => cambio("*");
$("#b-gira").onclick = () => { giraCampo(); input.focus(); };
$("#b-cambio-a").onclick = () => cambio("a");
$("#b-cart-h").onclick = () => cartellino("*");
$("#b-cart-a").onclick = () => cartellino("a");
$("#b-sq-h").onclick = () => modificaSquadra("*");
$("#b-sq-a").onclick = () => modificaSquadra("a");
$("#b-sqd").onclick = async () => {
  if (R.dirty) await salva(true);                      // si leggono le squadre dal file salvato
  const r = await squadreDvwNellaStagione(R.nome, R.path);
  if (r && R.nome) R.st = await api("/api/stagione?nome=" + encodeURIComponent(R.nome));
};
$("#b-chiudi").onclick = async () => {
  if (R.dirty) await salva();
  video.pause(); R.P = null; R.dirty = false;
  await api("/api/overlay", { stato: null }).catch(() => {});   // l'overlay di OBS si nasconde
  store.set("scout.ultima", ""); store.set("scout.sessione", null);   // chiusa davvero: la Rilevazione riparte dall'elenco
  location.href = "/";                 // torna alla schermata delle partite
};
$("#ct-info").onclick = () => {
  COL_INFO.on = !COL_INFO.on;
  store.set("scout.codiciInfo", COL_INFO.on);
  $("#ct-info").classList.toggle("on", COL_INFO.on);
  renderCodes();
};
$("#ct-info").classList.toggle("on", COL_INFO.on);
$("#btn-help").onclick = () => $("#help").classList.toggle("hidden");
$("#btn-tasti").onclick = () => Tasti.dialogo();
$("#btn-imp").onclick = () => dialogoImpostazioni();

/* ------------------------------------------------------------------ impostazioni della rilevazione
 * Tutto quello che la rilevazione fa da sola si può accendere, spegnere o regolare. Valgono per questo
 * PC e per tutte le partite (impostazioni.json, come il layout dei tasti). */
// IMPOSTAZIONI_DEF sta in comune.js (vale anche per la pagina Preferenze)
const IMP = { ...IMPOSTAZIONI_DEF };
async function caricaImpostazioni() {
  try { Object.assign(IMP, (await api("/api/impostazioni")).valori || {}); } catch { /* restano i predefiniti */ }
  IMP.ritardo = { ...IMPOSTAZIONI_DEF.ritardo, ...(IMP.ritardo || {}) };
}
function opzioniMotore() {
  return { alzataAuto: IMP.alzataAuto, alzataAnticipo: Number(IMP.alzataAnticipo) || 0, difesaAuto: IMP.difesaAuto, muroAuto: IMP.muroAuto,
    tempiDerivati: IMP.tempiDerivati, difensoreZona: IMP.difensoreDallaZona,
    arrivoDaRicevitore: IMP.arrivoDaRicevitore, baseCentro: IMP.baseCentro, colpoDef: IMP.colpoDef ?? "H", muroDef: IMP.muroDef ?? "2", basiPrimoTempo: Pref.get("cr.basiPrimoTempo") };
}
function dialogoImpostazioni() {
  const si = (id, testo, nota) => `<label class="imp-r"><input type="checkbox" id="i-${id}" ${IMP[id] ? "checked" : ""}><span><b>${testo}</b><span class="small">${nota}</span></span></label>`;
  const scelta = (id, testo, voci) => `<div class="imp-r"><span><b>${testo}</b></span><div class="seg" id="i-${id}">${voci.map(([v, t]) =>
    `<button data-v="${v}" class="${IMP[id] === v ? "on" : ""}">${t}</button>`).join("")}</div></div>`;
  dialog(`<h2>Impostazioni della rilevazione</h2>
    <p class="note">Valide per tutte le partite su questo PC. Salvataggio automatico.</p>
    <div class="imp"><div class="imp-col">
      <h3>Rilevazione</h3>
      ${scelta("battuta", "Battuta automatica", [["no", "Disattivata"], ["numero", "Numero giocatore"], ["numeroS", "Numero + S"]])}
      <p class="small imp-n">Con Numero + S il timecode della battuta coincide con il fine azione precedente.</p>
      ${scelta("tempoAl", "Timecode del codice", [["fondamentale", "Tasto del fondamentale"], ["inizio", "Prima cifra"]])}
      <p class="small imp-n">Tasto del fondamentale: S, A, combinazione (X5) o valutazione se la A è omessa.</p>
      <div class="imp-r"><span><b>Compensazione del ritardo di digitazione</b><span class="small">Secondi sottratti al timecode.</span></span>
        ${["S", "A", "F"].map((k) => `<label class="imp-rit">${{ S: "Battuta", A: "Attacco", F: "Free ball" }[k]}<input type="number" class="i-rit" data-k="${k}" min="0" max="5" step="0.1" value="${IMP.ritardo[k]}"></label>`).join("")}</div>
      ${si("tempiDerivati", "Timecode derivati", "Ricezione = battuta · muro e difesa = attacco o free ball · alzata = attacco − anticipo.")}
      <div class="imp-r"><span><b>Anticipo dell'alzata</b><span class="small">Rispetto all'attacco. Vale per alzata automatica, F12 e Ins.</span></span><span style="flex:0"><input type="number" id="i-alzataAnticipo" min="0" max="3" step="0.5" value="${IMP.alzataAnticipo}" style="width:70px"></span><span style="flex:0">s</span></div>
      ${scelta("insTempo", "Timecode del codice inserito (Ins)", [["selezionato", "Codice selezionato"], ["video", "Posizione del video"]])}
    </div><div class="imp-col">
      <h3>Allineamento video (F12)</h3>
      ${si("f12Collegati", "Allinea i codici collegati", "Ricezione, alzata, muro e difese seguono il codice allineato.")}
      ${si("f12Successivi", "Allinea gli attacchi successivi dello scambio", "F12 su un attacco: gli attacchi seguenti dello scambio con timecode non plausibile (meno di 2,5 s, per PR, P2 e PP meno di 1 s, o più di 7 s dopo l'attacco precedente) vanno a intervallo fisso, con alzata, muro e difese collegati.")}
      <div class="imp-r"><span><b>Intervallo fra attacchi</b><span class="small">Valori di serie dall'errore quadratico minimo sulle partite verificate.</span></span>
        <label class="imp-rit">Altra squadra<input type="number" id="i-f12Altra" min="1" max="10" step="0.5" value="${IMP.f12Altra}"></label>
        <label class="imp-rit">Stessa squadra<input type="number" id="i-f12Stessa" min="1" max="10" step="0.5" value="${IMP.f12Stessa}"></label>
        <label class="imp-rit">PR, P2, PP<input type="number" id="i-f12Seconda" min="1" max="10" step="0.5" value="${IMP.f12Seconda}"></label></div>
      ${si("f12Prossimo", "Seleziona il codice successivo", "Dopo l'allineamento passa al primo codice non ancora allineato.")}
      ${si("f12Tutti", "F12 sposta anche tutte le righe seguenti", `Come «Allinea da qui in poi» (${Tasti.etichetta(Tasti.tastoDi("allinea-dopo")) || "pulsante ⇥ Da qui"}) fino alla fine della partita, senza conferma: stesso scarto su tutte le righe dopo il codice, distanze invariate.`)}
      ${si("posizionaVideo", "Posiziona il video sul codice selezionato", "Se disattivato, il video prosegue durante le correzioni.")}
      <div class="imp-r"><span><b>Pre-roll</b><span class="small">Secondi di video prima del timecode quando si seleziona un codice.</span></span><span style="flex:0"><input type="number" id="i-secondiPrima" min="0" max="10" step="0.5" value="${IMP.secondiPrima}" style="width:70px"></span><span style="flex:0">s</span></div>
      <h3>Codici automatici</h3>
      ${scelta("colpoDef", "Colpo predefinito dell'attacco", [["", "Nessuno"], ["H", "H"], ["P", "P"], ["T", "T"]])}
      ${scelta("muroDef", "Giocatori a muro predefiniti", [["", "Nessuno"], ["0", "0"], ["1", "1"], ["2", "2"], ["3", "3"], ["4", "4"]])}
      <p class="small imp-n">Scritti negli attacchi in cui colpo o giocatori a muro non sono indicati nel codice.</p>
      ${si("alzataAuto", "Alzata", "Del palleggiatore in campo; tipo e attaccante servito dalla combinazione.")}
      ${si("difesaAuto", "Difesa dopo A− e A+", "Difesa avversaria + dopo A−, − dopo A+; giocatore 00.")}
      ${si("muroAuto", "Muro e copertura dopo A!", "Muro ! del giocatore di fronte, copertura ! della squadra in attacco.")}
      ${si("arrivoDaRicevitore", "Arrivo della battuta dal ricevitore", "Con la zona di partenza scritta (5S5.13+): zona di arrivo dal posto del ricevitore e dalla rotazione. Corretta al primo colpo nel 67% delle battute verificate.")}
      ${si("baseCentro", "Base sul primo tempo", "Dopo ricezione # + ! −: X1 → K1, X7 → K7, X2 → K2, XC · XD · XM → KC.")}
      <h3>Modifica codice</h3>
      ${si("direzioniCollegate", "Direzioni collegate", "Ricezione come la battuta, muro di fronte alla partenza, difese come l'attacco.")}
      ${si("difensoreDallaZona", "Difensore dalla zona di arrivo", "Per specializzazione: libero 5-7 (il centrale se batte), schiacciatore 6-8, opposto o palleggiatore 1-9; avanti schiacciatore 4, centrale 3, opposto o palleggiatore 2. Vale anche per il muro automatico.")}
      ${si("valutazioniCollegate", "Valutazioni collegate", "Battuta ↔ ricezione, attacco ↔ muro o difesa dell'altra squadra subito dopo: una valutazione non consentita prende quella predefinita della tabella «Effetti consentiti» (Preferenze › Rilevazione).")}
    </div></div>
    <div class="row-actions"><button id="i-def">Ripristina predefiniti</button><a class="small" href="/preferenze#rilevazione" style="align-self:center;margin-left:10px">Tutte le preferenze</a><div class="grow"></div><button class="primary" onclick="chiudiDialog()">Chiudi</button></div>`);
  $("#dlg-card").classList.add("imp-dlg");
  const salvaImp = async () => {
    if (R.P) Object.assign(R.P.o, opzioniMotore());
    try { await api("/api/impostazioni", { valori: IMP }); } catch (e) { toast("Salvataggio delle impostazioni non riuscito: " + e.message, true); }
  };
  $$("#dlg .imp input[type=checkbox]").forEach((el) => el.onchange = () => { IMP[el.id.slice(2)] = el.checked; salvaImp(); });
  $$("#dlg .imp .seg").forEach((g) => g.querySelectorAll("button").forEach((b) => b.onclick = () => {
    IMP[g.id.slice(2)] = b.dataset.v; g.querySelectorAll("button").forEach((x) => x.classList.toggle("on", x === b)); salvaImp();
  }));
  $("#i-secondiPrima").onchange = (e) => { IMP.secondiPrima = Math.max(0, Number(e.target.value) || 0); salvaImp(); };
  $("#i-alzataAnticipo").onchange = (e) => { IMP.alzataAnticipo = Math.max(0, Number(e.target.value) || 0); salvaImp(); };
  for (const k of ["f12Altra", "f12Stessa", "f12Seconda"]) $("#i-" + k).onchange = (e) => { IMP[k] = Math.min(10, Math.max(1, Number(e.target.value) || IMPOSTAZIONI_DEF[k])); e.target.value = IMP[k]; salvaImp(); };
  $$("#dlg .i-rit").forEach((el) => el.onchange = () => { IMP.ritardo = { ...IMP.ritardo, [el.dataset.k]: Math.max(0, Number(el.value) || 0) }; salvaImp(); });
  $("#i-def").onclick = () => { Object.assign(IMP, IMPOSTAZIONI_DEF, { ritardo: { ...IMPOSTAZIONI_DEF.ritardo } }); salvaImp(); dialogoImpostazioni(); };
}
function etichetteVideo() {
  const k = (id, t) => { const x = Tasti.tastoDi(id); return x ? `${Tasti.etichetta(x)} ${t}` : null; };
  $("#vkeys").textContent = [k("v-play", "play/pausa"), k("v-indietro", `−${VID.salto} s`), k("v-avanti", `+${VID.salto} s`),
    k("v-ff", "avanti veloce"), k("v-scambio+", "scambio dopo"), k("v-velocita", "velocità"), k("v-wide", "largo")].filter(Boolean).join(" · ");
  $("#v-size").title = "Clic: video pieno · Tasti del video: " + $("#vkeys").textContent;   // con il video pieno la riga dei tasti è nascosta
  const kt = Tasti.tastoDi("tempo-video");
  $("#ct-f12").textContent = "⏱ " + (kt ? Tasti.etichetta(kt) : "tempo");
  const kd = Tasti.tastoDi("allinea-dopo");
  $("#ct-dopo").textContent = "⇥ " + (kd ? Tasti.etichetta(kd) : "Da qui");
  // i pulsanti del punto mostrano il tasto del layout (fine azione sinistra / destra)
  $("#k-sx").textContent = Tasti.etichetta(Tasti.tastoDi("fine-sx"));
  $("#k-dx").textContent = Tasti.etichetta(Tasti.tastoDi("fine-dx"));
}

// ------------------------------------------------------------------ panchina (pagina web pubblica)
/* Con la panchina accesa la Rilevazione manda lo stato della partita a ogni cambio (al massimo ogni 0,7 s):
 * righe, azione in corso, punteggio, formazioni. Il server (panchina.py) la mostra in sola lettura. */
const PAN = { attiva: false, t: null, firma: "", poll: null };
async function panchinaStato() {
  try { const s = await api("/api/panchina"); PAN.attiva = !!s.attiva; pulsantePanchina(s); return s; } catch { return null; }
}
function pulsantePanchina(s) {
  const b = $("#b-panchina");
  if (!b) return;
  const ko = s.attiva && (s.tunnel === "non raggiungibile" || s.tunnel === "fermo" || (s.tunnel || "").startsWith("errore") || (s.hls && s.hls.errore));
  const warn = s.attiva && !ko && (s.tunnel === "riconnessione" || s.tunnel === "lento" || (s.hls && s.hls.lento));
  b.classList.toggle("pan-on", !!s.attiva && !ko && !warn);
  b.classList.toggle("pan-warn", !!warn);
  b.classList.toggle("pan-err", !!ko);
  b.textContent = !s.attiva ? "Panchina"
    : ko ? `Panchina ⚠`
      : warn ? `Panchina ◐ ${s.spettatori || 0}`
        : `Panchina ● ${s.spettatori || 0}`;
  const det = !s.attiva ? "Pagina web pubblica per la panchina"
    : `Panchina attiva · tunnel: ${s.tunnel || "in avvio"}${s.ping_ms != null ? ` (${s.ping_ms} ms)` : ""}${s.hls && s.hls.lento ? " · codifica lenta" : ""} · ${s.spettatori || 0} collegati`;
  b.title = det;
}
function panchinaInvia(subito) {
  if (!PAN.attiva || !R.P || !R.path) return;
  clearTimeout(PAN.t);
  PAN.t = setTimeout(() => {
    const P = R.P;
    const in_corso = P.rally.filter((c) => !c.call).map((c) => ScoutEngine.toString({ ...c, type: c.type || "~", player: c.player ?? 0 }));
    const firma = [P.rows.length, P.rows.length ? P.rows[P.rows.length - 1].f.join(";") : "", in_corso.join(" "), P.serving, JSON.stringify(P.lineup), JSON.stringify(P.setter), P.subs["*"], P.subs.a, P.timeouts["*"], P.timeouts.a].join("|");
    if (firma === PAN.firma && !subito) return;
    PAN.firma = firma;
    const partita = { meta: R.dati.meta, squadre: R.dati.squadre, combinazioni: R.dati.combinazioni, chiamate: R.dati.chiamate,
      video: "", righe: P.rows.map((r) => r.f), durate: R.dati.durate || {} };
    const stato = { set: P.set, score: P.score, setsWon: P.setsWon, serving: P.serving, finished: P.finished, subs: P.subs, timeouts: P.timeouts, lineup: P.lineup, setter: P.setter };
    api("/api/panchina", { azione: "aggiorna", payload: { partita, stato, parziali: parziali(P.rows), in_corso, rec: recQui() } }).catch(() => {});
  }, subito ? 0 : 700);
}
// ------------------------------------------------------------------ overlay per OBS
/* Punteggio per la diretta (richiesta dell'utente 2026-10-24): la pagina /overlay, aggiunta in OBS come sorgente
 * Browser, legge da /api/overlay quello che la Rilevazione manda a ogni cambio. Impostazioni di questo PC
 * (localStorage overlay.cfg); le sigle per codice squadra (overlay.sigla.<codice>). */
const OVL = { firma: "", t: null, poll: null };
const OVL_DEF = { pos: "tl", nomi: "sigla", ordine: "casa", parziali: true, avvisi: true, visibile: true, scala: 1, col: { "*": "#ffb870", a: "#8ad7ff" } };
function ovlCfg() { const c = store.get("overlay.cfg", {}) || {}; return { ...OVL_DEF, ...c, col: { ...OVL_DEF.col, ...(c.col || {}) } }; }
function ovlSigla(t) {
  const q = (R.dati && R.dati.squadre[t]) || {};
  const def = (q.codice || "").replace(/\d+$/, "") || (q.nome || "").replace(/[^A-Za-zÀ-ú]/g, "").slice(0, 3);
  return store.get("overlay.sigla." + (q.codice || q.nome || t), "") || def.toUpperCase();
}
function overlayInvia(subito) {
  clearTimeout(OVL.t);
  OVL.t = setTimeout(() => {
    const P = R.P;
    const stato = P && R.dati ? {
      squadre: { "*": { nome: R.dati.squadre["*"].nome, sigla: ovlSigla("*") }, a: { nome: R.dati.squadre.a.nome, sigla: ovlSigla("a") } },
      set: P.set, score: P.score, setsWon: P.setsWon, serving: P.serving, finished: P.finished, timeouts: P.timeouts,
      parziali: parziali(P.rows), sx: lato("sx"), cfg: ovlCfg(),
    } : null;
    const firma = JSON.stringify(stato);
    if (firma === OVL.firma && !subito) return;
    OVL.firma = firma;
    api("/api/overlay", { stato }).catch(() => {});
  }, subito ? 0 : 120);
}
function overlayDialogo() {
  const c = ovlCfg(), url = location.origin + "/overlay";
  const sq = (t) => (R.dati && R.dati.squadre[t]) || {};
  const opz = (v, l, cur) => `<option value="${v}" ${String(cur) === String(v) ? "selected" : ""}>${l}</option>`;
  dialog(`<h2>Overlay punteggio per OBS</h2>
    <p class="note">In OBS: Sorgenti → + → <b>Browser</b>, incollare l'URL, larghezza 1920, altezza 1080. Lo sfondo è trasparente; il punteggio segue la rilevazione in tempo reale. Le impostazioni valgono subito, senza toccare OBS.</p>
    <div class="ov-t">OBS su questo PC</div>
    <div class="row-actions" style="margin:4px 0 10px"><input type="text" readonly value="${esc(url)}" id="ov-url" style="flex:1"><button id="ov-copia">Copia URL</button><button id="ov-apri" class="ghost">Anteprima</button></div>
    <div class="ov-t">OBS su un altro PC (altra rete)</div>
    <div id="ov-rem" class="ov-rem"></div>
    <div class="ov-g">
      <label>Posizione <select id="ov-pos">${opz("tl", "In alto a sinistra", c.pos)}${opz("tr", "In alto a destra", c.pos)}${opz("tc", "In alto al centro", c.pos)}${opz("bl", "In basso a sinistra", c.pos)}${opz("br", "In basso a destra", c.pos)}${opz("bc", "In basso al centro", c.pos)}</select></label>
      <label>Dimensione <select id="ov-scala">${[0.75, 1, 1.25, 1.5].map((v) => opz(v, Math.round(v * 100) + "%", c.scala)).join("")}</select></label>
      <label>Nomi <select id="ov-nomi">${opz("sigla", "Sigla", c.nomi)}${opz("nome", "Nome completo", c.nomi)}</select></label>
      <label>Ordine <select id="ov-ordine">${opz("casa", "Casa sopra", c.ordine)}${opz("lati", "Squadra di sinistra sopra", c.ordine)}</select></label>
      ${["*", "a"].map((t) => `<label>${esc(sq(t).nome || (t === "*" ? "Casa" : "Ospite"))}<span style="display:flex;gap:6px"><input type="text" id="ov-sig-${t === "*" ? "h" : "a"}" maxlength="6" value="${esc(ovlSigla(t))}" style="width:90px" title="Sigla"><input type="color" id="ov-col-${t === "*" ? "h" : "a"}" value="${esc(c.col[t])}" title="Colore"></span></label>`).join("")}
    </div>
    <div style="display:flex;gap:18px;flex-wrap:wrap;margin-top:10px">
      <label class="chk"><input type="checkbox" id="ov-parz" ${c.parziali ? "checked" : ""}> Parziali dei set</label>
      <label class="chk"><input type="checkbox" id="ov-avv" ${c.avvisi ? "checked" : ""}> Time-out, set point e match point</label>
      <label class="chk"><input type="checkbox" id="ov-vis" ${c.visibile ? "checked" : ""}> Overlay visibile</label>
    </div>
    <div class="row-actions"><div class="grow"></div><button class="primary" onclick="chiudiDialog()">Chiudi</button></div>`);
  const applica = () => {
    const n = {
      pos: $("#ov-pos").value, scala: Number($("#ov-scala").value), nomi: $("#ov-nomi").value, ordine: $("#ov-ordine").value,
      parziali: $("#ov-parz").checked, avvisi: $("#ov-avv").checked, visibile: $("#ov-vis").checked,
      col: { "*": $("#ov-col-h").value, a: $("#ov-col-a").value },
    };
    store.set("overlay.cfg", n);
    for (const [t, id] of [["*", "#ov-sig-h"], ["a", "#ov-sig-a"]]) {
      const q = sq(t);
      store.set("overlay.sigla." + (q.codice || q.nome || t), $(id).value.trim().toUpperCase());
    }
    overlayInvia(true);
  };
  $$("#dlg-card select, #dlg-card input[type=checkbox], #dlg-card input[type=color]").forEach((el) => el.addEventListener("input", applica));
  $$("#ov-sig-h, #ov-sig-a").forEach((el) => el.addEventListener("input", applica));
  $("#ov-copia").onclick = async () => { try { await navigator.clipboard.writeText(url); toast("URL copiato"); } catch (e) { $("#ov-url").select(); } };
  $("#ov-apri").onclick = () => window.open(url + "?prova", "_blank", "width=960,height=540");
  // accesso da un'altra rete: tunnel della Panchina, indirizzo con la chiave dell'overlay (niente PIN)
  let rigenera = false;
  const remoto = (st) => {
    const el = $("#ov-rem");
    if (!el || !st) return;
    if (!st.attiva) {
      el.innerHTML = `<span class="small">Richiede la Panchina attiva (tunnel Cloudflare). L'indirizzo pubblico cambia a ogni avvio della Panchina: da aggiornare in OBS.</span>
        <button id="ov-rem-on" class="primary">Attiva accesso remoto</button>`;
      $("#ov-rem-on").onclick = async () => {
        const pin = store.get("panchina.pin", "") || String(1000 + Math.floor(Math.random() * 9000));
        try {
          remoto(await api("/api/panchina", { azione: "avvia", pin, qualita: store.get("panchina.qualita", 720) }));
          store.set("panchina.pin", pin);
          await panchinaStato(); PAN.firma = ""; panchinaInvia(true);
        } catch (e) { toast(e.message, true); }
      };
    } else if (st.cloudflared === false) {
      el.innerHTML = `<span class="small">Accesso remoto non disponibile: <b>cloudflared</b> non trovato (cartella <code>bin</code> dell'app).</span>`;
    } else if (!st.overlay_url) {
      el.innerHTML = `<span class="small">Tunnel: ${esc(st.tunnel || "in avvio")}…</span>`;
    } else {
      if ($("#ov-rem-url") && $("#ov-rem-url").value === st.overlay_url) return;
      el.innerHTML = `<div class="row-actions" style="margin:0"><input type="text" readonly id="ov-rem-url" value="${esc(st.overlay_url)}" style="flex:1"><button id="ov-rem-copia">Copia URL</button><button id="ov-rem-key" class="ghost" title="Genera una chiave nuova: l'URL attuale smette di funzionare">Nuova chiave</button></div>
        <span class="small">Valido finché la Panchina resta attiva. La chiave nell'indirizzo sostituisce il PIN e dà accesso solo al punteggio.</span>`;
      $("#ov-rem-copia").onclick = async () => { try { await navigator.clipboard.writeText(st.overlay_url); toast("URL copiato"); } catch (e) { $("#ov-rem-url").select(); } };
      $("#ov-rem-key").onclick = async () => {
        if (!rigenera) { rigenera = true; $("#ov-rem-key").textContent = "Confermare: nuova chiave"; return; }
        rigenera = false;
        remoto(await api("/api/panchina", { azione: "overlay-chiave" }));
        toast("Chiave rigenerata: aggiornare l'URL in OBS");
      };
    }
  };
  const giro = async () => {
    if ($("#dlg").classList.contains("hidden") || !$("#ov-rem")) return clearInterval(OVL.poll);
    remoto(await api("/api/panchina").catch(() => null));
  };
  clearInterval(OVL.poll); OVL.poll = setInterval(giro, 1500); giro();
}
$("#b-overlay").onclick = () => overlayDialogo();

function caricaQR() {
  if (window.qrcode) return Promise.resolve(true);
  return new Promise((ok) => {
    const s = document.createElement("script");
    s.src = "/web/lib/qrcode.js";
    s.onload = () => ok(true); s.onerror = () => ok(false);
    document.head.appendChild(s);
  });
}
async function panchina() {
  const s0 = (await panchinaStato()) || {};
  const pin = s0.pin || store.get("panchina.pin", "") || String(1000 + Math.floor(Math.random() * 9000));
  const lanInit = s0.attiva ? !!s0.lan : !!store.get("panchina.lan", false);
  dialog(`<h2>Panchina</h2>
    <p class="note">Pagina web pubblica in sola lettura con la partita aperta: punteggio, formazioni, numeri, tabellino, ultime azioni con il replay, distribuzione del palleggiatore e video dal vivo durante la registrazione dalla telecamera. Accesso con PIN.</p>
    <div class="pan-g">
      <label>PIN <input type="text" id="pan-pin" inputmode="numeric" maxlength="8" value="${esc(pin)}"></label>
      <label>Video <select id="pan-q">
        <option value="480">480p · Palestra / 4G (25 fps, leggero)</option>
        <option value="720">720p · Standard (30 fps)</option>
        <option value="1080">1080p · Alta (30 fps)</option>
      </select></label>
    </div>
    <label class="chk pan-lan"><input type="checkbox" id="pan-lan" ${lanInit ? "checked" : ""}> Accesso anche in rete locale (stesso Wi-Fi o hotspot, stesso PIN)</label>
    <div id="pan-info" class="pan-info"></div>
    <div class="row-actions"><button id="pan-ferma" class="ghost">Ferma la panchina</button><button id="pan-riavvia" class="ghost hidden" title="Riapre il tunnel sullo stesso indirizzo">Riavvia tunnel</button><button id="pan-nuovo" class="ghost hidden" title="Indirizzo e QR nuovi: i tablet collegati vanno ricollegati">Nuovo indirizzo</button><div class="grow"></div><button onclick="chiudiDialog()">Chiudi</button><button class="primary" id="pan-avvia">${s0.attiva ? "Applica" : "Avvia"}</button></div>`);
  const qDef = String(s0.qualita || store.get("panchina.qualita", 720));
  $("#pan-q").value = ["480", "720", "1080"].includes(qDef) ? qDef : "720";
  $("#pan-ferma").classList.toggle("hidden", !s0.attiva);
  let qrUrl = "";
  const badgeTunnel = (s) => {
    const st = s.tunnel || "in avvio";
    const cls = (st === "non raggiungibile" || st === "fermo" || st.startsWith("errore")) ? "err"
      : (st === "riconnessione" || st === "lento" || st === "in avvio" || st === "in pubblicazione" || st.startsWith("download")) ? "warn" : "ok";
    const ms = s.ping_ms != null ? ` · ${s.ping_ms} ms` : "";
    const proto = s.protocollo ? ` · ${s.protocollo.toUpperCase()}` : "";
    const err = s.tunnel_errore && cls !== "ok" ? `<div class="small err">${esc(s.tunnel_errore)}</div>` : "";
    return `<span class="pan-st ${cls}">${esc(st)}${esc(ms)}${esc(proto)}</span>${err}`;
  };
  const rigaVideo = (s) => {
    if (!s.attiva) return "";
    const h = s.hls;
    if (s.video) {
      const det = h ? ` · ${h.altezza}p @${h.fps} fps (${h.encoder || "x264"}${h.speed != null ? ` · ${h.speed}×` : ""})` : "";
      const avv = h && h.errore ? `<div class="small err">${esc(h.errore)}</div>`
        : h && h.lento ? `<div class="small warn">Codifica in ritardo (${h.speed}×): ridurre la qualità a 480p.</div>` : "";
      return `Video dal vivo: <b>attivo</b><span class="small">${esc(det)}</span>${avv}`;
    }
    if (h && h.errore) return `Video dal vivo: <span class="err">${esc(h.errore)}</span>`;
    if (s.registrazione) return "Registrazione avviata prima della Panchina: video disponibile dalla registrazione successiva.";
    return "Video: nessuna registrazione dalla telecamera. Punteggio, azioni e numeri restano visibili.";
  };
  const disegna = async (s) => {
    if (!s || !$("#pan-info")) return;
    pulsantePanchina(s);
    $("#pan-riavvia").classList.toggle("hidden", !s.attiva || s.cloudflared === false);
    $("#pan-nuovo").classList.toggle("hidden", !s.attiva || s.cloudflared === false);
    if (!s.attiva) {
      qrUrl = "";
      $("#pan-info").innerHTML = `<span class="small">Panchina spenta.</span>`;
      return;
    }
    const tunnel = !s.cloudflared ? `Accesso esterno non disponibile: <b>cloudflared</b> non trovato (cartella <code>bin</code> dell'app).`
      : s.url ? `Indirizzo pubblico: <a href="${esc(s.url)}" target="_blank" rel="noopener">${esc(s.url)}</a> ${badgeTunnel(s)}`
        : `Tunnel: ${badgeTunnel(s)}`;
    const lanRiga = s.lan && s.lan_urls && s.lan_urls.length
      ? `<br><span class="small">Rete locale: ${s.lan_urls.map((u) => `<a href="${esc(u)}" target="_blank" rel="noopener">${esc(u)}</a>`).join(" · ")}</span>`
      : "";
    let qrBox = $("#pan-qr");
    if (!qrBox) {
      $("#pan-info").innerHTML = `<div class="pan-qr" id="pan-qr"></div><div class="pan-t" id="pan-t"></div>`;
      qrBox = $("#pan-qr");
    }
    $("#pan-t").innerHTML = `${tunnel}${lanRiga}<br><span class="small">In questo PC: ${esc(s.locale)}</span><br>${rigaVideo(s)}<br>Collegati: <b>${s.spettatori}</b> · PIN <b>${esc(s.pin)}</b>`;
    const targetQr = s.url || (s.lan_urls && s.lan_urls[0]) || "";
    if (targetQr && targetQr !== qrUrl && (await caricaQR()) && $("#pan-qr")) {
      qrUrl = targetQr;
      const q = qrcode(0, "M"); q.addData(targetQr); q.make();
      $("#pan-qr").innerHTML = q.createSvgTag({ cellSize: 4, margin: 2 });
    } else if (!targetQr) {
      qrUrl = "";
      qrBox.innerHTML = "";
    }
  };
  const giro = async () => { if ($("#dlg").classList.contains("hidden") || !$("#pan-info")) return clearInterval(PAN.poll); disegna(await api("/api/panchina").catch(() => null)); };
  clearInterval(PAN.poll); PAN.poll = setInterval(giro, 1500);
  disegna({ ...s0 });
  $("#pan-avvia").onclick = async () => {
    const p = $("#pan-pin").value.trim();
    if (!/^\d{4,8}$/.test(p)) return toast("Il PIN deve avere da 4 a 8 cifre", true);
    const q = Number($("#pan-q").value), lan = $("#pan-lan").checked;
    store.set("panchina.pin", p); store.set("panchina.qualita", q); store.set("panchina.lan", lan);
    try {
      const s = await api("/api/panchina", { azione: "avvia", pin: p, qualita: q, lan });
      PAN.attiva = true; PAN.firma = ""; panchinaInvia(true);
      $("#pan-avvia").textContent = "Applica"; $("#pan-ferma").classList.remove("hidden");
      disegna({ ...s, cloudflared: (await api("/api/panchina")).cloudflared });
    } catch (e) { toast(e.message, true); }
  };
  $("#pan-riavvia").onclick = async () => {
    qrUrl = "";
    try {
      const s = await api("/api/panchina", { azione: "riavvia-tunnel" });
      toast(s.url ? "Tunnel Cloudflare riavviato sullo stesso indirizzo" : "Tunnel Cloudflare riavviato: indirizzo in arrivo");
      disegna({ ...s, cloudflared: true });
    } catch (e) { toast(e.message, true); }
  };
  let nuovoArmato = 0;
  $("#pan-nuovo").onclick = async () => {
    const b = $("#pan-nuovo");
    if (Date.now() - nuovoArmato > 4000) {          // secondo clic entro 4 s: l'indirizzo vecchio smette di funzionare
      nuovoArmato = Date.now(); b.textContent = "Confermare nuovo indirizzo";
      setTimeout(() => { if ($("#pan-nuovo")) $("#pan-nuovo").textContent = "Nuovo indirizzo"; }, 4000);
      return;
    }
    nuovoArmato = 0; b.textContent = "Nuovo indirizzo"; qrUrl = "";
    try {
      const s = await api("/api/panchina", { azione: "nuovo-indirizzo" });
      toast("Indirizzo nuovo in arrivo: i tablet vanno ricollegati con il QR nuovo");
      disegna({ ...s, cloudflared: true });
    } catch (e) { toast(e.message, true); }
  };
  $("#pan-ferma").onclick = async () => {
    await api("/api/panchina", { azione: "ferma" }).catch(() => {});
    PAN.attiva = false; $("#pan-ferma").classList.add("hidden"); $("#pan-riavvia").classList.add("hidden"); $("#pan-nuovo").classList.add("hidden"); $("#pan-avvia").textContent = "Avvia";
    disegna(await api("/api/panchina").catch(() => null));
  };
}
$("#b-panchina").onclick = () => panchina();
panchinaStato();
setInterval(() => { if (PAN.attiva) panchinaStato(); }, 10000);

// ------------------------------------------------------------------ dialoghi
function dialog(html) {
  R.tornaElenco = document.activeElement === $("#codes");   // aperta dall'elenco: chiudendo si torna lì
  $("#dlg-card").innerHTML = html; $("#dlg").classList.remove("hidden");
}
function chiudiDialog() {
  if (typeof Tasti !== "undefined" && Tasti._fermaCap) Tasti._fermaCap();
  $("#dlg").classList.add("hidden"); $("#dlg-card").classList.remove("edit", "imp-dlg", "tasti", "fg-dlg");
  $("#dlg-card").style.maxWidth = "";
  if (typeof dialogoMenu !== "undefined" && dialogoMenu) { dialogoMenu.via(); dialogoMenu = null; }
  if (R.tornaElenco) { R.tornaElenco = false; $("#codes").focus({ preventScroll: true }); } else input.focus();
  if (!R.path && !R.inApertura) location.href = "/";   // nuova partita annullata: niente schermata vuota, si torna alle Partite
}
function rosa(team) { return (R.dati.squadre[team].giocatori || []).slice().sort((a, b) => a.numero - b.numero); }
/* gira la formazione scritta nella finestra di una posizione (richiesta dell'utente): avanti come al cambio
 * palla (chi è in P2 va in P1, P1 in P6…), indietro al contrario; i giocatori si portano dietro i numeri */
function pulsantiRuota(team) {
  const t = team === "*" ? "h" : "a";
  return `<span class="f-ruota"><button class="ghost" data-t="${t}" data-v="-1" title="Ruota indietro di una posizione (P1 torna in P2)">↺</button>`
    + `<button class="ghost" data-t="${t}" data-v="1" title="Ruota avanti di una posizione, come al cambio palla (P2 va in P1)">↻</button></span>`;
}
function collegaRuota() {
  // la casella del palleggiatore è evidenziata, così si vede che gira con gli altri
  const segna = (t) => {
    const s = $(`#f-${t}-s`).value;
    [1, 2, 3, 4, 5, 6].forEach((p) => { const x = $(`#f-${t}-${p}`); x.classList.toggle("pall", s !== "" && x.value === s); });
  };
  for (const t of ["h", "a"]) {
    [1, 2, 3, 4, 5, 6, "s"].forEach((p) => $(`#f-${t}-${p}`).addEventListener("input", () => segna(t)));
    segna(t);
  }
  $$("#dlg .f-ruota button").forEach((b) => b.onclick = () => {
    const t = b.dataset.t, v = Number(b.dataset.v);
    const el = [1, 2, 3, 4, 5, 6].map((p) => $(`#f-${t}-${p}`));
    const vecchi = el.map((x) => x.value);
    el.forEach((x, i) => { x.value = vecchi[(i + (v > 0 ? 1 : 5)) % 6]; });
    segna(t);
  });
}
function formazioni(setScelto) {
  const P = R.P;
  // un set già cominciato (o finito) non si rifà da capo: si correggono le formazioni e si ricalcola il giro
  const giocati = [...new Set(P.rows.filter((r) => /LUp$/.test(r.code)).map((r) => Number(r.f[8])))].sort((a, b) => a - b);
  const conPunti = (s) => P.rows.some((r) => Number(r.f[8]) === s && /^[*a]p/.test(r.code));
  if (setScelto === undefined) setScelto = P.inSet && conPunti(P.set) ? P.set : P.inSet ? P.set : null;
  if (setScelto !== null && (conPunti(setScelto) || setScelto < P.set || !P.inSet)) return correggiFormazioni(setScelto, giocati);
  const prev = P.formazioneSet(P.inSet ? P.set : P.set - 1) || P.formazioneSet(P.set - 1);
  const firstServe = (() => {           // chi ha battuto per primo nel set precedente: ora batte l'altra squadra
    const r = P.rows.find((x) => Number(x.f[8]) === P.set - 1 && /^[*a]\d\dS/.test(x.code));
    return r ? (r.code[0] === "*" ? "a" : "*") : "*";
  })();
  const blocco = (team) => {
    const L = prev ? prev.lineup[team] : [];
    const s = prev ? prev.setters[team] : null;
    const tid = team === "*" ? "h" : "a";
    const cell = (p) => `<label>P${p}<input type="number" min="0" max="99" id="f-${tid}-${p}" value="${L[p - 1] ?? ""}"></label>`;
    return `<div class="tm"><b style="color:var(--${team === "*" ? "home" : "away"})">${esc(R.dati.squadre[team].nome)}</b>${pulsantiRuota(team)}
      <div class="small">Davanti (rete)</div><div class="pos6">${cell(4)}${cell(3)}${cell(2)}</div>
      <div class="small">Dietro</div><div class="pos6">${cell(5)}${cell(6)}${cell(1)}</div>
      <div class="form" style="grid-template-columns:1fr"><label>Palleggiatore<input type="number" id="f-${tid}-s" value="${s ?? ""}"></label></div>
      <div class="roster">${rosa(team).map((g) => `<b>${g.numero}</b> ${esc(g.cognome)}${g.libero ? " (L)" : ""}${g.ruolo === 5 ? " (P)" : ""}`).join(" · ")}</div></div>`;
  };
  const altri = giocati.filter((s) => conPunti(s));
  dialog(`<h2>Formazioni · set ${P.inSet ? P.set : P.set}</h2>
    <p class="note">Numeri di maglia nelle sei posizioni (P1 = chi batte). Proposte: formazioni del set precedente.</p>
    ${altri.length ? `<p class="small">Correggi un set già giocato: ${altri.map((s) => `<a href="#" class="f-set" data-s="${s}" style="color:var(--accent)">set ${s}</a>`).join(" · ")}</p>` : ""}
    <div class="lineup-grid">${blocco("*")}${blocco("a")}</div>
    <div class="form" style="margin-top:12px"><label>Batte per primo<select id="f-srv"><option value="*">${esc(R.dati.squadre["*"].nome)}</option><option value="a">${esc(R.dati.squadre.a.nome)}</option></select></label></div>
    <div class="row-actions"><div class="grow"></div><button onclick="chiudiDialog()">Annulla</button><button class="primary" id="f-ok">Inizia il set</button></div>`);
  $("#f-srv").value = P.set === 1 && !prev ? "*" : firstServe;
  collegaRuota();
  $$("#dlg .f-set").forEach((a) => a.onclick = (e) => { e.preventDefault(); correggiFormazioni(Number(a.dataset.s), giocati); });
  $("#f-ok").onclick = () => {
    const get = (tid) => [1, 2, 3, 4, 5, 6].map((p) => Number($(`#f-${tid}-${p}`).value));
    const lu = { "*": get("h"), a: get("a") };
    const se = { "*": Number($("#f-h-s").value), a: Number($("#f-a-s").value) };
    for (const t of ["*", "a"]) {
      if (lu[t].some((n) => !n && n !== 0) || new Set(lu[t]).size !== 6) return toast(`${R.dati.squadre[t].nome}: 6 numeri diversi richiesti`, true);
      if (!lu[t].includes(se[t])) return toast(`${R.dati.squadre[t].nome}: palleggiatore non in campo`, true);
      const nums = rosa(t).map((g) => g.numero);
      const fuori = lu[t].filter((n) => nums.length && !nums.includes(n));
      // dentro la finestra: niente seconda finestra, il pulsante chiede una seconda pressione
      if (fuori.length && $("#f-ok").dataset.ok !== "1") {
        $("#f-ok").dataset.ok = "1"; $("#f-ok").textContent = "Inizia comunque";
        return toast(`${R.dati.squadre[t].nome}: ${fuori.join(", ")} non presenti nella rosa. Confermare per continuare.`, true);
      }
    }
    if (P.inSet) {                       // rifaccio l'inizio del set (nessun punto ancora giocato)
      const idx = P.rows.findIndex((r) => Number(r.f[8]) === P.set && /LUp$/.test(r.code));
      if (idx >= 0) P.rows.length = idx;
    }
    P.iniziaSet(lu, se, $("#f-srv").value);
    R.dirty = true; chiudiDialog(); render(); salva(true); prefillServe();
  };
}
/* Correzione delle formazioni di un set già cominciato (richiesta dell'utente: "devo poter cambiare le
 * formazioni quando voglio, perché se sbaglio come le modifico? poi devi ricalcolare il giro").
 * I codici scritti non si toccano: si rifanno le righe di inizio set e, riga per riga, la formazione in
 * campo (campi 14-25) e la posizione del palleggiatore (righe z, campi 9-10). In ogni riga si guarda di
 * quante posizioni era girata la formazione vecchia e si gira allo stesso modo quella nuova; i cambi
 * (c20:01) si rifanno sui nuovi numeri. */
function correggiFormazioni(set, giocati) {
  const P = R.P;
  const f0 = P.formazioneSet(set);
  if (!f0) return toast(`Nel set ${set} formazioni non trovate`, true);
  const tid = (t) => (t === "*" ? "h" : "a");
  const blocco = (team) => {
    const L = f0.lineup[team], s = f0.setters[team];
    const cell = (p) => `<label>P${p}<input type="number" min="0" max="99" id="f-${tid(team)}-${p}" value="${L[p - 1] ?? ""}"></label>`;
    return `<div class="tm"><b style="color:var(--${team === "*" ? "home" : "away"})">${esc(R.dati.squadre[team].nome)}</b>${pulsantiRuota(team)}
      <div class="small">Davanti (rete)</div><div class="pos6">${cell(4)}${cell(3)}${cell(2)}</div>
      <div class="small">Dietro</div><div class="pos6">${cell(5)}${cell(6)}${cell(1)}</div>
      <div class="form" style="grid-template-columns:1fr"><label>Palleggiatore<input type="number" id="f-${tid(team)}-s" value="${s ?? ""}"></label></div>
      <div class="roster">${rosa(team).map((g) => `<b>${g.numero}</b> ${esc(g.cognome)}${g.libero ? " (L)" : ""}${g.ruolo === 5 ? " (P)" : ""}`).join(" · ")}</div></div>`;
  };
  const punti = P.rows.filter((r) => Number(r.f[8]) === set && /^[*a]p/.test(r.code)).length;
  dialog(`<h2>Correggi le formazioni</h2>
    <div class="seg" style="margin-bottom:10px">${giocati.map((s) => `<button class="f-set ${s === set ? "on" : ""}" data-s="${s}">set ${s}</button>`).join("")}</div>
    <p class="note">Formazione di partenza del set ${set} (${punti} punti già giocati). Cambiando i numeri il programma
      ricalcola il giro di tutto il set: rotazioni, cambi e posizione del palleggiatore in ogni riga. I codici che hai scritto restano come sono.</p>
    <div class="lineup-grid">${blocco("*")}${blocco("a")}</div>
    <div class="row-actions"><div class="grow"></div><button onclick="chiudiDialog()">Annulla</button><button class="primary" id="f-ok">Correggi e ricalcola</button></div>`);
  $$("#dlg .f-set").forEach((b) => b.onclick = () => correggiFormazioni(Number(b.dataset.s), giocati));
  collegaRuota();
  $("#f-ok").onclick = () => {
    const get = (t) => [1, 2, 3, 4, 5, 6].map((p) => Number($(`#f-${tid(t)}-${p}`).value));
    const lu = { "*": get("*"), a: get("a") };
    const se = { "*": Number($("#f-h-s").value), a: Number($("#f-a-s").value) };
    for (const t of ["*", "a"]) {
      if (lu[t].some((n) => !n && n !== 0) || new Set(lu[t]).size !== 6) return toast(`${R.dati.squadre[t].nome}: 6 numeri diversi richiesti`, true);
      if (!lu[t].includes(se[t])) return toast(`${R.dati.squadre[t].nome}: palleggiatore non in campo`, true);
    }
    let esito;
    try { esito = ricalcolaFormazioni(set, lu, se); } catch (e) { return toast(e.message, true); }
    R.dirty = true; chiudiDialog(); render(); salva(true);
    toast(`Set ${set}: formazioni corrette, ricalcolate ${esito.righe} righe (${esito.cambiate} cambiate)`);
  };
}
/* Ricalcolo del giro di un set: formazioni di partenza nuove (lu, se) e/o un cambio modificato, tolto o
 * aggiunto (mod = {at: riga, team, vecchio: [esce, entra] | null, nuovo: [esce, entra] | null}).
 * Si seguono due catene di formazioni, quella scritta nel file (v) e quella nuova (n): in ogni riga si guarda
 * di quante posizioni era girata la vecchia e si gira allo stesso modo la nuova. I codici scritti non si
 * toccano. Si lavora su una copia delle righe: se qualcosa non torna non cambia niente. */
function ricalcolaFormazioni(set, lu, se, mod) {
  const P = R.P;
  const rows = P.rows.map((r) => ({ code: r.code, f: [...r.f] }));
  const vecchia = P.formazioneSet(set);
  lu = lu || vecchia.lineup; se = se || { ...vecchia.setters };
  const ruota = (L, n) => { let x = [...L]; for (let k = 0; k < ((n % 6) + 6) % 6; k++) x = [...x.slice(1), x[0]]; return x; };
  const pad = (n) => String(n).padStart(2, "0");
  const off = { "*": 14, a: 20 };
  const base = { "*": { v: [...vecchia.lineup["*"]], n: [...lu["*"]] }, a: { v: [...vecchia.lineup.a], n: [...lu.a] } };
  const setter = { ...se }, setterV = { ...vecchia.setters };
  const mostra = { "*": "", a: "" };
  const nuova = { "*": null, a: null };
  const togli = new Set(), rinomina = new Map();
  const sposta = (t, k, o, n, quando) => {
    const j = base[t][k].indexOf(o);
    if (j < 0) throw new Error(`Set ${set}, cambio ${o}→${n}: ${quando} il ${o} non risulta in campo`);
    if (base[t][k].includes(n)) throw new Error(`Nel set ${set}, cambio ${o}→${n}: ${quando} il ${n} è già in campo`);
    base[t][k][j] = n;
  };
  const out = [];
  let nRighe = 0;
  const passa = (r, i) => {
    const f = r.f, code = r.code;
    const qui = mod && mod.at === i;
    let m;
    if ((m = /^([*a])c(\d+):(\d+)/.exec(code))) {
      const t = m[1];
      const vec = qui ? mod.vecchio : [Number(m[2]), Number(m[3])];
      const nuo = qui ? mod.nuovo : vec;
      const pallV = vec && setterV[t] === vec[0], pallN = nuo && setter[t] === nuo[0];
      if (vec) { sposta(t, "v", vec[0], vec[1], "nel file"); if (pallV) setterV[t] = vec[1]; }
      const nuovoPall = qui && mod.pall ? mod.pall : nuo && nuo[1];      // chi palleggia se esce il palleggiatore
      if (nuo) { sposta(t, "n", nuo[0], nuo[1], qui ? "in quel momento" : "con la formazione nuova"); if (pallN) setter[t] = nuovoPall; }
      if (qui) {
        // la riga P subito dopo il cambio (scritta quando esce il palleggiatore) segue il cambio
        const pr = rows[i + 1], mp = pr && /^([*a])P(\d+)$/.exec(pr.code);
        const pAtt = pallV && mp && mp[1] === t;
        if (pAtt && !pallN) { togli.add(i + 1); if (rows[i + 2] && new RegExp(`^\\${t}z\\d$`).test(rows[i + 2].code)) togli.add(i + 2); }
        else if (pAtt && pallN && (mod.pall || Number(mp[2]) === vec[1])) rinomina.set(i + 1, nuovoPall);
        if (!nuo) return false;                      // cambio tolto
        r.code = f[0] = `${t}c${pad(nuo[0])}:${pad(nuo[1])}`;
        if (pallN && !pAtt) {                        // ora esce il palleggiatore: riga P e posizione, come al cambio dal vivo
          mod.dopo = [{ code: `${t}P${nuovoPall}`, f: [...f] }, { code: `${t}z1`, f: [...f] }];
          mod.dopo.forEach((x) => { x.f[0] = x.code; });
        }
      }
    }
    if ((m = /^([*a])P(\d+)/.exec(code))) {
      const t = m[1];
      if (/LUp$/.test(code)) { f[0] = r.code = `${t}P${pad(setter[t])}>LUp`; }
      else {
        if (rinomina.has(i)) r.code = f[0] = `${t}P${rinomina.get(i)}`;
        setter[t] = Number(/^[*a]P(\d+)/.exec(r.code)[1]); setterV[t] = Number(m[2]);
      }
    }
    // formazione in campo della riga: stessa rotazione della vecchia, applicata alla nuova
    for (const t of ["*", "a"]) {
      const L = f.slice(off[t], off[t] + 6).map((x) => String(x).trim());
      if (L.some((x) => x === "")) continue;
      const Ln = L.map(Number);
      let rot = -1;
      for (let k = 0; k < 6 && rot < 0; k++) if (ruota(base[t].v, k).every((x, j) => x === Ln[j])) rot = k;
      if (rot < 0) continue;                         // riga con una formazione che non torna: la lascio com'è
      const N = ruota(base[t].n, rot);
      for (let j = 0; j < 6; j++) f[off[t] + j] = String(N[j]);
      nuova[t] = N;
    }
    // posizione del palleggiatore: righe z (anche quella di inizio set) e campi 9-10
    if ((m = /^([*a])z(\d)/.exec(r.code))) {
      const t = m[1], N = nuova[t] || base[t].n, pos = N.indexOf(setter[t]) + 1;
      if (pos > 0) { r.code = f[0] = `${t}z${pos}` + (/LUp$/.test(r.code) ? ">LUp" : r.code.slice(3)); mostra[t] = String(pos); }
    }
    if (mostra["*"] !== "") f[9] = mostra["*"];
    if (mostra.a !== "") f[10] = mostra.a;
    return true;
  };
  rows.forEach((r, i) => {
    if (Number(r.f[8]) !== set) { out.push(r); return; }
    if (togli.has(i)) return;
    nRighe++;
    if (passa(r, i)) out.push(r);
    if (mod && mod.at === i && mod.dopo) { mod.dopo.forEach((x) => { if (passa(x, -1)) out.push(x); }); mod.dopo = null; }
  });
  const prima = new Set(P.rows.map((r) => r.f.join(";")));
  const rally = P.rally, serving = P.serving;
  P.riprendi(out.map((r) => r.f));
  if (set === P.set) { P.rally = rally; if (serving) P.serving = serving; }
  return { righe: nRighe, cambiate: out.filter((r) => !prima.has(r.f.join(";"))).length };
}
/* formazione in campo e palleggiatore di una squadra nella riga k (campi 14-25 e ultima riga P del set) */
function formazioneRiga(k, t) {
  const rows = R.P.rows, o = t === "*" ? 14 : 20;
  const L = rows[k].f.slice(o, o + 6).map(Number);
  let s = null;
  for (let j = 0; j <= k; j++) {
    if (rows[j].f[8] !== rows[k].f[8]) continue;
    const m = /^([*a])P(\d+)/.exec(rows[j].code);
    if (m && m[1] === t) s = Number(m[2]);
  }
  return { L, s };
}
/* cambi del set in corso: chi è entrato al posto di chi (entrato → titolare). Un giocatore entrato può uscire
 * solo per far rientrare quello che ha sostituito: la finestra lo propone già (richiesta dell'utente 2026-10-18) */
function sostituzioniSet(team) {
  const P = R.P, map = new Map();
  P.rows.forEach((r) => {
    const m = /^([*a])c(\d+):(\d+)/.exec(r.code);
    if (!m || m[1] !== team || Number(r.f[8]) !== P.set) return;
    const o = Number(m[2]), n = Number(m[3]);
    if (map.get(o) === n) map.delete(o); else map.set(n, o);
  });
  return map;
}
/* nuovo palleggiatore proposto quando esce il palleggiatore: chi entra con ruolo 5 nella rosa (doppio cambio:
 * il palleggiatore di riserva entra al posto dell'opposto), se no chi entra al suo posto */
function palleggiatoreProposto(team, pairs, setter) {
  const ruolo = (n) => ((R.dati.squadre[team].giocatori || []).find((g) => g.numero === n) || {}).ruolo;
  const p = pairs.find(([, n]) => ruolo(n) === 5);
  if (p) return p[1];
  const s = pairs.find(([o]) => o === setter);
  return s ? s[1] : null;
}
/* applica uno o più cambi insieme (doppio cambio). Se esce il palleggiatore: righe c… di tutti i cambi, poi
 * P<nuovo> e la sua posizione, come DV4 (*c17:27 + *P8 nei file veri) */
function applicaCambi(team, pairs, nuovoPall) {
  const P = R.P, setterOut = pairs.some(([o]) => P.setter[team] === o);
  const salvaRows = P.rows.length, salvaL = [...P.lineup[team]], salvaS = P.setter[team], salvaSub = P.subs[team];
  try {
    for (const [o, n] of pairs) P.cambio(team, o, n, P.setter[team] === o ? null : undefined);
    if (setterOut) {
      const nuovo = nuovoPall ?? palleggiatoreProposto(team, pairs, salvaS);
      if (!P.lineup[team].includes(nuovo)) throw new Error(`Il nuovo palleggiatore ${nuovo} non è in campo`);
      P.palleggiatore(team, nuovo);
    }
  } catch (e) {
    P.rows.length = salvaRows; P.lineup[team] = salvaL; P.setter[team] = salvaS; P.subs[team] = salvaSub;
    throw e;
  }
}
function cambio(team, esce) {
  const P = R.P;
  if (!P.inSet) return toast("Il set non è iniziato", true);
  const inCampo = P.lineup[team];
  const sost = sostituzioniSet(team);
  const panca = rosa(team).filter((g) => !inCampo.includes(g.numero) && !g.libero);
  // con un codice selezionato nell'elenco (non l'ultima riga) il cambio si può inserire lì: cambio dimenticato
  const sel = R.selRow, rows = P.rows;
  const dopo = sel !== null && sel < rows.length - 1 && rows[sel] && Number(rows[sel].f[8]) === P.set && !/^\*\*/.test(rows[sel].code);
  const riga = (k) => `<div class="form c-coppia" data-k="${k}" style="grid-template-columns:1fr 1fr">
      <label>Esce${k ? " (2° cambio)" : ""}<select class="c-out">${inCampo.map((n) => `<option value="${n}">${n} ${esc(nomeG(team, n))}${P.setter[team] === n ? " (palleggiatore)" : ""}${sost.has(n) ? ` · entrato per il ${sost.get(n)}` : ""}</option>`).join("")}</select></label>
      <label>Entra<span style="display:flex;gap:6px"><select class="c-in" style="flex:1">${panca.map((g) => `<option value="${g.numero}">${g.numero} ${esc(g.cognome)}${[...sost.values()].includes(g.numero) ? " · sostituito" : ""}</option>`).join("")}<option value="altro">altro numero…</option></select>
        <input type="number" class="c-altro hidden" min="0" max="99" placeholder="N." style="width:70px"></span></label>
    </div>`;
  dialog(`<h2>Cambio · ${esc(R.dati.squadre[team].nome)}</h2>
    <div id="c-coppie">${riga(0)}</div>
    <div class="row-actions" style="margin-top:0"><button class="ghost" id="c-due" title="Due cambi insieme, es. palleggiatore e opposto">+ Doppio cambio</button><div class="grow"></div></div>
    <div class="form hidden" id="c-set-box" style="grid-template-columns:1fr"><label>Esce il palleggiatore: nuovo palleggiatore<select id="c-set"></select></label></div>
    <p class="note" id="c-nota"></p>
    <div class="row-actions">${dopo ? `<button class="ghost" id="c-dopo" title="Cambio registrato in ritardo: inserimento dopo la riga selezionata e ricalcolo del giro del set">Inserisci dopo la riga selezionata…</button>` : ""}
      <div class="grow"></div><button onclick="chiudiDialog()">Annulla</button><button class="primary" id="c-ok">Conferma cambio</button></div>`);
  if (dopo) $("#c-dopo").onclick = () => modificaCambio(sel, { team });
  const coppie = () => $$("#c-coppie .c-coppia").map((el) => {
    const s = el.querySelector(".c-in");
    const inn = s.value === "altro" ? el.querySelector(".c-altro").value : s.value;
    return [Number(el.querySelector(".c-out").value), inn === "" ? NaN : Number(inn)];
  });
  // rientro: chi è entrato nel set può uscire solo per chi ha sostituito, che si seleziona da solo
  const rientro = (el) => {
    const out = Number(el.querySelector(".c-out").value), s = el.querySelector(".c-in");
    if (!sost.has(out)) return;
    const t = sost.get(out);
    if (![...s.options].some((o) => Number(o.value) === t && o.value !== "altro"))
      s.insertAdjacentHTML("afterbegin", `<option value="${t}">${t} ${esc(nomeG(team, t))}</option>`);
    s.value = String(t);
    el.querySelector(".c-altro").classList.add("hidden");
  };
  const upd = () => {
    const pairs = coppie();
    const setterOut = pairs.some(([o]) => P.setter[team] === o);
    $("#c-set-box").classList.toggle("hidden", !setterOut);
    if (setterOut) {
      const after = inCampo.map((n) => { const p = pairs.find(([o]) => o === n); return p ? p[1] : n; }).filter((n) => !Number.isNaN(n));
      const prop = palleggiatoreProposto(team, pairs, P.setter[team]);
      const prima = $("#c-set").value;
      $("#c-set").innerHTML = after.map((n) => `<option value="${n}">${n} ${esc(nomeG(team, n))}</option>`).join("");
      $("#c-set").value = after.includes(Number(prima)) && $("#c-set").dataset.toccato ? prima : String(prop);
    }
    const note = pairs.filter(([o, n]) => sost.has(o) && sost.get(o) !== n).map(([o]) => `il ${o} è entrato per il ${sost.get(o)}: uscita consentita solo per il rientro del titolare`);
    $("#c-nota").textContent = note.join(" · ");
  };
  const collega = (el) => {
    el.querySelector(".c-out").onchange = () => { rientro(el); upd(); };
    el.querySelector(".c-in").onchange = () => {
      const altro = el.querySelector(".c-in").value === "altro";
      el.querySelector(".c-altro").classList.toggle("hidden", !altro);
      if (altro) el.querySelector(".c-altro").focus();
      upd();
    };
    el.querySelector(".c-altro").oninput = upd;
  };
  const primo = $("#c-coppie .c-coppia");
  if (esce !== undefined) primo.querySelector(".c-out").value = String(esce);
  collega(primo); rientro(primo);
  $("#c-set").onchange = () => { $("#c-set").dataset.toccato = "1"; };
  $("#c-due").onclick = () => {
    if ($$("#c-coppie .c-coppia").length >= 2) return;
    $("#c-coppie").insertAdjacentHTML("beforeend", riga(1));
    const el = $$("#c-coppie .c-coppia")[1], [o0, n0] = coppie()[0];
    // il secondo cambio propone un altro giocatore in campo e un'altra riserva
    const so = el.querySelector(".c-out"), si = el.querySelector(".c-in");
    // palleggiatore e opposto (tre posizioni più in là in rotazione): il doppio cambio tipico
    const iP = inCampo.indexOf(P.setter[team]), opp = iP >= 0 ? inCampo[(iP + 3) % 6] : null;
    so.value = String(o0 === P.setter[team] ? opp : o0 === opp ? P.setter[team] : inCampo.find((n) => n !== o0));
    const altra = [...si.options].find((x) => x.value !== "altro" && Number(x.value) !== n0);
    if (altra) si.value = altra.value;
    collega(el); rientro(el); upd();
    $("#c-due").classList.add("hidden");
  };
  upd();
  $("#c-ok").onclick = () => {
    const pairs = coppie();
    if (pairs.some(([, n]) => Number.isNaN(n))) return toast("Selezionare chi entra", true);
    if (new Set(pairs.map((p) => p[0])).size !== pairs.length) return toast("Lo stesso giocatore esce due volte", true);
    if (new Set(pairs.map((p) => p[1])).size !== pairs.length) return toast("Lo stesso giocatore entra due volte", true);
    const sbagliato = pairs.find(([o, n]) => sost.has(o) && sost.get(o) !== n);
    if (sbagliato) return toast(`Il ${sbagliato[0]} è entrato per il ${sost.get(sbagliato[0])}: uscita consentita solo per il rientro del titolare`, true);
    const pall = $("#c-set-box").classList.contains("hidden") ? undefined : Number($("#c-set").value);
    const intatta = battutaIntatta();
    try { applicaCambi(team, pairs, pall); } catch (e) { return toast(e.message, true); }
    R.dirty = true; chiudiDialog(); render(); salva(true); riproponiBattuta(intatta);
    toast(`Cambio ${R.dati.squadre[team].nome}: ${pairs.map((p) => p.join("→")).join(", ")}${pall !== undefined ? ` · palleggiatore ${pall}` : ""}`);
  };
}
/* Modifica di un cambio già scritto (richiesta dell'utente 2026-10-18: "possibilità di modificare i cambi"):
 * chi esce e chi entra, oppure togliere il cambio. Con opz.team: cambio nuovo da inserire dopo la riga i.
 * Il giro del set si ricalcola (formazione in campo di ogni riga, posizione del palleggiatore, cambi dopo). */
function modificaCambio(i, opz = {}) {
  const P = R.P, rows = P.rows;
  const nuovoCambio = !!opz.team;
  const m = nuovoCambio ? null : /^([*a])c(\d+):(\d+)/.exec(rows[i].code);
  const team = nuovoCambio ? opz.team : m[1];
  const vecchio = m ? [Number(m[2]), Number(m[3])] : null;
  const set = Number(rows[i].f[8]);
  // in campo subito prima del cambio (per un cambio nuovo: nella riga selezionata)
  const { L, s } = formazioneRiga(nuovoCambio ? i : i - 1, team);
  const panca = rosa(team).filter((g) => !g.libero && (!L.includes(g.numero) || (vecchio && g.numero === vecchio[1])));
  if (vecchio && !panca.some((g) => g.numero === vecchio[1])) panca.unshift({ numero: vecchio[1], cognome: nomeG(team, vecchio[1]) });
  const sc = /^([*a])p(\d+):(\d+)/;
  let k = i; while (k >= 0 && !(sc.test(rows[k].code) && Number(rows[k].f[8]) === set)) k--;
  const pt = k >= 0 ? sc.exec(rows[k].code) : null;
  const quando = `set ${set}, ${pt ? `${+pt[2]}-${+pt[3]}` : "inizio set"}`;
  dialog(`<h2>${nuovoCambio ? "Inserisci un cambio" : "Modifica cambio"} · ${esc(R.dati.squadre[team].nome)}</h2>
    <p class="small" style="margin:0 0 8px">${esc(quando)}${vecchio ? ` · nel file: esce ${vecchio[0]}, entra ${vecchio[1]}` : ` · dopo la riga ${i + 1} (${esc(rows[i].code.replace(/~+$/, ""))})`}</p>
    <div class="form" style="grid-template-columns:1fr 1fr">
      <label>Esce<select id="mc-out">${L.map((n) => `<option value="${n}" ${vecchio && n === vecchio[0] ? "selected" : ""}>${n} ${esc(nomeG(team, n))}${s === n ? " (palleggiatore)" : ""}</option>`).join("")}</select></label>
      <label>Entra<select id="mc-in">${panca.map((g) => `<option value="${g.numero}" ${vecchio && g.numero === vecchio[1] ? "selected" : ""}>${g.numero} ${esc(g.cognome)}</option>`).join("")}</select></label>
    </div>
    <div class="form hidden" id="mc-pall-box" style="grid-template-columns:1fr"><label>Esce il palleggiatore: nuovo palleggiatore<select id="mc-pall"></select></label></div>
    <p class="note">Il giro del set ${set} viene ricalcolato: formazione in campo di ogni riga, posizione del palleggiatore e cambi successivi. I codici restano invariati.</p>
    <div class="row-actions">${vecchio ? `<button id="mc-del" style="color:var(--bad)">Elimina il cambio</button>` : ""}<div class="grow"></div>
      <button onclick="chiudiDialog()">Annulla</button><button class="primary" id="mc-ok">${nuovoCambio ? "Inserisci e ricalcola" : "Salva e ricalcola"}</button></div>`);
  if (vecchio && !L.includes(vecchio[0])) $("#mc-out").insertAdjacentHTML("afterbegin", `<option value="${vecchio[0]}" selected>${vecchio[0]} ${esc(nomeG(team, vecchio[0]))} (non in campo)</option>`);
  // riga P subito dopo il cambio nel file (doppio cambio: il nuovo palleggiatore non è sempre chi entra)
  const pDopo = vecchio && rows[i + 1] && new RegExp(`^\\${team}P(\\d+)$`).exec(rows[i + 1].code);
  const intatta = battutaIntatta();
  const updPall = () => {
    const out = Number($("#mc-out").value), inn = Number($("#mc-in").value);
    $("#mc-pall-box").classList.toggle("hidden", out !== s);
    if (out !== s) return;
    const dopoC = L.map((n) => (n === out ? inn : n)), cur = pDopo && dopoC.includes(+pDopo[1]) ? +pDopo[1] : inn;
    $("#mc-pall").innerHTML = dopoC.map((n) => `<option value="${n}" ${n === cur ? "selected" : ""}>${n} ${esc(nomeG(team, n))}</option>`).join("");
  };
  $("#mc-out").onchange = updPall; $("#mc-in").onchange = updPall; updPall();
  const esegui = (nuovo) => {
    const salvaRows = P.rows;
    let at = i, esito;
    try {
      if (nuovoCambio) {
        const f = [...rows[i].f];
        for (let j = 1; j <= 6; j++) f[j] = "";
        f[0] = `${team}c00:00`;
        P.rows = [...rows.slice(0, i + 1), { code: f[0], f }, ...rows.slice(i + 1)];
        at = i + 1;
      }
      const pall = nuovo && nuovo[0] === s ? Number($("#mc-pall").value) : null;
      esito = ricalcolaFormazioni(set, null, null, { at, team, vecchio, nuovo, pall });
    } catch (e) { P.rows = salvaRows; return toast(e.message, true); }
    R.dirty = true; chiudiDialog();
    R.selRow = nuovo ? Math.min(at, P.rows.length - 1) : null; R.nRighe = P.rows.length;
    render(); salva(true); riproponiBattuta(intatta);
    toast(`${nuovo ? `Cambio ${nuovo[0]}→${nuovo[1]}` : "Cambio eliminato"} · set ${set}: ${esito.cambiate} righe ricalcolate`);
  };
  $("#mc-ok").onclick = () => {
    const nuovo = [Number($("#mc-out").value), Number($("#mc-in").value)];
    if (!nuovo[1] && nuovo[1] !== 0) return toast("Selezionare chi entra", true);
    if (vecchio && nuovo[0] === vecchio[0] && nuovo[1] === vecchio[1]) return chiudiDialog();
    esegui(nuovo);
  };
  if (vecchio) $("#mc-del").onclick = () => esegui(null);
}

/* ------------------------------------------------------------------ cartellini
 * Richiesta dell'utente 2026-10-18. Nel .dvw sono righe di commento ">" (DV4 le accetta: ">ROT" in un file
 * vero), ">CARTELLINO <tipo> <squadra><numero | ALL = allenatore | SQ = squadra>". La penalità (rosso e
 * penalità per ritardo) dà il punto e la battuta agli avversari: subito dopo la riga del cartellino si chiude
 * uno scambio senza codici, come un punto assegnato a mano. */
const CARTELLINI = [
  { k: "GIALLO", et: "Avvertimento", nota: "cartellino giallo · nessun punto", ico: "giallo" },
  { k: "ROSSO", et: "Penalità", nota: "cartellino rosso · punto e battuta agli avversari", ico: "rosso", pen: true },
  { k: "ESPULSIONE", et: "Espulsione", nota: "giallo e rosso insieme · fuori per il resto del set", ico: "esp" },
  { k: "SQUALIFICA", et: "Squalifica", nota: "giallo e rosso separati · fuori per il resto della partita", ico: "squ" },
  { k: "RITARDO-AVV", et: "Avvertimento per ritardo", nota: "nessun punto", ico: "giallo", rit: true },
  { k: "RITARDO-PEN", et: "Penalità per ritardo", nota: "punto e battuta agli avversari", ico: "rosso", pen: true, rit: true },
  /* fallo di formazione (richiesta dell'utente 2026-11-10): non è un cartellino, riga ">FALLO FORMAZIONE <squadra>";
   * come la penalità chiude uno scambio senza codici con punto e battuta agli avversari */
  { k: "FALLO-FORMAZIONE", et: "Fallo di formazione", nota: "fallo di posizione o di rotazione · punto e battuta agli avversari", ico: "fallo", pen: true, sq: true },
];
function rigaCartellino(d, team, dest) { return d.k === "FALLO-FORMAZIONE" ? `FALLO FORMAZIONE ${team}` : `CARTELLINO ${d.k} ${team}${dest}`; }
function leggiCartellino(code) {
  const f = /^>FALLO FORMAZIONE ([*a])$/.exec(code || "");
  if (f) return { def: CARTELLINI.find((x) => x.k === "FALLO-FORMAZIONE"), team: f[1], dest: "SQ" };
  const m = /^>CARTELLINO (\S+) ([*a])(\d\d|ALL|SQ)$/.exec(code || "");
  const def = m && CARTELLINI.find((x) => x.k === m[1]);
  return def ? { def, team: m[2], dest: m[3] } : null;
}
function destCartellino(team, dest) {
  if (dest === "ALL") return "Allenatore";
  if (dest === "SQ") return "Squadra";
  return `${+dest} ${nomeG(team, +dest)}`.trim();
}
/* i = riga del cartellino da modificare (assente = cartellino nuovo) */
function cartellino(team, i) {
  const P = R.P;
  /* momento: con una riga selezionata nell'elenco codici (non l'ultima) il cartellino si inserisce dopo quella
   * riga, con il suo set, il suo tempo e la formazione in campo di allora (richiesta dell'utente 2026-10-18) */
  const sel = i === undefined && R.selRow !== null && R.selRow < P.rows.length - 1 && P.rows[R.selRow] ? R.selRow : null;
  if (!P.inSet && i === undefined && sel === null) return toast("Il set non è iniziato", true);
  const vecchio = i !== undefined ? leggiCartellino(P.rows[i].code) : null;
  if (vecchio) team = vecchio.team;
  const st = { tipo: vecchio ? vecchio.def.k : "GIALLO", dest: vecchio ? vecchio.dest : "" };
  const inCampo = i !== undefined ? formazioneRiga(i, team).L : sel !== null ? formazioneRiga(sel, team).L : P.lineup[team];
  const sc = /^([*a])p(\d+):(\d+)/;
  const descrMomento = (k) => {
    const set = P.rows[k].f[8];
    let j = k; while (j >= 0 && !(sc.test(P.rows[j].code) && P.rows[j].f[8] === set)) j--;
    const pt = j >= 0 ? sc.exec(P.rows[j].code) : null;
    const t = P.rows[k].f[12] !== "" && P.rows[k].f[12] !== undefined ? " · " + fmtT(Number(P.rows[k].f[12])) : "";
    return `set ${set}, ${pt ? `${+pt[2]}-${+pt[3]}` : "inizio set"}${t}`;
  };
  const giocatori = rosa(team).sort((a, b) => (inCampo.includes(b.numero) - inCampo.includes(a.numero)) || a.numero - b.numero);
  const nome = R.dati.squadre[team].nome;
  dialog(`<h2>${vecchio ? (vecchio.def.sq ? "Modifica fallo" : "Modifica cartellino") : "Cartellino o fallo"} · <span style="color:var(--${team === "*" ? "home" : "away"})">${esc(nome)}</span></h2>
    <div class="cart-tipi">${CARTELLINI.map((x) => `<button data-k="${x.k}"><i class="cart-ico ${x.ico}"></i><span>${esc(x.et)}<small>${esc(x.nota)}</small></span></button>`).join("")}</div>
    <div class="form" style="grid-template-columns:1fr"><label>Destinatario<select id="ca-dest">
      <option value="SQ">Squadra</option><option value="ALL">Allenatore${R.dati.squadre[team].allenatore ? " · " + esc(R.dati.squadre[team].allenatore) : ""}</option>
      ${giocatori.map((g) => `<option value="${String(g.numero).padStart(2, "0")}">${g.numero} ${esc(g.cognome)}${inCampo.includes(g.numero) ? " · in campo" : ""}${g.libero ? " (L)" : ""}</option>`).join("")}
    </select></label></div>
    ${sel !== null ? `<div class="form" style="grid-template-columns:1fr"><label>Momento<select id="ca-quando">
      <option value="sel">Dopo la riga selezionata · ${esc(descrMomento(sel))} · ${esc(P.rows[sel].code.replace(/~+$/, ""))}</option>
      ${P.inSet ? `<option value="ora">Adesso · fine dell'elenco</option>` : ""}</select></label></div>` : ""}
    <p class="note" id="ca-nota"></p>
    <div class="row-actions">${vecchio ? `<button id="ca-del" style="color:var(--bad)">Elimina il cartellino</button>` : ""}<div class="grow"></div>
      <button onclick="chiudiDialog()">Annulla</button><button class="primary" id="ca-ok">${vecchio ? "Salva" : "Registra"}</button></div>`);
  const upd = () => {
    const d = CARTELLINI.find((x) => x.k === st.tipo);
    $$("#dlg .cart-tipi button").forEach((b) => {
      b.classList.toggle("on", b.dataset.k === st.tipo);
      // modificando non si passa fra cartellini con e senza punto: il punto è già nelle righe
      b.disabled = !!vecchio && !!CARTELLINI.find((x) => x.k === b.dataset.k).pen !== !!vecchio.def.pen;
    });
    $("#ca-dest").disabled = !!d.sq;
    const passato = sel !== null && $("#ca-quando").value === "sel";
    $("#ca-nota").textContent = d.pen
      ? (vecchio ? "Il punto di penalità resta nelle righe." : passato ? "Nel passato si registra solo il cartellino: il punteggio già scritto non cambia (un punto in più sposterebbe tutti i punteggi successivi)." + (P.inSet ? " Il punto di penalità con battuta e rotazione si aggiunge solo con \"Adesso\"." : "")
        : `Punto e battuta a ${R.dati.squadre[team === "*" ? "a" : "*"].nome}. Richiede l'azione in corso vuota.`)
      : (["ESPULSIONE", "SQUALIFICA"].includes(d.k) && !vecchio ? "Dopo la registrazione si apre il cambio del giocatore, se è in campo." : "");
  };
  $$("#dlg .cart-tipi button").forEach((b) => b.onclick = () => {
    st.tipo = b.dataset.k;
    const d = CARTELLINI.find((x) => x.k === st.tipo);
    if (d.rit || d.sq) $("#ca-dest").value = "SQ"; else if ($("#ca-dest").value === "SQ") $("#ca-dest").value = giocatori.length ? String(giocatori[0].numero).padStart(2, "0") : "ALL";
    upd();
  });
  $("#ca-dest").value = st.dest || (giocatori.length ? String(giocatori[0].numero).padStart(2, "0") : "ALL");
  if (sel !== null) $("#ca-quando").onchange = upd;
  upd();
  if (vecchio) $("#ca-del").onclick = () => {
    P.rows.splice(i, 1);
    R.selRow = null; R.dirty = true; chiudiDialog(); render(); salva(true);
    toast("Cartellino eliminato" + (vecchio.def.pen ? ": il punto di penalità resta (rimozione con Annulla punto, se è l'ultimo)" : ""));
  };
  $("#ca-ok").onclick = () => {
    const d = CARTELLINI.find((x) => x.k === st.tipo), dest = $("#ca-dest").value;
    const testo = rigaCartellino(d, team, dest);
    if (vecchio) {
      const r = P.rows[i]; r.code = r.f[0] = ">" + testo;
      R.dirty = true; chiudiDialog(); render(); salva(true);
      return toast(`${d.et} · ${destCartellino(team, dest)}`);
    }
    if (sel !== null && $("#ca-quando").value === "sel") {
      const f = [...P.rows[sel].f];
      for (let j = 1; j <= 6; j++) f[j] = "";
      f[0] = ">" + testo;
      P.rows.splice(sel + 1, 0, { code: f[0], f, meta: null });
      R.dirty = true; chiudiDialog();
      R.selRow = sel + 1; R.nRighe = P.rows.length;
      render(); selectRow(sel + 1, false, false); evidenzia(sel + 1); salva(true);
      return toast(`${d.et} · ${destCartellino(team, dest)} · ${nome} · inserito: ${descrMomento(sel + 1)}${d.pen ? " · punteggio invariato" : ""}`);
    }
    if (d.pen) {
      const proposta = R.attesaS && input.value === R.proposta;
      if (P.rally.length || (input.value.trim() && !proposta)) return toast("Penalità: prima chiudere o svuotare l'azione in corso", true);
      if (!P.serving) return toast("Battuta non assegnata: \"Cambia battuta\" prima della penalità", true);
      if (proposta) pulisci();
    }
    P.commento(testo);
    const avv = team === "*" ? "a" : "*";
    if (d.pen) {
      try { P.puntoA(avv); } catch (e) { P.rows.pop(); return toast(e.message, true); }
    }
    R.dirty = true; chiudiDialog();
    if (d.pen && !P.inSet) fineSet();
    render(); salva(true);
    if (d.pen && P.inSet) prefillServe();
    toast(`${d.et} · ${destCartellino(team, dest)} · ${nome}${d.pen ? ` · punto a ${R.dati.squadre[avv].nome}` : ""}`);
    if (["ESPULSIONE", "SQUALIFICA"].includes(d.k) && /^\d+$/.test(dest) && P.lineup[team].includes(+dest)) setTimeout(() => cambio(team, +dest), 250);
  };
}

/* ------------------------------------------------------------------ modifica squadra (richiesta dell'utente 2026-10-25)
 * Dati della squadra e rosa intera: giocatori aggiunti o tolti, numero, cognome, nome, ruolo, libero, capitano.
 * Cambiando un numero di maglia il server rinumera tutti i riferimenti della squadra (codici, formazioni in campo,
 * cambi, righe del palleggiatore, cartellini) nello scout e negli altri file della partita (squadra_partita.py),
 * poi la partita si riapre. Un giocatore tolto che compare nella partita richiede a chi passano i riferimenti. */
function riferimentiSquadra(team) {
  const ref = new Map(), o = team === "*" ? 14 : 20;
  const add = (n, k) => { const x = ref.get(n) || { codici: 0, campo: 0, altro: 0 }; x[k]++; ref.set(n, x); };
  for (const r of R.P.rows) {
    const c = r.code || "";
    let m;
    if ((m = /^([*a])(\d\d)[SREABDF]/.exec(c)) && m[1] === team) add(+m[2], "codici");
    else if ((m = /^([*a])P(\d+)/.exec(c)) && m[1] === team) add(+m[2], "altro");
    else if ((m = /^([*a])c(\d+):(\d+)/.exec(c)) && m[1] === team) { add(+m[2], "altro"); add(+m[3], "altro"); }
    else if ((m = /^>CARTELLINO \S+ ([*a])(\d\d)$/.exec(c)) && m[1] === team) add(+m[2], "altro");
    new Set(r.f.slice(o, o + 6).map((x) => String(x).trim()).filter((x) => /^\d+$/.test(x))).forEach((x) => add(+x, "campo"));
  }
  return ref;
}
function codiceAtleta(g) {
  const p = (s) => (s || "").normalize("NFD").replace(/[^A-Za-z]/g, "").toUpperCase().slice(0, 3);
  return p(g.cognome) && p(g.nome) ? `${p(g.cognome)}-${p(g.nome)}` : p(g.cognome);
}
/* avviso nella scelta dei colori: due colori troppo vicini non distinguono le squadre */
function notaColoriSimili(hCasa, hOsp) {
  const h = { "*": hCasa.toLowerCase(), a: hOsp.toLowerCase() };
  const c = coloriPartita({ "*": { colore: toTcolor(h["*"]) }, a: { colore: toTcolor(h.a) } });
  const sost = ["*", "a"].some((t) => c[t] === COLORE_DEF[t] && h[t] !== COLORE_DEF[t]);
  return sost ? (h["*"] === "#ffffff" || h.a === "#ffffff" || h["*"] === "#000000" || h.a === "#000000"
    ? "Bianco e nero puri sono i valori di DataVolley per «colore non scelto»: in SpikeLabs si usano i colori predefiniti. Un grigio molto chiaro o molto scuro vale come colore scelto."
    : "Colori troppo simili: in SpikeLabs si usano i colori predefiniti di casa e ospite. Nel .dvw restano quelli scelti.") : "";
}
/* Dati della partita dopo la creazione: [3MATCH], [3MORE] e colori delle squadre, in tutti i file della partita */
async function datiPartita() {
  if (!R.P || !R.path || R.incorporato) return;
  const m = R.dati.meta, sq = R.dati.squadre;
  const d = /^(\d\d)\/(\d\d)\/(\d{4})$/.exec(m.data || "");
  const ora = /^(\d\d)\.(\d\d)/.exec(m.ora || "");
  const tipi = ["", "Interno", "Esterno"]; if (m.tipo && !tipi.includes(m.tipo)) tipi.push(m.tipo);
  const campo = (id, t, v, extra = "") => `<label>${t}<input type="text" id="dp-${id}" value="${esc(v || "")}" ${extra}></label>`;
  dialog(`<h2>Dati partita</h2>
    <div class="form" style="grid-template-columns:1fr 1fr 1fr">
      <label>Data<input type="date" id="dp-data" value="${d ? `${d[3]}-${d[2]}-${d[1]}` : ""}"></label>
      <label>Ora<input type="time" id="dp-ora" value="${ora ? `${ora[1]}:${ora[2]}` : ""}"></label>
      ${campo("annata", "Annata", m.annata)}
      ${campo("competizione", "Competizione", m.competizione)}
      ${campo("fase", "Fase", m.fase)}
      ${campo("giornata", "Giornata", m.giornata)}
      <label>Tipo d'incontro<select id="dp-tipo">${tipi.map((t) => `<option value="${esc(t)}" ${t === (m.tipo || "") ? "selected" : ""}>${t ? esc(t) : "—"}</option>`).join("")}</select></label>
      ${campo("numero", "Numero dell'incontro", m.numero)}
      ${campo("spettatori", "Spettatori", m.spettatori, 'inputmode="numeric"')}
      ${campo("citta", "Città", m.citta)}
      ${campo("impianto", "Impianto", m.impianto)}
      ${campo("incasso", "Incasso", m.incasso, 'inputmode="numeric"')}
      ${campo("arbitri", "Arbitri", m.arbitri)}
      ${campo("scoutman", "Scoutman", m.scoutman)}
      <span></span>
      <label>Colore ${esc(sq["*"].nome)}<input type="color" id="dp-col-h" value="${coloreProposto(sq["*"].colore, "*")}"></label>
      <label>Colore ${esc(sq.a.nome)}<input type="color" id="dp-col-a" value="${coloreProposto(sq.a.colore, "a")}"></label>
    </div>
    <p class="note" id="dp-nota"></p>
    <p class="note">Le modifiche valgono per tutti i file della partita (scout, File corretto, file sync). Il nome del file non cambia.</p>
    <p class="note" id="dp-err" style="color:var(--bad)"></p>
    <div class="row-actions"><div class="grow"></div><button onclick="chiudiDialog()">Annulla</button><button class="primary" id="dp-ok">Applica</button></div>`);
  const nota = () => { $("#dp-nota").textContent = notaColoriSimili($("#dp-col-h").value, $("#dp-col-a").value); };
  $("#dp-col-h").oninput = nota; $("#dp-col-a").oninput = nota; nota();
  // colore toccato solo se cambiato: un colore non scelto (bianco, nero…) resta com'è nel file
  const col0 = { "*": $("#dp-col-h").value, a: $("#dp-col-a").value };
  $("#dp-ok").onclick = async () => {
    const dd = $("#dp-data").value.split("-"), oo = $("#dp-ora").value;
    if (dd.length !== 3) { $("#dp-err").textContent = "Data richiesta"; return; }
    const meta = { data: `${dd[2]}/${dd[1]}/${dd[0]}`, ora: oo ? oo.replace(":", ".") + ".00" : "", tipo: $("#dp-tipo").value };
    ["annata", "competizione", "fase", "giornata", "numero", "spettatori", "citta", "impianto", "incasso", "arbitri", "scoutman"]
      .forEach((k) => { meta[k] = $("#dp-" + k).value.trim(); });
    if (meta.ora === (m.ora || "").slice(0, 5) + ".00" && /^\d\d\.\d\d/.test(m.ora || "")) meta.ora = m.ora;   // secondi di DV4 invariati
    if (/[;\r\n]/.test(Object.values(meta).join(""))) { $("#dp-err").textContent = "Carattere non ammesso: ;"; return; }
    const colori = {};
    if ($("#dp-col-h").value !== col0["*"]) colori["*"] = toTcolor($("#dp-col-h").value);
    if ($("#dp-col-a").value !== col0.a) colori.a = toTcolor($("#dp-col-a").value);
    try {
      if (R.dirty) await salva(true);
      const esito = await api("/api/scout/dati", { path: R.path, meta, colori });
      // la partita in memoria prende subito i valori nuovi: il prossimo salvataggio non li riporta indietro
      Object.assign(R.dati.meta, meta);
      Object.entries(colori).forEach(([t, c]) => { R.dati.squadre[t].colore = c; });
      chiudiDialog();
      applicaColoriPartita(R.dati.squadre);
      $("#match-title").textContent = [R.dati.meta.data, `${R.dati.squadre["*"].nome} – ${R.dati.squadre.a.nome}`].filter(Boolean).join(" · ");
      render();
      toast(`Dati partita aggiornati · ${(esito.file || []).length} file`);
    } catch (e) { $("#dp-err").textContent = e.message; }
  };
}
$("#match-title").onclick = () => datiPartita();
async function modificaSquadra(team) {
  const P = R.P;
  if (!P || !R.path) return;
  const proposta = R.attesaS && input.value === R.proposta;
  if (P.rally.length || (input.value.trim() && !proposta)) return toast("Modifica squadra: prima chiudere o svuotare l'azione in corso", true);
  if (R.dirty) await salva(true);
  const orig = R.dati.squadre[team], ref = riferimentiSquadra(team);
  const ruoli = { 0: "—", 1: "Libero", 2: "Schiacciatore", 3: "Opposto", 4: "Centrale", 5: "Palleggiatore" };
  const S = { gio: rosa(team).map((g) => ({ ...g, n0: g.numero })), riass: {} };
  const inStagione = R.st && R.st.squadre && R.st.squadre[orig.codice];
  const sqStagione = R.st && R.st.squadre ? Object.values(R.st.squadre).sort((a, b) => (a.nome || "").localeCompare(b.nome || "")) : [];
  const col = `var(--${team === "*" ? "home" : "away"})`;
  dialog(`<h2>Modifica squadra · <span style="color:${col}">${esc(orig.nome)}</span></h2>
    <div class="form" style="grid-template-columns:110px 1fr 1fr 1fr">
      <label>Codice<input type="text" id="ms-cod" maxlength="8" value="${esc(orig.codice || "")}"></label>
      <label>Nome<input type="text" id="ms-nome" value="${esc(orig.nome || "")}"></label>
      <label>Allenatore<input type="text" id="ms-all" value="${esc(orig.allenatore || "")}"></label>
      <label>Assistente<input type="text" id="ms-ass" value="${esc(orig.assistente || "")}"></label></div>
    ${sqStagione.length ? `<div class="ms-st"><span class="small">Rosa da una squadra della stagione ${esc(R.nome || "")}</span>
      <select id="ms-st">${sqStagione.map((t) => `<option value="${esc(t.codice)}" ${t.codice === orig.codice ? "selected" : ""}>${esc(t.codice)} · ${esc(t.nome)} (${(t.giocatori || []).length})</option>`).join("")}</select>
      <button id="ms-st-ok" title="Sostituisce dati e rosa con quelli della squadra della stagione. Abbinamento per cognome, poi per numero di maglia">Carica rosa</button></div>` : ""}
    <div class="ms-tab"><table class="grid"><thead><tr><th>N.</th><th>Cognome</th><th>Nome</th><th>Codice</th><th>Ruolo</th><th title="Libero">L</th><th title="Capitano">C</th><th title="Straniero">Str.</th><th>Nella partita</th><th></th></tr></thead>
      <tbody id="ms-righe"></tbody></table></div>
    <div class="row-actions" style="margin-top:6px"><button id="ms-add">+ Giocatore</button></div>
    <div id="ms-tolti"></div>
    <p class="note">Numero di maglia cambiato: rinumerazione di codici, formazioni in campo, cambi, righe del palleggiatore e cartellini della squadra, anche nel File corretto. Scambi di numero (7 ↔ 12) ammessi.</p>
    ${inStagione ? `<label class="ms-chk"><input type="checkbox" id="ms-stag"> Aggiorna anche la squadra ${esc(orig.codice)} nella stagione ${esc(R.nome)}</label>` : ""}
    <p class="note" id="ms-pr"></p>
    <p class="note" id="ms-err" style="color:var(--bad)"></p>
    <div class="row-actions"><div class="grow"></div><button onclick="chiudiDialog()">Annulla</button><button class="primary" id="ms-ok">Applica</button></div>`);
  $("#dlg-card").classList.add("imp-dlg");
  const descr = (g) => {
    if (g.n0 === null || g.n0 === undefined) return `<span class="small">aggiunto</span>`;
    const r = ref.get(g.n0), cambio = g.numero !== g.n0 && g.numero !== null ? `<b class="ms-ren">${g.n0} → ${g.numero}</b> ` : "";
    return cambio + (r ? `<span class="small">${r.codici} codici${r.campo ? " · in campo" : ""}</span>` : `<span class="small">nessun riferimento</span>`);
  };
  const tolti = () => {
    const presenti = new Set(S.gio.map((g) => g.n0).filter((n) => n !== null && n !== undefined));
    return rosa(team).filter((g) => !presenti.has(g.numero) && ref.has(g.numero));
  };
  const draw = () => {
    S.conferma = null;
    if ($("#ms-pr")) { $("#ms-pr").innerHTML = ""; $("#ms-ok").textContent = "Applica"; }
    $("#ms-righe").innerHTML = S.gio.map((g, i) => `<tr data-i="${i}">
      <td class="n"><input type="number" min="0" max="99" data-k="numero" value="${g.numero ?? ""}"></td>
      <td><input type="text" data-k="cognome" value="${esc(g.cognome)}"></td>
      <td><input type="text" data-k="nome" value="${esc(g.nome)}"></td>
      <td class="c"><input type="text" data-k="codice" value="${esc(g.codice)}"></td>
      <td class="r"><select data-k="ruolo">${Object.entries(ruoli).map(([k, v]) => `<option value="${k}" ${String(g.ruolo || 0) === k ? "selected" : ""}>${v}</option>`).join("")}</select></td>
      <td class="k"><input type="checkbox" data-k="libero" ${g.libero ? "checked" : ""}></td>
      <td class="k"><input type="checkbox" data-k="capitano" ${g.capitano ? "checked" : ""}></td>
      <td class="k"><input type="checkbox" data-k="straniero" ${g.straniero ? "checked" : ""}></td>
      <td class="ms-ref">${descr(g)}</td>
      <td class="k"><button class="ghost icon" data-del="${i}" title="Rimuovi dalla rosa">✕</button></td></tr>`).join("");
    $$("#ms-righe input, #ms-righe select").forEach((el) => el.onchange = () => {
      const g = S.gio[+el.closest("tr").dataset.i], k = el.dataset.k;
      g[k] = el.type === "checkbox" ? el.checked : k === "numero" ? (el.value === "" ? null : Number(el.value)) : k === "ruolo" ? Number(el.value) : el.value.trim();
      if (k === "ruolo" && g.ruolo === 1) g.libero = true;
      if (k === "libero" && g.libero) g.capitano = false;
      if ((k === "cognome" || k === "nome") && (!g.codice || g._auto)) { g.codice = codiceAtleta(g); g._auto = true; }
      draw();
    });
    $$("#ms-righe [data-del]").forEach((b) => b.onclick = () => { S.gio.splice(+b.dataset.del, 1); draw(); });
    const T = tolti();
    $("#ms-tolti").innerHTML = T.length ? `<div class="ms-tolti"><div class="small">Giocatori rimossi presenti nella partita: i riferimenti passano a un giocatore della rosa</div>
      ${T.map((g) => { const r = ref.get(g.numero); return `<label>${g.numero} ${esc(g.cognome)} · ${r.codici} codici${r.campo ? " · in campo" : ""} → <select data-n="${g.numero}">
        <option value="">— selezionare —</option>${S.gio.filter((x) => x.numero !== null).sort((a, b) => a.numero - b.numero)
          .map((x) => `<option value="${x.numero}" ${String(S.riass[g.numero]) === String(x.numero) ? "selected" : ""}>${x.numero} ${esc(x.cognome)}</option>`).join("")}</select></label>`; }).join("")}</div>` : "";
    $$("#ms-tolti select").forEach((s) => s.onchange = () => { S.riass[s.dataset.n] = s.value === "" ? undefined : Number(s.value); S.conferma = null; $("#ms-ok").textContent = "Applica"; $("#ms-pr").innerHTML = ""; });
    const nums = S.gio.map((g) => g.numero).filter((n) => n !== null);
    const doppi = [...new Set(nums.filter((n, i) => nums.indexOf(n) !== i))];
    $("#ms-err").textContent = doppi.length ? "Numeri di maglia ripetuti: " + doppi.join(", ") : "";
  };
  draw();
  $("#ms-add").onclick = () => { S.gio.push({ n0: null, numero: null, cognome: "", nome: "", codice: "", ruolo: 0, libero: false, capitano: false, straniero: false, _auto: true }); draw(); $$("#ms-righe tr").pop().querySelector("input").focus(); };
  if ($("#ms-st-ok")) $("#ms-st-ok").onclick = () => {
    const t = R.st.squadre[$("#ms-st").value];
    if (!t) return;
    // abbinamento ai giocatori della partita: stesso cognome, se no stesso numero (se quel giocatore non ha un omonimo nella rosa nuova)
    const vecchi = rosa(team), usati = new Set();
    const norm = (s) => (s || "").trim().toUpperCase();
    const prendi = (f) => { const g = vecchi.find((v) => !usati.has(v.numero) && f(v)); if (g) usati.add(g.numero); return g; };
    const nuovi = (t.giocatori || []).map((g) => ({ ...g }));
    nuovi.forEach((g) => { const v = prendi((v) => norm(v.cognome) && norm(v.cognome) === norm(g.cognome)); g.n0 = v ? v.numero : null; });
    nuovi.forEach((g) => { if (g.n0 === null) { const v = prendi((v) => v.numero === g.numero && !nuovi.some((x) => norm(x.cognome) === norm(v.cognome))); g.n0 = v ? v.numero : null; } });
    S.gio = nuovi.map((g) => ({ n0: g.n0, numero: g.numero, cognome: g.cognome || "", nome: g.nome || "", codice: g.codice || "", ruolo: g.ruolo || 0,
      libero: !!g.libero, capitano: !!g.capitano, straniero: !!g.straniero, soprannome: g.soprannome || "" }));
    $("#ms-cod").value = t.codice; $("#ms-nome").value = t.nome || ""; $("#ms-all").value = t.allenatore || ""; $("#ms-ass").value = t.assistente || "";
    S.riass = {};
    draw();
    toast(`Rosa di ${t.nome}: ${S.gio.filter((g) => g.n0 !== null).length} abbinati · ${S.gio.filter((g) => g.n0 === null).length} nuovi · ${tolti().length} rimossi presenti nella partita`);
  };
  $("#ms-ok").onclick = async () => {
    if ($("#ms-err").textContent.startsWith("Numeri di maglia ripetuti")) return;
    if (S.gio.some((g) => g.numero === null || !String(g.cognome || "").trim())) return toast("Ogni giocatore richiede numero di maglia e cognome", true);
    const T = tolti().filter((g) => S.riass[g.numero] === undefined);
    if (T.length) return toast(`Riferimenti da assegnare: ${T.map((g) => g.numero + " " + g.cognome).join(", ")}`, true);
    const squadra = { codice: $("#ms-cod").value.trim().toUpperCase(), nome: $("#ms-nome").value.trim(), allenatore: $("#ms-all").value.trim(),
      assistente: $("#ms-ass").value.trim(), giocatori: S.gio.map(({ _auto, ...g }) => g) };
    const riassegna = {};
    tolti().forEach((g) => { riassegna[g.numero] = S.riass[g.numero]; });
    const body = { path: R.path, team, squadra, riassegna, stagione: $("#ms-stag") && $("#ms-stag").checked ? R.nome : null };
    let pr;
    try { pr = await api("/api/scout/squadra", { ...body, prova: true }); }
    catch (e) { $("#ms-err").textContent = e.message; return; }
    const ren = Object.entries(pr.mappa || {}).filter(([a, b]) => +a !== +b);
    // con una rinumerazione il pulsante chiede una seconda pressione, con il riepilogo (niente seconda finestra)
    const firma = JSON.stringify(body);
    if (ren.length && S.conferma !== firma) {
      S.conferma = firma;
      $("#ms-pr").innerHTML = `Rinumerazione <b>${ren.map(([a, b]) => `${a} → ${b}`).join(" · ")}</b> · righe modificate: `
        + Object.entries(pr.righe).map(([f, n]) => `${esc(f)} ${n}`).join(" · ") + ". Copia .bak di ogni file alla prima modifica.";
      $("#ms-ok").textContent = "Conferma e applica";
      return;
    }
    try {
      const esito = await api("/api/scout/squadra", body);
      chiudiDialog();
      if (proposta) pulisci();
      salvaSessione();
      if (esito.stagione && R.nome) R.st = await api("/api/stagione?nome=" + encodeURIComponent(R.nome));
      await apriPartita(R.path);
      toast(`Squadra aggiornata: ${squadra.nome}${ren.length ? ` · ${ren.length} numeri rinumerati` : ""} · ${(esito.file || []).length} file${esito.stagione ? ` · stagione ${esito.stagione}` : ""}`);
    } catch (e) { $("#ms-err").textContent = e.message; }
  };
}

// ------------------------------------------------------------------ salvataggio
/* i salvataggi vanno in fila: due richieste insieme (es. due comandi a pochi millisecondi) si contendevano il
 * file .tmp sul server ("Accesso negato" al rename) */
function salva(auto = false) {
  const p = (R.codaSalva || Promise.resolve()).then(() => salvaOra(auto));
  R.codaSalva = p.catch(() => {});
  return p;
}
async function salvaOra(auto) {
  if (!R.P || !R.path) return true;
  const t0 = performance.now();
  const partita = { meta: R.dati.meta, squadre: R.dati.squadre, combinazioni: R.dati.combinazioni, chiamate: R.dati.chiamate,
    video: R.dati.video || "", righe: R.P.rows.map((r) => r.f), durate: R.dati.durate || {}, autore: R.dati.squadre["*"].nome };
  R.dirty = false;
  try {
    const esito = await api("/api/scout/salva", { path: R.path, partita });
    Diario.evento("salvataggio", { file: R.path.split(/[\\/]/).pop(), auto: !!auto, righe: esito.righe, durata_ms: Math.round(performance.now() - t0) });
    // dopo il salvataggio cambia solo la scritta: chi ha modificato la partita ha già ridisegnato (render() prima di
    // salva()); ridisegnare di nuovo l'elenco intero costava un secondo render per ogni codice
    $("#save-state").textContent = R.dirty ? "da salvare" : "salvato";
    $("#save-state").classList.toggle("dirty", R.dirty);
    const pr = testoPropagato(esito.propagato);
    if (!auto || pr.errore) toast("Salvato: " + R.path.split(/[\\/]/).pop() + pr.testo, pr.errore);
    return true;
  } catch (e) {
    R.dirty = true;
    Diario.evento("salvataggio-errore", { file: R.path.split(/[\\/]/).pop(), auto: !!auto, errore: String(e.message || e), durata_ms: Math.round(performance.now() - t0) }, true);
    toast("Salvataggio non riuscito: " + e.message, true);
    return false;
  }
}
$("#btn-save").onclick = () => salva();
/* ------------------------------------------------------------------ ricerca codice a caselle (sotto l'elenco)
 * Come in DataVolley: si scrive il codice come nel quadro (valgono i tasti del layout: ù = #, à = a, ò = *…) e il
 * cursore avanza da solo; sopra la casella attiva c'è l'aiuto con i valori possibili, cliccabili. Esc svuota,
 * Invio va al prossimo trovato, ← → Backspace per muoversi e correggere. */
const CG = [
  { t: "Sq", n: "Squadra" }, { t: "N", n: "Numero di maglia" }, { t: "", n: "Numero di maglia" },
  { t: "Fn", n: "Fondamentale" }, { t: "Tp", n: "Tipo di palla" }, { t: "±", n: "Valutazione" },
  { t: "Cmb", n: "Combinazione d'attacco o chiamata" }, { t: "", n: "Combinazione d'attacco o chiamata" },
  { t: "Sv", n: "Attaccante servito" }, { t: "zp", n: "Zona di partenza" }, { t: "za", n: "Zona di arrivo" },
  { t: "sz", n: "Sottozona" }, { t: "Es", n: "Tipo esteso" }, { t: "Gi", n: "Giocatori a muro" }, { t: "Sp", n: "Speciale" },
];
const NUMERICHE = [1, 2, 9, 10, 13];
function cgCasella(k) { return $(`#cg input[data-k="${k}"]`); }
// gruppi della striscia: etichetta sopra e posizioni del codice (giocatori a muro e speciale non servono qui)
const CG_GRUPPI = [["Sq", [0]], ["N°", [1, 2]], ["Fnd", [3]], ["Tipo", [4]], ["Val", [5]], ["Comb", [6, 7]], ["Serv", [8]], ["Zone", [9, 10, 11]], ["Est", [12]]];
function cgDisegna() {
  $("#cg").innerHTML = CG_GRUPPI.map(([t, ks]) => `<div class="cg-g"><span class="cg-gl">${t}</span><div class="cg-gs">`
    + ks.map((k) => `<input type="text" data-k="${k}" maxlength="1" autocomplete="off" spellcheck="false" placeholder="·" value="${esc(R.cercaP[k])}" title="${esc(CG[k].n)}">`).join("")
    + `</div></div>`).join("");
  $$("#cg input").forEach((el) => {
    el.addEventListener("focus", () => { el.select(); cgAiuto(Number(el.dataset.k)); });
    el.addEventListener("keydown", cgTasto);
    // testo incollato o arrivato senza tasti: si rimette in ordine il carattere della casella
    el.addEventListener("input", () => {
      const k = Number(el.dataset.k), ch = el.value.slice(-1);
      R.cercaP[k] = !ch || ch === " " || ch === "?" ? "" : k === 0 ? (ch === "*" ? "*" : ch.toLowerCase() === "a" ? "a" : "") : ch.toUpperCase();
      cgAggiorna(ch ? k + 1 : k);
    });
  });
}
// i valori possibili di una casella, con il significato: [[valore (1 o 2 caratteri), descrizione]]
function cgValori(k) {
  const sq = R.dati ? R.dati.squadre : {}, fond = R.cercaP[3];
  const rosa = (t) => ((sq[t] || {}).giocatori || []).map((g) => [t + String(g.numero).padStart(2, "0"), `${g.numero} ${g.cognome || ""}${g.libero ? " (L)" : ""}`]);
  if (k === 0) return [["*", (sq["*"] || {}).nome || "casa"], ["a", (sq.a || {}).nome || "ospite"]];
  if (k === 1 || k === 2) return R.cercaP[0] ? rosa(R.cercaP[0]) : [...rosa("*"), ...rosa("a")];
  if (k === 3) return Object.entries(SKN);
  if (k === 4) return [["H", "alta / float"], ["M", "mezza / jump float"], ["Q", "veloce / salto"], ["T", "tesa"], ["U", "super"], ["N", "fast"], ["O", "altro"]];
  if (k === 5) return valutazioniDi(fond);
  if (k === 6 || k === 7) return fond === "E" ? (R.dati.chiamate || []).map((c) => [c.codice, c.descrizione || ""])
    : (R.dati.combinazioni || []).map((c) => [c.codice, c.descrizione || ""]);
  if (k === 8) return [["F", "front"], ["C", "centro"], ["B", "back"], ["P", "pipe"], ["S", "palleggiatore"]];
  if (k === 9 || k === 10) return "123456789".split("").map((z) => [z, "zona " + z]);
  if (k === 11) return [["A", "sottozona A"], ["B", "sottozona B"], ["C", "sottozona C"], ["D", "sottozona D"]];
  if (k === 12) return [["H", "forte"], ["P", "piazzato"], ["T", "pallonetto"]];
  if (k === 13) return "01234".split("").map((n) => [n, n + " a muro"]);
  return [];
}
function cgAiuto(k) {
  const box = $("#cg-aiuto"), v = cgValori(k);
  const lungo = v.length && v[0][0].length > 1;             // numero o combinazione: riempie due caselle
  box.innerHTML = `<div class="cg-a-tit"><b>${esc(CG[k].n)}</b><span class="small">vuota = qualsiasi · Backspace svuota · Esc azzera la ricerca</span></div>`
    + (v.length ? `<div class="cg-a-voci">${v.map(([val, d]) => `<button class="chip" data-v="${esc(val)}"><b>${esc(val.replace(/^[*a](?=\d\d$)/, ""))}</b> ${esc(d)}</button>`).join("")}</div>`
      : `<div class="small">Qualsiasi carattere</div>`);
  box.classList.remove("hidden");
  $$("#cg-aiuto .chip").forEach((b) => b.onmousedown = (e) => {
    e.preventDefault();                                    // la casella resta attiva
    const val = b.dataset.v;
    if (lungo && /^[*a]\d\d$/.test(val)) { R.cercaP[0] = val[0]; R.cercaP[1] = val[1]; R.cercaP[2] = val[2]; cgAggiorna(3); }
    else if (lungo) { R.cercaP[6] = val[0] || ""; R.cercaP[7] = val[1] || ""; cgAggiorna(8); }
    else { R.cercaP[k] = val; cgAggiorna(k + 1); }
  });
}
function cgAggiorna(vai) {
  $$("#cg input").forEach((el) => { el.value = R.cercaP[Number(el.dataset.k)]; el.classList.toggle("on", !!el.value); });
  R.selRow = null; R.vistaPartita = false;
  if (R.P) renderCodes();
  if (vai !== undefined) { const el = cgCasella(Math.min(vai, 12)); if (el) el.focus(); }   // 12 = ultima casella della striscia
}
function cgTasto(e) {
  e.stopPropagation();                                     // i comandi del layout non partono da qui
  const k = Number(e.target.dataset.k);
  if (e.key === "Escape") { e.preventDefault(); togliRicerca(); input.focus(); return; }
  if (e.key === "Enter") { e.preventDefault(); prossimoTrovato(); return; }
  if (e.key === "ArrowLeft") { e.preventDefault(); if (k > 0) cgCasella(k - 1).focus(); return; }
  if (e.key === "ArrowRight") { e.preventDefault(); if (k < 12) cgCasella(k + 1).focus(); return; }
  if (e.key === "Backspace" || e.key === "Delete") {
    e.preventDefault();
    if (R.cercaP[k] || e.key === "Delete") { R.cercaP[k] = ""; cgAggiorna(k); } else if (k > 0) { R.cercaP[k - 1] = ""; cgAggiorna(k - 1); }
    return;
  }
  if (e.key === "Tab" || e.ctrlKey || e.altKey) return;
  let ch = Tasti.carattere(e) || (e.key.length === 1 ? e.key : null);
  if (!ch) return;
  e.preventDefault();
  if (ch === " " || ch === "?") { R.cercaP[k] = ""; cgAggiorna(k + 1); return; }   // spazio o ? = qualsiasi
  // squadra: * o a; se scrivi subito il numero la squadra resta "qualsiasi"
  if (k === 0) {
    if (ch === "*" || ch.toLowerCase() === "a") { R.cercaP[0] = ch === "*" ? "*" : "a"; cgAggiorna(1); return; }
    if (/\d/.test(ch)) { R.cercaP[1] = ch; cgAggiorna(2); return; }
  }
  // numero di una cifra sola: scrivendo subito il fondamentale diventa 0 + cifra (5 → 05), come nel quadro
  if (k === 2 && !/\d/.test(ch) && /\d/.test(R.cercaP[1])) { R.cercaP[2] = R.cercaP[1]; R.cercaP[1] = "0"; R.cercaP[3] = ch.toUpperCase(); cgAggiorna(4); return; }
  if (NUMERICHE.includes(k) && !/\d/.test(ch)) return toast(`${CG[k].n}: valore numerico richiesto`, true);
  R.cercaP[k] = k === 0 ? ch : ch.toUpperCase();
  cgAggiorna(k + 1);
}
// la ricerca in parole, sotto le caselle: "Attacchi del 14 Petrone (Aquila) · valutazione # · 12 trovati"
function descriviRicerca(n) {
  const el = $("#cerca-n");
  if (!el) return;
  if (!cercaAttiva()) { el.textContent = "Codice da cercare: casella vuota = qualsiasi valore"; return; }
  const p = R.cercaP, sq = R.dati.squadre, parti = [];
  if (!p.some(Boolean)) {                                  // solo ricerca avanzata: i filtri accesi in breve
    const acc = avanzGruppi().filter(([k]) => R.avanz[k] && R.avanz[k].size)
      .map(([k, t, voci]) => voci.filter(([v]) => R.avanz[k].has(v)).map(([, et]) => et).join(" o "));
    if (Regole.attive(R.regole).length) acc.push(Regole.riassunto(R.regole));
    el.innerHTML = `Avanzata: ${esc(acc.join(" · "))} · <b>${n ? n + " trovati" : "nessuno"}</b>`;
    return;
  }
  const num = p[1] && p[2] ? parseInt(p[1] + p[2], 10) : null;
  const g = num !== null && p[0] ? ((sq[p[0]] || {}).giocatori || []).find((x) => x.numero === num) : null;
  parti.push(p[3] ? (SKN[p[3]] || p[3]) : "Tutti i fondamentali");
  if (num !== null) parti.push(`n. ${num}${g ? " " + g.cognome : ""}`);
  if (p[0]) parti.push((sq[p[0]] || {}).nome || p[0]);
  if (p[4]) parti.push("tipo " + p[4]);
  if (p[5]) parti.push("valutazione " + p[5]);
  if (p[6] || p[7]) parti.push((p[3] === "E" ? "chiamata " : "combinazione ") + (p[6] || "?") + (p[7] || "?"));
  if (p[8]) parti.push("servito " + p[8]);
  if (p[9]) parti.push("da zona " + p[9]);
  if (p[10]) parti.push("in zona " + p[10] + (p[11] || ""));
  if (p[12]) parti.push("esteso " + p[12]);
  if (avanzAttiva()) parti.push("+ filtri avanzati");
  if (Regole.attive(R.regole).length) parti.push(Regole.riassunto(R.regole));
  el.innerHTML = `${esc(parti.join(" · "))} · <b>${n ? n + " trovati" : "nessuno"}</b>`;
}
function prossimoTrovato() {
  if (!R.P || !cercaAttiva()) return;
  const rows = R.P.rows, da = R.selRow ?? -1;
  let k = rows.findIndex((r, j) => j > da && navigabile(j));
  if (k < 0) k = rows.findIndex((r, j) => navigabile(j));
  if (k >= 0) { selectRow(k); evidenzia(k); }
}
/* dopo un salto (prossimo errore, prossimo 00, prossimo trovato) la riga va al centro dell'elenco e lampeggia,
 * così si vede subito quale è (prima restava sotto l'intestazione fissa e sembrava quella dopo) */
function evidenzia(k) {
  const el = $(`#codes .r[data-i="${k}"]`);
  if (!el) return;
  portaInVista(el, true);
  el.classList.remove("salto"); void el.offsetWidth; el.classList.add("salto");
}
function togliRicerca() { R.vistaPartita = false; R.cercaP = new Array(15).fill(""); R.avanz = {}; R.regole = { regole: [], modo: "e" }; $("#cg-aiuto").classList.add("hidden"); cgAggiorna(); avanzEtichetta(); }

/* finestra della ricerca avanzata: pastiglie per filtro, il conteggio si aggiorna mentre scegli */
function avanzGruppi() {
  const rows = R.P.rows, sq = R.dati.squadre, codici = rows.filter((r) => /^[*a]\d\d[SREABDF]/.test(r.code));
  const usati = (f) => [...new Set(codici.map(AV_VALORE[f]).filter(Boolean))].sort((a, b) => a.localeCompare(b, "it", { numeric: true }));
  const squadre = R.avanz.squadra && R.avanz.squadra.size ? [...R.avanz.squadra] : ["*", "a"];
  const nomeComb = (k) => ((R.dati.combinazioni || []).find((c) => c.codice === k) || (R.dati.chiamate || []).find((c) => c.codice === k) || {}).descrizione || "";
  return [
    ["squadra", "Squadra", [["*", (sq["*"] || {}).nome || "casa"], ["a", (sq.a || {}).nome || "ospite"]]],
    ["fond", "Fondamentale", Object.entries(SKN)],
    ["val", "Valutazione", [["#", "#"], ["+", "+"], ["!", "!"], ["-", "−"], ["/", "/"], ["=", "="]]],
    ["tipo", "Tipo di palla", [["H", "alta"], ["M", "mezza"], ["Q", "veloce"], ["T", "tesa"], ["U", "super"], ["N", "fast"], ["O", "altro"]]],
    ["est", "Colpo", [["H", "forte"], ["P", "piazzato"], ["T", "pallonetto"]]],
    ["giocatore", "Giocatori", squadre.flatMap((t) => ((sq[t] || {}).giocatori || []).map((g) => [t + String(g.numero).padStart(2, "0"), `${g.numero} ${g.cognome || ""}`, (sq[t] || {}).nome]))],
    ["comb", "Combinazione / chiamata", usati("comb").map((k) => [k, `${k} ${nomeComb(k)}`.trim()])],
    ["partenza", "Zona di partenza", usati("partenza").map((z) => [z, z])],
    ["arrivo", "Zona di arrivo", usati("arrivo").map((z) => [z, z])],
    ["rot", "Rotazione (palleggiatore in P…)", ["1", "6", "5", "4", "3", "2"].map((p) => [p, "P" + p])],
    ["set", "Set", usati("set").map((s) => [s, "set " + s])],
  ];
}
function ricercaAvanzata() {
  R.vistaPartita = false;
  if (!R.P) return;
  const corpo = () => avanzGruppi().map(([k, t, voci]) => {
    let g = null;
    const chips = voci.map(([v, et, gruppo]) => (gruppo && gruppo !== g ? `<span class="gruppo">${esc((g = gruppo))}</span>` : "")
      + `<button class="chip ${R.avanz[k] && R.avanz[k].has(v) ? "on" : ""}" data-k="${k}" data-v="${esc(v)}">${esc(et)}</button>`).join("");
    return `<div class="av-g"><div class="av-t">${esc(t)}</div><div class="chips">${chips || '<span class="small">—</span>'}</div></div>`;
  }).join("");
  dialog(`<h2>Ricerca avanzata</h2>
    <p class="note">Nello stesso filtro: almeno un valore (o: X5 o X6); fra filtri diversi: tutti (e: attacco e X5 e P1). Si combina con la ricerca a caselle.</p>
    <div id="av-corpo" class="av">${corpo()}</div>
    <div class="av-t" style="margin-top:12px">Regole sui codici <span class="small">· es. attacchi con "Stesso possesso, prima: R+|R#" o "Codice precedente: *14E" (alzata del 14)</span></div>
    <div id="av-regole"></div>
    <div class="row-actions"><b id="av-n"></b><div class="grow"></div><button id="av-zero">Azzera i filtri</button><button class="primary" id="av-ok">Chiudi</button></div>`);
  $("#dlg-card").classList.add("imp-dlg");
  const conta = () => { contestoRighe(); $("#av-n").textContent = `${R.P.rows.filter((r, i) => cercaAttiva() && corrisponde(r, i)).length} codici trovati`; };
  const collega = () => $$("#av-corpo .chip").forEach((b) => b.onclick = () => {
    const k = b.dataset.k, v = b.dataset.v;
    if (!R.avanz[k]) R.avanz[k] = new Set();
    R.avanz[k].has(v) ? R.avanz[k].delete(v) : R.avanz[k].add(v);
    if (k === "squadra") { $("#av-corpo").innerHTML = corpo(); collega(); } else b.classList.toggle("on");
    R.selRow = null; renderCodes(); avanzEtichetta(); conta();
  });
  collega(); conta();
  Regole.editor($("#av-regole"), R.regole, () => { R.selRow = null; renderCodes(); avanzEtichetta(); conta(); });
  $("#av-zero").onclick = () => { R.avanz = {}; R.regole = { regole: [], modo: "e" }; Regole.editor($("#av-regole"), R.regole, () => { R.selRow = null; renderCodes(); avanzEtichetta(); conta(); }); $("#av-corpo").innerHTML = corpo(); collega(); R.selRow = null; renderCodes(); avanzEtichetta(); conta(); };
  $("#av-ok").onclick = () => { chiudiDialog(); if (cercaAttiva()) prossimoTrovato(); };
}
// il pulsante dice quanti filtri avanzati sono accesi
function avanzEtichetta() {
  const n = Object.values(R.avanz).filter((s) => s && s.size).length + Regole.attive(R.regole).length;
  $("#av-apri").textContent = n ? `Avanzata (${n})` : "Avanzata";
  $("#av-apri").classList.toggle("on", !!n);
}
Tasti.azioni["ricerca-avanzata"] = () => ricercaAvanzata();
Tasti.azioni["segnala"] = () => segnalaProblema();
// contesto degli eventi del diario di funzionamento (comune.js): dove si era nella partita
Diario.contesto = () => (R.P ? { partita: (R.path || "").split(/[\\/]/).pop(), righe: R.P.rows.length, set: R.P.set,
  punteggio: `${R.P.score["*"]}-${R.P.score.a}`, azione_in_corso: R.P.rally.length, video_s: video && video.currentSrc ? +video.currentTime.toFixed(1) : undefined,
  non_salvato: R.dirty || undefined } : null);
cgDisegna();
$("#cerca-x").onclick = () => { togliRicerca(); input.focus(); };
$("#av-apri").onclick = () => ricercaAvanzata();
$("#cerca-vai").onclick = () => vaiPosizione();
document.addEventListener("keydown", (e) => {
  if (e.ctrlKey && !e.shiftKey && !e.altKey && (e.key === "g" || e.key === "G") && R.P && $("#dlg").classList.contains("hidden")) {
    e.preventDefault(); e.stopPropagation(); vaiPosizione();
  }
}, true);
// l'aiuto si chiude quando il fuoco esce dalle caselle
$("#cerca-box").addEventListener("focusout", () => setTimeout(() => { if (!$("#cerca-box").contains(document.activeElement)) $("#cg-aiuto").classList.add("hidden"); }, 0));
document.addEventListener("keydown", (e) => {
  if (e.ctrlKey && e.shiftKey && !e.altKey && e.key.toLowerCase() === "f" && R.P && $("#dlg").classList.contains("hidden")) {
    e.preventDefault(); e.stopPropagation(); ricercaAvanzata(); return;
  }
  if (e.ctrlKey && !e.shiftKey && !e.altKey && e.key.toLowerCase() === "f" && R.P && $("#dlg").classList.contains("hidden")) {
    e.preventDefault(); e.stopPropagation();
    const primo = R.cercaP.findIndex((x) => !x);
    cgCasella(primo < 0 ? 0 : primo).focus();
  }
}, true);
window.addEventListener("beforeunload", (e) => { if (R.dirty && !window._spikelabsUscita) { e.preventDefault(); e.returnValue = ""; } });
avvio().catch((e) => toast(e.message, true));

// ------------------------------------------------------------------ collegare un video alla partita
async function collegaVideo(scelto, prima = "") {
  const path = scelto || (await api("/api/scegli", { tipo: "video" })).path;
  if (!path) return;
  R.dati.video = path;
  await salva(true);                                     // il .dvw ora punta al video ([3VIDEO])
  if (await timecodeTelefono(path, prima)) return;
  const d = await api("/api/scout/apri?path=" + encodeURIComponent(R.path));
  Object.assign(R.dati, { video: d.video, video_ok: d.video_ok, video_conversione: d.video_conversione });
  setupVideo();
  // partita rilevata senza video (o video di un altro scout): codici con l'orario ma senza timecode → si allineano
  // dalla prima battuta seguendo l'orario della rilevazione (come "Vai in cima alla lista" + "Allinea dal selezionato" di DV4)
  const codici = R.P.rows.filter((r) => isCodeRow(r));
  const senza = codici.filter((r) => r.f[12] === "" || r.f[12] == null);
  const k = primoCodiceUtile();
  if (senza.length && k >= 0 && secOrario(R.P.rows[k].f[7]) !== null) {
    selectRow(k, true, false); evidenzia(k);
    const tasto = Tasti.etichetta(Tasti.tastoDi("allinea-dopo")) || "⇥ Da qui";
    await confermaTema("Allinea i codici al video",
      `${senza.length} codici su ${codici.length} senza timecode. Selezionata la prima battuta senza timecode
       <code>${esc(R.P.rows[k].code.replace(/~+$/, ""))}</code> (orario ${esc(R.P.rows[k].f[7])}).<br>
       Portare il video al momento del servizio e premere <b>${esc(tasto)}</b>: tutti i codici seguenti prendono il
       timecode dall'orario della rilevazione. Si può partire da un altro codice selezionandolo nell'elenco.`, "OK");
    return;
  }
  toast("Video collegato: timecode dal video per i nuovi codici");
}
$("#nv-btn").onclick = () => collegaVideo();
/* video registrato sul telefono (scaricato dal pannello del telefono): copia di riserva di una registrazione dal PC
 * → timecode spostati della differenza fra i due inizi; registrazione del telefono da solo → timecode dall'orario
 * dei codici. Chiede conferma; con la conferma riapre la partita. */
async function timecodeTelefono(path, prima) {
  const r = await api("/api/scout/timecode-telefono", { path: R.path, video: path, prima }).catch(() => ({}));
  if (!r.modo || !r.righe) return false;
  const testo = r.modo === "allinea"
    ? `Video registrato sul telefono come copia di riserva. Timecode di ${r.righe} righe spostati di ${r.secondi > 0 ? "+" : ""}${r.secondi.toFixed(2).replace(".", ",")} s per allinearli al nuovo file.`
    : `Video registrato sul telefono, inizio alle ${esc(r.inizio)}. Timecode calcolati dall'orario dei codici per ${r.righe} righe${r.fuori ? ` (${r.fuori} fuori dalla durata del video, invariate)` : ""}.${r.gia ? " Le righe con un timecode esistente vengono sovrascritte." : ""} Precisione di circa 1 s: affinare con F12 o con l'analisi video.`;
  const ok = await confermaTema("Timecode dal video del telefono", testo, r.modo === "allinea" ? "Allinea i timecode" : "Calcola i timecode");
  if (!ok) return false;
  const f = await api("/api/scout/timecode-telefono", { path: R.path, video: path, prima, conferma: true });
  toast(`Timecode aggiornati: ${f.righe} righe`);
  location.reload();
  return true;
}
/* cambiare il video di una partita che ne ha già uno (richiesta dell'utente): si sceglie il file, la finestra dice
 * quale si toglie e quale si mette; i timecode dei codici non cambiano */
async function cambiaVideo() {
  const vecchio = R.dati.video || "";
  const nome = (p) => String(p).split(/[\\/]/).pop();
  const { path } = await api("/api/scegli", { tipo: "video", iniziale: vecchio ? vecchio.replace(/[\\/][^\\/]*$/, "") : "" });
  if (!path) return;
  if (vecchio && path.toLowerCase() === vecchio.toLowerCase()) return toast("Video già collegato a questa partita");
  const ok = await confermaTema("Cambia video",
    `${vecchio ? `Video collegato adesso: <b>${esc(nome(vecchio))}</b><br>` : ""}Nuovo video: <b>${esc(nome(path))}</b><br>
     I timecode dei codici restano quelli di prima: se il nuovo file comincia in un altro momento si allineano con «Sposta tutta la partita» nei Montaggi.`,
    "Collega il nuovo video");
  if (!ok) return;
  video.pause();
  await collegaVideo(path, vecchio);
}
$("#v-cambia").onclick = () => cambiaVideo().catch((e) => toast(e.message, true));
/* scollegare il video dallo scout (richiesta dell'utente): si svuota [3VIDEO] (Camera0=), il file resta dov'è;
 * i timecode dei codici restano, così ricollegando lo stesso file torna tutto allineato */
async function scollegaVideo() {
  const vecchio = R.dati.video || "";
  if (!vecchio) return toast("Nessun video collegato a questa partita");
  const ok = await confermaTema("Scollega video",
    `Video collegato: <b>${esc(String(vecchio).split(/[\\/]/).pop())}</b><br>
     Il collegamento viene rimosso dallo scout (sezione [3VIDEO]); il file video non viene cancellato e i timecode dei codici restano invariati.`,
    "Scollega", true);
  if (!ok) return;
  video.pause();
  R.dati.video = ""; R.dati.video_ok = false; R.dati.video_conversione = false;
  await salva(true);
  setupVideo(); aggiornaRec();
  toast("Video scollegato dallo scout");
}
$("#v-scollega").onclick = () => scollegaVideo().catch((e) => toast(e.message, true));

/* ------------------------------------------------------------------ cattura dal vivo
 * Registra dalla telecamera mentre si rileva (il motore è video.py, la pagina completa
 * è /video). Qui: avvio (subito o programmato, con avvio anticipato), il pallino rosso col
 * tempo, la visione in diretta o in differita (HLS locale della registrazione) e lo stop.
 * I timecode dei codici sono i secondi dall'inizio della registrazione: allo stop il file
 * si può collegare alla partita e combacia. */
const REC = { on: false, programmata: false, manca: 0, inizio: 0, t0ms: 0, file: "", partita: "", live: false };
REC.secondi = () => (REC.on ? (Date.now() - REC.t0ms) / 1000 : 0);
const oraTxt = (ts) => new Date(ts * 1000).toTimeString().slice(0, 5);

function aggiornaRec() {
  $("#rec-top").classList.toggle("hidden", !(REC.on || REC.programmata));
  $("#rec-top").classList.toggle("attesa", REC.programmata && !REC.on);
  const btn = $("#nv-rec");
  if (btn) {
    btn.textContent = REC.on ? "■ Stop registrazione"
      : REC.programmata ? "✕ Annulla programmazione" : "● Registra da telecamera…";
    btn.classList.toggle("primary", REC.on);
  }
  $("#nv-ora").classList.toggle("hidden", !(REC.programmata && !REC.on));
  $("#nv-btn").classList.toggle("hidden", REC.on || REC.programmata);
  if (REC.on) {
    $("#nv-tit").textContent = "Registrazione in corso";
    $("#nv-msg").textContent = "Timecode dei codici dalla registrazione. Allo stop il file può essere collegato alla partita.";
    $("#mode").textContent = "REC · timecode dalla registrazione";
    $("#no-video").classList.toggle("hidden", recQui());
  } else if (REC.programmata) {
    $("#nv-tit").textContent = "Registrazione programmata · avvio alle " + oraTxt(REC.inizio);
    $("#nv-msg").textContent = "Avvio automatico all'ora impostata, oppure anticipato con «Avvia ora». "
      + "I codici rilevati prima dell'avvio restano senza timecode.";
    $("#mode").textContent = "registrazione programmata · avvio alle " + oraTxt(REC.inizio);
    $("#no-video").classList.remove("hidden");
  } else {
    $("#nv-tit").textContent = "Nessun video collegato";
    // durante la registrazione la diretta (liveOn) nasconde il riquadro: dopo lo stop senza collegare
    // va rimesso, se no spariscono «Collega video» e «Registra da telecamera» (2026-11-28)
    if (R.dati) $("#no-video").classList.toggle("hidden", !!R.dati.video && (!!R.dati.video_ok || !!R.dati.video_conversione));
    if (R.dati && !R.dati.video) {
      $("#nv-msg").textContent = "Rilevazione senza video: i codici non hanno timecode. Collegare il file video della partita "
        + "oppure avviare la registrazione da telecamera, immediata o programmata (F12 assegna il timecode al singolo codice).";
      $("#mode").textContent = "senza video · nessun timecode";
    }
  }
  liveOn(REC.on && recQui());
}
setInterval(() => {
  if (REC.on) { $("#rec-t").textContent = fmtT(REC.secondi()); $("#live-rec").textContent = fmtT(REC.secondi()); }
  else if (REC.programmata) {
    REC.manca = Math.max(0, REC.manca - 0.5);
    $("#rec-t").textContent = "avvio " + oraTxt(REC.inizio) + " · −" + fmtT(REC.manca);
  }
}, 500);
async function leggiRec() {
  const st = await api("/api/video/cattura").catch(() => null);
  if (!st) return;
  const prima = REC.on + "|" + REC.programmata + "|" + REC.live;
  REC.on = !!st.in_corso;
  REC.programmata = !!st.programmata;
  REC.live = !!st.live;
  // secondi del file in cui comincia la diretta (ricodifica partita dopo); null = non ancora misurato
  REC.liveOff = st.live_offset === null || st.live_offset === undefined ? null : Number(st.live_offset) || 0;
  MARGINE_LIVE = 1.5 * (Number(st.live_seg) || 2);
  // diretta cambiata (Panchina accesa o spenta: altra cartella, pezzi da capo): il lettore si ricarica
  const idPrima = REC.liveId; REC.liveId = st.live_id;
  if (LIVE.attivo && idPrima !== undefined && st.live_id !== idPrima) riavviaLive("Flusso video cambiato: ricaricamento…");
  if (REC.on || REC.programmata) { REC.file = st.file; REC.partita = st.partita || ""; }
  if (REC.on) REC.t0ms = Date.now() - st.secondi * 1000;
  // il PC non regge la codifica e il video si accoda: allo stop la coda andrebbe persa
  if (REC.on && st.arretrato >= 3 && Date.now() - (REC.avvisoArr || 0) > 30000) {
    REC.avvisoArr = Date.now();
    toast(`Registrazione in ritardo di ${Math.round(st.arretrato)} s: il PC non regge la codifica. Ridurre il formato (1080p 30 fps) o chiudere altri programmi.`, true);
  }
  if (REC.programmata) { REC.manca = st.manca; REC.inizio = st.inizio; }
  // stop automatico (ora di fine programmata): il salvataggio del file si vede anche senza la finestra dello stop
  if (st.chiusura && !chiusuraAperta()) toast(`Salvataggio della registrazione: ${st.chiusura.perc.toLocaleString("it-IT")}% · non chiudere SpikeLabs`);
  if (prima !== REC.on + "|" + REC.programmata + "|" + REC.live) {
    const partita = REC.on && prima.startsWith("false");
    aggiornaRec();
    if (partita) toast("Registrazione avviata");
  }
}
setInterval(leggiRec, 2500);

// avvio anticipato di una registrazione programmata (richiesta dell'utente: partire quando decide lui)
async function avviaOra() {
  const r = await api("/api/video/cattura", { azione: "adesso" }).catch((e) => ({ ok: false, errore: e.message }));
  if (!r.ok) return toast(r.errore || "Avvio non riuscito", true);
  toast("Avvio della registrazione…");
  for (let k = 0; k < 8 && !REC.on; k++) { await new Promise((ok) => setTimeout(ok, 700)); await leggiRec(); }
}
$("#nv-ora").onclick = () => avviaOra();
$("#rec-top").onclick = () => dialogoRec().catch((e) => toast(e.message, true));
$("#rec-top").style.cursor = "pointer";

/* ---- visione in diretta e in differita (richiesta dell'utente: vedere il live mentre registra,
 * con un ritardo per rivedere le azioni). La registrazione scrive anche un HLS a 720p con tutta la
 * partita (tempo 0 = inizio del file): la pagina lo segue a "ritardo" secondi dalla registrazione;
 * con −10 s, pausa o la barra del video si passa in differita libera, «Torna al ritardo» riaggancia. */
const live = $("#live");
const LIVE = { hls: null, segui: true, mio: false, rit: 0, tc: false, attivo: false, vede: false };
// Visione spenta di partenza (l'utente 2026-10-25: "lagga troppo… meglio non metterlo"): spenta non si carica
// hls.js, non si scarica niente e non si decodifica niente; la registrazione su file non dipende da questo.
LIVE.rit = Number(store.get("scout.liveRitardo", 0)) || 0; LIVE.tc = !!store.get("scout.liveTc", false);
LIVE.vede = !!store.get("scout.liveVideo", false);
// distanza minima dalla fine della playlist: i segmenti sono da 2 s e arrivano ogni 2 s; con meno di ~2 s di
// margine il video arriva in fondo al buffer e si ferma a ogni segmento (misurato: 34 s fermo su 60 a 0,5 s)
// pezzi da 1 s (diretta della Rilevazione) o da 2 s (con la Panchina accesa): margine 1,5 pezzi
let MARGINE_LIVE = 3;
$("#live-rit").value = String(LIVE.rit);
if (!$("#live-rit").value) $("#live-rit").value = "0";
$("#live-tc").checked = LIVE.tc;
function caricaHls() {
  if (window.Hls) return Promise.resolve(true);
  return new Promise((ok) => {
    const s = document.createElement("script");
    s.src = "/web/lib/hls.min.js";
    s.onload = () => ok(true); s.onerror = () => ok(false);
    document.head.appendChild(s);
  });
}
function liveVisibile() { return LIVE.attivo && live.readyState >= 2; }
function liveComandi() {
  // con il video visibile "Nascondi video" sta nel menu ⋯ (barra più corta sugli schermi piccoli)
  $("#live-vis").textContent = "▶ Mostra video";
  $("#live-vis").classList.toggle("hidden", LIVE.vede);
  live.style.display = LIVE.vede ? "" : "none";
  for (const id of ["#live-m10", "#live-play", "#live-dir", "#live-altro", "#live-vsize"]) $(id).classList.toggle("hidden", !LIVE.vede);
  $("#live-rit").closest("label").classList.toggle("hidden", !LIVE.vede);
  if (!LIVE.vede) $("#live-pop").classList.add("hidden");
  if (!LIVE.vede) { $("#live-stato").textContent = "Visione video disattivata"; $("#live-stato").classList.remove("diff"); }
}
async function liveOn(on) {
  $("#live-box").classList.toggle("hidden", !on);
  $("#video-box").classList.toggle("coperto", !!on);
  if (on) { video.pause(); $("#no-video").classList.add("hidden"); }
  liveComandi();
  if (on && !LIVE.vede) { $("#live-msg").classList.add("hidden"); on = false; $("#live-box").classList.remove("hidden"); }
  if (!on) {
    if (LIVE.attivo || LIVE.hls) {
      LIVE.attivo = false;
      if (LIVE.hls) { LIVE.hls.destroy(); LIVE.hls = null; }
      live.removeAttribute("src"); live.load();
    }
    return;
  }
  $("#live-msg").classList.toggle("hidden", REC.live && LIVE.attivo);
  if (!REC.live || LIVE.attivo) return;             // la playlist compare dopo il primo segmento (2-4 s)
  LIVE.attivo = true; LIVE.segui = true;
  LIVE.posPrec = -1; LIVE.tFermo = Date.now() + 6000;   // 6 s in più all'avvio: la playlist arriva dopo il primo pezzo
  $("#live-msg").textContent = "Flusso video in preparazione…";
  const src = "/live/live.m3u8";
  if ((await caricaHls()) && window.Hls && Hls.isSupported()) {
    LIVE.hls = new Hls({ liveSyncDurationCount: 2, maxBufferLength: 30, backBufferLength: 600 });
    LIVE.hls.loadSource(src); LIVE.hls.attachMedia(live);
    LIVE.hls.on(Hls.Events.MANIFEST_PARSED, () => live.play().catch(() => {}));
    LIVE.hls.on(Hls.Events.ERROR, (ev, d) => {
      if (!d.fatal) return;
      LIVE.hls.destroy(); LIVE.hls = null; LIVE.attivo = false;
      setTimeout(() => liveOn(REC.on && recQui()), 3000);
    });
  } else if (live.canPlayType("application/vnd.apple.mpegurl")) {
    live.src = src; live.play().catch(() => {});
  } else {
    $("#live-msg").textContent = "Visione in diretta non disponibile: libreria HLS non caricata (connessione internet assente).";
    $("#live-msg").classList.remove("hidden");
  }
}
function riavviaLive(msg) {
  if (LIVE.hls) { LIVE.hls.destroy(); LIVE.hls = null; }
  LIVE.attivo = false; LIVE.tFermo = 0;
  live.removeAttribute("src"); live.load();
  $("#live-msg").textContent = msg || "Ricaricamento del video…"; $("#live-msg").classList.remove("hidden");
  clearTimeout(LIVE.tRiavvio);
  LIVE.tRiavvio = setTimeout(() => liveOn(REC.on && recQui()), 1500);
}
function liveVai(t) { LIVE.mio = true; live.currentTime = Math.max(0, t); setTimeout(() => { LIVE.mio = false; }, 400); }
function liveLibera() { LIVE.segui = false; }
setInterval(() => {
  if (!LIVE.attivo) return;
  $("#live-play").textContent = live.paused ? "▶" : "⏸";
  // video fermo per 4 s mentre dovrebbe scorrere (l'utente 2026-11-28: "il video in rilevazione si è bloccato"):
  // il lettore si riavvia e riparte dalla diretta
  if (!live.paused && LIVE.vede) {
    if (live.currentTime !== LIVE.posPrec) { LIVE.posPrec = live.currentTime; LIVE.tFermo = Date.now(); }
    else if (LIVE.tFermo && Date.now() - LIVE.tFermo > 4000) { riavviaLive("Video fermo: ricaricamento…"); return; }
  }
  if (live.readyState < 2) return;
  $("#live-msg").classList.add("hidden");
  if (REC.liveOff === null) { $("#live-stato").textContent = "Diretta · allineamento…"; return; }
  // posizioni del lettore + liveOff = secondi della registrazione
  const off = REC.liveOff || 0, reg = REC.secondi() - off, n = live.seekable.length, fine = n ? live.seekable.end(n - 1) : 0;
  if (LIVE.segui) {
    // si salta solo se si è lontani; le piccole differenze si recuperano con la velocità (±10%),
    // senza seek: ogni seek svuota il buffer e ferma il video
    const target = Math.min(reg - LIVE.rit, fine - MARGINE_LIVE), d = target - live.currentTime;
    if (target > 0 && Math.abs(d) > 4) { live.playbackRate = 1; liveVai(target); }
    else live.playbackRate = d > 1.2 ? 1.08 : d < -1.2 ? 0.92 : 1;   // la fine della playlist avanza a scatti di 2 s
    if (live.paused) live.play().catch(() => {});
  } else if (live.playbackRate !== 1) live.playbackRate = 1;
  const rit = Math.max(0, reg - live.currentTime);
  const st = $("#live-stato");
  st.textContent = (LIVE.segui ? (LIVE.rit ? "Differita" : "Diretta") : "Differita libera")
    + " · ritardo " + rit.toFixed(1).replace(".", ",") + " s";
  st.classList.toggle("diff", !LIVE.segui);
  $("#live-dir").disabled = LIVE.segui;
}, 500);
// niente "seeking" → differita libera: il video non ha controlli, i seek non chiesti sono di hls.js
// (posizione iniziale, salto dei buchi) e mandavano la visione in differita libera da sola
$("#live-vis").onclick = () => {
  LIVE.vede = !LIVE.vede;
  store.set("scout.liveVideo", LIVE.vede);
  liveOn(REC.on && recQui());
};
live.addEventListener("dblclick", () => videoLargo());   // come il video: doppio clic = più largo (pausa: ⏸)
const ZOOM_LIVE = zoomabile(live, $("#live-zoom"));
$("#live-altro").onclick = (e) => { e.stopPropagation(); $("#live-pop").classList.toggle("hidden"); };
$("#live-pop").onclick = (e) => e.stopPropagation();
document.addEventListener("click", () => $("#live-pop").classList.add("hidden"));
$("#live-nascondi").onclick = () => { $("#live-pop").classList.add("hidden"); $("#live-vis").click(); };
$("#live-m10").onclick = () => { liveLibera(); liveVai(live.currentTime - 10); };
$("#live-play").onclick = () => { if (live.paused) live.play().catch(() => {}); else { liveLibera(); live.pause(); } };
$("#live-dir").onclick = () => { LIVE.segui = true; live.play().catch(() => {}); };
$("#live-rit").onchange = () => {
  LIVE.rit = Number($("#live-rit").value) || 0; LIVE.segui = true;
  store.set("scout.liveRitardo", LIVE.rit);
};
$("#live-tc").onchange = () => {
  LIVE.tc = $("#live-tc").checked;
  store.set("scout.liveTc", LIVE.tc);
  toast(LIVE.tc ? "Timecode dal video visualizzato (rilevazione in differita)" : "Timecode dalla registrazione (rilevazione dal vivo)");
};
$("#live-stop").onclick = () => fermaRec().catch((e) => toast(e.message, true));

async function dialogoRec() {
  if (REC.on) return fermaRec();
  if (REC.programmata) {
    const cosa = await scelta("Registrazione programmata",
      `Avvio automatico alle <b>${oraTxt(REC.inizio)}</b> (tra ${fmtT(REC.manca)}).`,
      [{ v: "annulla", t: "Annulla programmazione" }, { v: "ora", t: "▶ Avvia ora", primaria: true }]);
    if (cosa === "ora") return avviaOra();
    if (cosa !== "annulla") return;
    await api("/api/video/cattura", { azione: "annulla" }).catch(() => {});
    REC.programmata = false; aggiornaRec(); return toast("Programmazione annullata");
  }
  if (!R.path) return toast("Nessuna partita aperta", true);
  const d = await api("/api/video/periferiche").catch(() => ({ video: [] }));
  const dev = d.video || [];
  const file = R.path.replace(/\.dvw$/i, "") + ".mp4";
  dialog(`<h2>Registrazione da telecamera</h2>
    <p class="note">Durante la registrazione i codici prendono il timecode dalla registrazione e il video è visibile
      in diretta o in differita. Solo video, senza audio. Allo stop il file può essere collegato alla partita.</p>
    <div class="form" style="grid-template-columns:1fr">
      <label>Telecamera<select id="rc-dev">${dev.map((v, i) => `<option value="${i}">${esc(v.nome)}</option>`).join("")}</select></label>
      <label>Formato<select id="rc-mod"><option>…</option></select></label>
      <div id="rc-tel" class="hidden"></div>
      <div id="rc-ant" class="hidden"></div>
      <label>File di destinazione<span style="display:flex;gap:8px"><input type="text" id="rc-file" value="${esc(file)}" style="flex:1" readonly><button id="rc-dove">Sfoglia…</button></span></label>
      <label>Avvio<select id="rc-quando"><option value="adesso">immediato</option><option value="ora">programmato</option></select></label>
      <span id="rc-dur-l"><label>Durata massima <span class="small">(hh:mm · vuoto = fino allo stop)</span><input type="text" id="rc-dur" placeholder="2:30"></label></span>
      <span id="rc-ora-l" class="hidden" style="display:none">
        <label>Ora di inizio<input type="time" id="rc-ini" step="60"></label>
        <label>Ora di fine <span class="small">(vuoto = fino allo stop)</span><input type="time" id="rc-fin" step="60"></label>
      </span>
    </div>
    <p class="note" id="rc-msg"></p>
    <div class="row-actions"><div class="grow"></div><button onclick="chiudiDialog()">Annulla</button>
      <button class="primary" id="rc-ok" ${dev.length ? "" : "disabled"}>● Avvia registrazione</button></div>`);
  let opz = [], ant = null;
  // anteprima della webcam prima di registrare, con la periferica e la modalità scelte
  const cfgWebcam = () => {
    const v = dev[Number($("#rc-dev").value) || 0] || {}, o = opz[Number($("#rc-mod").value)] || {};
    return { periferica: v.id, formato: o.formato || "", tipo: o.tipo || "", larghezza: o.larghezza || 0, altezza: o.altezza || 0, fps: o.fps || "" };
  };
  const modalita = async () => {
    const v = dev[Number($("#rc-dev").value) || 0];
    if (!v) return;
    // telefono: pannello di abbinamento con il QR; il formato (30/60 fps) si sceglie sull'app
    const tel = v.id === "__telefono__";
    $("#rc-tel").classList.toggle("hidden", !tel);
    $("#rc-ant").classList.toggle("hidden", tel);
    if (tel && ant) ant.spegni();
    if (tel && !$("#rc-tel").children.length) pannelloTelefono($("#rc-tel"), (s) => {
      const f = s.formato || {};
      if (s.collegato && f.fps) $("#rc-mod").innerHTML = `<option value="0">${f.larghezza}x${f.altezza} @${f.fps} · scelto sul telefono</option>`;
    });
    $("#rc-mod").innerHTML = "<option>Ricerca formati…</option>";
    opz = (await api("/api/video/opzioni?periferica=" + encodeURIComponent(v.id)).catch(() => ({ opzioni: [] }))).opzioni || [];
    $("#rc-mod").innerHTML = opz.length ? opz.map((o, i) => `<option value="${i}"${o.predefinita ? " selected" : ""}>${esc(o.etichetta)}</option>`).join("")
      : `<option value="-1">automatico</option>`;
  };
  $("#rc-dev").onchange = async () => { await modalita(); if (ant) ant.aggiorna(); };
  await modalita();
  ant = anteprimaWebcam($("#rc-ant"), cfgWebcam);
  $("#rc-mod").onchange = () => ant.aggiorna();
  /* stesse regole della pagina Video: immediata con durata, oppure programmata (un'ora già
   * passata vale per domani, e sotto è scritto cosa succederà) */
  const minuti = (t) => {
    t = String(t || "").trim();
    if (!t) return 0;
    const m = /^(\d+):([0-5]\d)$/.exec(t);
    return m ? Number(m[1]) * 60 + Number(m[2]) : (/^\d+$/.test(t) ? Number(t) : -1);
  };
  const prossima = (hhmm, dopo) => {
    const m = /^(\d{1,2}):(\d{2})$/.exec(String(hhmm || "").trim());
    if (!m) return 0;
    const base = dopo ? dopo * 1000 : Date.now();
    const d = new Date(base);
    const q = new Date(d.getFullYear(), d.getMonth(), d.getDate(), Number(m[1]), Number(m[2]), 0, 0);
    if (q.getTime() <= base + (dopo ? 0 : 5000)) q.setDate(q.getDate() + 1);
    return q.getTime() / 1000;
  };
  const quandoTxt = (ts) => {
    const d = new Date(ts * 1000);
    return (d.toDateString() === new Date().toDateString() ? "oggi" : "domani") + " alle " + d.toTimeString().slice(0, 5);
  };
  let Q = { prog: false, durata_min: 0 };
  const rivedi = () => {
    const prog = $("#rc-quando").value === "ora";
    $("#rc-dur-l").style.display = prog ? "none" : "";
    $("#rc-ora-l").style.display = prog ? "" : "none";
    $("#rc-ora-l").classList.toggle("hidden", !prog);
    const ok = $("#rc-ok");
    if (!prog) {
      const m = minuti($("#rc-dur").value);
      Q = { prog: false, durata_min: Math.max(0, m) };
      ok.textContent = "● Avvia registrazione";
      ok.disabled = !dev.length || m < 0;
      $("#rc-msg").textContent = m < 0 ? "Formato della durata: ore:minuti (es. 2:30)."
        : m ? `Avvio immediato · stop automatico dopo ${Math.floor(m / 60)} h ${m % 60} min.`
          : "Avvio immediato · stop manuale.";
      return;
    }
    const i = prossima($("#rc-ini").value);
    const f = i && $("#rc-fin").value ? prossima($("#rc-fin").value, i) : 0;
    Q = { prog: true, inizio_ts: i, fine_ts: f };
    ok.textContent = "⏱ Programma";
    ok.disabled = !dev.length || !i;
    $("#rc-msg").textContent = !i ? "Impostare l'ora di inizio."
      : `Avvio automatico ${quandoTxt(i)} · ` + (f ? `stop ${quandoTxt(f)}.` : "stop manuale.")
        + " Avvio anticipato possibile con «Avvia ora».";
  };
  $("#rc-quando").onchange = rivedi;
  ["rc-dur", "rc-ini", "rc-fin"].forEach((id) => { $("#" + id).oninput = rivedi; });
  rivedi();
  $("#rc-dove").onclick = async () => {
    const { path } = await api("/api/scegli", { tipo: "salva-file-video", iniziale: $("#rc-file").value });
    if (path) $("#rc-file").value = path;
  };
  $("#rc-ok").onclick = async () => {
    const v = dev[Number($("#rc-dev").value) || 0], o = opz[Number($("#rc-mod").value)] || {};
    const base = { periferica: v.id, formato: o.formato || "", tipo: o.tipo || "",
      larghezza: o.larghezza || 0, altezza: o.altezza || 0, fps: o.fps || "",
      file: $("#rc-file").value, partita: R.path };
    try {
      const r = await api("/api/video/cattura", Q.prog
        ? { ...base, azione: "programma", inizio_ts: Q.inizio_ts, fine_ts: Q.fine_ts }
        : { ...base, durata_min: Q.durata_min });
      if (!r.ok) return toast((Q.prog ? "Programmazione non riuscita: " : "Avvio non riuscito: ") + r.errore, true);
      REC.file = r.file; REC.partita = R.path;
      if (Q.prog) { REC.programmata = true; REC.manca = Q.inizio_ts - Date.now() / 1000; REC.inizio = r.inizio || Q.inizio_ts; }
      else { REC.on = true; REC.t0ms = Date.now(); }
      chiudiDialog(); aggiornaRec();
      toast(Q.prog ? "Registrazione programmata · avvio alle " + oraTxt(REC.inizio) : "Registrazione avviata");
    } catch (e) { toast(e.message, true); }
  };
}
async function fermaRec() {
  // il file si collega alla partita da cui è partita la registrazione: se nel frattempo
  // ne è stata aperta un'altra non si tocca niente, si dice solo dov'è finito il file
  const altra = REC.partita && R.path && REC.partita !== R.path;
  const ha = R.dati && R.dati.video;
  const cosa = await scelta("Stop registrazione",
    altra ? "Registrazione avviata da un'altra partita: il file non viene collegato a questa."
      : `Il file registrato può essere collegato a questa partita${ha ? ", al posto del video attuale" : ""}: i codici hanno già i timecode della registrazione.`,
    altra ? [{ v: "solo", t: "Stop", primaria: true }]
      : [{ v: "solo", t: "Stop senza collegare" }, { v: "collega", t: "Stop e collega alla partita", primaria: true }]);
  if (!cosa) return;
  let r;
  try { r = await fermaRegistrazione(); } catch (e) { return toast(e.message, true); }
  REC.on = false; REC.live = false; REC.partita = ""; aggiornaRec();
  if (!r.ok) return toast(r.errore, true);
  if (cosa === "solo") return toast(`Registrazione salvata (${fmtT(r.durata || 0)}), non collegata: ${r.file}`);
  R.dati.video = r.file;
  await salva(true);                                     // il .dvw ora punta al file registrato
  const d = await api("/api/scout/apri?path=" + encodeURIComponent(R.path));
  Object.assign(R.dati, { video: d.video, video_ok: d.video_ok, video_conversione: d.video_conversione });
  setupVideo();
  toast(`Registrazione salvata e collegata: ${fmtT(r.durata || 0)}${r.persi ? ` · ${r.persi} fotogrammi persi` : ""}`);
}
$("#nv-rec").onclick = () => dialogoRec().catch((e) => toast(e.message, true));
