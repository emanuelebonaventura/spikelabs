"use strict";
/* Lettore dei montaggi: l'unico codice che muove il video dell'anteprima (/montaggi).
 *
 * Il montaggio è una sequenza di pezzi:
 *   {tipo: "clip", chiave, i, url, inizio, fine, durata, dentro}          dentro = spezzone spuntato
 *   {tipo: "cartello", chiave, b, url, fondo, durata, dentro: true}       fondo = secondo del video usato come sfondo
 * Uno spezzone non spuntato si può guardare (clic sulla riga) ma non conta nella barra e nel passaggio automatico.
 *
 * Regole:
 *   - `corsa` è quello che ha chiesto l'utente (riproduzione o pausa); il video la segue, non il contrario;
 *   - `meta` è l'unica destinazione in attesa: un salto nuovo la sostituisce, quindi un caricamento finito in ritardo
 *     porta sempre all'ultimo punto chiesto;
 *   - fuori dallo spezzone si va solo con partita(), e si rientra con ricomincia().
 * Nessun accesso alla pagina: gli avvisi arrivano con onStato / onTempo / onErrore (prove in tests/lettore.js). */
class LettoreMontaggio {
  constructor(video, opz = {}) {
    this.video = video;
    this.onStato = opz.onStato || (() => {});
    this.onTempo = opz.onTempo || (() => {});
    this.onErrore = opz.onErrore || (() => {});
    this.ora = opz.ora || (() => performance.now());
    this.poi = opz.poi || ((fn, ms) => setTimeout(fn, ms));
    this.fotogramma = opz.fotogramma || ((fn) => requestAnimationFrame(fn));
    this.pezzi = []; this.inizi = []; this.totale = 0;
    this.k = -1;                 // pezzo corrente
    this.corsa = false;
    this.modo = "montaggio";     // "partita" = video intero, senza passaggio automatico
    this.meta = null;            // {t, cercato}
    this.pronto = false;         // il video è nel punto chiesto
    this.finito = false;
    this.errore = "";
    this.sorgente = null;
    this.passati = 0; this.da = null;   // cartello: ms già passati, istante di avvio (null = fermo)
    this._batte = false;
    const su = (ev, fn) => video.addEventListener(ev, fn);
    su("loadedmetadata", () => { if (this.meta) this._cerca(); });
    su("seeked", () => this._arrivato());
    su("timeupdate", () => this.batti());
    su("ended", () => { if (this.pronto) { if (this.modo === "partita") this.pausa(); else if (this.corsa) this._avanza(); } });
    su("error", () => { if (this.sorgente) { this.sorgente = null; this._sbaglia("Video della partita non riproducibile"); } });
    // comandi arrivati da fuori (tasti multimediali, cuffie): diventano quelli dell'utente
    su("pause", () => { if (this.corsa && this.pronto && video.paused && !video.ended && !this.inCartello) this.pausa(); });
    su("play", () => { if (!video.paused && (!this.corsa || this.inCartello)) { video.pause(); this.play(); } });
  }
  get pezzo() { return this.pezzi[this.k] || null; }
  get inCartello() { return this.modo === "montaggio" && !!this.pezzo && this.pezzo.tipo === "cartello"; }

  // ---------------------------------------------------------------- sequenza
  /* Sequenza nuova (filtri, spunte, tagli, cartelli): il pezzo corrente resta quello, senza salti, se c'è ancora. */
  aggiorna(pezzi) {
    const ora = this.pezzo;
    this.pezzi = pezzi; this.inizi = []; this.totale = 0;
    for (const p of pezzi) { this.inizi.push(this.totale); if (p.dentro) this.totale += p.durata; }
    if (ora) {
      this.k = pezzi.findIndex((p) => p.chiave === ora.chiave);
      if (this.k < 0) return this.azzera();
    }
    this.onStato();
  }
  /* le chiavi cambiano (file rinominato): il pezzo corrente resta agganciato */
  rinomina(fn) { for (const p of this.pezzi) p.chiave = fn(p.chiave); }
  azzera() {
    this.k = -1; this.corsa = false; this.modo = "montaggio"; this.meta = null; this.pronto = false; this.finito = false; this.errore = "";
    this.passati = 0; this.da = null;
    this.video.pause();
    this.onStato();
  }

