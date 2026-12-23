"use strict";
/* Montaggi: cerca le azioni in una o più partite e ne fa un filmato unico
 * (anteprima qui, export con ffmpeg). Le partite possono avere video diversi. */
$("#nav").innerHTML = nav("/montaggi");
const SKILL = { S: "Battuta", R: "Ricezione", E: "Alzata", A: "Attacco", B: "Muro", D: "Difesa", F: "Free ball" };
const TIPO = { H: "alta", M: "mezza", Q: "veloce", T: "tesa", U: "super", N: "fast", O: "altro" };
const EST = { H: "forte", P: "piazzato", T: "pallonetto" };
const FATT = { ricezione: "primo attacco dopo ricezione", contrattacco: "contrattacco" };
const M = {
  stagione: "", ord: [], salvati: [], files: [], sel: new Set(),
  partite: [],          // le partite della stagione con il video e i timecode
  scelte: new Set(),    // path delle partite scelte
  dati: {},             // path → risposta di /api/montaggio
  azioni: [],           // azioni delle partite scelte, già arricchite
  clip: [], sel: new Set(), i: -1, job: null,       // i = spezzone nel lettore (-1 = nessuno o cartello)
  tolti: new Set(),     // chiavi degli spezzoni tolti a mano: restano tolti quando cambiano filtri e tagli
};
const video = $("#video");

const F = {
  squadra: "", chi: new Set(["propria"]), skill: new Set(["A"]), eval: new Set(), tipo: new Set(),
  fase: new Set(), fatt: new Set(), est: new Set(), ric: new Set(), esito: new Set(), rot: new Set(), set: new Set(),
  part: new Set(), arr: new Set(), giocatore: new Set(), pall: new Set(), combo: new Set(), testo: "",
  da: "colpo", a: "colpo", pre: 4, post: 3, ordine: "crono",
};
// modi pronti dello spezzone: da dove parte, dove finisce, secondi prima e dopo
const MODI = {
  colpo: { t: "solo il colpo", da: "colpo", a: "colpo", pre: 4, post: 3 },
  azione: { t: "tutta l'azione", da: "azione", a: "azione", pre: 2, post: 3 },
  scambio: { t: "intero scambio", da: "scambio", a: "scambio", pre: 3, post: 3 },
};
const SET_F = ["chi", "skill", "eval", "tipo", "est", "fase", "fatt", "ric", "esito", "rot", "set", "part", "arr", "giocatore", "pall", "combo"];
// "solo il colpo": secondi dalle Preferenze (Analisi e Montaggi → Montaggi)
MODI.colpo.pre = Number(Pref.get("mont.pre")); MODI.colpo.post = Number(Pref.get("mont.post"));
F.pre = MODI.colpo.pre; F.post = MODI.colpo.post;

// ------------------------------------------------------------------ file scelti (passo 1)
/* Come in DataVolley: prima si scelgono i file della stagione (schermata iniziale, colonna "1 · Partite"),
 * poi il montaggio si applica a quelli. Ogni .dvw è una voce: scout e versione sync sono due file.
 * La scelta è la stessa dell'Analisi (FileStagione in comune.js); nel montaggio entrano solo i file
 * con il video e i timecode. */
async function caricaFile() {
  M.files = await FileStagione.carica(M.stagione);
  const ok = new Set(M.files.map((f) => f.path));
  // M.fsel = file scelti; M.sel = spezzoni spuntati del montaggio (erano lo stesso nome: tornando al menu la scelta dei file spariva)
  M.fsel = new Set([...FileStagione.scelta(M.stagione)].filter((p) => ok.has(p)));
  usaScelta();
}
const conVideo = (f) => f.video_ok && f.con_tempo;
/* i file scelti (con video) diventano le partite del lavoro; la squadra si sceglie fra le loro */
function usaScelta() {
  M.partite = M.files.filter((f) => M.fsel.has(f.path) && conVideo(f));
  const squadre = {};
  for (const p of M.partite) for (const t of [p.casa, p.ospite]) squadre[t] = (squadre[t] || 0) + 1;
  M.ord = Object.keys(squadre).sort((a, b) => squadre[b] - squadre[a] || a.localeCompare(b));
  $("#f-squadra").innerHTML = M.ord.map((t) => `<option value="${esc(t)}">${esc(t)} · ${squadre[t]} file</option>`).join("") ||
    `<option value="">(nessun file selezionato con video e timecode)</option>`;
  if (!M.ord.includes(F.squadra)) F.squadra = M.ord[0] || "";
  $("#f-squadra").value = F.squadra;
}
$("#f-squadra").onchange = () => { F.squadra = $("#f-squadra").value; store.set("mont.squadra", F.squadra); chips(); elencoPartite(); };
function data2n(d) { const m = /(\d+)\/(\d+)\/(\d+)/.exec(d || ""); return m ? +(m[3] + m[2].padStart(2, "0") + m[1].padStart(2, "0")) : 0; }
function suaPartita(p) { return p.casa === F.squadra || p.ospite === F.squadra; }

function elencoPartite() {
  // contano i file scelti con video in cui gioca la squadra (gli "avversari" sono i suoi avversari)
  const lista = M.partite.filter(suaPartita);
  const senzaVideo = M.files.filter((f) => M.fsel.has(f.path) && !f.con_tempo).length;   // video non disponibili: avvisoVideo()
  const fuori = M.partite.length - lista.length;
  M.scelte = new Set(lista.map((p) => p.path));
  $("#n-partite").textContent = `(${lista.length})`;
  $("#partite").innerHTML = lista.map((p) => `<label class="pr" title="${esc(p.path)}">
      <input type="checkbox" data-p="${esc(p.path)}" checked>
      <span class="d">${esc(p.data || "")}</span><span class="t">${esc(p.casa)} – ${esc(p.ospite)}</span>
      <span class="f">${p.sync ? `<b>File sync</b>` : p.corretto ? `<b>File corretto</b>` : "Scout"} · ${esc(doveFile(p))}</span>
      <span class="ps" data-p="${esc(p.path)}"></span></label>`).join("") ||
    `<div class="empty">Nessun file selezionato con video e timecode${fuori ? " per questa squadra" : ""}.</div>`;
  const note = [];
  if (senzaVideo) note.push(`${senzaVideo === 1 ? "1 file selezionato è" : senzaVideo + " file selezionati sono"} senza timecode`);
  if (fuori) note.push(`${fuori === 1 ? "1 file non contiene" : fuori + " file non contengono"} ${esc(F.squadra)}`);
  const nd = FileStagione.doppi(lista, M.scelte);
  $("#p-nota").innerHTML = (note.length ? note.join(" · ") + "." : "") +
    (nd ? ` <span class="fs-doppi">${nd === 1 ? "1 partita ha" : nd + " partite hanno"} due file: le azioni compaiono due volte.</span>` : "");
  $$("#partite input").forEach((el) => el.onchange = () => {
    el.checked ? M.scelte.add(el.dataset.p) : M.scelte.delete(el.dataset.p);
    carica();
  });
  carica();
}
$("#p-tutte").onclick = () => { $$("#partite input").forEach((el) => { el.checked = true; M.scelte.add(el.dataset.p); }); carica(); };
$("#p-nessuna").onclick = () => { $$("#partite input").forEach((el) => { el.checked = false; M.scelte.delete(el.dataset.p); }); carica(); };
/* cambiare i file senza uscire dal montaggio */
$("#p-cambia").onclick = () => {
  const sel = new Set(M.fsel);
  dialog(`<h2>File del montaggio</h2><p class="note">Stagione <b>${esc(M.stagione)}</b>. Entrano solo i file con video e timecode; la scelta vale anche per l'Analisi.</p>
    <div class="sv-dlg-p" id="dlg-fs"></div>
    <div class="row-actions"><div class="grow"></div><button onclick="chiudiDialog()">Annulla</button><button class="primary" id="dlg-fs-ok">Applica</button></div>`);
  FileStagione.tabella($("#dlg-fs"), M.files, sel, { video: true });
  $("#dlg-fs-ok").onclick = () => {
    chiudiDialog();
    M.fsel = sel; FileStagione.salva(M.stagione, M.fsel);
    usaScelta(); chips(); elencoPartite();
  };
};

/* Set esclusi di una partita (l'utente 2026-10-16: "se volessi rimuovere un set da una delle 3 partite che scelgo?").
 * Accanto a ogni file i suoi set: clic = fuori / dentro. Vale solo per quel file e per tutti i blocchi; non fa parte
 * del modello salvato (come i file). Il filtro "Set" di Cosa cerco resta per tutte le partite insieme. */
M.setFuori = new Map();                       // path → Set dei numeri di set esclusi
const setFuori = (a) => { const f = M.setFuori.get(a.path); return !!f && f.has(String(a.set)); };
function chipSetPartite() {
  $$("#partite .ps").forEach((el) => {
    const p = el.dataset.p, d = M.dati[p];
    if (!d) { el.innerHTML = ""; return; }
    const sets = [...new Set(d.azioni.map((a) => String(a.set)))].filter((x) => x && x !== "undefined").sort();
    const fuori = M.setFuori.get(p) || new Set();
    el.innerHTML = `<span class="small">set</span>` + sets.map((n) => `<button class="pset ${fuori.has(n) ? "fuori" : ""}" data-s="${n}" title="${fuori.has(n) ? "Set " + n + " escluso (clic per includerlo)" : "Clic per escludere il set " + n + " di questa partita"}">${n}</button>`).join("");
    $$("button", el).forEach((b) => b.onclick = (e) => {
      e.preventDefault(); e.stopPropagation();
      const f = M.setFuori.get(p) || new Set();
      f.has(b.dataset.s) ? f.delete(b.dataset.s) : f.add(b.dataset.s);
      M.setFuori.set(p, f);
      chipSetPartite(); calcola();
    });
  });
}

// ------------------------------------------------------------------ caricamento delle azioni
async function carica() {
  $("#titolo").textContent = M.scelte.size ? `${M.scelte.size} partite · ${F.squadra}` : "";
  await caricaAzioni();
  chipSetPartite();
  chips();
  calcola();
  avvisoVideo();
}
/* Video che non si possono montare (file spostato, eliminato o da convertire), controllati sul disco in questo momento:
 * l'elenco dei file è quello letto all'apertura della pagina. */
const videoMancanti = async (paths) => (paths.length ? (await api("/api/montaggio/video", { paths })).mancanti : []);
function righeMancanti(L) {
  return L.map((x) => {
    const f = M.files.find((y) => y.path === x.path);
    const chi = f ? `${f.data || ""} ${f.casa} – ${f.ospite}`.trim() : x.file;
    const perche = x.da_convertire ? "Video da convertire in MP4" : x.video ? "Video non trovato" : "Video non collegato";
    return `<div class="vm"><b>${esc(chi)}</b><div>${esc(x.file)}</div><div>${perche}${x.video ? `: ${esc(x.video)}` : ""}</div></div>`;
  }).join("");
}
/* avviso sotto l'elenco delle partite, già all'apertura del montaggio (anche per i file esclusi perché senza video) */
async function avvisoVideo() {
  const paths = M.files.filter((f) => M.fsel.has(f.path) && f.con_tempo && suaPartita(f) && (M.scelte.has(f.path) || !conVideo(f))).map((f) => f.path);
  const giro = avvisoVideo.giro = (avvisoVideo.giro || 0) + 1;
  let L = [];
  try { L = await videoMancanti(paths); } catch { /* server non raggiungibile: lo dice l'esportazione */ }
  if (giro !== avvisoVideo.giro) return;
  $("#p-video").classList.toggle("hidden", !L.length);
  $("#p-video").innerHTML = L.length ? righeMancanti(L) : "";
}
const erroreVideo = (L) => scelta("Esportazione non possibile", `${L.length === 1 ? "Il video di una partita non è disponibile" : `I video di ${L.length} partite non sono disponibili`} su questo PC. Ripristinare il file nel percorso indicato o nella cartella della partita, oppure escludere la partita dal montaggio.${righeMancanti(L)}`, [], "Chiudi");
/* azioni dei file in M.scelte (lette dal server una volta) in M.azioni, con i tocchi di ogni scambio */
async function caricaAzioni() {
  const paths = [...M.scelte];
  for (const p of paths) {
    if (M.dati[p]) continue;
    $("#v-msg").textContent = "Caricamento partite…";
    try { M.dati[p] = await api("/api/montaggio?path=" + encodeURIComponent(p)); }
    catch (e) { toast("Apertura non riuscita: " + p.split(/[\\/]/).pop() + ": " + e.message, true); M.scelte.delete(p); }
  }
  $("#v-msg").textContent = "";
  M.azioni = [];
  for (const p of paths) {
    const d = M.dati[p];
    if (!d) continue;
    const pa = M.partite.find((x) => x.path === p) || { data: "", casa: AliasSq.nome(d.squadre[0]), ospite: AliasSq.nome(d.squadre[1]) };
    for (const a of d.azioni) {
      if (a.t === null || a.t === undefined) continue;
      a.path = p;
      a.squadraNome = AliasSq.nome(a.squadra === "*" ? d.squadre[0] : d.squadre[1]);   // nomi uniti (Squadre con più nomi)
      a.avversario = AliasSq.nome(a.squadra === "*" ? d.squadre[1] : d.squadre[0]);
      a.partita = `${pa.data} ${pa.casa} – ${pa.ospite}` + (pa.sync ? " (sync)" : "");
      a.pdata = pa.data; a.pcasa = pa.casa; a.posp = pa.ospite;
      a.ordine = data2n(pa.data);
      M.azioni.push(a);
    }
  }
  // i tocchi di ogni scambio in ordine, per i tempi "tocco precedente / successivo / fine dell'azione"
  const sc = new Map();
  for (const a of M.azioni) {
    const k = `${a.path}|${a.set}|${a.scambio}`;
    if (!sc.has(k)) sc.set(k, []);
    sc.get(k).push(a);
  }
  for (const L of sc.values()) { L.sort((x, y) => x.riga - y.riga); L.forEach((a, i) => { a._sc = L; a._i = i; }); }
}

