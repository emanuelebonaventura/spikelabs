"use strict";
/* Tabellino nello stesso schema di quello stampato da DataVolley 4: un foglio A4 verticale,
 * una pagina sola (testa dell'incontro, le due squadre, i riepiloghi in fondo).
 * I conti sono in tabellino.py, verificati sul tabellino vero di DV4 (tests/tabellino.py). */
$("#nav").innerHTML = nav("/tabellino");
const T = { dati: null, set: "tot", partite: [] };

/* le partite della stagione scelta in alto (la stessa delle altre pagine) */
async function avvio() {
  const qs = new URLSearchParams(location.search);
  if (qs.get("incorporato")) {                  // dentro la Rilevazione: niente barra di navigazione, Esc chiude
    document.body.classList.add("incorporato");
    document.addEventListener("keydown", (e) => { if (e.key === "Escape") parent.postMessage("chiudi-tabellino", "*"); });
  }
  if (qs.get("live")) {                         // nella pagina della panchina: la partita in corso, aggiornata da sola
    await carica("live");
    setInterval(() => carica("live", true), 15000);
    return;
  }
  const stagione = await selettoreStagione($("#sel-stagione"), (n) => partite(n, null));
  await partite(stagione, qs.get("path"));
}
async function partite(stagione, path) {
  const L = stagione ? await api("/api/home?stagione=" + encodeURIComponent(stagione)).catch(() => []) : [];
  T.partite = L.filter((x) => !x.errore && x.codici);
  $("#sel-partita").innerHTML = T.partite.map((x) => `<option value="${esc(x.path)}">${esc(x.data)} · ${esc(x.casa)} – ${esc(x.ospite)}</option>`).join("")
    || `<option value="">(nessuna partita in questa stagione)</option>`;
  $("#sel-partita").onchange = () => { store.set("partita.attiva", $("#sel-partita").value); carica($("#sel-partita").value); };
  if (path && !T.partite.some((x) => x.path === path))      // aperta da un file fuori dalla stagione scelta
    $("#sel-partita").insertAdjacentHTML("afterbegin", `<option value="${esc(path)}">${esc(path.split(/[\\/]/).pop())} (fuori dalla stagione)</option>`);
  // la partita: quella passata, se no l'ultima aperta (Partite, Rilevazione, Revisione), se no la più recente
  const attiva = store.get("partita.attiva", "");
  const recente = T.partite.slice().sort((a, b) => dataNum(b) - dataNum(a))[0];
  const p = path || (T.partite.some((x) => x.path === attiva) ? attiva : recente && recente.path);
  if (p) { $("#sel-partita").value = p; carica(p); }
}
const dataNum = (x) => { const [g, m, a] = String(x.data || "").split("/").map(Number); return (a || 0) * 10000 + (m || 0) * 100 + (g || 0); };
async function carica(path, zitto) {
  try { T.dati = await api("/api/tabellino?path=" + encodeURIComponent(path)); }
  catch (e) { return zitto ? null : toast("Tabellino non disponibile: " + e.message, true); }
  if (T.set !== "tot" && !T.dati.set.includes(Number(T.set))) T.set = "tot";
  if (path !== "live") selettoreFile($("#file-ver"), path, (p) => carica(p));
  $("#setbar").innerHTML = [["tot", "Tutta la partita"], ...T.dati.set.map((s) => [String(s), "Set " + s])]
    .map(([v, t]) => `<button class="chip ${T.set === v ? "on" : ""}" data-v="${v}">${t}</button>`).join("");
  $$("#setbar .chip").forEach((el) => el.onclick = () => { T.set = el.dataset.v; disegna(); });
  disegna();
}

const pct = (n, tot) => (tot ? Math.round(100 * n / tot) + "%" : "·");
const num = (n) => (n ? String(n) : "·");
const seg = (n) => (n > 0 ? "+" + n : n < 0 ? String(n) : "·");
const durata = (min) => { const m = Number(min) || 0; return `${Math.floor(m / 60)}.${String(m % 60).padStart(2, "0")}`; };

