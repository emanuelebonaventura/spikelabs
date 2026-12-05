// Orario dei codici (campo 7): ogni codice tiene l'orario in cui è stato scritto, i codici aggiunti dal programma
// prendono quello del codice vicino (alzata = attacco che segue), la riga del punto l'orario del punto.
// È l'orologio interno usato da «Allinea da qui · orario dei codici» per un video collegato dopo.
const { Partita } = require("../web/scout-engine.js");
const P = new Partita({ combinazioni: [{ codice: "X5", zona: 4, tipo: "T", attaccante: "F" }] });
P.clock = () => "20.00.00";
P.iniziaSet({ "*": [14, 2, 17, 7, 4, 15], a: [1, 8, 7, 6, 4, 5] }, { "*": 14, a: 1 }, "*");
const add = (txt, ora) => { for (const tok of txt.split(" ")) for (const c of P.parseToken(tok)) { c.clock = ora; P.rally.push(c); } };
add("17SH-", "20.01.00"); add("a8R#", "20.01.00"); add("a4X5-", "20.01.04"); add("17X5#", "20.01.08");
P.clock = () => "20.01.15";
P.puntoA("*");
const righe = P.rows.slice(4).map((r) => `${r.code.slice(0, 8)} ${r.f[7]}`);
console.log(righe.join("\n"));
const ora = (re) => P.rows.find((r) => re.test(r.code)).f[7];
const attesi = [[/^\*17S/, "20.01.00"], [/^a08R/, "20.01.00"], [/^a\d\dE/, "20.01.04"], [/^a04A/, "20.01.04"],
  [/^\*\d\dD/, "20.01.04"], [/^\*\d\dE/, "20.01.08"], [/^\*17A/, "20.01.08"], [/^\*p01/, "20.01.15"]];
let ok = 0;
for (const [re, v] of attesi) { const o = ora(re); if (o === v) ok++; else console.log("SBAGLIATO", re, o, "atteso", v); }
console.log(`${ok}/${attesi.length} orari giusti`);
process.exit(ok === attesi.length ? 0 : 1);
