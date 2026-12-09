// Arrivo della battuta dal ricevitore e base sul primo tempo (richieste dell'utente 2026-11-09).
const { Partita, toString } = require("../web/scout-engine.js");
const combos = [{ codice: "X1", zona: 3, tipo: "Q", attaccante: "C" }, { codice: "X5", zona: 4, tipo: "T", attaccante: "F" },
  { codice: "XC", zona: 3, tipo: "Q", attaccante: "C" }];
const calls = [{ codice: "K1" }, { codice: "KC" }, { codice: "K7" }];
const squadre = { "*": { giocatori: [6, 2, 3, 4, 5, 8, 9].map((n) => ({ numero: n, libero: n === 9 })) }, a: { giocatori: [1, 2, 3, 4, 5, 6].map((n) => ({ numero: n })) } };
function nuova(o = {}) {
  const p = new Partita({ combinazioni: combos, chiamate: calls, squadre, alzataAuto: true, arrivoDaRicevitore: true, baseCentro: true, ...o });
  p.clock = () => "20.00.00";
  p.iniziaSet({ "*": [6, 2, 3, 4, 5, 8], a: [1, 2, 3, 4, 5, 6] }, { "*": 3, a: 3 }, "a");
  return p;
}
const casi = [
  // il 6 in P1, palleggiatore in P3 → zona 1
  ["a5S5.6+", "a", ["a05SH-~~~51", "*06RH+~~~51"]],
  // il libero (9) al posto del centrale di seconda linea (P5) → zona 6
  ["a5S5.9+", "a", ["a05SH-~~~56", "*09RH+~~~56"]],
  // senza zona di partenza: niente arrivo
  ["a5S.6+", "a", ["a05SH-", "*06RH+"]],
  // arrivo scritto: resta il suo
  ["a5S57.6+", "a", ["a05SH-~~~57", "*06RH+~~~57"]],
  // primo tempo dopo ricezione + → K1 sull'alzata automatica
  ["a5S5.6+ 4X1#", "*", ["a05SH-~~~51", "*06RH+~~~51", "*03EQ+K1C", "*04AQ#X1~3"]],
  // XC dopo ricezione − → KC; dopo ricezione / niente
  ["a5S5.6- 4XC#", "*", ["a05SH+~~~51", "*06RH-~~~51", "*03EQ+KCC", "*04AQ#XC~3"]],
  ["a5S5.6/ 4X1#", "*", ["a05SH/~~~51", "*06RH/~~~51", "*03EQ+~~C", "*04AQ#X1~3"]],
  // attacco laterale: niente base
  ["a5S5.6+ 2X5#", "*", ["a05SH-~~~51", "*06RH+~~~51", "*03ET+~~F", "*02AT#X5~4"]],
];
let ok = 0;
for (const [testo, vince, atteso] of casi) {
  const p = nuova();
  p.aggiungi(testo);
  const noi = p.puntoA(vince).filter((c) => !c.unassigned).map(toString);
  const giusto = JSON.stringify(noi) === JSON.stringify(atteso);
  if (giusto) ok++;
  console.log(giusto ? "OK " : "NO ", testo, "\n     noi:", noi.join(" "), giusto ? "" : "\n     att: " + atteso.join(" "));
}
console.log(`${ok}/${casi.length}`);
process.exit(ok === casi.length ? 0 : 1);
