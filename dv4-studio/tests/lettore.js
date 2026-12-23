/* Lettore dei montaggi (web/lettore.js) con un video finto e un orologio simulato: caricamenti e salti finiscono in
 * ritardo come nel browser. Un caso per ogni guasto visto nell'anteprima, più i comandi. */
const assert = require("assert");
const fs = require("fs");
const path = require("path");
const { LettoreMontaggio } = require("../web/lettore.js");

/* orologio: le cose in attesa partono in ordine di tempo con passa(ms) */
class Orologio {
  constructor() { this.t = 0; this.coda = []; this.n = 0; this.ogni = []; }
  poi(fn, ms) { this.coda.push({ t: this.t + ms, n: this.n++, fn }); }
  passa(ms) {
    const fine = this.t + ms;
    for (;;) {
      this.coda.sort((a, b) => a.t - b.t || a.n - b.n);
      const x = this.coda[0], passo = Math.min(fine, x ? Math.max(x.t, this.t) : fine, this.t + 10);
      this.ogni.forEach((fn) => fn(passo - this.t));
      this.t = passo;
      if (x && x.t <= this.t) { this.coda.shift(); x.fn(); continue; }
      if (this.t >= fine) return;
    }
  }
}
/* <video>: src azzera e ricarica, currentTime cerca; contano solo l'ultimo caricamento e l'ultimo salto */
class Video {
  constructor(o, durate) {
    Object.assign(this, { o, durate, h: {}, paused: true, ended: false, seeking: false, readyState: 0, duration: NaN, _t: 0, _src: "", giro: 0, carica: 80, salto: 40, salti: 0 });
    o.ogni.push((ms) => {
      if (this.paused || this.seeking || this.readyState < 2) return;
      this._t += ms / 1000;
      if (this._t >= this.duration) { this._t = this.duration; this.ended = this.paused = true; this.manda("pause"); this.manda("ended"); }
    });
  }
  addEventListener(ev, fn) { (this.h[ev] = this.h[ev] || []).push(fn); }
  manda(ev) { (this.h[ev] || []).forEach((fn) => fn()); }
  get src() { return this._src; }
  set src(v) {
    const g = ++this.giro;
    Object.assign(this, { _src: v, readyState: 0, duration: NaN, _t: 0, paused: true, ended: false, seeking: false });
    this.o.poi(() => {
      if (g !== this.giro) return;
      if (!(v in this.durate)) return this.manda("error");
      this.duration = this.durate[v]; this.readyState = 4; this.manda("loadedmetadata");
    }, this.carica);
  }
  get currentTime() { return this._t; }
  set currentTime(t) {
    const g = ++this.giro;
    this.salti++; this.seeking = true; this.ended = false; this._t = Math.min(t, this.duration);
    this.o.poi(() => { if (g === this.giro) { this.seeking = false; this.manda("seeked"); } }, this.salto);
  }
  play() { if (this.paused) { this.paused = false; this.o.poi(() => this.manda("play"), 1); } return Promise.resolve(); }
  pause() { if (!this.paused) { this.paused = true; this.o.poi(() => this.manda("pause"), 1); } }
}
const clip = (i, url, inizio, durata = 7, dentro = true) => ({ tipo: "clip", chiave: `${url}|${inizio}`, i, url, inizio, fine: inizio + durata, durata, dentro });
const cartello = (url, fondo, b = null, durata = 3) => ({ tipo: "cartello", chiave: `cartello ${b}`, b, url, fondo, durata, dentro: true });
function banco(pezzi) {
  const o = new Orologio(), v = new Video(o, { A: 8000, B: 7000, corto: 50 }), errori = [];
  const L = new LettoreMontaggio(v, { ora: () => o.t, poi: (f, ms) => o.poi(f, ms), fotogramma: (f) => o.poi(f, 16), onErrore: (m) => errori.push(m) });
  L.aggiorna(pezzi);
  return { o, v, L, errori };
}
const dentro = ({ v, L }) => assert.ok(v.src === L.pezzo.url && v.currentTime >= L.pezzo.inizio && v.currentTime < L.pezzo.fine + 0.05, `video ${v.src} ${v.currentTime}, spezzone ${L.pezzo.chiave}`);
const TRE = () => [clip(0, "A", 100), clip(1, "A", 673), clip(2, "B", 1113), clip(3, "B", 1500)];

