"use strict";
/* Analisi, fogli di gioco: Cambio palla (per ricezione e per rotazione), Palleggiatore (scelte e ripetizioni),
 * Andamento (partita per partita). Stato A, F, O e funzioni comuni in analisi.js, caricato dopo: qui solo funzioni. */

// ------------------------------------------------------------------ conti (senza pagina: anche in Node, tests/analisi_gioco.js)
const Gioco = {
  fra: (v, segni) => !!v && segni.includes(v),
  /* scambi con la battuta: chi riceve, ricezione, primo attacco, esito; una voce per scambio.
   * vinto = lo scambio è di chi riceve; null = vincitore non scritto (escluso dai conti) */
  scambi(azioni) {
    const visti = new Set(), out = [];
    for (const a of azioni) {
      if (!a._sc || visti.has(a._sc)) continue;
      visti.add(a._sc);
      const L = a._sc, s = L.find((x) => x.fondamentale === "S");
      if (!s || s.vinto === null || s.vinto === undefined) continue;
      const r = L.find((x) => x.fondamentale === "R" && x.squadra !== s.squadra) || null;
      const att = L.find((x) => x.fondamentale === "A");
      const primo = att && att.squadra !== s.squadra ? att : null;
      // battuta sbagliata: nessun tocco di chi riceve, la sua riga si ricava da quella della battuta
      const p = String(s.punteggio || "0-0").split("-").map(Number);
      const riceve = r || { ...s, squadra: s.squadra === "*" ? "a" : "*", squadraNome: s.avversario, avversario: s.squadraNome,
        rotazione: s.rotazione_avv || "", punti: p[s.squadra === "*" ? 1 : 0], giocatore: null, nome: "", fondamentale: "", valutazione: "" };
      out.push({ s, r, primo, vinto: !s.vinto, riceve });
    }
    return out;
  },
  /* margine al 90% di una percentuale (Wilson, mezza ampiezza): con pochi casi le differenze non dicono niente */
  margine(k, n) {
    if (!n) return null;
    const z = 1.645, p = k / n;
    return (z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n))) / (1 + (z * z) / n);
  },
  /* scelte del palleggiatore in ordine: attacchi alzati, ognuno con la scelta prima nella stessa rotazione (stesso
   * set, stessa fase) e l'esito dell'ultimo attacco della squadra nel set */
  scelte(attacchi) {
    const L = attacchi.slice().sort((x, y) => (x.path < y.path ? -1 : x.path > y.path ? 1 : x.riga - y.riga));
    const rot = new Map(), ult = new Map(), out = [];
    for (const a of L) {
      const s = `${a.path}|${a.squadra}|${a.set}`, k = `${s}|${a.rotazione}|${a.palleggiatore}|${a.fase_att}`;
      out.push({ a, primaRot: rot.get(k) || null, prima: ult.get(s) || null });
      rot.set(k, a); ult.set(s, a);
    }
    return out;
  },
  /* quante volte la palla torna allo stesso bersaglio, e quante ce ne sarebbero se la scelta non dipendesse da quella
   * prima: per ogni coppia la quota di quel bersaglio fra le ALTRE scelte della stessa partita e rotazione */
  ripetizione(coppie, tutte, chi) {
    const G = new Map(), k = (a) => `${a.path}|${a.squadra}|${a.rotazione}|${a.fase_att}`;
    for (const x of tutte) { const g = G.get(k(x.a)) || new Map(); g.set(chi(x.a), (g.get(chi(x.a)) || 0) + 1); G.set(k(x.a), g); }
    let uguali = 0, attese = 0, n = 0;
    for (const x of coppie) {
      const g = G.get(k(x.a)), tot = [...g.values()].reduce((s, v) => s + v, 0);
      if (tot < 2) continue;
      n++;
      if (chi(x.a) === chi(x.primaRot)) uguali++;
      attese += (g.get(chi(x.primaRot)) - 1) / (tot - 1);
    }
    return { n, uguali, reale: n ? uguali / n : null, attesa: n ? attese / n : null };
  },
  /* valore di un'azione per la media: la stessa formula di Eff, #% e Pos% della Tabella */
  punteggio(a, misura) {
    const v = a.valutazione;
    if (misura === "pf") return v === "#" ? 1 : 0;
    if (misura === "pos") return v === "#" || v === "+" ? 1 : 0;
    const E = { S: ["#", "="], R: ["#+", "/="], A: ["#", "/="], B: ["#", "/="], D: ["#+", "="], E: ["#", "="], F: ["#+", "="] }[a.fondamentale];
    return !E ? 0 : Gioco.fra(v, E[0]) ? 1 : Gioco.fra(v, E[1]) ? -1 : 0;
  },
  media(L, misura) {
    if (!L.length) return { n: 0, m: null, var: 0 };
    const x = L.map((a) => Gioco.punteggio(a, misura)), m = x.reduce((s, v) => s + v, 0) / x.length;
    return { n: x.length, m, var: x.reduce((s, v) => s + (v - m) ** 2, 0) / x.length };
  },
  /* ultime partite contro le precedenti: differenza e se supera l'oscillazione normale (90%) */
  tendenza(prec, ultime, misura) {
    const a = Gioco.media(prec, misura), b = Gioco.media(ultime, misura);
    if (a.n < 10 || b.n < 10) return { d: null, segno: "", a, b };
    const d = b.m - a.m, es = Math.sqrt(a.var / a.n + b.var / b.n);
    return { d, segno: Math.abs(d) > 1.645 * es ? (d > 0 ? "su" : "giu") : "pari", a, b };
  },
};
if (typeof module !== "undefined") module.exports = Gioco;