/* ---------------------------------------------------------------- testa dell'incontro */
function testa() {
  const D = T.dati, p = D.partita;
  const minuti = D.set_dati.reduce((s, x) => s + (Number(x.durata) || 0), 0);
  const righeSet = D.set_dati.map((x) => `<tr><td class="c">${x.n}</td><td class="c">${durata(x.durata)}</td>
      <td>${esc(x.p8)}</td><td>${esc(x.p16)}</td><td>${esc(x.p21)}</td><td class="fin">${esc(x.finale)}</td></tr>`).join("");
  const tot = [p.set_casa, p.set_ospite];
  const finali = D.set_dati.reduce((a, x) => {
    const m = /(\d+)\s*-\s*(\d+)/.exec(x.finale);
    return m ? [a[0] + +m[1], a[1] + +m[2]] : a;
  }, [0, 0]);
  const dato = (et, v) => `<div class="et">${esc(et)}</div><div class="va">${esc(v || "")}</div>`;
  return `<div class="testa">
    <div class="tsx">
      <div class="comp">${esc(p.competizione)}${p.annata ? " " + esc(p.annata) : ""}</div>
      <div class="gio">${p.giornata ? esc(p.giornata) + "ª Giornata " : ""}${esc(p.fase || "")}</div>
      <div class="tit">Tabellino</div>
      <div class="info">
        ${dato("Incontro", p.giornata)}${dato("Spettatori", "")}
        ${dato("Data", p.data)}${dato("Incasso", "")}
        ${dato("Orario", p.ora)}${dato("Impianto", p.impianto)}
        ${dato("Città", "")}${dato("Arbitri", "")}
      </div>
    </div>
    <div class="tdx">
      <div class="sq"><span class="nome casa">${esc(p.casa)}</span><b>${esc(tot[0])}</b></div>
      <div class="sq"><span class="nome osp">${esc(p.ospite)}</span><b>${esc(tot[1])}</b></div>
      <table class="setset">
        <thead><tr><th>Set</th><th>Durata</th><th colspan="3">Punteggi parziali</th><th>Finali</th></tr></thead>
        <tbody>${righeSet}</tbody>
        <tfoot><tr><td></td><td class="c">${durata(minuti)}</td><td colspan="3"></td><td class="fin">${finali[0]}-${finali[1]}</td></tr></tfoot>
      </table>
    </div>
  </div>`;
}

