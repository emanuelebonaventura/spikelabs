"use strict";
/* Funzioni condivise dalle pagine di SpikeLabs (squadre, combinazioni, rilevazione). */
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];

async function api(path, body) {
  const t0 = performance.now();
  let r;
  try { r = await fetch(path, body ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : {}); }
  catch (e) { Diario.evento("api-errore", { percorso: path.split("?")[0], errore: String(e.message || e), durata_ms: Math.round(performance.now() - t0) }); throw e; }
  const j = await r.json().catch(() => ({}));
  const d = Math.round(performance.now() - t0);
  if (!r.ok) Diario.evento("api-errore", { percorso: path.split("?")[0], codice: r.status, errore: j.errore || r.statusText, durata_ms: d });
  else if (d >= Diario.API_LENTA_MS && !Diario.lunga(path)) Diario.evento("api-lenta", { percorso: path.split("?")[0], durata_ms: d });
  if (!r.ok) throw Object.assign(new Error(j.errore || r.statusText), { codice: r.status, dati: j });
  return j;
}

/* ------------------------------------------------------------------ diario di funzionamento
 * Richiesta dell'utente 2026-11-15: "un logger in generale per vedere se ci sono bug e cose che rallentano la
 * rilevazione, così ti posso dare dei dati quando succede qualcosa". Ogni pagina con comune.js manda al server
 * (POST /api/diario → %LOCALAPPDATA%\SpikeLabs\diario\diario-<giorno>.jsonl, diario.py):
 *   errore-js, promessa, console-errore, risorsa  = errori del codice della pagina
 *   blocco        = fotogramma che ha tenuto occupata la pagina ≥ 200 ms, con le funzioni responsabili (LoAF)
 *   input-lento   = tasto o clic che ha impiegato ≥ 150 ms prima di comparire sullo schermo (Event Timing)
 *   pagina-ferma  = timer in ritardo ≥ 1,5 s con la pagina visibile
 *   api-lenta / api-errore = richieste al server lente (≥ 1,5 s) o fallite
 *   video-attesa / video-errore = video fermo in caricamento ≥ 1 s, errore del video
 *   apertura, stato (ogni 5 min: memoria, nodi, fotogrammi persi), segnalazione (pulsante ⚑ nella barra).
 * Ogni evento porta il contesto della pagina (Diario.contesto: la Rilevazione mette partita, righe, set, punteggio);
 * errori e segnalazioni anche gli ultimi tasti e clic. Il diario non deve mai rompere la pagina: tutto in try. */
