// Righe della bozza di scout dal video (web/bozza-righe.js): punteggio, rotazioni, cambi, valutazioni, attaccanti, correzioni.
// uso: node tests/bozza.js
const assert = require("assert");
const { genera, formazioneErrata } = require("../web/bozza-righe.js");
const squadre = { "*": { nome: "Casa", giocatori: [] }, a: { nome: "Ospite", giocatori: [] } };
const ruoli = {};
for (const z of [1, 2, 3, 4, 5, 6]) for (const k of "rs") ruoli[z + k] = [0.01, 0.4, 0.2, 0.3, 0.05, 0.04];
const form = { "*": [1, 2, 3, 4, 5, 6], a: [11, 12, 13, 14, 15, 16] }, pal = { "*": 1, a: 11 };
/* set 25-0: la casa batte sempre, poi un set 0-25 con cambio palla al primo scambio */
const scambio = (t, batte, vince, azioni = []) => ({ t, batte, vince, sicuro: 1, azioni });
const set1 = Array.from({ length: 25 }, (_, k) => scambio(10 + k * 30, "*", "*", k === 0 ? [{ t: 14.2, sq: "a" }, { t: 18.6, sq: "*" }] : k === 1 ? [{ t: 44, sq: "a" }, { t: 47, sq: "a" }] : []));
const set2 = Array.from({ length: 25 }, (_, k) => scambio(1000 + k * 30, k ? "a" : "*", "a"));
const dati = { set: [
  { ris: [25, 0], form, pal, punti: [], eventi: [{ tipo: "C", sq: "*", casa: 3, ospite: 0, esce: 1, entra: 9 }, { tipo: "T", sq: "a", casa: 5, ospite: 0 }] },
  { ris: [0, 25], form, pal, punti: [], eventi: [] }], scelte: [] };
const o = { risultato: { set: [{ ris: [25, 0], scambi: set1 }, { ris: [0, 25], scambi: set2 }] }, dati, squadre, combinazioni: [], chiamate: [], ruoli, ora: "20.30.00",
  opzioni: { alzataAuto: false, difesaAuto: false, muroAuto: false } };
const r = genera(o), cod = r.righe.map((f) => f[0]);

assert.deepStrictEqual(cod.slice(0, 4), ["*P01>LUp", "*z1>LUp", "aP11>LUp", "az1>LUp"]);
// primo scambio: attacco di chi riceve (difeso), poi punto di chi batte; attaccante = il più probabile, un posto dopo il palleggiatore
assert.deepStrictEqual(cod.slice(4, 8), ["*01SH-", "a00RH+", "a12AH-", "*02AH#"]);
assert(r.righe[4][12] === "10" && r.righe[6][12] === "14" && r.righe[7][12] === "18", "timecode interi, troncati");
assert(cod.includes("*p01:00") && cod.includes("*p25:00") && cod.includes("**1set") && cod.includes("ap00:25") && cod.includes("**2set"));
// due attacchi della stessa squadra di fila: il primo coperto, l'ultimo perdente
assert(cod.includes("a12AH!") && cod.includes("a12AH="));
// scambio senza attacchi: ace se fa punto chi batte, errore se fa punto chi riceve
assert(cod.includes("*01SH#") && cod.includes("a00RH="));
assert.strictEqual(r.scambi[25].n, 1); assert(cod.slice(cod.indexOf("**1set")).includes("*01SH="));
// cambio palla: chi riceve ruota e batte il giocatore passato in zona 1
assert.strictEqual(r.scambi[26].batte, "a"); assert.strictEqual(r.scambi[26].n, 12);
// cambio sul 3-0: dal punto dopo batte chi è entrato (ed è il palleggiatore)
assert(cod.indexOf("*c01:09") > cod.indexOf("*p03:00") && cod.indexOf("*c01:09") < cod.indexOf("*p04:00"));
assert.strictEqual(r.scambi[3].n, 9); assert(cod.indexOf("aT") > cod.indexOf("*p05:00"));
// set a 15 (quinto, amichevoli)
const corto = genera({ ...o, risultato: { set: [{ ris: [15, 0], scambi: set1.slice(0, 15) }] } });
assert(corto.righe.at(-1)[0] === "**1set" && corto.righe.some((f) => f[0] === "*p15:00"));
assert.throws(() => genera({ ...o, risultato: { set: [{ ris: [25, 0], scambi: set1.slice(0, 20) }] } }), /non arriva/);
// correzioni della pagina: altro giocatore, altra squadra, attacco eliminato
const c = genera({ ...o, dati: { ...dati, scelte: [{ t: 14, sq: "a", n: 15 }, { t: 18.6, sq: "*", via: true }] } });
assert.deepStrictEqual(c.righe.slice(4, 7).map((f) => f[0]), ["*01SH-", "a00RH+", "a15AH="]);
assert(c.attacchi[1].via && c.attacchi.length === r.attacchi.length);
assert.strictEqual(genera({ ...o, dati: { ...dati, scelte: [{ t: 14.2, sq: "a", a: "*", n: null }] } }).righe[6][0], "*02AH!");
// formazioni
assert.strictEqual(formazioneErrata(dati.set[0], squadre), null);
assert(/incompleta/.test(formazioneErrata({ form: { "*": [1, 2, 3, 4, 5, 0], a: form.a }, pal }, squadre)));
assert(/ripetuto/.test(formazioneErrata({ form: { "*": [1, 2, 3, 4, 5, 5], a: form.a }, pal }, squadre)));
assert(/palleggiatore/.test(formazioneErrata({ form, pal: { "*": 8, a: 11 } }, squadre)));
console.log("OK bozza.js");
