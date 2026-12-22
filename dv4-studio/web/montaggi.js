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
  clip: [], sel: new Set(), i: -1, riproduce: false, job: null, videoOra: null,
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
  const senzaVideo = M.files.filter((f) => M.fsel.has(f.path) && !conVideo(f)).length;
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
  if (senzaVideo) note.push(`${senzaVideo === 1 ? "1 file selezionato è" : senzaVideo + " file selezionati sono"} senza video o timecode`);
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
}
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
  M.sel = new Set(M.clip.map((_, i) => i));
  M.i = -1;
  opzioniDinamiche();
  disegna(); mostraTempoEvento(); disegnaSopra();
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
  video.pause(); M.riproduce = false;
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
    <div class="ru-riga"><label class="small grow">Cartella di destinazione <input type="text" id="ru-cart" readonly placeholder="Nessuna cartella selezionata"></label><button id="ru-scegli">Scegli…</button></div>
    <div id="ru-esito" class="small"></div>
    <div class="row-actions"><div class="grow"></div><button id="ru-chiudi">Chiudi</button><button id="ru-salva">Salva impostazioni</button><button class="primary" id="ru-via">Crea i montaggi</button></div>`);
  $("#dlg-card").style.maxWidth = "min(980px, calc(100vw - 24px))";
  $("#ru-cart").value = R.cartella || "";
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
    if (!(await salvaR())) return;
    inCorso = true;
    ["ru-via", "ru-salva", "ru-sq", "ru-scegli"].forEach((id) => $("#" + id).disabled = true);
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
      video.pause(); M.riproduce = false;
      ["ru-via", "ru-salva", "ru-sq", "ru-scegli"].forEach((id) => { const el = $("#" + id); if (el) el.disabled = false; });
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
    el.checked ? M.sel.add(i) : M.sel.delete(i);
    disegna();
  });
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
function vai(i, riproduci = false) {
  const c = M.clip[i];
  if (!c) return;
  const d = M.dati[c.a.path];
  if (!d || !d.video_url) { toast("Video della partita non disponibile su questo PC", true); return; }
  // con il video già in corsa (clic su una riga, ◀ ▶) si continua a riprodurre dal nuovo spezzone
  riproduci = riproduci || (!video.paused && !G.inCartello);
  M.i = i; M.riproduce = riproduci; M.dentro = false;
  const cambia = M.videoOra !== c.a.path;
  if (cambia) {
    M.videoOra = c.a.path;
    video.src = d.video_url;
    video.addEventListener("loadedmetadata", () => { video.currentTime = c.inizio; if (riproduci) video.play().catch(() => {}); }, { once: true });
  } else {
    video.currentTime = c.inizio;
    if (riproduci) video.play().catch(() => {});
  }
  const [pos, tot] = posizione(i);
  $("#v-stato").textContent = `spezzone ${pos} di ${tot} · ${etichetta(c.a, true)}`;
  disegna(); mostraTempoEvento(); disegnaSopra(); avanzamento();
  // la riga in corso resta visibile nell'elenco, e sul video compare il numero dello spezzone che inizia
  const riga = $(`#elenco .riga[data-i="${i}"]`);
  if (riga) riga.scrollIntoView({ block: "nearest" });
  const el = $("#v-cambio");
  el.textContent = `${pos} / ${tot}`;
  el.classList.remove("hidden"); el.style.animation = "none"; void el.offsetWidth; el.style.animation = "";
}
/* posizione dello spezzone i fra quelli spuntati (1…n); uno non spuntato conta come se lo fosse */
function posizione(i) {
  const sel = M.clip.map((_, k) => k).filter((k) => M.sel.has(k) || k === i);
  return [sel.indexOf(i) + 1, M.sel.size + (M.sel.has(i) ? 0 : 1)];
}
/* barra sotto il video: quanto dello spezzone corrente è passato, e quanti secondi mancano al successivo */
function avanzamento() {
  const c = M.clip[M.i], bar = $("#v-pezzo-bar"), resta = $("#v-resta");
  if (!c || M.videoOra !== c.a.path || G.inCartello) { bar.style.width = "0"; resta.textContent = ""; $("#v-pezzo").classList.remove("fine"); return; }
  const t = video.currentTime, dur = Math.max(0.1, c.fine - c.inizio);
  const f = Math.min(1, Math.max(0, (t - c.inizio) / dur));
  bar.style.width = `${(f * 100).toFixed(1)}%`;
  const r = c.fine - t;
  const dentro = t >= c.inizio - 0.5 && t < c.fine;
  resta.textContent = !dentro ? "fuori dallo spezzone" : `${Math.ceil(r)} s alla fine`;
  $("#v-pezzo").classList.toggle("fine", dentro && r <= 3);
}
/* Passaggio automatico: con il video in corsa, comunque sia partito (Riproduci il montaggio, play dei controlli o
 * barra spaziatrice, clic su una riga, ◀ ▶), quando il tempo supera la fine dello spezzone corrente si va al
 * successivo spuntato. Vale se il video è arrivato alla fine scorrendo dall'interno dello spezzone (`M.dentro`):
 * se lo si porta a mano fuori dallo spezzone scorre libero. */
