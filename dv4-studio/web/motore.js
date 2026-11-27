/* Analisi video e modello (richiesta dell'utente 2026-11-11: "DV4 Sync dentro SpikeLabs, proprio come interfaccia").
 * Tutte le partite del motore (dati/partite.json), sia delle stagioni sia di addestramento: calibrazione (pagina
 * /calibrazione), analisi (giocatori, palla, movimento), sincronizzazione, ruolo nell'addestramento e il modello
 * (partite, attacchi, Riaddestra, versioni precedenti). Prima era l'app Tk dv4-vision-tracker/app.py. */
const M = { d: null, sel: null, filtro: "tutte", cerca: "", timer: null };
const fmtN = (x, k = 2) => (x == null ? "—" : Number(x).toFixed(k).replace(".", ","));
const nome = (p) => (p || "").split(/[\\/]/).pop();
const lavora = (x) => x.passi.some((p) => p.stato === "incorso") || (x.lavoro && x.lavoro.stato === "in corso");

function riassunto(x) {
  if (!x.dvw_ok) return ["ko", "Scout non trovato"];
  if (!x.video_ok) return x.analizzata ? ["ok", "Pronta · video non su questo PC"] : ["ko", "Video non trovato"];
  if (x.passi.some((p) => p.stato === "errore")) return ["ko", "Errore nell'analisi"];
  if (lavora(x)) {
    const c = x.passi.filter((p) => p.stato === "incorso");
    return ["acc", c.length ? `Analisi in corso ${Math.min(...c.map((p) => p.pct))}%` : "Sincronizzazione in corso"];
  }
  if (!x.calibrazione.fatta) return ["warn", "Calibrazione richiesta"];
  if (!x.analizzata) return ["warn", "Analisi da eseguire"];
  if (x.posto === "stagione" && !x.sync) return ["acc", "Sincronizzazione da eseguire"];
  return ["ok", "Pronta"];
}

async function carica() {
  clearTimeout(M.timer);
  try { M.d = await api("/api/motore/elenco"); } catch (e) { toast(e.message, true); return; }
  if (!M.sel || !M.d.partite.some((x) => x.chiave === M.sel)) M.sel = (M.d.partite[0] || {}).chiave || null;
  disegnaModello(); disegnaElenco(); disegnaDettaglio();
  const job = M.d.modello.lavoro && M.d.modello.lavoro.stato === "in corso";
  M.timer = setTimeout(carica, M.d.partite.some(lavora) || job ? 3000 : 12000);
}