const Diario = (() => {
  const coda = [], ultimi = [], visti = new Map(), PAG = location.pathname;
  const _fetch = window.fetch.bind(window);
  let minuto = 0, nelMinuto = 0, ultimoTasto = null;
  const pad = (n, l = 2) => String(n).padStart(l, "0");
  const ora = () => { const d = new Date(); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}.${pad(d.getMilliseconds(), 3)}`; };
  const corto = (u) => String(u || "").replace(location.origin, "").slice(0, 200);
  const descrivi = (el) => {
    try {
      if (!el || !el.tagName) return "";
      const t = el.tagName === "INPUT" || el.tagName === "TEXTAREA" ? "" : (el.innerText || "").trim().replace(/\s+/g, " ").slice(0, 30);
      return el.tagName.toLowerCase() + (el.id ? "#" + el.id : "") + (el.classList && el.classList.length ? "." + [...el.classList].slice(0, 2).join(".") : "") + (t ? ` "${t}"` : "");
    } catch (e) { return ""; }
  };
  const D = {
    API_LENTA_MS: 1500,
    contesto: null,                      // funzione della pagina → oggetto piccolo
    lunga: (p) => /^\/(media|video\/|live\/)|\.mjpg|\/api\/scegli|\/api\/foglio\/crea|\/api\/esci/.test(p),
    evento(tipo, dati = {}, conUltimi) {
      try {
        const m = Math.floor(Date.now() / 60000);
        if (m !== minuto) { minuto = m; nelMinuto = 0; }
        if (++nelMinuto > 120 && tipo !== "segnalazione") return;          // tetto: una pagina impazzita non riempie il disco
        const chiave = tipo + "|" + (dati.messaggio || dati.percorso || dati.funzioni || "");
        const sempre = /^(segnalazione|errore-js|promessa|salvataggio-errore|salvataggio-concorrente|uscita-)/.test(tipo);
        const pr = visti.get(chiave);
        if (!sempre && pr && Date.now() - pr.t < 10000) { pr.n++; return; }   // stesso evento ripetuto: si conta
        visti.set(chiave, { t: Date.now(), n: 0 });
        const ev = { t: ora(), tipo, pagina: PAG, ...dati };
        if (pr && pr.n) ev.ripetuti_prima = pr.n;
        if (D.contesto) { try { ev.ctx = D.contesto(); } catch (e) { ev.ctx = { errore: String(e) }; } }
        if (conUltimi) ev.ultime_azioni = ultimi.slice();
        coda.push(ev); if (coda.length > 400) coda.shift();
        if (sempre || /errore|promessa/.test(tipo)) D.invia();
      } catch (e) { /* mai */ }
    },
    invia(beacon) {
      if (!coda.length) return Promise.resolve();
      const ev = coda.splice(0), body = JSON.stringify({ eventi: ev });
      try {
        if (beacon && navigator.sendBeacon) { navigator.sendBeacon("/api/diario", new Blob([body], { type: "application/json" })); return Promise.resolve(); }
        return _fetch("/api/diario", { method: "POST", headers: { "Content-Type": "application/json" }, body, keepalive: body.length < 60000 })
          .then((r) => { if (!r.ok) throw new Error(r.status); })
          .catch(() => { coda.unshift(...ev.slice(-200)); });          // server spento: si riprova al giro dopo
      } catch (e) { return Promise.resolve(); }
    },
  };
  const azione = (a) => { ultimi.push({ t: ora().slice(11), ...a }); if (ultimi.length > 25) ultimi.shift(); };
  try {
    window.addEventListener("error", (e) => {
      if (e.target && e.target !== window && e.target.tagName) {
        if (e.target.tagName === "VIDEO" || e.target.tagName === "SOURCE") return;    // lo dice video-errore
        return D.evento("risorsa", { elemento: e.target.tagName.toLowerCase(), percorso: corto(e.target.src || e.target.href) });
      }
      D.evento("errore-js", { messaggio: String(e.message), file: corto(e.filename), riga: e.lineno, colonna: e.colno, stack: e.error && e.error.stack ? String(e.error.stack).slice(0, 2000) : "" }, true);
    }, true);
    window.addEventListener("unhandledrejection", (e) => {
      const r = e.reason || {};
      D.evento("promessa", { messaggio: String(r.message || r).slice(0, 500), stack: r.stack ? String(r.stack).slice(0, 2000) : "" }, true);
    });
    const ce = console.error.bind(console);
    const fmtLog = (x) => { if (x && x.stack) return x.stack; if (typeof x === "object" && x !== null) { try { return JSON.stringify(x); } catch (_) { return String(x); } } return String(x); };
    console.error = (...a) => { ce(...a); D.evento("console-errore", { messaggio: a.map(fmtLog).join(" ").slice(0, 1000) }); };
    document.addEventListener("keydown", (e) => {
      if (e.repeat && /^(Control|Shift|Alt|Meta)$/.test(e.key)) return;
      ultimoTasto = { tasto: (e.ctrlKey ? "Ctrl+" : "") + (e.altKey ? "Alt+" : "") + (e.shiftKey && e.key.length > 1 ? "Shift+" : "") + e.key, dove: descrivi(e.target), ts: e.timeStamp };
      azione({ tasto: ultimoTasto.tasto, dove: ultimoTasto.dove });
    }, true);
    document.addEventListener("click", (e) => azione({ clic: descrivi(e.target.closest("button,a,[data-i],input,select,label,td,tr") || e.target) }), true);
    // fotogrammi lunghi con le funzioni responsabili (Chrome 123+), altrimenti i long task
    const PO = window.PerformanceObserver, tipi = (PO && PO.supportedEntryTypes) || [];
    if (tipi.includes("long-animation-frame")) {
      new PO((l) => l.getEntries().forEach((x) => {
        if (x.duration < 200) return;
        const sc = (x.scripts || []).slice().sort((a, b) => b.duration - a.duration).slice(0, 4).map((s) => ({
          funzione: s.sourceFunctionName || "", file: corto(s.sourceURL).split("/").pop() + (s.sourceCharPosition >= 0 ? ":" + s.sourceCharPosition : ""),
          invocata_da: String(s.invoker || "").slice(0, 80), ms: Math.round(s.duration), stile_layout_ms: Math.round(s.forcedStyleAndLayoutDuration || 0) }));
        const vicino = ultimoTasto && x.startTime >= ultimoTasto.ts - 50 && x.startTime - ultimoTasto.ts < 1000;
        D.evento("blocco", { durata_ms: Math.round(x.duration), bloccante_ms: Math.round(x.blockingDuration || 0),
          rendering_ms: Math.round(x.renderStart ? x.startTime + x.duration - x.renderStart : 0),
          funzioni: sc.map((s) => s.funzione || s.invocata_da).join(", "), script: sc, ultimo_tasto: vicino ? ultimoTasto.tasto : undefined });
      })).observe({ type: "long-animation-frame", buffered: false });
    } else if (tipi.includes("longtask")) {
      new PO((l) => l.getEntries().forEach((x) => { if (x.duration >= 200) D.evento("blocco", { durata_ms: Math.round(x.duration) }); })).observe({ type: "longtask" });
    }
    if (tipi.includes("event")) {
      new PO((l) => l.getEntries().forEach((x) => {
        if (x.duration < 150 || !/key|click|pointer|mouse|input/.test(x.name)) return;
        D.evento("input-lento", { evento: x.name, durata_ms: Math.round(x.duration), attesa_ms: Math.round(x.processingStart - x.startTime),
          elaborazione_ms: Math.round(x.processingEnd - x.processingStart), disegno_ms: Math.round(x.startTime + x.duration - x.processingEnd),
          bersaglio: descrivi(x.target), tasto: /key/.test(x.name) && ultimoTasto && Math.abs(ultimoTasto.ts - x.startTime) < 50 ? ultimoTasto.tasto : undefined });
      })).observe({ type: "event", durationThreshold: 104, buffered: false });
    }
    // timer in ritardo con la pagina visibile = pagina ferma (anche per lavoro fuori dagli script: disegno, memoria)
    let atteso = performance.now() + 1000, eraNascosta = false;
    setInterval(() => {
      const adesso = performance.now(), ritardo = adesso - atteso, vis = document.visibilityState === "visible";
      if (ritardo >= 1500 && vis && !eraNascosta) D.evento("pagina-ferma", { ritardo_ms: Math.round(ritardo) });
      eraNascosta = !vis; atteso = adesso + 1000;
    }, 1000);
    // video: attese di caricamento ≥ 1 s ed errori (gli eventi dei media non risalgono: si ascoltano in cattura)
    const attese = new WeakMap();
    const nomeVideo = (v) => { try { return decodeURIComponent(corto(v.currentSrc).split(/[/=\\]/).pop() || "").slice(-80); } catch (e) { return ""; } };
    document.addEventListener("waiting", (e) => { if (e.target.tagName === "VIDEO") attese.set(e.target, { t: performance.now(), da: e.target.currentTime }); }, true);
    const fineAttesa = (e) => {
      const a = attese.get(e.target); if (!a) return; attese.delete(e.target);
      const d = performance.now() - a.t;
      if (d < 1000) return;
      const v = e.target; let buf = "";
      try { for (let i = 0; i < v.buffered.length; i++) buf += `${v.buffered.start(i).toFixed(1)}-${v.buffered.end(i).toFixed(1)} `; } catch (_) { /* */ }
      D.evento("video-attesa", { durata_ms: Math.round(d), secondo: +a.da.toFixed(1), video: nomeVideo(v), velocita: v.playbackRate, caricato: buf.trim().slice(0, 200) });
    };
    document.addEventListener("playing", fineAttesa, true); document.addEventListener("canplay", fineAttesa, true);
    document.addEventListener("error", (e) => {
      const v = e.target; if (!v || v.tagName !== "VIDEO" || !v.error) return;
      D.evento("video-errore", { codice: v.error.code, messaggio: v.error.message || "", secondo: +v.currentTime.toFixed(1), video: nomeVideo(v) }, true);
    }, true);
    const risorse = () => {
      const r = { nodi: document.getElementsByTagName("*").length };
      if (performance.memory) { r.memoria_js_mb = Math.round(performance.memory.usedJSHeapSize / 2 ** 20); r.limite_mb = Math.round(performance.memory.jsHeapSizeLimit / 2 ** 20); }
      const vs = [...document.querySelectorAll("video")].filter((v) => v.currentSrc && v.getVideoPlaybackQuality);
      if (vs.length) r.video = vs.map((v) => { const q = v.getVideoPlaybackQuality(); return { video: nomeVideo(v), fotogrammi: q.totalVideoFrames, persi: q.droppedVideoFrames }; });
      return r;
    };
    D.risorse = risorse;
    setInterval(() => { if (document.visibilityState === "visible") D.evento("stato", risorse()); }, 300000);
    window.addEventListener("load", () => setTimeout(() => {
      const n = performance.getEntriesByType("navigation")[0];
      D.evento("apertura", { caricamento_ms: n ? Math.round(n.loadEventEnd || n.duration) : undefined, finestra: `${innerWidth}x${innerHeight}`,
        browser: (navigator.userAgent.match(/Chrome\/[\d.]+/) || [""])[0], ...risorse() });
    }, 0));
    setInterval(() => D.invia(), 4000);
    window.addEventListener("pagehide", () => D.invia(true));
    document.addEventListener("visibilitychange", () => { if (document.visibilityState === "hidden") D.invia(true); });
  } catch (e) { /* il diario non deve mai fermare la pagina */ }
  return D;
})();

/* Segnala un problema: pulsante ⚑ nella barra (e azione "segnala" del layout dei tasti della Rilevazione).
 * Scrive nel diario l'istante, la nota, il contesto e gli ultimi tasti e clic: per l'analisi basta l'ora. */
function segnalaProblema() {
  if (document.getElementById("diario-dlg")) return;
  const quando = new Date(), hh = quando.toLocaleTimeString("it-IT");
  const m = document.createElement("div"); m.id = "diario-dlg"; m.className = "modal";
  m.innerHTML = `<div class="card" style="max-width:600px">
    <h3 style="margin-top:0">Segnala un problema</h3>
    <p class="small">Istante registrato: <b>${hh}</b>. Nel diario vanno anche il contesto della pagina e gli ultimi tasti e clic.</p>
    <textarea id="dg-nota" rows="4" style="width:100%;box-sizing:border-box" placeholder="Descrizione (facoltativa): cosa è successo, cosa era atteso"></textarea>
    <div class="small" id="dg-info" style="margin:8px 0;opacity:.75;word-break:break-all"></div>
    <div style="display:flex;gap:8px;flex-wrap:wrap;justify-content:flex-end;margin-top:10px">
      <button type="button" id="dg-cartella">Apri cartella del diario</button>
      <button type="button" id="dg-pacchetto" title="Zip degli ultimi 3 giorni del diario e della configurazione, in Download">Pacchetto diagnostica</button>
      <button type="button" id="dg-annulla">Annulla</button>
      <button type="button" class="primary" id="dg-ok">Segnala</button>
    </div></div>`;
  document.body.appendChild(m);
  const tasti = (e) => {
    if (e.key === "Escape") { e.preventDefault(); chiudi(); }
    else if (e.key === "Enter" && e.ctrlKey) { e.preventDefault(); m.querySelector("#dg-ok").click(); }
    e.stopPropagation();
  };
  const chiudi = () => { m.remove(); document.removeEventListener("keydown", tasti, true); };
  document.addEventListener("keydown", tasti, true);
  const nota = m.querySelector("#dg-nota"); nota.focus();
  fetch("/api/diario").then((r) => r.json()).then((s) => { m.querySelector("#dg-info").textContent = `Diario di oggi: ${s.eventi_oggi} eventi · ${s.file}`; }).catch(() => {});
  const registra = (extra) => { Diario.evento("segnalazione", { nota: nota.value.trim(), istante: hh, ...(Diario.risorse ? Diario.risorse() : {}), ...extra }, true); return Diario.invia(); };
  m.querySelector("#dg-annulla").onclick = chiudi;
  m.querySelector("#dg-cartella").onclick = () => api("/api/diario/apri", {}).catch((e) => toast(e.message, true));
  m.querySelector("#dg-pacchetto").onclick = async () => {
    await registra({ pacchetto: true });
    try { const r = await api("/api/diario/pacchetto", { giorni: 3 }); chiudi(); toast("Pacchetto diagnostica: " + r.file); api("/api/apri-cartella", { path: r.file }).catch(() => {}); }
    catch (e) { toast(e.message, true); }
  };
  m.querySelector("#dg-ok").onclick = async () => { await registra({}); chiudi(); toast("Segnalazione registrata alle " + hh); };
}
document.addEventListener("click", (e) => { if (e.target.closest("#nav-segnala")) segnalaProblema(); });
function toast(msg, err) {
  let el = $("#toast");
  if (!el) { el = document.createElement("div"); el.id = "toast"; el.className = "toast hidden"; document.body.appendChild(el); }
  el.textContent = msg; el.classList.toggle("err", !!err); el.classList.remove("hidden");
  clearTimeout(toast._t); toast._t = setTimeout(() => el.classList.add("hidden"), err ? 6000 : 2600);
}
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
/* ------------------------------------------------------------------ partita modificata in un'altra finestra
 * Il server risponde 409 al salvataggio se il file è cambiato dopo l'apertura in questa pagina (salvataggi.py). La
 * striscia non blocca la rilevazione in corso: i salvataggi restano sospesi finché non si sceglie. In tutti e due i
 * casi la versione che si perde resta fra le versioni precedenti della partita. */
const Conflitto = {
  aperto: false,
  mostra({ modifiche, ricarica, sostituisci }) {
    let el = $("#conflitto");
    if (!el) { el = document.createElement("div"); el.id = "conflitto"; el.className = "conflitto"; document.body.appendChild(el); }
    this.aperto = true;
    el.innerHTML = `<div><b>Partita modificata in un'altra finestra</b><span>${modifiche
      ? "Salvataggio sospeso in questa pagina. La versione non scelta resta fra le versioni precedenti (Partite → ⋯)."
      : "Questa pagina mostra il contenuto precedente."}</span></div>
      <button data-c="r" class="primary">Ricarica dal file</button>${modifiche ? `<button data-c="s">Mantieni questa pagina</button>` : ""}`;
    el.querySelectorAll("button").forEach((b) => b.onclick = async () => {
      el.querySelectorAll("button").forEach((x) => { x.disabled = true; });
      try { await (b.dataset.c === "r" ? ricarica() : sostituisci()); this.chiudi(); }
      catch (e) { toast("Operazione non riuscita: " + e.message, true); el.querySelectorAll("button").forEach((x) => { x.disabled = false; }); }
    });
  },
  chiudi() { this.aperto = false; const el = $("#conflitto"); if (el) el.remove(); },
  /* tornando sulla finestra: se il file è cambiato si vede subito, prima di modificare la versione vecchia */
  sorveglia(controllo) {
    let inCorso = false;
    const via = async () => {
      if (inCorso || this.aperto || document.visibilityState === "hidden") return;
      inCorso = true;
      try { await controllo(); } catch (e) { /* server occupato o in riavvio: ci pensa il salvataggio */ } finally { inCorso = false; }
    };
    window.addEventListener("focus", via);
    document.addEventListener("visibilitychange", via);
  },
};
/* copie di sicurezza (backup.py): cosa segnalare, "" se tutto a posto */
function avvisoBackup(s) {
  if (!s.attivo) return "";
  if (s.errore) return "Copia non riuscita: " + s.errore;
  if (s.giorni !== null && s.giorni >= 7) return `Ultima copia di ${s.giorni} giorni fa`;
  if (s.stesso_disco) return "Cartella sullo stesso disco delle partite: un guasto del disco perderebbe anche le copie";
  return "";
}
const testoAdattati = (L) => (L && L.length ? ` · caratteri non previsti dal formato .dvw: ${L.map(([a, b]) => `${a} → ${b}`).join(", ")}` : "");
/* ------------------------------------------------------------------ preferenze
 * Pagina Preferenze (richiesta dell'utente 2026-11-12: "tutto modificabile, piano piano riguardiamo tutto").
 * Le scelte dell'utente stanno in preferenze.json accanto a studio.py (viaggiano con la cartella); qui
 * l'elenco con i valori predefiniti. Le voci con file "imp" sono le impostazioni della rilevazione
 * (impostazioni.json, ⚙ della Rilevazione). Le chiavi sono quelle che le pagine usavano già con store:
 * store.get/set di una di queste chiavi legge e scrive il file invece del browser, e la prima volta
 * porta nel file il valore già salvato nel browser. */
const IMPOSTAZIONI_DEF = {
  battuta: "numero", tempoAl: "fondamentale", alzataAuto: true, alzataAnticipo: 0.5, difesaAuto: true, muroAuto: true,
  f12Collegati: true, f12Prossimo: false, posizionaVideo: true, secondiPrima: 0, direzioniCollegate: true, difensoreDallaZona: true,
  insTempo: "selezionato", ritardo: { S: 0, A: 0, F: 0 }, tempiDerivati: true, f12Successivi: true, f12Altra: 4, f12Stessa: 4.5,
  f12Seconda: 3, arrivoDaRicevitore: true, baseCentro: true, colpoDef: "H", muroDef: "2", f12Tutti: false,
  valutazioniCollegate: true,
  /* effetti consentiti fra codici collegati: per ogni valutazione del primo (battuta, attacco) le valutazioni
   * ammesse del secondo (ricezione, muro, difesa dell'altra squadra subito dopo); il primo carattere è quello
   * che si scrive quando il secondo non è ammesso, "" = nessun vincolo. Base: tabella «Codici composti» di DV4,
   * più le coppie che negli scout delle stagioni arrivano almeno al 7% della casella (78 .dvw, 21.834 coppie):
   * A! → B− 31%, A− → B! 11%, A+ → B/ 28%, A+ → D# 26%, A+ → D/ 13%;
   * e A− → D/, rara ma corretta: attacco debole e difesa che torna subito nel campo avversario */
  effettiCollegati: {
    SR: { "#": "=", "+": "-", "!": "!", "-": "#+", "/": "/", "=": "" },
    AB: { "#": "=+-", "+": "-/", "!": "!-", "-": "+!", "/": "#", "=": "" },
    AD: { "#": "=", "+": "-#/", "!": "", "-": "+#/", "/": "", "=": "" },
  },
};
const EFFETTI_COPPIE = [["SR", "S", "R", "Battuta → Ricezione"], ["AB", "A", "B", "Attacco → Muro"], ["AD", "A", "D", "Attacco → Difesa"]];
const EFFETTI_VAL = ["#", "+", "!", "-", "/", "="];
/* tabella degli effetti con le righe mancanti prese dai predefiniti */
function effettiTabella(x) {
  const d = IMPOSTAZIONI_DEF.effettiCollegati, o = {};
  for (const [k] of EFFETTI_COPPIE) o[k] = { ...d[k], ...((x || {})[k] || {}) };
  return o;
}
/* coppia di codici collegati per la riga i (codici normalizzati, squadre diverse, uno subito dopo l'altro):
 * {coppia, p: indice del primo, s: indice del secondo} oppure null */
function effettiCoppia(rows, i, dir) {
  const sk = (r) => (r && /^[*a]\d\d[SREABDF]/.test(r.code) ? r.code[3] : null);
  const p = dir > 0 ? i : i - 1, s = dir > 0 ? i + 1 : i;
  const a = sk(rows[p]), b = sk(rows[s]);
  if (!a || !b || rows[p].code[0] === rows[s].code[0]) return null;
  const k = EFFETTI_COPPIE.find(([, x, y]) => x === a && y === b);
  return k ? { coppia: k[0], p, s } : null;
}
/* il secondo è ammesso dopo il primo? (cella vuota = nessun vincolo) */
function effettoAmmesso(tab, coppia, v1, v2) { const c = (tab[coppia] || {})[v1] || ""; return !c || c.includes(v2); }
const TEMI = [["viola", "Viola"], ["blu", "Blu"], ["verde", "Verde"], ["giallorosso", "Giallorosso"], ["grafite", "Grafite"]];
const PREF_SCHEMA = [
  { id: "generale", t: "Generale", gruppi: [
    { t: "Squadra", voci: [
      { k: "mia.squadra", tipo: "testo", def: "Aquila", t: "Squadra di riferimento",
        nota: "Nome o codice (es. Aquila, AQ26). Squadra proposta all'apertura in Posizioni quando gioca." },
    ] },
    { t: "Aspetto", voci: [
      { k: "ui.tema", tipo: "scelta", def: "viola", voci: TEMI, t: "Tema",
        nota: "Colore d'accento di tutte le pagine. Superfici, colori di casa/ospite e dei fondamentali restano invariati." },
    ] },
  ] },
  { id: "rilevazione", t: "Rilevazione", gruppi: [
    { t: "Video", voci: [
      { k: "scout.videoSalto2", tipo: "num", def: 2, min: 0.5, max: 30, step: 0.5, unita: "s", t: "Salto avanti / indietro", nota: "Tasti di salto del video." },
      { k: "scout.videoMuto", tipo: "bool", def: false, t: "Audio disattivato", nota: "Stato del pulsante 🔇 all'apertura." },
      { k: "scout.campoVerticale", tipo: "bool", def: false, t: "Campo verticale", nota: "Squadra di sinistra in basso, rete orizzontale." },
      { k: "scout.codiciInfo", tipo: "bool", def: false, t: "Colonne aggiuntive nell'elenco codici", nota: "Tipo esteso, fase, posizione dei palleggiatori (pulsante ⓘ)." },
    ] },
    { t: "Assegnazione dei giocatori 00", voci: [
      { k: "scout.asgDurata", tipo: "num", def: 8, min: 3, max: 30, step: 1, unita: "s", t: "Durata dello spezzone in loop", nota: "Dal timecode del codice da assegnare." },
    ] },
    { t: "Registrazione dal vivo", voci: [
      { k: "scout.liveVideo", tipo: "bool", def: false, t: "Visione del video durante la registrazione", nota: "Diretta / differita nel riquadro della Rilevazione." },
      { k: "scout.liveRitardo", tipo: "scelta", def: 0, voci: [[0, "Minimo"], [5, "5 s"], [10, "10 s"], [15, "15 s"], [20, "20 s"], [30, "30 s"], [60, "60 s"]], t: "Ritardo della differita" },
      { k: "scout.liveTc", tipo: "bool", def: false, t: "Timecode dal video visualizzato", nota: "Disattivato: timecode dalla registrazione." },
    ] },
    { t: "Battuta e timecode", file: "imp", voci: [
      { k: "battuta", tipo: "scelta", voci: [["no", "Disattivata"], ["numero", "Numero giocatore"], ["numeroS", "Numero + S"]], t: "Battuta automatica",
        nota: "Con Numero + S il timecode della battuta coincide con il fine azione precedente." },
      { k: "tempoAl", tipo: "scelta", voci: [["fondamentale", "Tasto del fondamentale"], ["inizio", "Prima cifra"]], t: "Timecode del codice",
        nota: "Tasto del fondamentale: S, A, combinazione (X5) o valutazione se la A è omessa." },
      { k: "ritardo", tipo: "campi", t: "Compensazione del ritardo di digitazione", nota: "Secondi sottratti al timecode.",
        campi: [{ s: "S", t: "Battuta" }, { s: "A", t: "Attacco" }, { s: "F", t: "Free ball" }].map((c) => ({ ...c, tipo: "num", min: 0, max: 5, step: 0.1, unita: "s" })) },
      { k: "tempiDerivati", tipo: "bool", t: "Timecode derivati", nota: "Ricezione = battuta · muro e difesa = attacco o free ball · alzata = attacco − anticipo." },
      { k: "alzataAnticipo", tipo: "num", min: 0, max: 3, step: 0.5, unita: "s", t: "Anticipo dell'alzata", nota: "Rispetto all'attacco. Vale per alzata automatica, F12 e Ins." },
      { k: "insTempo", tipo: "scelta", voci: [["selezionato", "Codice selezionato"], ["video", "Posizione del video"]], t: "Timecode del codice inserito (Ins)" },
    ] },
    { t: "Allineamento video (F12)", file: "imp", voci: [
      { k: "f12Collegati", tipo: "bool", t: "Allinea i codici collegati", nota: "Ricezione, alzata, muro e difese seguono il codice allineato." },
      { k: "f12Successivi", tipo: "bool", t: "Allinea gli attacchi successivi dello scambio",
        nota: "Attacchi seguenti con timecode non plausibile (meno di 2,5 s, per PR, P2 e PP meno di 1 s, o più di 7 s dopo il precedente) a intervallo fisso." },
      { k: "f12Altra", tipo: "num", min: 1, max: 10, step: 0.5, unita: "s", t: "Intervallo: attacco dell'altra squadra" },
      { k: "f12Stessa", tipo: "num", min: 1, max: 10, step: 0.5, unita: "s", t: "Intervallo: riattacco della stessa squadra" },
      { k: "f12Seconda", tipo: "num", min: 1, max: 10, step: 0.5, unita: "s", t: "Intervallo: PR, P2, PP" },
      { k: "f12Prossimo", tipo: "bool", t: "Seleziona il codice successivo", nota: "Dopo l'allineamento passa al primo codice non ancora allineato." },
      { k: "f12Tutti", tipo: "bool", t: "F12 sposta anche tutte le righe seguenti",
        nota: "Come «Allinea da qui in poi» (Shift+F12) fino alla fine della partita, senza conferma: stesso scarto su tutte le righe dopo il codice." },
      { k: "posizionaVideo", tipo: "bool", t: "Posiziona il video sul codice selezionato", nota: "Se disattivato, il video prosegue durante le correzioni." },
      { k: "secondiPrima", tipo: "num", min: 0, max: 10, step: 0.5, unita: "s", t: "Pre-roll", nota: "Secondi di video prima del timecode quando si seleziona un codice." },
    ] },
    { t: "Codici automatici", file: "imp", voci: [
      { k: "colpoDef", tipo: "scelta", voci: [["", "Nessuno"], ["H", "H forte"], ["P", "P piazzato"], ["T", "T pallonetto"]], t: "Colpo predefinito dell'attacco",
        nota: "Tipo esteso scritto negli attacchi senza colpo." },
      { k: "muroDef", tipo: "scelta", voci: [["", "Nessuno"], ["0", "0"], ["1", "1"], ["2", "2"], ["3", "3"], ["4", "4"]], t: "Giocatori a muro predefiniti",
        nota: "Scritti negli attacchi senza giocatori a muro." },
      { k: "alzataAuto", tipo: "bool", t: "Alzata", nota: "Del palleggiatore in campo; tipo e attaccante servito dalla combinazione." },
      { k: "difesaAuto", tipo: "bool", t: "Difesa dopo A− e A+", nota: "Difesa avversaria + dopo A−, − dopo A+; giocatore 00." },
      { k: "muroAuto", tipo: "bool", t: "Muro e copertura dopo A!", nota: "Muro ! del giocatore di fronte, copertura ! della squadra in attacco." },
      { k: "arrivoDaRicevitore", tipo: "bool", t: "Arrivo della battuta dal ricevitore", nota: "Con la zona di partenza scritta (5S5.13+): zona di arrivo dal posto del ricevitore e dalla rotazione." },
      { k: "baseCentro", tipo: "bool", t: "Base sul primo tempo", nota: "Dopo ricezione # + ! −, base dalla tabella «Basi del primo tempo» del Post-scout." },
    ] },
    { t: "Modifica codice", file: "imp", voci: [
      { k: "direzioniCollegate", tipo: "bool", t: "Direzioni collegate", nota: "Ricezione come la battuta, muro di fronte alla partenza, difese come l'attacco." },
      { k: "difensoreDallaZona", tipo: "bool", t: "Difensore dalla zona di arrivo", nota: "Per specializzazione; vale anche per il muro automatico." },
      { k: "valutazioniCollegate", tipo: "bool", t: "Valutazioni collegate",
        nota: "Modificando battuta, ricezione, attacco, muro o difesa, il codice collegato dell'altra squadra con una valutazione non consentita dalla tabella prende quella predefinita." },
      { k: "effettiCollegati", tipo: "effetti", t: "Effetti consentiti",
        nota: "Per ogni valutazione del primo codice, valutazioni consentite del secondo; la prima è la predefinita, cella vuota = nessun vincolo. Le coppie fuori tabella compaiono come avviso nell'elenco codici, senza blocchi." },
    ] },
    { t: "Tasti", voci: [
      { tipo: "azione", id: "tasti", t: "Layout dei tasti", nota: "Funzioni e caratteri del codice associati ai tasti.", testo: "Modifica layout…" },
    ] },
  ] },
  { id: "postscout", t: "Post-scout", gruppi: [
    { t: "Spezzone", voci: [
      { k: "cr.spezzone", tipo: "campi", def: { pre: 1, post: 5, fine: false }, t: "Spezzone di ogni azione",
        campi: [{ s: "pre", t: "Prima", tipo: "num", min: 0, max: 15, step: 0.5, unita: "s" }, { s: "post", t: "Dopo", tipo: "num", min: 0, max: 30, step: 0.5, unita: "s" },
          { s: "fine", t: "Fino al fine azione", tipo: "bool" }] },
    ] },
    { t: "Revisione", voci: [
      { k: "cr.autoAvanti", tipo: "bool", def: true, t: "Avanzamento automatico a record completo" },
      { k: "cr.filtro", tipo: "scelta", def: "tutti", voci: [["mancanti", "Da completare"], ["auto", "Automatiche"], ["tutti", "Tutti"]], t: "Filtro dell'elenco all'apertura" },
      { k: "cr.campi", tipo: "campi", def: { comb: true, base: true, arr: true, est: true, dopo: true, t: false }, t: "Campi da rivedere",
        campi: [["comb", "Combinazione"], ["base", "Base"], ["arr", "Arrivo"], ["est", "Colpo"], ["dopo", "Dopo l'attacco (muro e difesa)"], ["t", "Timecode di tutti gli attacchi"]].map(([s, t]) => ({ s, t, tipo: "bool" })) },
      { k: "cr.sogliaMancanti", tipo: "num", def: 4, min: 2, max: 8, step: 0.5, t: "Possibili attacchi mancanti da",
        nota: "Guadagno minimo del motore per segnalare uno scambio. Misurato togliendo attacchi veri: 3 = 64% ritrovati, 12% degli scambi intatti segnalati; 4 = 46% e 4%; 5 = 25% e 2%." },
      { k: "cr.dopoSoloContinua", tipo: "bool", def: false, t: "Dopo l'attacco solo su + − !",
        nota: "Spenta: muro e difesa su tutti gli attacchi; da completare solo su + − ! o con un giocatore 00. Accesa: la riga compare solo dove lo scambio continua." },
    ] },
    { t: "Timecode del motore", voci: [
      { k: "cr.sogliaAB", tipo: "num", def: 2, min: 1, max: 10, step: 1, unita: "s", t: "Confronto A/B da",
        nota: "Distanza fra timecode dello scout e stima del motore oltre la quale il timecode va validato." },
      { k: "cr.bAutomatico", tipo: "bool", def: true, t: "Stima del motore automatica con affidabilità alta",
        nota: "Entrando nella revisione, B applicato da solo (stato Automatico, tasto A per tornare allo scout)." },
    ] },
    { t: "Proposte automatiche", voci: [
      { k: "cr.fiducia", tipo: "num", def: 90, min: 50, max: 100, step: 5, unita: "%", t: "Fiducia minima per combinazioni e basi automatiche",
        nota: "Preparazione automatica: applicate solo le proposte con almeno questa probabilità." },
    ] },
    { t: "Regole dello scout", voci: [
      { k: "cr.basiPrimoTempo", tipo: "tabella", def: { X1: ["K1", "KM"], XM: ["KC"], X7: ["K7"], X2: ["K2"], XC: ["KC", "KP"], XD: ["KC", "KP"] },
        t: "Basi del primo tempo", col: ["Combinazione", "Basi compatibili"],
        nota: "Una base sola: impostata e confermata. Più basi: la più probabile, automatica. Vale anche per «Base sul primo tempo» della Rilevazione." },
      { k: "cr.combPalleggiatore", tipo: "lista", def: ["PP", "P2", "PR"], t: "Attacchi del palleggiatore",
        nota: "Combinazioni proposte quando attacca il palleggiatore, in ordine di frequenza." },
    ] },
  ] },
  { id: "analisi", t: "Analisi e Montaggi", gruppi: [
    { t: "Coni (analisi nuove)", voci: [
      { k: "an.cMin", tipo: "num", def: 10, min: 0, max: 50, step: 1, unita: "%", t: "Nascondi i coni sotto" },
      { k: "an.cAlto", tipo: "num", def: 25, min: 0, max: 100, step: 1, unita: "%", t: "Colore pieno da" },
      { k: "an.cord", tipo: "scelta", def: "posto", voci: [["posto", "Posto d'attacco"], ["uso", "Utilizzo"], ["codice", "Codice"]], t: "Ordine dei campetti" },
      { k: "an.cEtich", tipo: "scelta", def: "np", voci: [["np", "Colpi e %"], ["n", "Solo colpi"], ["p", "Solo %"]], t: "Etichetta dei coni" },
      { k: "an.cGioc", tipo: "bool", def: true, t: "Giocatori sotto il campetto" },
      { k: "an.cFreccia", tipo: "bool", def: true, t: "Freccia della rincorsa" },
    ] },
    { t: "Montaggi", voci: [
      { k: "mont.pre", tipo: "num", def: 4, min: 0, max: 15, step: 0.5, unita: "s", t: "Solo il colpo: secondi prima" },
      { k: "mont.post", tipo: "num", def: 3, min: 0, max: 30, step: 0.5, unita: "s", t: "Solo il colpo: secondi dopo" },
    ] },
  ] },
];
const PREF_VOCI = {};
PREF_SCHEMA.forEach((s) => s.gruppi.forEach((g) => g.file !== "imp" && g.voci.forEach((v) => { if (v.k) PREF_VOCI[v.k] = v; })));
const _clona = (v) => (v === undefined ? v : JSON.parse(JSON.stringify(v)));
// lettura sincrona: le pagine leggono le preferenze mentre si caricano (server locale, pochi ms)
const PREF = (() => {
  try {
    const x = new XMLHttpRequest(); x.open("GET", "/api/preferenze", false); x.send();
    if (x.status === 200) return JSON.parse(x.responseText).valori || {};
  } catch { /* server senza preferenze: resta il browser */ }
  return null;
})();
const _prefCoda = {};
function _prefInvia(k) {
  _prefCoda[k] = PREF[k] === undefined ? null : PREF[k];
  clearTimeout(_prefInvia.t); _prefInvia.t = setTimeout(_prefFlush, 400);
}
function _prefFlush() {
  const valori = { ..._prefCoda }; Object.keys(_prefCoda).forEach((k) => delete _prefCoda[k]);
  if (!Object.keys(valori).length) return;
  fetch("/api/preferenze", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ valori }), keepalive: true }).catch(() => {});
}
addEventListener("pagehide", _prefFlush);
function _prefDalBrowser(k) {                   // valore salvato nel browser prima del file delle preferenze
  try {
    let v = localStorage.getItem("dv4studio." + k);
    if (v !== null) return JSON.parse(v);
    v = localStorage.getItem(k);                 // chiavi scritte a mano (scout.asgDurata, scout.live…)
    if (v === null) return undefined;
    const t = PREF_VOCI[k].tipo;
    if (t === "bool") return v === "1" || v === "true";
    if (t === "num" || (t === "scelta" && typeof PREF_VOCI[k].def === "number")) return Number(v) || 0;
    return v;
  } catch { return undefined; }
}
const store = {
  get(k, d) {
    if (PREF && PREF_VOCI[k]) {
      if (k in PREF) return _clona(PREF[k]);
      const v = _prefDalBrowser(k);
      if (v !== undefined) { PREF[k] = v; _prefInvia(k); return _clona(v); }
      return d !== undefined ? d : _clona(PREF_VOCI[k].def);
    }
    try { const v = localStorage.getItem("dv4studio." + k); return v === null ? d : JSON.parse(v); } catch { return d; }
  },
  set(k, v) {
    if (PREF && PREF_VOCI[k]) { PREF[k] = _clona(v); _prefInvia(k); return; }
    try { localStorage.setItem("dv4studio." + k, JSON.stringify(v)); } catch { /* niente */ }
  },
};
/* Pref.get: valore della preferenza (predefinito dall'elenco) */
const Pref = {
  get(k) { return store.get(k, _clona((PREF_VOCI[k] || {}).def)); },
  set(k, v) { store.set(k, v); if (k === "ui.tema") applicaTema(); },
  reset(k) { if (!PREF) return; delete PREF[k]; _prefCoda[k] = null; clearTimeout(_prefInvia.t); _prefInvia.t = setTimeout(_prefFlush, 400); if (k === "ui.tema") applicaTema(); },
  def(k) { return _clona((PREF_VOCI[k] || {}).def); },
  /* squadra di riferimento (Generale): nome che contiene il testo o codice che comincia così */
  eMia(nome, codice) {
    const q = String(Pref.get("mia.squadra") || "").trim().toLowerCase();
    if (!q) return false;
    return String(nome || "").toLowerCase().includes(q) || String(codice || "").toLowerCase().startsWith(q);
  },
};
/* tema scelto in Preferenze › Generale: attributo data-tema su <html> (variabili in style.css) */
function applicaTema() {
  const t = Pref.get("ui.tema");
  if (t && t !== "viola" && TEMI.some((x) => x[0] === t)) document.documentElement.dataset.tema = t;
  else delete document.documentElement.dataset.tema;
}
applicaTema();
setInterval(() => fetch("/api/ping").catch(() => {}), 20000);
fetch("/api/ping").catch(() => {});

/* colore Delphi (0xBBGGRR) ↔ css */
function tcolor(v) {
  v = Number(v) || 0;
  const r = v & 255, g = (v >> 8) & 255, b = (v >> 16) & 255;
  return `rgb(${r},${g},${b})`;
}
function toTcolor(hex) {
  const m = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex);
  return m ? parseInt(m[1], 16) + (parseInt(m[2], 16) << 8) + (parseInt(m[3], 16) << 16) : 0;
}
function tcolorHex(v) {
  v = Number(v) || 0;
  const h = (x) => x.toString(16).padStart(2, "0");
  return "#" + h(v & 255) + h((v >> 8) & 255) + h((v >> 16) & 255);
}
/* colori delle squadre della partita ([3TEAMS] campo 6, TColor). Non scelti: assente, nero, bianco, verde oliva
 * (32896, predefinito delle partite nuove); al loro posto i colori del tema per casa e ospite. */
const COLORE_DEF = { "*": "#ffb870", a: "#8ad7ff" };
const COLORI_NON_SCELTI = [0, 32896, 16777215];
function coloreProposto(tc, team) {
  return tc === null || tc === undefined || COLORI_NON_SCELTI.includes(Number(tc)) ? COLORE_DEF[team] : tcolorHex(tc);
}
/* colore leggibile sul fondo scuro: scuro → schiarito verso il bianco fino a luminanza 0.25 (i chiari vanno bene così);
 * due colori troppo vicini (distanza RGB < 80) → predefiniti tutti e due */
function coloriPartita(squadre) {
  const lum = (c) => c.map((x) => { x /= 255; return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; })
    .reduce((s, x, i) => s + x * [0.2126, 0.7152, 0.0722][i], 0);
  const uno = (t) => {
    const tc = squadre && squadre[t] ? squadre[t].colore : null;
    if (tc === null || tc === undefined || COLORI_NON_SCELTI.includes(Number(tc))) return null;
    let c = [tc & 255, (tc >> 8) & 255, (tc >> 16) & 255];
    for (let k = 0; k < 10 && lum(c) < 0.25; k++) c = c.map((x) => Math.round(x + (255 - x) * 0.15));
    return c;
  };
  let h = uno("*"), a = uno("a");
  if (h && a && Math.hypot(h[0] - a[0], h[1] - a[1], h[2] - a[2]) < 80) h = a = null;
  const css = (c, t) => (c ? `rgb(${c.join(",")})` : COLORE_DEF[t]);
  return { "*": css(h, "*"), a: css(a, "a") };
}
function applicaColoriPartita(squadre) {
  const c = coloriPartita(squadre), st = document.documentElement.style;
  st.setProperty("--home", c["*"]); st.setProperty("--away", c.a);
}

/* ---------------------------------------------------------------- campo nelle coordinate di DV4
 * Punto "RRCC": riga RR (0-99) e colonna CC (0-99) della squadra che esegue il colpo:
 * rete alla riga 50, proprio fondo ~10, fondo avversario ~90; colonne 10 (sinistra) .. 90 (destra).
 * Il disegno mette la propria metà in basso. Coordinate SVG: x = colonna, y = (100 - riga) * 2. */
const Campo = {
  pt(code) {
    const s = String(code || "").trim();
    if (!/^\d{4}$/.test(s) || s === "0000") return null;
    return { r: parseInt(s.slice(0, 2), 10), c: parseInt(s.slice(2), 10) };
  },
  xy(code) { const p = this.pt(code); return p ? [p.c, (100 - p.r) * 2] : null; },
  /* le zone di alzata delle chiamate DV4 le salva ruotate di 180° (verificato: KM "spostata in 2" cade a destra,
   * KP "verso 4" a sinistra, KE "a cavallo dei 3 metri" sulla linea dei 3 m) */
  xyArea(code) { const p = this.pt(code); return p ? [100 - p.c, p.r * 2] : null; },
  codeArea(x, y) { return this.code(100 - x, 200 - y); },
  code(x, y) {
    const c = Math.max(0, Math.min(99, Math.round(x))), r = Math.max(0, Math.min(99, Math.round(100 - y / 2)));
    return String(r).padStart(2, "0") + String(c).padStart(2, "0");
  },
  /* Le 9 zone di DV4: ogni metà campo è una griglia 3x3 da 3 m.
   * Propria metà (in basso), dalla rete indietro: 4 3 2 · 7 8 9 · 5 6 1.
   * Metà avversaria, dalla rete in su: 2 3 4 · 9 8 7 · 1 6 5. */
  ZONE_NOSTRE: [[4, 3, 2], [7, 8, 9], [5, 6, 1]],
  ZONE_LORO: [[2, 3, 4], [9, 8, 7], [1, 6, 5]],
  COL: [10, 10 + 80 / 3, 10 + 160 / 3, 90],         // confini delle tre colonne
  RIGA_LORO: [50, 50 + 40 / 3, 50 + 80 / 3, 90],    // confini delle tre fasce di là
  RIGA_NOSTRA: [50, 50 - 40 / 3, 50 - 80 / 3, 10],  // e di qua, partendo dalla rete

  /* campo girato (la squadra che esegue in alto): stesso disegno ruotato di 180°, scritte dritte.
   * giraXY porta un punto dal disegno normale a quello girato e viceversa (è la stessa operazione). */
  giraXY(x, y) { return [100 - x, 200 - y]; },

  /* opts: {righe: [min, max] da mostrare, zone: true, etichette: true, sottozone: false, girato: false} */
  svg(inner, opts = {}) {
    const [rmin, rmax] = opts.righe || [0, 100];
    const y0 = (100 - rmax) * 2, h = (rmax - rmin) * 2;
    const tre = 50 - 80 / 6, treOpp = 50 + 80 / 6;        // linee dei 3 m (9 m = 40 righe)
    const Y = (r) => (100 - r) * 2;
    const G = opts.girato ? (x, y) => this.giraXY(x, y) : (x, y) => [x, y];
    let z = "";
    if (opts.zone !== false) {
      const cols = this.COL;
      for (const c of [cols[1], cols[2]]) z += `<line x1="${c}" y1="${Y(90)}" x2="${c}" y2="${Y(10)}" class="zl"/>`;
      for (const r of [this.RIGA_NOSTRA[1], this.RIGA_NOSTRA[2], this.RIGA_LORO[1], this.RIGA_LORO[2]])
        z += `<line x1="10" y1="${Y(r)}" x2="90" y2="${Y(r)}" class="zl"/>`;
      if (opts.sottozone) {                               // griglia fine A/B/C/D (6x6 per metà)
        for (let i = 0; i < 3; i++) {
          const x = (cols[i] + cols[i + 1]) / 2;
          z += `<line x1="${x}" y1="${Y(90)}" x2="${x}" y2="${Y(10)}" class="zl sz"/>`;
        }
        for (const R of [this.RIGA_NOSTRA, this.RIGA_LORO]) for (let i = 0; i < 3; i++) {
          const r = (R[i] + R[i + 1]) / 2;
          z += `<line x1="10" y1="${Y(r)}" x2="90" y2="${Y(r)}" class="zl sz"/>`;
        }
      }
      if (opts.etichette !== false) {
        const scrivi = (griglia, RIG, cls) => {
          for (let b = 0; b < 3; b++) for (let c = 0; c < 3; c++) {
            const [x, y] = G((cols[c] + cols[c + 1]) / 2, Y((RIG[b] + RIG[b + 1]) / 2));
            z += `<text x="${x}" y="${y}" class="zn ${cls}">${griglia[b][c]}</text>`;
          }
        };
        scrivi(this.ZONE_NOSTRE, this.RIGA_NOSTRA, "");
        scrivi(this.ZONE_LORO, this.RIGA_LORO, "opp");
      }
    }
    return `<svg class="campo" viewBox="0 ${y0} 100 ${h}" preserveAspectRatio="xMidYMid meet" xmlns="http://www.w3.org/2000/svg">
      <rect x="0" y="${y0}" width="100" height="${h}" class="fuori"/>
      <rect x="10" y="${Y(90)}" width="80" height="${Y(10) - Y(90)}" class="terreno"/>
      <rect x="10" y="${opts.girato ? Y(90) : Y(50)}" width="80" height="${Y(10) - Y(50)}" class="nostra"/>
      ${z}
      <line x1="10" y1="${Y(tre)}" x2="90" y2="${Y(tre)}" class="tre"/><line x1="10" y1="${Y(treOpp)}" x2="90" y2="${Y(treOpp)}" class="tre"/>
      <line x1="4" y1="${Y(50)}" x2="96" y2="${Y(50)}" class="rete"/>
      ${inner}
    </svg>`;
  },
  freccia(x1, y1, x2, y2, color, w = 1.2) {
    const a = Math.atan2(y2 - y1, x2 - x1), L = 4;
    const p1 = [x2 - L * Math.cos(a - 0.45), y2 - L * Math.sin(a - 0.45)], p2 = [x2 - L * Math.cos(a + 0.45), y2 - L * Math.sin(a + 0.45)];
    return `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="${color}" stroke-width="${w}" stroke-linecap="round"/>
      <polygon points="${x2},${y2} ${p1[0]},${p1[1]} ${p2[0]},${p2[1]}" fill="${color}"/>`;
  },
  /* combinazione d'attacco: punto di colpo + rincorsa (lato L/R/C) */
  combinazione(c, opts = {}) {
    const p = this.xy(c.punto);
    if (!p) return "";
    const col = tcolor(c.colore);
    const back = c.seconda_linea;
    const dy = back ? 26 : 18;                    // rincorsa più lunga per le seconde linee
    const dx = c.lato === "L" ? -14 : c.lato === "R" ? 14 : 0;
    const start = [p[0] + dx, p[1] + dy];
    let s = this.freccia(start[0], start[1], p[0], p[1] + 1.5, col, opts.w || 1.4);
    s += `<circle cx="${p[0]}" cy="${p[1]}" r="${opts.r || 2.6}" fill="${col}" stroke="#fff" stroke-width="0.6"/>`;
    if (opts.codice) s += `<text x="${p[0]}" y="${p[1] - 4}" class="cod">${esc(c.codice)}</text>`;
    return s;
  },
  /* chiamata del palleggiatore: rincorsa del centrale (fino a 3 punti) + zona di alzata */
  chiamata(k, opts = {}) {
    let s = "";
    const area = (k.area || []).map((x) => this.xyArea(x)).filter(Boolean);
    if (area.length >= 3) s += `<polygon points="${area.map((p) => p.join(",")).join(" ")}" fill="${tcolor(k.colore_area)}" fill-opacity="0.45" stroke="${tcolor(k.colore_area)}" stroke-width="0.6"/>`;
    const pts = (k.punti || []).map((x) => this.xy(x)).filter(Boolean);
    const col = tcolor(k.colore) === "rgb(0,0,0)" ? "#e8eaf0" : tcolor(k.colore);
    if (pts.length >= 2) {
      for (let i = 0; i < pts.length - 1; i++) {
        const [a, b] = [pts[i], pts[i + 1]];
        s += i === pts.length - 2 ? this.freccia(a[0], a[1], b[0], b[1], col, opts.w || 1.4)
          : `<line x1="${a[0]}" y1="${a[1]}" x2="${b[0]}" y2="${b[1]}" stroke="${col}" stroke-width="${opts.w || 1.4}" stroke-linecap="round"/>`;
      }
    }
    if (opts.codice) {
      const p = pts[pts.length - 1] || area[0];
      if (p) s += `<text x="${p[0]}" y="${p[1] - 4}" class="cod">${esc(k.codice)}</text>`;
    }
    return s;
  },
};

/* ---------------------------------------------------------------- combinazioni e basi del file
 * Ogni .dvw porta dentro le sue combinazioni d'attacco e le sue basi (chiamate): una partita
 * rilevata con un'altra impostazione si apre e si legge lo stesso, perche' rilevazione,
 * montaggi e grafica leggono le tabelle del file. Qui si dice solo che sono diverse e si
 * offre di portarle nella stagione, per le partite nuove e per la pagina Combinazioni. */
function dialog(html) { $("#dlg-card").innerHTML = html; $("#dlg").classList.remove("hidden"); }
/* finestra di scelta con il tema dell'app, al posto di confirm() del browser.
 * voci: [{v, t, primaria, pericolo}] da sinistra a destra; Esc o Annulla = null, Invio = la voce primaria. */
function scelta(titolo, testo, voci, annulla = "Annulla") {
  return new Promise((fine) => {
    dialog(`<h2>${esc(titolo)}</h2>${testo ? `<p class="note">${testo}</p>` : ""}
      <div class="row-actions"><div class="grow"></div>${annulla ? `<button data-i="-1">${esc(annulla)}</button>` : ""}
      ${voci.map((x, i) => `<button data-i="${i}" class="${x.primaria ? "primary" : ""} ${x.pericolo ? "pericolo" : ""}">${esc(x.t)}</button>`).join("")}</div>`);
    const prim = voci.findIndex((x) => x.primaria);
    const chiudi = (i) => { document.removeEventListener("keydown", tasto, true); chiudiDialog(); fine(i >= 0 ? voci[i].v : null); };
    const tasto = (e) => {
      if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); chiudi(-1); }
      if (e.key === "Enter" && prim >= 0) { e.preventDefault(); e.stopPropagation(); chiudi(prim); }
    };
    document.addEventListener("keydown", tasto, true);
    $$("#dlg-card .row-actions button").forEach((b) => b.onclick = () => chiudi(Number(b.dataset.i)));
    const f = $(`#dlg-card .row-actions button[data-i="${prim >= 0 ? prim : voci.length - 1}"]`);
    if (f) f.focus();
  });
}
/* conferma sì / no con il tema dell'app */
const confermaTema = (titolo, testo, si = "Conferma", pericolo = false) =>
  scelta(titolo, testo, [{ v: true, t: si, primaria: true, pericolo }]).then((v) => v === true);