video.addEventListener("timeupdate", () => {
  avanzamento();
  if (M.i < 0 || video.paused || video.seeking || G.inCartello) return;
  const c = M.clip[M.i];
  if (!c || M.videoOra !== c.a.path) return;
  const t = video.currentTime;
  if (t >= c.inizio - 0.5 && t < c.fine) { M.dentro = true; return; }
  const passato = M.dentro && t >= c.fine && t < c.fine + 2;
  M.dentro = false;
  if (!passato) return;
  const dopo = M.clip.findIndex((_, i) => i > M.i && M.sel.has(i));
  if (dopo < 0) { video.pause(); M.riproduce = false; $("#v-stato").textContent = "fine del montaggio"; return; }
  const nx = M.clip[dopo];
  if (cartelliBlocchi() && nx.b !== c.b) return suCartello(nx, nx.b, () => vai(dopo, true));
  vai(dopo, true);
});
video.addEventListener("seeking", () => { if (!video.paused) M.dentro = false; });
/* Cartello fermo per i suoi secondi sopra il video, poi `poi`. b = null il cartello iniziale, se no quello del blocco b. */
async function suCartello(c, b, poi) {
  video.pause(); M.riproduce = false;
  clearTimeout(G.timer);
  await fotogramma(c);
  G.inCartello = true;
  avanzamento();
  disegnaCartello($("#ov"), video, b == null ? null : clipDelBlocco(b), b);
  $("#v-stato").textContent = b == null ? "cartello iniziale" : `cartello del blocco ${b + 1} · ${nomeDi(b)}`;
  G.timer = setTimeout(() => { G.inCartello = false; poi(); }, (G.cfg.durata || 4) * 1000);
}
/* il montaggio parte dal cartello (se acceso), poi quello del primo blocco, poi il primo spezzone */
$("#b-play").onclick = async () => {
  const primo = M.clip.findIndex((_, i) => M.sel.has(i));
  if (primo < 0) return toast("Nessuno spezzone da riprodurre", true);
  clearTimeout(G.timer);
  const c = M.clip[primo];
  const blocco = () => (cartelliBlocchi() ? suCartello(c, c.b, () => vai(primo, true)) : vai(primo, true));
  if (!G.cfg.cartello) return blocco();
  suCartello(c, null, blocco);
};
$("#b-prev").onclick = () => { const p = [...M.sel].sort((a, b) => a - b).filter((i) => i < M.i).pop(); if (p !== undefined) vai(p); };
$("#b-next").onclick = () => { const p = [...M.sel].sort((a, b) => a - b).find((i) => i > M.i); if (p !== undefined) vai(p); };
$("#b-tutti").onclick = () => { M.sel = new Set(M.clip.map((_, i) => i)); disegna(); };
$("#b-nessuno").onclick = () => { M.sel = new Set(); disegna(); };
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
  ["t-meno", "t-piu", "t-qui"].forEach((id) => $("#" + id).disabled = !c);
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
  if (M.videoOra === vecchio) M.videoOra = nuovo;
}
function aggiornaAzione(a, t) {
  if (a.t_azione === a.t) a.t_azione = t;
  if (a.t_fine === a.t) a.t_fine = t;
  a.t = t;
  const c = M.clip.find((x) => x.a === a);
  if (c) Object.assign(c, tempi(a));

  disegna(); mostraTempoEvento();
  if (c && R0()) video.currentTime = c.inizio;
}
function R0() { return M.i >= 0 && M.clip[M.i] && M.videoOra === M.clip[M.i].a.path; }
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
  } catch (e) { toast(e.message, true); }
};
/* Grafica degli spezzoni (stesso disegno dell'anteprima, come PNG) e avvio dell'esportazione sul server.
 * Usa lo stato della pagina (blocchi, nome del montaggio, squadra, giocatori) per cartelli e didascalie. */