/* ------------------------------------------------------------------ modello */
function disegnaModello() {
  const m = M.d.modello, job = m.lavoro && m.lavoro.stato === "in corso" ? m.lavoro : null;
  const pronte = M.d.partite.filter((x) => x.insegna && x.analizzata);
  const nuove = pronte.filter((x) => !m.partite.includes(x.chiave));
  const tolte = m.partite.filter((n) => !pronte.some((x) => x.chiave === n));
  const data = m.creato ? new Date(m.creato).toLocaleString("it-IT", { dateStyle: "short", timeStyle: "short" }) : "—";
  $("#modello").innerHTML = `<h3>Modello dei timecode</h3>
    ${job ? `<div class="bar"><i style="width:${job.avanzamento || 0}%"></i></div><p>${esc(job.messaggio || "")}</p>`
      : `<p>Addestrato su ${m.partite.length} partite (${m.attacchi ?? "?"} attacchi) · ${data}<br>
        Partite di addestramento pronte: ${pronte.length}${nuove.length ? ` · <b style="color:var(--warn)">${nuove.length} non ancora nel modello</b>` : ""}${tolte.length ? ` · ${tolte.length} nel modello ma escluse` : ""}
        ${m.lavoro && m.lavoro.stato === "errore" ? `<br><span style="color:var(--bad)">Ultimo addestramento: errore · ${esc(m.lavoro.messaggio || "")}</span>` : ""}</p>`}
    <div class="row"><button id="b-riaddestra" class="${nuove.length || tolte.length ? "primary" : ""}" ${job || !pronte.length ? "disabled" : ""}>Riaddestra</button>
      <button id="b-versioni" ${m.versioni.length && !job ? "" : "disabled"}>Versioni precedenti (${m.versioni.length})</button></div>`;
  $("#b-riaddestra").onclick = async () => {
    if (!(await confermaTema("Riaddestra il modello", `Addestramento da capo su ${pronte.length} partite (alcuni minuti). Il modello attuale resta fra le versioni precedenti e si può ripristinare.`, "Riaddestra"))) return;
    try { await api("/api/modello/addestra", {}); toast("Riaddestramento avviato"); carica(); } catch (e) { toast(e.message, true); }
  };
  $("#b-versioni").onclick = versioni;
}
function versioni() {
  const v = M.d.modello.versioni;
  dialog(`<h2>Versioni precedenti del modello</h2><p class="note">Ripristinando una versione, il modello attuale viene conservato fra le versioni. Le sincronizzazioni già eseguite non cambiano.</p>
    <div class="mo-ver">${v.map((x) => `<div><span><b>${esc(x.versione.replace("_", " "))}</b> · ${x.partite} partite · ${x.attacchi ?? "?"} attacchi</span>
      <button data-v="${esc(x.versione)}">Ripristina</button></div>`).join("")}</div>
    <div class="row-actions"><div class="grow"></div><button id="v-chiudi">Chiudi</button></div>`);
  $("#v-chiudi").onclick = chiudiDialog;
  $$(".mo-ver button").forEach((b) => b.onclick = async () => {
    try { M.d = await api("/api/modello/ripristina", { versione: b.dataset.v }); chiudiDialog(); toast("Modello " + b.dataset.v + " ripristinato"); carica(); }
    catch (e) { toast(e.message, true); }
  });
}

/* ------------------------------------------------------------------ elenco */
function disegnaElenco() {
  const q = M.cerca.toLowerCase();
  const lista = M.d.partite.filter((x) => (M.filtro === "tutte" || x.posto === M.filtro)
    && (!q || (x.titolo + " " + x.descrizione + " " + nome(x.dvw) + " " + (x.stagione || "")).toLowerCase().includes(q)));
  const gruppi = [["stagione", "Partite delle stagioni"], ["addestramento", "Partite di addestramento"]];
  $("#elenco").innerHTML = gruppi.map(([g, t]) => {
    const l = lista.filter((x) => x.posto === g);
    if (!l.length) return "";
    return `<div class="mo-gr">${t} · ${l.length}</div>` + l.map((x) => {
      const [c, s] = riassunto(x);
      return `<div class="mo-it ${x.chiave === M.sel ? "on" : ""}" data-k="${esc(x.chiave)}"><b>${esc(x.titolo)}</b>
        <div class="s"><span class="${c}">${s}</span>${x.insegna ? `<span>· addestramento${x.nel_modello ? "" : " (non nel modello)"}</span>` : ""}${x.stagione ? `<span>· ${esc(x.stagione)}</span>` : ""}</div></div>`;
    }).join("");
  }).join("") || `<div class="empty">Nessuna partita</div>`;
  $$("#elenco .mo-it").forEach((d) => d.onclick = () => { M.sel = d.dataset.k; store.set("motore.sel", M.sel); disegnaElenco(); disegnaDettaglio(); });
}

