"use strict";
/* Preferenze generali (richiesta dell'utente 2026-11-12: "tutto modificabile, piano piano riguardiamo tutto").
 * L'elenco delle voci e i predefiniti stanno in comune.js (PREF_SCHEMA); qui solo il disegno.
 * Voci normali → preferenze.json (Pref); gruppi con file "imp" → impostazioni.json (⚙ della Rilevazione). */
const PF = { imp: {}, sez: (location.hash || "#generale").slice(1), cerca: "" };
const UGUALE = (a, b) => JSON.stringify(a) === JSON.stringify(b);

function predef(v, g) {
  return g.file === "imp" ? _clona(IMPOSTAZIONI_DEF[v.k]) : Pref.def(v.k);
}
function valore(v, g) {
  if (g.file === "imp") {
    const d = _clona(IMPOSTAZIONI_DEF[v.k]), x = PF.imp[v.k];
    if (v.tipo === "campi") return { ...d, ...(x || {}) };
    if (v.tipo === "effetti") return effettiTabella(x);
    return x === undefined ? d : x;
  }
  const d = Pref.def(v.k), x = Pref.get(v.k);
  return v.tipo === "campi" ? { ...d, ...(x || {}) } : x;
}
function modificata(v, g) {
  if (!v.k) return false;
  const a = valore(v, g), b = predef(v, g);
  if (v.tipo === "campi") return v.campi.some((c) => !UGUALE(a[c.s], b[c.s]));
  if (v.tipo === "tabella") return !UGUALE(Object.entries(a || {}).sort(), Object.entries(b || {}).sort());
  return !UGUALE(a, b);
}
const salvaImp = () => {
  clearTimeout(salvaImp.t);
  salvaImp.t = setTimeout(() => api("/api/impostazioni", { valori: PF.imp }).catch((e) => toast("Salvataggio non riuscito: " + e.message, true)), 300);
};
function imposta(v, g, val) {
  if (g.file === "imp") { PF.imp[v.k] = val; salvaImp(); } else Pref.set(v.k, val);
  aggiornaStato();
}
function ripristina(v, g) {
  if (g.file === "imp") { delete PF.imp[v.k]; salvaImp(); } else Pref.reset(v.k);
}

function testoValore(v, x) {
  const n = (y) => String(y).replace(".", ",");
  switch (v.tipo) {
    case "bool": return x ? "Attivo" : "Disattivato";
    case "num": return `${n(x)}${v.unita ? " " + v.unita : ""}`;
    case "scelta": return ((v.voci.find(([k]) => k === x) || [])[1]) ?? String(x);
    case "testo": return x ? `«${x}»` : "vuoto";
    case "lista": return (x || []).join(", ") || "vuoto";
    case "tabella": return Object.entries(x || {}).map(([k, l]) => `${k} → ${l.join("/")}`).join(" · ");
    case "effetti": return EFFETTI_COPPIE.map(([k, a, b]) => `${a}→${b} ` + EFFETTI_VAL.map((e) => `${e}:${x[k][e] || "·"}`).join(" ")).join(" · ");
    case "campi": return v.campi.map((c) => `${c.t} ${c.tipo === "bool" ? (x[c.s] ? "sì" : "no") : n(x[c.s]) + (c.unita ? " " + c.unita : "")}`).join(" · ");
    default: return "";
  }
}

