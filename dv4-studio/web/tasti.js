"use strict";
/* Layout dei tasti: ogni funzione ha il suo tasto (i predefiniti sono quelli di DataVolley 4).
 * Ogni funzione può essere legata a un tasto: i caratteri del codice (= - / + # ! a *) si
 * scrivono nel quadro al posto del tasto premuto (es. con la tastiera IT ' al posto di -),
 * le altre funzioni eseguono un comando. Il layout sta in tasti.json sul PC. */
const Tasti = {
  // tipo "testo": scrive il carattere nel quadro · senza "testo": esegue Tasti.azioni[id]
  FUNZIONI: [
    { g: "Caratteri del codice", id: "val-uguale", et: "Valutazione =  (errore)", testo: "=", def: "ì" },
    { g: "Caratteri del codice", id: "val-meno", et: "Valutazione −", testo: "-", def: "-" },
    { g: "Caratteri del codice", id: "val-slash", et: "Valutazione /", testo: "/", def: "/" },
    { g: "Caratteri del codice", id: "val-piu", et: "Valutazione +", testo: "+", def: "+" },
    { g: "Caratteri del codice", id: "val-punto", et: "Valutazione #  (punto / perfetta)", testo: "#", def: "ù" },
    { g: "Caratteri del codice", id: "val-ex", et: "Valutazione !", testo: "!", def: "!" },
    { g: "Caratteri del codice", id: "pre-osp", et: "Prefisso squadra ospite", testo: "a", def: "à" },
    { g: "Caratteri del codice", id: "pre-casa", et: "Prefisso squadra di casa", testo: "*", def: "ò" },
    { g: "Caratteri del codice", id: "comp-punto", et: "Punto dei codici composti", testo: ".", def: "." },
    { g: "Caratteri del codice", id: "spazio", et: "Separa due codici", testo: " ", def: "Space" },

    // sx / dx = la squadra che in quel momento sta da quel lato del campo (come in DV4)
    { g: "Fine azione", id: "fine-sx", et: "Fine azione a sinistra (punto alla squadra di sinistra)", def: "<" },
    { g: "Fine azione", id: "fine-dx", et: "Fine azione a destra (punto alla squadra di destra)", def: "," },
    { g: "Fine azione", id: "conferma", et: "Conferma i codici scritti", def: "Enter" },
    { g: "Fine azione", id: "annulla", et: "Annulla l'ultimo fine azione", def: "Ctrl+z" },

    { g: "Rotazione", id: "rot-sx+", et: "Rotazione squadra di sinistra avanti", def: "" },
    { g: "Rotazione", id: "rot-sx-", et: "Rotazione squadra di sinistra indietro", def: "" },
    { g: "Rotazione", id: "rot-dx+", et: "Rotazione squadra di destra avanti", def: "" },
    { g: "Rotazione", id: "rot-dx-", et: "Rotazione squadra di destra indietro", def: "" },

    { g: "Comandi", id: "form", et: "Formazioni del set", def: "" },
    { g: "Comandi", id: "gira-campo", et: "Inverti i lati delle squadre", def: "" },
    { g: "Comandi", id: "campo-verticale", et: "Campo verticale / orizzontale", def: "" },
    { g: "Comandi", id: "tabellino", et: "Tabellino della partita", def: "" },
    { g: "Comandi", id: "to-sx", et: "Time-out squadra di sinistra", def: "" },
    { g: "Comandi", id: "to-dx", et: "Time-out squadra di destra", def: "" },
    { g: "Comandi", id: "cambio-sx", et: "Cambio squadra di sinistra", def: "" },
    { g: "Comandi", id: "cambio-dx", et: "Cambio squadra di destra", def: "" },
    { g: "Comandi", id: "cartellino-sx", et: "Cartellino o fallo di formazione, squadra di sinistra", def: "" },
    { g: "Comandi", id: "cartellino-dx", et: "Cartellino o fallo di formazione, squadra di destra", def: "" },
    { g: "Comandi", id: "squadra-sx", et: "Modifica squadra di sinistra", def: "" },
    { g: "Comandi", id: "squadra-dx", et: "Modifica squadra di destra", def: "" },
    { g: "Comandi", id: "battuta", et: "Cambio battuta", def: "" },
    { g: "Comandi", id: "lib-dif-sx", et: "Difesa del libero, squadra di sinistra", def: "" },
    { g: "Comandi", id: "lib-dif-dx", et: "Difesa del libero, squadra di destra", def: "" },
    { g: "Comandi", id: "lib2-dif-sx", et: "Difesa del secondo libero, squadra di sinistra", def: "" },
    { g: "Comandi", id: "lib2-dif-dx", et: "Difesa del secondo libero, squadra di destra", def: "" },
    { g: "Comandi", id: "salva", et: "Salva il .dvw", def: "Ctrl+s" },
    { g: "Comandi", id: "aiuto", et: "Codici e tasti", def: "F1" },
    { g: "Comandi", id: "segnala", et: "Segnala un problema (diario di funzionamento)", def: "" },

    { g: "Elenco codici", id: "modifica", et: "Modifica il codice selezionato", def: "Ctrl+Enter" },
    { g: "Elenco codici", id: "inserisci", et: "Inserisci un codice dopo", def: "Insert" },
    { g: "Elenco codici", id: "togli", et: "Elimina il codice selezionato", def: "Delete" },
    { g: "Elenco codici", id: "ricerca-avanzata", et: "Ricerca avanzata", def: "" },
    { g: "Elenco codici", id: "assegna-00", et: "Assegnazione rapida dei giocatori 00", def: "Ctrl+0" },
    { g: "Elenco codici", id: "tempo-video", et: "Timecode del video sul codice", def: "F12" },
    { g: "Elenco codici", id: "allinea-dopo", et: "Allinea da qui in poi (stesso scarto su tutte le righe seguenti)", def: "Shift+F12" },
    { g: "Elenco codici", id: "annulla-allinea", et: "Annulla l'ultimo «Allinea da qui in poi»", def: "Ctrl+F12" },

    { g: "Video", id: "v-play", et: "Play / pausa", def: "F2" },
    { g: "Video", id: "v-indietro", et: "Indietro (salto)", def: "F10" },
    { g: "Video", id: "v-avanti", et: "Avanti (salto)", def: "F11" },
    { g: "Video", id: "v-indietro10", et: "Indietro di 10 s", def: "Shift+F3" },
    { g: "Video", id: "v-avanti10", et: "Avanti di 10 s", def: "Shift+F4" },
    { g: "Video", id: "v-ff", et: "Avanti veloce (tasto premuto, 4x)", def: "Shift+ArrowRight" },
    { g: "Video", id: "v-rew", et: "Indietro veloce (tasto premuto)", def: "Shift+ArrowLeft" },
    { g: "Video", id: "v-scambio+", et: "Battuta dello scambio dopo", def: "Ctrl+ArrowRight" },
    { g: "Video", id: "v-scambio-", et: "Battuta dello scambio prima", def: "Ctrl+ArrowLeft" },
    { g: "Video", id: "v-fotogramma-", et: "Un fotogramma indietro", def: "" },
    { g: "Video", id: "v-fotogramma+", et: "Un fotogramma avanti", def: "" },
    { g: "Video", id: "v-velocita", et: "Velocità (1x / 0,5x / 2x)", def: "F6" },
    { g: "Video", id: "v-piu", et: "Video più grande", def: "Ctrl+ArrowUp" },
    { g: "Video", id: "v-min", et: "Video più piccolo", def: "Ctrl+ArrowDown" },
    { g: "Video", id: "v-wide", et: "Video a tutta larghezza", def: "F7" },
    { g: "Video", id: "v-muto", et: "Audio del video on/off", def: "" },
  ],
  layout: {},          // tasto → id della funzione
  azioni: {},          // id → funzione, le registra scout.js

  fn(id) { return this.FUNZIONI.find((f) => f.id === id); },

  /* nome del tasto di un evento: il carattere per i tasti normali, Numpad… / F… / Enter per gli altri */
  idTasto(e) {
    let k = e.code && /^Numpad/.test(e.code) ? e.code : e.key;
    if (["Control", "Shift", "Alt", "Meta"].includes(k)) return null;
    if (k === " ") k = "Space";
    const mod = (e.ctrlKey || e.metaKey ? "Ctrl+" : "") + (e.altKey ? "Alt+" : "") +
      (e.shiftKey && (k.length > 1 || /^Numpad/.test(k)) ? "Shift+" : "");
    return mod + k;
  },
  etichetta(k) {
    if (!k) return "—";
    return k.replace("NumpadSubtract", "− (tast. num.)").replace("NumpadAdd", "+ (tast. num.)")
      .replace("NumpadEnter", "Invio (tast. num.)").replace("NumpadDecimal", ". (tast. num.)")
      .replace(/^Numpad/, "tast. num. ").replace("Space", "spazio")
      .replace("Enter", "Invio").replace("Delete", "Canc").replace("ArrowUp", "↑").replace("ArrowDown", "↓")
      .replace("ArrowLeft", "←").replace("ArrowRight", "→").replace("Insert", "Ins");
  },

  async carica() {
    let L = null;
    try { L = (await api("/api/tasti")).layout; } catch { L = null; }
    this.layout = L && Object.keys(L).length ? L : this.predefinito();
    return this.layout;
  },
  predefinito() {
    const L = {};
    for (const f of this.FUNZIONI) if (f.def) L[f.def] = f.id;
    return L;
  },
  dopoSalva: null,     // scout.js aggiorna le etichette dei tasti in pagina
  async salva() {
    try { await api("/api/tasti", { layout: this.layout }); } catch (e) { toast("Salvataggio del layout non riuscito: " + e.message, true); }
    if (this.dopoSalva) this.dopoSalva();
  },
  tastoDi(id) { return Object.keys(this.layout).find((k) => this.layout[k] === id) || ""; },

  /* da chiamare nel keydown: se il tasto è nel layout fa la sua cosa e torna true */
  gestisci(e, dentroQuadro) {
    const k = this.idTasto(e);
    if (!k) return false;
    const f = this.fn(this.layout[k]);
    if (!f) return false;
    if (f.testo !== undefined) {
      if (!dentroQuadro) return false;                    // i caratteri valgono solo nel quadro
      if (k.length === 1 && k === f.testo) return false;  // tasto = carattere: lo scrive il browser
      e.preventDefault();
      // il prefisso della squadra (à = avversari, ò = casa) comincia sempre un codice nuovo: se lo premi
      // attaccato al codice di prima, lo spazio lo mette il programma (9X6! + à → "9X6! a")
      let testo = f.testo;
      if (f.id === "pre-osp" || f.id === "pre-casa") {
        const el = $("#input"), a = el.selectionStart ?? el.value.length, prima = el.value.slice(0, a);
        const proposta = this.propostaIntatta && this.propostaIntatta();
        if (prima && !/\s$/.test(prima) && !proposta) testo = " " + testo;
      }
      this.scrivi(testo);
      return true;
    }
    const az = this.azioni[f.id];
    if (!az) return false;
    if (az(e) === false) return false;     // l'azione può lasciare il tasto al browser (es. Canc nel testo)
    e.preventDefault();
    return true;
  },
  /* il carattere del codice che scrive un tasto secondo il layout (ù → #, à → a, ò → *…), o null.
   * Serve alle caselle della ricerca, dove devono valere gli stessi tasti del quadro. */
  carattere(e) {
    const k = this.idTasto(e);
    const f = k && this.fn(this.layout[k]);
    return f && f.testo !== undefined && f.testo !== " " && f.testo !== "." ? f.testo : null;
  },
  primaDiScrivere: null,
  propostaIntatta: null,   // scout.js: nel quadro c'è solo il numero del battitore proposto   // scout.js: il numero del battitore proposto si sostituisce se scrivi un numero
  scrivi(txt) {
    const el = $("#input");
    if (this.primaDiScrivere && this.primaDiScrivere(txt)) return;
    const a = el.selectionStart ?? el.value.length, b = el.selectionEnd ?? a;
    el.value = el.value.slice(0, a) + txt + el.value.slice(b);
    el.selectionStart = el.selectionEnd = a + txt.length;
    el.dispatchEvent(new Event("input", { bubbles: true }));
  },

  _capH: null,
  _fermaCap() {
    if (this._capH) { document.removeEventListener("keydown", this._capH, true); this._capH = null; }
  },
  /* ------------------------------------------------------------ finestra del layout */
  dialogo() {
    this._fermaCap();
    const gruppi = [...new Set(this.FUNZIONI.map((f) => f.g))];
    const riga = (f) => `<tr><td>${esc(f.et)}</td>
      <td class="kcell"><button class="kb" data-id="${esc(f.id)}">${esc(this.etichetta(this.tastoDi(f.id)))}</button><button class="ghost icon kx" data-id="${esc(f.id)}" title="Rimuovi il tasto">✕</button></td></tr>`;
    dialog(`<h2>Layout dei tasti</h2>
      <p class="note">Clic sulla funzione, poi il tasto da assegnare: con la tastiera italiana, per esempio, <kbd>'</kbd> al posto di <kbd>−</kbd>.
        I caratteri del codice valgono solo mentre scrivi nel quadro. Il layout è di questo PC (<code>tasti.json</code>) e vale per tutte le partite.</p>
      <div id="k-msg" class="small" style="min-height:16px;color:var(--accent)"></div>
      <div class="tasti-grid">${gruppi.map((g) => `<div class="tg"><h3>${esc(g)}</h3><table class="grid">${this.FUNZIONI.filter((f) => f.g === g).map(riga).join("")}</table></div>`).join("")}</div>
      <div class="row-actions"><button id="k-dv4">Importa da DataVolley 4</button><button id="k-def">Tasti predefiniti</button><div class="grow"></div>
        <button class="primary" onclick="chiudiDialog()">Chiudi</button></div>`);
    $("#dlg-card").classList.add("tasti");
    const ridisegna = () => $$("#dlg .kb").forEach((b) => b.textContent = this.etichetta(this.tastoDi(b.dataset.id)));
    $$("#dlg .kb").forEach((b) => b.onclick = () => {
      this._fermaCap();
      $$("#dlg .kb").forEach((x) => x.classList.remove("cap"));
      ridisegna();
      b.classList.add("cap"); b.textContent = "tasto…";
      const h = (e) => {
        if (e.key === "Escape") { this._fermaCap(); b.classList.remove("cap"); ridisegna(); return; }
        e.preventDefault(); e.stopPropagation();
        const k = this.idTasto(e);
        if (!k) return;
        this._fermaCap();
        const vecchia = this.layout[k];
        for (const kk of Object.keys(this.layout)) if (this.layout[kk] === b.dataset.id) delete this.layout[kk];
        this.layout[k] = b.dataset.id;
        b.classList.remove("cap"); ridisegna(); this.salva();
        $("#k-msg").textContent = vecchia && vecchia !== b.dataset.id
          ? `${this.etichetta(k)} → ${(this.fn(b.dataset.id) || {}).et} (rimosso da "${(this.fn(vecchia) || {}).et || vecchia}")`
          : `${this.etichetta(k)} → ${(this.fn(b.dataset.id) || {}).et}`;
      };
      this._capH = h;
      document.addEventListener("keydown", h, true);
    });
    $$("#dlg .kx").forEach((b) => b.onclick = () => {
      for (const kk of Object.keys(this.layout)) if (this.layout[kk] === b.dataset.id) delete this.layout[kk];
      ridisegna(); this.salva();
    });
    $("#k-def").onclick = () => { this.layout = this.predefinito(); ridisegna(); this.salva(); $("#k-msg").textContent = "Tasti predefiniti ripristinati"; };
    $("#k-dv4").onclick = async () => {
      try {
        const r = await api("/api/tasti/dv4");
        if (!r.trovati) return toast("Layout di DataVolley 4 non trovato (Data\\TTasti.DB)", true);
        for (const k of Object.keys(r.layout)) {                     // un tasto, una funzione
          for (const kk of Object.keys(this.layout)) if (this.layout[kk] === r.layout[k]) delete this.layout[kk];
          this.layout[k] = r.layout[k];
        }
        ridisegna(); this.salva();
        $("#k-msg").textContent = `Importati ${Object.keys(r.layout).length} tasti da DataVolley 4` +
          (r.non_importate.length ? ` · non importate (funzioni non disponibili in SpikeLabs): ${r.non_importate.join(", ")}` : "");
      } catch (e) { toast(e.message, true); }
    };
  },
};
