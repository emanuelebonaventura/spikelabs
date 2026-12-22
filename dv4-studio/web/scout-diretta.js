/* Rilevazione: video della partita, registrazione e diretta. Stato R e funzioni comuni in scout.js, caricato prima. */
// ------------------------------------------------------------------ collegare un video alla partita
async function collegaVideo(scelto, prima = "") {
  const path = scelto || (await api("/api/scegli", { tipo: "video" })).path;
  if (!path) return;
  R.dati.video = path;
  if (!(await salva(true))) return;                      // il .dvw ora punta al video ([3VIDEO])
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
  if (!(await salva(true))) return;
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
  if (!(await salva(true))) return;                      // il .dvw ora punta al file registrato
  const d = await api("/api/scout/apri?path=" + encodeURIComponent(R.path));
  Object.assign(R.dati, { video: d.video, video_ok: d.video_ok, video_conversione: d.video_conversione });
  setupVideo();
  toast(`Registrazione salvata e collegata: ${fmtT(r.durata || 0)}${r.persi ? ` · ${r.persi} fotogrammi persi` : ""}`);
}
$("#nv-rec").onclick = () => dialogoRec().catch((e) => toast(e.message, true));