function controllo(v, g, id) {
  const x = valore(v, g);
  const num = (val, c, dato) => `<span class="pf-num"><input type="number" ${dato} min="${c.min ?? ""}" max="${c.max ?? ""}" step="${c.step ?? 1}" value="${val}">${c.unita ? `<span>${esc(c.unita)}</span>` : ""}</span>`;
  switch (v.tipo) {
    case "bool": return `<label class="pf-sw"><input type="checkbox" data-c="${id}" ${x ? "checked" : ""}><span></span></label>`;
    case "num": return num(x, v, `data-c="${id}"`);
    case "testo": return `<input type="text" class="pf-txt" data-c="${id}" value="${esc(x)}">`;
    case "lista": return `<input type="text" class="pf-txt" data-c="${id}" value="${esc((x || []).join(", "))}" placeholder="separati da virgola">`;
    case "scelta": return `<div class="seg" data-c="${id}">${v.voci.map(([k, t]) => `<button data-v='${esc(JSON.stringify(k))}' class="${k === x ? "on" : ""}">${esc(t)}</button>`).join("")}</div>`;
    case "campi": return `<div class="pf-campi" data-c="${id}">${v.campi.map((c) => c.tipo === "bool"
      ? `<label class="pf-ck"><input type="checkbox" data-s="${c.s}" ${x[c.s] ? "checked" : ""}>${esc(c.t)}</label>`
      : `<label class="pf-cn">${esc(c.t)} ${num(x[c.s], c, `data-s="${c.s}"`)}</label>`).join("")}</div>`;
    case "tabella": return `<div class="pf-tab" data-c="${id}"><div class="pf-tab-h"><span>${esc(v.col[0])}</span><span>${esc(v.col[1])}</span><span></span></div>
      ${Object.entries(x || {}).map(([k, l]) => rigaTab(k, l.join(", "))).join("")}
      <button class="pf-tab-add">+ Riga</button></div>`;
    case "effetti": return `<div class="pf-eff" data-c="${id}"><span class="pf-eff-h">Valutazione del primo</span>${EFFETTI_VAL.map((e) => `<span class="pf-eff-h">${e}</span>`).join("")}
      ${EFFETTI_COPPIE.map(([k, , , t]) => `<span class="pf-eff-t">${esc(t)}</span>${EFFETTI_VAL.map((e) =>
        `<input type="text" data-k="${k}" data-e="${esc(e)}" maxlength="6" value="${esc(x[k][e] || "")}" title="${esc(t)}: valutazioni consentite dopo ${esc(e)}">`).join("")}`).join("")}</div>`;
    case "azione": return `<button data-a="${esc(v.id)}">${esc(v.testo)}</button>`;
    default: return "";
  }
}
const rigaTab = (k, l) => `<div class="pf-tab-r"><input type="text" class="k" value="${esc(k)}" placeholder="X1"><input type="text" class="l" value="${esc(l)}" placeholder="K1, KM"><button class="ghost icon" title="Elimina la riga">✕</button></div>`;

function rigaVoce(v, g, id) {
  const mod = modificata(v, g);
  return `<div class="pf-r ${mod ? "mod" : ""}" data-id="${id}">
    <div class="pf-l"><b>${esc(v.t)}</b>${v.nota ? `<span class="small">${esc(v.nota)}</span>` : ""}
      ${v.k ? `<span class="pf-def">${mod ? `Modificata · predefinito: ${esc(testoValore(v, predef(v, g)))} <button class="link" data-r="${id}">Ripristina</button>` : ""}</span>` : ""}</div>
    <div class="pf-c">${controllo(v, g, id)}</div></div>`;
}

const VOCI = [];   // [sezione, gruppo, voce] per id
PREF_SCHEMA.forEach((s) => s.gruppi.forEach((g) => g.voci.forEach((v) => VOCI.push([s, g, v]))));
const corrisponde = (s, g, v, q) => !q || [s.t, g.t, v.t, v.nota].join(" ").toLowerCase().includes(q);

