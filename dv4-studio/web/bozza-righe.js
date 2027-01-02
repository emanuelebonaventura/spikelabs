"use strict";
/* Scout automatico: dalla ricostruzione del motore (scambi, attacchi) e dai dati inseriti nella pagina alle
 * righe del .dvw, scritte con il motore della Rilevazione (rotazioni, punteggio, punti, posizioni del palleggiatore).
 * Gira anche in Node (tests/bozza.js).
 *
 * Valutazioni ricavate dall'andamento dello scambio (quota di casi uguali negli scout di riferimento):
 *   battuta senza attacchi: punto di chi riceve → S= (99%), punto di chi batte → S# e R= (89%); con attacchi → S− (60%) e R+
 *   ultimo attacco: di chi vince → A# (97%), di chi perde → A= (58%, il resto A/)
 *   altri attacchi: dopo attacca l'altra squadra → A− (74%), la stessa → A! (54%)
 * Attaccante: fra i tre più probabili per posto rispetto al palleggiatore (ruoli = bozza_info.json), o la scelta fatta nella pagina. */
(function (root) {
  const Motore = root.ScoutEngine || (typeof require !== "undefined" ? require("./scout-engine.js") : null);
  const altra = (t) => (t === "*" ? "a" : "*");
  const pad = (n) => String(n).padStart(2, "0");

  /* errori nelle formazioni di un set: null se è a posto */
  function formazioneErrata(s, squadre) {
    for (const t of ["*", "a"]) {
      const L = (s.form || {})[t] || [], nome = (squadre[t] || {}).nome || t;
      if (L.filter((n) => n > 0).length < 6) return `formazione ${nome} incompleta`;
      if (new Set(L).size !== 6) return `formazione ${nome} con un numero ripetuto`;
      if (!L.includes(Number((s.pal || {})[t]))) return `palleggiatore ${nome} da indicare`;
    }
    return null;
  }
  function valutaAttacco(az, k, vince) {
    if (k === az.length - 1) return az[k].sq === vince ? "#" : "=";
    return az[k + 1].sq === az[k].sq ? "!" : "-";
  }
  /* tre candidati: numeri in campo in ordine di probabilità */
  function candidati(P, sq, primo, ruoli) {
    const z = Number(P.setterPos(sq)), q = ruoli[`${z}${primo ? "r" : "s"}`];
    if (!z || !q) return [];
    return q.map((p, r) => [p, P.lineup[sq][(z - 1 + r) % 6]]).sort((a, b) => b[0] - a[0]).slice(0, 3).map((x) => x[1]);
  }
  /* azioni dello scambio dopo le correzioni della pagina */
  function correggi(azioni, scelte) {
    return azioni.map((a) => {
      const s = scelte.find((x) => x.sq === a.sq && Math.abs(x.t - a.t) <= 1.5);
      return s ? { ...a, da: a.sq, sq: s.a || a.sq, n: s.n ?? null, via: !!s.via, fatto: true } : { ...a, da: a.sq, n: null };
    });
  }

  /* o: {risultato, dati, squadre, combinazioni, chiamate, tabelle, ruoli, opzioni, ora}
   * → {righe: [campi], attacchi, scambi, avvisi} */
  function genera(o) {
    const sets = o.risultato.set;
    const P = new Motore.Partita({ squadre: o.squadre, combinazioni: o.combinazioni, chiamate: o.chiamate, tabelle: o.tabelle || {},
      default: { skill: "A", type: o.tipo || "H", eval: "+" }, ...(o.opzioni || {}) });
    const m = /^(\d\d)\D(\d\d)\D(\d\d)/.exec(o.ora || ""), base = m ? m[1] * 3600 + m[2] * 60 + Number(m[3]) : 0;
    let t = 0;
    P.videoTime = () => t;
    P.clock = () => { const s = Math.floor(base + t) % 86400; return `${pad(Math.floor(s / 3600))}.${pad(Math.floor(s / 60) % 60)}.${pad(s % 60)}`; };
    const attacchi = [], scambi = [], avvisi = [], scelte = (o.dati.scelte || []);
    sets.forEach((s, i) => {
      const d = o.dati.set[i];
      if (!s.scambi.length) return;
      // a quanto finisce il set: 25, 15 (quinto set, amichevoli) o il punteggio a cui è stato chiuso
      const alto = Math.max(...s.ris), q = alto >= 25 ? 25 : Math.abs(s.ris[0] - s.ris[1]) === 2 ? 15 : alto;
      P.o.punteggio = [q, q];
      t = s.scambi[0].t;
      P.iniziaSet(d.form, d.pal, s.scambi[0].batte);
      const eventi = [...(d.eventi || [])];
      for (let k = 0; k < s.scambi.length; k++) {
        const x = s.scambi[k], casa = P.score["*"], ospite = P.score.a, chi = x.batte;
        t = x.t;
        for (const e of eventi.filter((v) => !v._fatto && v.casa === casa && v.ospite === ospite)) {
          try {
            if (e.tipo === "T") P.timeout(e.sq);
            else if (e.tipo === "C") P.cambio(e.sq, e.esce, e.entra);
            else if (e.tipo === "P" && P.setter[e.sq] !== Number(e.n)) P.palleggiatore(e.sq, e.n);
          } catch (err) { avvisi.push(`Set ${i + 1}, ${casa}-${ospite}: ${err.message}`); }
        }
        const codice = (testo, quando) => { const c = P.aggiungi(testo)[0]; c.time = quando; c.tv = quando; c.clock = (t = quando, P.clock()); return c; };
        const tutte = correggi(x.azioni, scelte), az = tutte.filter((a) => !a.via);
        const sv = az.length ? "-" : x.vince === chi ? "#" : "=";
        codice(`${chi}${pad(P.battitore())}S${sv}`, x.t);
        if (sv !== "=") codice(`${altra(chi)}00R${sv === "#" ? "=" : "+"}`, x.t);
        scambi.push({ set: i, scambio: k, casa, ospite, t: x.t, batte: chi, n: P.battitore(), vince: x.vince, sicuro: x.sicuro, attacchi: az.length });
        let primo = true;
        for (const a of tutte) {
          const c3 = candidati(P, a.sq, primo && a.sq !== chi, o.ruoli || {});
          const n = a.n ?? c3[0] ?? 0;
          attacchi.push({ set: i, scambio: k, casa, ospite, t: a.t, da: a.da, sq: a.sq, n, candidati: c3, fatto: !!a.fatto, via: !!a.via });
          if (a.via) continue;
          if (a.sq !== chi) primo = false;
          codice(`${a.sq}${pad(n)}A${valutaAttacco(az, az.indexOf(a), x.vince)}`, a.t);
        }
        t = (az.length ? az[az.length - 1].t : x.t) + 1;
        P.puntoA(x.vince);
      }
      if (P.inSet) throw new Error(`Set ${i + 1}: la ricostruzione non arriva al risultato`);
    });
    return { righe: P.rows.map((r) => r.f), attacchi, scambi, avvisi };
  }
  const api = { genera, formazioneErrata, candidati };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  root.BozzaRighe = api;
})(typeof window !== "undefined" ? window : globalThis);
