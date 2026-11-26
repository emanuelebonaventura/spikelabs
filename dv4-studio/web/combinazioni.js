"use strict";
/* Combinazioni d'attacco e chiamate del palleggiatore (manuale DV4 cap. 2.3.4.5-2.3.4.6 e appendice 13.5).
 * Combinazione: codice di 2 caratteri che sostituisce fondamentale (A), tipo di palla e zona di partenza,
 *   con il punto in cui l'attaccante colpisce e la direzione della rincorsa (lato L/R/C).
 * Chiamata: codice K? = dove il palleggiatore manda il centrale; si disegna la rincorsa del centrale
 *   (fino a 3 punti) e la zona di alzata (area). */
$("#nav").innerHTML = nav("/combinazioni");
const C = { info: null, nome: null, st: null, tab: store.get("comb.tab", "combinazioni"), sel: null, dirty: false, mode: "rincorsa" };
const TIPO_COLORE = { Q: 65280, M: 16711680, T: 16711680, N: 16711680, U: 0, H: 255, O: 255 };

function dirty(v = true) { C.dirty = v; $("#save-state").textContent = v ? "modifiche da salvare" : "salvato"; $("#save-state").classList.toggle("dirty", v); }
window.addEventListener("beforeunload", (e) => { if (C.dirty) { e.preventDefault(); e.returnValue = ""; } });

async function avvio() {
  C.info = await api("/api/stagioni");
  const sel = $("#sel-stagione");
  sel.innerHTML = C.info.stagioni.map((n) => `<option>${esc(n)}</option>`).join("");
  if (!C.info.stagioni.length) { $("#cards").innerHTML = `<div class="empty">Nessuna stagione. Creazione o importazione in <a href="/squadre" style="color:var(--accent)">Stagioni e squadre</a>.</div>`; return; }
  const want = store.get("stagione", null);
  if (want && C.info.stagioni.includes(want)) sel.value = want;
  sel.onchange = async () => { if (C.dirty && !(await confermaTema("Modifiche non salvate", "Le modifiche non salvate andranno perse.", "Continua senza salvare", true))) { sel.value = C.nome; return; } apri(sel.value); };
  apri(sel.value);
}
async function apri(nome) {
  C.nome = nome; store.set("stagione", nome);
  C.st = await api("/api/stagione?nome=" + encodeURIComponent(nome));
  C.sel = null; dirty(false); disegna();
}
$$("#tabs button").forEach((b) => {
  b.classList.toggle("on", b.dataset.t === C.tab);
  b.onclick = () => { C.tab = b.dataset.t; store.set("comb.tab", C.tab); C.sel = null; $$("#tabs button").forEach((x) => x.classList.toggle("on", x === b)); disegna(); };
});

/* Un .dvw porta dentro le sue combinazioni e le sue basi: da qui si portano nella stagione.
 * Le partite gia' importate non cambiano, perche' ognuna legge le tabelle del suo file. */
$("#btn-dvw").onclick = async () => {
  if (C.dirty && !(await confermaTema("Modifiche non salvate", "Le modifiche non salvate andranno perse.", "Continua senza salvare", true))) return;
  const { path } = await api("/api/scegli", { tipo: "dvw" });
  if (!path) return;
  const diverse = await tabelleDiverse([path], C.nome, () => apri(C.nome));
  if (!diverse) toast("Combinazioni e basi del file identiche a quelle della stagione");
};