function disegnaSezioni() {
  const agg = PF.agg && PF.agg.remoto && PF.agg.remoto.disponibile;
  $("#sezioni").innerHTML = PREF_SCHEMA.map((s) => {
    const n = VOCI.filter(([s2, g, v]) => s2 === s && modificata(v, g)).length;
    return `<button data-s="${s.id}" class="${!PF.cerca && PF.sez === s.id ? "on" : ""}">${esc(s.t)}${n ? `<span class="pf-n" title="Preferenze modificate">${n}</span>` : ""}</button>`;
  }).join("") + `<button data-s="aggiornamenti" class="${!PF.cerca && PF.sez === "aggiornamenti" ? "on" : ""}">Aggiornamenti${agg ? `<span class="pf-n" title="Aggiornamento disponibile">1</span>` : ""}</button>`
    + `<button data-s="backup" class="${!PF.cerca && PF.sez === "backup" ? "on" : ""}">Copie di sicurezza${PF.bk && avvisoBackup(PF.bk) ? `<span class="pf-n" title="${esc(avvisoBackup(PF.bk))}">!</span>` : ""}</button>`;
  $$("#sezioni button").forEach((b) => b.onclick = () => { PF.sez = b.dataset.s; PF.cerca = ""; $("#cerca").value = ""; history.replaceState(null, "", "#" + PF.sez); disegna(); });
}

/* Copie di sicurezza (backup.py): uno zip al giorno di stagioni, impostazioni e calibrazioni, senza video */
function disegnaBackup() {
  const s = PF.bk, mb = (b) => (b / 1e6).toFixed(1).replace(".", ",") + " MB";
  if (!s) { $("#contenuto").innerHTML = `<div class="empty">Stato delle copie non disponibile.</div>`; return; }
  const av = avvisoBackup(s);
  $("#contenuto").innerHTML = `
    <div class="pf-testa"><h2>Copie di sicurezza</h2><div class="grow"></div><button class="primary" id="bk-ora">Esegui ora</button></div>
    <div class="pf-g">
      <h3>Copia giornaliera</h3>
      <div class="pf-r"><div class="pf-l"><b>Copia automatica</b><span class="small">Partite, file corretti, squadre, analisi e montaggi salvati, impostazioni e calibrazioni. Video esclusi. Controllo ogni 30 minuti e all'uscita, solo se qualcosa è cambiato.</span></div>
        <div class="pf-c"><div class="seg" id="bk-att"><button data-v="1" class="${s.attivo ? "on" : ""}">Attiva</button><button data-v="" class="${s.attivo ? "" : "on"}">Disattivata</button></div></div></div>
      <div class="pf-r"><div class="pf-l"><b>Cartella</b><span class="small"><code>${esc(s.cartella)}</code></span></div>
        <div class="pf-c" style="gap:8px"><button id="bk-cart">Cambia…</button><button class="ghost" id="bk-apri" ${s.copie ? "" : "disabled"}>Apri</button></div></div>
      <div class="pf-r"><div class="pf-l"><b>Ultima copia: ${s.copie ? esc(s.quando) : "nessuna"}</b>
        <span class="small">${s.copie ? `${s.partite} partite · ${mb(s.byte)} · copie conservate: ${s.copie}, dal ${esc(s.prima)}` : "Prima copia circa un minuto dopo l'avvio di SpikeLabs"}. Conservate le ultime 30 e una al mese per un anno.</span>
        ${av ? `<span class="small" style="color:var(--bad)">${esc(av)}</span>` : ""}</div></div>
      <div class="pf-r"><div class="pf-l"><span class="small">Ripristino di una partita: estrarre la sua cartella dallo zip nella stessa posizione dentro <code>dv4-studio\\stagioni</code>. Per annullare una singola modifica: Partite → ⋯ → Versioni precedenti.</span></div></div>
    </div>`;
  const fai = async (azione, valore) => {
    try { const r = await api("/api/backup", { azione, valore }); if (r.cartella) { PF.bk = r; disegna(); } return true; }
    catch (e) { toast(e.message, true); return false; }
  };
  $("#bk-ora").onclick = async (e) => { e.target.disabled = true; if (await fai("esegui")) toast("Copia eseguita"); else e.target.disabled = false; };
  $("#bk-cart").onclick = () => fai("cartella");
  $("#bk-apri").onclick = () => fai("apri");
  $$("#bk-att button").forEach((b) => b.onclick = () => fai("attivo", !!b.dataset.v));
}