// ------------------------------------------------------------------ filtri a pastiglie
function chip(box, key, valori) {
  $(box).innerHTML = valori.map(([v, t]) => `<button class="chip ${F[key].has(v) ? "on" : ""}" data-v="${esc(v)}" title="${esc(t)}">${esc(t)}</button>`).join("");
  $$(box + " .chip").forEach((el) => el.onclick = () => {
    const v = el.dataset.v;
    F[key].has(v) ? F[key].delete(v) : F[key].add(v);
    el.classList.toggle("on"); calcola();
  });
}
function chips() {
  const sets = [...new Set(M.azioni.map((a) => a.set))].sort();
  chip("#f-chi", "chi", [["propria", F.squadra || "la squadra"], ["avversari", "avversari"]]);
  chip("#f-skill", "skill", Object.entries(SKILL));
  chip("#f-eval", "eval", [["#", "# punto"], ["+", "+"], ["!", "!"], ["-", "−"], ["/", "/"], ["=", "= errore"]]);
  chip("#f-tipo", "tipo", Object.entries(TIPO));
  chip("#f-est", "est", Object.entries(EST));
  chip("#f-fase", "fase", [["cambio palla", "cambio palla"], ["break", "break"]]);
  chip("#f-fatt", "fatt", Object.entries(FATT));
  chip("#f-ric", "ric", [["#", "ric. #"], ["+", "ric. +"], ["!", "ric. !"], ["-", "ric. −"], ["/", "ric. /"], ["=", "ric. ="]]);
  chip("#f-esito", "esito", [["punto", "punto"], ["errore", "errore"], ["continua", "continua"]]);
  chip("#f-rot", "rot", ["1", "2", "3", "4", "5", "6"].map((r) => [r, "P" + r]));
  chip("#f-set", "set", sets.map((s) => [String(s), "set " + s]));
  chip("#f-part", "part", ["1", "2", "3", "4", "5", "6", "7", "8", "9"].map((z) => [z, z]));
  chip("#f-arr", "arr", ["1", "2", "3", "4", "5", "6", "7", "8", "9"].map((z) => [z, z]));
  modi();
}
// il modo pronto acceso è quello che coincide con "parte" e "finisce"
function modi() {
  $("#f-modo").innerHTML = Object.entries(MODI)
    .map(([k, m]) => `<button class="chip ${F.da === m.da && F.a === m.a ? "on" : ""}" data-v="${k}">${m.t}</button>`).join("");
  $$("#f-modo .chip").forEach((el) => el.onclick = () => {
    const m = MODI[el.dataset.v];
    Object.assign(F, { da: m.da, a: m.a, pre: m.pre, post: m.post });
    campiSpezzone(); calcola();
  });
}
function campiSpezzone() {
  $("#f-da").value = F.da; $("#f-a").value = F.a; $("#f-pre").value = F.pre; $("#f-post").value = F.post;
  modi();
}
["f-pre", "f-post"].forEach((id) => $("#" + id).oninput = () => { F[id.slice(2)] = Number($("#" + id).value) || 0; calcola(); });
["f-da", "f-a"].forEach((id) => $("#" + id).onchange = () => { F[id.slice(2)] = $("#" + id).value; modi(); calcola(); });
$("#f-testo").oninput = () => { F.testo = $("#f-testo").value.trim().toUpperCase(); calcola(); };
$("#f-ordine").onchange = () => { F.ordine = $("#f-ordine").value; calcola(); };
$("#f-azzera").onclick = () => {
  const { da, a, pre, post, ordine } = F;                // il taglio dello spezzone resta com'è
  resetRicerca(); Object.assign(F, { da, a, pre, post, ordine }); disegnaRegole();
  $("#f-testo").value = "";
  chips(); calcola();
};

/* Giocatori, palleggiatori e combinazioni: si scelgono anche più valori insieme.
 * Si vedono solo quelli della squadra accesa in "chi esegue" (se ne è accesa una sola), e
 * accanto a ognuno quante azioni trova con gli altri filtri. Si ridisegnano a ogni ricerca. */
function lato(a) { return a.squadraNome === F.squadra ? "propria" : "avversari"; }
function latoVisibile(a) { return F.chi.size !== 1 || F.chi.has(lato(a)); }
/* Quanti spezzoni avrebbe il montaggio con solo quel valore scelto (l'utente 2026-12-04: "questi valori non corrispondono
 * mai agli spezzoni esportati"): prima contava le azioni del solo blocco in modifica; ora come calcola(), cioè tutti
 * i blocchi (giocatori e palleggiatore valgono per tutti, le combinazioni solo per il blocco in modifica) e senza
 * gli spezzoni identici, che nel montaggio compaiono una volta sola. */
function contaOpzione(key, valoreDi) {
  const n = new Map(), visti = new Set(), suTutti = key === "giocatore" || key === "pall";   // = F_SQUADRA
  M.B.forEach((_, i) => {
    const cfg = cfgDi(i), salta = cfg === null || suTutti ? key : undefined;
    conCfg(cfg, () => {
      for (const a of M.azioni) {
        const v = valoreDi(a);
        if (!v || !passa(a, salta)) continue;
        const t = tempi(a), k = `${v}|${a.path}|${t.inizio}|${t.fine}`;
        if (visti.has(k)) continue;
        visti.add(k);
        n.set(v, (n.get(v) || 0) + 1);
      }
    });
  });
  return n;
}
function opzioni(box, key, valoreDi, nomeDi) {
  const n = contaOpzione(key, valoreDi), nomi = new Map();
  for (const a of M.azioni) {
    if (!latoVisibile(a)) continue;
    const v = valoreDi(a);
    if (!v) continue;
    if (!nomi.has(v)) nomi.set(v, nomeDi(a, v));
    if (!n.has(v)) n.set(v, 0);
  }
  for (const v of [...F[key]]) if (!nomi.has(v)) F[key].delete(v);   // dell'altra squadra o non più nelle partite
  const ord = [...nomi].sort((x, y) => x[1].g.localeCompare(y[1].g) || x[1].ord - y[1].ord || x[1].t.localeCompare(y[1].t));
  const piuGruppi = new Set(ord.map((x) => x[1].g)).size > 1;
  let gruppo = null, html = "";
  for (const [v, d] of ord) {
    const c = n.get(v);
    if (!c && !F[key].has(v)) continue;
    if (piuGruppi && d.g !== gruppo) { gruppo = d.g; html += `<span class="gruppo">${esc(gruppo)}</span>`; }
    html += `<button class="chip ${F[key].has(v) ? "on" : ""}" data-v="${esc(v)}" title="${esc((d.g ? d.g + " · " : "") + d.t)}">${esc(d.t)}<span class="n">${c}</span></button>`;
  }
  $(box).innerHTML = html || `<span class="small">nessuno con questa ricerca</span>`;
  $$(box + " .chip").forEach((el) => el.onclick = () => {
    const v = el.dataset.v;
    F[key].has(v) ? F[key].delete(v) : F[key].add(v);
    calcola();
  });
}
function opzioniDinamiche() {
  const nomi = new Map();
  for (const a of M.azioni) if (a.nome && a.giocatore !== null && a.giocatore !== undefined) nomi.set(`${a.squadraNome}|${a.giocatore}`, a.nome);
  opzioni("#f-giocatori", "giocatore",
    (a) => (a.giocatore === null || a.giocatore === undefined ? "" : `${a.squadraNome}|${a.giocatore}`),
    (a) => ({ g: a.squadraNome, ord: a.giocatore, t: `${a.giocatore} ${a.nome}`.trim() }));
  opzioni("#f-pall", "pall", (a) => (a.palleggiatore ? `${a.squadraNome}|${a.palleggiatore}` : ""),
    (a) => ({ g: a.squadraNome, ord: Number(a.palleggiatore), t: `${a.palleggiatore} ${nomi.get(`${a.squadraNome}|${Number(a.palleggiatore)}`) || ""}`.trim() }));
  opzioni("#f-combo", "combo", (a) => (a.combinazione || "").toUpperCase(), (a, v) => ({ g: "", ord: 0, t: v }));
}

// ------------------------------------------------------------------ ricerca
F.regole = { regole: [], modo: "e" };                     // regole sui codici (regole.js)
function disegnaRegole() { Regole.editor($("#f-regole"), F.regole, () => calcola()); }
/* salta: il filtro da non contare (serve per i numeri accanto ai giocatori e alle combinazioni) */
function passa(a, salta) {
  if (F.chi.size === 1) {
    const sua = a.squadraNome === F.squadra;
    if (F.chi.has("propria") !== sua) return false;
  }
  if (F.skill.size && !F.skill.has(a.fondamentale)) return false;
  if (F.eval.size && !F.eval.has(a.valutazione)) return false;
  if (F.tipo.size && !F.tipo.has(a.tipo)) return false;
  if (F.est.size && !F.est.has(a.est)) return false;
  if (F.fase.size && !F.fase.has(a.fase)) return false;
  if (F.fatt.size && !F.fatt.has(faseAtt(a))) return false;
  if (F.ric.size && !F.ric.has(a.ricezione)) return false;
  if (F.esito.size && !F.esito.has(a.esito)) return false;
  if (F.rot.size && !F.rot.has(a.rotazione)) return false;
  if (F.set.size && !F.set.has(String(a.set))) return false;
  if (setFuori(a)) return false;
  if (F.part.size && !F.part.has(a.partenza)) return false;
  if (F.arr.size && !F.arr.has(a.arrivo)) return false;
  if (salta !== "giocatore" && F.giocatore.size && !F.giocatore.has(`${a.squadraNome}|${a.giocatore}`)) return false;
  if (salta !== "pall" && F.pall.size && !F.pall.has(`${a.squadraNome}|${a.palleggiatore}`)) return false;
  if (salta !== "combo" && F.combo.size && !F.combo.has((a.combinazione || "").toUpperCase())) return false;
  if (F.testo && !(a.codice || "").toUpperCase().includes(F.testo)) return false;
  // regole sui codici: lo scambio è l'elenco dei codici in ordine (a._sc), a._i la posizione di questa azione
  if (F.regole.regole.length && a._sc && !Regole.filtro(F.regole, a._sc.map((x) => x.codice), a._i)) return false;
  return true;
}

/* Primo attacco dopo ricezione o contrattacco (campo 2 della riga, fase_att di montaggio.azioni).
 * Vale per attacchi e alzate: per l'alzata conta l'attacco che segue nello stesso possesso. Gli altri fondamentali
 * non hanno questa fase e con il filtro acceso restano fuori. */
function faseAtt(a) {
  if (a.fondamentale === "A") return a.fase_att || "";
  if (a.fondamentale !== "E" || !a._sc) return "";
  for (let j = a._i + 1; j < a._sc.length && a._sc[j].squadra === a.squadra; j++)
    if (a._sc[j].fondamentale === "A") return a._sc[j].fase_att || "";
  return "";
}

/* Dove parte e dove finisce lo spezzone di un'azione.
 * Attenzione ai tempi di DataVolley: la ricezione ha il tempo della battuta, muro e difesa
 * quello dell'attacco, l'alzata un secondo prima. Per questo "tocco precedente/successivo"
 * prendono il primo tocco con un tempo davvero diverso. */
function tempi(a) {
  const L = a._sc || [a], i = a._i ?? 0;
  const tInizio = a.t_azione ?? L[0].t, tFine = a.t_fine ?? L[L.length - 1].t;
  let da = a.t, al = a.t;
  if (F.da === "prec") { const p = L.slice(0, i).reverse().find((x) => x.t < a.t); da = p ? p.t : tInizio; }
  else if (F.da === "azione") { let j = i; while (j > 0 && L[j - 1].squadra === a.squadra) j--; da = L[j].t; }
  else if (F.da === "scambio") da = tInizio;
  if (F.a === "prossimo") { const p = L.slice(i + 1).find((x) => x.t > a.t); al = p ? p.t : tFine; }
  else if (F.a === "alzata") { const p = L.slice(i + 1).find((x) => x.fondamentale === "E" && x.t > a.t); al = p ? p.t : tFine; }
  else if (F.a === "azione") {
    let j = i; while (j < L.length - 1 && L[j + 1].squadra === a.squadra) j++;
    al = j === L.length - 1 ? Math.max(L[j].t, tFine) : L[j].t;   // se l'azione chiude lo scambio, fino al punto
  }
  else if (F.a === "scambio") al = tFine;
  const inizio = Math.max(0, Math.min(da, a.t) - F.pre);
  return { inizio, fine: Math.max(inizio + 1, Math.max(al, a.t) + F.post) };
}
const rangoEst = (a) => { const i = "HPT".indexOf(a.est || "~"); return i < 0 ? 9 : i; };
/* Ordine per combinazione (l'utente 2026-10-16: "ordine combinazione attacco non funziona": era alfabetico, P2 PP PR V3 V5…
 * X5, e lo stesso posto finiva sparso). Ora come i coni dell'Analisi: per posto d'attacco, prima linea posto 4 → centro →
 * posto 2, poi seconda linea nello stesso verso (posto = zona di partenza più frequente della combinazione nei file scelti);
 * a parità le più usate; poi le chiamate in ordine di codice; le azioni senza combinazione in fondo. */