function chiudiDialog() {
  if (typeof Tasti !== "undefined" && Tasti._fermaCap) Tasti._fermaCap();
  const c = $("#dlg-card");
  if (c) { c.classList.remove("tasti", "fg-dlg"); c.style.maxWidth = ""; }
  $("#dlg").classList.add("hidden");
}

/* Stop della registrazione con la finestra del salvataggio (richiesta dell'utente 2026-11-29: allo stop di una
 * registrazione da 15 GB "ha perso circa due minuti a convertire un file .rec.mp4 … e non avevo nessun
 * messaggio"). Durante la registrazione si scrive <nome>.rec.mp4 (MP4 frammentato, resta leggibile anche se il
 * PC si spegne); allo stop si copia nel file finale (nessuna riconversione) e qui si segue la copia. */
const chiusuraAperta = () => !!$("#dlg-card .chiusura-rec") && !$("#dlg").classList.contains("hidden");
function finestraChiusura(c) {
  const gb = (b) => (b / 1e9).toLocaleString("it-IT", { minimumFractionDigits: 1, maximumFractionDigits: 1 });
  const resta = c.resta == null ? "stima in corso" : c.resta < 60 ? `circa ${Math.max(1, c.resta)} s` : `circa ${Math.round(c.resta / 60)} min`;
  const html = `<h2>Salvataggio della registrazione</h2>
    <p class="note">Il file temporaneo della registrazione (.rec.mp4) viene copiato nel file finale, senza riconversione. Non chiudere SpikeLabs.</p>
    <div style="font-family:'Cascadia Mono',Consolas,monospace;word-break:break-all;margin:6px 0 10px">${esc(c.nome)}</div>
    <div class="bar" style="width:100%;height:10px"><i style="width:${c.perc}%"></i></div>
    <div class="small" style="display:flex;justify-content:space-between;margin-top:6px">
      <span>${c.perc.toLocaleString("it-IT")}% · ${gb(c.fatto)} di ${gb(c.totale)} GB</span><span>${resta}</span></div>`;
  if (!chiusuraAperta()) dialog(`<div class="chiusura-rec"></div>`);
  $("#dlg-card .chiusura-rec").innerHTML = html;
}
async function fermaRegistrazione() {
  let finito = false, mostrata = false;
  const segui = async () => {
    while (!finito) {
      await new Promise((ok) => setTimeout(ok, 500));
      const st = await api("/api/video/cattura").catch(() => null);
      if (finito) break;
      if (st && st.chiusura) { finestraChiusura(st.chiusura); mostrata = true; }
    }
  };
  segui();
  try { return await api("/api/video/cattura", { azione: "ferma" }); }
  finally { finito = true; if (mostrata && chiusuraAperta()) chiudiDialog(); }
}

