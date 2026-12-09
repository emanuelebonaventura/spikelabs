// Esempi del manuale DV4 (cap. 13.3-13.5): testo digitato → codici normalizzati dopo il fine azione.
const { Partita } = require("../web/scout-engine.js");
const combos = [{ codice: "X5", zona: 4, tipo: "T", attaccante: "F" }, { codice: "C1", zona: 3, tipo: "Q", attaccante: "C" }, { codice: "C2", zona: 2, tipo: "Q", attaccante: "C" },
  { codice: "G4", zona: 4, tipo: "H", attaccante: "F" }, { codice: "W4", zona: 4, tipo: "T", attaccante: "F" },
  { codice: "W2", zona: 2, tipo: "T", attaccante: "B" }, { codice: "X5", zona: 4, tipo: "T", attaccante: "F" },
  { codice: "PR", zona: 3, tipo: "O" }];
const calls = [{ codice: "K1" }, { codice: "K7" }];
function nuova(auto = false, difese = false, squadre) {
  const p = new Partita({ combinazioni: combos, chiamate: calls, alzataAuto: auto, difesaAuto: difese, muroAuto: difese, squadre });
  p.clock = () => "20.00.00";
  p.iniziaSet({ "*": [6, 2, 3, 4, 5, 8], a: [1, 2, 3, 4, 5, 6] }, { "*": 3, a: 3 }, "a");
  return p;
}
const casi = [
  ["8R# 2+ 14#", "*", ["*08RH#", "*02AH+", "*14AH#"]],
  ["a1SQ.8# 2Q a6- 14T#", "*", ["a01SQ-", "*08RQ#", "*02AQ+", "a06AH-", "*14AT#"]],
  ["a6SQ.3=", "a", ["a06SQ#", "*03RQ="]],
  ["a4S.8/ a6#", "a", ["a04SH/", "*08RH/", "a06AH#"]],
  ["a4S.6 2Q- a5Q.2#", "*", ["a04SH-", "*06RH+", "*02AQ-", "a05AQ/", "*02BQ#"]],
  ["a1SQ1.8#6 2C1+5 a6G4-1 14W4#5", "*", ["a01SQ-~~~16", "*08RQ#~~~16", "*02AQ+C1~35", "a06AH-G4~41", "*14AT#W4~45"]],
  // il manuale scrive "*02BQ#"; nei .dvw veri DV4 mette la zona del muro (772 su 775): di fronte a C2 (zona 2) c'è la 4
  ["a5S5.6+5 K1 2C1-5 a5C2.2#", "*", ["a05SH-~~~55", "*06RH+~~~55", "*03EQ+K1C", "*02AQ-C1~35", "a05AQ/C2~2", "*02BQ#~~~~4"]],
];
// alzata automatica: il palleggiatore in campo di chi attacca (casa 3, ospite 3), tipo e attaccante dalla combinazione
casi.push(["a5S5.6+5 2C1-5 a4X5#", "a", ["a05SH-~~~55", "*06RH+~~~55", "*03EQ+~~C", "*02AQ-C1~35", "a03ET+~~F", "a04AT#X5~4"], true]);
// PR (rigore): niente alzata automatica, nemmeno con l'opzione accesa (l'utente 2026-10-18; DV4 67 PR su 67 senza alzata)
casi.push(["a5S5.6+5 2PR# ", "*", ["a05SH-~~~55", "*06RH+~~~55", "*02AO#PR~3"], true]);
// difese e muro automatici (richiesta dell'utente): A− → difesa + degli avversari, A+ (anche senza segno) →
// difesa −, A! → muro ! di chi sta a rete di fronte (attacco da 4 → posto 2 avversario) + copertura ! della
// stessa squadra; A# niente. Senza zona di arrivo il difensore è 00 (lo mette la modifica con la direzione);
// con la zona si sa: sistema a specializzazioni (ospite con il palleggiatore 3 in P3, ruoli dalla posizione:
// dietro 1 schiacciatore, 6 opposto, 5 centrale; nessun libero → la zona 5 la prende il centrale, il 5).
casi.push(["a5S5.6+5 2X5-5", "*", ["a05SH-~~~55", "*06RH+~~~55", "*02AT-X5~45", "a05DT+~~~45"], false, true]);
casi.push(["a5S5.6+5 2X5", "*", ["a05SH-~~~55", "*06RH+~~~55", "*02AT+X5~4", "a00DT-~~~4"], false, true]);
// a muro in posto 2 va l'opposto o il palleggiatore di prima linea: qui il palleggiatore, il 3
casi.push(["a5S5.6+5 2X5!", "*", ["a05SH-~~~55", "*06RH+~~~55", "*02AT!X5~4", "a03BT!~~~~2", "*00DT!"], false, true]);
casi.push(["a5S5.6+5 2X5#", "*", ["a05SH-~~~55", "*06RH+~~~55", "*02AT#X5~4"], false, true]);
casi.push(["a5S5.6+5 2X5-.3D+", "*", ["a05SH-~~~55", "*06RH+~~~55", "*02AT-X5~4", "a03DT+~~~4"], false, true]);
casi.push(["a5S5.6+5 2X5-.3+", "*", ["a05SH-~~~55", "*06RH+~~~55", "*02AT-X5~4", "a03BT+~~~~2"], false, true]);  // composto senza D = muro: niente difesa automatica
// con il libero nella rosa (il 9): la zona 5 la prende lui, la 6 lo schiacciatore di seconda linea (il 1)
const conLibero = { a: { giocatori: [{ numero: 9, libero: true }] } };
casi.push(["a5S5.6+5 2X5-5", "*", ["a05SH-~~~55", "*06RH+~~~55", "*02AT-X5~45", "a09DT+~~~45"], false, true, conLibero]);
casi.push(["a5S5.6+5 2X5-6", "*", ["a05SH-~~~55", "*06RH+~~~55", "*02AT-X5~46", "a01DT+~~~46"], false, true, conLibero]);
let ok = 0;
for (const [txt, win, exp, auto, difese, squadre] of casi) {
  const p = nuova(auto, difese, squadre);
  p.aggiungi(txt);
  const codes = p.puntoA(win).filter((c) => !c.unassigned);
  const { toString } = require("../web/scout-engine.js");
  const got = codes.map(toString);
  const pass = JSON.stringify(got) === JSON.stringify(exp);
  ok += pass;
  console.log(`${pass ? "OK " : "NO "} ${txt}\n     noi: ${got.join(" ")}${pass ? "" : "\n     att: " + exp.join(" ")}`);
}
console.log(`${ok}/${casi.length} esempi giusti`);
process.exit(ok === casi.length ? 0 : 1);