function lista() { return C.tab === "combinazioni" ? C.st.combinazioni : C.st.chiamate; }
function disegna() {
  if (!C.st) return;
  const comb = C.tab === "combinazioni";
  $("#spiega").innerHTML = comb
    ? `<p class="lead">Ogni combinazione è un codice di 2 caratteri che, dopo il numero del giocatore, definisce l'attacco: <b>tipo di palla</b>, <b>zona di partenza</b> e <b>attaccante servito</b>. Esempio: <span class="pill">a5X1#</span> = attacco veloce davanti del 5 ospite, punto. Nel disegno la metà campo dell'attaccante è in basso: il punto indica il colpo, la freccia la rincorsa.</p>
       <div class="legend">${Object.entries(C.info.tipi).map(([k, v]) => `<span><i style="background:${tcolor(TIPO_COLORE[k])};${k === "U" ? "border:1px solid #888" : ""}"></i>${k} ${v}</span>`).join("")}</div>`
    : `<p class="lead">La chiamata del palleggiatore (codice <b>K</b> + un carattere) indica dove il palleggiatore manda il centrale in ricezione. Si scrive durante l'azione (es. <span class="pill">K1</span>) e va sull'alzata. Nel disegno: la freccia è la rincorsa del centrale, l'area colorata la zona di alzata.</p>
`;
  const L = lista();
  $("#conta").textContent = `${L.length} ${comb ? "combinazioni" : "chiamate"}`;
  $("#cards").innerHTML = L.map((x, i) => `<div class="card-c ${i === C.sel ? "on" : ""}" data-i="${i}">
      <div class="mini">${comb ? Campo.svg(Campo.combinazione(x, { codice: true }), { righe: [26, 62], etichette: false })
                              : Campo.svg(Campo.chiamata(x, { codice: true }), { righe: [26, 62], etichette: false })}</div>
      <div><span class="t">${esc(x.codice)}</span> ${comb ? `<span class="pill">${esc(x.tipo)}</span> <span class="pill">z${x.zona ?? "?"}</span>` : ""}</div>
      <div class="d" title="${esc(x.descrizione)}">${esc(x.descrizione) || "&nbsp;"}</div></div>`).join("");
  $$("#cards .card-c").forEach((el) => el.onclick = () => { C.sel = Number(el.dataset.i); disegna(); $("#editor").scrollIntoView({ behavior: "smooth", block: "start" }); });
  editor();
}

function zonaDaPunto(c) {
  const p = Campo.pt(c.punto);
  if (!p) return c.zona;
  const lato = p.c < 10 + 80 / 3 ? 0 : p.c < 10 + 160 / 3 ? 1 : 2;
  return c.seconda_linea ? [7, 8, 9][lato] : [4, 3, 2][lato];
}

