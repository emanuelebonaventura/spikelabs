"use strict";
/* Analisi: un filtro comune (squadra, partite, fondamentale, fase, rotazione…) e i fogli
 * (tabella, zone, direzioni, coni, combinazioni, basi; cambio palla, palleggiatore, andamento in analisi-gioco.js), su una o più partite e anche su tutte le squadre.
 * Clic su una cella, una zona o un campetto: le azioni che la compongono, con il video. */
$("#nav").innerHTML = nav("/analisi");
const SKILL = { S: "Battuta", R: "Ricezione", E: "Alzata", A: "Attacco", B: "Muro", D: "Difesa", F: "Free ball" };
const TIPO = { H: "alta", M: "mezza", Q: "veloce", T: "tesa", U: "super", N: "fast", O: "altro" };
const EST = { H: "forte", P: "piazzato", T: "pallonetto" };
const VAL = ["#", "+", "!", "-", "/", "="];
const VAL_T = { "#": "#", "+": "+", "!": "!", "-": "−", "/": "/", "=": "=" };
const COL_VAL = { "#": "#7fd89a", "+": "#9f86ff", "!": "#ffcf70", "-": "#ffb870", "/": "#ff7a9a", "=": "#ff5b5b" };
const ROT = ["1", "6", "5", "4", "3", "2"];              // ordine delle rotazioni come si leggono in campo
const TUTTE = "__tutte__";
const A = { stagione: "", files: [], sel: new Set(), nomi: {}, partite: [], scelte: new Set(), dati: {}, azioni: [], vista: [], det: [], detI: -1, salvate: [] };
const F = { squadra: "", chi: new Set(["propria"]), skill: new Set(["A"]), fatt: new Set(), eval: new Set(), tipo: new Set(),
  est: new Set(), fase: new Set(), ric: new Set(), rot: new Set(), set: new Set(), pda: "", pa: "", giocatore: new Set(), combo: new Set() };
const SET_F = ["chi", "skill", "fatt", "eval", "tipo", "est", "fase", "ric", "rot", "set", "giocatore", "combo"];
const O_DEF = { foglio: "tabella", righe: "giocatore", poi: "", zona: "auto", zper: "", dper: "", dvis: "tutti", dmod: "traiettorie",
  cper: "combinazione", cord: "posto", bper: "", cMin: 10, cAlto: 25, cEtich: "np", cGioc: true, cFreccia: true,
  zval: ["colpi", "perc", "eff", "pf"], pchi: "giocatore", pfase: "ricezione", arighe: "giocatore", amis: "eff", ault: 3 };
// predefiniti dei coni dalle Preferenze (Analisi e Montaggi → Coni); le analisi salvate tengono i loro
for (const k of ["cMin", "cAlto", "cord", "cEtich", "cGioc", "cFreccia"]) O_DEF[k] = Pref.get("an." + k);
const O = JSON.parse(JSON.stringify(O_DEF));
const FOGLI = { tabella: "Tabella", zone: "Zone", direzioni: "Direzioni", coni: "Coni", combinazioni: "Combinazioni", basi: "Basi",
  cambio: "Cambio palla", palleggio: "Palleggiatore", andamento: "Andamento" };
const CUR = { id: null, nome: "", base: null };   // analisi aperta (id null = nuova, non salvata)
let ALIAS = {};                                 // nome nel file → nome scelto (squadre-alias.json)
const nomeSq = (n) => ALIAS[n] || n;
let EXP = null;                                 // i numeri del foglio per l'esportazione: {nome, righe}
const video = $("#video");

// ------------------------------------------------------------------ file scelti (passo 1)
/* Come in DataVolley: prima si scelgono i file della stagione (schermata iniziale, colonna "1 · Partite"),
 * poi l'analisi si applica a quelli. Ogni .dvw è una voce: scout e versione sync sono due file.
 * La scelta è la stessa dei Montaggi (FileStagione in comune.js). */
async function caricaFile() {
  await caricaPesi();
  A.files = await FileStagione.carica(A.stagione);
  const ok = new Set(A.files.map((f) => f.path));
  A.sel = new Set([...FileStagione.scelta(A.stagione)].filter((p) => ok.has(p)));
  A.nomi = {};                                        // nomi come sono nei file (la finestra Squadre con più nomi)
  for (const f of A.files) for (const t of [f.casaFile, f.ospiteFile]) A.nomi[t] = (A.nomi[t] || 0) + 1;
  usaScelta();
}
/* i file scelti diventano le partite del lavoro; la squadra si sceglie fra le loro */
function usaScelta() {
  A.partite = A.files.filter((f) => A.sel.has(f.path)).map((f) => ({ ...f, casa: nomeSq(f.casa), ospite: nomeSq(f.ospite) }));
  const squadre = {};
  for (const p of A.partite) for (const t of [p.casa, p.ospite]) squadre[t] = (squadre[t] || 0) + 1;
  A.ord = Object.keys(squadre).sort((a, b) => squadre[b] - squadre[a] || a.localeCompare(b));
  $("#f-squadra").innerHTML = `<option value="${TUTTE}">Tutte le squadre</option>` +
    A.ord.map((t) => `<option value="${esc(t)}">${esc(t)} · ${squadre[t]} file</option>`).join("");
  if (F.squadra && F.squadra !== TUTTE && !A.ord.includes(F.squadra)) F.squadra = A.ord[0] || TUTTE;
  $("#f-squadra").value = F.squadra || TUTTE;
}
function data2n(d) { const m = /(\d+)\/(\d+)\/(\d+)/.exec(d || ""); return m ? +(m[3] + m[2].padStart(2, "0") + m[1].padStart(2, "0")) : 0; }
const tutte = () => F.squadra === TUTTE;
// con una squadra scelta contano solo i file in cui gioca (gli "avversari" sono i suoi avversari)
const partiteSquadra = () => A.partite.filter((p) => tutte() || p.casa === F.squadra || p.ospite === F.squadra);
function elencoPartite() {
  const lista = partiteSquadra(), fuori = A.partite.length - lista.length;
  A.scelte = new Set(lista.map((p) => p.path));
  $("#n-partite").textContent = `(${lista.length})`;
  $("#partite").innerHTML = lista.map((p) => `<label class="pr" title="${esc(p.path)}">
      <input type="checkbox" data-p="${esc(p.path)}" checked>
      <span class="d">${esc(p.data || "")}</span><span class="t">${esc(p.casa)} – ${esc(p.ospite)}</span>
      <span class="f">${p.sync ? `<b>File sync</b>` : p.corretto ? `<b>File corretto</b>` : "Scout"} · ${esc(doveFile(p))}</span></label>`).join("") ||
    `<div class="empty">Nessun file selezionato${fuori ? " con questa squadra" : ""}.</div>`;
  $("#p-nota").innerHTML = fuori ? `${fuori === 1 ? "1 file selezionato non contiene" : fuori + " file selezionati non contengono"} ${esc(F.squadra)}.` : "";
  const nd = FileStagione.doppi(lista, A.scelte);
  if (nd) $("#p-nota").innerHTML += ` <span class="fs-doppi">${nd === 1 ? "1 partita ha" : nd + " partite hanno"} due file: i numeri si sommano.</span>`;
  $$("#partite input").forEach((el) => {
    el.onchange = () => { el.checked ? A.scelte.add(el.dataset.p) : A.scelte.delete(el.dataset.p); carica(); };
  });
  carica();
}
$("#f-squadra").onchange = () => { F.squadra = $("#f-squadra").value; store.set("an.squadra", F.squadra); elencoPartite(); };
/* cambiare i file senza uscire dall'analisi */
$("#p-cambia").onclick = () => {
  const sel = new Set(A.sel);
  dialog(`<h2>File dell'analisi</h2><p class="note">Stagione <b>${esc(A.stagione)}</b>. La scelta vale anche per i Montaggi.</p>
    <div class="sv-dlg-p" id="dlg-fs"></div>
    <div class="row-actions"><div class="grow"></div><button onclick="chiudiDialog()">Annulla</button><button class="primary" id="dlg-fs-ok">Applica</button></div>`);
  FileStagione.tabella($("#dlg-fs"), A.files, sel);
  $("#dlg-fs-ok").onclick = () => {
    chiudiDialog();
    A.sel = sel; FileStagione.salva(A.stagione, A.sel);
    usaScelta(); elencoPartite();
  };
};

// ------------------------------------------------------------------ analisi salvate (passo 2)
/* Le analisi salvate sono modelli di filtro: filtro, foglio e opzioni (stagioni/<nome>/analisi.json), senza la squadra
 * e senza i giocatori, che appartengono a una squadra (l'utente 2026-10-15: "le analisi salvate non sono sulle squadre
 * ma sul tipo di filtri"). Si applicano ai file scelti e alla squadra scelta al momento. */
const F_SQUADRA = ["giocatore"];
const perdere = () => Salvati.conferma("Modifiche non salvate", "L'analisi aperta ha modifiche non salvate. Le modifiche non salvate andranno perse.", "Continua senza salvare", "Annulla", true);
async function menu() {
  if (sporca() && !(await perdere())) return;
  CUR.id = null; CUR.base = null;
  $("#det").classList.add("hidden"); video.pause();
  $("#lavoro").classList.add("hidden"); $("#menu").classList.remove("hidden");
  $("#titolo").textContent = "";
  $("#sv-stagione").textContent = A.stagione || "—";
  FileStagione.tabella($("#sv-partite"), A.files, A.sel, { onChange: () => { FileStagione.salva(A.stagione, A.sel); usaScelta(); } });
  A.salvate = await Salvati.leggi("analisi", A.stagione).catch(() => []);
  disegnaMenu();
}
function disegnaMenu() {
  const q = $("#sv-cerca").value.trim().toLowerCase();
  const L = A.salvate.filter((v) => !q || [v.nome, v.riassunto].join(" ").toLowerCase().includes(q))
    .sort((a, b) => String(b.quando).localeCompare(String(a.quando)));
  Salvati.tabella($("#sv-elenco"), L, [
    ["Nome", (v) => `<div class="sv-n">${esc(v.nome)}</div><div class="sv-d">${esc(v.riassunto || "")}</div>`],
    ["Foglio", (v) => esc(FOGLI[(v.opz || {}).foglio === "direzioni" && v.opz.dmod === "coni" ? "coni" : (v.opz || {}).foglio] || "")],
  ], {
    apri, duplica: async (v) => {
      const nome = await Salvati.chiediNome("Duplica l'analisi", v.nome + " (copia)");
      if (!nome) return;
      await Salvati.salva("analisi", A.stagione, { ...v, id: null, nome });
      toast(`Creata "${nome}"`); menu();
    },
    rinomina: async (v) => {
      const nome = await Salvati.chiediNome("Rinomina l'analisi", v.nome);
      if (!nome) return;
      await Salvati.rinomina("analisi", A.stagione, v.id, nome); menu();
    },
    elimina: async (v) => {
      if (!(await Salvati.conferma("Elimina l'analisi", `"${esc(v.nome)}" viene rimossa dall'elenco della stagione.`, "Elimina", "Annulla", true))) return;
      await Salvati.elimina("analisi", A.stagione, v.id); toast(`Eliminata "${v.nome}"`); menu();
    },
  }, A.salvate.length ? "Nessuna analisi con questa ricerca." : (A.stagione ? "Nessuna analisi salvata. Selezionare i file e usare «+ Nuova analisi»." : "Nessuna stagione disponibile."));
}
function lavoro() {
  $("#menu").classList.add("hidden"); $("#lavoro").classList.remove("hidden");
}
const servonoFile = () => { if (A.sel.size) return false; toast("Nessun file selezionato nella colonna «1 · Partite»", true); return true; };
function resetFiltro() {
  for (const k of SET_F) F[k] = new Set();
  F.skill = new Set(["A"]); F.chi = new Set(["propria"]); F.pda = F.pa = "";
  F.regole = { regole: [], modo: "e" };
}
function nuova() {
  if (servonoFile()) return;
  CUR.id = null; CUR.nome = "";
  resetFiltro();
  for (const k of Object.keys(O)) delete O[k];
  Object.assign(O, JSON.parse(JSON.stringify(O_DEF)));
  squadraCorrente();
  aggiornaCampi();
  lavoro();
  elencoPartite();
  CUR.base = statoJSON(statoCfg());
}
/* la squadra non fa parte del modello: quella scelta l'ultima volta, se gioca nei file scelti */
function squadraCorrente() {
  F.squadra = store.get("an.squadra", A.ord[0] || TUTTE);
  if (F.squadra !== TUTTE && !A.ord.includes(F.squadra)) F.squadra = A.ord[0] || TUTTE;
}
/* filtro, foglio e opzioni di un'analisi salvata (anche per il Foglio Gara, senza aprire la pagina di lavoro) */
function applicaModello(v) {
  resetFiltro();
  const f = v.filtro || {};
  for (const k of SET_F) F[k] = new Set(F_SQUADRA.includes(k) ? [] : f[k] || []);
  F.pda = f.pda ?? ""; F.pa = f.pa ?? "";
  F.regole = f.regole ? JSON.parse(JSON.stringify(f.regole)) : { regole: [], modo: "e" };
  for (const k of Object.keys(O)) delete O[k];
  Object.assign(O, JSON.parse(JSON.stringify(O_DEF)), JSON.parse(JSON.stringify(v.opz || {})));
  // analisi salvate quando i coni stavano dentro Direzioni
  if (O.foglio === "direzioni" && O.dmod === "coni") { O.foglio = "coni"; O.cper = O.dper; }
  O.dmod = "traiettorie";
}
function apri(v) {
  if (servonoFile()) return;
  CUR.id = v.id; CUR.nome = v.nome;
  applicaModello(v);
  squadraCorrente();
  aggiornaCampi();
  lavoro();
  elencoPartite();
  CUR.base = statoJSON(statoCfg());
}
function aggiornaCampi() {
  $("#f-squadra").value = F.squadra;
  $("#f-pda").value = F.pda; $("#f-pa").value = F.pa;
  Regole.editor($("#f-regole"), F.regole, () => calcola());
}
/* l'analisi com'è adesso, da salvare: filtro, foglio e opzioni (né i file, né la squadra, né i giocatori) */
function statoCfg() {
  const filtro = { pda: F.pda, pa: F.pa, regole: JSON.parse(JSON.stringify(F.regole)) };
  for (const k of SET_F) if (!F_SQUADRA.includes(k)) filtro[k] = [...F[k]];
  return { filtro, opz: JSON.parse(JSON.stringify(O)) };
}
const statoJSON = (v) => JSON.stringify({ filtro: v.filtro, opz: v.opz });
const sporca = () => !$("#lavoro").classList.contains("hidden") && CUR.base !== null && statoJSON(statoCfg()) !== CUR.base;
function aggiornaBarra() {
  $("#sv-nome").textContent = CUR.id ? CUR.nome : "Nuova analisi";
  const s = sporca();
  $("#sv-stato").textContent = s ? "● modifiche non salvate" : CUR.id ? "salvata" : "non salvata";
  $("#sv-stato").classList.toggle("dirty", s);
}
async function salva(come) {
  let nome = CUR.nome;
  if (come || !CUR.id) {
    nome = await Salvati.chiediNome(come ? "Salva come nuova analisi" : "Salva l'analisi", come ? (CUR.nome ? CUR.nome + " (copia)" : "") : propostaNome(),
      "Si salvano filtro, foglio e opzioni. Squadra e giocatori non fanno parte del modello: si selezionano all'applicazione.");
    if (!nome) return;
  }
  const voce = { ...statoCfg(), id: come ? null : CUR.id, nome, riassunto: riassuntoBreve(), stagione: A.stagione };
  try {
    const v = await Salvati.salva("analisi", A.stagione, voce);
    CUR.id = v.id; CUR.nome = v.nome; CUR.base = statoJSON(statoCfg());
    aggiornaBarra(); toast(`Salvata "${v.nome}"`);
  } catch (e) { toast("Salvataggio non riuscito: " + e.message, true); }
}
function riassuntoBreve() {
  // chi esegue: la squadra (già nella sua colonna) non si ripete, gli avversari sì
  // senza squadra e giocatori: il modello vale per qualsiasi squadra
  const d = descriviFiltro(true), p = F.squadra + " · ";
  return (d === F.squadra ? "" : d.startsWith(p) ? d.slice(p.length) : d).replace(/^squadra · /, "") || "tutte le azioni";
}
function propostaNome() {
  const sk = [...F.skill].map((k) => SKILL[k]).join(" + ") || "Tutti i fondamentali";
  return `${sk} · ${tutte() ? "tutte le squadre" : F.squadra} · ${FOGLI[O.foglio]}`;
}
$("#sv-nuova").onclick = () => nuova();
$("#sv-indietro").onclick = () => menu();
$("#sv-salva").onclick = () => salva(false);
$("#sv-salvacome").onclick = () => salva(true);
$("#sv-cerca").oninput = disegnaMenu;

