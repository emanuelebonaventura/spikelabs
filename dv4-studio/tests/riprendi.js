// Riprendere una partita a metà: dopo ogni punto lo stato ricostruito dalle sole righe del file (Partita.riprendi) deve
// essere quello del motore che ha giocato fin lì. uso: node tests/riprendi.js [file.dvw ...] (senza file: riferimento)
const { Partita } = require("../web/scout-engine.js");
const { rigioca, riferimento } = require("./replay.js");
const files = process.argv.length > 2 ? process.argv.slice(2) : riferimento();
if (!files.length) { console.log("SALTATO: partite di riferimento non presenti su questo PC"); process.exit(0); }
// fra un set e l'altro chi batte lo decide la finestra delle formazioni: si confronta solo a set in corso
const stato = (P) => ({ set: P.set, inSet: P.inSet, punteggio: P.score, setVinti: P.setsWon, batte: P.inSet ? P.serving : "", palleggiatori: P.setter,
  campo: P.lineup, cambi: P.subs, timeout: P.timeouts, finita: P.finished });
let punti = 0, errori = 0;
for (const file of files) rigioca(file, (P) => {
  punti++;
  const a = stato(P), b = stato(new Partita(P.o).riprendi(P.rows.map((r) => r.f)));
  for (const k of Object.keys(a)) if (JSON.stringify(a[k]) !== JSON.stringify(b[k])) {
    if (errori++ < 5) console.log(`${file.split(/[\\/]/).pop()} riga ${P.rows.length}, ${k}: motore ${JSON.stringify(a[k])}, ripresa ${JSON.stringify(b[k])}`);
  }
});
console.log(`riprendi: ${files.length} partite, ${punti} riprese, ${errori} stati diversi`);
if (errori) process.exit(1);
