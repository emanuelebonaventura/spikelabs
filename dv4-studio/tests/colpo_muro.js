// Colpo e giocatori a muro predefiniti negli attacchi (richiesta dell'utente 2026-11-23: di serie H e 2).
const { Partita, toString } = require("../web/scout-engine.js");
const combos = [{ codice: "X5", zona: 4, tipo: "T", attaccante: "F" }];
const squadre = { "*": { giocatori: [6, 2, 3, 4, 5, 8].map((n) => ({ numero: n })) }, a: { giocatori: [1, 2, 3, 4, 5, 6].map((n) => ({ numero: n })) } };
function nuova(o) {
  const p = new Partita({ combinazioni: combos, chiamate: [], squadre, alzataAuto: false, difesaAuto: false, muroAuto: false, ...o });
  p.clock = () => "20.00.00";
  p.iniziaSet({ "*": [6, 2, 3, 4, 5, 8], a: [1, 2, 3, 4, 5, 6] }, { "*": 3, a: 3 }, "a");
  return p;
}
const H2 = { colpoDef: "H", muroDef: "2" };
const casi = [
  // attacco senza colpo né muro → H2
  [H2, "a5S.6+ 2X5#", "*", "*02AT#X5~4~~H2"],
  // colpo e muro scritti restano i suoi
  [H2, "a5S.6+ 2X5#~~P1", "*", "*02AT#X5~4~~P1"],
  // attacco senza zone: i campi vuoti restano con ~
  [H2, "a5S.6+ 2A#", "*", "*02AH#~~~~~~H2"],
  // impostazione spenta: niente
  [{ colpoDef: "", muroDef: "" }, "a5S.6+ 2X5#", "*", "*02AT#X5~4"],
  // solo il colpo
  [{ colpoDef: "T", muroDef: "" }, "a5S.6+ 2X5#", "*", "*02AT#X5~4~~T"],
];
let ok = 0;
for (const [o, testo, vince, atteso] of casi) {
  const p = nuova(o);
  p.aggiungi(testo);
  const a = p.puntoA(vince).filter((c) => c.skill === "A").map(toString)[0];
  const giusto = a === atteso;
  if (giusto) ok++;
  console.log(giusto ? "OK " : "NO ", testo, JSON.stringify(o), "\n     noi:", a, giusto ? "" : "\n     att: " + atteso);
}
console.log(`${ok}/${casi.length}`);
process.exit(ok === casi.length ? 0 : 1);