function rangoCombinazioni() {
  const z = new Map(), n = new Map();
  for (const a of M.azioni) {
    const c = (a.combinazione || "").toUpperCase();
    if (!c) continue;
    n.set(c, (n.get(c) || 0) + 1);
    if (a.fondamentale === "A" && a.partenza) { const m = z.get(c) || new Map(); m.set(a.partenza, (m.get(a.partenza) || 0) + 1); z.set(c, m); }
  }
  const pos = (c) => {
    const m = z.get(c);
    if (!m) return 99;                                            // chiamate e combinazioni senza zona
    const p = [...m].sort((x, y) => y[1] - x[1])[0][0];
    const linea = "432".includes(p) ? 0 : 10, lato = "475".includes(p) ? 0 : "386".includes(p) ? 1 : 2;
    return linea + lato;
  };
  const L = [...n.keys()].sort((x, y) => pos(x) - pos(y) || (pos(x) === 99 ? x.localeCompare(y) : n.get(y) - n.get(x) || x.localeCompare(y)));
  M.rangoComb = new Map(L.map((c, i) => [c, i]));
}
const cmpComb = (a, b) => {
  const r = (x) => { const c = (x.combinazione || "").toUpperCase(); return c ? M.rangoComb?.get(c) ?? 9998 : 9999; };
  return r(a) - r(b);
};
const ordini = {
    crono: (a, b) => a.ordine - b.ordine || a.path.localeCompare(b.path) || a.set - b.set || a.scambio - b.scambio || a.riga - b.riga,
    giocatore: (a, b) => (a.squadraNome + a.giocatore).localeCompare(b.squadraNome + b.giocatore) || a.ordine - b.ordine || a.riga - b.riga,
    rotazione: (a, b) => (a.rotazione || "9").localeCompare(b.rotazione || "9") || a.ordine - b.ordine || a.riga - b.riga,
    valutazione: (a, b) => "#+!-/=".indexOf(a.valutazione) - "#+!-/=".indexOf(b.valutazione) || a.ordine - b.ordine || a.riga - b.riga,
    // per colpo: forte, piazzato, pallonetto, poi i codici senza tipo esteso
    colpo: (a, b) => rangoEst(a) - rangoEst(b) || a.ordine - b.ordine || a.riga - b.riga,
    // per combinazione (o chiamata): in ordine di codice, quelli senza in fondo
    combinazione: (a, b) => cmpComb(a, b) || rangoEst(a) - rangoEst(b) || a.ordine - b.ordine || a.riga - b.riga,
};

/* Blocchi: un montaggio può unire più ricerche (l'utente 2026-10-16: "e se volessi unire due montaggi in uno? con due
 * filtri diversi"). M.B è l'elenco dei blocchi, ognuno con i suoi filtri, il suo taglio dello spezzone e il suo ordine;
 * "Cosa cerco" mostra e modifica il blocco M.bAtt (gli altri restano fermi nel loro cfg). Squadra, giocatori e
 * palleggiatore in campo sono quelli scelti nella pagina e valgono per tutti. Uno spezzone identico già preso da un
 * blocco prima non si ripete. Nel file: i campi del modello = blocco 1, `blocchi` = gli altri, `nome1` = nome del blocco 1. */
M.B = [{ nome: "", cfg: null }];
M.bAtt = 0;
M.unione = "seq";                     // seq = un blocco dopo l'altro · insieme = tutti mescolati nell'ordine scelto
// l'ordine è uno per tutto il montaggio (F.ordine), non per blocco: l'utente cambiava l'ordine e il blocco 2 restava com'era
const K_CFG = ["testo", "da", "a", "pre", "post", "regole"];
const CFG_VUOTA = { chi: ["propria"], skill: ["A"] };
function metti(cfg) {                 // cfg → F (giocatori e palleggiatore restano)
  for (const k of SET_M) F[k] = new Set(cfg[k] || []);
  Object.assign(F, { testo: cfg.testo || "", da: cfg.da || "colpo", a: cfg.a || "colpo", pre: cfg.pre ?? MODI.colpo.pre, post: cfg.post ?? MODI.colpo.post,
    regole: cfg.regole ? JSON.parse(JSON.stringify(cfg.regole)) : { regole: [], modo: "e" } });
}
function conCfg(cfg, fn) {
  if (!cfg) return fn();
  const prima = {};
  for (const k of [...K_CFG, ...SET_M]) prima[k] = F[k];
  metti(cfg);
  try { return fn(); } finally { Object.assign(F, prima); }
}
const cfgDi = (i) => (i === M.bAtt ? null : M.B[i].cfg);         // null = quello in modifica, cioè F
const riassuntoDi = (i) => conCfg(cfgDi(i), () => riassunto(true));
const nomeDi = (i) => M.B[i].nome || (i === 0 && CUR.nome) || `Blocco ${i + 1}`;
function fissaAtt() { M.B[M.bAtt].cfg = statoCfg(true); }       // F → blocco in modifica
function clipDi(cfg, b) {
  return conCfg(cfg, () => M.azioni.filter((a) => passa(a)).sort(ordini[F.ordine] || ordini.crono).map((a) => ({ a, b, ...tempi(a) })));
}
function calcola() {
  rangoCombinazioni();
  let tutte = [];
  M.B.forEach((x, i) => { x.n = 0; tutte = tutte.concat(clipDi(cfgDi(i), i)); });
  if (M.unione === "insieme" && M.B.length > 1) {
    const o = ordini[F.ordine] || ordini.crono;
    tutte.sort((x, y) => o(x.a, y.a) || x.inizio - y.inizio);
  }
  // se più azioni danno lo stesso identico spezzone (es. dalla battuta al punto) lo tengo una volta
  const visti = new Set();
  M.clip = [];
  for (const c of tutte) {
    const k = `${c.a.path}|${c.inizio}|${c.fine}`;
    if (visti.has(k)) continue;
    visti.add(k);
    M.clip.push(c);
    M.B[c.b].n++;
  }
  disegnaBlocchi();
  M.sel = new Set(M.clip.map((_, i) => i).filter((i) => !M.tolti.has(chiaveClip(M.clip[i]))));
  opzioniDinamiche();
  disegna();                       // il lettore resta sullo spezzone corrente, se c'è ancora
  aggiornaBarra();
  if (!$("#scheda-grafica").classList.contains("hidden")) anteprimaCartello();
}

function disegnaBlocchi() {
  const box = $("#blocchi");
  if (!box) return;
  const piu = M.B.length > 1;
  box.innerHTML = piu ? M.B.map((x, i) => `<div class="blocco ${i === M.bAtt ? "att" : ""}" data-i="${i}" title="${i === M.bAtt ? "Blocco in modifica in «Criteri di ricerca»" : "Clic per modificare questo blocco"}">
      <span class="bn">${i + 1}</span><div class="bt"><b>${esc(nomeDi(i))}</b>${i === M.bAtt ? ` <span class="b-mod">in modifica</span>` : ""}<div class="small">${esc(riassuntoDi(i))}</div></div>
      <span class="n" title="spezzoni di questo blocco">${x.n ?? 0}</span>
      <div class="b-az"><button class="b-su" data-i="${i}" title="Sposta prima" ${i ? "" : "disabled"}>↑</button><button class="b-giu" data-i="${i}" title="Sposta dopo" ${i < M.B.length - 1 ? "" : "disabled"}>↓</button><button class="b-dup" data-i="${i}" title="Duplica il blocco">⧉ Duplica</button><button class="b-ren" data-i="${i}" title="Rinomina il blocco">✎</button><button class="b-via" data-i="${i}" title="Rimuovi il blocco">✕</button></div></div>`).join("")
    : `<div class="small">Blocco unico: criteri di ricerca correnti. Per unire ricerche diverse nello stesso filmato: + Nuovo blocco o <button class="b-dup" data-i="0" title="Duplica il blocco">⧉ Duplica il blocco</button></div>`;
  $$("#blocchi .blocco").forEach((el) => el.onclick = (e) => { if (e.target.tagName !== "BUTTON") vaiBlocco(Number(el.dataset.i)); });
  $$("#blocchi .b-via").forEach((b) => b.onclick = () => togliBlocco(Number(b.dataset.i)));
  $$("#blocchi .b-su").forEach((b) => b.onclick = () => spostaBlocco(Number(b.dataset.i), -1));
  $$("#blocchi .b-giu").forEach((b) => b.onclick = () => spostaBlocco(Number(b.dataset.i), 1));
  $$("#blocchi .b-dup").forEach((b) => b.onclick = () => duplicaBlocco(Number(b.dataset.i)));
  $$("#blocchi .b-ren").forEach((b) => b.onclick = async () => {
    const i = Number(b.dataset.i);
    const nome = await Salvati.chiediNome("Rinomina il blocco", nomeDi(i), "", "Rinomina");
    if (nome) { M.B[i].nome = nome; disegnaBlocchi(); aggiornaBarra(); }
  });
  $("#f-unione-box").classList.toggle("hidden", !piu);
  $("#f-unione").value = M.unione;
  const nb = nomeDi(M.bAtt);
  $("#cerca-blocco").textContent = !piu ? "" : nb === `Blocco ${M.bAtt + 1}` ? `· blocco ${M.bAtt + 1}` : `· blocco ${M.bAtt + 1}, ${nb}`;
}
function vaiBlocco(i) {
  if (i === M.bAtt) return;
  fissaAtt();
  M.bAtt = i; metti(M.B[i].cfg);
  campiRicerca(); chips(); calcola();
}
/* riordinare e duplicare i blocchi (l'utente 2026-11-03); il blocco in modifica resta lo stesso dopo lo spostamento.
 * Il nome si fissa prima di spostare: il blocco 1 senza nome prende quello del montaggio, e in un'altra posizione
 * diventerebbe "Blocco N". */
function spostaBlocco(i, d) {
  const j = i + d;
  if (j < 0 || j >= M.B.length) return;
  fissaAtt();
  for (const k of [i, j]) M.B[k].nome = nomeDi(k);
  [M.B[i], M.B[j]] = [M.B[j], M.B[i]];
  if (M.bAtt === i) M.bAtt = j; else if (M.bAtt === j) M.bAtt = i;
  calcola();
}
function duplicaBlocco(i) {
  fissaAtt();
  M.B[i].nome = nomeDi(i);
  M.B.splice(i + 1, 0, { nome: `${nomeDi(i)} (copia)`, cfg: JSON.parse(JSON.stringify(M.B[i].cfg)) });
  M.bAtt = i + 1; metti(M.B[M.bAtt].cfg);
  campiRicerca(); chips(); calcola();
  toast(`Blocco duplicato: ${M.B[i + 1].nome}, in modifica`);
}
function togliBlocco(i) {
  fissaAtt();
  M.B.splice(i, 1);
  if (M.bAtt >= i && M.bAtt > 0) M.bAtt--;
  metti(M.B[M.bAtt].cfg);
  campiRicerca(); chips(); calcola();
}
$("#b-nuovo").onclick = () => {
  fissaAtt();
  M.B.push({ nome: "", cfg: { ...CFG_VUOTA } });
  M.bAtt = M.B.length - 1; metti(M.B[M.bAtt].cfg);
  campiRicerca(); chips(); calcola();
  toast(`Blocco ${M.B.length}: criteri da impostare in «Criteri di ricerca»`);
};
$("#b-aggiungi").onclick = async () => {
  const L = (await Salvati.leggi("montaggi", M.stagione).catch(() => [])).filter((v) => v.id !== CUR.id);
  if (!L.length) return toast("Nessun altro montaggio salvato nella stagione", true);
  dialog(`<h2>Aggiungi un montaggio salvato</h2><p class="note">Aggiunto come blocco del montaggio, con filtri, taglio dello spezzone e ordine propri. Squadra, giocatori e palleggiatore in campo restano quelli correnti.</p>
    <div class="b-scelta">${L.map((v, i) => `<button data-i="${i}"><b>${esc(v.nome)}</b><span class="small">${esc(v.riassunto || "")}</span></button>`).join("")}</div>
    <div class="row-actions"><div class="grow"></div><button id="b-annulla">Annulla</button></div>`);
  $("#b-annulla").onclick = chiudiDialog;
  $$("#dlg-card .b-scelta button").forEach((b) => b.onclick = () => {
    const v = JSON.parse(JSON.stringify(L[Number(b.dataset.i)]));
    fissaAtt();
    M.B.push(...bloccoDaModello(v));                       // un montaggio già a blocchi porta tutti i suoi blocchi
    chiudiDialog(); disegnaBlocchi(); calcola();
  });
};
/* un modello salvato → i suoi blocchi */
function bloccoDaModello(v) {
  const sub = (v.blocchi || []).map((x) => ({ nome: x.nome, cfg: x.cfg }));
  const cfg = { ...v }; for (const k of ["blocchi", "unione", "id", "nome", "nome1", "riassunto", "stagione", "quando"]) delete cfg[k];
  return [{ nome: sub.length ? v.nome1 || "" : v.nome, cfg }, ...sub];
}
$("#f-unione").onchange = () => { M.unione = $("#f-unione").value; calcola(); };

// ------------------------------------------------------------------ montaggi salvati (passo 2)
/* I montaggi salvati sono modelli di filtro: ricerca, taglio dello spezzone e ordine (stagioni/<nome>/montaggi.json),
 * senza la squadra e senza giocatori e palleggiatori, che appartengono a una squadra (l'utente 2026-10-15: "non sono
 * sulle squadre ma sul tipo di filtri"). Si applicano ai file e alla squadra scelti al momento.
 * La sovraimpressione resta di questo PC. */