async function avvio() {
  ALIAS = await AliasSq.carica();
  const fg = new URLSearchParams(location.search).get("fg");
  if (fg) return modoFoglio(fg);
  A.nomi = {};
  A.stagione = await selettoreStagione($("#sel-stagione"), async (n) => {
    if (sporca() && !(await perdere())) { $("#sel-stagione").value = A.stagione; store.set("stagione", A.stagione); return; }
    CUR.base = null; CUR.id = null;
    A.stagione = n; A.dati = {}; A.nomi = {}; await caricaFile(); $("#lavoro").classList.add("hidden"); menu();
  });
  await caricaFile();
  const qs = new URLSearchParams(location.search);
  if (qs.get("a")) {
    history.replaceState(null, "", "/analisi");
    const v = (await Salvati.leggi("analisi", A.stagione).catch(() => [])).find((x) => x.id === qs.get("a"));
    if (v && A.sel.size) return apri(v);
  }
  menu();
}
$("#p-tutte").onclick = () => { $$("#partite input").forEach((el) => { el.checked = true; A.scelte.add(el.dataset.p); }); carica(); };
$("#p-nessuna").onclick = () => { $$("#partite input").forEach((el) => { el.checked = false; A.scelte.delete(el.dataset.p); }); carica(); };

// ------------------------------------------------------------------ azioni
async function carica() {
  const paths = [...A.scelte];
  for (const p of paths) {
    if (A.dati[p]) continue;
    $("#n-azioni").textContent = "Caricamento partite…";
    try { A.dati[p] = await api("/api/montaggio?path=" + encodeURIComponent(p)); }
    catch (e) { toast("Apertura non riuscita: " + p.split(/[\\/]/).pop() + ": " + e.message, true); A.scelte.delete(p); }
  }
  A.azioni = [];
  for (const p of paths) {
    const d = A.dati[p];
    if (!d) continue;
    const pa = A.partite.find((x) => x.path === p) || { data: "", casa: d.squadre[0], ospite: d.squadre[1] };
    const sc = new Map();
    for (const a of d.azioni) {
      a.path = p;
      a.squadraNome = nomeSq(a.squadra === "*" ? d.squadre[0] : d.squadre[1]);
      a.avversario = nomeSq(a.squadra === "*" ? d.squadre[1] : d.squadre[0]);
      a.pdata = pa.data; a.partita = `${pa.data} ${pa.casa} – ${pa.ospite}` + (pa.sync ? " (sync)" : "");
      const [h, v] = String(a.punteggio || "0-0").split("-").map(Number);
      a.punti = a.squadra === "*" ? h : v;
      const k = `${a.set}|${a.scambio}`;
      if (!sc.has(k)) sc.set(k, []);
      sc.get(k).push(a);
      A.azioni.push(a);
    }
    // l'attacco che segue un'alzata della stessa squadra (per le basi)
    for (const L of sc.values()) {
      L.sort((x, y) => x.riga - y.riga);
      L.forEach((a, i) => { a._sc = L; a._i = i; });          // per le regole sui codici
      L.forEach((a, i) => { if (a.fondamentale === "E") a.att = L.slice(i + 1).find((x) => x.squadra !== a.squadra || x.fondamentale === "A"); });
      L.forEach((a) => { if (a.att && (a.att.squadra !== a.squadra || a.att.fondamentale !== "A")) a.att = null; });
    }
  }
  const n = new Set(A.azioni.map((a) => a.path)).size;
  $("#titolo").textContent = n ? `${n} partite · ${tutte() ? "tutte le squadre" : F.squadra}` : "";
  chips();
  calcola();
}
const lato = (a) => (tutte() || a.squadraNome === F.squadra ? "propria" : "avversari");
const chiave = (a) => `${a.squadraNome}|${a.giocatore}`;

// ------------------------------------------------------------------ filtro
function chip(box, key, valori) {
  $(box).innerHTML = valori.map(([v, t]) => `<button class="chip ${F[key].has(v) ? "on" : ""}" data-v="${esc(v)}">${esc(t)}</button>`).join("");
  $$(box + " .chip").forEach((el) => el.onclick = () => {
    const v = el.dataset.v;
    F[key].has(v) ? F[key].delete(v) : F[key].add(v);
    el.classList.toggle("on"); calcola();
  });
}
function chips() {
  chip("#f-chi", "chi", tutte() ? [] : [["propria", F.squadra], ["avversari", "avversari"]]);
  $("#f-chi").classList.toggle("hidden", tutte());
  chip("#f-skill", "skill", Object.entries(SKILL));
  chip("#f-fatt", "fatt", [["ricezione", "dopo ricezione"], ["contrattacco", "contrattacco"]]);
  chip("#f-eval", "eval", VAL.map((v) => [v, VAL_T[v]]));
  chip("#f-tipo", "tipo", Object.entries(TIPO));
  chip("#f-est", "est", Object.entries(EST));
  chip("#f-fase", "fase", [["cambio palla", "cambio palla"], ["break", "break"]]);
  chip("#f-ric", "ric", VAL.map((v) => [v, "ric. " + VAL_T[v]]));
  chip("#f-rot", "rot", ROT.map((r) => [r, "P" + r]));
  chip("#f-set", "set", [...new Set(A.azioni.map((a) => a.set))].sort().map((s) => [String(s), "set " + s]));
}
$("#f-pda").oninput = () => { F.pda = $("#f-pda").value; calcola(); };
$("#f-pa").oninput = () => { F.pa = $("#f-pa").value; calcola(); };
$("#f-azzera").onclick = () => {
  resetFiltro(); Regole.editor($("#f-regole"), F.regole, () => calcola());
  $("#f-pda").value = $("#f-pa").value = "";
  chips(); calcola();
};
/* salta: il filtro da non applicare (per contare le voci di quel filtro con tutti gli altri) */
function passa(a, salta) {
  const salti = [].concat(salta || []);
  const no = (k, v) => !salti.includes(k) && F[k].size && !F[k].has(v);
  if (no("chi", lato(a))) return false;
  if (no("skill", a.fondamentale)) return false;
  if (a.fondamentale === "A" && no("fatt", a.fase_att)) return false;
  // alzate: la fase dell'attacco che segue (prima palla dopo ricezione o contrattacco), anche nella distribuzione
  if (a.fondamentale === "E" && no("fatt", a.att ? a.att.fase_att : "")) return false;
  if (no("eval", a.valutazione) || no("tipo", a.tipo) || no("est", a.est) || no("fase", a.fase)) return false;
  if (no("ric", a.ric_squadra === a.squadra ? a.ricezione : "")) return false;
  if (no("rot", a.rotazione) || no("set", String(a.set))) return false;
  if (F.pda !== "" && a.punti < Number(F.pda)) return false;
  if (F.pa !== "" && a.punti > Number(F.pa)) return false;
  if (no("giocatore", chiave(a))) return false;
  if (no("combo", a.fondamentale === "E" ? a.chiamata : a.combinazione)) return false;
  if (!salti.includes("regole") && F.regole.regole.length && a._sc && !Regole.filtro(F.regole, a._sc.map((x) => x.codice), a._i)) return false;
  return true;
}
/* giocatori e combinazioni: si scelgono anche più valori, accanto quante azioni trova con gli altri filtri */
function opzioni(box, key, valoreDi, nomeDi, gruppoDi) {
  const n = new Map(), info = new Map();
  for (const a of A.azioni) {
    if (F.chi.size === 1 && !F.chi.has(lato(a))) continue;
    const v = valoreDi(a);
    if (!v) continue;
    if (!info.has(v)) info.set(v, { nome: nomeDi(a, v), g: gruppoDi(a) });
    if (passa(a, key)) n.set(v, (n.get(v) || 0) + 1);
  }
  for (const v of [...F[key]]) if (!info.has(v)) F[key].delete(v);
  const voci = [...info.entries()].sort((x, y) => x[1].g.localeCompare(y[1].g) || x[1].nome.localeCompare(y[1].nome, "it", { numeric: true }));
  let g = null, h = "";
  for (const [v, x] of voci) {
    if (x.g !== g && new Set(voci.map((q) => q[1].g)).size > 1) { g = x.g; h += `<span class="gruppo">${esc(g)}</span>`; }
    h += `<button class="chip ${F[key].has(v) ? "on" : ""}" data-v="${esc(v)}">${esc(x.nome)}<span class="n">${n.get(v) || 0}</span></button>`;
  }
  $(box).innerHTML = h || `<span class="small">—</span>`;
  $$(box + " .chip").forEach((el) => el.onclick = () => {
    const v = el.dataset.v;
    F[key].has(v) ? F[key].delete(v) : F[key].add(v);
    calcola();
  });
}
function calcola() {
  $("#f-fatt-box").classList.toggle("hidden", !(F.skill.size === 0 || F.skill.has("A") || F.skill.has("E")));
  opzioni("#f-giocatori", "giocatore", (a) => (a.giocatore !== null && a.giocatore !== undefined ? chiave(a) : ""),
    (a) => `${a.giocatore} ${a.nome || ""}`.trim(), (a) => a.squadraNome);
  opzioni("#f-combo", "combo", (a) => (a.fondamentale === "E" ? a.chiamata : a.fondamentale === "A" ? a.combinazione : ""),
    (a, v) => `${v} ${descr(a.path, v)}`.trim(), (a) => (a.fondamentale === "E" ? "chiamate" : "combinazioni"));
  A.vista = A.azioni.filter((a) => passa(a));
  disegna();
  aggiornaBarra();
}
function descr(path, k) {
  const d = A.dati[path] || {};
  return (k && k.startsWith("K") ? (d.chiamate || {})[k] : (d.combinazioni || {})[k]) || "";
}

// ------------------------------------------------------------------ conti
/* Indice (Ind): media dei pesi delle valutazioni, tabella PesiVot della stagione (la stessa di DV4).
 * Una riga per fondamentale nell'ordine S R A B D E F; campi = / - ! + #, poi due campi non usati
 * qui (il 7° sembra il numero minimo di azioni per il voto) e l'abilitazione. */
const PESI_DEF = ["0;8;4;0;7;10;5;1", "-3;-3;-1;0;7;10;12;1", "0;0;5;0;5;10;7;1", "0;0;0;0;0;10;5;1", "0;0;0;0;0;10;5;1", "0;0;0;0;7;10;50;1", "0;0;0;0;0;10;5;1"];
function leggiPesi(righe) {
  const o = {};
  [..."SRABDEF"].forEach((s, i) => {
    const v = String(righe[i] || "").split(";").map((x) => Number(x.trim()));
    if (v.length >= 6 && v.slice(0, 6).every(Number.isFinite)) o[s] = { "=": v[0], "/": v[1], "-": v[2], "!": v[3], "+": v[4], "#": v[5], on: v[7] !== 0 };
  });
  return o;
}
let PESI = leggiPesi(PESI_DEF);
async function caricaPesi() {
  try { const st = await api("/api/stagione?nome=" + encodeURIComponent(A.stagione)); PESI = leggiPesi((st.tabelle || {}).PesiVot || PESI_DEF); }
  catch { PESI = leggiPesi(PESI_DEF); }
}
function ind(L) {
  const sk = new Set(L.map((a) => a.fondamentale));
  if (!L.length || sk.size !== 1) return null;
  const p = PESI[[...sk][0]];
  if (!p || !p.on) return null;
  return L.reduce((t, a) => t + (p[a.valutazione] || 0), 0) / L.length;
}
const fmtI = (v) => (v === null || v === undefined ? "—" : v.toFixed(1).replace(".", ","));
function eff(L) {
  const sk = new Set(L.map((a) => a.fondamentale));
  if (!L.length || sk.size !== 1) return null;
  const c = conta(L), s = [...sk][0];
  const v = { S: c["#"] - c["="], R: c["#"] + c["+"] - c["/"] - c["="], A: c["#"] - c["/"] - c["="], B: c["#"] - c["/"] - c["="],
    D: c["#"] + c["+"] - c["="], E: c["#"] - c["="], F: c["#"] + c["+"] - c["="] }[s];
  return v === undefined ? null : v / L.length;
}
function conta(L) { const c = { "#": 0, "+": 0, "!": 0, "-": 0, "/": 0, "=": 0 }; for (const a of L) if (a.valutazione in c) c[a.valutazione]++; return c; }
const pct = (x, n) => (n ? Math.round((x / n) * 100) : 0);
const fmtP = (v) => (v === null || v === undefined ? "—" : `${Math.round(v * 100)}%`);
function riepilogo(L) {
  const c = conta(L), n = L.length;
  return { n, c, eff: eff(L), ind: ind(L), pos: n ? (c["#"] + c["+"]) / n : null, pf: n ? c["#"] / n : null };
}
const testata = (r) => `<span class="m">N <b>${r.n}</b></span><span class="m">#% <b>${fmtP(r.pf)}</b></span><span class="m">Eff <b>${fmtP(r.eff)}</b></span><span class="m">Ind <b>${fmtI(r.ind)}</b></span>`;