/* ---------------------------------------------------------------- tabella di una squadra */
function tabella(team) {
  const D = T.dati, s = T.set;
  const nome = team === "*" ? D.partita.casa : D.partita.ospite;
  const sets = D.set;
  const colSet = s === "tot" ? sets : [Number(s)];
  // in campo = titolare (posizione di partenza) o entrato dalla panchina (*): chi non è mai sceso in campo
  // resta fuori, così il foglio sta in una pagina senza rimpicciolire il carattere
  const giocato = (g) => {
    const d = g[s];
    return !!(d.punti || d.s_tot || d.r_tot || d.a_tot || d.b_pt || (s === "tot" ? Object.keys(g.parte).length : g.parte[Number(s)]));
  };
  const gioc = D.giocatori[team].filter(giocato);
  const destra = (d) => `<td class="sep">${num(d.s_tot)}</td><td>${num(d.s_err)}</td><td>${num(d.s_pt)}</td>
    <td class="sep">${num(d.r_tot)}</td><td>${num(d.r_err)}</td><td>${pct(d.r_pos, d.r_tot)}</td><td class="pf">${d.r_tot ? "(" + pct(d.r_prf, d.r_tot) + ")" : "·"}</td>
    <td class="sep">${num(d.a_tot)}</td><td>${num(d.a_err)}</td><td>${num(d.a_mur)}</td><td class="b">${num(d.a_pt)}</td><td>${pct(d.a_pt, d.a_tot)}</td>
    <td class="sep b">${num(d.b_pt)}</td>`;
  const righe = gioc.map((g) => {
    const d = g[s];
    const cella = (x) => {
      const v = g.parte[x];
      return v === "*" ? `<td class="st ent" title="Entrato dalla panchina">*</td>`
        : v ? `<td class="st tit" title="Titolare in P${v}">${v}</td>` : `<td class="st">·</td>`;
    };
    return `<tr><td class="n">${g.numero}</td><td class="fl">${esc(g.ruolo || "")}</td><td class="nm">${esc(g.nome)}</td>
      ${colSet.map(cella).join("")}
      <td class="b">${num(d.punti)}</td><td>${num(d.bp)}</td><td>${seg(d.vp)}</td>${destra(d)}</tr>`;
  }).join("");
  const tt = D.squadra[team][s];
  const righeSet = (s === "tot" ? sets : [Number(s)]).map((x) => {
    const q = D.punti[team][String(x)], w = D.squadra[team][String(x)];
    // con un set solo c'è una colonna Set: la composizione dei punti va scritta per esteso
    const esteso = colSet.length < 4 ? ` · Bat ${num(q.bat)} · Att ${num(q.att)} · Mu ${num(q.mur)} · Er.Av ${num(q.eav)}` : "";
    return `<tr class="setrow"><td colspan="3" class="nm">Set ${x}${esteso}</td>
      ${colSet.map((c, i) => `<td class="st">${esteso ? "" : [num(q.bat), num(q.att), num(q.mur), num(q.eav)][i] ?? ""}</td>`).join("")}
      <td class="b">${num(q.tot)}</td><td></td><td></td>${destra(w)}</tr>`;
  }).join("");
  const pv = colSet.length < 4 ? "" : `<tr class="pv"><td colspan="3" class="nm">Punti vinti:</td>
      ${colSet.map((c, i) => `<td class="st">${["Bat", "Att", "Mu", "Er.Av"][i] ?? ""}</td>`).join("")}
      <td colspan="${3 + 13}"></td></tr>`;
  const pan = D.panchina[team] || {};
  return `<section class="squadra">
    <table class="tb">
      <thead>
        <tr class="g"><th colspan="3"></th><th colspan="${colSet.length}">Set</th><th colspan="3">Punti</th>
          <th colspan="3" class="sep">Battuta</th><th colspan="4" class="sep">Ricezione</th><th colspan="5" class="sep">Attacco</th><th class="sep">Mu</th></tr>
        <tr class="h"><th colspan="3" class="nm sqnome ${team === "*" ? "casa" : "osp"}">${esc(nome)}</th>
          ${colSet.map((x) => `<th class="st">${x}</th>`).join("")}
          <th>Tot</th><th>BP</th><th>V-P</th>
          <th class="sep">Tot</th><th>Err</th><th>Pt</th>
          <th class="sep">Tot</th><th>Err</th><th>Pos%</th><th class="pf">(Prf%)</th>
          <th class="sep">Tot</th><th>Err</th><th>Mur</th><th>Pt</th><th>Pt%</th>
          <th class="sep">Pt</th></tr>
      </thead>
      <tbody>${righe}</tbody>
      <tfoot>
        <tr class="tot"><td colspan="3" class="nm">Totali giocatori</td>${colSet.map(() => "<td></td>").join("")}
          <td class="b">${num(tt.punti)}</td><td>${num(tt.bp)}</td><td>${seg(tt.vp)}</td>${destra(tt)}</tr>
        ${pv}${righeSet}
      </tfoot>
    </table>
    <div class="panchina"><span><i>Allenatore</i> ${esc(pan.allenatore || "")}</span><span><i>Assistente</i> ${esc(pan.assistente || "")}</span></div>
  </section>`;
}