const prove = {
  "montaggio intero: cartelli, spezzoni, cambio di partita, fine e ripartenza"() {
    const b = banco([cartello("A", 101), clip(0, "A", 100), clip(1, "A", 673, 7, false), clip(2, "B", 1113), cartello("B", 1501, 1), clip(3, "B", 1500)]), { o, v, L } = b;
    assert.strictEqual(L.totale, 27);
    const visti = []; let ultimo;
    L.onStato = () => { if (L.pezzo && L.pezzo.chiave !== ultimo) visti.push(ultimo = L.pezzo.chiave); };
    L.play(); o.passa(1500);
    assert.ok(L.inCartello && v.paused && v.currentTime === 101);
    o.passa(3000); dentro(b); assert.ok(!v.paused);
    o.passa(27000);
    assert.deepStrictEqual(visti, ["cartello null", "A|100", "B|1113", "cartello 1", "B|1500"]);
    assert.ok(L.finito && !L.corsa && v.paused && Math.abs(v.currentTime - 1507) < 0.05);
    L.play(); assert.strictEqual(L.k, 0);
  },
  "frecce durante il cartello: il cartello si chiude e non si torna al primo spezzone"() {
    const b = banco([cartello("A", 101), ...TRE()]), { o, L } = b;
    L.play(); o.passa(1200); L.prossimo(); o.passa(300); L.prossimo(); o.passa(4000);
    assert.strictEqual(L.pezzo.chiave, "A|673"); assert.ok(L.corsa); dentro(b);
  },
  "frecce veloci al cambio di partita: si vede l'ultimo spezzone chiesto e la riproduzione continua"() {
    for (const attesa of [0, 10, 50, 85, 100, 130]) {
      const b = banco(TRE()), { o, v, L } = b;
      L.vai(1, { corsa: true }); o.passa(2000);
      L.prossimo(); o.passa(attesa); L.prossimo(); o.passa(500);
      assert.strictEqual(L.pezzo.chiave, "B|1500", `attesa ${attesa}`); dentro(b); assert.ok(!v.paused, `fermo con attesa ${attesa}`);
      L.precedente(); L.precedente(); L.precedente(); o.passa(500);
      assert.strictEqual(L.pezzo.chiave, "A|100"); dentro(b); assert.ok(!v.paused);
    }
  },
  "pausa durante un caricamento: resta fermo nel punto chiesto"() {
    const b = banco(TRE()), { o, v, L } = b;
    L.vai(0, { corsa: true }); o.passa(1000); L.vai(2); L.pausa(); o.passa(1000);
    dentro(b); assert.ok(v.paused && !L.corsa);
    L.play(); o.passa(500); assert.ok(!v.paused);
  },
  "barra: ogni punto è dentro il montaggio, anche trascinando"() {
    const b = banco([cartello("A", 101), ...TRE()]), { o, v, L } = b;
    L.play(); o.passa(4000);
    for (let t = 0; t <= 31; t += 0.7) {
      L.cerca(t); o.passa(5);
      assert.ok(Math.abs(L.tempo() - Math.min(t, 30.95)) < 0.05, `chiesto ${t}, dato ${L.tempo()}`);
    }
    L.cerca(20); o.passa(300); assert.strictEqual(L.pezzo.chiave, "B|1113"); dentro(b); assert.ok(!v.paused);
    L.cerca(1.5); o.passa(900); assert.ok(L.inCartello); o.passa(1500); assert.strictEqual(L.pezzo.chiave, "A|100");
  },
  "filtri cambiati in riproduzione: lo spezzone corrente continua senza salti, o si ferma se non c'è più"() {
    const b = banco(TRE()), { o, v, L } = b;
    L.vai(1, { corsa: true }); o.passa(2000);
    const t = v.currentTime, salti = v.salti;
    L.aggiorna([clip(0, "A", 50), clip(1, "A", 100), clip(2, "A", 673), clip(3, "B", 1500)]);
    assert.ok(L.k === 2 && v.currentTime === t && v.salti === salti && L.corsa);
    o.passa(6000); assert.strictEqual(L.pezzo.chiave, "B|1500"); dentro(b);
    L.aggiorna([clip(0, "A", 50)]);
    assert.ok(!L.pezzo && !L.corsa && v.paused);
  },
  "partita intera: niente passaggio automatico, poi si torna allo spezzone"() {
    const b = banco([cartello("A", 101), ...TRE()]), { o, v, L } = b;
    L.play(); o.passa(500); L.partita(); o.passa(20000);
    assert.ok(L.pezzo.chiave === "A|100" && v.currentTime > 110 && !v.paused);
    L.cerca(5000); o.passa(200); assert.ok(L.pronto && Math.abs(v.currentTime - 5000) < 1);
    L.ricomincia(); o.passa(500); assert.strictEqual(L.modo, "montaggio"); dentro(b);
  },
  "spezzone non spuntato: si guarda, poi si passa al primo spuntato"() {
    const b = banco([clip(0, "A", 100), clip(1, "A", 673, 7, false), clip(2, "B", 1113)]), { o, L } = b;
    assert.strictEqual(L.totale, 14);
    L.vai(1, { corsa: true }); o.passa(3000); dentro(b); assert.strictEqual(L.tempo(), 7);
    o.passa(5000); assert.strictEqual(L.pezzo.chiave, "B|1113");
  },
  "video assente, illeggibile o più corto del timecode: messaggio, poi si continua"() {
    const b = banco([clip(0, "", 5), clip(1, "rotto", 5), clip(2, "corto", 90), clip(3, "A", 100), clip(4, "corto", 45)]), { o, v, L, errori } = b;
    for (const k of [0, 1, 2]) { L.vai(k, { corsa: true }); o.passa(500); assert.ok(!L.corsa && L.errore && !L.pronto && v.paused); }
    assert.strictEqual(errori.length, 3);
    L.prossimo(); L.play(); o.passa(500); assert.ok(!L.errore); dentro(b);
    o.passa(7000); assert.strictEqual(L.pezzo.chiave, "corto|45"); o.passa(6000); assert.ok(L.finito);      // il video finisce prima dello spezzone
  },
  "tasti multimediali: pausa e ripresa da fuori seguite dal lettore"() {
    const b = banco([cartello("A", 101), ...TRE()]), { o, v, L } = b;
    L.vai(1, { corsa: true }); o.passa(1000);
    v.pause(); o.passa(50); assert.ok(!L.corsa);
    v.play(); o.passa(50); assert.ok(L.corsa && !v.paused);
    L.cerca(1); o.passa(200); v.play(); o.passa(100); assert.ok(L.inCartello && v.paused && L.corsa);
  },
  "solo il lettore muove il video dell'anteprima"() {
    const s = fs.readFileSync(path.join(__dirname, "../web/montaggi.js"), "utf8");
    assert.deepStrictEqual(s.match(/\bvideo\.(src\s*=|currentTime\s*=[^=]|play\(|pause\(|load\()/g), null);
  },
};
for (const [nome, fn] of Object.entries(prove)) {
  try { fn(); } catch (e) { console.error(`KO  ${nome}\n${e.stack}`); process.exitCode = 1; }
}
if (!process.exitCode) console.log(`OK  lettore (${Object.keys(prove).length} casi)`);
