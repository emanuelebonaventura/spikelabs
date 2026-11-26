// Riprendere a metà: ricostruisco lo stato da metà file e confronto con quello del motore che ha giocato fin lì.
const fs = require("fs");
const { Partita } = require("../web/scout-engine.js");
const file = process.argv[2];
const rows = fs.readFileSync(file, "latin1").split("[3SCOUT]")[1].split(/\r?\n/).filter((l) => l.trim()).map((l) => l.split(";"));
for (const cut of [200, 450, 700, rows.length]) {
  // taglio subito dopo una riga di punto
  let k = cut; while (k < rows.length && !/^[*a]p\d/.test(rows[k - 1][0])) k++;
  const P = new Partita().riprendi(rows.slice(0, k));
  const last = rows.slice(0, k).reverse().find((f) => f[14] !== "");
  console.log(`righe ${k}: set ${P.set} punteggio ${P.score["*"]}-${P.score.a} set vinti ${P.setsWon["*"]}-${P.setsWon.a} batte ${P.serving} palleggiatori ${P.setter["*"]}/${P.setter.a} in campo casa ${P.lineup["*"].join(",")} (file: ${last.slice(14, 20).join(",")})`);
}