function elencoCodici(lista, max = 40) {
  const cod = lista.map((c) => c.codice);
  return cod.slice(0, max).map((c) => `<span class="pill">${esc(c)}</span>`).join(" ")
    + (cod.length > max ? ` <span class="small">e altri ${cod.length - max}</span>` : "");
}
/* opz.out: file in cui scrivere la conversione (per un file appena importato è il file stesso: la copia nella
 * stagione si converte, l'originale fuori non si tocca); opz.fine(esito): chiamata quando la finestra si chiude
 * ("lascia", "aggiungi", "sostituisci", "convertito", "annulla") */
async function tabelleDiverse(paths, stagione, dopo, opz = {}) {
  const d = await api("/api/stagione/tabelle-dvw", { stagione, paths });
  const cb = d.combinazioni, ch = d.chiamate;
  const mancano = cb.nuove.length + ch.nuove.length;
  const diverse = cb.diverse.length + ch.diverse.length;
  if (!mancano && !diverse) return false;
  const righeDiverse = (x, che) => x.diverse.map((r) => `<tr><td><span class="pill">${esc(r.codice)}</span></td>`
    + `<td>${esc(r.stagione.descrizione || "")}</td><td>${esc(r.file.descrizione || "")}</td></tr>`).join("");
  dialog(`<h2>Combinazioni e basi diverse</h2>
    <p class="note">${paths.length > 1 ? `I ${paths.length} file portano` : "Il file porta"} combinazioni d'attacco e basi
      diverse da quelle della stagione <b>${esc(stagione)}</b>. ${paths.length > 1 ? "Le partite si aprono" : "La partita si apre"}
      e si legge lo stesso anche senza toccare niente: ogni .dvw porta dentro le sue tabelle.
      Portarle nella stagione serve per le <b>partite nuove</b> e per la pagina Combinazioni e chiamate.</p>
    ${mancano ? `<h3>Mancano nella stagione (${mancano})</h3>
      ${cb.nuove.length ? `<div class="box-codici">Combinazioni: ${elencoCodici(cb.nuove)}</div>` : ""}
      ${ch.nuove.length ? `<div class="box-codici">Basi: ${elencoCodici(ch.nuove)}</div>` : ""}` : ""}
    ${diverse ? `<h3>Stesso codice, significato diverso (${diverse})</h3>
      <table class="grid cmp"><tr><th>codice</th><th>nella stagione</th><th>nel file</th></tr>
      ${righeDiverse(cb)}${righeDiverse(ch)}</table>` : ""}
    <div class="row-actions"><button id="imp-no">Lascia invariato</button><div class="grow"></div>
      ${diverse ? `<button id="imp-sost">Aggiungi e sostituisci (${mancano + diverse})</button>` : ""}
      ${mancano ? `<button id="imp-agg">Aggiungi le ${mancano} che mancano</button>` : ""}
      <button class="primary" id="imp-conv">${paths.length === 1 ? "Converti la partita…" : `Converti le ${paths.length} partite…`}</button></div>`);
  const fine = (esito) => { if (opz.fine) opz.fine(esito); };
  const outDi = (p) => (paths.length === 1 ? opz.out : undefined) || (opz.sulPosto ? p : undefined);
  $("#imp-no").onclick = () => { chiudiDialog(); fine("lascia"); };
  const manda = async (modo) => {
    try {
      const r = await api("/api/stagione/importa-tabelle", { stagione, paths, modo });
      chiudiDialog();
      toast(`Stagione aggiornata: ${r.combinazioni} combinazioni, ${r.chiamate} basi`);
      if (dopo) dopo(r);
      fine(modo);
    } catch (e) { toast(e.message, true); }
  };
  /* una partita alla volta: gli abbinamenti scelti per una si ripropongono nelle successive;
   * le partite che usano già solo codici della stagione si saltano */
  $("#imp-conv").onclick = async () => {
    chiudiDialog();
    let prec = null, fatte = 0, uguali = 0, annullata = false;
    for (let i = 0; i < paths.length && !annullata; i++) {
      const r = await new Promise((ok) => convertiDvw(paths[i], stagione, null, {
        out: outDi(paths[i]), prec, saltaUguali: paths.length > 1,
        passo: paths.length > 1 ? `Partita ${i + 1} di ${paths.length}` : "",
        fine: ok,
      }).catch((e) => { toast(e.message, true); ok(null); }));
      if (r && r.uguale) uguali++;
      else if (r && r.mappa) { fatte++; prec = { ...(prec || {}), ...r.mappa }; }
      else if (r && r.stop) annullata = true;
    }
    if (paths.length > 1) toast(`Conversione: ${fatte} partite convertite`
      + (uguali ? ` · ${uguali} già con i codici della stagione` : "")
      + (annullata ? " · interrotta" : ""));
    if (dopo && fatte) dopo();
    fine(fatte ? "convertito" : "annulla");
  };
  if ($("#imp-agg")) $("#imp-agg").onclick = () => manda("aggiungi");
  if ($("#imp-sost")) $("#imp-sost").onclick = () => manda("sostituisci");
  return true;
}

/* ---------------------------------------------------------------- converti un .dvw alla stagione
 * Una partita scritta con un'altra impostazione usa altri codici per le stesse cose (nel
 * suo file XX e' "super z4", che qui si chiama C5): nei Montaggi i filtri per combinazione
 * diventano un minestrone. Qui si scrive una COPIA della partita con i codici della
 * stagione, l'originale non si tocca. Il programma propone gli abbinamenti guardando il
 * significato (tipo di palla, zona, attaccante servito) e poi il nome; si correggono a mano. */
const SIC_CLS = { alta: "ok", media: "warn", bassa: "bad", nessuna: "bad" };

function _rigaMappa(r, scelte, tipo) {
  const opt = (c) => `<option value="${esc(c.codice)}">${esc(c.codice)} · ${esc(c.descrizione || "")}</option>`;
  return `<tr>
    <td><span class="pill">${esc(r.codice)}</span></td>
    <td class="da">${esc(r.descrizione || "")}<div class="small">${r.usi} ${r.usi === 1 ? "volta" : "volte"}</div></td>
    <td class="fre">→</td>
    <td><select data-tipo="${tipo}" data-cod="${esc(r.codice)}" data-prop="${esc(r.proposta || "")}">
      <option value="">— ${esc(r.codice)} invariato —</option>${scelte.map(opt).join("")}</select>
      <div class="small esito" data-per="${esc(r.codice)}" title="${esc(r.perche || "")}"></div></td>
  </tr>`;
}
/* la riga sotto ogni menu: da dove viene la scelta (proposta del programma, mappa salvata, a mano) */
function _segnaEsiti(sicurezze) {
  $$("#dlg-card select[data-cod]").forEach((sel) => {
    const e = $(`#dlg-card .esito[data-per="${CSS.escape(sel.dataset.cod)}"]`);
    if (!e) return;
    const sic = sicurezze[sel.dataset.cod] || "";
    const propo = (sel.dataset.prop || "").toUpperCase();
    const ora = (sel.value || "").toUpperCase();
    e.className = "small esito " + (sel.dataset.mano ? "ok" : (SIC_CLS[sic] || ""));
    e.textContent = sel.dataset.mano === "mappa" ? "dalla mappa"
      : sel.dataset.mano === "prec" ? "come la partita precedente"
      : sel.dataset.mano === "tu" ? "manuale"
        : !ora ? "invariata"
          : ora === propo ? (sic === "alta" ? "sicura" : sic === "nessuna" ? "nessuna corrispondenza" : "da controllare") : "manuale";
  });
}

/* opz.out: file di destinazione proposto (il file stesso per una partita appena importata);
 * opz.fine(r): chiamata alla chiusura, con il risultato o null se annullata */
