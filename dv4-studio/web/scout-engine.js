"use strict";
/* Motore di rilevazione di SpikeLabs: codice di Data Volley → righe [3SCOUT] del .dvw.
 *
 * Fonti: manuale DV4 (cap. 4 "Rilevare un incontro", appendici 13.3-13.5) e regole ricavate dai .dvw
 * reali dell'utente (dv4-studio/CLAUDE.md):
 *  - codice normalizzato a posizioni fisse:
 *      0 squadra, 1-2 giocatore, 3 fondamentale, 4 tipo, 5 valutazione, 6-7 combinazione / chiamata,
 *      8 attaccante servito (alzata), 9 zona partenza, 10 zona arrivo, 11 sottozona,
 *      12 tipo esteso, 13 giocatori (muro / ricettori), 14 codice speciale, 15+ caratteri personali
 *    con "~" nei posti vuoti e senza "~" finali (es. "*11AH-V5~41BT", "a17SH+~~~65A", "*20EH+KEB");
 *  - campo 1 della riga = "p" se il punto lo fa chi batte, "s" se lo fa chi riceve; solo sulle righe
 *    che decidono il punto: # di S/A/B, = di tutti, / di A e B, e le righe $$&;
 *  - campo 2 delle righe di attacco: "r" primo attacco di chi riceve, "p" attacco di chi batte, "s" gli altri;
 *  - a fine azione, se manca il codice vincente di chi fa punto si aggiunge "<sq>$$&H#",
 *    se manca il codice perdente dell'altra squadra "<sq>$$&H=";
 *  - righe automatiche: "*P20>LUp" "*z6>LUp" (inizio set), "ap00:01" (punto), "*z5" (rotazione dopo il cambio
 *    palla), "*c20:01" + "*P1" (cambio, anche del palleggiatore), "*T" (time-out), "**1set" (fine set).
 *  - campi della riga: 7 orologio hh.mm.ss, 8 set, 9-10 posizione del palleggiatore casa/ospite,
 *    11 numero video (1), 12 secondi del video, 14-19 giocatori casa P1..P6, 20-25 ospite P1..P6.
 */