function disegnaAggiornamenti() {
  const s = PF.agg || {};
  const rem = s.remoto;
  const tokLabel = s.token_stato === "gh" ? "Attivo tramite GitHub CLI (gh)"
    : s.token_stato === "salvato" ? "Token salvato su questo PC"
      : s.token_stato === "env" ? "Da variabile d'ambiente"
        : "Nessun token (necessario per repo privato sul portatile)";
  const listaFile = (rem && rem.file && rem.file.length)
    ? `<div class="small" style="margin-top:4px">${rem.file.map((f) => `<code>${esc(f)}</code>`).join(" · ")}${rem.da_aggiornare > rem.file.length ? ` … (+${rem.da_aggiornare - rem.file.length})` : ""}</div>` : "";
  const statoRem = s.errore ? `<div class="small err">${esc(s.errore)}</div>`
    : !rem ? `<span class="small">Premere «Controlla ora» per verificare se esiste una nuova versione.</span>`
      : rem.disponibile
        ? `<div><b>Nuova versione disponibile: ${esc(rem.versione)}</b> (${rem.da_aggiornare} file da aggiornare${rem.da_rimuovere ? `, ${rem.da_rimuovere} da rimuovere` : ""})${rem.nota ? `<div class="small">Nota: ${esc(rem.nota)}</div>` : ""}${listaFile}</div>`
        : `<div class="small ok">SpikeLabs è già aggiornato alla versione <b>${esc(rem.versione)}</b>.</div>`;
  const bk = (s.backup || []).length ? s.backup[s.backup.length - 1] : "";
  const esitoPrec = s.ultimo_esito ? `<div class="small ${s.ultimo_esito.ok === false ? "err" : ""}" style="margin-top:6px">Ultimo aggiornamento (${esc(s.ultimo_esito.quando || "")}): ${esc(s.ultimo_esito.msg || "")}</div>` : "";
  const lav = PF.aggLav || { stato: "pronto", righe: [] };
  const lavHtml = lav.righe && lav.righe.length
    ? `<pre class="pf-log ${lav.stato === "errore" ? "err" : ""}">${esc(lav.righe.join("\n"))}</pre>` : "";

  $("#contenuto").innerHTML = `
    <div class="pf-testa"><h2>Aggiornamenti</h2><div class="grow"></div><button id="agg-check">Controlla ora</button></div>

    <div class="pf-g">
      <h3>Versione e installazione</h3>
      <div class="pf-r">
        <div class="pf-l">
          <b>Versione installata: ${esc(s.versione_locale || "non registrata")}</b>
          <span class="small">Canale attivo: ${s.tipo === "github" ? `GitHub Releases (<code>${esc(s.repo || "")}</code>)` : `Cartella (${esc(s.cartella || "-")})`}${s.installazione ? ` · Cartella: <code>${esc(s.installazione)}</code>` : ""}</span>
          ${esitoPrec}
        </div>
        <div class="pf-c" style="gap:8px">
          ${rem && rem.disponibile ? `<button class="primary" id="agg-inst">Aggiorna e riavvia</button>` : ""}
          ${bk ? `<button class="ghost" id="agg-rip" title="Torna ai file di prima della versione ${esc(bk)}">Ripristina (${esc(bk)})</button>` : ""}
        </div>
      </div>
      <div class="pf-r"><div class="pf-l">${statoRem}</div></div>
    </div>

    <div class="pf-g">
      <h3>Pubblica nuova versione (da questo PC)</h3>
      <div class="pf-r">
        <div class="pf-l">
          <b>Verifica automatica e rilascio</b>
          <span class="small">Prima di pubblicare esegue i test di sintassi e i test automatici: se qualcosa fallisce blocca il rilascio. Include programma, modelli, tasti, impostazioni, preferenze e squadre/rose delle stagioni (mai partite o video), caricando solo i file cambiati. Il pacchetto di installazione completo (release «installazione») si rifà da solo quando cambiano i file pesanti (modelli, cloudflared, app del telefono).</span>
        </div>
        <div class="pf-c" style="gap:8px;flex-wrap:wrap">
          <input type="text" class="pf-txt" id="agg-nota" placeholder="Nota per l'altro PC (facoltativa)" value="${esc(PF.aggNota || "")}">
          <label class="small" title="Ricarica il pacchetto di installazione completo (~90 MB) anche se i file pesanti non sono cambiati"><input type="checkbox" id="agg-completo"> rigenera il pacchetto di installazione</label>
          <button id="agg-test">Solo verifica</button>
          <button class="primary" id="agg-pub" ${lav.stato === "in corso" ? "disabled" : ""}>${lav.stato === "in corso" ? "Pubblicazione…" : "Verifica e pubblica"}</button>
        </div>
      </div>
      ${lavHtml ? `<div class="pf-r"><div class="pf-l">${lavHtml}</div></div>` : ""}
    </div>

    <div class="pf-g">
      <h3>Canale e credenziali</h3>
      <div class="pf-r">
        <div class="pf-l"><b>Sorgente aggiornamenti</b><span class="small">GitHub Releases funziona ovunque via Internet; Cartella usa Google Drive / OneDrive.</span></div>
        <div class="pf-c"><div class="seg" id="agg-tipo">
          <button data-v="github" class="${s.tipo !== "cartella" ? "on" : ""}">GitHub Releases</button>
          <button data-v="cartella" class="${s.tipo === "cartella" ? "on" : ""}">Cartella</button>
        </div></div>
      </div>
      <div class="pf-r ${s.tipo === "cartella" ? "hidden" : ""}">
        <div class="pf-l"><b>Repository GitHub</b><span class="small">Formato <code>utente/repository</code>.</span></div>
        <div class="pf-c"><input type="text" class="pf-txt" id="agg-repo" value="${esc(s.repo || "")}"></div>
      </div>
      <div class="pf-r ${s.tipo === "cartella" ? "hidden" : ""}">
        <div class="pf-l"><b>Token GitHub</b><span class="small">Stato: <b>${esc(tokLabel)}</b>. Salvato solo su questo PC (fuori dal repository). Sul portatile basta un Fine-grained PAT con permesso <code>Contents: Read</code>.</span></div>
        <div class="pf-c" style="gap:8px"><input type="password" class="pf-txt" id="agg-tok" placeholder="Incolla nuovo token (lascia vuoto per tenere l'attuale)">${s.token_stato === "salvato" ? `<button class="ghost" id="agg-tok-del">Rimuovi</button>` : ""}</div>
      </div>
      <div class="pf-r ${s.tipo !== "cartella" ? "hidden" : ""}">
        <div class="pf-l"><b>Cartella sincronizzata</b><span class="small">Percorso locale (es. OneDrive o Google Drive).</span></div>
        <div class="pf-c"><input type="text" class="pf-txt" id="agg-dir" value="${esc(s.cartella || "")}"></div>
      </div>
      <div class="pf-r">
        <div class="pf-l"><span class="small">Le impostazioni del canale sono salvate in <code>%LOCALAPPDATA%\\SpikeLabs\\aggiornamenti.json</code>.</span></div>
        <div class="pf-c"><button class="primary" id="agg-salva">Salva configurazione</button></div>
      </div>
    </div>`;

  $("#agg-check").onclick = async () => {
    $("#agg-check").disabled = true; $("#agg-check").textContent = "Controllo…";
    try { PF.agg = await api("/api/aggiornamenti/stato?controlla=1"); } catch (e) { toast(e.message, true); }
    disegna();
  };
  if ($("#agg-inst")) $("#agg-inst").onclick = async () => {
    if (!(await confermaTema("Aggiorna e riavvia", `Installare la versione <b>${esc(rem.versione)}</b>? SpikeLabs si chiuderà per pochi secondi e si riaprirà automaticamente. Partite, video e analisi/montaggi salvati non vengono toccati (si aggiornano programma, tasti, impostazioni, preferenze e squadre delle stagioni).`, "Aggiorna e riavvia"))) return;
    try {
      await api("/api/aggiornamenti/installa", {});
      document.body.innerHTML = `<div style="display:grid;place-items:center;height:100vh;text-align:center"><div><h2>Aggiornamento in corso…</h2><p class="small">SpikeLabs si riaprirà da solo fra pochi secondi.</p></div></div>`;
    } catch (e) { toast(e.message, true); }
  };
  if ($("#agg-rip")) $("#agg-rip").onclick = async () => {
    if (!(await confermaTema("Ripristina versione precedente", `Ripristinare i file di prima della versione <b>${esc(bk)}</b> e riavviare SpikeLabs?`, "Ripristina", true))) return;
    try {
      await api("/api/aggiornamenti/ripristina", {});
      document.body.innerHTML = `<div style="display:grid;place-items:center;height:100vh;text-align:center"><div><h2>Ripristino in corso…</h2><p class="small">SpikeLabs si riaprirà da solo fra pochi secondi.</p></div></div>`;
    } catch (e) { toast(e.message, true); }
  };
  $("#agg-nota").oninput = (e) => { PF.aggNota = e.target.value; };
  $("#agg-test").onclick = async () => {
    PF.aggLav = { stato: "in corso", righe: ["Esecuzione verifica automatica…"] }; disegnaAggiornamenti();
    try {
      const r = await api("/api/aggiornamenti/verifica", {});
      PF.aggLav = {
        stato: r.ok ? "fatto" : "errore",
        righe: [...(r.passi || []).map((p) => `[${p.ok ? "OK" : "KO"}] ${p.nome} (${p.s}s) — ${p.dettaglio}`),
          `\nEsito: ${r.ok ? "TUTTO OK" : "ERRORI TROVATI"} (${r.durata}s)`],
      };
    } catch (e) { PF.aggLav = { stato: "errore", righe: [e.message] }; }
    disegnaAggiornamenti();
  };
  $("#agg-pub").onclick = async () => {
    try {
      const r = await api("/api/aggiornamenti/pubblica", { nota: ($("#agg-nota").value || "").trim(), completo: $("#agg-completo").checked });
      if (r.errore) return toast(r.errore, true);
      const poll = async () => {
        PF.aggLav = await api("/api/aggiornamenti/lavoro").catch(() => PF.aggLav);
        if (PF.sez === "aggiornamenti") disegnaAggiornamenti();
        if (PF.aggLav && PF.aggLav.stato === "in corso") setTimeout(poll, 1000);
        else {
          PF.agg = await api("/api/aggiornamenti/stato?controlla=1").catch(() => PF.agg);
          if (PF.sez === "aggiornamenti") disegna();
        }
      };
      poll();
    } catch (e) { toast(e.message, true); }
  };
  $$("#agg-tipo button").forEach((b) => b.onclick = () => { PF.agg = { ...s, tipo: b.dataset.v }; disegnaAggiornamenti(); });
  if ($("#agg-tok-del")) $("#agg-tok-del").onclick = async () => {
    PF.agg = await api("/api/aggiornamenti/config", { rimuovi_token: true });
    toast("Token rimosso"); disegnaAggiornamenti();
  };
  $("#agg-salva").onclick = async () => {
    const tipo = $("#agg-tipo button.on").dataset.v;
    const body = { tipo, repo: $("#agg-repo").value.trim(), cartella: $("#agg-dir").value.trim() };
    const tok = $("#agg-tok").value.trim();
    if (tok) body.token = tok;
    try {
      PF.agg = await api("/api/aggiornamenti/config", body);
      toast("Configurazione salvata"); disegnaAggiornamenti();
    } catch (e) { toast(e.message, true); }
  };
}