async function convertiDvw(path, stagione, dopo, opz = {}) {
  const d = await api("/api/stagione/converti-piano", { stagione, path });
  const cb = d.combinazioni.filter((r) => r.usi > 0);
  const ch = d.chiamate.filter((r) => r.usi > 0);
  const fine = (r) => { if (opz.fine) opz.fine(r); };
  if (!cb.length && !ch.length) {
    if (opz.saltaUguali) return fine({ uguale: true });
    fine(null); return toast("La partita non usa combinazioni: nessuna conversione necessaria");
  }
  const uc = (x) => String(x || "").toUpperCase();
  if (opz.saltaUguali && [...cb, ...ch].every((r) => r.sicurezza === "alta" && uc(r.proposta) === uc(r.codice)
      && (!opz.prec || !opz.prec[r.codice] || uc(opz.prec[r.codice]) === uc(r.codice))))
    return fine({ uguale: true });
  if (opz.out) d.out = opz.out;
  const sulPosto = d.out === path;
  const altre = sulPosto ? (d.altre || []) : [];
  const daControllare = [...cb, ...ch].filter((r) => r.sicurezza !== "alta").length;
  const sicurezze = {};
  [...cb, ...ch].forEach((r) => { sicurezze[r.codice] = r.sicurezza; });
  const multi = !!opz.passo;
  dialog(`<h2>Converti la partita nelle combinazioni della stagione${multi ? ` <span class="small">· ${esc(opz.passo)}</span>` : ""}</h2>
    <p class="note">${sulPosto ? `Conversione di <b>${esc(d.file)}</b> nei codici di <b>${esc(d.stagione)}</b>: il file viene
      sostituito (copia di sicurezza in .spikelabs)${altre.length ? `, insieme a ${altre.map((f) => `<b>${esc(f)}</b>`).join(" e ")}` : ""}.` : `Scrive una <b>copia</b> di <b>${esc(d.file)}</b> con i codici di <b>${esc(d.stagione)}</b>:
      l'originale non viene modificato.`} Servono per i <b>Montaggi</b>, dove i filtri per combinazione mettono
      insieme tutte le partite. Cambiano solo i due caratteri della combinazione dentro i codici:
      tempi, coordinate e tutto il resto restano uguali.
      ${daControllare ? `<b>${daControllare}</b> abbinamenti sono da controllare.` : "Abbinamenti tutti ad alta affidabilità."}</p>
    <div class="conv-barra">
      <label class="small">Mappa di conversione
        <select id="cv-mappa"><option value="">— abbinamenti automatici —</option>
        ${(d.mappe || []).map((m, i) => `<option value="${i}">${esc(m.nome)} (${m.copre}/${m.su})</option>`).join("")}</select></label>
      <button id="cv-auto" title="Ripristina gli abbinamenti automatici">Automatica</button>
      <button id="cv-zero" title="Rimuove tutti gli abbinamenti (selezione manuale)">Azzera</button>
      <div class="grow"></div>
      <span class="conv-salva"><button id="cv-salva" title="Salva gli abbinamenti per i file successivi dello stesso scoutman">Salva la mappa…</button>
      <button id="cv-canc" class="ghost" title="Elimina la mappa selezionata" disabled>Elimina</button></span>
    </div>
    <div class="conv-nome hidden" id="cv-nomebox">
      <label class="small">Nome della mappa <span class="small">(scoutman o squadra di provenienza dei file)</span>
        <input type="text" id="cv-nome"></label>
      <button id="cv-nome-no">Annulla</button><button class="primary" id="cv-nome-ok">Salva</button>
    </div>
    <div class="conv-scroll">
      ${cb.length ? `<h3>Combinazioni d'attacco</h3><table class="grid conv">${cb.map((r) => _rigaMappa(r, d.scelte.combinazioni, "c")).join("")}</table>` : ""}
      ${ch.length ? `<h3>Basi del palleggiatore</h3><table class="grid conv">${ch.map((r) => _rigaMappa(r, d.scelte.chiamate, "k")).join("")}</table>` : ""}
    </div>
    <label class="small" style="display:flex;gap:6px;margin:10px 0 0"><input type="checkbox" id="cv-adatta" checked>
      adatta anche tipo di palla e zona di partenza alla combinazione scelta</label>
    <div class="small" style="margin-top:6px">${sulPosto ? "File convertito" : "File nuovo"}: <span id="cv-out">${esc(d.out)}</span>
      <a href="#" id="cv-dove" style="color:var(--accent)">Modifica…</a></div>
    <div class="row-actions"><button id="cv-no">${multi ? "Interrompi" : "Annulla"}</button>
      ${multi ? `<button id="cv-salta">Salta questa partita</button>` : ""}<div class="grow"></div>
      <button class="primary" id="cv-ok">Converti</button></div>`);
  $("#cv-no").onclick = () => { chiudiDialog(); fine(multi ? { stop: true } : null); };
  if ($("#cv-salta")) $("#cv-salta").onclick = () => { chiudiDialog(); fine(null); };
  let out = d.out;
  const mappe = d.mappe || [];
  const sel = (cod) => $(`#dlg-card select[data-cod="${CSS.escape(cod)}"]`);
  const applica = (valori, origine) => {
    $$("#dlg-card select[data-cod]").forEach((s) => {
      const v = valori ? (valori[s.dataset.cod] ?? valori[s.dataset.cod.toUpperCase()]) : undefined;
      if (origine === "auto") { s.value = s.dataset.prop || ""; delete s.dataset.mano; }
      else if (origine === "zero") { s.value = ""; s.dataset.mano = "tu"; }
      else if (v !== undefined) { s.value = v || ""; s.dataset.mano = "mappa"; }
    });
    _segnaEsiti(sicurezze);
  };
  applica(null, "auto");
  if (opz.prec) {   // abbinamenti scelti per la partita precedente della stessa importazione
    $$("#dlg-card select[data-cod]").forEach((s) => {
      const v = opz.prec[s.dataset.cod];
      if (v !== undefined && [...s.options].some((o) => o.value === v)) { s.value = v; s.dataset.mano = "prec"; }
    });
    _segnaEsiti(sicurezze);
  }
  $$("#dlg-card select[data-cod]").forEach((s) => s.onchange = () => { s.dataset.mano = "tu"; _segnaEsiti(sicurezze); });
  $("#cv-auto").onclick = () => { $("#cv-mappa").value = ""; applica(null, "auto"); };
  $("#cv-zero").onclick = () => { $("#cv-mappa").value = ""; applica(null, "zero"); };
  $("#cv-mappa").onchange = () => {
    const m = mappe[Number($("#cv-mappa").value)];
    $("#cv-canc").disabled = !m;
    if (!m) return applica(null, "auto");
    applica({ ...(m.combinazioni || {}), ...(m.chiamate || {}) }, "mappa");
    toast(`Mappa "${m.nome}": ${m.copre} abbinamenti su ${m.su}`);
  };
  $("#cv-canc").onclick = async () => {
    const m = mappe[Number($("#cv-mappa").value)];
    if (!m) return;
    // dentro la finestra: conferma con una seconda pressione
    if ($("#cv-canc").dataset.ok !== m.nome) { $("#cv-canc").dataset.ok = m.nome; $("#cv-canc").textContent = "Conferma eliminazione"; return toast(`Confermare l'eliminazione della mappa «${m.nome}»`); }
    await api("/api/conversioni", { azione: "elimina", nome: m.nome }).catch((e) => toast(e.message, true));
    chiudiDialog(); toast("Mappa eliminata");
  };
  const raccogli = () => {
    const comb = {}, chia = {};
    $$("#dlg-card select[data-cod]").forEach((s) => { (s.dataset.tipo === "k" ? chia : comb)[s.dataset.cod] = s.value; });
    return { comb, chia };
  };
  // nome della mappa dentro la finestra (niente prompt() del browser)
  const box = $("#cv-nomebox"), inNome = $("#cv-nome");
  $("#cv-salva").onclick = () => {
    const quale = mappe[Number($("#cv-mappa").value)];
    inNome.value = quale ? quale.nome : (d.file || "").replace(/\.dvw$/i, "");
    box.classList.remove("hidden");
    inNome.focus(); inNome.select();
  };
  $("#cv-nome-no").onclick = () => box.classList.add("hidden");
  const salvaMappa = async () => {
    const nome = inNome.value.trim();
    if (!nome) return toast("Nome della mappa obbligatorio", true);
    const { comb, chia } = raccogli();
    try {
      await api("/api/conversioni", { nome, stagione, da_file: d.file, combinazioni: comb, chiamate: chia });
      box.classList.add("hidden");
      toast(`Mappa "${nome}" salvata`);
    } catch (e) { toast(e.message, true); }
  };
  $("#cv-nome-ok").onclick = salvaMappa;
  inNome.onkeydown = (e) => {
    if (e.key === "Enter") { e.preventDefault(); e.stopPropagation(); salvaMappa(); }
    else if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); box.classList.add("hidden"); }
  };
  $("#cv-dove").onclick = async (e) => {
    e.preventDefault();
    const r = await api("/api/scegli", { tipo: "salva-dvw", iniziale: out });
    if (r.path) { out = r.path; $("#cv-out").textContent = out; }
  };
  $("#cv-ok").onclick = async () => {
    const { comb, chia } = raccogli();
    const mappa = { ...comb, ...chia };
    $("#cv-ok").disabled = true;
    try {
      const r = await api("/api/stagione/converti", { stagione, path, out, mappa, adatta: $("#cv-adatta").checked });
      chiudiDialog();
      toast(`Conversione completata: ${r.tocchi} codici convertiti in ${esc(r.nome)}`
        + ((r.altre || []).length ? " · " + r.altre.map((a) => `${a.etichetta} ${a.tocchi}`).join(" · ") : ""));
      if (r.non_convertiti.length) toast("Invariati: " + r.non_convertiti.map((x) => `${x.codice} (${x.usi})`).join(", "), true);
      if (dopo) dopo(r);
      fine({ ...r, mappa });
    } catch (e) { toast(e.message, true); $("#cv-ok").disabled = false; }
  };
}

/* Stagione attiva: la stessa in tutte le pagine. Ogni pagina lavora solo sulle partite della stagione
 * (cartella scout/ della stagione e sue sottocartelle). Riempie il menu e chiama onCambia(nome). */
/* File aperto e versioni della stessa partita (scout, file corretto, file sync), in ogni pagina che apre una
 * partita (richiesta dell'utente 2026-10-15: "nelle varie schermate mi devi dire che file apri e farmi scegliere").
 * el: contenitore; path: file aperto; onScelta(path): apertura di un'altra versione. */
