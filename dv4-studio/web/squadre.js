"use strict";
/* Stagioni e squadre (manuale DV4 cap. 2.3): una stagione contiene squadre, combinazioni, chiamate e tabelle.
 * Le squadre hanno codice (3+ lettere, unico), nome, allenatori, colore e giocatori
 * (numero, cognome, nome, codice giocatore COG-NOM, ruolo, libero, capitano, straniero). */
$("#nav").innerHTML = nav("/squadre");
const T = { info: null, nome: null, st: null, sq: null, dirty: false };

function dirty(v = true) {
  T.dirty = v;
  $("#save-state").textContent = v ? "modifiche da salvare" : "salvato";
  $("#save-state").classList.toggle("dirty", v);
}
window.addEventListener("beforeunload", (e) => { if (T.dirty) { e.preventDefault(); e.returnValue = ""; } });

async function carica() {
  T.info = await api("/api/stagioni");
  const box = $("#stagioni");
  box.innerHTML = T.info.stagioni.map((n) => `<div class="item ${n === T.nome ? "on" : ""}" data-n="${esc(n)}">${esc(n)}</div>`).join("") ||
    `<div class="empty">Nessuna stagione.<br>Creazione di una nuova stagione o importazione da DataVolley 4.</div>`;
  $$(".item", box).forEach((el) => el.onclick = () => apri(el.dataset.n));
  const want = T.nome || store.get("stagione", null);
  if (want && T.info.stagioni.includes(want) && !T.st) apri(want);
}
async function apri(nome) {
  if (T.dirty && !(await confermaTema("Modifiche non salvate", "Le modifiche non salvate della stagione andranno perse.", "Continua senza salvare", true))) return;
  T.nome = nome; store.set("stagione", nome);
  T.st = await api("/api/stagione?nome=" + encodeURIComponent(nome));
  T.sq = null; dirty(false);
  $$("#stagioni .item").forEach((el) => el.classList.toggle("on", el.dataset.n === nome));
  elencoSquadre();
  editorStagione();
}
function elencoSquadre() {
  const sq = Object.values(T.st.squadre).sort((a, b) => a.nome.localeCompare(b.nome));
  $("#n-squadre").textContent = sq.length;
  $("#squadre").innerHTML = sq.map((t) => `<div class="item ${t.codice === T.sq ? "on" : ""}" data-c="${esc(t.codice)}">
    <span class="pill">${esc(t.codice)}</span> ${esc(t.nome)}<span class="sub">${t.giocatori.length}</span></div>`).join("") ||
    `<div class="empty">Nessuna squadra.</div>`;
  $$("#squadre .item").forEach((el) => el.onclick = () => { T.sq = el.dataset.c; elencoSquadre(); editorSquadra(); });
}
function editorStagione() {
  const st = T.st;
  $("#editor").innerHTML = `<h2>${esc(st.nome)}</h2>
    <p class="lead">${Object.keys(st.squadre).length} squadre · ${st.combinazioni.length} combinazioni d'attacco · ${st.chiamate.length} chiamate del palleggiatore${st.origine ? ` · importata da <span class="pill">${esc(st.origine)}</span>` : ""}</p>
    <div class="form">
      <label>Nome della stagione<input type="text" id="st-nome" value="${esc(st.nome)}"></label>
      <label>Tipo di colpo predefinito<select id="st-tipo">${Object.entries(T.info.tipi).map(([k, v]) => `<option value="${k}" ${k === (st.opzioni?.tipo_default || "H") ? "selected" : ""}>${k} · ${v}</option>`).join("")}</select></label>
    </div>
    <p class="lead">Selezionare una squadra al centro per visualizzare e modificare i giocatori. Le combinazioni d'attacco e le chiamate si modificano nella pagina <a href="/combinazioni" style="color:var(--accent)">Combinazioni e chiamate</a>.</p>`;
  $("#st-nome").oninput = (e) => { st.nome = e.target.value.trim() || T.nome; dirty(); };
  $("#st-tipo").onchange = (e) => { st.opzioni = { ...(st.opzioni || {}), tipo_default: e.target.value }; dirty(); };
}
function codiceGiocatore(g) {
  const c = (s) => (s || "").normalize("NFD").replace(/[^A-Za-z]/g, "").slice(0, 3).toUpperCase();
  return c(g.cognome) && c(g.nome) ? `${c(g.cognome)}-${c(g.nome)}` : "";
}
function editorSquadra() {
  const t = T.st.squadre[T.sq];
  if (!t) return editorStagione();
  const ruoli = T.info.ruoli;
  $("#editor").innerHTML = `<h2>${esc(t.nome)}</h2>
    <p class="lead">Squadra della stagione ${esc(T.st.nome)}. Il codice squadra deve essere unico; il codice giocatore (COG-NOM) serve a riconoscere lo stesso atleta in partite diverse anche se cambia numero.</p>
    <div class="form">
      <label>Codice squadra<input type="text" id="t-codice" value="${esc(t.codice)}" maxlength="8"></label>
      <label>Nome<input type="text" id="t-nome" value="${esc(t.nome)}"></label>
      <label>Allenatore<input type="text" id="t-all" value="${esc(t.allenatore)}"></label>
      <label>Assistente<input type="text" id="t-ass" value="${esc(t.assistente)}"></label>
      <label>Colore maglia<input type="color" id="t-col" value="${tcolorHex(t.colore ?? 32896)}"></label>
    </div>
    <table class="grid"><thead><tr><th>N.</th><th>Cognome</th><th>Nome</th><th>Codice</th><th>Ruolo</th><th title="Libero">L</th><th title="Capitano">C</th><th title="Straniero">Str.</th><th></th></tr></thead>
    <tbody id="righe"></tbody></table>
    <div class="row-actions">
      <button id="g-add">+ Giocatore</button>
      <div class="grow"></div>
      <button id="t-sq" title="Salva questa squadra in un file .sq, da importare in DataVolley 4">Esporta .sq</button>
      <button id="t-dup" title="Copia della squadra nella stessa stagione, con un altro codice">Clona squadra…</button>
      <button id="t-del" class="ghost" style="color:var(--bad)">Elimina squadra</button>
    </div>`;
  const tb = $("#righe");
  const draw = () => {
    t.giocatori.sort((a, b) => (a.numero ?? 999) - (b.numero ?? 999));
    tb.innerHTML = t.giocatori.map((g, i) => `<tr data-i="${i}">
      <td class="n"><input type="number" min="0" max="99" data-k="numero" value="${g.numero ?? ""}"></td>
      <td><input type="text" data-k="cognome" value="${esc(g.cognome)}"></td>
      <td><input type="text" data-k="nome" value="${esc(g.nome)}"></td>
      <td class="c"><input type="text" data-k="codice" value="${esc(g.codice)}"></td>
      <td class="r"><select data-k="ruolo">${Object.entries(ruoli).map(([k, v]) => `<option value="${k}" ${String(g.ruolo || 0) === k ? "selected" : ""}>${v}</option>`).join("")}</select></td>
      <td class="k"><input type="checkbox" data-k="libero" ${g.libero ? "checked" : ""}></td>
      <td class="k"><input type="checkbox" data-k="capitano" ${g.capitano ? "checked" : ""}></td>
      <td class="k"><input type="checkbox" data-k="straniero" ${g.straniero ? "checked" : ""}></td>
      <td class="k"><button class="ghost icon" data-del="${i}" title="Rimuovi">✕</button></td></tr>`).join("");
    $$("input, select", tb).forEach((el) => el.onchange = () => {
      const g = t.giocatori[Number(el.closest("tr").dataset.i)], k = el.dataset.k;
      g[k] = el.type === "checkbox" ? el.checked : k === "numero" || k === "ruolo" ? Number(el.value) : el.value.trim();
      if (k === "ruolo" && g.ruolo === 1) g.libero = true;
      if ((k === "cognome" || k === "nome") && (!g.codice || g._auto)) { g.codice = codiceGiocatore(g); g._auto = true; }
      dirty(); if (k === "numero" || k === "ruolo" || k === "cognome" || k === "nome") draw();
    });
    $$("[data-del]", tb).forEach((b) => b.onclick = () => { t.giocatori.splice(Number(b.dataset.del), 1); dirty(); draw(); });
  };
  draw();
  $("#g-add").onclick = () => { t.giocatori.push({ numero: null, cognome: "", nome: "", codice: "", ruolo: 0, libero: false, _auto: true }); dirty(); draw(); $$("#righe tr").pop().querySelector("input").focus(); };
  const bind = (id, k, f = (v) => v) => $(id).onchange = (e) => { t[k] = f(e.target.value.trim()); dirty(); if (k === "nome") elencoSquadre(); };
  bind("#t-nome", "nome"); bind("#t-all", "allenatore"); bind("#t-ass", "assistente");
  $("#t-col").onchange = (e) => { t.colore = toTcolor(e.target.value); dirty(); };
  $("#t-codice").onchange = (e) => {
    const nuovo = e.target.value.trim().toUpperCase();
    if (!nuovo || (nuovo !== t.codice && T.st.squadre[nuovo])) { toast("Codice vuoto o già in uso per un'altra squadra", true); e.target.value = t.codice; return; }
    delete T.st.squadre[t.codice]; t.codice = nuovo; T.st.squadre[nuovo] = t; T.sq = nuovo; dirty(); elencoSquadre();
  };
  $("#t-del").onclick = async () => { if (await confermaTema("Elimina la squadra", `${esc(t.nome)} viene rimossa dalla stagione (effettivo dopo «Salva stagione»).`, "Elimina", true)) { delete T.st.squadre[t.codice]; T.sq = null; dirty(); elencoSquadre(); editorStagione(); } };
  $("#t-sq").onclick = () => esportaSq([t.codice]);
  $("#t-dup").onclick = () => clonaSquadra(t);
}