/* ------------------------------------------------------------------ dettaglio */
async function azione(az, extra = {}) {
  try {
    M.d = await api("/api/motore/azione", { chiave: M.sel, azione: az, ...extra });
    if (!M.d.partite.some((x) => x.chiave === M.sel)) M.sel = (M.d.partite[0] || {}).chiave || null;
    disegnaModello(); disegnaElenco(); disegnaDettaglio(); return true; }
  catch (e) { toast(e.message, true); return false; }
}
function disegnaDettaglio() {
  const x = M.d.partite.find((y) => y.chiave === M.sel);
  const el = $("#dettaglio");
  if (!x) { el.innerHTML = `<div class="empty">Nessuna partita selezionata</div>`; return; }
  const cal = x.calibrazione;
  const torna = "/motore?chiave=" + encodeURIComponent(x.chiave);
  const urlCal = `/calibrazione?chiave=${encodeURIComponent(x.chiave)}&torna=${encodeURIComponent(torna)}`;
  const daFare = x.passi.some((p) => p.stato === "dafare" || p.stato === "errore");
  const job = x.lavoro && x.lavoro.tipo === "sincronizzazione" ? x.lavoro : x.lavoro && x.lavoro.tipo === "preparazione" ? x.lavoro : null;
  const syncCorso = job && job.stato === "in corso";
  const cc = x.cambio_campo === false ? "no" : "auto";
  const btv = x.battute === true ? "si" : x.battute === false ? "no" : "auto";
  const qb = x.quota_battute == null ? "" : `Ricezioni a più di 1 s dalla battuta: ${Math.round(x.quota_battute * 100)}%${btv === "auto" ? (x.quota_battute > 0.2 ? " · in automatico: ricerca di tutte le battute nel video" : " · in automatico: controllo di ogni battuta nel video") : ""}`;
  const passo = (p) => `<div class="mo-passo"><b>${esc(p.titolo)}</b>
    <div class="bar"><i style="width:${p.stato === "fatto" ? 100 : p.pct}%"></i></div>
    <span class="st ${{ fatto: "ok", errore: "ko", incorso: "acc" }[p.stato] || ""}">${p.stato === "fatto" ? "Eseguito" : p.stato === "incorso" ? esc(p.testo) : p.stato === "errore" ? "Errore: ripetere con Analizza" : p.stato === "bloccato" ? "Calibrazione richiesta" : "Non eseguito"}</span></div>`;
  el.innerHTML = `<h2>${esc(x.titolo)}</h2>
    <div class="mo-sub">${x.posto === "stagione" ? `Partita della stagione ${esc(x.stagione || "")}` : "Partita di addestramento"}${x.descrizione && !x.descrizione.includes(x.titolo) ? " · " + esc(x.descrizione) : ""}</div>
    <div class="mo-file">
      <span>Scout</span><span class="${x.dvw_ok ? "" : "ko"}">${esc(nome(x.dvw))}${x.dvw_ok ? "" : " · non trovato"}</span>
      ${x.verita ? `<span>Timecode validati</span><span>${esc(nome(x.verita))}</span>` : ""}
      <span>Video</span><span class="${x.video_ok ? "" : "ko"}">${esc(nome(x.video))}${x.video_ok ? "" : x.analizzata ? " · non trovato su questo PC (non necessario per l'addestramento: richiesto solo per ricalibrare o ripetere l'analisi)" : " · non trovato su questo PC"}</span>
      <span>Chiave</span><span>${esc(x.chiave)}</span>
    </div>
    <div class="mo-az">
      ${x.posto === "stagione" && x.dvw_ok ? `<button id="b-post">Apri nel Post-scout</button>` : ""}
      ${x.dvw_ok ? `<button id="b-cartella">Apri la cartella</button>` : ""}
      <div class="grow"></div><button id="b-rimuovi" class="pericolo">Rimuovi dall'elenco</button></div>

    <div class="mo-sez"><h3><span class="n ${cal.fatta ? "ok" : ""}">${cal.fatta ? "✓" : 1}</span>Calibrazione del campo</h3>
      <div class="mo-cal">${cal.fatta ? `<img src="/api/calibra/anteprima?chiave=${encodeURIComponent(x.chiave)}&v=${cal.errore}" alt="Campo proiettato sul fotogramma" onerror="this.remove()">` : ""}
        <div class="t">${cal.fatta ? `<p><b style="color:var(--ok)">Eseguita</b> · errore medio ${fmtN(cal.errore)} px${cal.errore >= 1.5 ? ` <span style="color:var(--warn)">(oltre la soglia di 1,5 px)</span>` : ""}</p><p class="mo-nota">Le linee azzurre devono coincidere con le righe del campo.</p>`
          : `<p>Punti sulle linee del campo nel video: operazione manuale, una volta per video (1-2 minuti).</p>`}
          <button id="b-cal" class="${cal.fatta ? "" : "primary"}" ${x.video_ok ? "" : "disabled"}>${cal.fatta ? "Ricalibra" : "Calibra il campo"}</button></div></div></div>

    <div class="mo-sez"><h3><span class="n ${x.analizzata ? "ok" : ""}">${x.analizzata ? "✓" : 2}</span>Analisi del video</h3>
      <div class="mo-passi">${x.passi.map(passo).join("")}</div>
      <div class="mo-az"><span class="small">Cambio di campo</span><div class="seg" id="cc">
        <button data-v="auto" class="${cc === "auto" ? "on" : ""}" title="Cambio campo a ogni set e all'8° punto del 5° set">Regolamentare</button>
        <button data-v="no" class="${cc === "no" ? "on" : ""}" title="Le squadre non cambiano campo (amichevole)">Nessuno</button></div>
        <div class="grow"></div><button id="b-analizza" class="primary" ${daFare && x.video_ok ? "" : "disabled"}>${daFare ? "Analizza" : "Analisi completa"}</button></div>
      <p class="mo-nota">Giocatori e palla partono subito; il movimento richiede la calibrazione. Le analisi proseguono anche a SpikeLabs chiuso.</p></div>

    <div class="mo-sez"><h3><span class="n ${x.sync && !syncCorso ? "ok" : ""}">${x.sync && !syncCorso ? "✓" : 3}</span>Sincronizzazione dei timecode</h3>
      ${syncCorso ? `<div class="bar"><i style="width:${job.avanzamento || 0}%"></i></div><p class="mo-nota">${esc(job.messaggio || "")}</p>`
        : job && job.stato === "errore" ? `<p class="mo-nota" style="color:var(--bad)">Errore: ${esc(job.messaggio || "")}</p>` : ""}
      <p class="mo-nota">${x.sync ? `File sync: ${esc(nome(x.sync))}. La rigenerazione conserva i timecode validati o corretti manualmente.`
        : x.posto === "addestramento" ? "Non necessaria per l'addestramento: i timecode dello scout sono già validati." : "Timecode di attacchi e free ball stimati dal modello in <i>&lt;nome&gt; - sync.dvw</i>, accanto allo scout. Lo scout non viene modificato."}</p>
      <div class="mo-az"><span class="small">Timecode battute</span><div class="seg" id="bt">
        <button data-v="auto" class="${btv === "auto" ? "on" : ""}" title="Ogni battuta dello scout controllata nel video: spostate solo le battute con il colpo rilevato con sicurezza in un altro punto; con poche battute visibili nel punto scritto, ricerca di tutte le battute nel video">Automatico</button>
        <button data-v="no" class="${btv === "no" ? "on" : ""}" title="Timecode di battuta e ricezione dello scout invariati">Da scout</button>
        <button data-v="si" class="${btv === "si" ? "on" : ""}" title="Tutte le battute ricercate nel video: S e R prendono il timecode del colpo rilevato">Ricerca nel video</button></div>
        <span class="small">${qb}</span></div>
      <div class="mo-az"><div class="grow"></div><button id="b-sync" ${x.analizzata && !syncCorso ? "" : "disabled"}>${x.sync ? "Rigenera" : "Sincronizza"}</button></div></div>

    <div class="mo-sez"><h3><span class="n ${x.insegna ? "ok" : ""}">${x.insegna ? "✓" : 4}</span>Addestramento</h3>
      <div class="mo-az" style="margin-top:0"><div class="seg" id="ins">
        <button data-v="includi" class="${x.insegna ? "on" : ""}">Includi la partita</button><button data-v="escludi" class="${x.insegna ? "" : "on"}">Escludi</button></div>
        <span class="small">${x.insegna ? (x.nel_modello ? "Nel modello attuale" : "Non ancora nel modello: Riaddestra") : x.nel_modello ? "Esclusa, ma presente nel modello attuale fino al prossimo addestramento" : ""}</span></div>
      ${x.insegna ? `<div class="mo-az"><span class="small">Set con timecode validati</span><div class="mo-set" id="setv">
          ${[1, 2, 3, 4, 5].map((s) => `<button data-s="${s}" class="${x.set_veri.includes(s) ? "on" : ""}">${s}</button>`).join("")}</div></div>
        <p class="mo-nota">Timecode di riferimento: ${x.verita ? "file corretto del Post-scout" : "scout"}${x.squadre_verita && x.squadre_verita.length === 1 ? ` · solo la squadra ${x.squadre_verita === "*" ? "di casa" : "ospite"}` : ""}${x.scambi_verita ? ` · ${x.scambi_verita} scambi validati` : ""}. ${x.analizzata ? "" : "Per l'addestramento servono calibrazione e analisi del video."}</p>`
        : `<p class="mo-nota">Includere solo partite con i timecode degli attacchi validati (scout sincronizzato a mano o Post-scout completato).</p>`}</div>`;

  $("#b-cal").onclick = () => { location.href = urlCal; };
  $("#b-analizza").onclick = () => azione("analizza").then((ok) => ok && toast("Analisi avviata"));
  $("#b-sync").onclick = () => azione("sincronizza").then((ok) => ok && toast("Sincronizzazione avviata"));
  $$("#cc button").forEach((b) => b.onclick = () => azione("cambio_campo", { valore: b.dataset.v === "no" ? false : null }));
  $$("#ins button").forEach((b) => b.onclick = () => azione(b.dataset.v));
  $$("#bt button").forEach((b) => b.onclick = () => azione("battute", { valore: { si: true, no: false, auto: null }[b.dataset.v] }));
  $$("#setv button").forEach((b) => b.onclick = () => {
    const s = new Set(x.set_veri); const n = Number(b.dataset.s);
    s.has(n) ? s.delete(n) : s.add(n);
    azione("set_veri", { set: [...s] });
  });
  const bp = $("#b-post"); if (bp) bp.onclick = () => { location.href = "/correzione?path=" + encodeURIComponent(x.dvw); };
  const bc = $("#b-cartella"); if (bc) bc.onclick = () => api("/api/apri-cartella", { path: x.dvw }).catch((e) => toast(e.message, true));
  $("#b-rimuovi").onclick = async () => {
    if (!(await confermaTema("Rimuovi dall'elenco", `«${esc(x.titolo)}» esce dall'elenco del motore${x.insegna ? " e dal prossimo addestramento" : ""}. Scout, video, calibrazione e analisi restano sul disco.`, "Rimuovi", true))) return;
    if (await azione("rimuovi")) toast("Partita rimossa dall'elenco");
  };
}