const fmtPt = (d) => (d === null ? "—" : `${d > 0 ? "+" : d < 0 ? "−" : ""}${Math.abs(Math.round(d * 100))}`);
const daGruppo = (id, k) => { $(id).onchange = (e) => { O[k] = e.target.value; salvaOpz(); disegna(); }; };

// ------------------------------------------------------------------ Cambio palla
/* Per scambio, non per tocco: dal filtro valgono squadra/avversari, partite, set, punteggio, rotazione e ricezione. */
function cambio() {
  $("#opz").innerHTML = `<span class="small">Una riga per scambio. Dal filtro: squadra, partite, set, punteggio, rotazione, ricezione</span>`;
  DET.clear();
  const salta = ["skill", "fatt", "eval", "tipo", "est", "fase", "giocatore", "combo", "regole"];
  const S = Gioco.scambi(A.azioni);
  const cp = S.filter((x) => passa(x.riceve, salta)), bp = S.filter((x) => passa(x.s, [...salta, "ric"]));
  $("#n-azioni").textContent = `${cp.length} cambi palla · ${bp.length} battute`;
  if (!cp.length && !bp.length) { $("#foglio").innerHTML = vuoto(); EXP = null; return; }
  const perc = (M, si, titolo) => {
    if (!M.length) return `<td class="n"><span class="z">·</span></td>`;
    const K = M.filter(si);
    return `<td class="n eff" ${K.length ? det(K.map((x) => x.primo || x.r || x.s), titolo) : ""}>${pct(K.length, M.length)}%</td>`;
  };
  const marg = (M, si) => `<td class="n ag-m">${M.length ? "±" + Math.round(Gioco.margine(M.filter(si).length, M.length) * 100) : ""}</td>`;
  const vinto = (x) => x.vinto, palla1 = (x) => !!x.primo && x.primo.valutazione === "#", err1 = (x) => !!x.primo && Gioco.fra(x.primo.valutazione, "/=");
  const rigaCP = (nome, M, cls = "") => `<tr class="${cls}"><td>${nome}</td><td class="n" ${M.length ? det(M.map((x) => x.r || x.s), nome) : ""}><b>${M.length}</b></td>
    ${perc(M, vinto, nome + " · scambi vinti")}${marg(M, vinto)}${perc(M, palla1, nome + " · punto al primo attacco")}${perc(M, err1, nome + " · primo attacco murato o sbagliato")}</tr>`;
  const testa = (t) => `<tr><th>${t}</th><th class="n">N</th><th class="n" title="Scambi vinti dalla squadra in ricezione">Cambio palla</th><th class="n" title="Margine al 90%">±</th><th class="n">Punto al 1° attacco</th><th class="n">1° attacco / =</th></tr>`;
  const conR = cp.filter((x) => x.r), senzaR = cp.filter((x) => !x.r);
  const tab1 = `<table class="an-tab">${testa("Ricezione")}${rigaCP("Tutte le ricezioni", conR, "tot")}
    ${VAL.map((v) => [v, conR.filter((x) => x.r.valutazione === v)]).filter(([, M]) => M.length).map(([v, M]) => rigaCP("Ricezione " + VAL_T[v], M)).join("")}
    ${senzaR.length ? rigaCP("Senza ricezione (battuta sbagliata)", senzaR, "sub") : ""}${senzaR.length ? rigaCP("Totale con le battute sbagliate", cp, "tot") : ""}</table>`;
  const righeRot = ROT.map((r) => ({ r, c: cp.filter((x) => x.riceve.rotazione === r), b: bp.filter((x) => x.s.rotazione === r) }));
  const perso = (x) => !x.vinto;
  const rigaRot = (nome, c, b, cls = "") => {
    const dif = c.length && b.length ? c.filter(vinto).length / c.length + b.filter(perso).length / b.length - 1 : null;
    return `<tr class="${cls}"><td>${nome}</td><td class="n" ${c.length ? det(c.map((x) => x.r || x.s), nome + " · in ricezione") : ""}><b>${c.length}</b></td>${perc(c, vinto, nome + " · cambio palla")}${marg(c, vinto)}
      ${perc(c.filter((x) => x.r), palla1, nome + " · punto al primo attacco")}
      <td class="n" ${b.length ? det(b.map((x) => x.s), nome + " · in battuta") : ""}><b>${b.length}</b></td>${perc(b, perso, nome + " · break point")}${marg(b, perso)}
      <td class="n" title="Cambio palla % + break % − 100: sopra zero la rotazione guadagna punti"><b>${fmtPt(dif)}</b></td></tr>`;
  };
  const tab2 = `<table class="an-tab"><tr><th>Rotazione</th><th class="n">Ricezioni</th><th class="n">Cambio palla</th><th class="n" title="Margine al 90%">±</th><th class="n">Punto al 1° attacco</th>
      <th class="n">Battute</th><th class="n">Break</th><th class="n" title="Margine al 90%">±</th><th class="n">Bilancio</th></tr>
    ${rigaRot("Tutte", cp, bp, "tot")}${righeRot.map((x) => rigaRot("P" + x.r, x.c, x.b)).join("")}</table>`;
  $("#foglio").innerHTML = `<h3 class="ag-h">Per qualità della ricezione</h3>${tab1}
    <h3 class="ag-h">Per rotazione</h3>${tab2}
    <p class="small ag-n">Rotazione = posizione del palleggiatore. Nelle rotazioni sono comprese le battute sbagliate avversarie; il punto al primo attacco conta solo gli scambi con ricezione. ± = margine al 90%: due valori più vicini della somma dei margini possono differire per caso. Bilancio = cambio palla % + break % − 100.</p>`;
  const [t1, t2] = $$("#foglio table");
  EXP = { nome: "Cambio palla", righe: [...daTabella(t1), [], ...daTabella(t2)] };
}

