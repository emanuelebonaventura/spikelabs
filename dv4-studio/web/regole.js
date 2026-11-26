"use strict";
/* Regole sui codici (come le "regole di filtraggio" di DataVolley, manuale 9.5): un codice si tiene se intorno
 * a lui, nello scambio, ci sono (o non ci sono) altri codici. Esempi dell'utente: "gli attacchi dopo una R+",
 * "dopo un'alzata del 14". Le usano Rilevazione (ricerca avanzata), Montaggi e Analisi.
 *
 * Una regola = { rel, testo }. Il testo è un codice scritto come nel quadro, anche a metà:
 *   [squadra: a = ospite, * = casa] [numero] fondamentale [tipo] [valutazione] [combinazione o chiamata]
 *   R+  ·  *14E  ·  a A#  ·  AX5  ·  EK1 ; più alternative con | (R+|R# = ricezione + o #).
 * Lo scambio è l'elenco dei codici dei fondamentali in ordine (stringhe normalizzate). */
const Regole = {
  // relazioni, con il gruppo del menu: possesso = tocchi consecutivi della stessa squadra
  REL: [
    ["prima", "Codice precedente", "Codice adiacente"],
    ["dopo", "Codice successivo", "Codice adiacente"],
    ["azionePrima", "Stesso possesso, prima", "Possesso"],
    ["azioneDopo", "Stesso possesso, dopo", "Possesso"],
    ["avvPrima", "Possesso avversario precedente", "Possesso"],
    ["avvDopo", "Possesso avversario successivo", "Possesso"],
    ["scambioPrima", "Nello scambio, prima", "Scambio"],
    ["scambioDopo", "Nello scambio, dopo", "Scambio"],
    ["scambio", "Presente nello scambio", "Scambio"],
    ["noScambio", "Assente nello scambio", "Scambio"],
  ],
  SK: { S: "Battuta", R: "Ricezione", E: "Alzata", A: "Attacco", B: "Muro", D: "Difesa", F: "Free ball" },

  /* il testo di una regola → alternative [{team, num, skill, type, eval, combo}], o null se non si capisce */
  leggi(testo) {
    const alts = String(testo || "").split("|").map((t) => t.trim()).filter(Boolean);
    if (!alts.length) return null;
    const out = [];
    for (const t of alts) {
      const m = /^([*a])?(\d{1,2})?([SREABDF])([HMQTUNO])?([#+!\-/=])?([A-Z0-9]{2})?$/.exec(t);
      if (!m) return null;
      out.push({ team: m[1] || "", num: m[2] ? Number(m[2]) : null, skill: m[3], type: m[4] || "", eval: m[5] || "", combo: m[6] || "" });
    }
    return out;
  },
  // maiuscole come nel quadro: tutto maiuscolo tranne la a iniziale (squadra ospite) di ogni alternativa
  normalizza(testo) {
    return String(testo || "").split("|").map((t) => t.replace(/^(\s*)(a?)(.*)$/s, (x, sp, a, resto) => sp + a + resto.toUpperCase())).join("|");
  },
  combacia(code, alt) {
    if (!/^[*a]\d\d[SREABDF]/.test(code)) return false;
    if (alt.team && code[0] !== alt.team) return false;
    if (alt.num !== null && parseInt(code.slice(1, 3), 10) !== alt.num) return false;
    if (code[3] !== alt.skill) return false;
    if (alt.type && code[4] !== alt.type) return false;
    if (alt.eval && code[5] !== alt.eval) return false;
    if (alt.combo && code.slice(6, 8) !== alt.combo) return false;
    return true;
  },
  descrivi(alts) {
    if (!alts) return "";
    return alts.map((a) => [this.SK[a.skill], a.num !== null ? "n. " + a.num : "", a.team === "a" ? "ospite" : a.team === "*" ? "casa" : "",
      a.type ? "tipo " + a.type : "", a.eval ? a.eval : "", a.combo].filter(Boolean).join(" ")).join(" o ");
  },
  /* vale la regola per il codice in posizione i dello scambio L (array di codici)? */
  vale(rel, alts, L, i) {
    const ok = (j) => j >= 0 && j < L.length && j !== i && alts.some((a) => this.combacia(L[j], a));
    const team = (j) => L[j] && L[j][0];
    const blocco = (da, passo, t) => { const out = []; for (let j = da; j >= 0 && j < L.length && team(j) === t; j += passo) out.push(j); return out; };
    const mia = team(i), altra = mia === "*" ? "a" : "*";
    switch (rel) {
      case "prima": return ok(i - 1);
      case "dopo": return ok(i + 1);
      case "azionePrima": return blocco(i - 1, -1, mia).some(ok);
      case "azioneDopo": return blocco(i + 1, 1, mia).some(ok);
      case "scambioPrima": return L.slice(0, i).some((_, j) => ok(j));
      case "scambioDopo": return L.some((_, j) => j > i && ok(j));
      case "avvPrima": { let j = i - 1; while (j >= 0 && team(j) === mia) j--; return blocco(j, -1, altra).some(ok); }
      case "avvDopo": { let j = i + 1; while (j < L.length && team(j) === mia) j++; return blocco(j, 1, altra).some(ok); }
      case "scambio": return L.some((_, j) => ok(j));
      case "noScambio": return !L.some((_, j) => ok(j));
      default: return true;
    }
  },
  // regole valide di uno stato {regole: [{rel, testo}], modo: "e" | "o"}
  attive(stato) { return ((stato && stato.regole) || []).map((r) => ({ rel: r.rel, alts: this.leggi(r.testo) })).filter((r) => r.alts); },
  filtro(stato, L, i) {
    const R = this.attive(stato);
    if (!R.length) return true;
    const v = R.map((r) => this.vale(r.rel, r.alts, L, i));
    return stato.modo === "o" ? v.some(Boolean) : v.every(Boolean);
  },
  // breve descrizione delle regole accese, per i riassunti delle pagine
  riassunto(stato) {
    const R = this.attive(stato);
    return R.map((r) => `${(this.REL.find((x) => x[0] === r.rel) || [, ""])[1]}: ${this.descrivi(r.alts)}`).join(stato.modo === "o" ? " · oppure · " : " · e · ");
  },

  /* editor delle regole dentro un contenitore; onChange() a ogni modifica */
  editor(el, stato, onChange) {
    if (!stato.regole) stato.regole = [];
    if (!stato.modo) stato.modo = "e";
    const disegna = () => {
      el.innerHTML = `<div class="rg">
        <div class="rg-testa"><span class="small">Combinazione delle regole</span><div class="seg rg-modo"><button data-m="e" class="${stato.modo !== "o" ? "on" : ""}">Tutte (e)</button><button data-m="o" class="${stato.modo === "o" ? "on" : ""}">Almeno una (o)</button></div></div>
        ${stato.regole.map((r, k) => {
          const alts = this.leggi(r.testo);
          return `<div class="rg-r" data-k="${k}">
            <select class="rg-rel">${[...new Set(this.REL.map((x) => x[2]))].map((g) => `<optgroup label="${g}">`
              + this.REL.filter((x) => x[2] === g).map(([v, t]) => `<option value="${v}" ${v === r.rel ? "selected" : ""}>${t}</option>`).join("") + "</optgroup>").join("")}</select>
            <input type="text" class="rg-t ${r.testo && !alts ? "bad" : ""}" value="${esc(r.testo || "")}" placeholder="es. R+|R#  ·  *14E  ·  AX5" spellcheck="false" autocomplete="off">
            <button class="ghost rg-x" title="Rimuovi la regola">✕</button>
            <div class="rg-d small">${r.testo ? (alts ? esc(this.descrivi(alts)) : "Codice non valido") : "Codice come nel quadro: squadra, numero, fondamentale, tipo, valutazione, combinazione"}</div>
          </div>`;
        }).join("")}
        <button class="rg-piu">＋ Aggiungi una regola</button>
      </div>`;
      $$(".rg-modo button", el).forEach((b) => b.onclick = () => { stato.modo = b.dataset.m; disegna(); onChange(); });
      el.querySelector(".rg-piu").onclick = () => { stato.regole.push({ rel: "azionePrima", testo: "" }); disegna(); onChange(); const t = $$(".rg-t", el).pop(); if (t) t.focus(); };
      $$(".rg-r", el).forEach((riga) => {
        const k = Number(riga.dataset.k), inp = riga.querySelector(".rg-t");
        riga.querySelector(".rg-rel").onchange = (e) => { stato.regole[k].rel = e.target.value; onChange(); };
        riga.querySelector(".rg-x").onclick = () => { stato.regole.splice(k, 1); disegna(); onChange(); };
        inp.addEventListener("keydown", (e) => {
          e.stopPropagation();                           // i comandi del layout non partono da qui
          // i caratteri del codice con i tasti del layout (ù = #, à = a, ò = *…), come nel quadro
          const ch = typeof Tasti !== "undefined" && Tasti.carattere ? Tasti.carattere(e) : null;
          if (ch && ch !== e.key) {
            e.preventDefault();
            const a = inp.selectionStart ?? inp.value.length, b = inp.selectionEnd ?? a;
            inp.value = inp.value.slice(0, a) + ch + inp.value.slice(b);
            inp.selectionStart = inp.selectionEnd = a + ch.length;
            inp.dispatchEvent(new Event("input"));
          }
        });
        inp.addEventListener("input", () => {
          const pos = inp.selectionStart;
          inp.value = this.normalizza(inp.value);
          inp.selectionStart = inp.selectionEnd = pos;
          stato.regole[k].testo = inp.value.trim();
          const alts = this.leggi(stato.regole[k].testo);
          inp.classList.toggle("bad", !!stato.regole[k].testo && !alts);
          riga.querySelector(".rg-d").textContent = stato.regole[k].testo ? (alts ? this.descrivi(alts) : "Codice non valido") : "";
          onChange();
        });
      });
    };
    disegna();
  },
};
// le pagine senza il quadro caricano comunque il layout dei tasti, per scrivere le regole con gli stessi tasti
if (typeof Tasti !== "undefined" && Tasti.carica && !Object.keys(Tasti.layout || {}).length) Tasti.carica();
