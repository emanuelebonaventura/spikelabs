// Rigioca un .dvw reale nel motore e confronta le righe prodotte con quelle scritte da DV4.
// uso: node tests/replay.js file.dvw [...]
const fs = require("fs");
const { Partita, parseNormalized } = require("../web/scout-engine.js");
function sections(text) {
  const out = {}; let cur = null;
  for (const l of text.split(/\r?\n/)) {
    if (/^\[3.*\]$/.test(l)) { cur = l.slice(1, -1); out[cur] = []; } else if (cur) out[cur].push(l);
  }
  return out;
}
let pendingAmp = null;
let tot = { righe: 0, diff: 0 };
for (const file of process.argv.slice(2)) {
  const S = sections(fs.readFileSync(file, "latin1"));
  const combos = (S["3ATTACKCOMBINATION"] || []).map((l) => l.split(";")).filter((f) => f[0]).map((f) => ({ codice: f[0], zona: f[1], tipo: f[3], attaccante: f[8] || "-" }));
  const calls = (S["3SETTERCALL"] || []).map((l) => l.split(";")).filter((f) => f[0]).map((f) => ({ codice: f[0] }));
  const rows = S["3SCOUT"].filter((l) => l.trim()).map((l) => l.split(";"));
  const P = new Partita({ combinazioni: combos, chiamate: calls });
  let cur = null;
  P.clock = () => cur[7];
  P.videoTime = () => (cur && cur[12] !== "" ? Number(cur[12]) : null);
  const expected = [];
  let i = 0, diffs = [], pendingLineup = null;
  while (i < rows.length) {
    const f = rows[i], code = f[0];
    cur = f;
    if (/>LUp$/.test(code)) {
      // 4 righe: *P, *z, aP, az → formazioni dai campi giocatori
      const grp = rows.slice(i, i + 4);
      const first = rows.slice(i + 4).find((r) => /^[*a]\d\dS/.test(r[0]));
      const lineup = { "*": grp[0].slice(14, 20).map(Number), a: grp[0].slice(20, 26).map(Number) };
      const setters = { "*": parseInt(grp[0][0].slice(2), 10), a: parseInt(grp[2][0].slice(2), 10) };
      const before = P.rows.length;
      if (P.inSet === false && P.set !== Number(f[8])) P.set = Number(f[8]);
      P.iniziaSet(lineup, setters, first ? first[0][0] : "*");
      grp.forEach((r) => expected.push(r));
      i += 4; continue;
    }
    if (/^[*a]p\d+:\d+/.test(code)) {
      const winner = code[0];
      // le righe di codice dell'azione sono già nel rally; le $$& sono automatiche
      const before = P.rows.length;
      P.puntoA(winner);
      // righe attese: codici dell'azione + $$& + punto (+ z)
      i++;
      const engineRotated = /^[*a]z\d$/.test(P.rows[P.rows.length - 1].code) || /^\*\*\d+set/.test(P.rows[P.rows.length - 1].code) && /^[*a]z\d$/.test(P.rows[P.rows.length - 2]?.code || "");
      if (rows[i] && /^[*a]z\d$/.test(rows[i][0]) && engineRotated) { expected.push(f); expected.push(rows[i]); i++; } else expected.push(f);
      if (rows[i] && /^\*\*\d+set/.test(rows[i][0])) { expected.push(rows[i]); i++; }
      continue;
    }
    if (/^[*a]c\d+:\d+/.test(code)) {
      const [o, n] = code.slice(2).split(":");
      let j = i + 1;
      while (rows[j] && /^[*a]c\d+:\d+/.test(rows[j][0]) && rows[j][0][0] === code[0]) j++;
      const pRow = rows[j] && /^[*a]P\d+$/.test(rows[j][0]) && rows[j][0][0] === code[0] ? parseInt(rows[j][0].slice(2), 10) : undefined;
      const nxt = pRow === undefined ? undefined : (j === i + 1 ? pRow : null);
      cur = f; P.cambio(code[0], parseInt(o, 10), parseInt(n, 10), nxt); expected.push(f); i++;
      if (nxt !== undefined && P.rows[P.rows.length - 2]?.code[1] === "P") { expected.push(rows[i]); i++; if (rows[i] && /^[*a]z\d$/.test(rows[i][0])) { expected.push(rows[i]); i++; } }
      continue;
    }
    if (/^[*a]P\d+$/.test(code)) {
      P.palleggiatore(code[0], parseInt(code.slice(2), 10)); expected.push(f); i++;
      if (rows[i] && /^[*a]z\d$/.test(rows[i][0]) && rows[i][0][0] === code[0]) { expected.push(rows[i]); i++; } else P.rows.pop();
      continue;
    }
    if (code.startsWith(">")) { P.commento(code.slice(1)); expected.push(f); i++; continue; }
    if (/^[*a]T$/.test(code)) { P.timeout(code[0]); expected.push(f); i++; continue; }
    if (/^\*\*\d+set/.test(code)) { i++; continue; }        // fine set: il motore la scrive da solo
    if (/^[*a]z\d$/.test(code)) {                          // rotazione a mano
      const want = Number(code.slice(2)), team = code[0];
      const nowPos = P.setterPos(team);
      if (nowPos === want) { expected.push(f); i++; continue; }   // già ruotata dal cambio palla (la riga z è dopo un time-out)
      P.ruota(team, want === (nowPos === 1 ? 6 : nowPos - 1) ? 1 : -1); expected.push(f); i++; continue;
    }
    if (/\$\$&/.test(code)) {                                 // automatica: la aspettiamo nel posto in cui la mette DV
      const pr = P.rally;                                     // inserita a fine azione: la mettiamo tra le attese
      pendingAmp = f; i++; 
      expected.push(f); continue;
    }
    const c = P.aggiungiNormalizzato(code, { time: f[12] !== "" ? Number(f[12]) : null });
    expected.push(f);
    i++;
  }
  // confronto riga per riga (ordine dei codici di un'azione + automatiche)
  const got = P.rows;
  const n = Math.min(got.length, expected.length);
  for (let k = 0; k < n; k++) {
    const g = got[k].f, e = expected[k];
    const fields = [0, 1, 2, 8, 9, 10, ...Array.from({ length: 12 }, (_, j) => 14 + j)];
    const norm = (x) => String(x ?? "").replace(/^([*a]P)0(\d)$/, "$1$2");
    const bad = fields.filter((j) => norm(g[j]).replace(/^0+(?=\d)/, "") !== norm(e[j]).replace(/^0+(?=\d)/, ""));
    if (bad.length) diffs.push({ k, bad, got: g.slice(0, 11).join(";") + " | " + g.slice(14, 26).join(","), exp: e.slice(0, 11).join(";") + " | " + e.slice(14, 26).join(",") });
  }
  tot.righe += expected.length; tot.diff += diffs.length;
  console.log(`${file.split(/[\/]/).pop()}: righe attese ${expected.length}, prodotte ${got.length}, diverse ${diffs.length}`);
  for (const d of diffs.filter((d) => d.k > 3).slice(0, 2)) console.log(`  #${d.k} campi ${d.bad}\n    noi: ${d.got}\n    dv4: ${d.exp}`);
}
console.log(`TOTALE: ${tot.diff} righe diverse su ${tot.righe}`);