// ------------------------------------------------------------------ Palleggiatore
const BERSAGLI = { giocatore: "giocatore", posto: "zona di attacco", combinazione: "combinazione" };
function palleggio() {
  const salta = ["skill", "fatt", "eval", "tipo", "est", "giocatore", "combo", "regole"];
  const base = A.azioni.filter((a) => a.fondamentale === "A" && a.giocatore && (!O.pfase || a.fase_att === O.pfase) && passa(a, salta));
  const pall = new Map();
  for (const a of base) if (a.palleggiatore) { const k = `${a.squadraNome}|${a.palleggiatore}`; pall.set(k, (pall.get(k) || 0) + 1); }
  const nomePall = (k) => { const [q, n] = k.split("|"); const x = A.azioni.find((a) => a.squadraNome === q && String(a.giocatore) === n && a.nome); return `${n} ${x ? x.nome : ""}`.trim() + (new Set([...pall.keys()].map((y) => y.split("|")[0])).size > 1 ? ` · ${q}` : ""); };
  const voci = [...pall.entries()].sort((x, y) => y[1] - x[1]);
  // con più squadre nella selezione i conti si fanno su un palleggiatore alla volta
  const piuSquadre = new Set(voci.map(([k]) => k.split("|")[0])).size > 1;
  const scelto = pall.has(A.pall) ? A.pall : piuSquadre && voci.length ? voci[0][0] : "";
  $("#opz").innerHTML = sel("o-pall", "Palleggiatore", [...(piuSquadre ? [] : [["", "tutti"]]), ...voci.map(([k, n]) => [esc(k), `${esc(nomePall(k))} (${n})`])], esc(scelto))
    + sel("o-pchi", "Scelta per", Object.entries(BERSAGLI), O.pchi)
    + sel("o-pfase", "Palle", [["ricezione", "primo attacco dopo ricezione"], ["contrattacco", "contrattacco"], ["", "tutte"]], O.pfase);
  $("#o-pall").onchange = (e) => { A.pall = e.target.value; disegna(); };
  daGruppo("#o-pchi", "pchi"); daGruppo("#o-pfase", "pfase");
  DET.clear();
  const L = base.filter((a) => (!scelto || `${a.squadraNome}|${a.palleggiatore}` === scelto) && a.palleggiatore);
  $("#n-azioni").textContent = `${L.length} attacchi`;
  if (!L.length) { $("#foglio").innerHTML = vuoto(); EXP = null; return; }
  const eAtt = (a) => String(a.giocatore) === String(a.palleggiatore);
  const chi = O.pchi === "posto" ? (a) => (eAtt(a) ? "S" : zonaAttacco(a) || "?") : O.pchi === "combinazione" ? (a) => a.combinazione || "?" : (a) => (eAtt(a) ? "S" : chiave(a));
  const nome = O.pchi === "posto" ? (k) => (k === "S" ? "palleggiatore" : k === "?" ? "senza zona" : "zona " + nomeZAtt(k) + (k !== nomeZAtt(k) ? " (2ª linea)" : ""))
    : O.pchi === "combinazione" ? (k) => (k === "?" ? "senza" : k) : (k, a) => (k === "S" ? "palleggiatore" : `${a.giocatore} ${a.nome || ""}`.trim());
  const X = Gioco.scelte(L), B = new Map();
  for (const a of L) { const k = chi(a); if (!B.has(k)) B.set(k, { k, nome: nome(k, a), n: 0 }); B.get(k).n++; }
  const col = [...B.values()].sort((x, y) => y.n - x.n), prime = col.slice(0, 9), altri = col.slice(9);
  const riga = (t, M, cls = "") => {
    const n = M.length;
    const max = n >= 5 ? Math.max(...prime.map((c) => M.filter((x) => chi(x.a) === c.k).length)) : -1;
    const cella = (S, c) => `<td class="n ${S.length === max && max > 0 ? "ag-max" : ""}" ${S.length ? det(S.map((x) => x.a), `${t} · ${c}`) : ""}>${S.length ? `<b>${pct(S.length, n)}%</b><i>${S.length}</i>` : "<span class='z'>·</span>"}</td>`;
    return `<tr class="${cls}"><td>${t}</td><td class="n" ${n ? det(M.map((x) => x.a), t) : ""}><b>${n}</b></td>${prime.map((c) => cella(M.filter((x) => chi(x.a) === c.k), c.nome)).join("")}
      ${altri.length ? cella(M.filter((x) => altri.some((c) => c.k === chi(x.a))), "altri") : ""}</tr>`;
  };
  const testa = (t) => `<tr><th>${t}</th><th class="n">N</th>${prime.map((c) => `<th class="n">${esc(c.nome)}</th>`).join("")}${altri.length ? `<th class="n">altri</th>` : ""}</tr>`;
  const dopoRic = X.filter((x) => x.a.ric_squadra === x.a.squadra);
  const sit = [["Ricezione # +", dopoRic.filter((x) => Gioco.fra(x.a.ricezione, "#+"))], ["Ricezione ! −", dopoRic.filter((x) => Gioco.fra(x.a.ricezione, "!-"))],
    ["Dopo un punto in attacco", X.filter((x) => x.prima && x.prima.valutazione === "#")], ["Dopo un attacco murato o sbagliato", X.filter((x) => x.prima && Gioco.fra(x.prima.valutazione, "/="))],
    ["Prime 5 palle del set", primePalle(X, 5)], ["Dal 20° punto", X.filter((x) => x.a.punti >= 20)]].filter(([, M]) => M.length);
  const tab1 = `<table class="an-tab">${testa("Situazione")}${riga("Tutte", X, "tot")}${sit.map(([t, M]) => riga(t, M)).join("")}</table>`;
  const tab2 = `<table class="an-tab">${testa("Rotazione")}${ROT.map((r) => riga("P" + r, X.filter((x) => x.a.rotazione === r))).join("")}</table>`;
  const coppie = X.filter((x) => x.primaRot);
  const rip = (t, M, cls = "") => {
    const r = Gioco.ripetizione(M, X, chi), m = r.n ? Gioco.margine(r.uguali, r.n) : null;
    const d = r.n ? r.reale - r.attesa : null;
    const lettura = !r.n ? "" : r.n < 15 ? "pochi casi" : d > m ? "tende a ripetere" : d < -m ? "tende a cambiare" : "nessuna abitudine evidente";
    return `<tr class="${cls}"><td>${t}</td><td class="n"><b>${r.n}</b></td><td class="n eff" ${r.uguali ? det(M.filter((x) => chi(x.a) === chi(x.primaRot)).map((x) => x.a), t + " · stessa scelta") : ""}>${fmtP(r.reale)}</td>
      <td class="n ag-m">${m === null ? "" : "±" + Math.round(m * 100)}</td><td class="n">${fmtP(r.attesa)}</td><td>${lettura}</td></tr>`;
  };
  const tab3 = `<table class="an-tab"><tr><th>Stessa rotazione, scelta dopo</th><th class="n">N</th><th class="n">Stessa scelta</th><th class="n" title="Margine al 90%">±</th><th class="n" title="Quota attesa se la scelta non dipendesse da quella precedente">Attesa</th><th>Lettura</th></tr>
    ${rip("Tutte", coppie, "tot")}${rip("… se la prima è stata punto", coppie.filter((x) => x.primaRot.valutazione === "#"))}${rip("… se murata o sbagliata", coppie.filter((x) => Gioco.fra(x.primaRot.valutazione, "/=")))}
    ${rip("… se rigiocata", coppie.filter((x) => Gioco.fra(x.primaRot.valutazione, "+!-")))}${ROT.map((r) => rip("P" + r, coppie.filter((x) => x.a.rotazione === r))).join("")}</table>`;
  $("#foglio").innerHTML = `<h3 class="ag-h">Scelte per situazione</h3><div class="scroll-x">${tab1}</div><h3 class="ag-h">Scelte per rotazione</h3><div class="scroll-x">${tab2}</div>
    <h3 class="ag-h">Ripetizione della scelta</h3>${tab3}
    <p class="small ag-n">Ripetizione: due palle consecutive nella stessa rotazione dello stesso set (stesso palleggiatore, stessa fase), sulla stessa ${esc(O.pchi === "giocatore" ? "persona" : BERSAGLI[O.pchi])}. Attesa = quota che si avrebbe se ogni scelta non dipendesse da quella prima, dalla distribuzione di quella partita e rotazione. La lettura compare solo oltre il margine. Contano gli attacchi scritti con il palleggiatore in campo.</p>`;
  const T = $$("#foglio table");
  EXP = { nome: "Palleggiatore", righe: T.flatMap((t, i) => (i ? [[], ...daTabella(t)] : daTabella(t))) };
}
function primePalle(X, k) {
  const n = new Map();
  return X.filter((x) => { const s = `${x.a.path}|${x.a.squadra}|${x.a.set}`; n.set(s, (n.get(s) || 0) + 1); return n.get(s) <= k; });
}