const spunta = (id, testo, on, nota = "") => `<label style="display:flex;gap:10px;align-items:flex-start;margin:6px 0">
  <input type="checkbox" id="${id}" ${on ? "checked" : ""} style="margin-top:3px"><span>${testo}${nota ? `<br><span class="small">${nota}</span>` : ""}</span></label>`;
/* copia di una squadra nella stessa stagione: codice nuovo (unico), nome, giocatori facoltativi */
function clonaSquadra(t) {
  const k = [..."BCDEFGHIJKLMNOPQRSTUVWXYZ"].map((x) => t.codice + x).find((c) => !T.st.squadre[c]) || "";
  dialog(`<h2>Clona squadra</h2>
    <p class="note">Copia di <b>${esc(t.nome)}</b> (${esc(t.codice)}) nella stagione ${esc(T.st.nome)}.</p>
    <div class="form" style="grid-template-columns:1fr 2fr">
      <label>Codice squadra<input type="text" id="cl-cod" maxlength="8" value="${esc(k)}"></label>
      <label>Nome<input type="text" id="cl-nome" value="${esc(t.nome + " (copia)")}"></label></div>
    ${spunta("cl-gioc", `Copia i giocatori (${t.giocatori.length})`, true, "Numeri, nomi, codici giocatore e ruoli.")}
    ${spunta("cl-staff", "Copia allenatore, assistente e colore maglia", true)}
    <div class="row-actions"><div class="grow"></div><button id="cl-no">Annulla</button><button class="primary" id="cl-ok">Clona</button></div>`);
  const ok = () => {
    const c = $("#cl-cod").value.trim().toUpperCase(), nome = $("#cl-nome").value.trim();
    if (!c) return toast("Codice squadra obbligatorio", true);
    if (T.st.squadre[c]) return toast(`Il codice ${c} è già in uso per ${T.st.squadre[c].nome}`, true);
    if (!nome) return toast("Nome obbligatorio", true);
    const nuova = JSON.parse(JSON.stringify({ ...t, codice: c, nome }));
    if (!$("#cl-gioc").checked) nuova.giocatori = [];
    if (!$("#cl-staff").checked) Object.assign(nuova, { allenatore: "", assistente: "", colore: 32896 });
    T.st.squadre[c] = nuova; T.sq = c; chiudiDialog(); dirty(); elencoSquadre(); editorSquadra();
    toast(`Creata ${c} · ${nome}. Salvare la stagione per confermare`);
  };
  $("#cl-ok").onclick = ok;
  $("#cl-no").onclick = chiudiDialog;
  $$("#dlg input[type=text]").forEach((el) => el.onkeydown = (e) => { if (e.key === "Enter") ok(); if (e.key === "Escape") chiudiDialog(); });
  $("#cl-cod").focus(); $("#cl-cod").select();
}
/* copia di tutta la stagione con un altro nome (si fa sul server, dalla stagione salvata) */
function clonaStagione() {
  if (!T.st) return toast("Nessuna stagione selezionata", true);
  if (T.dirty) return toast("Modifiche non salvate: salvare prima di procedere", true);
  const da = T.nome;
  dialog(`<h2>Clona stagione</h2>
    <p class="note">Nuova stagione copiata da <b>${esc(da)}</b>. La stagione di partenza non cambia.</p>
    <div class="form" style="grid-template-columns:1fr"><label>Nome della nuova stagione<input type="text" id="cs-nome" value="${esc(da + " (copia)")}"></label></div>
    ${spunta("cs-tab", "Combinazioni d'attacco, chiamate e tabelle", true, `${T.st.combinazioni.length} combinazioni · ${T.st.chiamate.length} chiamate · sempre copiate`)}
    ${spunta("cs-sq", `Squadre e giocatori (${Object.keys(T.st.squadre).length})`, true)}
    ${spunta("cs-salv", "Analisi e montaggi salvati", true, "I modelli non dipendono dalle partite: valgono anche nella nuova stagione.")}
    ${spunta("cs-part", "Partite", false, "Tutti i .dvw della cartella scout con le sottocartelle, comprese le versioni sync e le revisioni. I video non vengono copiati: le partite restano collegate agli stessi file.")}
    <div class="row-actions"><div class="grow"></div><button id="cs-no">Annulla</button><button class="primary" id="cs-ok">Clona</button></div>`);
  $("#cs-tab").disabled = true;
  const ok = async () => {
    const nome = $("#cs-nome").value.trim();
    if (!nome) return toast("Nome obbligatorio", true);
    if (T.info.stagioni.includes(nome)) return toast("Esiste già una stagione con questo nome", true);
    try {
      const r = await api("/api/stagioni/clona", { da, nome, squadre: $("#cs-sq").checked, salvati: $("#cs-salv").checked, partite: $("#cs-part").checked });
      chiudiDialog(); T.st = null; T.nome = r.nome; await carica(); apri(r.nome);
      toast(`Creata ${r.nome}: ${r.squadre} squadre${$("#cs-part").checked ? ` · ${r.file} file .dvw` : ""}`);
    } catch (e) { toast(e.message, true); }
  };
  $("#cs-ok").onclick = ok;
  $("#cs-no").onclick = chiudiDialog;
  $("#cs-nome").onkeydown = (e) => { if (e.key === "Enter") ok(); if (e.key === "Escape") chiudiDialog(); };
  $("#cs-nome").focus(); $("#cs-nome").select();
}
$("#st-clona").onclick = clonaStagione;
/* eliminazione della stagione con tutti i file: si scrive il nome per confermare; la cartella va nel Cestino */
async function eliminaStagione() {
  if (!T.st) return toast("Nessuna stagione selezionata", true);
  const nome = T.nome;
  let c;
  try { c = await api("/api/stagioni/elimina", { nome }); } catch (e) { return toast(e.message, true); }
  dialog(`<h2>Elimina stagione</h2>
    <p class="note">Viene eliminata la stagione <b>${esc(nome)}</b> con tutti i suoi file:
      ${c.dvw === 1 ? "1 partita" : c.dvw + " file .dvw"} (sottocartelle e cestino compresi), squadre, combinazioni e chiamate,
      analisi e montaggi salvati · ${c.file} file in tutto.</p>
    <p class="note">La cartella viene spostata nel <b>Cestino di Windows</b>, da cui si può ripristinare.
      I video collegati alle partite sono fuori dalla stagione e non vengono toccati.</p>
    <div class="form" style="grid-template-columns:1fr"><label>Conferma: nome della stagione<input type="text" id="el-nome" autocomplete="off" placeholder="${esc(nome)}"></label></div>
    <div class="row-actions"><div class="grow"></div><button id="el-no">Annulla</button><button class="primary pericolo" id="el-ok" disabled>Elimina la stagione</button></div>`);
  $("#el-nome").oninput = () => { $("#el-ok").disabled = $("#el-nome").value.trim() !== nome; };
  $("#el-no").onclick = chiudiDialog;
  $("#el-ok").onclick = async () => {
    try {
      await api("/api/stagioni/elimina", { nome, conferma: $("#el-nome").value.trim() });
      chiudiDialog(); T.dirty = false; T.st = null; T.sq = null; T.nome = null;
      if (store.get("stagione", null) === nome) store.set("stagione", null);
      $("#squadre").innerHTML = ""; $("#n-squadre").textContent = "";
      $("#editor").innerHTML = `<div class="empty">Nessuna stagione selezionata.</div>`;
      await carica();
      toast(`Stagione ${nome} spostata nel Cestino`);
    } catch (e) { toast(e.message, true); }
  };
  $("#el-nome").onkeydown = (e) => { if (e.key === "Enter" && !$("#el-ok").disabled) $("#el-ok").click(); if (e.key === "Escape") chiudiDialog(); };
  $("#el-nome").focus();
}
$("#st-elimina").onclick = () => {
  if (T.dirty) return toast("Salvare o annullare prima le modifiche", true);
  eliminaStagione();
};