// raggruppamenti per la tabella e per i fogli con più campetti
const GRUPPI = {
  giocatore: { t: "Giocatore", k: (a) => chiave(a), n: (a) => `${a.giocatore ?? ""} ${a.nome || ""}`, o: (a) => [a.squadraNome, a.giocatore ?? 99] },
  squadra: { t: "Squadra", k: (a) => a.squadraNome, n: (a) => a.squadraNome, o: (a) => [a.squadraNome] },
  fondamentale: { t: "Fondamentale", k: (a) => a.fondamentale, n: (a) => SKILL[a.fondamentale] || a.fondamentale, o: (a) => ["SREABDF".indexOf(a.fondamentale)] },
  rotazione: { t: "Rotazione", k: (a) => a.rotazione, n: (a) => (a.rotazione ? "P" + a.rotazione : "—"), o: (a) => [ROT.indexOf(a.rotazione) < 0 ? 9 : ROT.indexOf(a.rotazione)] },
  set: { t: "Set", k: (a) => String(a.set), n: (a) => "Set " + a.set, o: (a) => [a.set] },
  partita: { t: "Partita", k: (a) => a.path, n: (a) => a.partita, o: (a) => [-data2n(a.pdata), a.path] },
  fase: { t: "Fase", k: (a) => a.fase, n: (a) => a.fase || "—", o: (a) => [a.fase] },
  // per le alzate la "combinazione" è la chiamata (base): K1, KC… (prima finivano tutte in "—")
  combinazione: { t: "Combinazione", k: (a) => cmbOCh(a), n: (a) => `${cmbOCh(a) || "—"} ${descr(a.path, cmbOCh(a))}`, o: (a) => [cmbOCh(a) ? 0 : 1, cmbOCh(a)] },
  partenza: { t: "Zona di partenza", k: (a) => a.partenza, n: (a) => (a.partenza ? "da " + a.partenza : "—"), o: (a) => [a.partenza || "z"] },
};
function cmp(x, y) { for (let i = 0; i < Math.max(x.length, y.length); i++) { if (x[i] === y[i]) continue; if (x[i] === undefined) return -1; if (y[i] === undefined) return 1; return typeof x[i] === "number" && typeof y[i] === "number" ? x[i] - y[i] : String(x[i]).localeCompare(String(y[i]), "it", { numeric: true }); } return 0; }
function raggruppa(L, g) {
  const G = GRUPPI[g], m = new Map();
  for (const a of L) { const k = G.k(a); if (!m.has(k)) m.set(k, { k, nome: G.n(a), o: G.o(a), L: [] }); m.get(k).L.push(a); }
  return [...m.values()].sort((x, y) => cmp(x.o, y.o));
}

// ------------------------------------------------------------------ fogli
$$("#fogli button").forEach((b) => b.onclick = () => { O.foglio = b.dataset.f; salvaOpz(); disegna(); });
function salvaOpz() { aggiornaBarra(); }
function sel(id, testo, voci, val) {
  return `<label class="small">${testo}<select id="${id}">${voci.map(([v, t]) => `<option value="${v}" ${v === val ? "selected" : ""}>${t}</option>`).join("")}</select></label>`;
}
function disegna() {
  $$("#fogli button").forEach((b) => b.classList.toggle("on", b.dataset.f === O.foglio));
  $("#n-azioni").textContent = `${A.vista.length} azioni`;
  ({ tabella, zone, direzioni, coni, combinazioni, basi, cambio, palleggio, andamento })[O.foglio]();
  $$("#foglio [data-det]").forEach((el) => el.onclick = (e) => { e.stopPropagation(); apriDet(el); });
}
const DET = new Map();                         // id della cella → azioni, per il clic
let detN = 0;
function det(L, titolo) { const id = "d" + (++detN); DET.set(id, { L, titolo }); return `data-det="${id}"`; }

/* ---- Tabella: righe per giocatore, fondamentale, rotazione… con un secondo livello facoltativo */
function tabella() {
  const vg = Object.entries(GRUPPI).map(([k, g]) => [k, g.t]);
  $("#opz").innerHTML = sel("o-righe", "Righe", vg, O.righe) + sel("o-poi", "poi per", [["", "—"], ...vg], O.poi);
  $("#o-righe").onchange = (e) => { O.righe = e.target.value; salvaOpz(); disegna(); };
  $("#o-poi").onchange = (e) => { O.poi = e.target.value; salvaOpz(); disegna(); };
  DET.clear();
  const L = A.vista;
  // più fondamentali insieme senza dividerli non hanno senso: si aggiunge il livello da solo
  const poi = O.poi || (new Set(L.map((a) => a.fondamentale)).size > 1 && O.righe !== "fondamentale" ? "fondamentale" : "");
  const intest = `<tr><th>${GRUPPI[O.righe].t}</th>${poi ? `<th>${GRUPPI[poi].t}</th>` : ""}<th class="n">Tot</th>
    ${VAL.map((v) => `<th class="n v" style="color:${COL_VAL[v]}">${VAL_T[v]}</th>`).join("")}<th class="n">Pos%</th><th class="n">#%</th><th class="n">Eff</th><th class="n">Ind</th></tr>`;
  const riga = (cls, a, b, M, titolo) => {
    const r = riepilogo(M);
    return `<tr class="${cls}"><td>${a}</td>${poi ? `<td>${b}</td>` : ""}<td class="n" ${det(M, titolo)}><b>${r.n}</b></td>
      ${VAL.map((v) => { const S = M.filter((x) => x.valutazione === v); return `<td class="n v" ${S.length ? det(S, titolo + " · " + VAL_T[v]) : ""}>${S.length ? `${S.length}<i>${pct(S.length, r.n)}%</i>` : "<span class='z'>·</span>"}</td>`; }).join("")}
      <td class="n">${fmtP(r.pos)}</td><td class="n">${fmtP(r.pf)}</td><td class="n eff">${fmtP(r.eff)}</td><td class="n">${fmtI(r.ind)}</td></tr>`;
  };
  let h = "";
  if (!poi) h += riga("tot", "Totale", "", L, "Totale");
  for (const g of raggruppa(L, O.righe)) {
    if (poi) {
      const sotto = raggruppa(g.L, poi);
      sotto.forEach((s, i) => { h += riga(i === 0 ? "primo" : "", i === 0 ? esc(g.nome) : "", esc(s.nome), s.L, `${g.nome} · ${s.nome}`); });
      if (sotto.length > 1 && poi !== "fondamentale") h += riga("sub", "", "<i>totale</i>", g.L, g.nome);
    } else h += riga("", esc(g.nome), "", g.L, g.nome);
  }
  $("#foglio").innerHTML = L.length ? `<table class="an-tab">${intest}${h}</table>` : vuoto();
  EXP = L.length ? { nome: "Tabella", righe: daTabella($("#foglio table")) } : null;
}
const vuoto = () => `<div class="empty">Nessuna azione con questo filtro.</div>`;

/* ---- Zone: quattro valori a scelta per zona; più scuro = più colpi */
/* Distribuzione del palleggiatore per zone (l'utente 2026-10-15: "deve essere per zone, per questo la cerco lì"):
 * la zona di un'alzata è la zona di partenza dell'attacco che la segue; seconda linea scritta 5/6/1 → 7/8/9. */
const SECONDA_Z = { 5: "7", 6: "8", 1: "9" };
const zonaAlzata = (a) => { const z = a.att && a.att.partenza; return z ? SECONDA_Z[z] || String(z) : ""; };
/* zona di partenza dell'attacco, seconda linea sempre 7/8/9 (nei file dei colleghi 5/6/1) */
const zonaAttacco = (a) => (a.partenza ? SECONDA_Z[a.partenza] || String(a.partenza) : "");
/* il nome che si legge sulle griglie d'attacco: seconda linea 5 6 1 come le posizioni in campo (l'utente 2026-10-21:
 * "possiamo mettere 1 2 3 4 5 6 come zone?"); nei dati resta 7 8 9 */
const NOME_Z_ATT = { 7: "5", 8: "6", 9: "1" };
const nomeZAtt = (k) => NOME_Z_ATT[k] || k;
/* griglia della distribuzione (rete in alto, prima linea 4 3 2, seconda 5 6 1): % e numero, zona più usata bordata */
function grigliaDistribuzione(M, titolo) {
  const n = M.length, per = {};
  for (const a of M) { const z = zonaAlzata(a); if (z) (per[z] = per[z] || []).push(a); }
  const mx = Math.max(1, ...Object.values(per).map((x) => x.length));
  const cella = (k) => {
    const Z = per[k] || [];
    return `<div class="zc ${Z.length === mx && Z.length ? "zmax" : ""}" style="--q:${(Z.length / mx).toFixed(2)}" ${Z.length ? det(Z.map((a) => a.att || a), `${titolo} · zona ${nomeZAtt(k)}`) : ""}>
      <span class="zk">${nomeZAtt(k)}</span>${Z.length ? `<b>${pct(Z.length, n)}%</b><span class="ze">${Z.length}</span>` : ""}</div>`;
  };
  const senza = M.filter((a) => !zonaAlzata(a)).length;
  return `<div class="rete-h"></div><div class="zg dist" style="grid-template-columns:repeat(3,1fr)">${["4", "3", "2", "7", "8", "9"].map(cella).join("")}</div>`
    + (senza ? `<div class="small senza">senza attacco o zona: ${senza}</div>` : "");
}
const cmbOCh = (a) => (a.fondamentale === "E" ? a.chiamata : a.combinazione) || "";
const GRIGLIA_NOSTRA = [["4", "3", "2"], ["7", "8", "9"], ["5", "6", "1"]];        // rete in alto
const GRIGLIA_LORO = [["1", "6", "5"], ["9", "8", "7"], ["2", "3", "4"]];          // rete in basso
const VALORI = {
  colpi: { t: "Colpi", f: (M) => M.length },
  perc: { t: "Colpi %", f: (M, n) => pct(M.length, n) + "%" },
  punti: { t: "Punti (#)", f: (M) => conta(M)["#"] },
  pf: { t: "#%", f: (M) => fmtP(riepilogo(M).pf) },
  eff: { t: "Eff", f: (M) => fmtP(eff(M)) },
  ind: { t: "Ind", f: (M) => fmtI(ind(M)) },
  pos: { t: "Pos%", f: (M) => fmtP(riepilogo(M).pos) },
  err: { t: "Errori (= /)", f: (M) => M.filter((a) => a.valutazione === "=" || a.valutazione === "/").length },
  bpv: { t: "Break point vinti", f: (M) => M.filter((a) => a.fase === "break" && a.vinto === true).length },
  bpp: { t: "Break point persi", f: (M) => M.filter((a) => a.fase === "break" && a.vinto === false).length },
  cpv: { t: "Cambi palla vinti", f: (M) => M.filter((a) => a.fase === "cambio palla" && a.vinto === true).length },
  cpp: { t: "Cambi palla persi", f: (M) => M.filter((a) => a.fase === "cambio palla" && a.vinto === false).length },
};
const COL_V = ["var(--zv0)", "var(--zv1)", "var(--zv2)", "var(--zv3)"];      // in analisi.css: chiari a schermo, scuri in stampa
// rotazioni disposte come le posizioni in campo: P4 P3 P2 sopra, P5 P6 P1 sotto
const ROT_CAMPO = ["4", "3", "2", "5", "6", "1"];
function perCampo(gruppi, per) {
  // combinazioni e giocatori: prima i più usati
  if (per === "combinazione" || per === "giocatore") return { gruppi: gruppi.slice().sort((x, y) => (y.tot ?? y.L.length) - (x.tot ?? x.L.length)), cls: "" };
  if (per !== "rotazione") return { gruppi, cls: "" };
  return { gruppi: gruppi.slice().sort((x, y) => (ROT_CAMPO.indexOf(x.k) + 1 || 9) - (ROT_CAMPO.indexOf(y.k) + 1 || 9)), cls: "rot3" };
}
function zone() {
  const per = [["", "un campo"], ["rotazione", "rotazione"], ["giocatore", "giocatore"], ["combinazione", "combinazione"], ["fase", "fase"], ["set", "set"]];
  const vv = Object.entries(VALORI).map(([k, v]) => [k, v.t]);
  $("#opz").innerHTML = sel("o-zona", "Zona di", [["auto", "partenza / arrivo"], ["partenza", "partenza"], ["arrivo", "arrivo"]], O.zona) + sel("o-zper", "Un campo per", per, O.zper) +
    `<span class="small">Valori</span>` + [0, 1, 2, 3].map((i) => `<select class="o-zval" data-i="${i}" style="border-color:${COL_V[i]}">${vv.map(([v, t]) => `<option value="${v}" ${O.zval[i] === v ? "selected" : ""}>${t}</option>`).join("")}</select>`).join("");
  $("#o-zona").onchange = (e) => { O.zona = e.target.value; salvaOpz(); disegna(); };
  $("#o-zper").onchange = (e) => { O.zper = e.target.value; salvaOpz(); disegna(); };
  $$(".o-zval").forEach((el) => el.onchange = () => { O.zval[Number(el.dataset.i)] = el.value; salvaOpz(); disegna(); });
  DET.clear();
  const L = A.vista;
  if (!L.length) { $("#foglio").innerHTML = vuoto(); EXP = null; return; }
  // partenza per battuta e attacco, arrivo per gli altri (dove è andata la palla)
  const sk = new Set(L.map((a) => a.fondamentale));
  // solo alzate: distribuzione del palleggiatore (zona di partenza dell'attacco che segue)
  const alzate = [...sk].every((s) => s === "E");
  const quale = alzate ? "partenza" : O.zona !== "auto" ? O.zona : [...sk].every((s) => "SA".includes(s)) ? "partenza" : "arrivo";
  const battuta = quale === "partenza" && [...sk].every((s) => s === "S");
  const { gruppi, cls } = perCampo(O.zper ? raggruppa(L, O.zper) : [{ nome: "Tutti", L }], O.zper);
  const tot = L.length, V = O.zval.map((k) => VALORI[k] || VALORI.colpi);
  EXP = { nome: "Zone", righe: [["Campo", "Zona", ...V.map((v) => v.t)]] };
  const leg = V.map((v, i) => `<span style="color:${COL_V[i]}">■ ${v.t}</span>`).join(" ");
  $("#foglio").innerHTML = `<div class="small an-nota">${alzate ? "<b>Distribuzione del palleggiatore</b>: zona di partenza dell'attacco che segue l'alzata · valori sull'attacco · rete in alto"
      : `Zona di <b>${quale}</b>${quale === "arrivo" ? " · campo avversario, rete in basso" : " · rete in alto"}`} · ${leg}</div><div class="campi ${cls}">` +
    gruppi.map((g) => {
      // attacchi (e alzate): solo prima e seconda linea, la seconda col nome della posizione (5 6 1)
      const soloAtt = quale === "partenza" && !battuta && [...sk].every((x) => x === "A" || x === "E");
      const z = (a) => (alzate ? zonaAlzata(a) : soloAtt ? zonaAttacco(a) : quale === "partenza" ? a.partenza : a.arrivo);
      const nz = (k) => (soloAtt ? nomeZAtt(k) : k);
      // per le alzate i valori (#%, Eff…) sono quelli dell'attacco che segue
      const val = (M) => (alzate ? M.map((a) => a.att || a) : M);
      const n = g.L.length, senza = g.L.filter((a) => !z(a));
      const mx = Math.max(1, ...["1", "2", "3", "4", "5", "6", "7", "8", "9"].map((k) => g.L.filter((a) => z(a) === k).length));
      const cella = (k) => {
        const M = g.L.filter((a) => z(a) === k);
        if (M.length) EXP.righe.push([g.nome, nz(k), ...V.map((v) => v.f(val(M), n))]);
        return `<div class="zc ${alzate && M.length === mx ? "zmax" : ""}" style="--q:${(M.length / mx).toFixed(2)}" ${M.length ? det(val(M), `${g.nome} · zona ${nz(k)}`) : ""}>
          <span class="zk">${nz(k)}</span>${M.length ? `<div class="zv">${V.map((v, i) => `<span style="color:${COL_V[i]}" class="${i === 0 ? "b" : ""}">${v.f(val(M), n)}</span>`).join("")}</div>` : ""}</div>`;
      };
      // l'attacco parte solo da prima e seconda linea: la fila di fondo non serve
      const griglia = battuta ? [["5", "7", "6", "9", "1"]] : quale === "partenza" ? GRIGLIA_NOSTRA.slice(0, soloAtt ? 2 : 3) : GRIGLIA_LORO;
      const rete = `<div class="rete-h"></div>`;
      return `<div class="campo-c" ${det(val(g.L), g.nome)}><div class="cc-h"><b>${esc(g.nome)}</b>${testata(riepilogo(val(g.L)))}${O.zper ? `<span class="m">${pct(n, tot)}%</span>` : ""}</div>
        ${quale === "partenza" && !battuta ? rete : ""}
        <div class="zg" style="grid-template-columns:repeat(${griglia[0].length},1fr)">${griglia.flat().map(cella).join("")}</div>
        ${quale === "arrivo" ? rete : ""}
        ${senza.length ? `<div class="small senza" ${det(senza, g.nome + " · senza zona")}>senza zona: ${senza.length}</div>` : ""}</div>`;
    }).join("") + "</div>";
}