// ------------------------------------------------------------------ Andamento
const MISURE = { eff: "Eff", pf: "#%", pos: "Pos%" };
function andamento() {
  const righe = ["giocatore", "squadra", "rotazione", "combinazione", "partenza"].map((k) => [k, GRUPPI[k].t]);
  $("#opz").innerHTML = sel("o-arighe", "Righe", righe, O.arighe) + sel("o-amis", "Valore", Object.entries(MISURE), O.amis)
    + sel("o-ault", "Confronto", [["1", "ultima partita"], ["2", "ultime 2"], ["3", "ultime 3"], ["5", "ultime 5"]], String(O.ault));
  daGruppo("#o-arighe", "arighe"); daGruppo("#o-amis", "amis");
  $("#o-ault").onchange = (e) => { O.ault = Number(e.target.value); salvaOpz(); disegna(); };
  DET.clear();
  const sk = new Set(A.vista.map((a) => a.fondamentale));
  if (sk.size > 1) { $("#foglio").innerHTML = `<div class="empty">Selezionare un solo fondamentale nel filtro: i valori di fondamentali diversi non si confrontano.</div>`; EXP = null; return; }
  const P = [...new Map(A.vista.map((a) => [a.path, a])).values()].sort((x, y) => data2n(x.pdata) - data2n(y.pdata) || (x.path < y.path ? -1 : 1));
  if (P.length < 2) { $("#foglio").innerHTML = `<div class="empty">Servono almeno due partite con azioni nel filtro.</div>`; EXP = null; return; }
  const ult = new Set(P.slice(-Math.min(Number(O.ault) || 3, P.length - 1)).map((a) => a.path));
  const val = (m) => (m === null ? "—" : `${Math.round(m * 100)}%`);
  const G = raggruppa(A.vista, O.arighe), min = O.arighe === "giocatore" ? 10 : 1;
  const corpo = [{ nome: "Totale", L: A.vista, tot: true }, ...G.filter((g) => g.L.length >= min).sort((x, y) => (O.arighe === "giocatore" ? cmp(x.o, y.o) : 0))];
  const fuori = G.length - (corpo.length - 1);
  const riga = (g) => {
    const M = P.map((p) => g.L.filter((a) => a.path === p.path)), v = M.map((L) => Gioco.media(L, O.amis));
    const T = Gioco.tendenza(g.L.filter((a) => !ult.has(a.path)), g.L.filter((a) => ult.has(a.path)), O.amis);
    const segno = { su: "▲", giu: "▼", pari: "≈", "": "" }[T.segno];
    return `<tr class="${g.tot ? "tot" : ""}"><td>${esc(g.nome)}</td><td class="n" ${det(g.L, g.nome)}><b>${g.L.length}</b></td><td class="n eff">${val(Gioco.media(g.L, O.amis).m)}</td><td class="ag-sp">${linea(v)}</td>
      <td class="n">${val(T.a.m)}</td><td class="n">${val(T.b.m)}</td><td class="n ag-${T.segno || "no"}" title="${T.d === null ? "Meno di 10 azioni in uno dei due gruppi" : T.segno === "pari" ? "Differenza entro l'oscillazione normale" : "Differenza oltre l'oscillazione normale (90%)"}"><b>${T.d === null ? "—" : `${fmtPt(T.d)} ${segno}`}</b></td>
      ${v.map((x, i) => `<td class="n ${x.n && x.n < 5 ? "ag-poco" : ""} ${ult.has(P[i].path) ? "ag-ult" : ""}" ${x.n ? det(M[i], `${g.nome} · ${P[i].partita}`) : ""}>${x.n ? `${val(x.m)}<i>${x.n}</i>` : "<span class='z'>·</span>"}</td>`).join("")}</tr>`;
  };
  const avv = (a) => (tutte() ? a.partita.replace(/^\S+\s/, "") : lato(a) === "propria" ? a.avversario : a.squadraNome);
  const nU = ult.size;
  $("#foglio").innerHTML = `<div class="scroll-x"><table class="an-tab ag-and"><tr><th>${GRUPPI[O.arighe].t}</th><th class="n">Tot</th><th class="n">${MISURE[O.amis]}</th><th>Andamento</th>
      <th class="n">Prima</th><th class="n">${nU === 1 ? "Ultima" : `Ultime ${nU}`}</th><th class="n">Diff.</th>
      ${P.map((p) => `<th class="n ag-p" title="${esc(p.partita)}">${esc(String(p.pdata).slice(0, 5))}<span>${esc(avv(p))}</span></th>`).join("")}</tr>${corpo.map(riga).join("")}</table></div>
    <p class="small ag-n">Partite in ordine di data, dal filtro corrente. In piccolo il numero di azioni; valori attenuati = meno di 5 azioni. ▲ ▼ = differenza oltre l'oscillazione normale al 90%, ≈ = entro l'oscillazione.${fuori ? ` ${fuori} con meno di ${min} azioni non mostrati.` : ""}</p>`;
  EXP = { nome: "Andamento", righe: daTabella($("#foglio table")) };
}
/* linea dei valori partita per partita; punti più piccoli dove le azioni sono poche, partite senza azioni saltate */
function linea(v) {
  const W = 130, H = 30, V = v.map((x, i) => ({ ...x, i })).filter((x) => x.n);
  if (V.length < 2) return "";
  const lo = Math.min(0, ...V.map((x) => x.m)), hi = Math.max(0.5, ...V.map((x) => x.m));
  const px = (x) => 5 + (x.i / Math.max(1, v.length - 1)) * (W - 10), py = (m) => H - 4 - ((m - lo) / (hi - lo || 1)) * (H - 8);
  return `<svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" aria-hidden="true"><line x1="0" x2="${W}" y1="${py(0)}" y2="${py(0)}" class="z0"/>
    <polyline points="${V.map((x) => `${px(x).toFixed(1)},${py(x.m).toFixed(1)}`).join(" ")}"/>${V.map((x) => `<circle cx="${px(x).toFixed(1)}" cy="${py(x.m).toFixed(1)}" r="${x.n < 5 ? 1.4 : 2.4}"/>`).join("")}</svg>`;
}