const F_SQUADRA = ["giocatore", "pall"];
const CUR = { id: null, nome: "", base: null };
const MODO_T = (v) => (Object.values(MODI).find((m) => m.da === v.da && m.a === v.a) || {}).t || "su misura";
const perdere = () => Salvati.conferma("Modifiche non salvate", "Il montaggio aperto ha modifiche non salvate. Le modifiche non salvate andranno perse.", "Continua senza salvare", "Annulla", true);
async function menu() {
  if (sporca() && !(await perdere())) return;
  CUR.id = null; CUR.base = null;
  lettore.azzera();
  $("#lavoro").classList.add("hidden"); $("#menu").classList.remove("hidden");
  $("#titolo").textContent = "";
  $("#sv-stagione").textContent = M.stagione || "—";
  FileStagione.tabella($("#sv-partite"), M.files, M.fsel, { video: true, onChange: () => { FileStagione.salva(M.stagione, M.fsel); usaScelta(); } });
  M.salvati = await Salvati.leggi("montaggi", M.stagione).catch(() => []);
  disegnaMenu();
}
function disegnaMenu() {
  const q = $("#sv-cerca").value.trim().toLowerCase();
  const L = M.salvati.filter((v) => !q || [v.nome, v.riassunto].join(" ").toLowerCase().includes(q))
    .sort((a, b) => String(b.quando).localeCompare(String(a.quando)));
  Salvati.tabella($("#sv-elenco"), L, [
    ["Nome", (v) => `<div class="sv-n">${esc(v.nome)}</div><div class="sv-d">${esc(v.riassunto || "")}</div>`],
    ["Spezzone", (v) => `${esc(MODO_T(v))}<div class="small">−${v.pre ?? 4} / +${v.post ?? 3} s</div>`],
  ], {
    apri, duplica: async (v) => {
      const nome = await Salvati.chiediNome("Duplica il montaggio", v.nome + " (copia)");
      if (!nome) return;
      await Salvati.salva("montaggi", M.stagione, { ...v, id: null, nome });
      toast(`Creato "${nome}"`); menu();
    },
    rinomina: async (v) => {
      const nome = await Salvati.chiediNome("Rinomina il montaggio", v.nome);
      if (!nome) return;
      await Salvati.rinomina("montaggi", M.stagione, v.id, nome); menu();
    },
    elimina: async (v) => {
      if (!(await Salvati.conferma("Elimina il montaggio", `"${esc(v.nome)}" viene rimosso dall'elenco della stagione. I video già esportati non vengono eliminati.`, "Elimina", "Annulla", true))) return;
      await Salvati.elimina("montaggi", M.stagione, v.id); toast(`Eliminato "${v.nome}"`); menu();
    },
  }, M.salvati.length ? "Nessun montaggio con questa ricerca." : (M.stagione ? "Nessun montaggio salvato. Selezionare i file e usare «+ Nuovo montaggio»." : "Nessuna stagione disponibile."));
}
function lavoro() { $("#menu").classList.add("hidden"); $("#lavoro").classList.remove("hidden"); }
function servonoFile() {
  if (M.partite.length) return false;
  toast(M.fsel.size ? "Nessun file selezionato con video e timecode" : "Nessun file selezionato nella colonna «1 · Partite»", true);
  return true;
}
function resetRicerca() {
  for (const k of SET_F) F[k] = new Set();
  F.skill = new Set(["A"]); F.chi = new Set(["propria"]); F.testo = "";
  F.regole = { regole: [], modo: "e" };
  Object.assign(F, { da: "colpo", a: "colpo", pre: MODI.colpo.pre, post: MODI.colpo.post, ordine: "crono" });
  M.B = [{ nome: "", cfg: null }]; M.bAtt = 0; M.unione = "seq";
  M.tolti = new Set();
}
function campiRicerca() {
  $("#f-squadra").value = F.squadra;
  $("#f-testo").value = F.testo; $("#f-ordine").value = F.ordine;
  disegnaRegole(); campiSpezzone();
}
function nuovo() {
  if (servonoFile()) return;
  CUR.id = null; CUR.nome = "";
  resetRicerca();
  squadraCorrente();
  campiRicerca(); lavoro();
  elencoPartite();
  CUR.base = statoJSON(statoCfg()); aggiornaBarra();
}
/* la squadra non fa parte del modello: quella scelta l'ultima volta, se gioca nei file scelti */
function squadraCorrente() {
  const ultima = store.get("mont.squadra", "");
  F.squadra = M.ord.includes(ultima) ? ultima : M.ord[0] || "";
}
function apri(v) {
  if (servonoFile()) return;
  applicaModello(v);
  squadraCorrente();
  campiRicerca(); lavoro();
  elencoPartite();
  CUR.base = statoJSON(statoCfg()); aggiornaBarra();
}
/* un montaggio salvato → F e blocchi (squadra, giocatori e palleggiatore restano da scegliere) */
function applicaModello(v) {
  CUR.id = v.id; CUR.nome = v.nome;
  resetRicerca();
  for (const k of SET_F) F[k] = new Set(F_SQUADRA.includes(k) ? [] : v[k] || []);
  Object.assign(F, { testo: v.testo || "", da: v.da || "colpo", a: v.a || "colpo", pre: v.pre ?? MODI.colpo.pre, post: v.post ?? MODI.colpo.post, ordine: v.ordine || "crono",
    regole: v.regole ? JSON.parse(JSON.stringify(v.regole)) : { regole: [], modo: "e" } });
  M.B = bloccoDaModello(JSON.parse(JSON.stringify(v))); M.B[0].nome = v.nome1 || ""; M.bAtt = 0; M.unione = v.unione || "seq";
}
/* il montaggio com'è adesso, da salvare: ricerca, spezzone e ordine (né i file, né la squadra, né i giocatori) */
const SET_M = SET_F.filter((k) => !F_SQUADRA.includes(k));
function statoCfg(soloRicerca) {
  const r = { testo: F.testo, da: F.da, a: F.a, pre: F.pre, post: F.post, ordine: F.ordine,
    regole: JSON.parse(JSON.stringify(F.regole)) };
  for (const k of SET_M) r[k] = [...F[k]];
  if (soloRicerca) return r;
  // il modello: blocco 1 nei campi principali, gli altri in `blocchi`
  const B = M.B.map((x, i) => ({ nome: x.nome, cfg: { ...(i === M.bAtt ? r : x.cfg), ordine: F.ordine } }));
  const out = JSON.parse(JSON.stringify(B[0].cfg));
  out.blocchi = JSON.parse(JSON.stringify(B.slice(1)));
  out.unione = M.unione; out.nome1 = B[0].nome || "";
  return out;
}
const statoJSON = (v) => JSON.stringify(Object.fromEntries(["testo", "da", "a", "pre", "post", "ordine", "regole", ...SET_M, "blocchi", "unione", "nome1"].map((k) => [k, v[k] ?? null])));
const sporca = () => !$("#lavoro").classList.contains("hidden") && CUR.base !== null && statoJSON(statoCfg()) !== CUR.base;
function aggiornaBarra() {
  $("#sv-nome").textContent = CUR.id ? CUR.nome : "Nuovo montaggio";
  const s = sporca();
  $("#sv-stato").textContent = s ? "● modifiche non salvate" : CUR.id ? "salvato" : "non salvato";
  $("#sv-stato").classList.toggle("dirty", s);
}

function riassunto(modello = false) {
  const v = (k, nomi) => [...F[k]].map((x) => (nomi ? nomi[x] || x : x)).join(", ");
  const p = [];
  if (F.chi.size === 1) p.push(F.chi.has("avversari") ? "avversari" : "squadra");
  p.push(F.skill.size ? v("skill", SKILL) : "tutti i fondamentali");
  if (F.eval.size) p.push("valutazione " + v("eval"));
  if (F.tipo.size) p.push(v("tipo", TIPO));
  if (F.est.size) p.push(v("est", EST));
  if (F.fase.size) p.push(v("fase"));
  if (F.fatt.size) p.push(v("fatt", FATT));
  if (F.ric.size) p.push("ricezione " + v("ric"));
  if (F.esito.size) p.push(v("esito"));
  if (F.rot.size) p.push([...F.rot].map((r) => "P" + r).join(" "));
  if (F.set.size) p.push("set " + v("set"));
  if (F.part.size) p.push("da zona " + v("part"));
  if (F.arr.size) p.push("in zona " + v("arr"));
  if (F.giocatore.size && !modello) p.push([...F.giocatore].map((k) => { const [sq, n] = k.split("|"); const a = M.azioni.find((x) => x.squadraNome === sq && String(x.giocatore) === n); return a ? `${n} ${a.nome}` : n; }).join(", "));
  if (F.pall.size && !modello) p.push("palleggiatore " + [...F.pall].map((k) => k.split("|")[1]).join(", "));
  if (F.combo.size) p.push(v("combo"));
  if (F.testo) p.push(`codice "${F.testo}"`);
  if (Regole.attive(F.regole).length) p.push(Regole.riassunto(F.regole));
  return p.join(" · ");
}
async function salva(come) {
  let nome = CUR.nome;
  if (come || !CUR.id) {
    const proposta = come ? (CUR.nome ? CUR.nome + " (copia)" : "") : `${[...F.skill].map((k) => PLURALE[k] || k).join(" e ") || "Azioni"}`;
    nome = await Salvati.chiediNome(come ? "Salva come nuovo montaggio" : "Salva il montaggio", proposta,
      "Si salvano ricerca, taglio dello spezzone e ordine (es. Attacchi X5 X6 in P1). Squadra, giocatori e palleggiatori non fanno parte del modello: si selezionano all'applicazione.");
    if (!nome) return;
  }
  const voce = { ...statoCfg(), id: come ? null : CUR.id, nome, riassunto: M.B.length > 1 ? M.B.map((_, i) => nomeDi(i)).join(" + ") : riassunto(true), stagione: M.stagione };
  try {
    const v = await Salvati.salva("montaggi", M.stagione, voce);
    CUR.id = v.id; CUR.nome = v.nome; CUR.base = statoJSON(statoCfg());
    aggiornaBarra(); toast(`Salvato "${v.nome}"`);
  } catch (e) { toast("Salvataggio non riuscito: " + e.message, true); }
}
$("#sv-nuova").onclick = () => nuovo();
$("#sv-indietro").onclick = () => menu();
$("#sv-salva").onclick = () => salva(false);
$("#sv-salvacome").onclick = () => salva(true);
$("#sv-cerca").oninput = disegnaMenu;

// ------------------------------------------------------------------ Montaggi per ruolo
/* Per ogni giocatore della squadra, i montaggi salvati assegnati al suo ruolo, filtrati su di lui e sui file
 * selezionati: cartella "<Cognome> - <sigla del ruolo>" dentro la cartella scelta, un video per montaggio
 * ("<Cognome> <nome del montaggio>.mp4"). Impostazioni (montaggi per ruolo, ruoli corretti a mano, cartella) in
 * stagioni/<s>/montaggi-ruoli.json, una voce. Ruolo dal .dvw (campo 13 di 3PLAYERS, `ruoli` di /api/montaggio). */