/* ---- Direzioni: traiettorie (partenza → deviazione → arrivo) oppure coni */
function direzioni() {
  const per = [["", "un campo"], ["rotazione", "rotazione"], ["combinazione", "combinazione"], ["partenza", "zona di partenza"], ["giocatore", "giocatore"], ["fase", "fase"]];
  $("#opz").innerHTML = sel("o-dper", "Un campo per", per, O.dper) +
    sel("o-dvis", "Colore", [["tutti", "per valutazione"], ["esito", "punto / errore / continua"]], O.dvis);
  $("#o-dper").onchange = (e) => { O.dper = e.target.value; salvaOpz(); disegna(); };
  $("#o-dvis").onchange = (e) => { O.dvis = e.target.value; salvaOpz(); disegna(); };
  DET.clear();
  const L = A.vista.filter((a) => "SA".includes(a.fondamentale) || a.p0 || a.p2);
  if (!L.length) { $("#foglio").innerHTML = vuoto(); EXP = null; return; }
  const { gruppi, cls } = perCampo(O.dper ? raggruppa(L, O.dper) : [{ nome: "Tutti", L }], O.dper);
  EXP = { nome: "Direzioni", righe: [["Campo", "N", "#", "#%", "=", "/", "Eff", "Ind"]] };
  const colore = (a) => (O.dvis === "esito" ? (a.valutazione === "#" ? "#7fd89a" : "/=".includes(a.valutazione) && a.valutazione ? "#ff5b5b" : "#cfc6dc") : COL_VAL[a.valutazione] || "#cfc6dc");
  const leg = O.dvis === "esito" ? `<span style="color:#7fd89a">● punto</span> <span style="color:#cfc6dc">● continua</span> <span style="color:#ff5b5b">● errore</span>`
    : VAL.map((v) => `<span style="color:${COL_VAL[v]}">● ${VAL_T[v]}</span>`).join(" ");
  const camp = (est, cerchio) => `<svg class="tr-leg" viewBox="0 -3 24 6"><path d="${tracciato([1, 0], [20, 0], est)}" fill="none" stroke="currentColor" stroke-width="0.9" ${est === "T" ? `stroke-dasharray="1.6 1.1"` : ""}/>` +
    `<circle cx="21.5" cy="0" r="1.2" ${cerchio ? `fill="none" stroke="currentColor" stroke-width="0.5"` : `fill="currentColor"`}/></svg>`;
  $("#foglio").innerHTML = `<div class="small an-nota">${leg} · ${camp("H")} forte · ${camp("P")} piazzato · ${camp("T")} pallonetto · ${camp("H", true)} ricavata dalle zone</div><div class="campi dir ${cls}">` +
    gruppi.map((g) => {
      let inner = "", stimate = 0;
      const sottile = g.L.length > 40;              // con tante traiettorie linee più fini, se no è un groviglio
      for (const a of g.L) {
        let p0 = a.p0, p2 = a.p2, st = false;
        if (!p0 && !p2) { p0 = ScoutEngine.puntoPartenza(a.fondamentale, a.partenza); p2 = ScoutEngine.puntoArrivo(a.arrivo, a.sottozona); st = true; }
        const P = [p0, a.p1, p2].map((x) => Campo.xy(x)).filter(Boolean);
        if (P.length < 2) continue;
        if (st) stimate++;
        const c = colore(a);
        const w = st ? 0.4 : sottile ? 0.45 : 0.8, op = st ? 0.55 : sottile ? 0.7 : 0.95;
        let d = "";
        for (let i = 0; i < P.length - 1; i++) d += tracciato(P[i], P[i + 1], a.est);
        inner += `<path d="${d}" fill="none" stroke="${c}" stroke-width="${w}" opacity="${op}" stroke-linejoin="round" ${a.est === "T" ? `stroke-dasharray="1.6 1.1"` : ""}/>`;
        const e = P[P.length - 1];
        inner += st ? `<circle cx="${e[0]}" cy="${e[1]}" r="1.1" fill="none" stroke="${c}" stroke-width="0.4"/>` : `<circle cx="${e[0]}" cy="${e[1]}" r="1.1" fill="${c}"/>`;
      }
      const r = riepilogo(g.L);
      EXP.righe.push([g.nome, r.n, r.c["#"], fmtP(r.pf), r.c["="], r.c["/"], fmtP(r.eff), fmtI(r.ind)]);
      return `<div class="campo-c" ${det(g.L, g.nome)}><div class="cc-h"><b>${esc(g.nome)}</b>${testata(r)}</div>
        <div class="dir-svg">${Campo.svg(inner, { righe: [2, 98], etichette: false })}</div>
        <div class="small cc-f">${g.L[0].fondamentale === "A" ? hpt(g.L) : ""}${stimate ? ` · ${stimate} dalle zone` : ""}</div></div>`;
    }).join("") + "</div>";
}
/* tratto della traiettoria come in DV4: forte = linea dritta, piazzato = zig-zag, pallonetto = arco (tratteggiato a parte) */
function tracciato(p, q, est) {
  const dx = q[0] - p[0], dy = q[1] - p[1], len = Math.hypot(dx, dy);
  if (!len) return "";
  const nx = -dy / len, ny = dx / len, f = (v) => v.toFixed(2);
  if (est === "T") {
    const b = Math.min(12, len * 0.18), cx = p[0] + dx / 2 + nx * b, cy = p[1] + dy / 2 + ny * b;
    return `M${f(p[0])} ${f(p[1])}Q${f(cx)} ${f(cy)} ${f(q[0])} ${f(q[1])}`;
  }
  if (est === "P" && len > 4) {
    const n = Math.max(2, Math.round(len / 3.6)), amp = 1.4;
    let d = `M${f(p[0])} ${f(p[1])}`;
    for (let i = 1; i < n; i++) {
      const t = i / n, s = i % 2 ? amp : -amp;
      d += `L${f(p[0] + dx * t + nx * s)} ${f(p[1] + dy * t + ny * s)}`;
    }
    return d + `L${f(q[0])} ${f(q[1])}`;
  }
  return `M${f(p[0])} ${f(p[1])}L${f(q[0])} ${f(q[1])}`;
}
const hpt = (L) => { const n = L.length || 1, c = (s) => L.filter((a) => a.est === s).length; return `forte ${pct(c("H"), n)}% (${c("H")}) · piazzato ${pct(c("P"), n)}% (${c("P")}) · pallonetto ${pct(c("T"), n)}% (${c("T")})`; };

/* Coni dell'attacco (schemi del manuale DV4, misurati sulle figure di pag. 18):
 * da posto 4 (e 7, 5) sette settori a ventaglio dall'angolo sinistro della rete, 1 lungo linea … 7 diagonale stretta;
 * da posto 2 (e 9, 1) gli stessi, specchiati; dal centro (3, 8, pipe) 1 e 7 ai lati vicino a rete, 8 dietro il muro,
 * 2-6 in fondo da sinistra a destra. Coordinate (colonna, riga) della squadra che attacca: rete alla riga 50. */
const CONO_L = [13.6, 28.4, 41.8, 56.8, 70.3, 77];        // gradi dalla linea laterale
const SCHEMA_T = { L: "da posto 4 (7, 5)", R: "da posto 2 (9, 1)", C: "dal centro (3, 8, pipe)" };
/* ordine dei campetti dei coni per combinazione o giocatore (l'utente 2026-10-15: "per posto di attacco"):
 * prima linea posto 4 → centro → posto 2, poi seconda linea nello stesso verso; a parità i più usati.
 * Linea = zona di partenza più frequente del campetto (4 3 2 prima linea, 5 6 1 7 8 9 seconda). */
function ordinaConi(G) {
  if (!(O.cper === "combinazione" || O.cper === "giocatore")) return G;
  const ord = O.cord || "posto";
  // attacchi senza combinazione (o giocatore sconosciuto): sempre in fondo
  const senza = (g) => (g.codice === "—" || g.codice === "" ? 1 : 0);
  if (ord === "uso") return G.slice().sort((x, y) => senza(x) - senza(y));
  if (ord === "codice") return G.slice().sort((x, y) => senza(x) - senza(y) || String(x.codice).localeCompare(String(y.codice), "it", { numeric: true }));
  const linea = (g) => {
    const c = new Map();
    for (const a of g.L) if (a.partenza) c.set(a.partenza, (c.get(a.partenza) || 0) + 1);
    const z = [...c.entries()].sort((x, y) => y[1] - x[1])[0];
    return z && !"432".includes(z[0]) ? 1 : 0;
  };
  const lato = (g) => ({ AL: 0, AC: 1, AR: 2 })[g.sch] ?? 3;
  const tot = (g) => g.L.length;
  return G.slice().sort((x, y) => senza(x) - senza(y) || linea(x) - linea(y) || lato(x) - lato(y) || tot(y) - tot(x));
}
function schema(a) {
  const z = a.partenza;
  if (z && "475".includes(z)) return "L";
  if (z && "291".includes(z)) return "R";
  if (z && "386".includes(z)) return "C";
  const p = Campo.pt(a.p0);
  return !p ? "C" : p.c < 37 ? "L" : p.c > 63 ? "R" : "C";
}
function puntoArrivo(a) { return Campo.pt(a.p2 || ScoutEngine.puntoArrivo(a.arrivo, a.sottozona)); }
function cono(a) {
  const p = puntoArrivo(a);
  if (!p || p.r < 50) return 0;                       // senza arrivo, o tornata di qua (murata)
  const s = schema(a);
  if (s === "C") {
    if (p.r >= 71) return p.c < 26 ? 2 : p.c < 42 ? 3 : p.c < 58 ? 4 : p.c < 74 ? 5 : 6;
    return Math.abs(p.c - 50) <= ((p.r - 50) / 21) * 6.7 ? 8 : p.c < 50 ? 1 : 7;
  }
  const c = s === "L" ? p.c : 100 - p.c;
  const th = (Math.atan2(c - 10, p.r - 50) * 180) / Math.PI;
  return 1 + CONO_L.filter((b) => th > b).length;
}
function poligoniConi(s) {
  if (s === "C") {
    const R = (a, b) => [[a, 71], [b, 71], [b, 90], [a, 90]];
    return { 1: [[10, 50], [50, 50], [43.3, 71], [10, 71]], 8: [[50, 50], [56.7, 71], [43.3, 71]], 7: [[50, 50], [90, 50], [90, 71], [56.7, 71]],
      2: R(10, 26), 3: R(26, 42), 4: R(42, 58), 5: R(58, 74), 6: R(74, 90) };
  }
  const E = (g) => {
    if (g <= 0) return [10, 90];
    if (g >= 90) return [90, 50];
    const t = Math.tan((g * Math.PI) / 180), c = 10 + 40 * t;
    return c <= 90 ? [c, 90] : [90, 50 + 80 / t];
  };
  const b = [0, ...CONO_L, 90], out = {};
  for (let k = 1; k <= 7; k++) {
    const e0 = E(b[k - 1]), e1 = E(b[k]), P = [[10, 50], e0];
    if (e0[1] === 90 && e1[0] === 90 && e1[1] < 90) P.push([90, 90]);
    P.push(e1);
    out[k] = s === "R" ? P.map(([c, r]) => [100 - c, r]) : P;
  }
  return out;
}
const svgPt = ([c, r]) => [c, (100 - r) * 2];
const punti = (P) => P.map((p) => svgPt(p).map((x) => x.toFixed(1)).join(",")).join(" ");
/* Foglio Coni (funzioni dei coni di DV4, nel tema dell'app): un campetto per combinazione (o per posto, giocatore…),
 * un cuneo staccato dal punto di partenza per ogni cono usato, pieno dalla soglia in su e tenue sotto, coni sotto la
 * soglia minima nascosti, in fondo al cuneo colpi e %, freccia della rincorsa nel colore della combinazione,
 * sotto i giocatori e H/P/T. */
const CONI_COL = { cuneo: "#9f86ff", bordo: "#cbbeff", freccia: "#ffb870", origine: "#ffb870" };
// dal centro i coni 2-6 sono in fondo al campo: il cuneo va dal punto di partenza al loro lato di fondo
const FONDO_C = { 1: [[10, 50], [10, 71]], 8: [[43.3, 71], [56.7, 71]], 7: [[90, 71], [90, 50]],
  2: [[10, 90], [26, 90]], 3: [[26, 90], [42, 90]], 4: [[42, 90], [58, 90]], 5: [[58, 90], [74, 90]], 6: [[74, 90], [90, 90]] };