function disegna() {
  disegnaSezioni();
  const q = PF.cerca.trim().toLowerCase();
  if (!q && PF.sez === "aggiornamenti") { disegnaAggiornamenti(); return; }
  if (!q && PF.sez === "backup") { disegnaBackup(); return; }
  const sez = q ? PREF_SCHEMA : PREF_SCHEMA.filter((s) => s.id === PF.sez);
  let html = "";
  for (const s of sez) {
    const gr = s.gruppi.map((g) => {
      const voci = g.voci.map((v) => [v, VOCI.findIndex((x) => x[2] === v)]).filter(([v]) => corrisponde(s, g, v, q));
      return voci.length ? `<div class="pf-g"><h3>${esc(g.t)}</h3>${voci.map(([v, id]) => rigaVoce(v, g, id)).join("")}</div>` : "";
    }).join("");
    if (!gr) continue;
    html += `<div class="pf-testa"><h2>${esc(s.t)}</h2><div class="grow"></div>${q ? "" : `<button id="pf-reset" data-s="${s.id}">Ripristina predefiniti della sezione</button>`}</div>${gr}`;
  }
  $("#contenuto").innerHTML = html || `<div class="empty">Nessuna preferenza corrisponde alla ricerca.</div>`;
  collega();
}

function aggiornaStato() {
  $$("#contenuto .pf-r").forEach((r) => {
    const [, g, v] = VOCI[Number(r.dataset.id)];
    const mod = modificata(v, g);
    r.classList.toggle("mod", mod);
    const d = r.querySelector(".pf-def");
    if (d) d.innerHTML = mod ? `Modificata · predefinito: ${esc(testoValore(v, predef(v, g)))} <button class="link" data-r="${r.dataset.id}">Ripristina</button>` : "";
  });
  $$("#contenuto [data-r]").forEach((b) => b.onclick = () => { const [, g, v] = VOCI[Number(b.dataset.r)]; ripristina(v, g); disegna(); });
  disegnaSezioni();
}