/* ------------------------------------------------------------------ aggiungi partita di addestramento */
function aggiungi() {
  const A = { dvw: "", video: "", ruolo: "insegna", cc: null };
  const draw = (info) => {
    dialog(`<h2>Partita di addestramento</h2><div class="mo-agg">
      <p class="note">Scout con i timecode degli attacchi validati e video della partita. Lo scout viene copiato fra i file di addestramento; il video resta nella sua cartella.</p>
      <div class="f"><b style="width:60px">Scout</b><span>${esc(A.dvw) || "—"}</span><button id="a-dvw">Seleziona…</button></div>
      ${info ? `<p class="small">${info.errore ? `<span style="color:var(--bad)">${esc(info.errore)}</span>` : `${esc(info.squadre.join(" – "))} · ${info.set.length} set · ${info.scambi} scambi · ${info.attacchi} attacchi · timecode su ${info.timecode} di ${info.codici} codici`}</p>` : ""}
      <div class="f"><b style="width:60px">Video</b><span>${esc(A.video) || "—"}</span><button id="a-video">Seleziona…</button></div>
      <label><input type="radio" name="ruolo" value="insegna" ${A.ruolo === "insegna" ? "checked" : ""}><span><b>Timecode validati</b><br><span class="small">La partita entra nell'addestramento del modello</span></span></label>
      <label><input type="radio" name="ruolo" value="sync" ${A.ruolo === "sync" ? "checked" : ""}><span><b>Da sincronizzare</b><br><span class="small">Il modello stima i timecode in un file sync accanto alla copia</span></span></label>
      <div class="f"><b>Cambio di campo</b><div class="seg" id="a-cc"><button data-v="auto" class="${A.cc === false ? "" : "on"}">Regolamentare</button><button data-v="no" class="${A.cc === false ? "on" : ""}">Nessuno</button></div></div>
      </div><div class="row-actions"><div class="grow"></div><button id="a-annulla">Annulla</button><button id="a-ok" class="primary" ${A.dvw && A.video && !(info && info.errore) ? "" : "disabled"}>Aggiungi</button></div>`);
    $("#a-annulla").onclick = chiudiDialog;
    $$("input[name=ruolo]").forEach((r) => r.onchange = () => { A.ruolo = r.value; });
    $$("#a-cc button").forEach((b) => b.onclick = () => { A.cc = b.dataset.v === "no" ? false : null; draw(info); });
    $("#a-dvw").onclick = async () => {
      const { path } = await api("/api/scegli", { tipo: "dvw" });
      if (!path) return;
      A.dvw = path;
      let inf;
      try { inf = await api("/api/motore/info-dvw?path=" + encodeURIComponent(path)); } catch (e) { inf = { errore: e.message }; }
      if (inf.video && !A.video) A.video = inf.video;
      draw(inf);
    };
    $("#a-video").onclick = async () => { const { path } = await api("/api/scegli", { tipo: "video" }); if (path) { A.video = path; draw(info); } };
    $("#a-ok").onclick = async () => {
      try {
        const r = await api("/api/motore/aggiungi", { dvw: A.dvw, video: A.video, ruolo: A.ruolo, cambio_campo: A.cc });
        chiudiDialog(); M.d = r; M.sel = r.chiave; M.filtro = "tutte";
        $$("#filtro button").forEach((b) => b.classList.toggle("on", b.dataset.f === "tutte"));
        disegnaModello(); disegnaElenco(); disegnaDettaglio(); toast("Partita aggiunta: calibrazione e analisi del video da eseguire");
      } catch (e) { toast(e.message, true); }
    };
  };
  draw(null);
}

/* ------------------------------------------------------------------ avvio */
(async () => {
  $("#nav").innerHTML = nav("/motore");
  const Q = new URLSearchParams(location.search);
  M.sel = Q.get("chiave") || store.get("motore.sel");
  const attiva = store.get("partita.attiva");
  await carica();
  if (!Q.get("chiave") && attiva) {
    const norm = (p) => (p || "").toLowerCase().replace(/\//g, "\\");
    const x = M.d.partite.find((y) => norm(y.dvw) === norm(attiva));
    if (x) { M.sel = x.chiave; disegnaElenco(); disegnaDettaglio(); }
  }
  const on = $("#elenco .mo-it.on"); if (on) on.scrollIntoView({ block: "center" });
  $$("#filtro button").forEach((b) => b.onclick = () => { M.filtro = b.dataset.f; $$("#filtro button").forEach((y) => y.classList.toggle("on", y === b)); disegnaElenco(); });
  $("#cerca").oninput = (e) => { M.cerca = e.target.value; disegnaElenco(); };
  $("#b-aggiungi").onclick = aggiungi;
})();