const RUOLI = [["2", "S", "Schiacciatore"], ["3", "O", "Opposto"], ["4", "C", "Centrale"], ["5", "P", "Palleggiatore"], ["1", "L", "Libero"]];
const SIGLA_R = Object.fromEntries(RUOLI.map(([r, s]) => [r, s]));
const nomeOk = (s) => String(s).replace(/[\\/:*?"<>|]/g, "-").replace(/[. ]+$/, "").trim();
const cognomeDi = (g) => String(g.nome || "").replace(/\s+\S\.$/, "").trim() || `n. ${g.numero}`;
/* sigla dell'avversario in una partita, come nel cartello */
function siglaAvv(path, squadra) {
  const d = M.dati[path] || {}, sq = d.squadre || [], sig = d.sigle || [];
  const i = AliasSq.nome(sq[0]) === squadra ? 1 : 0;
  return sig[i] || corto(sq[i]) || "?";
}
/* giocatori della squadra nelle azioni caricate: chiave come F.giocatore, ruolo più frequente nei file */
function giocatoriRuolo(squadra) {
  const G2 = new Map();
  for (const a of M.azioni) {
    if (a.squadraNome !== squadra || a.giocatore === null || a.giocatore === undefined || setFuori(a)) continue;
    const k = `${squadra}|${a.giocatore}`;
    if (!G2.has(k)) G2.set(k, { k, numero: a.giocatore, nome: a.nome || "", azioni: 0, voti: {}, file: new Set(), perFile: {} });
    const g = G2.get(k);
    g.azioni++;
    g.perFile[a.path] = (g.perFile[a.path] || 0) + 1;
    if (!g.file.has(a.path)) {
      g.file.add(a.path);
      const r = ((M.dati[a.path] || {}).ruoli || {})[`${a.squadra}${String(a.giocatore).padStart(2, "0")}`];
      if (r) g.voti[r] = (g.voti[r] || 0) + 1;
    }
  }
  return [...G2.values()].map((g) => ({ ...g, ruoloFile: String(Object.entries(g.voti).sort((x, y) => y[1] - x[1])[0]?.[0] || "") }))
    .sort((x, y) => x.numero - y.numero);
}
$("#sv-ruoli").onclick = async () => {
  if (servonoFile()) return;
  const montaggi = await Salvati.leggi("montaggi", M.stagione).catch(() => []);
  if (!montaggi.length) return toast("Nessun montaggio salvato nella stagione", true);
  const voci = await Salvati.leggi("ruoli", M.stagione).catch(() => []);
  const R = Object.assign({ id: null, nome: "Montaggi per ruolo", montaggi: {}, ruoli: {}, cartella: "", esclusi: [] }, JSON.parse(JSON.stringify(voci[0] || {})));
  squadraCorrente();
  let squadra = F.squadra, gioc = [], inCorso = false;
  dialog(`<h2>Montaggi per ruolo</h2>
    <p class="note">Per ogni giocatore spuntato, i montaggi salvati del suo ruolo applicati ai ${M.partite.length} file selezionati con video, solo con le sue azioni. Una cartella per giocatore («Cognome - S») con un video per montaggio.</p>
    <div class="ru-riga"><label class="small">Squadra <select id="ru-sq">${M.ord.map((t) => `<option ${t === squadra ? "selected" : ""}>${esc(t)}</option>`).join("")}</select></label></div>
    <h3 class="ru-h">Partite</h3><p class="small">Clic su un set per escluderlo da quella partita (barrato = escluso). Vale per tutti i video e anche nella schermata del montaggio.</p><div id="ru-partite" class="ru-partite"></div>
    <h3 class="ru-h">Montaggi di ogni ruolo</h3><div id="ru-ruoli"></div>
    <h3 class="ru-h">Giocatori</h3><div id="ru-gioc" class="ru-gioc"></div>
    <div class="ru-riga"><label class="small grow">Cartella di destinazione <input type="text" id="ru-cart" readonly placeholder="Nessuna cartella selezionata"></label><button id="ru-scegli">Scegli…</button><label class="small" title="720p = file più leggero, 1080p = qualità migliore">Risoluzione <select id="ru-altezza"></select></label></div>
    <div id="ru-esito" class="small"></div>
    <div class="row-actions"><div class="grow"></div><button id="ru-chiudi">Chiudi</button><button id="ru-salva">Salva impostazioni</button><button class="primary" id="ru-via">Crea i montaggi</button></div>`);
  $("#dlg-card").style.maxWidth = "min(980px, calc(100vw - 24px))";
  $("#ru-cart").value = R.cartella || "";
  menuRisoluzione($("#ru-altezza"));
  const esito = (html) => { const el = $("#ru-esito"); if (el) el.innerHTML = html; };   // la finestra può essere chiusa
  const ruoloDi = (g) => R.ruoli[g.k] || g.ruoloFile;
  const daFare = (g) => (R.montaggi[ruoloDi(g)] || []).map((id) => montaggi.find((v) => v.id === id)).filter(Boolean);
  const disegnaRuoli = () => {
    $("#ru-ruoli").innerHTML = RUOLI.map(([r, s, t]) => `<div class="ru-r"><span class="ru-rn"><b>${s}</b> ${t}</span><span class="chips">${montaggi.map((v) =>
      `<button class="chip ${(R.montaggi[r] || []).includes(v.id) ? "on" : ""}" data-r="${r}" data-id="${esc(v.id)}" title="${esc(v.riassunto || "")}">${esc(v.nome)}</button>`).join("")}</span></div>`).join("");
    $$("#ru-ruoli .chip").forEach((el) => el.onclick = () => {
      const L = R.montaggi[el.dataset.r] = R.montaggi[el.dataset.r] || [];
      const i = L.indexOf(el.dataset.id);
      i < 0 ? L.push(el.dataset.id) : L.splice(i, 1);
      disegnaRuoli(); disegnaGioc();
    });
  };
  /* azioni del giocatore in ogni partita selezionata (0 = non ha giocato o nessuna azione con timecode) */
  const perPartita = (g) => {
    const L = M.partite.filter((p) => M.scelte.has(p.path)).sort((x, y) => data2n(x.data) - data2n(y.data));
    const sig = L.map((p) => siglaAvv(p.path, squadra));
    return L.map((p, i) => {
      const n = g.perFile[p.path] || 0, doppia = sig.filter((x) => x === sig[i]).length > 1;
      return `<span class="${n ? "" : "zero"}" title="${esc(`${p.data || ""} ${p.casa} – ${p.ospite}`)}">${esc(sig[i])}${doppia && p.data ? " " + esc(p.data.slice(0, 5)) : ""} ${n}</span>`;
    }).join("");
  };
  const disegnaGioc = () => {
    if (!gioc.length) { $("#ru-gioc").innerHTML = `<span class="small">Nessun giocatore di ${esc(squadra)} nelle azioni dei file selezionati.</span>`; return; }
    $("#ru-gioc").innerHTML = `<table class="ru-tab"><tr><th></th><th>N.</th><th>Giocatore</th><th>Ruolo</th><th>Video</th></tr>${gioc.map((g) => {
      const f = daFare(g), r = ruoloDi(g);
      return `<tr data-k="${esc(g.k)}"><td><input type="checkbox" ${R.esclusi.includes(g.k) ? "" : "checked"}></td><td>${g.numero}</td><td>${esc(g.nome)} <span class="small">· ${g.azioni} azioni</span><div class="ru-pf">${perPartita(g)}</div></td>
        <td><select><option value="">—</option>${RUOLI.map(([v, s, t]) => `<option value="${v}" ${v === r ? "selected" : ""}>${s} · ${t}</option>`).join("")}</select>${R.ruoli[g.k] && R.ruoli[g.k] !== g.ruoloFile ? ` <span class="small" title="Ruolo nel file: ${esc(SIGLA_R[g.ruoloFile] || "nessuno")}">(corretto)</span>` : ""}</td>
        <td class="small">${f.length ? `${esc(cognomeDi(g))} - ${SIGLA_R[r]}: ${f.map((v) => esc(v.nome)).join(", ")}` : r ? "nessun montaggio per il ruolo" : "ruolo mancante"}</td></tr>`;
    }).join("")}</table>`;
    $$("#ru-gioc tr[data-k]").forEach((tr) => {
      const k = tr.dataset.k, g = gioc.find((x) => x.k === k);
      $("input", tr).onchange = (e) => { R.esclusi = R.esclusi.filter((x) => x !== k); if (!e.target.checked) R.esclusi.push(k); };
      $("select", tr).onchange = (e) => {
        if (e.target.value && e.target.value !== g.ruoloFile) R.ruoli[k] = e.target.value; else delete R.ruoli[k];
        disegnaGioc();
      };
    });
  };
  const disegnaPartite = () => {
    const L = M.partite.filter((p) => M.scelte.has(p.path));
    $("#ru-partite").innerHTML = L.map((p) => {
      const d = M.dati[p.path], fuori = M.setFuori.get(p.path) || new Set();
      const sets = d ? [...new Set(d.azioni.map((a) => String(a.set)))].filter((x) => x && x !== "undefined").sort() : [];
      return `<div class="ru-p" data-p="${esc(p.path)}"><span class="d">${esc(p.data || "")}</span><span class="t">${esc(p.casa)} – ${esc(p.ospite)}</span>
        <span>${sets.map((n) => `<button class="pset ${fuori.has(n) ? "fuori" : ""}" data-s="${n}" title="${fuori.has(n) ? `Set ${n} escluso (clic per includerlo)` : `Clic per escludere il set ${n} di questa partita`}">${n}</button>`).join("")}</span></div>`;
    }).join("") || `<span class="small">Nessuna partita con video per ${esc(squadra)}.</span>`;
    $$("#ru-partite .pset").forEach((b) => b.onclick = () => {
      if (inCorso) return;
      const p = b.closest(".ru-p").dataset.p, f = M.setFuori.get(p) || new Set();
      f.has(b.dataset.s) ? f.delete(b.dataset.s) : f.add(b.dataset.s);
      M.setFuori.set(p, f);
      gioc = giocatoriRuolo(squadra);
      disegnaPartite(); disegnaGioc();
    });
  };
  const caricaGioc = async () => {
    $("#ru-gioc").innerHTML = `<span class="small">Caricamento delle partite…</span>`;
    M.scelte = new Set(M.partite.filter((p) => p.casa === squadra || p.ospite === squadra).map((p) => p.path));
    await caricaAzioni();
    $("#v-msg").textContent = "";
    gioc = giocatoriRuolo(squadra);
    disegnaPartite(); disegnaGioc();
  };
  disegnaRuoli(); caricaGioc();
  $("#ru-sq").onchange = (e) => { squadra = e.target.value; store.set("mont.squadra", squadra); caricaGioc(); };
  $("#ru-scegli").onclick = async () => {
    const r = await api("/api/scegli", { tipo: "cartella", iniziale: R.cartella || "" });
    if (r.path) { R.cartella = r.path; $("#ru-cart").value = r.path; }
  };
  $("#ru-chiudi").onclick = () => { if (inCorso) return toast("Creazione in corso: attendere la fine", true); chiudiDialog(); };
  const salvaR = async () => {
    try { const v = await Salvati.salva("ruoli", M.stagione, { ...R, nome: R.nome || "Montaggi per ruolo" }); R.id = v.id; return true; }
    catch (e) { toast("Salvataggio non riuscito: " + e.message, true); return false; }
  };
  $("#ru-salva").onclick = async () => { if (await salvaR()) toast("Impostazioni salvate"); };
  $("#ru-via").onclick = async () => {
    if (!R.cartella) return toast("Nessuna cartella di destinazione selezionata", true);
    const lista = [];
    for (const g of gioc) {
      if (R.esclusi.includes(g.k)) continue;
      for (const v of daFare(g)) lista.push({ g, v });
    }
    if (!lista.length) return toast("Nessun video da creare: assegnare i montaggi ai ruoli e spuntare i giocatori", true);
    try {
      const manca = await videoMancanti([...M.scelte]);
      if (manca.length) { esito(`<div class="fs-doppi">Creazione non avviata, video non disponibili su questo PC:</div>${righeMancanti(manca)}`); return toast("Creazione non avviata: video non disponibili", true); }
    } catch { /* controllo non eseguito: gli errori compaiono alla fine, per ogni video */ }
    if (!(await salvaR())) return;
    inCorso = true;
    lettore.azzera();
    ["ru-via", "ru-salva", "ru-sq", "ru-scegli", "ru-altezza"].forEach((id) => $("#" + id).disabled = true);
    const fatti = [], vuoti = [], errori = [];
    const sel = [...M.scelte];
    try {
      for (const [i, { g, v }] of lista.entries()) {
        const cartella = `${R.cartella.replace(/[\\/]+$/, "")}\\${nomeOk(`${cognomeDi(g)} - ${SIGLA_R[ruoloDi(g)]}`)}`;
        const out = `${cartella}\\${nomeOk(`${cognomeDi(g)} ${v.nome}`)}.mp4`;
        const dove = `${i + 1} di ${lista.length} · ${cognomeDi(g)} · ${v.nome}`;
        esito(`${esc(dove)} · preparazione…`);
        M.scelte = new Set(sel);
        applicaModello(v);
        F.squadra = squadra; F.giocatore = new Set([g.k]);
        calcola();
        const clip = M.clip.filter((_, j) => M.sel.has(j));
        if (!clip.length) { vuoti.push(`${cognomeDi(g)} ${v.nome}`); continue; }
        try {
          const r = await esportaClip(clip, out);
          const j = await attendiLavoro(r.chiave, (pct, msg) => esito(`${esc(dove)} · ${clip.length} spezzoni · ${pct}% ${esc(msg)}`));
          if (j.stato === "fatto") fatti.push(out); else errori.push(`${cognomeDi(g)} ${v.nome}: ${j.messaggio}`);
        } catch (e) { errori.push(`${cognomeDi(g)} ${v.nome}: ${e.message}`); }
      }
    } finally {
      inCorso = false;
      ["ru-via", "ru-salva", "ru-sq", "ru-scegli", "ru-altezza"].forEach((id) => { const el = $("#" + id); if (el) el.disabled = false; });
    }
    esito(`<b>${fatti.length} video creati</b> in ${esc(R.cartella)}` +
      (vuoti.length ? `<div>Senza azioni, non creati: ${esc(vuoti.join(", "))}</div>` : "") +
      (errori.length ? `<div class="fs-doppi">Non riusciti: ${esc(errori.join(" · "))}</div>` : ""));
    toast(`Montaggi per ruolo: ${fatti.length} video creati${errori.length ? `, ${errori.length} non riusciti` : ""}`, !!errori.length);
    if (fatti.length) api("/api/apri-cartella", { path: fatti[0].replace(/\\[^\\]+$/, "") }).catch(() => {});
  };
};

async function avvio() {
  M.stagione = await selettoreStagione($("#sel-stagione"), async (n) => {
    if (sporca() && !(await perdere())) { $("#sel-stagione").value = M.stagione; store.set("stagione", M.stagione); return; }
    CUR.base = null; CUR.id = null;
    M.stagione = n; M.dati = {}; M.scelte = new Set(); await caricaFile(); menu();
  });
  await caricaFile();
  const qs = new URLSearchParams(location.search);
  history.replaceState(null, "", "/montaggi");
  if (qs.get("path")) {
    // dal menu ⋯ di una partita: solo quel file, senza toccare la scelta salvata
    const f = M.files.find((x) => x.path === qs.get("path"));
    if (!f || !conVideo(f)) toast("File non presente nella stagione selezionata o senza video e timecode", true);
    else { M.fsel = new Set([f.path]); usaScelta(); return nuovo(); }
  }
  if (qs.get("m")) {
    const v = (await Salvati.leggi("montaggi", M.stagione).catch(() => [])).find((x) => x.id === qs.get("m"));
    if (v) return apri(v);
  }
  menu();
}

function etichetta(a, conPartita) {
  const chi = a.giocatore === null || a.giocatore === undefined ? "" : `${a.giocatore} ${a.nome}`.trim();
  const val = (SKILL[a.fondamentale] || a.fondamentale) + (a.valutazione ? " " + a.valutazione : "");
  // con più partite scrivo data e avversario (il nome per esteso non ci sta nella scritta del video)
  const dove = conPartita ? `${a.pdata} vs ${a.pcasa === F.squadra ? a.posp : a.pcasa}` : `set ${a.set}`;
  return [`${a.squadraNome} ${chi}`.trim(), val, dove, a.punteggio].filter(Boolean).join(" · ");
}
function disegna() {
  const n = M.sel.size, piu = M.scelte.size > 1;
  const dur = M.clip.filter((_, i) => M.sel.has(i)).reduce((s, c) => s + (c.fine - c.inizio), 0);
  $("#n-clip").textContent = `${n} spezzoni`;
  $("#durata").textContent = n ? ` · ${Math.floor(dur / 60)} min ${Math.round(dur % 60)} s di filmato${piu ? ` · ${new Set(M.clip.map((c) => c.a.path)).size} partite` : ""}` : "";
  $("#elenco").innerHTML = M.clip.map((c, i) => `<div class="riga ${M.sel.has(i) ? "" : "off"} ${i === M.i ? "cur" : ""}" data-i="${i}">
      <input type="checkbox" ${M.sel.has(i) ? "checked" : ""} data-c="${i}">
      <span class="t">${fmtT(c.inizio)}</span>
      <span class="cod ${c.a.squadraNome === F.squadra ? "home" : "away"}">${esc(c.a.codice)}</span>
      <span class="d">${M.B.length > 1 ? `<span class="bn" title="Blocco ${c.b + 1}">${c.b + 1}</span> ` : ""}${esc(etichetta(c.a, piu))}</span>
      <span class="small">${esc(c.a.fase === "break" ? "break" : "c.palla")} · P${esc(c.a.rotazione || "?")} · ${Math.round(c.fine - c.inizio)} s</span>
    </div>`).join("") || `<div class="empty">${esc(motivoVuoto())}</div>`;
  $$("#elenco .riga").forEach((el) => {
    el.onclick = (e) => { if (e.target.tagName !== "INPUT") vai(Number(el.dataset.i)); };
  });
  $$("#elenco input").forEach((el) => el.onchange = () => {
    const i = Number(el.dataset.c);
    spunta([i], el.checked);
  });
  lettore.aggiorna(pezziMontaggio());
}
const chiaveClip = (c) => `${c.a.path}|${c.a.riga}|${c.b}`;
function spunta(indici, si) {
  for (const i of indici) {
    si ? M.sel.add(i) : M.sel.delete(i);
    si ? M.tolti.delete(chiaveClip(M.clip[i])) : M.tolti.add(chiaveClip(M.clip[i]));
  }
  disegna();
}
function fmtT(t) { const m = Math.floor(t / 60), s = Math.floor(t % 60); return `${m}:${String(s).padStart(2, "0")}`; }
function motivoVuoto() {
  if (!M.scelte.size) return "Nessuna partita selezionata.";
  if (!M.azioni.length) return "Nessuna azione con timecode nelle partite selezionate.";
  const squadre = [...new Set(M.azioni.map((a) => a.squadraNome))];
  if (!squadre.includes(F.squadra)) return `In queste partite non gioca "${F.squadra}": ci sono ${squadre.join(" e ")}.`;
  return "Nessuna azione con questa ricerca.";
}

// ------------------------------------------------------------------ anteprima del montaggio
/* Il video lo muove solo `lettore` (lettore.js); qui la sequenza dei pezzi, la barra e i comandi. */
const lettore = new LettoreMontaggio(video, { onStato: () => statoLettore(), onTempo: () => tempoLettore(), onErrore: (m) => toast(m, true) });
/* la sequenza com'è nell'esportazione: cartello iniziale, cartello di ogni blocco, spezzoni. Gli spezzoni non spuntati
 * ci sono (si possono guardare) ma fuori dal montaggio */
function pezziMontaggio() {
  const P = [], durata = Math.max(1, G.cfg.durata || 4), blocchi = cartelliBlocchi();
  let prima = null;
  M.clip.forEach((c, i) => {
    const url = (M.dati[c.a.path] || {}).video_url || "", dentro = M.sel.has(i);
    if (dentro) {
      const cart = (b) => P.push({ tipo: "cartello", chiave: `cartello ${b}`, b, url, fondo: c.inizio + 1, durata, dentro: true });
      if (!prima && G.cfg.cartello) cart(null);
      if (blocchi && (!prima || prima.b !== c.b)) cart(c.b);
      prima = c;
    }
    P.push({ tipo: "clip", chiave: chiaveClip(c), i, url, inizio: c.inizio, fine: c.fine, durata: c.fine - c.inizio, dentro });
  });
  return P;
}
const pezzoDi = (i) => lettore.pezzi.findIndex((p) => p.i === i);
/* clic su una riga: se il video era in corsa continua da lì, se era fermo resta fermo */
function vai(i) { lettore.vai(pezzoDi(i)); }
/* posizione dello spezzone i fra quelli spuntati (1…n); uno non spuntato conta come se lo fosse */
function posizione(i) {
  const sel = M.clip.map((_, k) => k).filter((k) => M.sel.has(k) || k === i);
  return [sel.indexOf(i) + 1, M.sel.size + (M.sel.has(i) ? 0 : 1)];
}
const testo = (el, t) => { if (el.textContent !== t) el.textContent = t; };
/* cambiato qualcosa: pezzo, riproduzione o pausa, partita intera, sequenza */
function statoLettore() {
  const L = lettore, p = L.pezzo, partita = L.modo === "partita";
  const c = p && p.tipo === "clip" ? M.clip[p.i] : null;
  M.i = c ? p.i : -1;
  testo($("#b-play"), L.corsa ? "⏸ Pausa" : L.pezzo && !L.finito ? "▶ Riprendi" : "▶ Riproduci il montaggio");
  testo($("#b-partita"), partita ? "↩ Torna allo spezzone" : "Partita intera");
  $("#b-partita").disabled = !p; $("#b-partita").classList.toggle("on", partita);
  $("#b-inizio").disabled = $("#b-prev").disabled = $("#b-next").disabled = !M.sel.size;
  $("#video-box").classList.toggle("partita", partita);
  let st = "—";
  if (L.errore) st = L.errore;
  else if (L.finito) st = "fine del montaggio";
  else if (p && p.tipo === "cartello") st = p.b == null ? "cartello iniziale" : `cartello del blocco ${p.b + 1} · ${nomeDi(p.b)}`;
  else if (c) { const [n, tot] = posizione(p.i); st = `${partita ? "partita intera · dallo " : ""}spezzone ${n} di ${tot} · ${etichetta(c.a, true)}`; }
  testo($("#v-stato"), st); $("#v-stato").classList.toggle("err", !!L.errore);
  if (p !== statoLettore.p && (p && p.chiave) !== (statoLettore.p && statoLettore.p.chiave)) pezzoCambiato(c, p);
  statoLettore.p = p;
  segnaRiga();
  if (L.pronto || !p || partita) disegnaSopra();         // prima dell'arrivo resta la grafica di prima, insieme alla sua immagine
  mostraTempoEvento(); disegnaBarra(); tempoLettore();
}
/* spezzone nuovo: il numero compare sul video e l'elenco scorre fino alla sua riga */
function pezzoCambiato(c, p) {
  const el = $("#v-cambio");
  el.classList.toggle("hidden", !c);
  if (!c) return;
  el.textContent = posizione(p.i).join(" / ");
  el.style.animation = "none"; void el.offsetWidth; el.style.animation = "";
  const riga = $(`#elenco .riga[data-i="${p.i}"]`);
  if (riga) riga.scrollIntoView({ block: "nearest" });
}
function segnaRiga() {
  $$("#elenco .riga.cur").forEach((el) => { if (Number(el.dataset.i) !== M.i) el.classList.remove("cur"); });
  const r = M.i >= 0 && $(`#elenco .riga[data-i="${M.i}"]`);
  if (r) r.classList.add("cur");
}
/* a ogni fotogramma: punto sulla barra, tempo passato e secondi alla fine dello spezzone */
function tempoLettore() {
  const L = lettore, partita = L.modo === "partita";
  const t = partita ? (L.meta ? L.meta.t : video.currentTime) : L.tempo(), tot = partita ? video.duration || 0 : L.totale;
  const f = tot ? Math.min(1, t / tot) : 0;
  $("#v-fatto").style.width = $("#v-punto").style.left = `${(f * 100).toFixed(2)}%`;
  $("#v-punto").classList.toggle("hidden", !L.pezzo);
  testo($("#v-tempo"), `${fmtT(t)} / ${fmtT(tot)}`);
  const p = L.pezzo, resta = p && !partita && !L.finito && p.tipo === "clip" ? Math.ceil(p.durata - L.nelPezzo()) : 0;
  testo($("#v-resta"), resta > 0 ? `${resta} s alla fine` : "");
  const ln = $("#v-linea");
  ln.setAttribute("aria-valuemax", Math.round(tot)); ln.setAttribute("aria-valuenow", Math.round(t)); ln.setAttribute("aria-valuetext", $("#v-tempo").textContent);
}
/* La barra: una tacca per spezzone, larga quanto dura, con uno stacco più largo al cambio di partita; in partita intera
 * il video completo con segnati i suoi spezzoni. */
function disegnaBarra() {
  const ln = $("#v-linea"), cv = $("#v-tacche"), W = ln.clientWidth, H = ln.clientHeight, dpr = window.devicePixelRatio || 1;
  if (!W) return;
  if (cv.width !== Math.round(W * dpr) || cv.height !== Math.round(H * dpr)) { cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr); }
  const ctx = cv.getContext("2d"), css = getComputedStyle(document.documentElement), col = (n) => css.getPropertyValue(n).trim();
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.clearRect(0, 0, W, H);
  const L = lettore, tacca = (x, w, c) => { ctx.fillStyle = c; ctx.fillRect(x, 0, Math.max(1, w), H); };
  if (L.modo === "partita") {
    const d = video.duration || 0;
    tacca(0, W, col("--card-2"));
    if (d) L.pezzi.forEach((p, k) => { if (p.tipo === "clip" && p.url === L.pezzo.url && (p.dentro || k === L.k)) tacca(p.inizio / d * W, p.durata / d * W, col(k === L.k ? "--accent" : "--sel-forte")); });
    return;
  }
  if (!L.totale) return tacca(0, W, col("--card-2"));
  const px = W / L.totale, stretto = L.pezzi.filter((p) => p.dentro).length * 4 > W;
  let url = null;
  L.pezzi.forEach((p, k) => {
    if (!p.dentro) return;
    const x = L.inizi[k] * px, g = url !== null && url !== p.url ? 3 : stretto || !k ? 0 : 1;
    url = p.url;
    tacca(x + g, p.durata * px - g, col(k === L.k ? "--sel-bordo" : p.tipo === "cartello" ? "--ter-cont" : "--sec-cont"));
  });
}
{
  const ln = $("#v-linea"), tip = $("#v-tip");
  const tDi = (e) => { const r = ln.getBoundingClientRect(); return Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)) * (lettore.modo === "partita" ? video.duration || 0 : lettore.totale); };
  const mostraTip = (e) => {
    const t = tDi(e), L = lettore;
    let s = fmtT(t);
    if (L.modo !== "partita") {
      const k = L.pezzi.findIndex((p, j) => p.dentro && t < L.inizi[j] + p.durata), p = L.pezzi[k];
      if (p) s += p.tipo === "cartello" ? ` · cartello${p.b == null ? " iniziale" : ` · ${nomeDi(p.b)}`}` : ` · ${posizione(p.i)[0]} · ${etichetta(M.clip[p.i].a, true)}`;
    }
    tip.textContent = s; tip.classList.toggle("hidden", !lettore.pezzi.length);
    const r = ln.getBoundingClientRect(), w = tip.offsetWidth;
    tip.style.left = `${Math.max(0, Math.min(r.width - w, e.clientX - r.left - w / 2))}px`;
  };
  let tiene = false, ultimo = 0;
  ln.onpointerdown = (e) => { if (e.button) return; e.preventDefault(); tiene = true; ln.setPointerCapture(e.pointerId); ultimo = performance.now(); lettore.cerca(tDi(e)); };
  // trascinando: un salto ogni 120 ms, poi quello esatto al rilascio
  ln.onpointermove = (e) => { mostraTip(e); if (tiene && performance.now() - ultimo > 120) { ultimo = performance.now(); lettore.cerca(tDi(e)); } };
  ln.onpointerup = (e) => { if (tiene) { tiene = false; lettore.cerca(tDi(e)); } };
  ln.onpointercancel = () => { tiene = false; };
  ln.onpointerleave = () => tip.classList.add("hidden");
  new ResizeObserver(() => disegnaBarra()).observe(ln);

  const parti = (ok) => { if (!ok) toast("Nessuno spezzone da riprodurre", true); };
  const comandi = {
    "b-play": () => parti(lettore.alterna()), "b-inizio": () => parti(lettore.daCapo()),
    "b-prev": () => lettore.precedente(), "b-next": () => lettore.prossimo(),
    "b-partita": () => (lettore.modo === "partita" ? lettore.ricomincia() : lettore.partita()),
    "b-schermo": () => { document.fullscreenElement ? document.exitFullscreen() : $("#video-box").requestFullscreen().catch(() => {}); },
  };
  for (const [id, fn] of Object.entries(comandi)) {
    $("#" + id).onclick = fn;
    $("#" + id).onmousedown = (e) => e.preventDefault();      // il fuoco resta alla pagina: lo spazio è sempre play / pausa
  }
  video.onclick = comandi["b-play"];
  video.ondblclick = comandi["b-schermo"];
  document.addEventListener("fullscreenchange", () => { $("#b-schermo").title = document.fullscreenElement ? "Esci da schermo intero (Esc)" : "Schermo intero (F)"; });

  // volume (l'MP4 esportato è senza audio)
  const vol = store.get("mont.volume", { v: 1, muto: false });
  const metti = () => { video.volume = vol.v; video.muted = vol.muto; $("#v-volume").value = vol.muto ? 0 : vol.v; testo($("#b-muto"), vol.muto || !vol.v ? "🔇" : "🔊"); };
  $("#b-muto").onclick = () => { vol.muto = !vol.muto; if (!vol.muto && !vol.v) vol.v = 1; metti(); store.set("mont.volume", vol); };
  $("#b-muto").onmousedown = (e) => e.preventDefault();
  $("#v-volume").oninput = (e) => { vol.v = Number(e.target.value); vol.muto = !vol.v; metti(); store.set("mont.volume", vol); };
  metti();

  // spazio = play / pausa, ← → = spezzone (5 s in partita intera), F = schermo intero
  document.addEventListener("keydown", (e) => {
    if (e.defaultPrevented || e.ctrlKey || e.altKey || e.metaKey || $("#lavoro").classList.contains("hidden")) return;
    if (e.target.closest("input:not([type=checkbox]), select, textarea, button, [contenteditable]") || $$(".modal").some((m) => !m.classList.contains("hidden"))) return;
    const partita = lettore.modo === "partita", salta = (s) => lettore.cerca((lettore.meta ? lettore.meta.t : video.currentTime) + s);
    const fn = { " ": comandi["b-play"], ArrowLeft: partita ? () => salta(-5) : comandi["b-prev"], ArrowRight: partita ? () => salta(5) : comandi["b-next"],
      f: comandi["b-schermo"], F: comandi["b-schermo"] }[e.key];
    if (!fn) return;
    e.preventDefault();
    if (e.repeat && !(partita && e.key.startsWith("Arrow"))) return;
    fn();
  });
}
$("#b-tutti").onclick = () => spunta(M.clip.map((_, i) => i), true);
$("#b-nessuno").onclick = () => spunta(M.clip.map((_, i) => i), false);
$("#btn-help").onclick = () => $("#help").classList.toggle("hidden");