const APICE = { L: [10, 50], R: [90, 50], C: [50, 50] };
function comboDi(a) { return ((A.dati[a.path] || {}).tab_combinazioni || []).find((c) => c.codice === a.combinazione); }
function origineConi(L, sch) {
  const P = L.map((a) => Campo.pt(a.p0) || Campo.pt((comboDi(a) || {}).punto)).filter(Boolean);
  if (!P.length) return APICE[sch];
  return [P.reduce((t, p) => t + p.c, 0) / P.length, P.reduce((t, p) => t + p.r, 0) / P.length];
}
function etichettaCono(x, y, M, n) {
  const p = pct(M.length, n), t1 = O.cEtich === "p" ? `${p}%` : M.length, t2 = O.cEtich === "np" ? `${p}%` : "";
  return `<text x="${x.toFixed(1)}" y="${(t2 ? y - 1 : y + 2).toFixed(1)}" class="cn">${t1}</text>${t2 ? `<text x="${x.toFixed(1)}" y="${(y + 5).toFixed(1)}" class="cp">${t2}</text>` : ""}`;
}
function numIn(id, testo, val, suf) {
  return `<label class="small">${testo}<input type="number" id="${id}" min="0" max="100" step="1" value="${val}" class="o-num">${suf}</label>`;
}
function chkIn(id, testo, val) { return `<label class="small o-chk"><input type="checkbox" id="${id}" ${val ? "checked" : ""}>${testo}</label>`; }
function coni() {
  const per = [["", "posto d'attacco"], ["combinazione", "combinazione"], ["giocatore", "giocatore"], ["rotazione", "rotazione"], ["fase", "fase"], ["set", "set"]];
  $("#opz").innerHTML = sel("o-cper", "Un campo per", per, O.cper) +
    (O.cper === "combinazione" || O.cper === "giocatore" ? sel("o-cord", "Ordine", [["posto", "posto d'attacco"], ["uso", "utilizzo"], ["codice", "codice"]], O.cord || "posto") : "") +
    numIn("o-cmin", "Nascondi i coni sotto", O.cMin, "%") + numIn("o-calto", "Colore pieno da", O.cAlto, "%") +
    sel("o-cetich", "Etichetta", [["np", "colpi e %"], ["n", "solo colpi"], ["p", "solo %"]], O.cEtich) +
    chkIn("o-cgioc", "Giocatori", O.cGioc) + chkIn("o-cfrec", "Freccia della rincorsa", O.cFreccia);
  const cambia = (id, k, f) => { $(id).onchange = (e) => { O[k] = f(e.target); salvaOpz(); disegna(); }; };
  const pc = (el) => Math.max(0, Math.min(100, Math.round(Number(el.value) || 0)));
  if ($("#o-cord")) cambia("#o-cord", "cord", (el) => el.value);
  cambia("#o-cper", "cper", (el) => el.value); cambia("#o-cmin", "cMin", pc); cambia("#o-calto", "cAlto", pc);
  cambia("#o-cetich", "cEtich", (el) => el.value);
  cambia("#o-cgioc", "cGioc", (el) => el.checked); cambia("#o-cfrec", "cFreccia", (el) => el.checked);
  DET.clear();
  const L = A.vista.filter((a) => "SA".includes(a.fondamentale));
  if (!L.length) { $("#foglio").innerHTML = `<div class="empty">Coni disponibili solo per attacco e battuta: selezionare uno dei due fondamentali nel filtro.</div>`; EXP = null; return; }
  const C = CONI_COL;
  const base = O.cper ? raggruppa(L, O.cper) : [{ nome: "", L }];
  // ogni campetto ha un solo schema: si divide per posto d'attacco (o zona di battuta)
  const gruppi = [];
  const ord = ["AL", "AC", "AR", "S5", "S7", "S6", "S9", "S1", "S?"];
  for (const g of base) {
    const sotto = new Map();
    for (const a of g.L) {
      const k = a.fondamentale === "S" ? "S" + (a.partenza || "?") : "A" + schema(a);
      if (!sotto.has(k)) sotto.set(k, []);
      sotto.get(k).push(a);
    }
    const piu = sotto.size > 1;
    for (const [k, M] of [...sotto.entries()].sort((x, y) => ord.indexOf(x[0]) - ord.indexOf(y[0]))) {
      const t = k[0] === "S" ? `battuta da zona ${k[1]}` : SCHEMA_T[k[1]];
      const codice = O.cper === "combinazione" ? g.k || "—" : O.cper === "rotazione" ? (g.k ? "P" + g.k : "—") : O.cper === "giocatore" ? String(M[0].giocatore ?? "") : "";
      const descr2 = O.cper === "combinazione" ? descr(M[0].path, g.k) : O.cper === "giocatore" ? M[0].nome || "" : O.cper && O.cper !== "rotazione" ? g.nome : "";
      const titolo = !O.cper ? t[0].toUpperCase() + t.slice(1) : [descr2, piu || O.cper !== "combinazione" ? t : ""].filter(Boolean).join(" · ");
      gruppi.push({ k: g.k, nome: [codice, titolo].filter(Boolean).join(" "), codice, titolo, L: M, sch: k, tot: g.L.length });
    }
  }
  const { gruppi: G0, cls } = perCampo(gruppi, O.cper);
  const G = ordinaConi(G0);
  EXP = { nome: "Coni", righe: [["Campo", "Cono / zona", "Colpi", "%", "#%", "Eff", "Ind"]] };
  const leg = `<span class="cleg" style="background:${C.cuneo}"></span>da ${O.cAlto}% <span class="cleg" style="background:${C.cuneo};opacity:.35"></span>sotto ${O.cAlto}%` +
    (O.cMin ? ` · nascosti i coni sotto ${O.cMin}%` : "");
  $("#foglio").innerHTML = `<div class="small an-nota">${leg} · clic su un cono per le azioni</div><div class="campi coni ${cls}">` +
    G.map((g) => {
      const n = g.L.length, r = riepilogo(g.L), fuori = [], nascosti = [];
      let inner = "", eti = "";
      const regione = (P, M, etich) => {
        const p = (M.length / n) * 100;
        EXP.righe.push([g.nome, etich, M.length, pct(M.length, n) + "%", fmtP(riepilogo(M).pf), fmtP(eff(M)), fmtI(ind(M))]);
        if (p < O.cMin) { nascosti.push(...M); return false; }
        inner += `<polygon points="${punti(P)}" fill="${C.cuneo}" fill-opacity="${p >= O.cAlto ? 0.85 : 0.32}" stroke="${C.bordo}" stroke-width=".35" stroke-linejoin="round" ${det(M, `${g.nome} · ${etich}`)}/>`;
        return true;
      };
      let righe, o;
      if (g.sch[0] === "A") {
        const sch = g.sch[1], pol = poligoniConi(sch), per = {};
        for (const a of g.L) { const k = cono(a); if (k) (per[k] = per[k] || []).push(a); else fuori.push(a); }
        o = origineConi(g.L, sch);
        const K = 0.9;                                            // il cuneo si ferma prima del fondo, come in DV4
        const verso = ([c, rr]) => [o[0] + (c - o[0]) * K, o[1] + (rr - o[1]) * K];
        // i coni più grandi sotto, così quelli stretti restano cliccabili
        for (const k of Object.keys(per).sort((x, y) => per[y].length - per[x].length)) {
          const M = per[k], fondo = (sch === "C" ? FONDO_C[k] : pol[k].slice(1)).map(verso);
          if (!regione([o, ...fondo], M, "cono " + k)) continue;
          const m = fondo.length === 3 ? fondo[1] : [(fondo[0][0] + fondo[fondo.length - 1][0]) / 2, (fondo[0][1] + fondo[fondo.length - 1][1]) / 2];
          const [x, y] = svgPt(m);
          eti += etichettaCono(Math.max(6, Math.min(94, x)), y, M, n);
        }
        righe = [Math.min(30, o[1] - 10), 92];
      } else {
        // battuta: zone di arrivo nel campo avversario
        const RIG = [50, 50 + 40 / 3, 50 + 80 / 3, 90], COLS = [10, 10 + 80 / 3, 10 + 160 / 3, 90], Z = [["2", "3", "4"], ["9", "8", "7"], ["1", "6", "5"]];
        const per = {};
        for (const a of g.L) { const z = a.arrivo; if (z && "123456789".includes(z)) (per[z] = per[z] || []).push(a); else fuori.push(a); }
        const p0 = Campo.pt((g.L.find((a) => a.p0) || {}).p0 || ScoutEngine.puntoPartenza("S", g.sch[1])) || { r: 6, c: 50 };
        o = [p0.c, p0.r];
        Z.forEach((riga, b) => riga.forEach((z, c) => {
          const M = per[z] || [];
          if (!M.length) return;
          const pol = [[COLS[c], RIG[b]], [COLS[c + 1], RIG[b]], [COLS[c + 1], RIG[b + 1]], [COLS[c], RIG[b + 1]]];
          if (!regione(pol, M, "zona " + z)) return;
          const [x, y] = svgPt([(COLS[c] + COLS[c + 1]) / 2, (RIG[b] + RIG[b + 1]) / 2]);
          eti += etichettaCono(x, y, M, n);
        }));
        righe = [2, 92];
      }
      // punto di partenza e freccia della rincorsa (colore e lato della combinazione, se è una sola)
      const [ox, oy] = svgPt(o), cb = new Set(g.L.map((a) => a.combinazione)).size === 1 ? comboDi(g.L[0]) : null;
      if (O.cFreccia && g.sch[0] === "A") {
        const dx = cb ? (cb.lato === "L" ? -9 : cb.lato === "R" ? 9 : 0) : g.sch[1] === "R" ? -9 : g.sch[1] === "L" ? 9 : 0;
        inner += Campo.freccia(ox + dx, oy + 15, ox + dx * 0.15, oy + 2, cb ? tcolor(cb.colore) : C.freccia, 1.6);
      }
      inner += `<circle cx="${ox.toFixed(1)}" cy="${oy.toFixed(1)}" r="1.4" fill="${C.origine}"/>` + eti;
      const st = (M) => { const q = riepilogo(M); return [q.n, q.c["#"], fmtP(q.pf), q.c["="], q.c["/"]]; };
      const gioc = O.cGioc ? raggruppa(g.L, "giocatore").map((p) => `<tr ${det(p.L, `${g.nome} · ${p.nome}`)}><td class="n">${p.L[0].giocatore ?? ""}</td><td class="nm">${esc(p.L[0].nome || "")}</td>${st(p.L).map((v) => `<td class="n">${v}</td>`).join("")}</tr>`).join("") : "";
      const hptD = (M) => { const k = M.length || 1, c = (s) => M.filter((a) => a.est === s).length; return ["H", "P", "T"].map((s) => `${s}: ${pct(c(s), k)}% (${c(s)})`).join(" · "); };
      return `<div class="campo-c" ${det(g.L, g.nome)}>
        <div class="cc-h"><b>${g.codice ? `<span class="ccod">${esc(g.codice)}</span> ` : ""}${esc(g.titolo)}</b>${testata(r)}<span class="m"># <b>${r.c["#"]}</b></span><span class="m">= <b>${r.c["="]}</b></span><span class="m">/ <b>${r.c["/"]}</b></span></div>
        <div class="coni-svg">${Campo.svg(inner, { righe, etichette: false, zone: g.sch[0] !== "A" })}</div>
        ${gioc ? `<table class="cgioc">${gioc}</table>` : ""}
        <div class="small cc-f">${g.sch[0] === "A" ? hptD(g.L) : ""}${nascosti.length ? `<span ${det(nascosti, g.nome + " · coni nascosti")}> · nascosti: ${nascosti.length}</span>` : ""}${fuori.length ? `<span ${det(fuori, g.nome + " · senza cono")}> · senza ${g.sch[0] === "A" ? "cono" : "zona"}: ${fuori.length}</span>` : ""}</div></div>`;
    }).join("") + "</div>";
}

/* ---- Combinazioni: righe = giocatori, colonne = combinazioni (solo attacchi) */
function combinazioni() {
  $("#opz").innerHTML = `<span class="small">Solo gli attacchi del filtro</span>`;
  DET.clear();
  const L = A.vista.filter((a) => a.fondamentale === "A");
  if (!L.length) { $("#foglio").innerHTML = vuoto(); EXP = null; return; }
  const combo = raggruppa(L, "combinazione").sort((x, y) => (x.k ? 0 : 1) - (y.k ? 0 : 1) || y.L.length - x.L.length);
  const righe = [{ nome: "Squadra", L, tot: true }, ...raggruppa(L, "giocatore")];
  const cella = (M, t) => {
    if (!M.length) return `<td class="n"><span class="z">·</span></td><td class="n"></td><td class="n"></td>`;
    const r = riepilogo(M);
    return `<td class="n" ${det(M, t)}><b>${r.n}</b></td><td class="n eff">${fmtP(r.eff)}</td><td class="n">${fmtP(r.pf)}</td>`;
  };
  const h1 = `<tr><th rowspan="2">Giocatore</th><th class="n" colspan="3">Totale</th>${combo.map((c) => `<th class="n cb" colspan="3" title="${esc(c.nome)}">${esc(c.k || "senza")}<span>${esc(descr(c.L[0].path, c.k))}</span></th>`).join("")}</tr>`;
  const h2 = `<tr>${[{}, ...combo].map(() => `<th class="n">N</th><th class="n">Eff</th><th class="n">#%</th>`).join("")}</tr>`;
  const body = righe.map((r) => `<tr class="${r.tot ? "tot" : ""}"><td>${esc(r.nome)}</td>${cella(r.L, r.nome)}${combo.map((c) => cella(r.L.filter((a) => a.combinazione === c.k), `${r.nome} · ${c.k || "senza combinazione"}`)).join("")}</tr>`).join("");
  $("#foglio").innerHTML = `<div class="scroll-x"><table class="an-tab comb">${h1}${h2}${body}</table></div>`;
  EXP = { nome: "Combinazioni", righe: [["Giocatore", "Combinazione", "N", "Eff", "#%"]] };
  for (const r of righe) for (const c of [{ k: null }, ...combo]) {
    const M = c.k === null ? r.L : r.L.filter((a) => a.combinazione === c.k);
    if (M.length) EXP.righe.push([r.nome, c.k === null ? "totale" : c.k || "senza", M.length, fmtP(eff(M)), fmtP(riepilogo(M).pf)]);
  }
}

