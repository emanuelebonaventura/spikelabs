/* Rilevazione: ricerca dei codici sotto l'elenco. Stato R e funzioni comuni in scout.js, caricato prima. */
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