$("#btn-save").onclick = async () => {
  if (!T.st) return;
  for (const t of Object.values(T.st.squadre)) {
    const nums = t.giocatori.map((g) => g.numero).filter((n) => n !== null && n !== undefined);
    if (new Set(nums).size !== nums.length) return toast(`${t.nome}: due giocatori con lo stesso numero`, true);
    const cod = t.giocatori.map((g) => g.codice).filter(Boolean);
    if (new Set(cod).size !== cod.length) return toast(`${t.nome}: due giocatori con lo stesso codice`, true);
    t.giocatori.forEach((g) => delete g._auto);
  }
  try {
    await api("/api/stagione", { stagione: T.st, vecchio_nome: T.nome });
    const rinominata = T.st.nome !== T.nome;
    T.nome = T.st.nome; store.set("stagione", T.nome); dirty(false);
    toast("Stagione salvata");
    if (rinominata) { T.st = null; carica(); }
  } catch (e) { toast("Salvataggio non riuscito: " + e.message, true); }
};
$("#st-nuova").onclick = async () => {
  const n = await Salvati.chiediNome("Nuova stagione", "", "Nome della nuova stagione (es. Serie B 2026/27).", "Crea");
  if (!n) return;
  try { await api("/api/stagioni/nuova", { nome: n }); T.st = null; T.nome = n; await carica(); apri(n); toast("Stagione creata con le tabelle predefinite"); }
  catch (e) { toast(e.message, true); }
};
$("#st-importa").onclick = () => {
  const dv = T.info.dv4;
  if (!dv.length) return toast("Season di DataVolley 4 non trovate in C:\\Data Project\\Data Volley 4\\Seasons", true);
  $("#dlg-card").innerHTML = `<h2>Importa da DataVolley 4</h2>
    <p class="note">Copia squadre e giocatori, combinazioni d'attacco, chiamate del palleggiatore e tabelle. La Season di DV4 resta invariata.</p>
    <div class="form" style="grid-template-columns:1fr"><label>Season di DV4<select id="dv-sel">${dv.map((n) => `<option>${esc(n)}</option>`).join("")}</select></label>
    <label>Nome in SpikeLabs<input type="text" id="dv-nome"></label></div>
    <div class="row-actions"><div class="grow"></div><button onclick="$('#dlg').classList.add('hidden')">Annulla</button><button class="primary" id="dv-ok">Importa</button></div>`;
  $("#dv-nome").value = $("#dv-sel").value;
  $("#dv-sel").onchange = () => { $("#dv-nome").value = $("#dv-sel").value; };
  $("#dlg").classList.remove("hidden");
  $("#dv-ok").onclick = async () => {
    const nome = $("#dv-nome").value.trim();
    // dentro la finestra: conferma con una seconda pressione
    if (T.info.stagioni.includes(nome) && $("#dv-ok").dataset.ok !== nome) {
      $("#dv-ok").dataset.ok = nome; $("#dv-ok").textContent = "Sovrascrivi";
      return toast(`Esiste già «${nome}» in SpikeLabs: usare «Sovrascrivi» per sostituirla`, true);
    }
    try {
      const r = await api("/api/stagioni/importa", { dv4: $("#dv-sel").value, nome });
      $("#dlg").classList.add("hidden"); T.st = null; T.dirty = false; T.nome = r.nome; await carica(); apri(r.nome);
      toast(`Importata: ${r.squadre} squadre`);
    } catch (e) { toast(e.message, true); }
  };
};
$("#sq-nuova").onclick = async () => {
  if (!T.st) return toast("Nessuna stagione selezionata", true);
  const c = await Salvati.chiediNome("Nuova squadra", "", "Codice della squadra (3 lettere, es. AQU).", "Crea");
  if (!c) return;
  const k = c.toUpperCase();
  if (T.st.squadre[k]) return toast("Codice già in uso", true);
  T.st.squadre[k] = { codice: k, nome: "Nuova squadra", allenatore: "", assistente: "", colore: 32896, giocatori: [] };
  T.sq = k; dirty(); elencoSquadre(); editorSquadra(); $("#t-nome").select();
};
$("#sq-dvw").onclick = async () => {
  if (!T.st) return toast("Nessuna stagione selezionata", true);
  if (T.dirty) return toast("Modifiche non salvate: salvare prima di procedere", true);
  const { path } = await api("/api/scegli", { tipo: "dvw" });
  if (!path) return;
  const r = await squadreDvwNellaStagione(T.nome, path);
  if (r) { T.st = await api("/api/stagione?nome=" + encodeURIComponent(T.nome)); elencoSquadre(); }
};
/* file squadra di DataVolley (.sq): si esportano una o tutte le squadre (un file per squadra, nome = codice)
 * e si importano con la stessa finestra delle squadre di un .dvw (nuova / aggiungi i giocatori che mancano /
 * sostituisci / lascia stare) */