/* ---- Basi: alzate con chiamata del palleggiatore; per ogni chiamata a chi va la palla (F C B P S) e come finisce l'attacco */
function basi() {
  $("#opz").innerHTML = sel("o-bper", "Un campo per", [["", "chiamata"], ["rotazione", "rotazione"]], O.bper || "")
    + `<span class="small">Alzate con chiamata del filtro (fondamentale del filtro ignorato)</span>`;
  $("#o-bper").onchange = (e) => { O.bper = e.target.value; salvaOpz(); disegna(); };
  DET.clear();
  const tieni = (a) => a.fondamentale === "E" && a.chiamata && passa(a, ["skill", "eval", "tipo", "est"]);
  const L = A.azioni.filter(tieni);
  if (!L.length) { $("#foglio").innerHTML = `<div class="empty">Nessuna alzata con chiamata (K1, KC…) con questo filtro.</div>`; EXP = null; return; }
  const tab = {};
  for (const p of new Set(L.map((a) => a.path))) for (const k of (A.dati[p].tab_chiamate || [])) if (!tab[k.codice]) tab[k.codice] = k;
  if (O.bper === "rotazione") return basiPerRotazione(L, tab);
  const gruppi = [{ k: "", nome: "Tutte le chiamate", L }, ...[...new Set(L.map((a) => a.chiamata))].map((k) => ({ k, nome: k, L: L.filter((a) => a.chiamata === k) }))
    .sort((x, y) => y.L.length - x.L.length)];
  const DOVE = [["F", "front"], ["C", "centro"], ["B", "back"], ["P", "pipe"], ["S", "palleggiatore"]];
  EXP = { nome: "Basi", righe: [["Chiamata", "A", "N", "%", "#% attacco", "Eff attacco"]] };
  for (const g of gruppi) for (const [d] of DOVE) {
    const M = g.L.filter((a) => a.servito === d), att = M.map((a) => a.att).filter(Boolean);
    if (M.length) EXP.righe.push([g.nome, d, M.length, pct(M.length, g.L.length) + "%", fmtP(riepilogo(att).pf), fmtP(eff(att))]);
  }
  $("#foglio").innerHTML = `<div class="small an-nota">Per ogni chiamata: disegno della chiamata, dove alza il palleggiatore (zona di partenza dell'attacco che segue, % e numero; bordata la più usata), a chi va la palla e il #% / Eff dell'attacco che segue</div><div class="campi basi">` +
    gruppi.map((g) => {
      const k = tab[g.k];
      const dis = k ? Campo.svg(Campo.chiamata(k, { w: 1.6 }), { righe: [28, 62], etichette: false }) : "";
      const righe = DOVE.map(([d, t]) => {
        const M = g.L.filter((a) => a.servito === d);
        if (!M.length) return "";
        const att = M.map((a) => a.att).filter(Boolean), r = riepilogo(att);
        return `<tr ${det(att.length ? att : M, `${g.nome} · ${t}`)}><td><b>${d}</b> ${t}</td><td class="n"><b>${M.length}</b></td><td class="n">${pct(M.length, g.L.length)}%</td>
          <td class="n">${fmtP(r.pf)}</td><td class="n eff">${fmtP(r.eff)}</td></tr>`;
      }).join("");
      return `<div class="campo-c" ${det(g.L.map((a) => a.att || a), g.nome)}><div class="cc-h"><b>${esc(g.nome)}</b>${g.k ? `<span class="small">${esc(descr(g.L[0].path, g.k))}</span>` : ""}
          <span class="m">N <b>${g.L.length}</b></span><span class="m"><b>${pct(g.L.length, L.length)}%</b></span></div>
        ${dis ? `<div class="basi-svg">${dis}</div>` : ""}
        <div class="small an-sotto">Dove alza</div>${grigliaDistribuzione(g.L, g.nome)}
        <table class="an-tab mini"><tr><th>a</th><th class="n">N</th><th class="n">%</th><th class="n">#%</th><th class="n">Eff</th></tr>${righe}</table></div>`;
    }).join("") + "</div>";
}

/* Basi per rotazione (l'utente 2026-10-15: "non vedo l'opzione per vedere le basi per rotazione"): un campo per
 * rotazione del palleggiatore della squadra che alza (P4 P3 P2 sopra, P5 P6 P1 sotto, come in campo); in ogni campo
 * le chiamate per uso con N, % sulle alzate della rotazione, distribuzione F C B P S e #% / Eff dell'attacco che segue. */
function basiPerRotazione(L, tab) {
  const DOVE = ["F", "C", "B", "P", "S"];
  EXP = { nome: "Basi per rotazione", righe: [["Rotazione", "Chiamata", "N", "%", ...DOVE.map((d) => d + " %"), "#% attacco", "Eff attacco"]] };
  const campi = ROT_CAMPO.map((r) => {
    const R = L.filter((a) => String(a.rotazione) === r);
    const ch = [...new Set(R.map((a) => a.chiamata))].map((k) => ({ k, M: R.filter((a) => a.chiamata === k) })).sort((x, y) => y.M.length - x.M.length);
    const righe = ch.map(({ k, M }) => {
      const att = M.map((a) => a.att).filter(Boolean), rr = riepilogo(att);
      const dist = DOVE.map((d) => { const n = M.filter((a) => a.servito === d).length; return n ? `<span class="bd"><b>${d}</b> ${pct(n, M.length)}</span>` : ""; }).join("");
      EXP.righe.push(["P" + r, k, M.length, pct(M.length, R.length) + "%", ...DOVE.map((d) => pct(M.filter((a) => a.servito === d).length, M.length) + "%"), fmtP(rr.pf), fmtP(rr.eff)]);
      return `<tr ${det(att.length ? att : M, `P${r} · ${k}`)}><td><b>${esc(k)}</b> <span class="small">${esc(tab[k] ? tab[k].descrizione || "" : "")}</span><div class="bdist">${dist}</div></td>
        <td class="n"><b>${M.length}</b></td><td class="n">${pct(M.length, R.length)}%</td><td class="n">${fmtP(rr.pf)}</td><td class="n eff">${fmtP(rr.eff)}</td></tr>`;
    }).join("");
    return `<div class="campo-c" ${R.length ? det(R.map((a) => a.att || a), "P" + r) : ""}><div class="cc-h"><b>P${r}</b><span class="small">palleggiatore in P${r}</span>
        <span class="m">N <b>${R.length}</b></span><span class="m"><b>${pct(R.length, L.length)}%</b></span></div>
      ${R.length ? `<div class="small an-sotto">Dove alza</div>${grigliaDistribuzione(R, "P" + r)}` : ""}
      ${R.length ? `<table class="an-tab mini"><tr><th>Chiamata · a</th><th class="n">N</th><th class="n">%</th><th class="n">#%</th><th class="n">Eff</th></tr>${righe}</table>` : `<div class="small" style="padding:8px">Nessuna alzata con chiamata</div>`}</div>`;
  });
  const senza = L.filter((a) => !ROT_CAMPO.includes(String(a.rotazione))).length;
  $("#foglio").innerHTML = `<div class="small an-nota">Un campo per rotazione del palleggiatore (P4 P3 P2 sopra, P5 P6 P1 sotto): dove alza in quella rotazione (zona di partenza dell'attacco che segue). Per ogni chiamata: N, % sulle alzate della rotazione, a chi va la palla (F C B P S) e #% / Eff dell'attacco che segue${senza ? ` · ${senza} alzate senza rotazione escluse` : ""}</div>`
    + `<div class="campi basi rot3">${campi.join("")}</div>`;
}

// ------------------------------------------------------------------ azioni della cella e video
function apriDet(el) {
  const d = DET.get(el.dataset.det);
  if (!d) return;
  A.det = d.L.slice().sort((x, y) => cmp([-data2n(x.pdata), x.path, x.riga], [-data2n(y.pdata), y.path, y.riga]));
  A.detI = -1;
  $("#det-tit").textContent = d.titolo;
  $("#det-n").textContent = `${A.det.length} azioni`;
  $("#det").classList.remove("hidden");
  $("#det-elenco").innerHTML = A.det.map((a, i) => `<div class="riga" data-i="${i}">
      <span class="t">${esc(a.pdata || "")}</span><span class="t">set ${a.set} · ${esc(a.punteggio)}</span>
      <span class="cod ${a.squadra === "*" ? "home" : "away"}">${esc(a.codice.replace(/~+$/, ""))}</span>
      <span class="d">${esc(a.nome || "")} · ${esc(a.avversario ? "vs " + a.avversario : "")}</span>
      <span class="t">${a.t !== null && a.t !== undefined ? fmtT(a.t) : "senza tempo"}</span></div>`).join("");
  $$("#det-elenco .riga").forEach((r) => r.onclick = () => guarda(Number(r.dataset.i)));
  $("#v-msg").textContent = "Clic su un'azione per la riproduzione";
}
$("#det-x").onclick = () => { $("#det").classList.add("hidden"); video.pause(); };
function fmtT(t) { const m = Math.floor(t / 60), s = Math.round(t % 60); return `${m}:${String(s).padStart(2, "0")}`; }
let fine = null;
function guarda(i) {
  const a = A.det[i];
  if (!a) return;
  A.detI = i;
  $$("#det-elenco .riga").forEach((r) => r.classList.toggle("cur", Number(r.dataset.i) === i));
  const d = A.dati[a.path];
  if (!d || !d.video_url || a.t === null || a.t === undefined) { video.pause(); $("#v-msg").textContent = !d || !d.video_url ? "Video della partita non collegato" : "Azione senza timecode"; return; }
  $("#v-msg").textContent = a.partita;
  const vai = () => { video.currentTime = Math.max(0, a.t - 3); video.play().catch(() => {}); fine = a.t + 4; };
  if (video.dataset.src !== d.video_url) { video.dataset.src = d.video_url; video.src = d.video_url; video.addEventListener("loadedmetadata", vai, { once: true }); }
  else vai();
}
// a fine spezzone si passa all'azione dopo
video.addEventListener("timeupdate", () => { if (fine !== null && video.currentTime >= fine) { fine = null; if (A.detI + 1 < A.det.length) guarda(A.detI + 1); else video.pause(); } });