function editor() {
  const box = $("#editor");
  if (C.sel === null || !lista()[C.sel]) { box.innerHTML = ""; return; }
  const comb = C.tab === "combinazioni", x = lista()[C.sel];
  if (comb) {
    box.innerHTML = `<div class="editor">
      <div><div class="big" id="big"></div><p class="small" style="margin-top:6px">Clic nella metà campo inferiore: punto di colpo dell'attaccante.</p></div>
      <div>
        <div class="form">
          <label>Codice (2 caratteri)<input type="text" id="e-codice" maxlength="2" value="${esc(x.codice)}"></label>
          <label>Descrizione<input type="text" id="e-desc" value="${esc(x.descrizione)}"></label>
          <label>Tipo di palla<select id="e-tipo">${Object.entries(C.info.tipi).map(([k, v]) => `<option value="${k}" ${k === x.tipo ? "selected" : ""}>${k} · ${v}</option>`).join("")}</select></label>
          <label>Attaccante servito<select id="e-att">${Object.entries(C.info.attaccanti).map(([k, v]) => `<option value="${k}" ${k === (x.attaccante || "-") ? "selected" : ""}>${v}</option>`).join("")}</select></label>
          <label>Rincorsa<div class="seg" id="e-lato">${[["L", "da sinistra"], ["C", "dritta"], ["R", "da destra"]].map(([k, v]) => `<button data-v="${k}" class="${x.lato === k ? "on" : ""}">${v}</button>`).join("")}</div></label>
          <label>Linea<span><input type="checkbox" id="e-back" ${x.seconda_linea ? "checked" : ""}> seconda linea (attacco da dietro)</span></label>
          <label>Zona di partenza<input type="text" id="e-zona" value="${x.zona ?? ""}" readonly title="Calcolata dal punto e dalla linea"></label>
          <label>Colore<input type="color" id="e-col" value="${tcolorHex(x.colore)}"></label>
        </div>
        <label class="small" style="display:grid;gap:4px">Note<textarea id="e-note" rows="2">${esc(x.note)}</textarea></label>
        <div class="row-actions"><button id="e-dup">Duplica</button><div class="grow"></div><button id="e-del" style="color:var(--bad)">Elimina</button></div>
      </div></div>`;
    const draw = () => { $("#big").innerHTML = Campo.svg(Campo.combinazione(x, { codice: true, r: 2.2 }), { righe: [8, 62] }); clickable(); };
    const clickable = () => {
      const svg = $("#big svg");
      svg.onclick = (ev) => {
        const pt = svg.createSVGPoint(); pt.x = ev.clientX; pt.y = ev.clientY;
        const p = pt.matrixTransform(svg.getScreenCTM().inverse());
        const code = Campo.code(p.x, p.y);
        if (Number(code.slice(0, 2)) >= 50) return toast("Punto di colpo fuori dalla metà campo inferiore", true);
        x.punto = code; x.zona = zonaDaPunto(x); $("#e-zona").value = x.zona; dirty(); draw(); aggiornaCard();
      };
    };
    draw();
    const set = (k, v) => { x[k] = v; dirty(); draw(); aggiornaCard(); };
    $("#e-codice").onchange = (e) => {
      const v = e.target.value.trim().toUpperCase();
      if (v.length !== 2) return toast("Il codice è di 2 caratteri", true);
      if (C.st.combinazioni.some((o, i) => i !== C.sel && o.codice === v)) return toast("Codice già in uso", true);
      set("codice", v);
    };
    $("#e-desc").onchange = (e) => set("descrizione", e.target.value.trim());
    $("#e-note").onchange = (e) => set("note", e.target.value.trim());
    $("#e-tipo").onchange = (e) => { x.colore = TIPO_COLORE[e.target.value] ?? x.colore; $("#e-col").value = tcolorHex(x.colore); set("tipo", e.target.value); };
    $("#e-att").onchange = (e) => set("attaccante", e.target.value);
    $("#e-back").onchange = (e) => { x.seconda_linea = e.target.checked; x.zona = zonaDaPunto(x); $("#e-zona").value = x.zona; set("seconda_linea", e.target.checked); };
    $("#e-col").onchange = (e) => set("colore", toTcolor(e.target.value));
    $$("#e-lato button").forEach((b) => b.onclick = () => { $$("#e-lato button").forEach((y) => y.classList.toggle("on", y === b)); set("lato", b.dataset.v); });
  } else {
    box.innerHTML = `<div class="editor">
      <div><div class="big" id="big"></div>
        <div class="seg" id="e-mode" style="margin-top:8px"><button data-m="rincorsa" class="${C.mode === "rincorsa" ? "on" : ""}">Rincorsa del centrale</button><button data-m="area" class="${C.mode === "area" ? "on" : ""}">Zona di alzata</button></div>
        <p class="small" id="e-help" style="margin-top:6px"></p>
        <div class="row-actions" style="margin-top:4px"><button id="e-clr-r">Cancella rincorsa</button><button id="e-clr-a">Cancella zona</button></div></div>
      <div>
        <div class="form">
          <label>Codice (K + 1 carattere)<input type="text" id="e-codice" maxlength="2" value="${esc(x.codice)}"></label>
          <label>Descrizione<input type="text" id="e-desc" value="${esc(x.descrizione)}"></label>
          <label>Colore rincorsa<input type="color" id="e-col" value="${tcolorHex(x.colore)}"></label>
          <label>Colore zona<input type="color" id="e-cola" value="${tcolorHex(x.colore_area ?? 12632256)}"></label>
        </div>
        <label class="small" style="display:grid;gap:4px">Note<textarea id="e-note" rows="3">${esc(x.note)}</textarea></label>
        <div class="row-actions"><button id="e-dup">Duplica</button><div class="grow"></div><button id="e-del" style="color:var(--bad)">Elimina</button></div>
      </div></div>`;
    const help = () => { $("#e-help").textContent = C.mode === "rincorsa" ? "Fino a 3 punti: partenza, curva, stacco del centrale." : "Vertici della zona di alzata (minimo 3)."; };
    const draw = () => { $("#big").innerHTML = Campo.svg(Campo.chiamata(x, { codice: true }), { righe: [8, 62] }); clickable(); help(); };
    const clickable = () => {
      const svg = $("#big svg");
      svg.onclick = (ev) => {
        const pt = svg.createSVGPoint(); pt.x = ev.clientX; pt.y = ev.clientY;
        const p = pt.matrixTransform(svg.getScreenCTM().inverse());
        if (C.mode === "rincorsa") { x.punti = [...(x.punti || []), Campo.code(p.x, p.y)].slice(-3); }
        else { x.area = [...(x.area || []), Campo.codeArea(p.x, p.y)]; }
        dirty(); draw(); aggiornaCard();
      };
    };
    draw();
    $$("#e-mode button").forEach((b) => b.onclick = () => { C.mode = b.dataset.m; $$("#e-mode button").forEach((y) => y.classList.toggle("on", y === b)); help(); });
    $("#e-clr-r").onclick = () => { x.punti = []; dirty(); draw(); aggiornaCard(); };
    $("#e-clr-a").onclick = () => { x.area = []; dirty(); draw(); aggiornaCard(); };
    $("#e-codice").onchange = (e) => {
      const v = e.target.value.trim().toUpperCase();
      if (!/^K./.test(v) || v.length !== 2) return toast("Il codice inizia sempre con K ed è di 2 caratteri", true);
      if (C.st.chiamate.some((o, i) => i !== C.sel && o.codice === v)) return toast("Codice già in uso", true);
      x.codice = v; dirty(); draw(); aggiornaCard();
    };
    $("#e-desc").onchange = (e) => { x.descrizione = e.target.value.trim(); dirty(); aggiornaCard(); };
    $("#e-note").onchange = (e) => { x.note = e.target.value.trim(); dirty(); };
    $("#e-col").onchange = (e) => { x.colore = toTcolor(e.target.value); dirty(); draw(); aggiornaCard(); };
    $("#e-cola").onchange = (e) => { x.colore_area = toTcolor(e.target.value); dirty(); draw(); aggiornaCard(); };
  }
  $("#e-del").onclick = async () => { if (await confermaTema("Elimina", `${esc(x.codice)} viene rimossa dalla stagione (effettivo dopo «Salva»).`, "Elimina", true)) { lista().splice(C.sel, 1); C.sel = null; dirty(); disegna(); } };
  $("#e-dup").onclick = () => {
    const y = JSON.parse(JSON.stringify(x));
    y.codice = comb ? "??" : "K?";
    lista().splice(C.sel + 1, 0, y); C.sel++; dirty(); disegna(); $("#e-codice").select();
  };
}
function aggiornaCard() {
  const el = $(`#cards .card-c[data-i="${C.sel}"]`);
  if (!el) return;
  const x = lista()[C.sel], comb = C.tab === "combinazioni";
  el.querySelector(".mini").innerHTML = comb ? Campo.svg(Campo.combinazione(x, { codice: true }), { righe: [26, 62], etichette: false })
    : Campo.svg(Campo.chiamata(x, { codice: true }), { righe: [26, 62], etichette: false });
  el.querySelector(".d").textContent = x.descrizione || " ";
  el.querySelector(".t").textContent = x.codice;
}
$("#btn-add").onclick = () => {
  if (!C.st) return;
  if (C.tab === "combinazioni") C.st.combinazioni.push({ codice: "??", zona: 4, lato: "R", tipo: "H", descrizione: "Nuova combinazione", note: "", colore: 255, punto: "4912", attaccante: "F", seconda_linea: false });
  else C.st.chiamate.push({ codice: "K?", descrizione: "Nuova chiamata", note: "", colore: 16711680, punti: [], area: [], colore_area: 12632256 });
  C.sel = lista().length - 1; dirty(); disegna(); $("#e-codice").select();
};
$("#btn-save").onclick = async () => {
  if (!C.st) return;
  const dupe = (arr) => arr.map((x) => x.codice).find((c, i, a) => a.indexOf(c) !== i);
  const d = dupe(C.st.combinazioni) || dupe(C.st.chiamate);
  if (d) return toast(`Il codice ${d} è usato due volte`, true);
  if (C.st.combinazioni.some((x) => x.codice.includes("?")) || C.st.chiamate.some((x) => x.codice.includes("?"))) return toast("Codice mancante nelle nuove voci (indicate con ?)", true);
  try { await api("/api/stagione", { stagione: C.st }); dirty(false); toast("Salvato nella stagione " + C.nome); }
  catch (e) { toast("Salvataggio non riuscito: " + e.message, true); }
};
document.addEventListener("keydown", (e) => { if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") { e.preventDefault(); $("#btn-save").click(); } });
avvio().catch((e) => toast(e.message, true));