async function esportaSq(codici) {
  if (!T.st) return toast("Nessuna stagione selezionata", true);
  if (T.dirty) return toast("Modifiche non salvate: salvare prima di procedere", true);
  if (!codici.length) return toast("Nessuna squadra nella stagione", true);
  const { path } = await api("/api/scegli", { tipo: "cartella" });
  if (!path) return;
  try {
    const r = await api("/api/stagione/esporta-sq", { nome: T.nome, codici, cartella: path });
    toast(r.file.length === 1 ? "Salvata " + r.file[0] : `Salvate ${r.file.length} squadre in ${path}`);
  } catch (e) { toast(e.message, true); }
}
$("#sq-esp").onclick = () => esportaSq(Object.keys((T.st || {}).squadre || {}));
$("#sq-sq").onclick = async () => {
  if (!T.st) return toast("Nessuna stagione selezionata", true);
  if (T.dirty) return toast("Modifiche non salvate: salvare prima di procedere", true);
  const { path } = await api("/api/scegli", { tipo: "sq-multi" });
  const files = Array.isArray(path) ? path : path ? [path] : [];
  for (const f of files) {                      // un file alla volta, ognuno con la sua finestra
    const r = await squadreDvwNellaStagione(T.nome, f);
    if (r) { T.st = await api("/api/stagione?nome=" + encodeURIComponent(T.nome)); elencoSquadre(); }
  }
};
document.addEventListener("keydown", (e) => { if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") { e.preventDefault(); $("#btn-save").click(); } });
carica().catch((e) => toast(e.message, true));