async function selettoreFile(el, path, onScelta) {
  if (!el) return;
  let d;
  try { d = await api("/api/versioni?path=" + encodeURIComponent(path)); } catch (e) { el.innerHTML = ""; return; }
  const norm = (x) => String(x || "").toLowerCase().replace(/\//g, "\\");
  const cur = d.versioni.find((v) => norm(v.path) === norm(path));
  // il file sync serve solo al programma (stime dei timecode): non si propone (l'utente 2026-11-29)
  const V = d.versioni.filter((v) => v.tipo !== "sync" || v === cur);
  el.classList.add("sel-file");
  el.innerHTML = `<span class="small">File</span><span class="seg">${V.map((v) =>
      `<button data-p="${esc(v.path)}" class="${v === cur ? "on" : ""}" title="${esc(v.file)} · modificato ${esc(v.modificato)}">${esc(v.etichetta)}</button>`).join("")}</span>`
    + `<span class="small sel-file-nome" title="${esc(path)}">${esc(cur ? cur.file : path.split(/[\\/]/).pop())}</span>`;
  el.querySelectorAll("button").forEach((b) => b.onclick = () => { if (!b.classList.contains("on")) onScelta(b.dataset.p); });
}

/* esito della propagazione delle modifiche dello scout (propaga.py): testo per l'avviso, errori a parte */
function testoPropagato(pr) {
  // il file sync (stime del motore) si aggiorna in silenzio: si dice solo se c'è un errore
  const L = (pr || []).filter((x) => x.errore || ((x.modificate || x.tolte || x.aggiunte) && !/ - sync\.dvw$/i.test(x.file)));
  if (!L.length) return { testo: "", errore: false };
  const et = (f) => (/ - corretto\.dvw$/i.test(f) ? "File corretto" : / - sync\.dvw$/i.test(f) ? "stime del motore" : f);
  const err = L.filter((x) => x.errore), nt = L.reduce((s, x) => s + (x.non_trovate || 0), 0);
  return {
    testo: (L.filter((x) => !x.errore).length ? " · riportato in " + L.filter((x) => !x.errore).map((x) => et(x.file)).join(" e ") : "")
      + (nt ? ` · ${nt} righe non trovate nelle altre versioni` : "")
      + (err.length ? " · errore in " + err.map((x) => et(x.file) + ": " + x.errore).join("; ") : ""),
    errore: err.length > 0 || nt > 0,
  };
}

async function selettoreStagione(sel, onCambia) {
  const info = await api("/api/stagioni");
  const L = info.stagioni;
  sel.innerHTML = L.map((n) => `<option value="${esc(n)}">${esc(n)}</option>`).join("") || `<option value="">(nessuna stagione)</option>`;
  const want = store.get("stagione", null);
  sel.value = want && L.includes(want) ? want : (L[0] || "");
  sel.onchange = () => { store.set("stagione", sel.value); onCambia(sel.value); };
  if (sel.value) store.set("stagione", sel.value);
  return sel.value;
}
/* dove sta un file nella stagione: "sottocartella · nome del file" */
const doveFile = (x) => [x.cartella, x.file].filter(Boolean).join(" · ");
const fmtQuando = (s) => { const m = /(\d{4})-(\d\d)-(\d\d) (\d\d:\d\d)/.exec(s || ""); return m ? `${m[3]}/${m[2]}/${m[1]} ${m[4]}` : s || ""; };

/* ------------------------------------------------------------------ scelta dei file (Analisi e Montaggi)
 * Come in DataVolley (manuale 9.4-9.5): prima si scelgono le partite della stagione, poi si applica
 * qualsiasi analisi o montaggio. Ogni .dvw è una voce: lo scout e la sua versione sync sono due file
 * diversi, e due rilevazioni della stessa partita pure. La scelta è una per stagione, la stessa nelle
 * due pagine (localStorage "scelta.<stagione>"). */
/* stessa squadra con nomi diversi (squadre-alias.json, finestra "Squadre con più nomi" dell'Analisi):
 * nome nel file → nome scelto. Vale per Analisi, Montaggi e la tabella dei file; i .dvw non cambiano. */
const AliasSq = {
  mappa: {},
  async carica() { try { this.mappa = (await api("/api/alias-squadre")).alias || {}; } catch { this.mappa = {}; } return this.mappa; },
  nome(n) { return this.mappa[n] || n; },
};
const FileStagione = {
  async carica(stagione) {
    await AliasSq.carica();
    const L = stagione ? await api("/api/home?stagione=" + encodeURIComponent(stagione)).catch(() => []) : [];
    const out = [];
    for (const x of L) {
      if (x.errore || !x.codici) continue;
      const base = { data: x.data, ora: x.ora, casa: AliasSq.nome(x.casa), ospite: AliasSq.nome(x.ospite), casaFile: x.casa, ospiteFile: x.ospite, competizione: x.competizione || "", fase: x.fase || "",
        cartella: x.cartella || "", codici: x.codici, con_tempo: x.con_tempo, video_ok: !!x.video_ok, partita: `${x.data}|${x.casa}|${x.ospite}`, gruppo: x.path };
      out.push({ ...base, path: x.path, file: x.file, sync: false, ver: "scout" });
      if (x.corretto) out.push({ ...base, path: x.corretto, file: x.corretto.split(/[\\/]/).pop(), corretto: true, ver: "corretto" });
    }
    const n = (d) => { const m = /(\d+)\/(\d+)\/(\d+)/.exec(d || ""); return m ? +(m[3] + m[2].padStart(2, "0") + m[1].padStart(2, "0")) : 0; };
    return out.sort((a, b) => n(b.data) - n(a.data) || a.casa.localeCompare(b.casa) || a.sync - b.sync);
  },
  scelta(stagione) { return new Set(store.get("scelta." + stagione, []).filter((p) => !/ - sync\.dvw$/i.test(p))); },
  salva(stagione, sel) { store.set("scelta." + stagione, [...sel]); },
  /* file selezionati due volte per la stessa partita (stessa data e squadre): i numeri si sommerebbero */
  doppi(files, sel) {
    const c = {};
    for (const f of files) if (sel.has(f.path)) c[f.partita] = (c[f.partita] || 0) + 1;
    return Object.values(c).filter((k) => k > 1).length;
  },
  /* tabella con i filtri; onChange() a ogni cambio della scelta. video: mostra la colonna video/timecode.
   * Una riga per partita (2026-11-12, l'utente: "combina un casino di file, non si capisce più niente"):
   * le versioni (File corretto, Scout) sono pulsanti e se ne usa una per partita; la selezione
   * resta per file (path). Di partenza il File corretto se c'è, poi lo Scout. */
  tabella(box, files, sel, { video = false, onChange = () => {} } = {}) {
    const st = box._f || (box._f = { squadra: "", comp: "", q: "" });
    const ORD = { corretto: 0, scout: 1, sync: 2 }, NOME = { scout: "Scout", corretto: "File corretto", sync: "File sync" };
    const G = [], perG = {};
    for (const f of files) {
      let g = perG[f.gruppo];
      if (!g) { g = perG[f.gruppo] = { ...f, versioni: [] }; G.push(g); }
      g.versioni.push(f);
    }
    G.forEach((g) => g.versioni.sort((a, b) => ORD[a.ver] - ORD[b.ver]));
    const scelte = (g) => g.versioni.filter((f) => sel.has(f.path));
    const squadre = {}, comp = {};
    for (const g of G) {
      for (const t of [g.casa, g.ospite]) squadre[t] = (squadre[t] || 0) + 1;
      const k = [g.competizione, g.fase].filter(Boolean).join(" · ");
      if (k) comp[k] = (comp[k] || 0) + 1;
    }
    const visibili = () => G.filter((g) => (!st.squadra || g.casa === st.squadra || g.ospite === st.squadra)
      && (!st.comp || [g.competizione, g.fase].filter(Boolean).join(" · ") === st.comp)
      && (!st.q || [g.casa, g.ospite, g.casaFile, g.ospiteFile, g.data, g.cartella, g.competizione, g.fase, ...g.versioni.map((f) => f.file)].join(" ").toLowerCase().includes(st.q)));
    const usa = (g, f) => { g.versioni.forEach((v) => sel.delete(v.path)); if (f) sel.add(f.path); };
    const opz = (o, v) => Object.keys(o).sort((a, b) => o[b] - o[a] || a.localeCompare(b)).map((k) => `<option value="${esc(k)}" ${k === v ? "selected" : ""}>${esc(k)} (${o[k]})</option>`).join("");
    box.innerHTML = `<div class="fs-filtri">
        <select class="fs-sq"><option value="">Tutte le squadre</option>${opz(squadre, st.squadra)}</select>
        <select class="fs-comp"><option value="">Tutte le competizioni e fasi</option>${opz(comp, st.comp)}</select>
        <input type="text" class="fs-q" placeholder="Cerca data, squadra, file…" value="${esc(st.q)}">
      </div>
      <div class="fs-tools"><button class="fs-tutte">Seleziona tutte le partite elencate</button><button class="fs-nessuna">Nessuna</button>
        <div class="grow"></div><span class="small fs-n"></span></div>
      <div class="fs-lista"></div>`;
    const disegna = () => {
      const V = visibili();
      $(".fs-lista", box).innerHTML = V.length ? `<table class="matches fs-tab"><tbody>${V.map((g) => {
        const S = scelte(g), on = S.length > 0, mostra = S[0] || g.versioni[0];
        return `<tr data-g="${esc(g.gruppo)}" class="${on ? "sel" : ""}">
          <td><input type="checkbox" ${on ? "checked" : ""}></td>
          <td>${esc(g.data)}</td>
          <td><div class="m-teams">${esc(g.casa)}<span class="vs">–</span>${esc(g.ospite)}</div>
            <div class="m-file">${esc(doveFile(mostra))}${S.length > 1 ? ` · <span class="fs-doppi">${S.length} versioni selezionate: i valori si sommano</span>` : ""}</div></td>
          <td class="fs-ver">${g.versioni.map((f) => `<button type="button" class="fs-v ${sel.has(f.path) ? "on" : ""}" data-p="${esc(f.path)}" title="${esc(f.file)}">${NOME[f.ver]}</button>`).join("")}</td>
          <td><span class="small">${esc([g.competizione, g.fase].filter(Boolean).join(" · "))}</span></td>
          ${video ? `<td>${g.video_ok && g.con_tempo ? `<span class="badge ok">Video</span>` : `<span class="badge no" title="Video o timecode mancanti">Senza video</span>`}</td>` : ""}
        </tr>`;
      }).join("")}</tbody></table>` : `<div class="empty">${files.length ? "Nessuna partita con questi filtri." : "Nessuna partita in questa stagione."}</div>`;
      /* Le partite selezionate che i filtri nascondono restano nella selezione: va detto, altrimenti si apre un
       * montaggio credendo di avere solo quelle in elenco (caso dell'utente 2026-11-11). */
      const SG = G.filter((g) => scelte(g).length), inV = new Set(V.map((g) => g.gruppo));
      const nascoste = SG.filter((g) => !inV.has(g.gruppo)).length;
      const senza = video ? SG.filter((g) => !(g.video_ok && g.con_tempo)).length : 0;
      const nd = SG.filter((g) => scelte(g).length > 1).length;
      $(".fs-n", box).innerHTML = `<b>${SG.length}</b> ${SG.length === 1 ? "partita selezionata" : "partite selezionate"}` +
        (nascoste ? ` · <span class="fs-doppi" title="Partite selezionate che i filtri attivi non mostrano: restano nella selezione">${nascoste} non in elenco</span> <button class="fs-solo" title="Deseleziona le partite che i filtri attivi non mostrano">Solo quelle in elenco</button>` : "") +
        (senza ? ` · <span class="fs-doppi" title="Partite senza video collegato o senza timecode: non entrano nel montaggio">${senza} senza video: ${senza === 1 ? "esclusa" : "escluse"}</span>` : "") +
        (nd ? ` · <span class="fs-doppi" title="Più versioni della stessa partita: i valori si sommano">${nd === 1 ? "1 partita" : nd + " partite"} con più versioni</span>` : "");
      const solo = $(".fs-solo", box);
      if (solo) solo.onclick = () => { SG.filter((g) => !inV.has(g.gruppo)).forEach((g) => usa(g, null)); disegna(); onChange(); };
      $$(".fs-lista tr", box).forEach((tr) => tr.onclick = (e) => {
        const g = perG[tr.dataset.g], v = e.target.closest(".fs-v");
        if (v) usa(g, g.versioni.find((f) => f.path === v.dataset.p));       // la versione cliccata diventa l'unica della partita
        else usa(g, scelte(g).length ? null : g.versioni[0]);
        disegna(); onChange();
      });
    };
    $(".fs-sq", box).onchange = (e) => { st.squadra = e.target.value; disegna(); };
    $(".fs-comp", box).onchange = (e) => { st.comp = e.target.value; disegna(); };
    $(".fs-q", box).oninput = (e) => { st.q = e.target.value.trim().toLowerCase(); disegna(); };
    $(".fs-tutte", box).onclick = () => { visibili().forEach((g) => { if (!scelte(g).length) usa(g, g.versioni[0]); }); disegna(); onChange(); };
    $(".fs-nessuna", box).onclick = () => { sel.clear(); disegna(); onChange(); };
    disegna();
  },
};

/* ------------------------------------------------------------------ analisi e montaggi salvati
 * Elenco iniziale (tabella) e salvataggio, uguali nelle due pagine. Le voci stanno nella cartella
 * della stagione (analisi.json, montaggi.json): ogni stagione ha le sue. */
const Salvati = {
  async leggi(tipo, stagione) {
    if (!stagione) return [];
    return (await api(`/api/salvati?tipo=${tipo}&stagione=${encodeURIComponent(stagione)}`)).voci || [];
  },
  async salva(tipo, stagione, voce) { return (await api("/api/salvati", { tipo, stagione, voce })).voce; },
  async elimina(tipo, stagione, id) { return api("/api/salvati", { tipo, stagione, azione: "elimina", id }); },
  async rinomina(tipo, stagione, id, nome) { return api("/api/salvati", { tipo, stagione, azione: "rinomina", id, nome }); },
  /* nome con una finestra della pagina (niente prompt del browser); null = annullato */
  chiediNome(titolo, iniziale = "", nota = "", si = "Salva") {
    return new Promise((fine) => {
      dialog(`<h2>${esc(titolo)}</h2>${nota ? `<p class="note">${nota}</p>` : ""}
        <input type="text" id="sv-nome-in" value="${esc(iniziale)}" style="width:100%;margin:8px 0 4px">
        <div class="row-actions"><div class="grow"></div><button id="sv-no">Annulla</button><button class="primary" id="sv-ok">${esc(si)}</button></div>`);
      const el = $("#sv-nome-in");
      const ok = () => { const v = el.value.trim(); if (!v) return toast("Nome obbligatorio", true); chiudiDialog(); fine(v); };
      $("#sv-ok").onclick = ok;
      $("#sv-no").onclick = () => { chiudiDialog(); fine(null); };
      el.onkeydown = (e) => { if (e.key === "Enter") ok(); if (e.key === "Escape") { chiudiDialog(); fine(null); } };
      el.focus(); el.select();
      setTimeout(() => { if (document.activeElement !== el) { el.focus(); el.select(); } }, 30);
    });
  },
  /* domanda sì/no con una finestra della pagina; Invio = sì, Esc = no */
  conferma(titolo, testo, si = "Sì", no = "Annulla", pericolo = false) {
    return new Promise((fine) => {
      dialog(`<h2>${esc(titolo)}</h2>${testo ? `<p class="note">${testo}</p>` : ""}
        <div class="row-actions"><div class="grow"></div><button id="sv-cno">${esc(no)}</button><button class="primary ${pericolo ? "pericolo" : ""}" id="sv-csi">${esc(si)}</button></div>`);
      const chiudi = (v) => { document.removeEventListener("keydown", tasto, true); chiudiDialog(); fine(v); };
      const tasto = (e) => { if (e.key === "Enter") { e.preventDefault(); chiudi(true); } if (e.key === "Escape") { e.preventDefault(); chiudi(false); } };
      document.addEventListener("keydown", tasto, true);
      $("#sv-csi").onclick = () => chiudi(true);
      $("#sv-cno").onclick = () => chiudi(false);
      $("#sv-csi").focus();
    });
  },
  /* tabella: colonne = [[titolo, (voce) => html]]; azioni: {apri, duplica, rinomina, elimina} */
  tabella(box, voci, colonne, azioni, vuoto) {
    if (!voci.length) { box.innerHTML = `<div class="empty">${vuoto}</div>`; return; }
    box.innerHTML = `<table class="matches sv-tab"><thead><tr>${colonne.map(([t]) => `<th>${esc(t)}</th>`).join("")}<th></th></tr></thead><tbody>` +
      voci.map((v) => `<tr data-id="${esc(v.id)}">${colonne.map(([, f]) => `<td>${f(v)}</td>`).join("")}
        <td class="acts"><button class="primary" data-a="apri">Apri</button><button class="more" data-a="menu" title="Altre azioni">⋯</button></td></tr>`).join("") +
      `</tbody></table>`;
    $$("tbody tr", box).forEach((tr) => {
      const v = voci.find((x) => x.id === tr.dataset.id);
      tr.onclick = (e) => {
        const a = e.target.closest("button")?.dataset.a;
        if (a === "apri") azioni.apri(v);
        if (a === "menu") Salvati.menu(e, [["Apri", () => azioni.apri(v)], ["Duplica", () => azioni.duplica(v)],
          ["Rinomina…", () => azioni.rinomina(v)], ["Elimina", () => azioni.elimina(v), "danger"]]);
      };
      tr.ondblclick = (e) => { if (!e.target.closest("button")) azioni.apri(v); };
    });
  },
  menu(e, voci) {
    $$(".menu").forEach((m) => m.remove());
    const m = document.createElement("div");
    m.className = "menu";
    m.innerHTML = voci.map(([t, , cls], i) => `<button data-i="${i}" class="${cls || ""}">${esc(t)}</button>`).join("");
    document.body.appendChild(m);
    const r = e.target.getBoundingClientRect();
    m.style.left = Math.min(window.innerWidth - 230, r.right - 210) + "px"; m.style.top = r.bottom + 4 + "px";
    $$("button", m).forEach((b) => b.onclick = (ev) => { ev.stopPropagation(); m.remove(); voci[Number(b.dataset.i)][1](); });
    setTimeout(() => document.addEventListener("click", () => m.remove(), { once: true }), 0);
  },
};

/* barra di navigazione comune */
/* Barra in alto a gruppi (richiesta dell'utente 2026-10-15: "ridisegnare i menu, c'è troppo casino"; prima
 * erano 10 voci tutte uguali). Ogni gruppo porta alla sua prima pagina; al passaggio del mouse, o col
 * tasto Tab, si apre il sottomenu. Video sta in Rilevazione (decisione dell'utente); "Post-scout" (nome
 * scelto dall'utente) è il lavoro sullo scout dopo averlo rilevato: correzione e tempi (la Revisione video è unita qui), analisi video. */
const MENU = [
  { t: "Partite", voci: [["/", "Partite della stagione", "elenco, file, video, analisi video"]] },
  { t: "Rilevazione", voci: [["/scout", "Rilevazione", "codici dal vivo o con il video"], ["/bozza", "Scout automatico", "scout ricostruito dal video: battute, punteggio, attacchi"], ["/video", "Video", "unione delle parti, registrazione dal vivo"]] },
  { t: "Post-scout", voci: [["/correzione", "Correzione e tempi", "combinazioni, basi, arrivi, colpo e tempi in una passata, col video"],
    ["/motore", "Analisi video e modello", "calibrazione, analisi, sincronizzazione, partite di addestramento e modello"]] },
  { t: "Analizza", voci: [["/analisi", "Analisi", "fogli e statistiche salvati"], ["/montaggi", "Montaggi", "spezzoni filtrati in un filmato"], ["/posizioni", "Posizioni", "ricezione e difesa dal video, azione per azione"], ["/tabellino", "Tabellino", "foglio della partita"]] },
  { t: "Stagione", voci: [["/squadre", "Stagioni e squadre", "giocatori, ruoli, maglie"], ["/combinazioni", "Combinazioni e chiamate", "codici d'attacco e del palleggiatore"]] },
];
function nav(attiva) {
  return `<nav class="nav">${MENU.map((g) => {
    const on = g.voci.some(([h]) => h === attiva);
    const sub = g.voci.length > 1 ? `<div class="nav-sub">${g.voci.map(([h, t, d]) => `<a href="${h}" class="${h === attiva ? "on" : ""}"><b>${t}</b><small>${d}</small></a>`).join("")}</div>` : "";
    return `<div class="nav-g ${on ? "on" : ""}"><a href="${g.voci[0][0]}" class="nav-t ${on ? "on" : ""}">${g.t}${sub ? ` <span class="nav-fr">▾</span>` : ""}</a>${sub}</div>`;
  }).join("")}<a href="/preferenze" class="nav-esci nav-pref ${attiva === "/preferenze" ? "on" : ""}" title="Preferenze: scelte valide in tutte le pagine">⚙</a><button type="button" class="nav-esci nav-segnala" id="nav-segnala" title="Segnala un problema: registra l'istante nel diario di funzionamento">⚑</button><button type="button" class="nav-esci" id="nav-esci" title="Esci da SpikeLabs: salva e spegne il programma">⏻</button></nav>`;
}

/* ------------------------------------------------------------------ uscita
 * Il server non si spegne da solo (con il portatile in standby si spegneva): si esce da qui.
 * Una pagina con lavoro da salvare imposta window.primaDiUscire (la Rilevazione salva la partita). */
document.addEventListener("click", async (e) => {
  if (!e.target.closest("#nav-esci")) return;
  let st;
  try { st = await api("/api/esci", { azione: "stato" }); } catch (err) { return toast(err.message, true); }
  if (st.registrazione) return toast("Registrazione in corso o programmata: fermarla prima di uscire", true);
  const avvisi = [...(st.lavori.length ? [`Lavori in corso interrotti: ${esc(st.lavori.join(", "))}.`] : []),
    ...(st.panchina ? ["La Panchina viene fermata e il collegamento pubblico chiuso."] : [])];
  if (!(await confermaTema("Esci da SpikeLabs", ["Il programma viene chiuso. Per riaprirlo: collegamento SpikeLabs sul Desktop.", ...avvisi].join("<br>"),
    "Esci", avvisi.length > 0))) return;
  Diario.evento("uscita-pagina", { con_prima_di_uscire: !!window.primaDiUscire });
  try { if (window.primaDiUscire) await window.primaDiUscire(); }
  catch (err) { Diario.evento("uscita-errore", { errore: String(err.message || err) }, true); return toast("Salvataggio non riuscito, uscita annullata: " + err.message, true); }
  await Diario.invia();
  try { await api("/api/esci", {}); } catch (err) { return toast(err.message, true); }
  window._spikelabsUscita = true;
  window.onbeforeunload = null;
  $$("video").forEach((v) => { try { v.pause(); } catch (_) {} });
  document.body.innerHTML = `<div class="uscito"><div class="brand">Spike<span>Labs</span></div>
    <p>SpikeLabs è chiuso.</p><p class="small">La finestra si può chiudere. Per riaprire: collegamento SpikeLabs sul Desktop.</p></div>`;
  setTimeout(() => window.close(), 400);
});

/* ------------------------------------------------------------------ squadre di un .dvw nella stagione
 * Dalla pagina Squadre ("Da un .dvw") e dalla Rilevazione (la partita aperta). Per ogni squadra del file
 * dice se c'è già nella stagione e cosa cambia, e tu scegli: aggiungi, aggiorna con i giocatori che
 * mancano, sostituisci, o lascia stare. Prima di questa finestra le squadre si sovrascrivevano senza chiedere. */
async function squadreDvwNellaStagione(stagione, path) {
  if (!stagione) return toast("Nessuna stagione selezionata", true);
  let info;
  try { info = await api("/api/stagione/squadre-dvw", { nome: stagione, path }); }
  catch (e) { toast(e.message, true); return null; }
  if (!info.squadre.length) { toast("Nessuna squadra nel file", true); return null; }
  const riga = (t) => {
    const stato = !t.esiste ? `<span class="pill">Non presente nella stagione</span>`
      : `<span class="small">Presente nella stagione${t.codice_stagione !== t.codice ? " con codice <b>" + esc(t.codice_stagione) + "</b>" : ""}`
        + ` · giocatori assenti nella stagione: ${t.nuovi.length}`
        + `${t.diversi.length ? ` · numeri con cognome diverso: ${t.diversi.length}` : ""}`
        + `${t.solo_stagione ? ` · giocatori solo nella stagione: ${t.solo_stagione}` : ""}</span>`;
    const voci = t.esiste ? [["unisci", "Aggiungi giocatori assenti"], ["sostituisci", "Sostituisci con la rosa del file"], ["salta", "Escludi"]]
      : [["nuova", "Aggiungi alla stagione"], ["salta", "Escludi"]];
    const dett = [...t.nuovi.map((x) => "+ " + x), ...t.diversi.map((x) => "≠ " + x)];
    return `<div class="sqd-r" data-c="${esc(t.codice)}"><div><b>${esc(t.nome)}</b> <span class="small">${esc(t.codice)} · ${t.giocatori} giocatori</span><br>${stato}`
      + (dett.length ? `<div class="small" style="margin-top:4px;opacity:.8">${dett.slice(0, 14).map(esc).join(" · ")}${dett.length > 14 ? " …" : ""}</div>` : "")
      + `</div><div class="seg">${voci.map(([v, l], k) => `<button data-v="${v}" class="${k === 0 ? "on" : ""}">${l}</button>`).join("")}</div></div>`;
  };
  return new Promise((fine) => {
    dialog(`<h2>Importazione ${/\.sq$/i.test(path) ? "squadra" : "squadre"} nella stagione</h2>
      <p class="note">Stagione <b>${esc(stagione)}</b> · file <b>${esc(path.split(/[\\/]/).pop())}</b> · legenda: + giocatore assente nella stagione, ≠ numero con cognome diverso</p>
      <div class="sqd">${info.squadre.map(riga).join("")}</div>
      <div class="row-actions"><div class="grow"></div><button id="sqd-no">Annulla</button><button class="primary" id="sqd-ok">Importa</button></div>`);
    document.querySelectorAll("#dlg .sqd .seg").forEach((g) => g.querySelectorAll("button").forEach((b) => b.onclick = () =>
      g.querySelectorAll("button").forEach((x) => x.classList.toggle("on", x === b))));
    $("#sqd-no").onclick = () => { chiudiDialog(); fine(null); };
    $("#sqd-ok").onclick = async () => {
      const scelte = {};
      document.querySelectorAll("#dlg .sqd-r").forEach((r) => { scelte[r.dataset.c] = r.querySelector(".seg .on").dataset.v; });
      try {
        const r = await api("/api/stagione/importa-dvw", { nome: stagione, path, scelte });
        chiudiDialog();
        const parole = { nuova: "aggiunta", unisci: "aggiornata", sostituisci: "sostituita" };
        toast(r.fatto.length ? "Stagione aggiornata: " + r.fatto.map((f) => `${f.codice} ${parole[f.modo] || f.modo}${f.modo === "unisci" ? ` (giocatori aggiunti: ${f.giocatori})` : ""}`).join(" · ") : "Nessuna squadra importata");
        fine(r);
      } catch (e) { toast(e.message, true); }
    };
  });
}

/* ---------- telefono come telecamera (SpikeLabs Camera, telefono.py) ----------
 * Pannello di abbinamento: QR con indirizzi del PC, porta e password SRT, stato del collegamento,
 * anteprima di quello che arriva e origine del timecode. Si aggiorna da solo finché `el` è nella pagina. */
function caricaLibQR() {
  if (window.qrcode) return Promise.resolve(true);
  return new Promise((ok) => {
    const s = document.createElement("script");
    s.src = "/web/lib/qrcode.js";
    s.onload = () => ok(true); s.onerror = () => ok(false);
    document.head.appendChild(s);
  });
}
async function pannelloTelefono(el, onStato) {
  el.innerHTML = `<div class="tel-p">
      <div class="tel-qr"><div id="tel-qr"></div><span class="small">Inquadrare con SpikeLabs Camera</span></div>
      <div class="tel-i">
        <div class="tel-st" id="tel-st">Ricevitore in avvio…</div>
        <div class="small" id="tel-rete"></div>
        <div class="tel-com" id="tel-prio"></div>
        <div class="tel-com" id="tel-fw"></div>
        <div class="small" id="tel-oro"></div>
        <div class="tel-com" id="tel-com"></div>
        <div class="tel-com" id="tel-rec"></div>
        <div id="tel-elenco"></div>
        <button class="ghost small" id="tel-chiave" type="button">Nuova password di abbinamento</button>
      </div></div>
    <div id="tel-ant"></div>`;
  let qrFatto = "", vedo = false;
  boxAnteprima($("#tel-ant", el), { url: () => "/api/telefono/anteprima.mjpg", attiva: () => vedo,
    vuota: "Anteprima dal telefono: in attesa del collegamento" });
  const disegna = async (s) => {
    if (!s || !document.body.contains(el)) return;
    const f = s.formato || {};
    const st = $("#tel-st", el);
    st.className = "tel-st " + (s.collegato ? "ok" : s.errore ? "err" : "");
    st.innerHTML = s.errore ? esc(s.errore)
      : s.collegato ? `<b>Collegato · ${s.via === "usb" ? "Cavo USB" : "Wi-Fi"}</b> · `
        // formato e fps arrivano 1-2 s dopo il primo fotogramma (e dopo ogni ricollegamento): prima "undefined"
        + (f.larghezza ? `${f.larghezza}x${f.altezza} @${f.fps} fps · ${esc(f.codec || "")}` : "lettura del formato…")
        + (s.bitrate ? ` · ${esc(s.bitrate)}` : "")
        + (s.ritardo != null ? ` · <span class="${s.ritardo > 1.5 ? "err" : ""}">ritardo d'arrivo ${s.ritardo.toFixed(2).replace(".", ",")} s</span>` : "")
        + (s.riagganci ? ` · riagganciato ${s.riagganci}×` : "")
        : `In attesa del telefono`;
    // cavo USB con il Debug USB (adb): il collegamento principale; il Wi-Fi subentra se il cavo si stacca
    const a = (s.adb || {}).stato || "";
    const cavo = a === "collegato" ? `<span class="ok">Cavo USB: pronto</span>`
      : a === "non autorizzato" ? `<span class="err">Cavo USB: confermare «Consenti debug USB» sul telefono</span>`
        : a === "assente" ? `<span class="err">Cavo USB: adb mancante nell'installazione</span>`
          : a === "nessun telefono" ? `Cavo USB: nessun telefono con Debug USB collegato`
            : a ? `Cavo USB: ${esc(a)}` : "Cavo USB: controllo in corso";
    $("#tel-rete", el).innerHTML = `${cavo}<br>Wi-Fi di riserva: stessa rete del PC (${esc((s.indirizzi || []).join(" · ") || "nessuna rete")})`;
    const o = s.orologio || {};
    $("#tel-oro", el).textContent = !s.collegato ? ""
      : o.ok ? `Timecode dall'orologio del telefono · allineamento ±${Math.max(1, Math.round(o.rtt_ms / 2))} ms`
        : "Timecode stimato dall'arrivo dei fotogrammi (app precedente alla 1.2: aggiornare SpikeLabs Camera)";
    vedo = !!s.anteprima;
    comandi(s);
    registrazione(s);
    if (s.qr !== qrFatto && (await caricaLibQR())) {
      const q = qrcode(0, "M"); q.addData(s.qr); q.make();
      $("#tel-qr", el).innerHTML = q.createSvgTag({ cellSize: 4, margin: 2 });
      qrFatto = s.qr;
    } else if (!window.qrcode) $("#tel-qr", el).textContent = "QR non disponibile (connessione Internet assente)";
    if (onStato) onStato(s);
  };
  // fps e schermo del telefono comandati dal PC (app 1.3): con il telefono montato i pulsanti sono scomodi
  let attesa = null, ultimaApp = null, tApp = 0;   // attesa = comando mandato e non ancora confermato: {fps | scuro, fino}
  const metti = (box, html) => { if (box.dataset.h !== html) { box.dataset.h = html; box.innerHTML = html; return true; } return false; };
  const comandi = (s) => {
    const box = $("#tel-com", el);
    if (s.app) { ultimaApp = s.app; tApp = Date.now(); }
    const a = s.app || (Date.now() - tApp < 10000 ? ultimaApp : null);   // una risposta persa non toglie i comandi
    if (!s.collegato) { metti(box, ""); return; }
    if (!a) { metti(box, `<span class="small">Comandi remoti di fps e schermo: richiedono SpikeLabs Camera 1.3</span>`); return; }
    const arrivato = (x) => x.fps ? a.fps === x.fps : x.cam ? a.cam === x.cam : x.zoom ? Math.abs((a.zoom || 1) - x.zoom) < 0.02 : a.scuro === x.scuro;
    if (attesa && (Date.now() > attesa.fino || arrivato(attesa))) attesa = null;
    const disp = a.disp && a.disp.length ? a.disp : [30, 60];
    const fpsOn = attesa && attesa.fps ? attesa.fps : a.fps, scuroOn = attesa && attesa.scuro != null ? attesa.scuro : a.scuro;
    // obiettivo e zoom (app 1.6): con app precedenti la risposta non ha "cam" e la riga non compare
    const camOn = attesa && attesa.cam ? attesa.cam : a.cam, zoomOn = attesa && attesa.zoom ? attesa.zoom : (a.zoom || 1);
    const zmax = a.zmax || 4, cams = a.cams || [];
    const ottica = a.cam ? `<span class="small">Obiettivo</span>
      <span class="seg"><button type="button" class="${camOn === "P" ? "on" : ""}" data-cam="P">Principale</button><button type="button" class="${camOn === "G" ? "on" : ""}" data-cam="G" ${cams.includes("G") ? "" : "disabled title=\"Grandangolo non disponibile a 1080p su questo telefono\""}>Grandangolo</button></span>
      <span class="small">Zoom</span>
      <span class="seg"><button type="button" data-zoom="-" ${zoomOn <= 1.001 ? "disabled" : ""} title="Zoom indietro">−</button><button type="button" data-zoom="1" class="${zoomOn <= 1.001 ? "on" : ""}" title="Senza zoom">${zoomOn.toFixed(zoomOn % 1 ? 2 : 1).replace(/0$/, "")}×</button><button type="button" data-zoom="+" ${zoomOn >= zmax - 0.001 ? "disabled" : ""} title="Zoom avanti (digitale, fino a ${zmax}×)">+</button></span>` : "";
    if (!metti(box, `<span class="small">Fps</span>
      <span class="seg">${[30, 60].map((f) => `<button type="button" class="${f === fpsOn ? "on" : ""}" data-fps="${f}" ${disp.includes(f) ? "" : "disabled title=\"Non disponibile a 1080p su questo telefono\""}>${f}</button>`).join("")}</span>
      <span class="small">Schermo</span>
      <span class="seg"><button type="button" class="${scuroOn ? "" : "on"}" data-scuro="0">Normale</button><button type="button" class="${scuroOn ? "on" : ""}" data-scuro="1">Scuro</button></span>
      ${ottica}
      ${a.spento ? `<span class="small">schermo del telefono spento · ripresa attiva${attesa && attesa.scuro != null ? " · applicato alla riaccensione" : ""}</span>` : ""}
      ${attesa ? `<span class="small">invio al telefono…</span>` : ""}`)) return;
    box.querySelectorAll("[data-fps]").forEach((b) => b.onclick = async () => {
      const fps = +b.dataset.fps;
      if (fps === a.fps) return;
      const r = await api("/api/telefono", { azione: "comanda", fps }).catch((e) => ({ errore: e.message }));
      if (r.ok === false || r.errore) return toast(r.errore || "Comando non inviato", true);
      attesa = { fps, fino: Date.now() + 8000 };
      toast(`Fps del telefono: ${fps} · il flusso si interrompe per circa un secondo`);
      disegna(r);
    });
    box.querySelectorAll("[data-cam]").forEach((b) => b.onclick = async () => {
      const cam = b.dataset.cam;
      if (cam === a.cam) return;
      const r = await api("/api/telefono", { azione: "comanda", cam }).catch((e) => ({ errore: e.message }));
      if (r.ok === false || r.errore) return toast(r.errore || "Comando non inviato", true);
      attesa = { cam, fino: Date.now() + 8000 };
      toast(`Obiettivo ${cam === "G" ? "grandangolo" : "principale"} · flusso interrotto per circa un secondo · calibrazione del campo da rifare`);
      disegna(r);
    });
    // zoom a passi di 0,25× (1× = obiettivo intero); si applica senza interrompere il flusso
    box.querySelectorAll("[data-zoom]").forEach((b) => b.onclick = async () => {
      const d = b.dataset.zoom;
      const zoom = d === "1" ? 1 : Math.min(zmax, Math.max(1, Math.round((zoomOn + (d === "+" ? 0.25 : -0.25)) * 4) / 4));
      if (Math.abs(zoom - (a.zoom || 1)) < 0.01) return;
      const r = await api("/api/telefono", { azione: "comanda", zoom }).catch((e) => ({ errore: e.message }));
      if (r.ok === false || r.errore) return toast(r.errore || "Comando non inviato", true);
      attesa = { zoom, fino: Date.now() + 5000 };
      disegna(r);
    });
    box.querySelectorAll("[data-scuro]").forEach((b) => b.onclick = async () => {
      const scuro = b.dataset.scuro === "1";
      const r = await api("/api/telefono", { azione: "comanda", scuro }).catch((e) => ({ errore: e.message }));
      if (r.ok === false || r.errore) return toast(r.errore || "Comando non inviato", true);
      attesa = { scuro, fino: Date.now() + (a.spento ? 600000 : 5000) };
      disegna(r);
    });
  };
  /* Registrazione sul telefono (app 1.4): avvio e stop dal PC, copia di riserva automatica durante le registrazioni
   * dal telefono, elenco delle registrazioni sul telefono con scaricamento in SpikeLabs (MP4 senza ricodifica). */
  const durata = (x) => { x = Math.round(x || 0); const h = Math.floor(x / 3600), m = Math.floor(x / 60) % 60, ss = x % 60;
    return h ? `${h}:${String(m).padStart(2, "0")}:${String(ss).padStart(2, "0")}` : `${m}:${String(ss).padStart(2, "0")}`; };
  let elencoAperto = false;
  const registrazione = (s) => {
    const box = $("#tel-rec", el), a = s.app || (Date.now() - tApp < 10000 ? ultimaApp : null);
    if (!s.collegato || !a || !a.http) {
      // PC non abbinato o app senza diretta: col cavo e il Debug USB le registrazioni si leggono lo stesso (adb)
      if (s.adb && s.adb.stato === "collegato") {
        if (metti(box, `<span class="small">Telefono collegato col cavo (Debug USB)</span>
          <button type="button" class="ghost small" data-el>${elencoAperto ? "Nascondi registrazioni" : "Registrazioni sul telefono…"}</button>`))
          $("[data-el]", box).onclick = () => { elencoAperto = !elencoAperto; delete box.dataset.h; registrazione(s); elenco(); };
        return;
      }
      metti(box, ""); if (!a || !a.http) $("#tel-elenco", el).innerHTML = ""; return;
    }
    const rec = a.rec === "1" || a.rec === "R";
    const cont = $("[data-recs]", box);
    if (cont) cont.textContent = durata(a.recs);           // il contatore cambia ogni secondo: solo il testo
    if (!metti(box, `<span class="small">Registrazione sul telefono</span>
      <button type="button" class="${rec ? "danger" : "ghost"} small" data-rec>${rec ? "■ Stop" : "● Avvia"}</button>
      ${rec ? `<span class="rec-tel">REC <span data-recs>${durata(a.recs)}</span>${a.rec === "R" ? " · copia di riserva" : ""}</span>` : ""}
      <span class="small">Spazio libero ${a.libero.toFixed(0)} GB</span>
      <label class="small"><input type="checkbox" data-ris ${s.riserva ? "checked" : ""}> Copia di riserva durante le registrazioni dal telefono</label>
      <button type="button" class="ghost small" data-el>${elencoAperto ? "Nascondi registrazioni" : "Registrazioni sul telefono…"}</button>`)) return;
    $("[data-rec]", box).onclick = async () => {
      await api("/api/telefono", { azione: "rec", on: !rec });
      toast(rec ? "Registrazione sul telefono: stop inviato" : "Registrazione sul telefono avviata: continua anche staccando il cavo");
    };
    $("[data-ris]", box).onchange = (e) => api("/api/telefono", { azione: "riserva", on: e.target.checked });
    $("[data-el]", box).onclick = () => { elencoAperto = !elencoAperto; delete box.dataset.h; registrazione(s); elenco(); };
  };
  const elenco = async () => {
    const box = $("#tel-elenco", el);
    if (!elencoAperto) { box.innerHTML = ""; return; }
    box.innerHTML = `<div class="small">Lettura dal telefono…</div>`;
    const r = await api("/api/telefono", { azione: "registrazioni" }).catch((e) => ({ errore: e.message }));
    if (r.errore) { box.innerHTML = `<div class="small">${esc(r.errore)}</div>`; return; }
    const L = r.registrazioni || [];
    if (!L.length) { box.innerHTML = `<div class="small">Nessuna registrazione sul telefono</div>`; return; }
    box.innerHTML = `${r.via === "cavo" ? `<div class="small">Lettura via cavo USB (Debug USB)${r.libero_gb != null ? ` · spazio libero ${r.libero_gb.toFixed(0)} GB` : ""}</div>` : ""}<table class="tel-tab"><thead><tr><th>Inizio</th><th>Durata</th><th>Dimensione</th><th>Tipo</th><th></th></tr></thead><tbody>${
      L.map((x, i) => { const d = x.inizio_ms ? new Date(x.inizio_ms) : new Date(x.modificato);
        return `<tr data-i="${i}"><td>${d.toLocaleDateString("it-IT")} ${d.toLocaleTimeString("it-IT")}</td><td>${durata(x.secondi)}</td>
          <td>${x.byte >= 1e9 ? (x.byte / 1e9).toFixed(1).replace(".", ",") + " GB" : Math.round(x.byte / 1e6) + " MB"}</td><td>${x.in_corso ? "In corso" : x.motivo === "riserva" ? "Copia di riserva" : "Telefono"}${x.completa === false && !x.in_corso ? " · interrotta" : ""}</td>
          <td class="tel-az">${x.in_corso ? "" : `<button type="button" class="ghost small" data-sc>Scarica…</button> <button type="button" class="ghost small" data-del>Elimina</button>`}<span class="small" data-st></span></td></tr>`; }).join("")}</tbody></table>`;
    box.querySelectorAll("tr[data-i]").forEach((tr) => {
      const x = L[+tr.dataset.i], st = $("[data-st]", tr);
      const sc = $("[data-sc]", tr), del = $("[data-del]", tr);
      if (sc) sc.onclick = async () => {
        const iniziale = x.nome.replace(/\.ts$/i, ".mp4");
        const { path } = await api("/api/scegli", { tipo: "salva-video", iniziale });
        if (!path) return;
        const j = await api("/api/telefono", { azione: "scarica", nome: x.nome, out: path }).catch((e) => ({ errore: e.message }));
        if (j.errore) return toast(j.errore, true);
        sc.disabled = true;
        const t = setInterval(async () => {
          const lav = (await api("/api/lavori").catch(() => ({})))[j.chiave];
          if (!lav) return;
          st.textContent = " " + lav.messaggio;
          if (lav.stato !== "in corso") {
            clearInterval(t); sc.disabled = false;
            if (lav.stato === "fatto") { st.textContent = " Scaricata"; toast("Registrazione scaricata: " + lav.messaggio + " · collegarla alla partita con «Collega un video» o «Cambia video»"); }
            else toast("Scaricamento non riuscito: " + lav.messaggio, true);
          }
        }, 1000);
      };
      if (del) del.onclick = async () => {
        if (!del.dataset.conferma) { del.dataset.conferma = "1"; del.textContent = "Confermare eliminazione"; return; }
        const r2 = await api("/api/telefono", { azione: "elimina", nome: x.nome }).catch((e) => ({ errore: e.message }));
        if (r2.errore) return toast(r2.errore, true);
        elenco();
      };
    });
  };
  // dentro un'altra finestra: conferma con una seconda pressione, non con un'altra finestra
  $("#tel-chiave", el).onclick = async (e) => {
    const b = e.currentTarget;
    if (!b.dataset.conferma) { b.dataset.conferma = "1"; b.textContent = "Confermare: il telefono va riabbinato con il QR nuovo"; return; }
    delete b.dataset.conferma; b.textContent = "Nuova password di abbinamento";
    disegna(await api("/api/telefono", { azione: "imposta", nuova_chiave: true }));
  };
  // Tethering USB: Internet deve restare sul Wi-Fi, se no Panchina e overlay remoto si interrompono
  const prioRete = async (forza = false) => {
    if (!document.body.contains(el)) return;
    const r = await fetch("/api/telefono/rete" + (forza ? "?forza=1" : ""), { cache: "no-store" }).then((x) => x.json()).catch(() => null);
    const box = $("#tel-prio", el);
    if (!r || r.errore) { metti($("#tel-fw", el), ""); return metti(box, ""); }
    firewall(r.firewall);
    // dal 28/11 il cavo usa il Debug USB, non il tethering: la riga serve solo se un tethering è acceso
    if (!r.tether && !r.cavo_prioritario && !r.installata) return metti(box, "");
    const testo = r.cavo_prioritario ? `<span class="small" style="color:var(--bad)">Internet instradato sul cavo USB: Panchina e overlay remoto non raggiungibili</span>`
      : r.tether && !r.altra_rete ? `<span class="small" style="color:var(--bad)">Tethering USB attivo · Wi-Fi non connesso</span>`
        : r.installata ? `<span class="small">Priorità di rete configurata: con il Tethering USB Internet resta sul Wi-Fi</span>`
          : `<span class="small">Priorità di rete non configurata: il Tethering USB può interrompere Wi-Fi e Panchina</span>`;
    const az = r.installata ? "Ripristina" : "Configura priorità di rete…";
    if (!metti(box, `${testo}<button class="ghost small" type="button" data-prio>${az}</button>`)) return;
    $("[data-prio]", box).onclick = async () => {
      const ok = await confermaTema(r.installata ? "Ripristino della priorità di rete" : "Priorità di rete",
        r.installata ? "Il Tethering USB torna a seguire le impostazioni predefinite di Windows."
          : "Con il Tethering USB, Internet resta sul Wi-Fi e il cavo trasporta solo il video del telefono. Windows chiederà l'autorizzazione di amministratore. La modifica vale per questo PC e si annulla da qui.",
        r.installata ? "Ripristina" : "Configura");
      if (!ok) return;
      const f = await api("/api/telefono", { azione: "configura-rete", rimuovi: !!r.installata }).catch((e) => ({ errore: e.message }));
      if (!f.ok) return toast(f.errore || "Autorizzazione non concessa", true);
      setTimeout(prioRete, 4000);
    };
  };
  // firewall di Windows: il video entra in ffmpeg sulla porta UDP 9710; la regola vale per il percorso
  // dell'eseguibile, e sulle reti pubbliche (palestre) senza regola il video viene scartato senza avvisi
  const firewall = (fw) => {
    const box = $("#tel-fw", el);
    if (!fw) return metti(box, "");
    const rosso = (t) => `<span class="small" style="color:var(--bad)">${esc(t)}</span>`;
    const PL = { dominio: "di dominio", privata: "private", pubblica: "pubbliche" };
    const reti = (l) => l.map((x) => PL[x] || x).join(" e ");
    const testo = fw.ok ? `<span class="small">Firewall: porta UDP 9710 aperta su reti private e pubbliche</span>`
      : fw.reti_chiuse.length ? rosso(`Firewall: porta UDP 9710 bloccata sulla rete attuale (${fw.reti_chiuse.join(", ")}): video del telefono non ricevibile`)
        : fw.bloccati.length ? rosso(`Firewall: regola di blocco attiva sulle reti ${reti(fw.bloccati)}`)
          : rosso(`Firewall: porta UDP 9710 non consentita sulle reti ${reti(fw.chiusi)}`);
    const bt = fw.ok ? "" : `<button class="ghost small" type="button" data-fw>Consenti nel firewall…</button>`;
    if (!metti(box, testo + bt) || fw.ok) return;
    $("[data-fw]", box).onclick = async () => {
      const ok = await confermaTema("Firewall di Windows",
        "Viene creata la regola in entrata «SpikeLabs - Telefono (UDP 9710)» per il ricevitore video (ffmpeg), valida su reti di dominio, private e pubbliche."
        + (fw.bloccati.length ? " Le regole di blocco esistenti per lo stesso programma vengono disattivate." : "")
        + " Windows chiederà l'autorizzazione di amministratore. La regola si rimuove da Windows Defender Firewall › Impostazioni avanzate.",
        "Consenti");
      if (!ok) return;
      const f = await api("/api/telefono", { azione: "configura-firewall" }).catch((e) => ({ errore: e.message }));
      if (!f.ok) return toast(f.errore || "Autorizzazione non concessa", true);
      setTimeout(prioRete, 4000);
    };
  };
  /* si interroga il server solo con il pannello visibile: chiusa la finestra della registrazione il pannello resta
   * nella pagina nascosto (#dlg con hidden), e prima continuava a chiedere lo stato di rete per tutta la partita */
  const inVista = () => el.getClientRects().length > 0;
  let eraNascosto = false;
  prioRete();
  const tPrio = setInterval(() => {
    if (!document.body.contains(el)) return clearInterval(tPrio);
    if (!inVista()) { eraNascosto = true; return; }
    prioRete(eraNascosto); eraNascosto = false;          // di nuovo visibile: lettura fresca
  }, 10000);
  await disegna(await api("/api/telefono", { azione: "attiva" }));
  const t = setInterval(async () => {
    if (!document.body.contains(el)) return clearInterval(t);
    if (!inVista()) return;
    disegna(await api("/api/telefono").catch(() => null));
  }, 1000);
}

/* ---------- anteprima dell'inquadratura (webcam e telefono) ----------
 * Riquadro 16:9 con il flusso MJPEG del server (12 fotogrammi al secondo, 960 px: chiedere un'immagine alla volta
 * ne dava 5,5), griglia per l'inquadratura (terzi e croce centrale; preferenza in `ant.griglia`) e schermo intero.
 * `opz.url()` = indirizzo del flusso, `opz.attiva()` = se mostrarlo, `opz.vuota` = testo a immagine assente. */
function boxAnteprima(el, opz = {}) {
  el.innerHTML = `<div class="ant-box">
      <img alt="">
      <svg class="ant-griglia" viewBox="0 0 300 300" preserveAspectRatio="none" aria-hidden="true">
        <line x1="100" y1="0" x2="100" y2="300"/><line x1="200" y1="0" x2="200" y2="300"/>
        <line x1="0" y1="100" x2="300" y2="100"/><line x1="0" y1="200" x2="300" y2="200"/>
        <line class="c" x1="150" y1="0" x2="150" y2="300"/><line class="c" x1="0" y1="150" x2="300" y2="150"/>
      </svg>
      <div class="ant-vuota">${esc(opz.vuota || "Anteprima spenta")}</div>
      <div class="ant-com">
        <button type="button" class="ghost small" data-g>Griglia</button>
        <button type="button" class="ghost small" data-f>⤢ Schermo intero</button>
      </div>
    </div>`;
  const box = $(".ant-box", el), img = $("img", box);
  const griglia = (si) => { box.classList.toggle("griglia", si); store.set("ant.griglia", si); };
  griglia(store.get("ant.griglia", true));
  $("[data-g]", box).onclick = () => griglia(!box.classList.contains("griglia"));
  $("[data-f]", box).onclick = () => (document.fullscreenElement ? document.exitFullscreen() : box.requestFullscreen()).catch(() => {});
  // il flusso si apre quando l'anteprima è attiva e si chiude quando non lo è (o la pagina sparisce);
  // se cade (server riavviato, telefono staccato) si riapre
  let aperto = false, t0 = 0;
  const giro = () => {
    if (!document.body.contains(el)) { img.removeAttribute("src"); return; }
    const vuole = !!(opz.attiva && opz.attiva());
    if (vuole && (!aperto || (!img.naturalWidth && Date.now() - t0 > 6000))) {
      img.src = opz.url() + (opz.url().includes("?") ? "&" : "?") + "t=" + Date.now();
      aperto = true; t0 = Date.now();
    } else if (!vuole && aperto) {
      img.removeAttribute("src"); aperto = false;
    }
    box.classList.toggle("on", vuole && aperto && img.naturalWidth > 0);
    setTimeout(giro, 400);
  };
  img.onerror = () => { aperto = false; };
  giro();
  return box;
}

/* Anteprima di una webcam prima della registrazione: pulsante Anteprima / Ferma e il riquadro.
 * `cfg()` = periferica e modalità scelte (stessi campi della registrazione); `aggiorna()` riapre con la scelta nuova. */
function anteprimaWebcam(el, cfg) {
  el.innerHTML = `<div class="ant-barra"><button type="button" data-a>▶ Anteprima</button>
      <span class="small" data-m>Anteprima senza registrazione: la webcam viene rilasciata all'avvio della registrazione.</span></div>
    <div data-b></div>`;
  let accesa = false;
  const b = $("[data-a]", el), m = $("[data-m]", el);
  boxAnteprima($("[data-b]", el), { url: () => "/api/video/anteprima.mjpg", attiva: () => accesa, vuota: "Anteprima spenta" });
  const accendi = async () => {
    b.disabled = true; m.textContent = "Apertura della webcam…";
    const r = await api("/api/video/anteprima", { azione: "avvia", cfg: cfg() }).catch((e) => ({ ok: false, errore: e.message }));
    b.disabled = false;
    accesa = !!r.ok;
    b.textContent = accesa ? "■ Ferma anteprima" : "▶ Anteprima";
    m.textContent = r.ok ? (r.registrazione ? "Registrazione in corso: anteprima dalla registrazione." : "Anteprima attiva · nessuna registrazione")
      : "Anteprima non disponibile: " + (r.errore || "");
  };
  const spegni = async () => {
    accesa = false; b.textContent = "▶ Anteprima";
    m.textContent = "Anteprima senza registrazione: la webcam viene rilasciata all'avvio della registrazione.";
    await api("/api/video/anteprima", { azione: "ferma" }).catch(() => {});
  };
  b.onclick = () => (accesa ? spegni() : accendi());
  return { aggiorna: () => (accesa ? accendi() : null), spegni, accesa: () => accesa };
}

// Valutazioni per fondamentale: tabella standard di DataVolley (manuale DV4 cap. 4.1, p. 54-56, e
// skill_evaluation_decoder() del pacchetto open source datavolley, stile "default"). Ordine: # + ! − / =.
const VALUTAZIONI = {
  S: [["#", "Ace: punto diretto, o ricezione persa al secondo tocco"], ["+", "Positiva: l'avversario attacca, ma non con tutte le soluzioni (ricezione −)"],
      ["!", "OK: l'avversario attacca senza primo tempo (ricezione !)"], ["-", "Negativa: l'avversario attacca libero (ricezione + o #)"],
      ["/", "Mezzo punto: ricezione di là o free ball, l'avversario non attacca (ricezione /)"], ["=", "Errore: rete, fuori, fallo di piedi o di rotazione"]],
  R: [["#", "Perfetta: tutte le soluzioni d'attacco, primo tempo compreso"], ["+", "Positiva: palla dentro i 3 m, attacco possibile ma non con tutte le soluzioni"],
      ["!", "OK: palla fuori dai 3 m, niente primo tempo"], ["-", "Negativa: attacco limitato, solo palla alta"],
      ["/", "Ricezione di là: palla nel campo avversario o free ball, nessun attacco"], ["=", "Errore: ace subito, palla persa al secondo tocco o fallo di rotazione"]],
  A: [["#", "Punto"], ["+", "Positivo: difeso con difficoltà, l'avversario non costruisce un buon contrattacco"],
      ["!", "Murato e ripreso: muro avversario, palla recuperata in copertura per riattaccare"], ["-", "Negativo: difeso facilmente, l'avversario contrattacca"],
      ["/", "Murato: muro punto dell'avversario"], ["=", "Errore: rete, fuori, invasione"]],
  B: [["#", "Muro punto"], ["+", "Positivo: tocco a muro che la propria difesa rigioca"],
      ["!", "Ripreso dall'avversario: palla murata recuperata in copertura dall'attaccante"], ["-", "Negativo: tocco a muro che la difesa non rigioca bene, palla all'avversario"],
      ["/", "Invasione: tocco della rete o dell'antenna, invasione"], ["=", "Errore: mani fuori, palla a terra nel proprio campo"]],
  D: [["#", "Perfetta: attacco costruito anche da palla difficile o pallonetto recuperato"], ["+", "Positiva: difesa che consente di attaccare"],
      ["!", "Copertura: palla murata ripresa, si può riattaccare"], ["-", "Negativa: palla tenuta in gioco ma nessun attacco organizzato"],
      ["/", "Difesa di là: palla rimandata direttamente nel campo avversario"], ["=", "Errore: palla non difesa"]],
  E: [["#", "Perfetta: attaccante senza muro o con muro a 1"], ["+", "Positiva: attacco contro muro a 2 o 3"],
      ["!", "OK: significato a scelta dello scoutman"], ["-", "Negativa: alzata imprecisa, attacco difficile"],
      ["/", "Alzata di là: palla nel campo avversario"], ["=", "Errore: rete, fuori, fallo di palleggio, invasione"]],
  F: [["#", "Perfetta: tutte le soluzioni d'attacco"], ["+", "Positiva: palla dentro i 3 m, attacco possibile"],
      ["!", "OK: palla fuori dai 3 m, niente primo tempo"], ["-", "Negativa: solo palla alta"],
      ["/", "Free ball di là: palla nel campo avversario o rimandata in free ball"], ["=", "Errore: palla a terra o fuori"]],
};
const VALUTAZIONI_GEN = [["#", "Punto / perfetta"], ["+", "Positiva"], ["!", "OK / copertura (dipende dal fondamentale)"],
  ["-", "Negativa"], ["/", "Murato, invasione o palla di là (dipende dal fondamentale)"], ["=", "Errore"]];
function valutazioniDi(sk) { return VALUTAZIONI[sk] || VALUTAZIONI_GEN; }
function descValutazione(sk, v) { const x = valutazioniDi(sk).find((e) => e[0] === v); return x ? x[1] : ""; }