// ------------------------------------------------------------------ correggere i tempi
/* Il tempo dell'azione si corregge al volo mentre guardi: si scrive subito nel .dvw
 * nel file aperto (si lavora a file, come in Rilevazione), con la copia .bak prima. */
const T = { ultimoScarto: 0 };
const nomeFile = (p) => String(p).split("\\").pop().split("/").pop();
function clipOra() { return M.clip[M.i]; }
function mostraTempoEvento() {
  const c = clipOra();
  $("#t-ev").textContent = c ? fmtT(c.a.t) : "—";
  ["t-meno", "t-piu"].forEach((id) => $("#" + id).disabled = !c);
  $("#t-qui").disabled = !c || !lettore.pronto;           // solo con il video arrivato nel punto chiesto
  $("#t-tutti").disabled = !c;
}
async function cambiaTempo(nuovo) {
  const c = clipOra();
  if (!c) return toast("Nessuno spezzone selezionato", true);
  const t = Math.max(0, Math.round(nuovo));
  const scarto = t - c.a.t;
  if (!scarto) return;
  try {
    const vecchio = c.a.path;
    const r = await api("/api/montaggio/tempo", { path: vecchio, versione: M.dati[vecchio].versione, changes: { [c.a.riga]: t } });
    M.dati[vecchio].versione = r.versione;
    T.ultimoScarto = scarto;
    aggiornaAzione(c.a, t);
    rimappa(vecchio, r.salvato);
    const pr = testoPropagato(r.propagato);
    toast(`Tempo ${fmtT(t)} (${scarto > 0 ? "+" : ""}${scarto} s) salvato in ${nomeFile(r.salvato)}${pr.testo}`, pr.errore);
  } catch (e) { if (!(await rileggi(e, c.a.path))) toast("Salvataggio del timecode non riuscito: " + e.message, true); }
}
/* partita cambiata in un'altra finestra (Rilevazione, Post-scout): si rileggono le sue azioni, niente viene scritto */
async function rileggi(e, path) {
  if (!e.dati || !e.dati.conflitto) return false;
  delete M.dati[path];
  await caricaAzioni(); calcola();
  toast("Partita modificata in un'altra finestra: elenco aggiornato, timecode non salvato. Ripetere l'operazione", true);
  return true;
}
/* la prima correzione su un file originale fa nascere il "<nome> - sync.dvw": da lì in poi
 * la partita è quella (l'originale non si tocca mai) */