function collega() {
  const voce = (el) => VOCI[Number(el.closest(".pf-r").dataset.id)];
  const limita = (c, n) => Math.min(c.max ?? Infinity, Math.max(c.min ?? -Infinity, Number.isFinite(n) ? n : 0));
  $$("#contenuto .pf-r").forEach((r) => {
    const [, g, v] = voce(r), c = r.querySelector(".pf-c");
    if (v.tipo === "bool") c.querySelector("input").onchange = (e) => imposta(v, g, e.target.checked);
    if (v.tipo === "num") c.querySelector("input").onchange = (e) => { const n = limita(v, parseFloat(e.target.value)); e.target.value = n; imposta(v, g, n); };
    if (v.tipo === "testo") c.querySelector("input").onchange = (e) => imposta(v, g, e.target.value.trim());
    if (v.tipo === "lista") c.querySelector("input").onchange = (e) => {
      const l = e.target.value.split(/[,;\s]+/).map((x) => x.trim().toUpperCase()).filter(Boolean);
      e.target.value = l.join(", "); imposta(v, g, l);
    };
    if (v.tipo === "scelta") c.querySelectorAll("button").forEach((b) => b.onclick = () => {
      c.querySelectorAll("button").forEach((x) => x.classList.toggle("on", x === b)); imposta(v, g, JSON.parse(b.dataset.v));
    });
    if (v.tipo === "campi") c.querySelectorAll("[data-s]").forEach((el) => el.onchange = () => {
      const x = valore(v, g), cc = v.campi.find((k) => k.s === el.dataset.s);
      x[cc.s] = cc.tipo === "bool" ? el.checked : limita(cc, parseFloat(el.value));
      if (cc.tipo !== "bool") el.value = x[cc.s];
      imposta(v, g, x);
    });
    if (v.tipo === "tabella") {
      const tab = c.querySelector(".pf-tab");
      const leggi = () => {
        const o = {};
        tab.querySelectorAll(".pf-tab-r").forEach((rr) => {
          const k = rr.querySelector(".k").value.trim().toUpperCase();
          const l = rr.querySelector(".l").value.split(/[,;\s/]+/).map((x) => x.trim().toUpperCase()).filter(Boolean);
          if (k && l.length) o[k] = l;
        });
        imposta(v, g, o);
      };
      const lega = () => tab.querySelectorAll(".pf-tab-r").forEach((rr) => {
        rr.querySelectorAll("input").forEach((i) => i.onchange = leggi);
        rr.querySelector("button").onclick = () => { rr.remove(); leggi(); };
      });
      tab.querySelector(".pf-tab-add").onclick = () => { tab.querySelector(".pf-tab-add").insertAdjacentHTML("beforebegin", rigaTab("", "")); lega(); tab.querySelector(".pf-tab-r:last-of-type .k").focus(); };
      lega();
    }
    if (v.tipo === "effetti") c.querySelectorAll("input").forEach((el) => el.onchange = () => {
      // solo valutazioni valide, senza doppioni, nell'ordine scritto (la prima è la predefinita)
      const val = [...new Set(el.value.replace(/−/g, "-").split("").filter((ch) => EFFETTI_VAL.includes(ch)))].join("");
      el.value = val;
      const x = valore(v, g); x[el.dataset.k][el.dataset.e] = val;
      imposta(v, g, x);
    });
    if (v.tipo === "azione" && v.id === "tasti") c.querySelector("button").onclick = () => Tasti.dialogo();
  });
  $$("#contenuto [data-r]").forEach((b) => b.onclick = () => { const [, g, v] = VOCI[Number(b.dataset.r)]; ripristina(v, g); disegna(); });
  const rs = $("#pf-reset");
  if (rs) rs.onclick = async () => {
    const s = PREF_SCHEMA.find((x) => x.id === rs.dataset.s);
    const mod = VOCI.filter(([s2, g, v]) => s2 === s && modificata(v, g));
    if (!mod.length) return toast("Nessuna preferenza modificata in questa sezione");
    if (!(await confermaTema("Ripristina predefiniti", `Sezione <b>${esc(s.t)}</b>: ${mod.length} preferenze tornano ai valori predefiniti.`, "Ripristina", true))) return;
    mod.forEach(([, g, v]) => ripristina(v, g));
    disegna(); toast("Predefiniti ripristinati");
  };
}

(async function init() {
  $("#nav").innerHTML = nav("/preferenze");
  if (!PREF) { $("#contenuto").innerHTML = `<div class="empty">Server da riavviare: la versione in esecuzione non gestisce le preferenze.</div>`; return; }
  try { PF.imp = (await api("/api/impostazioni")).valori || {}; } catch { /* restano i predefiniti */ }
  try { await Tasti.carica(); } catch { /* layout predefinito */ }
  try { PF.agg = await api("/api/aggiornamenti/stato"); } catch { PF.agg = null; }
  PF.bk = await api("/api/backup").catch(() => null);
  if (!["aggiornamenti", "backup"].includes(PF.sez) && !PREF_SCHEMA.some((s) => s.id === PF.sez)) PF.sez = "generale";
  $("#cerca").oninput = (e) => { PF.cerca = e.target.value; disegna(); };
  addEventListener("hashchange", () => { const h = location.hash.slice(1); if (h === "aggiornamenti" || h === "backup" || PREF_SCHEMA.some((s) => s.id === h)) { PF.sez = h; PF.cerca = ""; $("#cerca").value = ""; disegna(); } });
  disegna();
})();
