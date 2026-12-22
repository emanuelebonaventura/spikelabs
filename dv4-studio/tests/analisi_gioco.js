// Conti dei fogli Cambio palla, Palleggiatore e Andamento (web/analisi-gioco.js) su scambi scritti a mano.
const G = require("../web/analisi-gioco.js");
let ok = 0, tot = 0;
const prova = (nome, avuto, atteso) => {
  tot++;
  const giusto = JSON.stringify(avuto) === JSON.stringify(atteso);
  if (giusto) ok++;
  console.log(giusto ? "OK " : "NO ", nome, giusto ? "" : `\n     avuto: ${JSON.stringify(avuto)}\n     atteso: ${JSON.stringify(atteso)}`);
};
let riga = 0;
/* scambio: [squadra+fondamentale+valutazione, …], vincitore; battono sempre gli ospiti (a) */
function scambio(tocchi, vince, extra = {}) {
  const L = tocchi.map((c) => ({ squadra: c[0], fondamentale: c[1], valutazione: c[2] || "", vinto: vince ? vince === c[0] : null, punteggio: "7-9",
    squadraNome: c[0] === "*" ? "Casa" : "Ospiti", avversario: c[0] === "*" ? "Ospiti" : "Casa", rotazione: c[0] === "*" ? "3" : "5", rotazione_avv: c[0] === "*" ? "5" : "3",
    path: "p", set: 1, riga: ++riga, ...extra }));
  L.forEach((a, i) => { a._sc = L; a._i = i; });
  return L;
}
const S = [
  scambio(["aS-", "*R#", "*E+", "*A#"], "*"),              // cambio palla al primo attacco
  scambio(["aS-", "*R#", "*A-", "aD+", "aA#"], "a"),       // rigiocata, punto loro
  scambio(["aS+", "*R/", "aA#"], "a"),                     // ricezione tornata di là: il primo attacco non è di chi riceve
  scambio(["aS="], "*"),                                   // battuta sbagliata: nessun tocco di chi riceve
  scambio(["aS-", "*R+"], null),                           // vincitore non scritto: fuori dai conti
].flat();
const sc = G.scambi(S);
prova("scambi con vincitore", sc.length, 4);
prova("vinti da chi riceve", sc.map((x) => x.vinto), [true, false, false, true]);
prova("primo attacco di chi riceve", sc.map((x) => (x.primo ? x.primo.valutazione : null)), ["#", "-", null, null]);
const e = sc[3].riceve;
prova("battuta sbagliata: riga di chi riceve", [e.squadra, e.squadraNome, e.avversario, e.rotazione, e.punti], ["*", "Casa", "Ospiti", "3", 7]);

prova("margine senza casi", G.margine(0, 0), null);
prova("margine 50 su 100", Math.round(G.margine(50, 100) * 1000) / 1000, 0.081);
prova("margine mai zero", G.margine(10, 10) > 0.1, true);

// scelte del palleggiatore: A A B nella rotazione 3, C nella 2, poi A di nuovo nella 3 in un altro set
let r = 0;
const att = (g, rot, set, v = "+") => ({ path: "p", squadra: "*", set, riga: ++r, rotazione: rot, palleggiatore: "1", fase_att: "ricezione", giocatore: g, valutazione: v });
const X = G.scelte([att("A", "3", 1, "#"), att("A", "3", 1), att("C", "2", 1), att("B", "3", 1), att("A", "3", 2)].reverse());
prova("scelta prima nella stessa rotazione", X.map((x) => (x.primaRot ? x.primaRot.giocatore : null)), [null, "A", null, "A", null]);
prova("attacco prima nel set", X.map((x) => (x.prima ? x.prima.giocatore : null)), [null, "A", "A", "C", null]);
const rip = G.ripetizione(X.filter((x) => x.primaRot), X, (a) => a.giocatore);
// rotazione 3: A A B A → dopo una A restano 2 A su 3 scelte
prova("ripetizione reale e attesa", [rip.n, rip.uguali, rip.reale, Math.round(rip.attesa * 1000)], [2, 1, 0.5, 667]);

const A = (v, n) => Array.from({ length: n }, () => ({ fondamentale: "A", valutazione: v }));
prova("eff attacco", G.media([...A("#", 5), ...A("=", 1), ...A("/", 1), ...A("-", 3)], "eff").m, 0.3);
prova("valutazione mancante", G.punteggio({ fondamentale: "A", valutazione: "" }, "eff"), 0);
prova("tendenza: pochi casi", G.tendenza(A("#", 9), A("=", 30), "pf").segno, "");
prova("tendenza: calo netto", G.tendenza([...A("#", 60), ...A("-", 40)], [...A("#", 5), ...A("-", 25)], "pf").segno, "giu");
prova("tendenza: entro l'oscillazione", G.tendenza([...A("#", 20), ...A("-", 20)], [...A("#", 6), ...A("-", 8)], "pf").segno, "pari");
console.log(`${ok}/${tot}`);
process.exit(ok === tot ? 0 : 1);