function rimappa(vecchio, nuovo) {
  if (!nuovo || vecchio === nuovo || M.dati[nuovo]) return;
  M.dati[nuovo] = M.dati[vecchio]; delete M.dati[vecchio];
  if (M.scelte.delete(vecchio)) M.scelte.add(nuovo);
  const p = M.partite.find((x) => x.path === vecchio);
  if (p) p.path = nuovo;
  for (const a of M.dati[nuovo].azioni) a.path = nuovo;
  const k = (x) => (x.startsWith(vecchio + "|") ? nuovo + x.slice(vecchio.length) : x);
  M.tolti = new Set([...M.tolti].map(k));
  lettore.rinomina(k);
}
function aggiornaAzione(a, t) {
  if (a.t_azione === a.t) a.t_azione = t;
  if (a.t_fine === a.t) a.t_fine = t;
  a.t = t;
  // tutti gli spezzoni dello scambio: i tagli "tocco precedente", "fine azione"… dipendono anche dagli altri tocchi
  for (const c of M.clip) if (c.a === a || (a._sc && c.a._sc === a._sc)) Object.assign(c, conCfg(cfgDi(c.b), () => tempi(c.a)));
  disegna();
  if (clipOra() && clipOra().a === a) lettore.ricomincia();       // si rivede lo spezzone con il timecode nuovo
}
$("#t-meno").onclick = () => { const c = clipOra(); if (c) cambiaTempo(c.a.t - 1); };
$("#t-piu").onclick = () => { const c = clipOra(); if (c) cambiaTempo(c.a.t + 1); };
$("#t-qui").onclick = () => cambiaTempo(Math.floor(video.currentTime));
$("#t-tutti").onclick = async () => {
  const c = clipOra();
  if (!c) return toast("Nessuno spezzone selezionato", true);
  const val = await Salvati.chiediNome("Sposta tutti i timecode", String(T.ultimoScarto || 1),
    `${esc(c.a.partita)} — Secondi di spostamento (negativo = prima, positivo = dopo).`, "Sposta");
  if (val === null) return;
  const dt = Number(String(val).replace(",", "."));
  if (!dt) return;
  try {
    const vecchio = c.a.path;
    const r = await api("/api/montaggio/sposta", { path: vecchio, versione: M.dati[vecchio].versione, secondi: dt });
    M.dati[vecchio].versione = r.versione;
    for (const a of M.dati[vecchio].azioni) {
      for (const k of ["t", "t_azione", "t_fine"]) if (a[k] !== null && a[k] !== undefined) a[k] = Math.max(0, a[k] + dt);
    }
    rimappa(vecchio, r.salvato);
    calcola();
    if (clipOra() && clipOra().a.path === r.salvato) lettore.ricomincia();
    const pr = testoPropagato(r.propagato);
    toast(`Spostati ${r.righe} timecode di ${dt > 0 ? "+" : ""}${dt} s in ${nomeFile(r.salvato)}${pr.testo}`, pr.errore);
  } catch (e) { if (!(await rileggi(e, c.a.path))) toast("Operazione non riuscita: " + e.message, true); }
};

// ------------------------------------------------------------------ esportazione
// nome proposto: cognome del giocatore + lettera del fondamentale ("Cartilonne A"); con più giocatori i cognomi
// (fino a tre), con più fondamentali le lettere unite da + ("Cartilonne A+S"); senza giocatori la squadra
function nomeEsportazione(clip) {
  const gioc = [], fond = [];
  for (const { a } of clip) {
    const cogn = a.giocatore == null ? "" : (String(a.nome || "").replace(/\s+\S\.$/, "").trim() || `n. ${a.giocatore}`);
    if (cogn && !gioc.includes(cogn)) gioc.push(cogn);
    if (a.fondamentale && !fond.includes(a.fondamentale)) fond.push(a.fondamentale);
  }
  const chi = gioc.length && gioc.length <= 3 ? gioc.join(", ") : F.squadra || "Montaggio";
  return `${chi} ${fond.join("+")}`.trim();
}