  // ---------------------------------------------------------------- comandi
  /* al pezzo k, `dopo` secondi dal suo inizio; corsa: true / false, se manca resta com'è */
  vai(k, { dopo = 0, corsa } = {}) {
    const p = this.pezzi[k];
    if (!p) return false;
    this.k = k; this.modo = "montaggio"; this.finito = false;
    if (corsa !== undefined) this.corsa = corsa;
    this.passati = p.tipo === "cartello" ? dopo * 1000 : 0; this.da = null;
    if (p.tipo === "cartello" || !this.corsa) this.video.pause();
    this._porta(p.url, p.tipo === "cartello" ? p.fondo : p.inizio + dopo);
    this.onStato();
    return true;
  }
  daCapo() { return this.vai(this.pezzi.findIndex((p) => p.dentro), { corsa: true }); }
  play() {
    if (this.modo === "montaggio" && (!this.pezzo || this.finito)) return this.daCapo();
    this.corsa = true;
    if (!this.pronto) { if (!this.meta) return this.modo === "partita" ? this.ricomincia() : this.vai(this.k); }   // dopo un errore si riprova
    else this._corri();
    this.onStato();
    return true;
  }
  pausa() {
    this.corsa = false;
    if (this.da !== null) { this.passati += this.ora() - this.da; this.da = null; }
    this.video.pause();
    this.onStato();
  }
  alterna() { if (this.corsa) { this.pausa(); return true; } return this.play(); }
  /* spezzone spuntato prima / dopo quello corrente, saltando i cartelli */
  prossimo() { return this.vai(this.pezzi.findIndex((p, k) => k > this.k && p.dentro && p.tipo === "clip")); }
  precedente() {
    for (let k = this.k - 1; k >= 0; k--) if (this.pezzi[k].dentro && this.pezzi[k].tipo === "clip") return this.vai(k);
    return false;
  }
  ricomincia() { return this.vai(this.k); }
  /* punto della barra: secondi del montaggio, o del video in partita intera */
  cerca(t) {
    if (this.modo === "partita") {
      if (!this.pezzo) return false;
      this._porta(this.pezzo.url, Math.max(0, Math.min(t, (this.video.duration || t + 1) - 0.5)));
      this.onStato();
      return true;
    }
    t = Math.max(0, Math.min(t, this.totale - 0.05));
    const k = this.pezzi.findIndex((p, j) => p.dentro && t < this.inizi[j] + p.durata);
    return this.vai(k, { dopo: k < 0 ? 0 : t - this.inizi[k] });
  }
  /* video intero della partita dello spezzone corrente, dal punto in cui si è */
  partita() {
    if (this.inCartello) this.vai(this.pezzi.findIndex((p, k) => k > this.k && p.tipo === "clip" && p.dentro));
    if (!this.pezzo) return false;
    this.modo = "partita"; this.finito = false;
    this.onStato();
    return true;
  }

  // ---------------------------------------------------------------- posizione
  /* secondi passati nel pezzo corrente */
  nelPezzo() {
    const p = this.pezzo;
    if (!p) return 0;
    if (p.tipo === "cartello") return Math.min(p.durata, (this.passati + (this.da === null ? 0 : this.ora() - this.da)) / 1000);
    return Math.max(0, Math.min(p.durata, (this.meta ? this.meta.t : this.video.currentTime) - p.inizio));
  }
  /* secondi dall'inizio del montaggio */
  tempo() { return this.pezzo ? this.inizi[this.k] + (this.pezzo.dentro ? this.nelPezzo() : 0) : 0; }

  // ---------------------------------------------------------------- interno
  _porta(url, t) {
    this.pronto = false; this.errore = ""; this.meta = null;
    if (!url) return this._sbaglia("Video della partita non disponibile su questo PC");
    this.meta = { t, cercato: false };
    if (this.sorgente !== url) { this.sorgente = url; this.video.src = url; }        // continua in loadedmetadata
    else if (this.video.readyState >= 1) this._cerca();
  }
  _cerca() {
    if (this.meta.t >= this.video.duration) { this.meta = null; return this._sbaglia("Timecode oltre la fine del video"); }
    this.meta.cercato = true;
    this.video.currentTime = this.meta.t;
  }
  _arrivato() {
    if (!this.meta || !this.meta.cercato || this.video.seeking) return;
    this.meta = null; this.pronto = true;
    if (this.corsa) this._corri();
    this.onStato();
  }
  _corri() {
    if (this.inCartello) {
      if (this.da === null) {
        this.da = this.ora();
        this.poi(() => this.batti(), Math.max(0, this.pezzo.durata * 1000 - this.passati) + 5);     // anche con la finestra nascosta
      }
    } else {
      const r = this.video.play();
      if (r && r.catch) r.catch((e) => { if (e.name === "NotAllowedError") this.pausa(); });
    }
    if (!this._batte) { this._batte = true; this.fotogramma(() => this._giro()); }
  }
  _giro() {
    if (!this.corsa) { this._batte = false; return; }
    this.batti();
    this.fotogramma(() => this._giro());
  }
  /* a ogni fotogramma: passa al pezzo successivo quando quello corrente è finito */
  batti() {
    const p = this.pezzo;
    if (p && this.modo === "montaggio" && this.corsa && this.pronto) {
      const fine = p.tipo === "cartello" ? this.da !== null && this.nelPezzo() >= p.durata : !this.video.seeking && this.video.currentTime >= p.fine;
      if (fine) return this._avanza();
    }
    this.onTempo();
  }
  _avanza() {
    const k = this.pezzi.findIndex((p, j) => j > this.k && p.dentro);
    if (k >= 0) return this.vai(k);
    this.finito = true;
    this.pausa();
  }
  _sbaglia(msg) {
    this.corsa = false; this.meta = null; this.pronto = false; this.errore = msg; this.da = null;
    this.video.pause();
    this.onErrore(msg, this.pezzo);
    this.onStato();
  }
}
if (typeof module !== "undefined") module.exports = { LettoreMontaggio };