async function esportaClip(clip, out) {
  const lista = [];
  const cv = document.createElement("canvas"); cv.width = 1280; cv.height = 720;
  const striscia = document.createElement("canvas");
  for (const c of clip) {
    const x = { path: c.a.path, inizio: c.inizio, fine: c.fine };
    const ctx = cv.getContext("2d"); ctx.clearRect(0, 0, 1280, 720);
    const b = graficaSpezzone(ctx, 1280, 720, c);
    if (b) {
      striscia.width = 1280; striscia.height = b.h;
      striscia.getContext("2d").drawImage(cv, 0, b.y, 1280, b.h, 0, 0, 1280, b.h);
      Object.assign(x, { png: striscia.toDataURL("image/png"), y: b.y });
    }
    lista.push(x);
  }
  // cartello di ogni blocco davanti al suo primo spezzone (stesso disegno del cartello iniziale)
  if (cartelliBlocchi()) {
    for (let i = clip.length - 1; i >= 0; i--) {
      if (i > 0 && clip[i].b === clip[i - 1].b) continue;
      await fotogramma(clip[i]);
      disegnaCartello(cv, video, clipDelBlocco(clip[i].b), clip[i].b);
      lista.splice(i, 0, { cartello: cv.toDataURL("image/png"), durata: G.cfg.durata || 4 });
    }
  }
  let cartello = null;
  if (G.cfg.cartello) {
    await fotogramma(clip[0]);
    disegnaCartello(cv, video, clip);
    cartello = { png: cv.toDataURL("image/png"), durata: G.cfg.durata || 4 };
    disegnaSopra();
  }
  return api("/api/montaggio/esporta", { out, clip: lista, cartello });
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
    ov: true, pos: "alto", tabellone: true, giocatore: true, marchio: true,
    did: true, didBlocco: true, didFase: true, didAttacco: true, didRic: true, didRot: true, didSet: false, didPartita: false },
  logo: null, timer: null, inCartello: false, salva: null,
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
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  const ok = sfondo && sfondo.readyState >= 2 && sfondo.videoWidth;
  Grafica.cartello(ctx, canvas.width, canvas.height, infoCartello(clip, b), G.cfg, G.logo, ok ? sfondo : null);
}
// la sovraimpressione dello spezzone in corso, sopra al video
function disegnaSopra() {
  if (G.inCartello) return;
  const cv = $("#ov"), ctx = cv.getContext("2d");
  ctx.clearRect(0, 0, cv.width, cv.height);
  const c = M.clip[M.i];
  if (c) graficaSpezzone(ctx, cv.width, cv.height, c);
}
function anteprimaCartello() { disegnaCartello($("#g-anteprima"), video); }
// porta il video al primo spezzone (fermo) per avere il fotogramma di sfondo del cartello
async function fotogramma(c) {
  if (!c) return;
  const d = M.dati[c.a.path];
  if (!d || !d.video_url) return;
  if (M.videoOra !== c.a.path) {
    M.videoOra = c.a.path; video.src = d.video_url;
    await new Promise((r) => { video.addEventListener("loadedmetadata", r, { once: true }); setTimeout(r, 4000); });
  }
  video.currentTime = c.inizio + 1;
  await new Promise((r) => { video.addEventListener("seeked", r, { once: true }); setTimeout(r, 3000); });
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
function ridisegnaGrafica() { disegnaSopra(); anteprimaCartello(); }
function campiGrafica() {
  const g = G.cfg;
  $("#g-nome").value = g.nome === "SpikeLabs" ? "" : g.nome;
  $("#g-cartello").checked = g.cartello; $("#g-cartBlocchi").checked = g.cartBlocchi !== false; $("#g-titolo").value = g.titolo; $("#g-etichetta").value = g.etichetta; $("#g-durata").value = g.durata;
  $("#g-ov").checked = g.ov; $("#g-pos").value = g.pos;
  $("#g-tabellone").checked = g.tabellone; $("#g-giocatore").checked = g.giocatore; $("#g-marchio").checked = g.marchio;
  for (const k of DID_K) $("#g-" + k).checked = !!g[k];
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
video.addEventListener("seeked", () => { if (!$("#scheda-grafica").classList.contains("hidden")) anteprimaCartello(); });
// se l'utente tocca il video durante il cartello, il cartello sparisce
video.addEventListener("play", () => { if (G.inCartello) { clearTimeout(G.timer); G.inCartello = false; disegnaSopra(); } });

disegnaRegole();
graficaCarica();
window.addEventListener("beforeunload", (ev) => { if (sporca()) { ev.preventDefault(); ev.returnValue = ""; } });
avvio().catch((e) => toast(e.message, true));