/* ---------------------------------------------------------------- riepiloghi in fondo */
function bloccoSquadra(team) {
  const D = T.dati, s = T.set;
  const f = D.fasi[team][s], ro = D.rotazioni[team][s];
  const rot = ["6", "5", "4", "3", "2", "1"].map((p) => {
    const d = ro[p], diff = d.fatti - d.subiti;
    return `<tr><td class="c">${p}</td><td class="${diff > 0 ? "su" : diff < 0 ? "giu" : ""}">${seg(diff)}</td></tr>`;
  }).join("");
  return `<div class="bl">
    <div class="tit2 ${team === "*" ? "casa" : "osp"}">${esc(team === "*" ? D.partita.casa : D.partita.ospite)}</div>
    <div class="trio">
      <table class="mini rotaz"><thead><tr><th colspan="2">Punti</th></tr><tr><th>P in</th><th>Diff</th></tr></thead><tbody>${rot}</tbody></table>
      <table class="mini"><tbody>
        <tr><td>Ricezioni</td><td class="b">${f.ricezioni}</td></tr>
        <tr><td>Punti CP</td><td class="b">${f.cp}</td></tr>
        <tr class="nota"><td colspan="2">Ogni ${f.ogni_cp ?? "·"} ricezioni 1 punto</td></tr>
        <tr><td>Battute</td><td class="b">${f.battute}</td></tr>
        <tr><td>Punti BP</td><td class="b">${f.bp}</td></tr>
        <tr class="nota"><td colspan="2">Ogni ${f.ogni_bp ?? "·"} battute 1 break point</td></tr>
      </tbody></table>
    </div>
  </div>`;
}
/* come in DV4: una riga sola, la squadra di casa a sinistra e l'ospite a destra (specchiata) */
function tabellaAttacchi(titolo, sotto, pre) {
  const D = T.dati, s = T.set;
  const f = (team) => D.fasi[team][s];
  const c = f("*"), o = f("a");
  return `<div class="bl att">
    ${titolo ? `<div class="tit2">${esc(titolo)}</div>` : ""}
    <div class="sotto">${esc(sotto)}</div>
    <table class="mini duo">
      <thead><tr><th>Err</th><th>Mur</th><th>Punti%</th><th>Tot</th><th class="mid">Tot</th><th>Punti%</th><th>Mur</th><th>Err</th></tr></thead>
      <tbody><tr>
        <td>${num(c[pre + "_err"])}</td><td>${num(c[pre + "_mur"])}</td><td class="b">${pct(c[pre + "_pt"], c[pre + "_tot"])}</td><td>${num(c[pre + "_tot"])}</td>
        <td class="mid">${num(o[pre + "_tot"])}</td><td class="b">${pct(o[pre + "_pt"], o[pre + "_tot"])}</td><td>${num(o[pre + "_mur"])}</td><td>${num(o[pre + "_err"])}</td>
      </tr></tbody>
    </table>
  </div>`;
}
function riepiloghi() {
  return `<div class="fondo">
    ${bloccoSquadra("*")}
    <div class="attacchi">
      ${tabellaAttacchi("CAMBIO PALLA DIRETTO", "1° attacco dopo ricezione positiva (+ #)", "att1p")}
      ${tabellaAttacchi("", "1° attacco dopo ricezione negativa (− !)", "att1n")}
      ${tabellaAttacchi("CONTRATTACCO", "tutti gli altri attacchi", "ca")}
    </div>
    ${bloccoSquadra("a")}
  </div>`;
}

/* il titolo della pagina è il nome proposto per il PDF: "Tabellino <casa> - <ospite>", più il set se è uno solo.
 * Dentro la Rilevazione il browser usa il titolo della finestra che la contiene (rimesso da chiudiTabellino) */
function titolo() {
  const p = T.dati.partita, qs = new URLSearchParams(location.search);
  document.title = `Tabellino ${p.casa} - ${p.ospite}${T.set === "tot" ? "" : " - Set " + T.set}`.replace(/[\\/:*?"<>|]/g, "-");
  if (qs.get("incorporato") && !qs.get("live")) parent.document.title = document.title;
}
function disegna() {
  titolo();
  $$("#setbar .chip").forEach((el) => el.classList.toggle("on", el.dataset.v === T.set));
  const foglio = $("#foglio");
  foglio.innerHTML = testa() + tabella("*") + tabella("a") + riepiloghi() +
    `<div class="legenda">Set: 1-6 = titolare, posizione di partenza · * = entrato dalla panchina · · = non in campo · BP = break point · V-P = punti meno errori diretti ·
      Err = errore · Mur = murato · Pos% = ricezione positiva (+ #) · Prf% = ricezione perfetta (#) ·
      Punti vinti = come sono arrivati i punti del set (battuta, attacco, muro, errori avversari)</div>
    <div class="piede"><span>${esc(T.dati.partita.file)}</span><span>SpikeLabs${T.set === "tot" ? "" : " · solo il set " + T.set}</span></div>`;
  adatta();
}
/* una pagina sola: se con tante squadre lunghe il foglio non ci sta, rimpicciolisce il carattere */
function adatta() {
  const f = $("#foglio"), px = 96 / 25.4, max = 286;     // mm utili dall'alto del foglio
  for (const s of [7.2, 6.9, 6.6, 6.3, 6, 5.7, 5.4]) {
    f.style.fontSize = s + "pt";
    const h = (f.lastElementChild.getBoundingClientRect().bottom - f.getBoundingClientRect().top) / px;
    if (h <= max) return;
  }
}
$("#b-stampa").onclick = () => window.print();
$("#btn-help").onclick = () => $("#help").classList.toggle("hidden");
avvio().catch((e) => toast(e.message, true));