(function (root) {
  const SKILLS = "SREABDF";
  const TYPES = "HMQTUNO";
  const EVALS = "#+!-/=";
  const MURO_DI_FRONTE = { 4: "2", 3: "3", 2: "4", 7: "2", 8: "3", 9: "4" };
  const COLS_COMPOSTI = ["=", "/", "-", "!", "+", "#"];   // colonne della tabella "Codici composti" (valutazione del primo)
  const WIN_CODE = { S: "#", A: "#", B: "#" };
  const pad2 = (n) => String(n).padStart(2, "0");
  const other = (t) => (t === "*" ? "a" : "*");
  /* tempo dell'alzata prima dell'attacco a: dal tempo esatto del video (tv) si arrotonda al secondo più
   * vicino; se c'è solo il secondo intero si tronca, se no l'alzata finirebbe nello stesso secondo dell'attacco */
  /* attacchi che non hanno mai un'alzata prima (l'utente 2026-10-18: "i PR non hanno mai alzata"; nelle partite di
   * DV4 67 PR su 67 senza alzata) */
  const SENZA_ALZATA = new Set(["PR"]);
  function alzataDa(a, anticipo) {
    const ant = anticipo ?? 0.5;
    return Math.max(0, typeof a.tv === "number" ? Math.floor(a.tv - ant) : Math.floor(a.time - ant));
  }

  // ---------------------------------------------------------------- codice normalizzato
  function emptyCode() {
    return { team: "*", player: null, skill: "", type: "", eval: "", combo: "", target: "", start: "", end: "",
      sub: "", ext: "", players: "", special: "", custom: "" };
  }
  function toString(c) {
    if (c.unassigned) return `${c.team}$$&${c.type || "H"}${c.eval}`;
    const pos = [c.team + pad2(c.player), c.skill, c.type || "~", c.eval || "~", (c.combo || "~~").padEnd(2, "~"),
      c.target || "~", c.start || "~", c.end || "~", c.sub || "~", c.ext || "~", c.players || "~", c.special || "~"];
    let s = pos.join("") + (c.custom || "");
    return c.custom ? s : s.replace(/~+$/, "");
  }
  function parseNormalized(code) {
    // "*11AH-V5~41BT" → oggetto (per riaprire un .dvw o per i test)
    const m = /^([*a])(\d\d)([SREABDF])(.?)(.?)(.{0,2})(.?)(.?)(.?)(.?)(.?)(.?)(.?)(.*)$/.exec(code);
    if (!m) {
      const u = /^([*a])\$\$&(.?)(.?)/.exec(code);
      return u ? { ...emptyCode(), team: u[1], unassigned: true, type: u[2], eval: u[3] } : null;
    }
    const v = (x) => (x === "~" ? "" : x || "");
    return { team: m[1], player: parseInt(m[2], 10), skill: m[3], type: v(m[4]), eval: v(m[5]),
      combo: (m[6] || "").replace(/~/g, ""), target: v(m[7]), start: v(m[8]), end: v(m[9]), sub: v(m[10]),
      ext: v(m[11]), players: v(m[12]), special: v(m[13]), custom: m[14] || "" };
  }

  /* ---------------------------------------------------------------- chi difende (richiesta dell'utente)
   * Sistema a specializzazioni, non la rotazione. Dietro: libero in 5 (copre 5 e 7) al posto del centrale
   * di seconda linea, tranne quando quel centrale batte (sta in 1: palleggiatore in P2 o P5) e allora difende
   * lui; schiacciatore di seconda linea in 6 (6 e 8); opposto o palleggiatore di seconda linea in 1 (1 e 9).
   * Avanti: schiacciatore in 4, centrale in 3, opposto o palleggiatore in 2.
   * I ruoli vengono dalla posizione rispetto al palleggiatore (come dice l'utente: il centrale si capisce da
   * dove sta il palleggiatore), non dalla rosa giocatore per giocatore: nella partita col Giarratana il 9 è
   * "centrale" nella rosa ma gioca opposto. Dopo il palleggiatore: schiacciatore, centrale, opposto,
   * schiacciatore, centrale (il centrale batte con il palleggiatore in P2 o P5); se i ruoli della rosa
   * tornano meglio con l'altro schema (dopo il palleggiatore il centrale) si usa quello. Senza la posizione
   * del palleggiatore valgono i ruoli della rosa (2 schiacciatore, 3 opposto, 4 centrale, 5 palleggiatore).
   * lineup = numeri in P1..P6, setterPos = posto del palleggiatore, batte = la squadra che difende è in battuta. */
  const SCHEMI = [[5, 2, 4, 3, 2, 4], [5, 4, 2, 3, 4, 2]];
  /* zona di arrivo della battuta più frequente per "posto del ricevitore + rotazione della sua squadra"
   * (12 partite di addestramento, 1.446 battute, chiavi con almeno 5 casi), e solo per posto come ripiego */
  const ARRIVO_POSTO_ROT = { 12: "1", 13: "1", 15: "1", 16: "1", 21: "6", 24: "5", 26: "8", 31: "8", 32: "5", 35: "5",
    42: "7", 43: "5", 46: "5", 51: "5", 53: "6", 54: "6", 56: "6", 61: "6", 62: "6", 64: "1", 65: "6" };
  const ARRIVO_POSTO = { 1: "1", 2: "5", 3: "5", 4: "5", 5: "6", 6: "6" };
  const BASE_PRIMO_TEMPO = { X1: "K1", X7: "K7", X2: "K2", XC: "KC", XD: "KC", XM: "KC" };
  function difensore(zona, lineup, setterPos, ruoli, libero, batte) {
    const z = String(zona || ""), sp = Number(setterPos);
    if (!z || !lineup || lineup.filter(Boolean).length < 6) return 0;
    const dallaRosa = (pos) => Number((ruoli || {})[lineup[pos - 1]]) || 0;
    const d = (pos) => (((pos - sp) % 6) + 6) % 6;
    let schema = null;
    if (sp >= 1 && sp <= 6) {
      const accordo = (S) => [1, 2, 3, 4, 5, 6].filter((p) => S[d(p)] === dallaRosa(p)).length;
      schema = accordo(SCHEMI[1]) > accordo(SCHEMI[0]) ? SCHEMI[1] : SCHEMI[0];
    }
    const ruolo = (pos) => (schema ? schema[d(pos)] : dallaRosa(pos));
    const trova = (posti, rr) => posti.find((p) => rr.includes(ruolo(p)));
    const n = (p) => lineup[p - 1] || 0;
    const dietro = [1, 6, 5], avanti = [4, 3, 2];
    if (z === "5" || z === "7") {
      const c = trova(dietro, [4]);
      if (c === undefined) return n(5);
      return libero && !(batte && c === 1) ? libero : n(c);
    }
    if (z === "6" || z === "8") return n(trova(dietro, [2]) ?? 6);
    if (z === "1" || z === "9") return n(trova(dietro, [3, 5]) ?? 1);
    if (z === "4") return n(trova(avanti, [2]) ?? 4);
    if (z === "3") return n(trova(avanti, [4]) ?? 3);
    if (z === "2") return n(trova(avanti, [3, 5]) ?? 2);
    return 0;
  }
  /* con due liberi: quello che ha toccato più palloni nel set (campo 8 della riga); a pari, il primo */
  function liberoInUso(rows, team, set, liberi) {
    if (!liberi || liberi.length < 2) return liberi && liberi[0];
    const conta = new Map(liberi.map((x) => [x, 0]));
    for (const r of rows) {
      if (String(r.f[8]) !== String(set) || r.code[0] !== team) continue;
      const k = parseInt(r.code.slice(1, 3), 10);
      if (conta.has(k)) conta.set(k, conta.get(k) + 1);
    }
    return [...conta.entries()].sort((x, y) => y[1] - x[1])[0][0];
  }

  // ---------------------------------------------------------------- partita
  class Partita {
    /* opts: { squadre: {"*": {codice, nome, giocatori:[{numero, libero, ...}]}, "a": {...}},
     *         combinazioni: [...], chiamate: [...], tabelle: {CodComposti: [...]},
     *         default: {skill:"A", type:"H", eval:"+"}, punteggio: [25, 15], setVinti: 3 } */
    constructor(opts = {}) {
      this.o = Object.assign({ default: { skill: "A", type: "H", eval: "+" }, punteggio: [25, 15], setVinti: 3 }, opts);
      this.combo = new Map((this.o.combinazioni || []).map((c) => [c.codice.toUpperCase(), c]));
      this.calls = new Map((this.o.chiamate || []).map((c) => [c.codice.toUpperCase(), c]));
      this.composti = parseComposti((this.o.tabelle || {}).CodComposti);
      this.rows = [];            // righe [3SCOUT]: {code, f: [26 campi]} — f[0] = code
      this.set = 1;
      this.score = { "*": 0, a: 0 };
      this.setsWon = { "*": 0, a: 0 };
      this.lineup = { "*": [], a: [] };      // P1..P6 (numeri)
      this.setter = { "*": null, a: null };
      this.serving = null;
      this.rally = [];           // codici dell'azione in corso (oggetti)
      this.subs = { "*": 0, a: 0 };
      this.timeouts = { "*": 0, a: 0 };
      this.history = [];         // per annullare il fine azione
      this.inSet = false;
      this.finished = false;
      this.posShown = { "*": "", a: "" };   // posizione del palleggiatore scritta nelle righe (cambia con le righe z)
      this.clock = () => { const d = new Date(); return `${pad2(d.getHours())}.${pad2(d.getMinutes())}.${pad2(d.getSeconds())}`; };
      this.videoTime = () => null;   // secondi del video, se c'è (sincronizzato)
    }

    // ------------------------------------------------------------ utilità di stato
    setterPos(team) {
      const i = this.lineup[team].indexOf(this.setter[team]);
      return i >= 0 ? i + 1 : "";
    }
    inCampo(team, n) { return this.lineup[team].includes(n); }
    liberi(team) { return ((this.o.squadre || {})[team]?.giocatori || []).filter((g) => g.libero).map((g) => g.numero); }
    ruoli(team) { return Object.fromEntries(((this.o.squadre || {})[team]?.giocatori || []).map((g) => [g.numero, Number(g.ruolo) || 0])); }
    difensoreDi(team, zona, batte) {
      return difensore(zona, this.lineup[team], this.setterPos(team), this.ruoli(team),
        liberoInUso(this.rows, team, this.set, this.liberi(team)), batte === team);
    }
    arrivoDaRicevitore(team, n) {
      const L = this.lineup[team], sp = Number(this.setterPos(team));
      if (!L || L.filter(Boolean).length < 6 || !(sp >= 1 && sp <= 6)) return "";
      let posto = L.indexOf(Number(n)) + 1;
      if (!posto) {
        if (!this.liberi(team).includes(Number(n))) return "";
        // libero: al posto del centrale di seconda linea (distanza 2 o 5 dal palleggiatore)
        posto = [1, 6, 5].find((p) => [2, 5].includes((((p - sp) % 6) + 6) % 6)) || 0;
        if (!posto) return "";
      }
      return ARRIVO_POSTO_ROT[`${posto}${sp}`] || ARRIVO_POSTO[posto] || "";
    }
    snapshot() {
      return JSON.stringify({ rows: this.rows.length, set: this.set, score: this.score, setsWon: this.setsWon, lineup: this.lineup,
        setter: this.setter, serving: this.serving, rally: this.rally, subs: this.subs, timeouts: this.timeouts, inSet: this.inSet, finished: this.finished, posShown: this.posShown });
    }
    restore(snap) {
      const s = JSON.parse(snap);
      this.rows.length = s.rows;
      Object.assign(this, { set: s.set, score: s.score, setsWon: s.setsWon, lineup: s.lineup, setter: s.setter, serving: s.serving,
        rally: s.rally, subs: s.subs, timeouts: s.timeouts, inSet: s.inSet, finished: s.finished, posShown: s.posShown || this.posShown });
    }
    pushRow(code, extra = {}) {
      const f = new Array(26).fill("");
      f[0] = code;
      if (extra.f1) f[1] = extra.f1;
      if (extra.f2) f[2] = extra.f2;
      if (extra.coords) { f[4] = extra.coords[0] || ""; f[5] = extra.coords[1] || ""; f[6] = extra.coords[2] || ""; }
      f[7] = extra.clock || this.clock();
      f[8] = String(extra.set ?? this.set);
      if (/^[*a]z[0-9]/.test(code)) this.posShown[code[0]] = this.setterPos(code[0]);
      f[9] = String(extra.hpos ?? this.posShown["*"]);
      f[10] = String(extra.apos ?? this.posShown.a);
      const vt = extra.time !== undefined ? extra.time : this.videoTime();
      if (!extra.noVideo) { f[11] = vt === null || vt === undefined ? "" : "1"; f[12] = vt === null || vt === undefined ? "" : String(Math.floor(vt)); }
      if (!extra.noPlayers) {
        for (let i = 0; i < 6; i++) { f[14 + i] = this.lineup["*"][i] ?? ""; f[20 + i] = this.lineup.a[i] ?? ""; }
      }
      const row = { code, f, meta: extra.meta || null };
      this.rows.push(row);
      return row;
    }

    // ------------------------------------------------------------ inizio set
    /* lineups: {"*": [P1..P6], "a": [...]}, setters: {"*": n, "a": n}, serving: "*"|"a" */
    iniziaSet(lineups, setters, serving) {
      this.lineup = { "*": lineups["*"].map(Number), a: lineups.a.map(Number) };
      this.setter = { "*": Number(setters["*"]), a: Number(setters.a) };
      this.serving = serving;
      this.score = { "*": 0, a: 0 };
      this.subs = { "*": 0, a: 0 };
      this.timeouts = { "*": 0, a: 0 };
      this.rally = [];
      this.inSet = true;
      if (this.posShown["*"] === "") this.posShown = { "*": this.setterPos("*"), a: this.setterPos("a") };
      const t = this.clock();
      const base = { clock: t, noVideo: true };
      this.pushRow(`*P${pad2(this.setter["*"])}>LUp`, base);
      this.pushRow(`*z${this.setterPos("*")}>LUp`, base);
      this.pushRow(`aP${pad2(this.setter.a)}>LUp`, base);
      this.pushRow(`az${this.setterPos("a")}>LUp`, base);
    }

    // ------------------------------------------------------------ codici dell'azione
    /* testo come nel Quadro Rilevazione: "a1SQ.8# 2Q a6- 14T#", "K1", "5SH+16 a6AV#41A" ... */
    aggiungi(text) {
      const out = [];
      for (const tok of text.trim().split(/\s+/).filter(Boolean)) out.push(...this.parseToken(tok));
      const t = this.videoTime();
      for (const c of out) { if (c.time === undefined) c.time = t; this.rally.push(c); }
      return out;
    }
    aggiungiNormalizzato(code, extra = {}) {
      const c = parseNormalized(code);
      if (!c) throw new Error("codice non valido: " + code);
      c.fromFile = true;
      Object.assign(c, extra);
      this.rally.push(c);
      return c;
    }

    parseToken(tok) {
      tok = maiuscole(tok);
      // chiamata del palleggiatore: K1, K1#, K13A
      const k = /^([*a]?)(K[0-9A-Z])([#+!\-\/=]?)([1-9]?)([A-D]?)$/i.exec(tok);
      if (k && this.calls.has(k[2].toUpperCase())) {
        return [{ ...emptyCode(), call: true, team: k[1] || null, skill: "E", combo: k[2].toUpperCase(), eval: k[3] || "",
          start: k[4] || "", sub: k[5] || "" }];
      }
      const parts = tok.split(".");
      const first = this.parseCode(parts[0], null);
      if (parts.length === 1) return [first];
      // codice composto: 5SQ1.3-5 → battuta + ricezione;  a5Q.2# → attacco + muro
      const secSkill = { S: "R", A: "B" }[first.skill] || "D";
      const second = this.parseCode(parts[1], { team: other(first.team), skill: secSkill, type: first.type, compound: true });
      // zone condivise: l'arrivo del primo è la zona del secondo e viceversa
      if (first.skill === "S") {
        if (second.end && !first.end) first.end = second.end;
        if (first.end && !second.end) second.end = first.end;
        if (first.start && !second.start) second.start = first.start;
        if (first.sub && !second.sub) second.sub = first.sub;
        if (second.sub && !first.sub) first.sub = second.sub;
      }
      // attacco + muro: il muro sta nella zona a rete di fronte alla partenza dell'attacco (4→2, 3→3, 2→4,
      // 9→4, 8→3, 7→2: 98,5% dei muri nei .dvw dell'utente); attacco + difesa: stesse zone dell'attacco
      if (first.skill === "A" && second.skill === "B") {
        if (!second.end && MURO_DI_FRONTE[first.start]) second.end = MURO_DI_FRONTE[first.start];
        if (!second.players && first.players) second.players = first.players;
      }
      if (first.skill === "A" && second.skill === "D" && !second.start && !second.end) {
        second.start = first.start; second.end = first.end; if (!second.sub) second.sub = first.sub;
      }
      // valutazioni complementari dalla tabella "Codici composti"; se le scrivi tutte e due restano le tue
      const row = first.skill === "S" ? 2 : second.skill === "B" ? 0 : 1;
      if (second._evalGiven && first._evalGiven) { /* le ha scritte lo scoutman */ }
      else if (second._evalGiven) first.eval = this.composti.firstFromSecond(row, second.eval) || first.eval;
      else if (first._evalGiven) second.eval = this.composti.secondFromFirst(row, first.eval) || this.o.default.eval;
      else { second.eval = this.o.default.eval; first.eval = this.composti.firstFromSecond(row, second.eval) || first.eval; }
      return [first, second];
    }

    parseCode(s, ctx) {
      // [a|*]? numero? (combinazione | fondamentale? tipo?) valutazione? zone... caratteri personali
      const c = emptyCode();
      let i = 0;
      if (s[i] === "a" || s[i] === "*") { c.team = s[i]; i++; } else c.team = ctx?.team || "*";
      const num = /^\d{1,2}/.exec(s.slice(i));
      if (num) { c.player = parseInt(num[0], 10); i += num[0].length; }
      const rest = s.slice(i);
      const two = rest.slice(0, 2).toUpperCase();
      if (!ctx?.compound && two.length === 2 && this.combo.has(two) && !(SKILLS.includes(two[0]) && TYPES.includes(two[1]) && !/[0-9]/.test(two[1]))) {
        const cb = this.combo.get(two);
        c.skill = "A"; c.combo = two; c.type = cb.tipo || ""; c.start = cb.zona ? String(cb.zona) : "";
        i += 2;
      } else {
        if (SKILLS.includes(s[i])) { c.skill = s[i]; i++; } else c.skill = ctx?.skill || this.o.default.skill;
        if (TYPES.includes(s[i])) { c.type = s[i]; i++; }
      }
      if (EVALS.includes(s[i])) { c.eval = s[i]; c._evalGiven = true; i++; }
      // zone: S/A: partenza + arrivo (+ sottozona); R (composto): zona di ricezione = arrivo; B: zona del muro.
      // "~" tiene il posto di un campo che non scrivi (es. a11V6=~~H2: niente arrivo né sottozona, poi l'esteso)
      const z = /^([1-9~])?([1-9~])?([A-D~])?/.exec(s.slice(i));
      if (z && z[0]) {
        i += z[0].length;
        const v = (x) => (x && x !== "~" ? x : "");
        const a = v(z[1]), b = v(z[2]);
        if (c.skill === "S" || (c.skill === "A" && !c.combo)) { c.start = a; c.end = b; }
        else if (c.skill === "A" && c.combo) { if (a) c.end = a; if (b) c.sub = b; }   // con la combinazione la partenza è già nota
        else if (c.skill === "R" || c.skill === "D" || c.skill === "F" || c.skill === "E" || c.skill === "B") {
          // una cifra sola è la zona di ARRIVO (manuale p. 58: il muro nelle zone a rete 4 3 2, la ricezione
          // dove si riceve). Nei .dvw di DV4 muro, difesa, alzata e free ball non hanno mai la sola partenza.
          if (b) { c.start = a; c.end = b; } else c.end = a;
        }
        if (v(z[3])) c.sub = z[3];
      }
      // valutazione dopo la zona (10S1=, 10S15#): se non è già scritta prima
      if (!c._evalGiven && EVALS.includes(s[i])) { c.eval = s[i]; c._evalGiven = true; i++; }
      // codice esteso (manuale 4.1.3): tipo esteso, giocatori (a muro o ricettori), speciale; poi i caratteri personali
      const x = /^([A-Z~])?([0-9~])?([A-Z~])?/.exec(s.slice(i));
      if (x && x[0] && (x[1] || x[2])) {
        i += x[0].length;
        if (x[1] && x[1] !== "~") c.ext = x[1];
        if (x[2] && x[2] !== "~") c.players = x[2];
        if (x[3] && x[3] !== "~") c.special = x[3];
      }
      if (i < s.length) c.custom = s.slice(i);
      if (!c.type && ctx?.type && "RBD".includes(c.skill)) c.type = ctx.type;
      if (!c.eval && !ctx?.compound) c.eval = this.o.default.eval;
      if (c.player === null && ctx?.compound) c.player = null;
      return c;
    }

    // ------------------------------------------------------------ fine azione
    puntoA(winner) {
      if (!this.inSet) throw new Error("il set non è iniziato: inserisci le formazioni");
      this.history.push(this.snapshot());
      const server = this.serving;
      const codes = this.completaAzione(this.rally, server);
      const loser = other(winner);
      const esito = winner === server ? "p" : "s";
      const decides = (c) => (c.team === winner && c.eval === "#" && WIN_CODE[c.skill]) ||
        (c.team === loser && (c.eval === "=" || (c.eval === "/" && "AB".includes(c.skill))));
      const winnerHas = codes.some((c) => c.team === winner && c.eval === "#" && WIN_CODE[c.skill]);
      const loserHas = codes.some((c) => c.team === loser && (c.eval === "=" || (c.eval === "/" && "AB".includes(c.skill))));
      // DV4 completa sempre l'azione: codice vincente di chi fa punto e codice perdente dell'altra squadra
      const lastT = [...codes].reverse().find((c) => c.time !== null && c.time !== undefined)?.time ?? null;   // DV4: tempo dell'ultimo codice
      if (!winnerHas) codes.push({ ...emptyCode(), unassigned: true, team: winner, type: "H", eval: "#", time: lastT });
      if (!loserHas) codes.push({ ...emptyCode(), unassigned: true, team: loser, type: "H", eval: "=", time: lastT });
      // solo il PRIMO codice decisivo di chi vince e il primo di chi perde (gli errori successivi restano senza segno)
      const marked = { [winner]: false, [loser]: false };
      // codici aggiunti dal programma (alzata, difese, $$&) senza orario: quello del codice vicino (l'alzata quello
      // dell'attacco che segue, gli altri quello del codice prima), così ogni riga tiene l'orario in cui è nata
      for (let k = 0; k < codes.length; k++) {
        if (codes[k].clock) continue;
        const dopo = codes.slice(k + 1).find((c) => c.clock), prima = codes.slice(0, k).reverse().find((c) => c.clock);
        const v = codes[k].skill === "E" ? (dopo || prima) : (prima || dopo);
        if (v) codes[k] = { ...codes[k], clock: v.clock };
      }
      for (const c of codes) {
        let isDecisive = false;
        if (c.unassigned) isDecisive = true;
        else if (decides(c) && !marked[c.team]) { isDecisive = true; marked[c.team] = true; }
        this.pushRow(toString(c), { f1: isDecisive ? esito : "", f2: c.skill === "A" ? c.fase : "", coords: c.coords,
          time: c.time ?? null, clock: c.clock, meta: { player: c.player, team: c.team, skill: c.skill } });
      }
      this.rally = [];
      this.score[winner]++;
      this.pushRow(`${winner}p${pad2(this.score["*"])}:${pad2(this.score.a)}`, { time: this.videoTime() });
      const target = this.set >= 5 ? this.o.punteggio[1] : this.o.punteggio[0];
      const setOver = this.score[winner] >= target && this.score[winner] - this.score[loser] >= 2;
      if (winner !== server && !setOver) {
        // cambio palla: chi conquista il servizio ruota in senso orario
        const L = this.lineup[winner];
        this.lineup[winner] = [...L.slice(1), L[0]];
        this.serving = winner;
        this.pushRow(`${winner}z${this.setterPos(winner)}`, { time: this.videoTime() });
      }
      if (setOver) this.fineSet(winner);
      return codes;
    }
    annullaPunto() {
      if (!this.history.length) return false;
      this.restore(this.history.pop());
      return true;
    }

    completaAzione(rally, server) {
      // assegna squadra e giocatore alle chiamate (palleggiatore in campo), tipi ereditati, alzata collegata all'attacco
      const codes = [];
      for (let i = 0; i < rally.length; i++) {
        const c = { ...rally[i] };
        if (c.call) {
          const recv = rally.slice(0, i).reverse().find((x) => x.skill === "R" || x.skill === "D");
          const team = c.team || (recv ? recv.team : other(server));
          c.team = team; c.player = this.setter[team]; c.call = false;
          // se c'è già un'alzata di quella squadra nell'azione, la chiamata va lì
          const e = codes.find((x) => x.skill === "E" && x.team === team && !x.combo);
          if (e) { e.combo = c.combo; if (c.eval) e.eval = c.eval; continue; }
          if (!c.eval) c.eval = this.o.default.eval;
          // l'alzata va dopo la ricezione / difesa
          const pos = recv ? codes.lastIndexOf(codes.filter((x) => x.skill === recv.skill && x.team === recv.team).pop()) + 1 : codes.length;
          codes.splice(pos, 0, c);
          continue;
        }
        codes.push(c);
      }
      // attacco senza colpo o giocatori a muro scritti: valori predefiniti (richiesta dell'utente 2026-11-23:
      // di serie colpo H e 2 giocatori a muro, modificabili nelle impostazioni; vuoto = non si scrive niente)
      for (const a of codes) {
        if (a.skill !== "A" || a.fromFile) continue;
        if (!a.ext && this.o.colpoDef) a.ext = this.o.colpoDef;
        if (!a.players && this.o.muroDef !== undefined && this.o.muroDef !== "") a.players = String(this.o.muroDef);
      }
      // alzata automatica (come DV4): prima di ogni attacco digitato, se manca, l'alzata del palleggiatore
      // in campo di quella squadra; tipo e attaccante servito dall'attacco; la chiamata si aggiunge modificandola
      if (this.o.alzataAuto !== false) {
        for (let i = 0; i < codes.length; i++) {
          const a = codes[i];
          if (a.skill !== "A" || a.fromFile || a.unassigned) continue;
          if (SENZA_ALZATA.has(a.combo)) continue;      // PR (rigore): mai un'alzata prima, 67 su 67 nei file di DV4
          const prev = codes[i - 1];
          if (prev && prev.skill === "E" && prev.team === a.team) continue;
          const st = this.setter[a.team];
          if (st === null || st === undefined || a.player === st) continue;     // attacca il palleggiatore: niente alzata
          codes.splice(i, 0, { ...emptyCode(), team: a.team, player: st, skill: "E", eval: this.o.default.eval, auto: true,
            // mezzo secondo prima dell'attacco: se c'è il tempo esatto del video (a.tv) si arrotonda da lì,
            // se no (solo secondi interi) un secondo prima
            time: a.time === null || a.time === undefined ? a.time
              : alzataDa(a, this.o.alzataAnticipo) });
          i++;
        }
      }
      /* base sull'attacco del centrale (richiesta dell'utente 2026-11-09, regola del Post-scout): primo attacco
       * dopo ricezione # + ! −, alzata senza chiamata, combinazione del primo tempo → la base compatibile più
       * usata nelle partite dell'utente (X1 → K1 70 su 76, X7 → K7 34/34, X2 → K2 16/17, XC → KC 76/78,
       * XD → KC 19/27). Solo se la chiamata c'è nella stagione. */
      if (this.o.baseCentro) {
        for (let i = 1; i < codes.length - 1; i++) {
          const e = codes[i], a = codes[i + 1], r = codes[i - 1];
          if (e.skill !== "E" || e.combo || e.fromFile || a.skill !== "A" || a.team !== e.team) continue;
          if (r.skill !== "R" || r.team !== e.team || !"#+!-".includes(r.eval || "_")) continue;
          const tab = this.o.basiPrimoTempo;  // tabella delle Preferenze (Post-scout → Regole dello scout)
          const k = tab ? (tab[a.combo] || [])[0] : BASE_PRIMO_TEMPO[a.combo];
          if (k && this.calls.has(k)) { e.combo = k; e.baseAuto = true; }
        }
      }
      /* arrivo della battuta da chi riceve (richiesta dell'utente 2026-11-09: "5S5.13+ mi devi dare 5-6 se il 13 è
       * in 6"): solo se la battuta ha la zona di partenza e non l'arrivo, e c'è il ricevitore. Zona = la più
       * frequente per posto in rotazione del ricevitore e rotazione della sua squadra (libero = posto del
       * centrale di seconda linea), misurata su 12 partite dell'utente: giusta al primo colpo 67% (una partita
       * lasciata fuori alla volta); "zona = posto" sarebbe 35%, perché in ricezione chi è in prima linea riceve
       * dietro (P2-P4 → zona 5). Sottozona e coordinate restano da mettere. */
      if (this.o.arrivoDaRicevitore) {
        for (let i = 0; i < codes.length; i++) {
          const s = codes[i];
          if (s.skill !== "S" || s.fromFile || !s.start || s.end) continue;
          const r = codes.slice(i + 1).find((x) => x.skill === "R");
          if (!r || r.team === s.team || r.unassigned || !r.player) continue;
          const z = this.arrivoDaRicevitore(r.team, r.player);
          if (!z) continue;
          s.end = z; s.arrivoAuto = true;
          if (!r.end) r.end = z;
          if (!r.start) r.start = s.start;
        }
      }
      /* difese e muro automatici dopo l'attacco (richiesta dell'utente), se non li hai già scritti tu:
       *  - A− e A+ (+ è anche l'attacco senza segno): difesa degli avversari, valutazione dalla tabella dei
       *    codici composti (A− → D+, A+ → D−), stesse zone dell'attacco, giocatore 00 (dal vivo non si sa chi
       *    ha difeso: lo ricava la finestra di modifica quando metti la direzione);
       *  - A!: muro ! del giocatore a rete di fronte alla partenza dell'attacco + copertura ! della squadra
       *    che attacca, giocatore 00;
       *  - A#, A=, A/: niente (punto diretto o errore in difesa li scrive lo scoutman). */
      if (this.o.difesaAuto !== false || this.o.muroAuto !== false) {
        const nuovo = (a, extra) => ({ ...emptyCode(), type: a.type || "", time: a.time, tv: a.tv, auto: true, player: 0, ...extra });
        const batte = (codes.find((c) => c.skill === "S") || {}).team || this.serving;
        for (let i = 0; i < codes.length; i++) {
          const a = codes[i];
          if (a.skill !== "A" || a.fromFile || a.unassigned || a.auto) continue;
          const dopo = codes[i + 1], avv = other(a.team);
          if ((a.eval === "-" || a.eval === "+") && this.o.difesaAuto !== false) {
            if (dopo && (dopo.skill === "D" || dopo.skill === "B")) continue;
            // se l'attacco ha già la zona di arrivo si sa chi difende; se no 00, lo mette la modifica
            const chi = a.end && this.o.difensoreZona !== false ? this.difensoreDi(avv, a.end, batte) : 0;
            codes.splice(i + 1, 0, nuovo(a, { team: avv, skill: "D", eval: this.composti.secondFromFirst(1, a.eval) || "+",
              start: a.start || "", end: a.end || "", sub: a.sub || "", player: chi || 0 }));
          } else if (a.eval === "!" && this.o.muroAuto !== false) {
            let k = i + 1;
            if (!(dopo && dopo.skill === "B")) {
              const pos = MURO_DI_FRONTE[a.start];
              // a muro chi sta davanti in quella zona per specializzazione (schiacciatore 4, centrale 3, opposto o palleggiatore 2)
              const n = pos ? (this.o.difensoreZona !== false ? this.difensoreDi(avv, pos, batte) : this.lineup[avv][Number(pos) - 1]) : undefined;
              codes.splice(k, 0, nuovo(a, { team: avv, skill: "B", eval: "!", end: pos || "", player: n ?? 0 }));
            }
            k++;
            const poi = codes[k];
            if (!(poi && poi.skill === "D" && poi.team === a.team))
              codes.splice(k, 0, nuovo(a, { team: a.team, skill: "D", eval: "!" }));
          }
        }
      }
      /* tempi ricavati da battuta, attacco e free ball (impostazione "tempiDerivati"): il video serve solo
       * per S, A e F; gli altri li prendono da lì, così non conta quando li hai scritti:
       *  ricezione = battuta; muro e difesa = l'ultimo attacco (o free ball) prima; alzata = l'attacco
       *  subito dopo meno l'anticipo dell'alzata. */
      if (this.o.tempiDerivati) {
        const ha = (c) => c && c.time !== null && c.time !== undefined;
        let ultS = null, ultColpo = null;
        for (let i = 0; i < codes.length; i++) {
          const c = codes[i];
          if (c.unassigned) continue;
          if (c.skill === "S") ultS = c;
          else if (c.skill === "A" || c.skill === "F") ultColpo = c;
          else if (c.skill === "R" && ha(ultS)) c.time = ultS.time;
          else if ((c.skill === "B" || c.skill === "D") && ha(ultColpo)) c.time = ultColpo.time;
          else if (c.skill === "E") {
            const a = codes.slice(i + 1).find((x) => x.skill === "A" || x.skill === "F" || x.skill === "E");
            if (a && a.skill === "A" && a.team === c.team && ha(a))
              c.time = alzataDa(a, this.o.alzataAnticipo);
          }
        }
      }
      let lastS = null, lastA = null, firstRecvAttack = true;
      const recvTeam = other(server);
      codes.forEach((c, i) => {
        if (c.unassigned) return;
        if (c.skill === "S") lastS = c;
        if (c.skill === "R" && lastS && !c.type) c.type = lastS.type;
        if ((c.skill === "B" || c.skill === "D") && lastA && !c.type) c.type = lastA.type;
        if (c.skill === "E" && !c.fromFile) {
          const nxt = codes[i + 1] && codes[i + 1].skill === "A" && codes[i + 1].team === c.team ? codes[i + 1] : null;
          if (nxt) {
            if (!c.type) c.type = nxt.type;
            if (!c.target && nxt.combo && this.combo.has(nxt.combo)) c.target = this.combo.get(nxt.combo).attaccante.replace("-", "");
          }
          if (!c.type) c.type = this.o.default.type;
        }
        if (c.skill === "A") {
          // r = primo attacco dell'azione, fatto da chi riceve; p = attacco di chi batte; s = gli altri di chi riceve
          c.fase = c.team === server ? "p" : (firstRecvAttack ? "r" : "s");
          firstRecvAttack = false;
          lastA = c;
        }
        if (!c.type) c.type = this.o.default.type;
        if (c.player === null || c.player === undefined) c.player = c.team === server && c.skill === "S" ? this.lineup[c.team][0] : 0;
      });
      return codes;
    }

    // ------------------------------------------------------------ comandi
    /* nuovoPalleggiatore: se esce il palleggiatore, chi lo diventa (DV4 lo chiede: nel doppio cambio
     * non è chi entra). Se non indicato, è chi entra. */
    cambio(team, out, inn, nuovoPalleggiatore) {
      const L = this.lineup[team], i = L.indexOf(Number(out));
      if (i < 0) throw new Error(`il ${out} non è in campo`);
      L[i] = Number(inn);
      this.subs[team]++;
      this.pushRow(`${team}c${pad2(out)}:${pad2(inn)}`, { time: this.videoTime() });
      // nuovoPalleggiatore === null: lo si dirà dopo (doppio cambio: esce il palleggiatore, poi entra il nuovo)
      if (this.setter[team] === Number(out)) {
        if (nuovoPalleggiatore === null) this.setter[team] = Number(inn);   // in attesa della riga P: per DV4 è chi entra
        else this.palleggiatore(team, nuovoPalleggiatore ?? inn);
      }
    }
    /* rotazione a mano (correzione dello scoutman): verso +1 = come al cambio palla, -1 = indietro */
    ruota(team, verso = 1) {
      const L = this.lineup[team];
      if (!this.inSet || !L || L.length < 6) return;
      this.lineup[team] = verso > 0 ? [...L.slice(1), L[0]] : [L[5], ...L.slice(0, 5)];
      this.pushRow(`${team}z${this.setterPos(team)}`, { time: this.videoTime() });
    }
    commento(text) { this.pushRow(">" + text.replace(/;/g, ","), { time: this.videoTime() }); }
    palleggiatore(team, n) {
      // DV4 scrive il nuovo palleggiatore e subito la sua posizione (riga z): 89 casi su 92 nei file reali
      this.setter[team] = Number(n);
      this.pushRow(`${team}P${n}`, { time: this.videoTime() });
      this.pushRow(`${team}z${this.setterPos(team)}`, { time: this.videoTime() });
    }
    timeout(team) {
      this.timeouts[team]++;
      this.pushRow(`${team}T`, { time: this.videoTime() });
    }
    fineSet(winner) {
      this.setsWon[winner]++;
      this.inSet = false;
      this.lastSetScore = { ...this.score };
      this.pushRow(`**${this.set}set`, { set: this.set + 1, noPlayers: true, noVideo: true });
      if (this.setsWon[winner] >= this.o.setVinti) this.finished = true;
      this.set++;            // anche a partita decisa (amichevoli: si gioca il set in più)
    }
    /* anteprima del testo digitato, senza toccare lo stato: [{testo, codici:[stringhe normalizzate], avvisi:[...]}] */
    anteprima(text) {
      const out = [];
      for (const tok of text.trim().split(/\s+/).filter(Boolean)) {
        try {
          const cs = this.parseToken(tok).map((c) => {
            const x = { ...c };
            if (x.call) return { testo: `${x.combo} (chiamata)`, c: x };
            if (!x.type && x.skill === "R" && this.rally.length) x.type = "";
            return { testo: toString({ ...x, type: x.type || this.o.default.type, player: x.player ?? 0 }), c: x };
          });
          const avvisi = [];
          for (const { c } of cs) {
            if (c.call || c.player === null || c.player === undefined) continue;
            const t = c.team, rosa = (this.o.squadre?.[t]?.giocatori || []).map((g) => g.numero);
            if (rosa.length && !rosa.includes(c.player)) avvisi.push(`${t === "*" ? "casa" : "ospite"} ${c.player}: non è in elenco`);
            else if (this.inSet && !this.inCampo(t, c.player) && !this.liberi(t).includes(c.player)) avvisi.push(`${c.player} non è in campo`);
          }
          out.push({ token: tok, codici: cs.map((x) => x.testo), avvisi });
        } catch (e) { out.push({ token: tok, codici: [], avvisi: [String(e.message || e)] }); }
      }
      return out;
    }

    /* riprende una partita da righe già scritte (anche da DV4): ricostruisce set, punteggio, formazioni,
     * palleggiatori, servizio e conteggi del set in corso */
    riprendi(righe) {
      this.rows = righe.map((f) => ({ code: f[0], f: [...f, ...new Array(Math.max(0, 26 - f.length)).fill("")].slice(0, 26) }));
      this.history = []; this.rally = [];
      this.setsWon = { "*": 0, a: 0 }; this.score = { "*": 0, a: 0 }; this.subs = { "*": 0, a: 0 }; this.timeouts = { "*": 0, a: 0 };
      let lastScore = null, set = 1, inSet = false, serving = null, setStartIdx = 0;
      this.rows.forEach((r, i) => {
        const c = r.code;
        const s = parseInt(r.f[8], 10);
        let m;
        if (/>LUp$/.test(c)) { if (!inSet) { setStartIdx = i; this.score = { "*": 0, a: 0 }; this.subs = { "*": 0, a: 0 }; this.timeouts = { "*": 0, a: 0 }; serving = null; } inSet = true; if (s) set = s; }
        if ((m = /^([*a])P(\d+)/.exec(c))) this.setter[m[1]] = parseInt(m[2], 10);
        if ((m = /^([*a])p(\d+):(\d+)/.exec(c))) { this.score = { "*": +m[2], a: +m[3] }; serving = m[1]; lastScore = this.score; }
        if ((m = /^([*a])\d\dS/.exec(c)) && serving === null) serving = m[1];
        if ((m = /^([*a])c\d/.exec(c))) this.subs[m[1]]++;
        if ((m = /^([*a])T$/.exec(c))) this.timeouts[m[1]]++;
        if ((m = /^\*\*(\d+)set/.exec(c))) {
          if (lastScore) this.setsWon[lastScore["*"] > lastScore.a ? "*" : "a"]++;
          inSet = false; set = parseInt(m[1], 10) + 1; lastScore = null;
        }
        if (r.f[14] !== "" && r.f[14] !== undefined && !/^\*\*/.test(c)) {
          this.lineup = { "*": r.f.slice(14, 20).map(Number), a: r.f.slice(20, 26).map(Number) };
        }
        if (r.f[9] !== "" || r.f[10] !== "") this.posShown = { "*": r.f[9] === "" ? this.posShown["*"] : Number(r.f[9]), a: r.f[10] === "" ? this.posShown.a : Number(r.f[10]) };
      });
      this.set = set; this.inSet = inSet; this.serving = serving;
      this.finished = this.setsWon["*"] >= this.o.setVinti || this.setsWon.a >= this.o.setVinti;
      return this;
    }
    /* formazioni di partenza di un set già giocato (per riproporle al set successivo) */
    formazioneSet(set) {
      const r = this.rows.find((x) => x.code[1] === "P" && /LUp$/.test(x.code) && Number(x.f[8]) === set);
      if (!r) return null;
      const setters = {};
      this.rows.filter((x) => /LUp$/.test(x.code) && x.code.includes("P") && Number(x.f[8]) === set)
        .forEach((x) => { setters[x.code[0]] = parseInt(x.code.slice(2), 10); });
      return { lineup: { "*": r.f.slice(14, 20).map(Number), a: r.f.slice(20, 26).map(Number) }, setters };
    }

    battitore() {
      // numero in zona 1 della squadra al servizio (per precompilare "6S")
      return this.serving ? this.lineup[this.serving][0] : null;
    }
  }

  /* Come in DV4 il codice si scrive in maiuscolo: 14s.20- vale 14S.20- (battuta + ricezione), x5 vale X5.
   * Resta minuscola solo la "a" iniziale, che indica la squadra ospite (gli avversari). */
  function maiuscole(tok) { return tok.replace(/^(a?)(.*)$/s, (m, a, resto) => a + resto.toUpperCase()); }

  // ---------------------------------------------------------------- tabella codici composti
  function parseComposti(lines) {
    // 3 righe (Attacco/Muro, Attacco/Difesa, Battuta/Ricezione), 6 colonne larghe 3 caratteri:
    // colonna = valutazione del primo (= / - ! + #), contenuto = valutazioni del secondo che la producono
    const def = ["   #  +  !  -  =  ", "      +#    -  =  ", "   /  #+ !  -  =  "];
    const L = (lines && lines.length >= 3 ? lines : def).slice(0, 3).map((l) => l.padEnd(18));
    const table = L.map((l) => COLS_COMPOSTI.map((_, j) => l.slice(j * 3, j * 3 + 3).trim()));
    return {
      firstFromSecond(row, ev) { const j = table[row].findIndex((cell) => cell.includes(ev)); return j >= 0 ? COLS_COMPOSTI[j] : ""; },
      secondFromFirst(row, ev) { const j = COLS_COMPOSTI.indexOf(ev); return j >= 0 ? (table[row][j] || "")[0] || "" : ""; },
      table,
    };
  }

  /* ---------------------------------------------------------------- zone dalle coordinate DV4 (RRCC)
   * Ricavate da 3.248 battute e attacchi dei .dvw reali: metà avversaria (righe 50-90) a griglia 3x3 da 3 m:
   * vicino a rete 2-3-4, in mezzo 9-8-7, in fondo 1-6-5 (colonne da sinistra a destra); sottozone A/B a sinistra,
   * D/C a destra, B/C verso la rete. Partenza della battuta lungo la linea di fondo: 5 7 6 9 1. Partenza
   * dell'attacco: prima linea 4 3 2, seconda linea 7 8 9. */
  /* Griglia delle zone nelle coordinate di DV4 (RRCC, rete alla riga 50, campo 10..90).
   * I confini sono misurati sui .dvw veri (576 arrivi e 259 battute di DV4, vedi CLAUDE.md):
   * colonne ≤36 sinistra, 37..63 centro, ≥64 destra; righe ≤63 sotto rete, 64..76 in mezzo, ≥77 in fondo.
   * Le sottozone si dividono a metà di ogni zona, con i confini presi dai dati (righe 58/70/83,
   * colonne 24/51/77): così SpikeLabs dà la stessa zona che darebbe DataVolley. */
  const C1 = 36, C2 = 63;
  const SUB_R = [58, 70, 83], SUB_C = [24, 51, 77];
  function rc(code) { const s = String(code || ""); return /^\d{4}$/.test(s) ? [parseInt(s.slice(0, 2), 10), parseInt(s.slice(2), 10)] : null; }
  function zonaArrivo(code) {
    const p = rc(code); if (!p) return { zona: "", sub: "" };
    const [r, c] = p;
    const col = c <= C1 ? 0 : c <= C2 ? 1 : 2;
    if (r < 50) {
      /* la palla torna nel campo di chi ha colpito (murata, toccata): stessa griglia a 9 zone
       * ma specchiata, e anche le lettere A/B/C/D si specchiano — verificato su 321 arrivi veri
       * di DV4: zona 97,5%, sottozona 88,6%. A/B stanno sempre a destra di chi subisce. */
      const b = r >= 38 ? 0 : r >= 24 ? 1 : 2;
      const zn = [[4, 3, 2], [7, 8, 9], [5, 6, 1]][b][col];
      const vicinoN = r > 100 - SUB_R[b], destra = c > 100 - SUB_C[2 - col];
      return { zona: String(zn), sub: destra ? (vicinoN ? "B" : "A") : (vicinoN ? "C" : "D") };
    }
    const band = r <= 63 ? 0 : r <= 76 ? 1 : 2;
    const zona = [[2, 3, 4], [9, 8, 7], [1, 6, 5]][band][col];
    const vicino = r < SUB_R[band], sinistra = c < SUB_C[col];
    return { zona: String(zona), sub: sinistra ? (vicino ? "B" : "A") : (vicino ? "C" : "D") };
  }
  function zonaPartenza(skill, code) {
    const p = rc(code); if (!p) return "";
    const [r, c] = p;
    // battuta: DV4 ricava solo 5, 6 e 1 dal punto; 7 e 9 le scrive a mano lo scoutman
    if (skill === "S") return c <= C1 ? "5" : c <= C2 ? "6" : "1";
    const col = c <= C1 ? 0 : c <= C2 ? 1 : 2;
    return r >= 42 ? String([4, 3, 2][col]) : String([7, 8, 9][col]);
  }

  /* ----------------------------------------------------------------- dal numero di zona al punto
   * Serve per i .dvw rilevati senza direzioni (nei file dell'utente sono la maggior parte):
   * dalla zona scritta nel codice si ricava il punto al centro della zona (o della sottozona),
   * così l'editor può disegnare lo stesso la direzione. Confini come sopra. */
  const COLX = [10, 10 + 80 / 3, 10 + 160 / 3, 90];
  const RIGA = [50, 50 + 40 / 3, 50 + 80 / 3, 90];          // metà avversaria, dalla rete al fondo
  const cod = (r, c) => String(Math.round(r)).padStart(2, "0") + String(Math.round(c)).padStart(2, "0");
  const dentro = (a, b, q) => a + (b - a) * q;
  function puntoPartenza(skill, zona) {
    const z = String(zona || "");
    if (!z) return "";
    if (skill === "S") { const c = { 5: 23, 7: 32, 6: 50, 9: 66, 1: 77 }[z]; return c ? cod(7, c) : ""; }
    const davanti = ["4", "3", "2"].indexOf(z), dietro = ["7", "8", "9"].indexOf(z);
    const col = davanti >= 0 ? davanti : dietro;
    if (col < 0) return "";
    return cod(davanti >= 0 ? 48 : 41, (COLX[col] + COLX[col + 1]) / 2);
  }
  function puntoArrivo(zona, sub) {
    const z = String(zona || "");
    let band = -1, col = -1;
    [[2, 3, 4], [9, 8, 7], [1, 6, 5]].forEach((riga, b) => riga.forEach((n, c) => { if (String(n) === z) { band = b; col = c; } }));
    if (band < 0) return "";
    // senza sottozona = centro della zona ("BC".includes("") è vero: va escluso il vuoto)
    const s = /^[ABCD]$/.test(String(sub || "").toUpperCase()) ? String(sub).toUpperCase() : "";
    const qr = s && "BC".includes(s) ? 0.25 : s && "AD".includes(s) ? 0.75 : 0.5;
    const qc = s && "AB".includes(s) ? 0.25 : s && "CD".includes(s) ? 0.75 : 0.5;
    return cod(dentro(RIGA[band], RIGA[band + 1], qr), dentro(COLX[col], COLX[col + 1], qc));
  }

  const api = { Partita, difensore, liberoInUso, maiuscole, toString, parseNormalized, parseComposti, emptyCode, zonaArrivo, zonaPartenza, puntoPartenza, puntoArrivo };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  root.ScoutEngine = api;
})(typeof globalThis !== "undefined" ? globalThis : this);