$("#b-esporta").onclick = async () => {
  const clip = M.clip.filter((_, i) => M.sel.has(i));
  if (!clip.length) return toast("Nessuno spezzone selezionato", true);
  try {
    const manca = await videoMancanti([...new Set(clip.map((c) => c.a.path))]);
    avvisoVideo();
    if (manca.length) return void erroreVideo(manca);
  } catch { /* controllo non eseguito: l'esportazione parte e un eventuale errore del server si vede nella finestra */ }
  const nome = `${nomeEsportazione(clip)}.mp4`.replace(/[\\/:*?"<>|]/g, "-");
  const { path: out } = await api("/api/scegli", { tipo: "salva-video", iniziale: nome });
  if (!out) return;
  try {
    $("#prog").classList.remove("hidden");
    $("#prog-msg").textContent = "Preparazione della grafica…";
    const r = await esportaClip(clip, out);
    M.job = r.chiave;
    $("#prog").classList.remove("hidden");
    $("#prog-msg").textContent = `montaggio di ${r.spezzoni} spezzoni da ${r.video} video…`;
    poll(r.chiave, nomeFile(out));
  } catch (e) {
    $("#prog").classList.add("hidden");
    scelta("Esportazione non riuscita", esc(e.message), [], "Chiudi");
  }
};
/* Risoluzione dei video esportati (720 o 1080), ricordata con la grafica: menu accanto a Esporta e in Montaggi per ruolo. */
const altezzaVideo = () => (Number(G.cfg.altezza) === 1080 ? 1080 : 720);
const RISOLUZIONI = `<option value="720">720p</option><option value="1080">1080p</option>`;
function menuRisoluzione(el) {
  el.innerHTML = RISOLUZIONI; el.value = altezzaVideo();
  el.onchange = () => { G.cfg.altezza = Number(el.value); $("#x-altezza").value = el.value; salvaGrafica(); };
}
/* Grafica degli spezzoni (stesso disegno dell'anteprima, come PNG) e avvio dell'esportazione sul server.
 * Usa lo stato della pagina (blocchi, nome del montaggio, squadra, giocatori) per cartelli e didascalie. */
async function esportaClip(clip, out) {
  const sfondo = document.createElement("video");          // sfondo dei cartelli: mai il video dell'anteprima
  sfondo.muted = true; sfondo.preload = "auto";
  try { return await api("/api/montaggio/esporta", await datiEsportazione(clip, out, sfondo)); }
  finally { sfondo.removeAttribute("src"); sfondo.load(); }
}
async function datiEsportazione(clip, out, sfondo) {
  const lista = [];
  // la grafica si disegna in coordinate 1280x720, ingrandite di k alla risoluzione scelta
  const altezza = altezzaVideo(), k = altezza / 720;
  const cv = document.createElement("canvas"); cv.width = 1280 * k; cv.height = altezza;
  const striscia = document.createElement("canvas");
  for (const c of clip) {
    const x = { path: c.a.path, inizio: c.inizio, fine: c.fine };
    const ctx = cv.getContext("2d"); ctx.setTransform(k, 0, 0, k, 0, 0); ctx.clearRect(0, 0, 1280, 720);
    const b = graficaSpezzone(ctx, 1280, 720, c);
    if (b) {
      // y pari: nel video 4:2:0 il colore ha metà delle righe
      const y = Math.floor(b.y * k / 2) * 2, h = Math.min(altezza, Math.ceil((b.y + b.h) * k)) - y;
      striscia.width = cv.width; striscia.height = h;
      striscia.getContext("2d").drawImage(cv, 0, y, cv.width, h, 0, 0, cv.width, h);
      Object.assign(x, { png: striscia.toDataURL("image/png"), y });
    }
    lista.push(x);
  }
  // cartello di ogni blocco davanti al suo primo spezzone (stesso disegno del cartello iniziale)
  if (cartelliBlocchi()) {
    for (let i = clip.length - 1; i >= 0; i--) {
      if (i > 0 && clip[i].b === clip[i - 1].b) continue;
      await fotogramma(sfondo, clip[i]);
      disegnaCartello(cv, sfondo, clipDelBlocco(clip[i].b), clip[i].b);
      lista.splice(i, 0, { cartello: cv.toDataURL("image/png"), durata: G.cfg.durata || 4 });
    }
  }
  let cartello = null;
  if (G.cfg.cartello) {
    await fotogramma(sfondo, clip[0]);
    disegnaCartello(cv, sfondo, clip);
    cartello = { png: cv.toDataURL("image/png"), durata: G.cfg.durata || 4 };
  }
  return { out, clip: lista, cartello, altezza };
}
/* fine di un'esportazione: {stato: "fatto" | "errore", messaggio}; avanza(pct, msg) durante il lavoro */
function attendiLavoro(chiave, avanza) {
  return new Promise((ok) => {
    let buchi = 0;
    const t = setInterval(async () => {
      let lavori = null;
      try { lavori = await api("/api/lavori"); } catch { lavori = null; }
      const j = lavori && lavori[chiave];
      if (!j) {
        if (++buchi < 4) return;
        clearInterval(t);
        return ok({ stato: "errore", messaggio: lavori ? "lavoro non più presente sul server (riavviato)" : "server non raggiungibile" });
      }
      buchi = 0;
      if (avanza) avanza(j.avanzamento, j.messaggio);
      if (j.stato !== "in corso") { clearInterval(t); ok(j); }
    }, 1500);
  });
}
// segue un'esportazione; se il server non risponde più (chiuso o caduto) lo dice invece di restare fermo
async function poll(chiave, file) {
  const j = await attendiLavoro(chiave, (pct, msg) => {
    $("#prog-bar").style.width = pct + "%";
    $("#prog-msg").textContent = `${file} · ${msg}`;
  });
  if (j.stato === "fatto") { toast("Montaggio pronto: " + j.messaggio); api("/api/apri-cartella", { path: j.messaggio }).catch(() => {}); }
  else if (j.avanzamento === undefined) {
    $("#prog-msg").textContent = `Esportazione interrotta: ${file}`;
    toast(`Esportazione di ${file} interrotta: ${j.messaggio}. Avviare di nuovo l'esportazione.`, true);
    return;
  } else toast("Montaggio non riuscito: " + j.messaggio, true);
  setTimeout(() => $("#prog").classList.add("hidden"), 4000);
}
// ------------------------------------------------------------------ sovraimpressione
/* Impostazioni in montaggi.json (voce "grafica"), disegno in grafica.js. */
const G = {
  cfg: { logo: "", nome: "SpikeLabs", cartello: true, cartBlocchi: true, durata: 4, titolo: "", etichetta: "Analisi video",
    altezza: 720, ov: true, pos: "alto", tabellone: true, giocatore: true, marchio: true,
    did: true, didBlocco: true, didFase: true, didAttacco: true, didRic: true, didRot: true, didSet: false, didPartita: false },
  logo: null, salva: null,
};
const PLURALE = { S: "Battute", R: "Ricezioni", E: "Alzate", A: "Attacchi", B: "Muri", D: "Difese", F: "Free ball" };
const VAL = { "#": "#", "+": "+", "!": "!", "-": "−", "/": "/", "=": "=" };

// "Tiesse Volley Letojanni" → "Tiesse V.", come sui tabelloni
function corto(n) {
  const p = String(n || "").trim().split(/\s+/);
  return p.length > 1 ? `${p[0].slice(0, 11)} ${p[1][0]}.` : p[0] || "";
}
/* Cosa c'è scritto sullo spezzone: per l'attacco il nome della combinazione, per l'alzata quello
 * della chiamata (le basi), per gli altri il fondamentale con il tipo (come "Battuta Q"). */
function descrizione(a) {
  const d = M.dati[a.path] || {}, k = (a.combinazione || "").toUpperCase();
  if (a.fondamentale === "A") return (d.combinazioni || {})[k] || (k ? `Attacco ${k}` : `Attacco${a.tipo ? " " + (TIPO[a.tipo] || a.tipo) : ""}`);
  if (a.fondamentale === "E") return (d.chiamate || {})[k] || (k ? `Alzata ${k}` : "Alzata");
  if (a.fondamentale === "S" || a.fondamentale === "R") return `${SKILL[a.fondamentale]}${a.tipo ? " " + a.tipo : ""}`;
  return SKILL[a.fondamentale] || a.fondamentale;
}
/* La didascalia in basso: il blocco (o il montaggio) e le voci scelte nella scheda Sovraimpressione. */
const FASE_T = { "cambio palla": "Cambio palla", break: "Break" };
function infoDidascalia(c) {
  const a = c.a, g = G.cfg, v = [];
  const titolo = g.didBlocco ? (M.B.length > 1 ? nomeDi(c.b) : CUR.nome || "") : "";
  if (g.didFase && a.fase) v.push(FASE_T[a.fase] || a.fase);
  if (g.didAttacco) { const f = faseAtt(a); if (f) v.push(f === "ricezione" ? "Primo attacco dopo ricezione" : "Contrattacco"); }
  if (g.didRic && a.ricezione) v.push(`Ricezione ${VAL[a.ricezione] || a.ricezione}`);
  if (g.didRot && a.rotazione) v.push(`P${a.rotazione}`);
  if (g.didSet) v.push(`Set ${a.set}${a.punteggio ? " " + a.punteggio : ""}`);
  if (g.didPartita) v.push(`${a.pdata || ""} vs ${a.pcasa === F.squadra ? corto(a.posp) : corto(a.pcasa)}`.trim());
  return { titolo, voci: v };
}
/* tutta la grafica di uno spezzone su ctx (W x H): sovraimpressione e didascalia; restituisce la fascia occupata */
function graficaSpezzone(ctx, W, H, c) {
  let b = null, d = null;
  if (G.cfg.ov) b = Grafica.spezzone(ctx, W, H, infoSpezzone(c.a), G.cfg, G.logo);
  if (G.cfg.did) d = Grafica.didascalia(ctx, W, H, infoDidascalia(c), G.cfg.ov && G.cfg.pos === "basso" ? 84 + 12 : 0);
  if (!b && !d) return null;
  if (!d) return b;
  const y0 = Math.max(0, Math.min(d.y - 12, b ? b.y : H)), y1 = Math.min(H, Math.max(d.y + d.h + 12, b ? b.y + b.h : 0));
  return { y: y0, h: y1 - y0 };
}
function infoSpezzone(a) {
  const pt = String(a.punteggio || "0-0").split("-");
  return { casa: corto(a.pcasa), ospite: corto(a.posp), set: a.set, punti: [pt[0], pt[1]], batte: a.batte || "",
    numero: a.giocatore ?? "", nome: a.nome || "", descrizione: descrizione(a), valutazione: VAL[a.valutazione] || "", lato: a.squadra };
}
/* Cartello di ogni blocco (l'utente 2026-11-03: "i sottoblocchi devono comparire come preambolo prima degli spezzoni,
 * grandi come quello di intro; il titolo lo prendi dal blocco"): solo con più blocchi in sequenza (mescolati non
 * hanno un inizio). */
const cartelliBlocchi = () => G.cfg.cartBlocchi !== false && M.B.length > 1 && M.unione !== "insieme";
const clipDelBlocco = (b) => M.clip.filter((x, i) => M.sel.has(i) && x.b === b);
/* Il cartello: titolo, fondamentale e giocatori, poi squadra e partite. Niente filtri (l'utente 2026-10-16: "rimuovi i
 * filtri, non mi interessano: solo fondamentale e nome giocatore con le partite sotto"). Con più blocchi i fondamentali
 * di tutti i blocchi; con b il cartello del blocco b: titolo = nome del blocco, fondamentali e partite del blocco. */
function infoCartello(clip, b = null) {
  const soloAvv = F.chi.size === 1 && F.chi.has("avversari");
  const skill = [];
  M.B.forEach((_, i) => { if (b == null || i === b) conCfg(cfgDi(i), () => F.skill.forEach((k) => { if (!skill.includes(k)) skill.push(k); })); });
  const titolo = b != null ? nomeDi(b) : G.cfg.titolo || skill.map((s) => PLURALE[s] || s).join(" e ") || "Montaggio";
  const nomiG = [...F.giocatore].map((k) => {
    const [sq, n] = k.split("|"); const a = M.azioni.find((x) => x.squadraNome === sq && String(x.giocatore) === n);
    return `${n} ${a ? a.nome : ""}`.trim();
  });
  const gioc = nomiG.length > 3 ? nomiG.slice(0, 3).join(", ") + ` e altri ${nomiG.length - 3}` : nomiG.join(", ");
  const fond = skill.map((s) => SKILL[s] || s).join(", ");
  // le partite: la sigla dell'avversario (LET26, ROS26…) come in DataVolley
  // una volta per partita (scout, file corretto e file sync della stessa partita sono tre file); la data se lo stesso
  // avversario c'è più volte (andata e ritorno)
  const viste = new Map();
  for (const c of clip || M.clip) {
    const a = c.a, k = `${a.pdata}|${a.pcasa}|${a.posp}`;
    if (viste.has(k)) continue;
    const d = M.dati[a.path] || {}, sq = d.squadre || [], sig = d.sigle || [];
    const i = AliasSq.nome(sq[0]) === F.squadra ? 1 : 0;
    viste.set(k, { sig: sig[i] || corto(sq[i]), data: a.pdata || "", ord: a.ordine || 0 });
  }
  const P = [...viste.values()].sort((x, y) => x.ord - y.ord);
  const n = (s) => P.filter((x) => x.sig === s).length;
  const partite = P.map((x) => (n(x.sig) > 1 && x.data ? `${x.sig} ${x.data.slice(0, 5)}` : x.sig)).join(", ");
  return { titolo, righe: [fond, gioc].filter(Boolean),
    squadra: soloAvv ? `Avversari di ${F.squadra}` : F.squadra, partite,
    // nel cartello del blocco, al posto della scritta in fondo, il nome del montaggio (di chi è: "Attacchi Opposto")
    etichetta: b != null ? CUR.nome || G.cfg.etichetta : G.cfg.etichetta };
}

function disegnaCartello(canvas, sfondo, clip, b = null) {
  const ctx = canvas.getContext("2d");
  const k = canvas.height / 720;                     // disegno in 1280x720, ingrandito alla misura del canvas
  ctx.setTransform(k, 0, 0, k, 0, 0); ctx.clearRect(0, 0, 1280, 720);
  const ok = sfondo && sfondo.readyState >= 2 && sfondo.videoWidth;
  Grafica.cartello(ctx, 1280, 720, infoCartello(clip, b), G.cfg, G.logo, ok ? sfondo : null);
}
// la grafica del pezzo in corso sopra al video: sovraimpressione dello spezzone o cartello; niente in partita intera
function disegnaSopra() {
  const cv = $("#ov"), ctx = cv.getContext("2d"), p = lettore.pezzo;
  ctx.clearRect(0, 0, cv.width, cv.height);
  if (!p || lettore.modo === "partita") return;
  if (p.tipo === "cartello") disegnaCartello(cv, lettore.pronto ? video : null, p.b == null ? M.clip.filter((_, i) => M.sel.has(i)) : clipDelBlocco(p.b), p.b);
  else graficaSpezzone(ctx, cv.width, cv.height, M.clip[p.i]);
}
function anteprimaCartello() { disegnaCartello($("#g-anteprima"), video); }
// porta il video `v` (dell'esportazione) un secondo dentro lo spezzone, per lo sfondo del cartello
async function fotogramma(v, c) {
  const url = (M.dati[c.a.path] || {}).video_url;
  if (!url) return;
  const attesa = (ev, ms) => new Promise((r) => { v.addEventListener(ev, r, { once: true }); setTimeout(r, ms); });
  if (v.dataset.url !== url) { v.dataset.url = url; const m = attesa("loadedmetadata", 4000); v.src = url; await m; }
  const s = attesa("seeked", 3000);
  v.currentTime = c.inizio + 1;
  await s;
  await attendiDisegnabile(v);
}
/* "seeked" arriva anche prima che il fotogramma sia disponibile al canvas (il disegno resta vuoto): attesa, 2 s al massimo */
async function attendiDisegnabile(v) {
  for (let i = 0; i < 100 && !disegnabile(v); i++) await new Promise((r) => setTimeout(r, 20));
}
/* il fotogramma del video si può disegnare: un pixel di prova esce opaco */
function disegnabile(v) {
  if (v.readyState < 2) return false;
  const c = disegnabile.c = disegnabile.c || Object.assign(document.createElement("canvas"), { width: 1, height: 1 });
  const x = c.getContext("2d", { willReadFrequently: true });
  x.clearRect(0, 0, 1, 1); x.drawImage(v, 0, 0, 1, 1);
  return x.getImageData(0, 0, 1, 1).data[3] === 255;
}

async function caricaLogo() {
  G.logo = null;
  if (G.cfg.logo) {
    const img = new Image();
    await new Promise((r) => { img.onload = r; img.onerror = r; img.src = "/api/montaggio/logo?t=" + Date.now(); });
    if (img.naturalWidth) G.logo = img;
  }
  $("#g-logo-box").innerHTML = G.logo ? `<img src="${G.logo.src}" alt="logo">` : `<span class="small">nessun logo</span>`;
  ridisegnaGrafica();
}
function ridisegnaGrafica() { lettore.aggiorna(pezziMontaggio()); disegnaSopra(); anteprimaCartello(); }      // i cartelli sono pezzi della sequenza
function campiGrafica() {
  const g = G.cfg;
  $("#g-nome").value = g.nome === "SpikeLabs" ? "" : g.nome;
  $("#g-cartello").checked = g.cartello; $("#g-cartBlocchi").checked = g.cartBlocchi !== false; $("#g-titolo").value = g.titolo; $("#g-etichetta").value = g.etichetta; $("#g-durata").value = g.durata;
  $("#g-ov").checked = g.ov; $("#g-pos").value = g.pos;
  $("#g-tabellone").checked = g.tabellone; $("#g-giocatore").checked = g.giocatore; $("#g-marchio").checked = g.marchio;
  for (const k of DID_K) $("#g-" + k).checked = !!g[k];
  menuRisoluzione($("#x-altezza"));
}
const DID_K = ["did", "didBlocco", "didFase", "didAttacco", "didRic", "didRot", "didSet", "didPartita"];
function salvaGrafica() {
  clearTimeout(G.salva);
  G.salva = setTimeout(() => api("/api/montaggio/grafica", { grafica: G.cfg }).catch((e) => toast("Salvataggio non riuscito: " + e.message, true)), 500);
}
async function graficaCarica() {
  try { Object.assign(G.cfg, (await api("/api/montaggio/grafica")).grafica || {}); } catch { /* restano i predefiniti */ }
  campiGrafica();
  await caricaLogo();
}
[["g-nome", "nome", (v) => v.trim() || "SpikeLabs"], ["g-titolo", "titolo", (v) => v.trim()], ["g-etichetta", "etichetta", (v) => v],
  ["g-durata", "durata", (v) => Math.max(1, Math.min(15, Number(v) || 4))], ["g-pos", "pos", (v) => v]].forEach(([id, k, f]) => {
  $("#" + id).oninput = () => { G.cfg[k] = f($("#" + id).value); ridisegnaGrafica(); salvaGrafica(); };
});
["cartello", "cartBlocchi", "ov", "tabellone", "giocatore", "marchio", ...DID_K].forEach((k) => {
  $("#g-" + k).onchange = () => { G.cfg[k] = $("#g-" + k).checked; ridisegnaGrafica(); salvaGrafica(); };
});
$("#g-logo").onclick = async () => {
  const { path } = await api("/api/scegli", { tipo: "immagine" });
  if (!path) return;
  G.cfg.logo = path;
  await api("/api/montaggio/grafica", { grafica: G.cfg });
  await caricaLogo();
};
$("#g-logo-togli").onclick = async () => { G.cfg.logo = ""; await api("/api/montaggio/grafica", { grafica: G.cfg }); await caricaLogo(); };
$$(".schede button").forEach((b) => b.onclick = () => {
  $$(".schede button").forEach((x) => x.classList.toggle("on", x === b));
  $("#scheda-ricerca").classList.toggle("hidden", b.dataset.scheda !== "ricerca");
  $("#scheda-grafica").classList.toggle("hidden", b.dataset.scheda !== "grafica");
  if (b.dataset.scheda === "grafica") anteprimaCartello();
});
video.addEventListener("seeked", async () => {
  if (!disegnabile(video)) {                              // primo fotogramma di un video appena aperto: il cartello è uscito senza sfondo
    await attendiDisegnabile(video);
    if (lettore.pronto && lettore.inCartello) disegnaSopra();
  }
  if (!$("#scheda-grafica").classList.contains("hidden")) anteprimaCartello();
});

disegnaRegole();
graficaCarica();
window.addEventListener("beforeunload", (ev) => { if (sporca()) { ev.preventDefault(); ev.returnValue = ""; } });
avvio().catch((e) => toast(e.message, true));