// ------------------------------------------------------------------ esportazione
function daTabella(t) {
  // numero e valore piccolo accanto (percentuale, numero di azioni) staccati: "498 (39%)", non "49839%"
  const testo = (td) => {
    const c = td.cloneNode(true);
    c.querySelectorAll("i").forEach((x) => { if (td.classList.contains("n")) x.textContent = ` (${x.textContent})`; });
    c.querySelectorAll("span").forEach((x) => x.prepend(" "));
    return c.textContent.replace(/\s+/g, " ").trim();
  };
  return [...t.querySelectorAll("tr")].map((tr) => [...tr.children].map(testo));
}
function descriviFiltro(modello = false) {
  const v = (k, nomi) => [...F[k]].map((x) => (nomi ? nomi[x] || x : x)).join(", ");
  const parti = [];
  if (!tutte() && F.chi.size === 1) parti.push(F.chi.has("avversari") ? "avversari" : modello ? "squadra" : F.squadra);
  if (F.skill.size) parti.push(v("skill", SKILL));
  if (F.fatt.size) parti.push(v("fatt"));
  if (F.eval.size) parti.push("valutazione " + [...F.eval].map((x) => VAL_T[x]).join(" "));
  if (F.tipo.size) parti.push(v("tipo", TIPO));
  if (F.est.size) parti.push(v("est", EST));
  if (F.fase.size) parti.push(v("fase"));
  if (F.ric.size) parti.push("ricezione " + [...F.ric].map((x) => VAL_T[x]).join(" "));
  if (F.rot.size) parti.push([...F.rot].map((r) => "P" + r).join(" "));
  if (F.set.size) parti.push("set " + v("set"));
  if (F.pda !== "" || F.pa !== "") parti.push(`punteggio ${F.pda || 0}–${F.pa || "…"}`);
  if (F.giocatore.size && !modello) parti.push([...F.giocatore].map((k) => { const a = A.azioni.find((x) => chiave(x) === k); return a ? `${a.giocatore} ${a.nome}` : k; }).join(", "));
  if (F.combo.size) parti.push(v("combo"));
  if (Regole.attive(F.regole).length) parti.push(Regole.riassunto(F.regole));
  return parti.join(" · ");
}
$("#b-excel").onclick = () => {
  if (!EXP || EXP.righe.length < 2) return toast("Nessun dato da esportare con questo filtro", true);
  // CSV con il punto e virgola (Excel in italiano lo apre a colonne), con squadra e filtro in cima
  const righe = [[`${EXP.nome} · ${tutte() ? "tutte le squadre" : F.squadra} · ${new Set(A.vista.map((a) => a.path)).size} partite`], [descriviFiltro()], [], ...EXP.righe];
  const csv = "﻿" + righe.map((r) => r.map((c) => `"${String(c ?? "").replace(/"/g, '""')}"`).join(";")).join("\r\n");
  const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
  const el = document.createElement("a");
  el.href = url; el.download = `Analisi ${EXP.nome} - ${tutte() ? "tutte" : F.squadra}.csv`.replace(/[\\/:*?"<>|]/g, "");
  document.body.appendChild(el); el.click(); el.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
  toast("File salvato nella cartella Download");
};
$("#b-stampa").onclick = () => {
  const partite = [...new Set(A.vista.map((a) => a.partita))];
  const nome = FOGLI[O.foglio];
  $("#stampa-tit").innerHTML = `<h2>${esc(nome)} · ${esc(tutte() ? "tutte le squadre" : F.squadra)}</h2>
    <div>${esc(descriviFiltro())}</div><div class="pp">${partite.length} partite: ${esc(partite.join(" · "))}</div>`;
  window.print();
};

// ------------------------------------------------------------------ squadre con più nomi
/* proposte: nomi simili (stesse parole in altro ordine, o le parole di uno contenute nell'altro: "CICLOPE BRONTE" /
 * "CICLOPE BRONTE VOLLEY") oppure stessa rosa (almeno il 70% dei giocatori, numero e cognome, della rosa più corta:
 * "PALERMO" / "BUILDUP VOLO PALERMO", 2026-10-21); più "Unisci a mano" per tutti gli altri casi.
 * Decide l'utente; i file non cambiano. */
/* solo i nomi dei file selezionati (richiesta dell'utente 2026-11-17): proposte e unione manuale fra questi;
 * le unioni con nomi fuori dalla selezione non compaiono e restano invariate al salvataggio. */
function nomiSelezione() {
  const n = {};
  for (const f of A.partite || []) for (const t of [f.casaFile, f.ospiteFile]) if (t) n[t] = (n[t] || 0) + 1;
  return n;
}
function proposteAlias(rose) {
  const nomi = Object.keys(A.nSel);
  const parole = (n) => new Set(n.toLowerCase().replace(/[^a-z0-9àèéìòù ]/g, " ").split(/\s+/).filter((w) => w.length > 1));
  const P = {}, perche = {}, trova = (x) => (P[x] === x ? x : (P[x] = trova(P[x])));
  const unisci = (x, y, m) => { P[trova(x)] = trova(y); if (m) perche[x + "|" + y] = m; };
  nomi.forEach((n) => (P[n] = n));
  for (let i = 0; i < nomi.length; i++) for (let j = i + 1; j < nomi.length; j++) {
    const a = parole(nomi[i]), b = parole(nomi[j]), [pic, gr] = a.size <= b.size ? [a, b] : [b, a];
    if (pic.size >= 2 && [...pic].every((w) => gr.has(w))) { unisci(nomi[i], nomi[j], "nome simile"); continue; }
    const ra = new Set(rose[nomi[i]] || []), rb = rose[nomi[j]] || [], min = Math.min(ra.size, rb.length);
    const comuni = rb.filter((g) => ra.has(g)).length;
    if (min >= 6 && comuni / min >= 0.7) unisci(nomi[i], nomi[j], `stessa rosa: ${comuni} giocatori su ${min}`);
  }
  for (const [n, c] of Object.entries(ALIAS)) if (P[n] !== undefined && P[c] !== undefined) unisci(n, c, "già uniti");
  return { P, perche, trova, nomi };
}
$("#b-alias").onclick = async () => {
  let rose = {};
  try { rose = (await api("/api/alias-squadre?stagione=" + encodeURIComponent(A.stagione))).rose || {}; } catch { /* solo i nomi */ }
  A.nSel = nomiSelezione();
  if (!Object.keys(A.nSel).length) return toast("Nessun file selezionato", true);
  const nf = (n) => (A.nSel[n] ? `${A.nSel[n]} file selezionat${A.nSel[n] === 1 ? "o" : "i"}` : "non nei file selezionati");
  const U = proposteAlias(rose), acceso = {}, nomeScelto = {};
  const gruppi = () => {
    const G = {};
    U.nomi.forEach((n) => { (G[U.trova(n)] = G[U.trova(n)] || []).push(n); });
    return Object.values(G).filter((g) => g.length > 1);
  };
  const motivi = (g) => [...new Set(Object.entries(U.perche).filter(([k]) => g.includes(k.split("|")[0])).map(([, m]) => m))].join(" · ");
  const chiave = (g) => g.slice().sort().join("|");
  const disegna = () => {
    const GG = gruppi();
    $("#al-gruppi").innerHTML = GG.length ? GG.map((g, i) => {
      const k = chiave(g), gia = g.map((n) => ALIAS[n]).find((c) => c && g.includes(c));
      if (acceso[k] === undefined) acceso[k] = !!gia;
      const scelto = nomeScelto[k] || gia || g.slice().sort((x, y) => (A.nomi[y] || 0) - (A.nomi[x] || 0) || y.length - x.length)[0];
      return `<div class="al-g"><label class="al-on-l"><input type="checkbox" class="al-on" data-k="${esc(k)}" ${acceso[k] ? "checked" : ""}> <b>Unisci</b></label>
        <div>${g.map((n) => `<div>${esc(n)} <span class="small">${nf(n)} · ${(rose[n] || []).length} giocatori</span></div>`).join("")}
          <div class="small">${esc(motivi(g))}</div></div>
        <label class="small">con il nome <select class="al-nome" data-k="${esc(k)}">${g.map((n) => `<option ${n === scelto ? "selected" : ""}>${esc(n)}</option>`).join("")}</select></label></div>`;
    }).join("") : `<p class="small">Nessun nome simile e nessuna rosa uguale: unione manuale qui sotto.</p>`;
    $$(".al-on").forEach((el) => (el.onchange = () => (acceso[el.dataset.k] = el.checked)));
    $$(".al-nome").forEach((el) => (el.onchange = () => (nomeScelto[el.dataset.k] = el.value)));
    $("#al-mano").innerHTML = U.nomi.slice().sort((x, y) => x.localeCompare(y)).map((n) =>
      `<label class="al-m"><input type="checkbox" value="${esc(n)}"> ${esc(n)} <span class="small">${nf(n)}</span></label>`).join("");
  };
  dialog(`<h2>Squadre con più nomi</h2>
    <p class="note">Nomi delle squadre nei ${(A.partite || []).length} file selezionati. I nomi uniti contano come una squadra sola in Analisi e Montaggi; i file .dvw non cambiano. Le unioni di squadre assenti da questi file restano invariate.</p>
    <div id="al-gruppi"></div>
    <h3 class="al-h">Unione manuale</h3>
    <div id="al-mano" class="al-mano"></div>
    <div class="row-actions"><button id="al-unisci">Unisci i nomi selezionati</button></div>
    <div class="row-actions"><div class="grow"></div><button onclick="chiudiDialog()">Annulla</button><button class="primary" id="al-ok">Salva</button></div>`);
  disegna();
  $("#al-unisci").onclick = () => {
    const sel = $$("#al-mano input:checked").map((el) => el.value);
    if (sel.length < 2) return toast("Selezionare almeno due nomi", true);
    sel.slice(1).forEach((n) => { if (U.trova(n) !== U.trova(sel[0])) { U.P[U.trova(n)] = U.trova(sel[0]); U.perche[n + "|" + sel[0]] = "unione manuale"; } });
    const g = gruppi().find((x) => x.includes(sel[0]));
    acceso[chiave(g)] = true;
    disegna();
  };
  $("#al-ok").onclick = async () => {
    // le unioni di nomi che non compaiono nei file caricati restano com'erano
    const nuovo = {}, visti = new Set(U.nomi);
    for (const [n, c] of Object.entries(ALIAS)) if (!visti.has(n) || !visti.has(c)) nuovo[n] = c;
    gruppi().forEach((g) => {
      const k = chiave(g);
      if (!acceso[k]) return;
      const c = $(`.al-nome[data-k="${CSS.escape(k)}"]`).value;
      g.forEach((n) => { if (n !== c) nuovo[n] = c; });
    });
    try { await api("/api/alias-squadre", { alias: nuovo }); } catch (e) { return toast("Salvataggio non riuscito: " + e.message, true); }
    store.set("an.squadra", nuovo[F.squadra] || F.squadra);
    if (sporca() && !(await perdere())) return;
    location.reload();
  };
};

// ------------------------------------------------------------------ Foglio Gara (foglio_gara.py)
/* L'utente 2026-11-12: "attualmente io faccio gli screen alle esportazioni e li copio nel mio excel di analisi [...]
 * a me serve solo copiare le immagini [...] dire cosa va e dove va". Un modello (stagioni/<nome>/fogli-gara.json) dice
 * per ogni riquadro: scheda e celle del file Excel, analisi salvata, quali campi (tutti / prima riga / seconda riga)
 * e, per i coni, il giocatore 1-4. Il server fa disegnare le analisi a Chrome senza finestra (modoFoglio) e le
 * incolla con Excel; il resto del file non cambia. */
const FG_PARTI = [["tutto", "tutti i campi"], ["1-3", "campi 1-3 (prima riga)"], ["4-6", "campi 4-6 (seconda riga)"], ["7-9", "campi 7-9 (terza riga)"]];

/* pagina aperta da Chrome senza finestra: disegna ogni riquadro con l'aspetto della stampa e dice dove stanno */
async function modoFoglio(t) {
  window.__fg = { msg: "caricamento delle partite" };
  try {
    const S = await api("/api/foglio/spec?t=" + encodeURIComponent(t));
    // aspetto della stampa (fondo bianco): le regole @media print valgono anche a schermo
    for (const sh of document.styleSheets) {
      let rr; try { rr = sh.cssRules; } catch { continue; }
      for (const r of rr) if (r.media && /print/.test(r.media.mediaText)) r.media.mediaText = "all";
    }
    document.body.classList.add("fg-modo");
    const out = document.createElement("div"); out.id = "fg-out"; document.body.prepend(out);
    A.stagione = S.stagione;
    await caricaFile();
    A.sel = new Set(S.files); usaScelta();
    const salvate = await Salvati.leggi("analisi", A.stagione);
    for (const [i, p] of S.posti.entries()) {
      window.__fg = { msg: `analisi ${i + 1} di ${S.posti.length}` };
      const v = salvate.find((x) => x.id === p.analisi);
      if (!v) throw new Error("Analisi salvata non trovata (eliminata?)");
      applicaModello(v);
      F.squadra = S.squadra && A.ord.includes(S.squadra) ? S.squadra : A.ord[0] || TUTTE;
      if (p.giocatore) F.giocatore = new Set([p.giocatore]);
      A.scelte = new Set(partiteSquadra().map((x) => x.path));
      await carica();
      const box = document.createElement("div");
      box.className = "fg-box"; box.dataset.id = p.id;
      const campi = $("#foglio .campi");
      if (campi) {
        let cc = [...campi.children].filter((x) => x.classList.contains("campo-c"));
        const m = /^(\d+)-(\d+)$/.exec(p.parte || "");
        if (m) cc = cc.slice(+m[1] - 1, +m[2]);
        const c = campi.cloneNode(false);
        c.classList.add("rot3");
        cc.forEach((x) => c.appendChild(x.cloneNode(true)));
        if (cc.length) box.appendChild(c);
        else { box.innerHTML = `<div class="fg-vuoto">Nessun campo per questo riquadro</div>`; box.dataset.vuoto = "1"; }
      } else if (A.vista.length || EXP) box.innerHTML = $("#foglio").innerHTML;
      else { box.innerHTML = `<div class="fg-vuoto">Nessuna azione con questo filtro</div>`; box.dataset.vuoto = "1"; }
      out.appendChild(box);
      /* stesse proporzioni del riquadro in Excel (p.ar = larghezza / altezza): se l'immagine è più bassa del riquadro
       * (una riga di coni in un'area alta) si stringe, così i campetti diventano più alti e riempiono l'area */
      if (p.ar > 0) {
        for (let k = 0; k < 4; k++) {
          await new Promise((r) => requestAnimationFrame(r));
          const r = box.getBoundingClientRect(), voluto = Math.round(r.height * p.ar);
          if (voluto >= r.width - 8) break;
          box.style.width = Math.max(560, voluto) + "px";
        }
      }
    }
    if (document.fonts) await document.fonts.ready;
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    const box = $$("#fg-out .fg-box").map((b) => {
      const r = b.getBoundingClientRect();
      return { id: b.dataset.id, vuoto: !!b.dataset.vuoto, x: Math.floor(r.left + scrollX), y: Math.floor(r.top + scrollY), w: Math.ceil(r.width), h: Math.ceil(r.height) };
    });
    window.__fg = { fatto: true, box };
  } catch (e) { window.__fg = { errore: e.message || String(e) }; }
}

/* giocatori della squadra nei file scelti, per numero di attacchi (per i riquadri "giocatore 1-4") */
async function giocatoriSquadra(sq) {
  F.squadra = sq;
  A.scelte = new Set(partiteSquadra().map((p) => p.path));
  await carica();
  const n = new Map();
  for (const a of A.azioni) {
    if (a.squadraNome !== sq || a.giocatore === null || a.giocatore === undefined) continue;
    const k = chiave(a), x = n.get(k) || { k, nome: `${a.giocatore} ${a.nome || ""}`.trim(), att: 0 };
    if (a.fondamentale === "A") x.att++;
    n.set(k, x);
  }
  return [...n.values()].sort((x, y) => y.att - x.att);
}

/* giocatore scritto nell'intestazione sopra un riquadro (es. "77  GINTOLI" nella riga sopra l'area): nei Fogli Gara
 * dell'utente ogni blocco ha la sua intestazione, e alcune schede hanno due giocatori (2026-11-12: "alcune schede
 * hanno due giocatori in una"). Prima numero + cognome, poi solo il cognome. */
const fgNorm = (x) => String(x || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toUpperCase().replace(/[^A-Z0-9 ]/g, " ").replace(/\s+/g, " ").trim();
function fgIntestazione(schede, scheda, area) {
  const s = schede.find((x) => x.nome === scheda), m = /^\$?[A-Za-z]+\$?(\d+)/.exec(area || "");
  if (!s || !m) return "";
  const r0 = +m[1];
  return [r0 - 1, r0 - 2].map((r) => (s.righe || {})[r] || "").filter(Boolean).join(" · ");
}
/* nome del giocatore = "Galipò F." (cognome + iniziale del nome, studio.players): nel foglio c'è solo il cognome,
 * quindi l'iniziale va tolta (2026-11-24, Letojanni: nessun giocatore riconosciuto per questo) */
const fgParti = (g) => {
  const [num, ...cg] = g.nome.split(" ");
  if (cg.length > 1 && /^\p{L}\.?$/u.test(cg[cg.length - 1])) cg.pop();
  return [num, fgNorm(cg.join(" "))];
};
function fgTrovaGioc(testo, gioc, soloNumero) {
  const t = " " + fgNorm(testo) + " ";
  if (t.trim() === "") return null;
  return gioc.find((g) => { const [n, c] = fgParti(g); return c.length > 2 && t.includes(` ${n} ${c} `); })
    // numero + cognome scritto in modo un po' diverso (es. "18 COSENTINO" nel foglio, "Consentino" nel file)
    || gioc.find((g) => { const [n, c] = fgParti(g); return c.length > 3 && new RegExp(` ${n} ${c.slice(0, 3)}`).test(t); })
    || (soloNumero ? null : gioc.find((g) => { const [, c] = fgParti(g); return c.length > 2 && t.includes(` ${c} `); })) || null;
}
/* giocatore del riquadro: intestazione nelle due righe sopra; se lì non c'è (es. "SCHEMI 4-6" sotto lo stesso
 * giocatore) la prima intestazione più in alto con numero e cognome */
function fgGiocArea(schede, scheda, area, gioc) {
  const g = fgTrovaGioc(fgIntestazione(schede, scheda, area), gioc);
  if (g) return g;
  const s = schede.find((x) => x.nome === scheda), m = /^\$?[A-Za-z]+\$?(\d+)/.exec(area || "");
  if (!s || !m) return null;
  for (let r = +m[1] - 3; r >= 3; r--) {
    const x = (s.righe || {})[r];
    if (!x || /^\s*(note|incolla)/i.test(x)) continue;
    const h = fgTrovaGioc(x, gioc, true);
    if (h) return h;
  }
  return null;
}

/* riquadri proposti dal nome delle schede (come il Foglio Gara dell'utente) e dalle immagini già incollate */
function proponiPosti(schede, salvate, gioc = []) {
  const per = (f, re) => salvate.filter((v) => (v.opz || {}).foglio === f && (!re || re.test(v.nome)));
  const dist = per("zone").filter((v) => (v.filtro || {}).skill?.includes("E"));
  const distR = dist.find((v) => !/contrat/i.test(v.nome)) || dist[0];
  const distC = dist.find((v) => /contrat/i.test(v.nome));
  const basi = per("basi")[0];
  /* coni: per ogni giocatore l'analisi che copre più attacchi suoi (opposto: X5 X6…, centrale: X1 X7 XC…) */
  const tuttiConi = per("coni"), coni = tuttiConi[0];
  const coniDi = (k) => {
    if (!k) return coni;
    const att = A.azioni.filter((a) => a.fondamentale === "A" && chiave(a) === k);
    let best = coni, mx = -1;
    for (const v of tuttiConi) {
      const cb = (v.filtro || {}).combo || [];
      const n = att.filter((a) => !cb.length || cb.includes(a.combinazione)).length;
      if (n > mx) { mx = n; best = v; }
    }
    return best;
  };
  const dirAree = (schede.find((s) => /direzion/i.test(s.nome) && s.immagini.length >= 2) || {}).immagini || ["A6:X20", "A26:X40"];
  /* senza immagini già incollate: i riquadri cominciano alle righe "Incolla qui…" del modello (nel Foglio Gara del
   * Letojanni le schede Direzioni 1 e 4 hanno "SCHEMI 1-3" e "Incolla" alla riga 8, non alla 6) */
  const incolla = (s) => Object.entries(s.righe || {}).filter(([, t]) => /^\s*incolla/i.test(t)).map(([r]) => +r)
    .sort((a, b) => a - b).map((r) => `A${r}:X${r}`);
  /* l'area vera del blocco, non quella dell'immagine già incollata (dopo un primo inserimento avrebbe le proporzioni
   * dell'immagine): dalla prima riga dell'area fino alla riga prima di "NOTE" sotto, colonne A-X */
  const blocco = (s, area, prima) => {
    const m = /^([A-Z]+)(\d+)(?::([A-Z]+)(\d+))?$/.exec(area || "");
    if (!m) return area;
    const r0 = +m[2], R = s.righe || {};
    // fine del blocco: la riga prima di "NOTE" o del titolo del blocco seguente ("Incolla qui…" non conta)
    const dopo = Object.keys(R).map(Number).filter((r) => r > r0 && r <= r0 + 40 && !/^\s*incolla/i.test(R[r])).sort((a, b) => a - b)[0];
    let r1 = dopo ? dopo - 1 : prima ? r0 + prima - 1 : +(m[4] || r0);
    if (!dopo && s.ultima) r1 = Math.min(r1, s.ultima);              // non oltre l'ultima riga della scheda
    return `A${r0}:X${Math.max(r1, r0)}`;
  };
  const blocchi = (s, aree) => {                                 // l'ultimo blocco senza fine alto come il precedente
    let h = 0;
    return aree.map((a) => { const b = blocco(s, a, h); const q = /(\d+):X(\d+)/.exec(b); if (q) h = +q[2] - +q[1] + 1; return b; });
  };
  const P = [];
  for (const s0 of schede) {
    const s = s0, im = blocchi(s, s.immagini.length ? s.immagini : incolla(s));
    if (/distribuz/i.test(s.nome)) {
      if (distR) P.push({ scheda: s.nome, area: im[0] || "A6:X20", analisi: distR.id, parte: "tutto", giocatore: "" });
      if (distC) P.push({ scheda: s.nome, area: im[1] || "A26:X39", analisi: distC.id, parte: "tutto", giocatore: "" });
    } else if (/basi/i.test(s.nome) && basi) {
      P.push({ scheda: s.nome, area: im[0] || "A7:X19", analisi: basi.id, parte: "1-3", giocatore: "" });
      P.push({ scheda: s.nome, area: im[1] || "A25:X37", analisi: basi.id, parte: "4-6", giocatore: "" });
    } else if (/direzion/i.test(s.nome) && coni) {
      // un blocco per intestazione: stesso giocatore sopra e sotto = campi 1-3 e 4-6; due giocatori = 1-3 ciascuno
      const ar = im.length >= 2 ? im.slice(0, 2) : blocchi(s, dirAree);
      const g = ar.map((a) => fgGiocArea(schede, s.nome, a, gioc));
      const stesso = g[0] && g[1] ? g[0].k === g[1].k : !g[0] && !g[1];
      ar.forEach((a, i) => P.push({ scheda: s.nome, area: a, analisi: coniDi(g[i] && g[i].k).id,
        parte: stesso && i === 1 ? "4-6" : "1-3", giocatore: "int" }));
    }
  }
  return P;
}

$("#sv-foglio").onclick = async () => {
  if (servonoFile()) return;
  const salvate = A.salvate.length ? A.salvate : await Salvati.leggi("analisi", A.stagione).catch(() => []);
  let modelli = await Salvati.leggi("fogli", A.stagione).catch(() => []);
  modelli.sort((a, b) => String(b.quando).localeCompare(String(a.quando)));
  let M = JSON.parse(JSON.stringify(modelli[0] || { id: null, nome: "Foglio Gara", file: "", posti: [] }));
  let schede = [], gioc = [], nSlot = 0;
  squadraCorrente();
  let squadra = F.squadra === TUTTE ? A.ord[0] : F.squadra;
  const scelti = () => store.get("fg.gioc." + squadra, []);
  dialog(`<h2>Foglio Gara</h2>
    <p class="note">Le analisi salvate diventano immagini incollate nel file Excel, nei riquadri indicati: le immagini già presenti in quell'area vengono sostituite, il resto del file non cambia (copia di sicurezza in <code>.spikelabs</code> accanto al file). Partite: i ${A.sel.size} file selezionati.</p>
    <div class="fg-riga"><label class="small">Modello <select id="fg-mod"></select></label><button id="fg-nuovo">Nuovo modello</button>
      <label class="small grow">Nome <input type="text" id="fg-nome"></label></div>
    <div class="fg-riga"><label class="small grow">File Excel <input type="text" id="fg-file" readonly placeholder="Nessun file selezionato"></label><button id="fg-scegli">Scegli…</button><button id="fg-rileggi" title="Rilegge schede e intestazioni del file (dopo averlo modificato in Excel)">Rileggi</button></div>
    <div class="fg-riga"><label class="small">Squadra analizzata <select id="fg-sq">${A.ord.map((t) => `<option ${t === squadra ? "selected" : ""}>${esc(t)}</option>`).join("")}</select></label>
      <span id="fg-gioc" class="fg-gioc"></span><button id="fg-gpiu" title="Giocatore scelto a mano, da usare nei riquadri">+ Giocatore</button></div>
    <h3 class="al-h">Riquadri</h3>
    <p class="small">Giocatore «dall'intestazione»: quello scritto nel foglio nella riga sopra il riquadro (es. «77 GINTOLI»), letto al momento dell'inserimento.</p>
    <div id="fg-posti"></div>
    <div class="row-actions"><button id="fg-piu">+ Riquadro</button><button id="fg-proponi" title="Riquadri dal nome delle schede (Distribuzione, Basi, Direzioni attacco) e dalle immagini già incollate">Proponi dalle schede</button></div>
    <div id="fg-esito" class="small"></div>
    <div class="row-actions"><div class="grow"></div><button onclick="chiudiDialog()">Chiudi</button><button id="fg-salva">Salva modello</button><button class="primary" id="fg-via">Incolla le immagini</button></div>`);
  $("#dlg .card").classList.add("fg-dlg");
  $("#dlg .card").style.maxWidth = "calc(100vw - 24px)";        // dialog() la limita a 760 px: la tabella dei riquadri non ci sta
  const opzA = (v) => salvate.map((x) => `<option value="${esc(x.id)}" ${x.id === v ? "selected" : ""}>${esc(x.nome)} · ${esc(FOGLI[(x.opz || {}).foglio] || "")}</option>`).join("");
  const chiDi = (p) => {                              // giocatore del riquadro (per mostrarlo e per l'inserimento)
    if (p.giocatore === "int") return fgGiocArea(schede, p.scheda, p.area, gioc);
    if (/^\d+$/.test(p.giocatore || "")) { const k = leggiGioc()[+p.giocatore - 1]; return gioc.find((g) => g.k === k) || null; }
    return null;
  };
  const disegnaPosti = () => {
    nSlot = Math.max(nSlot, ...M.posti.map((p) => (/^\d+$/.test(p.giocatore || "") ? +p.giocatore : 0)));
    const sk = (v) => (schede.length ? schede.map((s) => s.nome) : [v]).filter(Boolean);
    $("#fg-posti").innerHTML = M.posti.length ? `<table class="an-tab fg-tab"><tr><th>Scheda</th><th>Celle</th><th>Analisi salvata</th><th>Campi</th><th>Giocatore</th><th></th></tr>${M.posti.map((p, i) => {
      const g = p.giocatore ? chiDi(p) : null;
      const nota = p.giocatore === "int" ? (g ? `→ ${esc(g.nome)}` : `<span class="fs-doppi">${schede.length ? "nessun giocatore nell'intestazione" : "file non letto"}</span>`) : g ? `→ ${esc(g.nome)}` : "";
      return `<tr data-i="${i}">
        <td><select data-k="scheda">${sk(p.scheda).map((n) => `<option ${n === p.scheda ? "selected" : ""}>${esc(n)}</option>`).join("")}${p.scheda && schede.length && !sk().includes(p.scheda) ? `<option selected>${esc(p.scheda)}</option>` : ""}</select></td>
        <td><input type="text" data-k="area" value="${esc(p.area || "")}" placeholder="A6:X20" class="fg-area"></td>
        <td><select data-k="analisi"><option value="">—</option>${opzA(p.analisi)}</select></td>
        <td><select data-k="parte">${FG_PARTI.map(([v, t]) => `<option value="${v}" ${v === (p.parte || "tutto") ? "selected" : ""}>${t}</option>`).join("")}</select></td>
        <td><select data-k="giocatore"><option value="">—</option><option value="int" ${p.giocatore === "int" ? "selected" : ""}>dall'intestazione</option>${Array.from({ length: nSlot }, (_, j) => j + 1).map((n) => `<option value="${n}" ${String(n) === String(p.giocatore) ? "selected" : ""}>giocatore ${n}</option>`).join("")}</select>
          <div class="small">${nota}</div></td>
        <td><button class="fg-x" title="Rimuovi il riquadro">✕</button></td></tr>`;
    }).join("")}</table>`
      : `<p class="small">Nessun riquadro. «Proponi dalle schede» li ricava dal file, oppure «+ Riquadro».</p>`;
    $$("#fg-posti [data-k]").forEach((el) => (el.onchange = () => { M.posti[+el.closest("tr").dataset.i][el.dataset.k] = el.value.trim(); disegnaPosti(); }));
    $$("#fg-posti .fg-x").forEach((el) => (el.onclick = () => { M.posti.splice(+el.closest("tr").dataset.i, 1); disegnaPosti(); }));
  };
  const leggiGioc = () => $$("#fg-gioc select").map((el) => el.value);
  const disegnaSlot = () => {
    const sc = scelti(), prima = leggiGioc();
    const def = (i) => [prima[i], sc[i], (gioc[i] || {}).k].find((k) => k && gioc.some((g) => g.k === k)) || "";
    $("#fg-gioc").innerHTML = Array.from({ length: nSlot }, (_, i) => `<label class="small">Giocatore ${i + 1} <select data-g="${i}"><option value="">—</option>${gioc.map((g) => `<option value="${esc(g.k)}" ${g.k === def(i) ? "selected" : ""}>${esc(g.nome)} · ${g.att} att.</option>`).join("")}</select></label>`).join("");
    $$("#fg-gioc select").forEach((el) => (el.onchange = () => disegnaPosti()));
  };
  const disegnaGioc = async () => {
    $("#fg-gioc").innerHTML = `<span class="small">Caricamento giocatori…</span>`;
    gioc = await giocatoriSquadra(squadra);
    disegnaPosti(); disegnaSlot(); disegnaPosti();
  };
  const caricaSchede = async () => {
    schede = [];
    if (M.file) {
      try { schede = (await api("/api/foglio/schede?path=" + encodeURIComponent(M.file))).schede; }
      catch (e) { toast("Lettura del file Excel non riuscita: " + e.message, true); }
    }
    $("#fg-file").value = M.file || "";
    disegnaPosti();
  };
  const disegnaMod = () => {
    $("#fg-mod").innerHTML = modelli.map((m) => `<option value="${esc(m.id)}" ${m.id === M.id ? "selected" : ""}>${esc(m.nome)}</option>`).join("") + (M.id ? "" : `<option selected>(nuovo)</option>`);
    $("#fg-nome").value = M.nome || "";
  };
  disegnaMod(); caricaSchede(); disegnaGioc();
  $("#fg-mod").onchange = (e) => { const m = modelli.find((x) => x.id === e.target.value); if (m) { M = JSON.parse(JSON.stringify(m)); disegnaMod(); caricaSchede().then(disegnaSlot); } };
  $("#fg-nuovo").onclick = () => { M = { id: null, nome: "Foglio Gara", file: M.file, posti: [] }; disegnaMod(); disegnaPosti(); };
  $("#fg-nome").oninput = (e) => (M.nome = e.target.value);
  $("#fg-scegli").onclick = async () => {
    const r = await api("/api/scegli", { tipo: "xlsx", iniziale: M.file || "" });
    if (r.path) { M.file = r.path; await caricaSchede(); }
  };
  $("#fg-rileggi").onclick = () => caricaSchede();
  $("#fg-sq").onchange = (e) => { squadra = e.target.value; disegnaGioc(); };
  $("#fg-gpiu").onclick = () => { nSlot++; disegnaSlot(); disegnaPosti(); };
  $("#fg-piu").onclick = () => { M.posti.push({ scheda: (schede[0] || {}).nome || "", area: "", analisi: "", parte: "tutto", giocatore: "" }); disegnaPosti(); };
  $("#fg-proponi").onclick = () => {
    if (!schede.length) return toast("Selezionare prima il file Excel", true);
    const P = proponiPosti(schede, salvate, gioc);
    if (!P.length) return toast("Nessuna scheda riconosciuta (Distribuzione, Basi, Direzioni attacco)", true);
    M.posti = P; disegnaPosti();
    toast(`${P.length} riquadri proposti: controllare celle e analisi`);
  };
  const salvaModello = async () => {
    if (!(M.nome || "").trim()) { toast("Nome del modello obbligatorio", true); return false; }
    try {
      const v = await Salvati.salva("fogli", A.stagione, { ...M, nome: M.nome.trim() });
      M.id = v.id;
      modelli = await Salvati.leggi("fogli", A.stagione).catch(() => modelli);
      disegnaMod();
      return true;
    } catch (e) { toast("Salvataggio non riuscito: " + e.message, true); return false; }
  };
  $("#fg-salva").onclick = async () => { if (await salvaModello()) toast(`Modello "${M.nome}" salvato`); };
  $("#fg-via").onclick = async () => {
    if (!M.file) return toast("Nessun file Excel selezionato", true);
    const ok = M.posti.filter((p) => p.scheda && p.area && p.analisi);
    if (!ok.length) return toast("Nessun riquadro completo (scheda, celle, analisi)", true);
    await caricaSchede();                                   // intestazioni come sono adesso nel file
    const senza = ok.filter((p) => p.giocatore && !chiDi(p));
    if (senza.length) return toast(`Giocatore non trovato: ${senza.map((p) => `${p.scheda} ${p.area}`).join(", ")}`, true);
    store.set("fg.gioc." + squadra, leggiGioc());
    if (!(await salvaModello())) return;
    const posti = ok.map((p) => ({ ...p, giocatore: p.giocatore ? chiDi(p).k : "" }));
    try { await api("/api/foglio/crea", { stagione: A.stagione, file: M.file, squadra, files: [...A.sel], posti }); }
    catch (e) { return toast(e.message, true); }
    $("#fg-via").disabled = true;
    const segui = async () => {
      let s;
      try { s = await api("/api/foglio/stato"); } catch { s = { stato: "in corso", messaggio: "attesa del server" }; }
      if (s.stato === "in corso") { $("#fg-esito").textContent = `In preparazione: ${s.messaggio || ""}…`; return setTimeout(segui, 1000); }
      $("#fg-via").disabled = false;
      if (s.stato === "errore") { $("#fg-esito").innerHTML = `<span class="fs-doppi">Non riuscito: ${esc(s.errore)}</span>`; return; }
      const r = s.risultato || {};
      $("#fg-esito").innerHTML = `<b>${r.inseriti} immagini inserite</b>${r.tolte ? ` · ${r.tolte} sostituite` : ""}${r.vuoti ? ` · ${r.vuoti} riquadri senza campi lasciati invariati` : ""} · ${esc(M.file.split(/[\\/]/).pop())}` +
        (r.aperto ? ` · <span class="fs-doppi">file aperto in Excel: le immagini sono nel file aperto, salvare da Excel</span>` : " · file salvato");
    };
    segui();
  };
};

$("#btn-help").onclick = () => $("#help").classList.remove("hidden");
F.regole = { regole: [], modo: "e" };                     // regole sui codici (regole.js)
window.addEventListener("beforeunload", (ev) => { if (sporca()) { ev.preventDefault(); ev.returnValue = ""; } });
avvio().catch((e) => toast(e.message, true));
