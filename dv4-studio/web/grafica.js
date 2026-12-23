"use strict";
/* Sovraimpressione dei montaggi, disegnata su canvas con i colori di SpikeLabs (style.css :root).
 * La stessa funzione serve per l'anteprima sopra al video e per l'esportazione: la pagina manda
 * i PNG a ffmpeg, che li mette sopra agli spezzoni. Il disegno è pensato per 1280x720: per una risoluzione maggiore
 * il chiamante ingrandisce il contesto (setTransform) e passa sempre W = 1280, H = 720. */
const Grafica = (() => {
  const C = {
    primary: "#9F86FF", onPrimary: "#1A0056", pc: "#4B21BD", onPc: "#E7DEFF", sec: "#45455A", onSec: "#E2E0FB",
    sup: "rgba(28,27,29,0.93)", sup2: "#2B292B", testo: "#E6E1E3", muted: "#C9C4CC", casa: "#FFB870", ospite: "#8AD7FF",
    err: "#FFB4AB", onErr: "#690005",
  };
  const FONT = '"Segoe UI Variable Display", "Segoe UI", sans-serif';

  function font(ctx, peso, px) { ctx.font = `${peso} ${px}px ${FONT}`; }
  function rr(ctx, x, y, w, h, r) { ctx.beginPath(); ctx.roundRect(x, y, w, h, r); }
  // ombre e sfocature sono in pixel del canvas: la trasformazione non le ingrandisce
  const scala = (ctx) => ctx.getTransform().a;
  function ombra(ctx, on) { const k = scala(ctx); ctx.shadowColor = on ? "rgba(0,0,0,0.45)" : "transparent"; ctx.shadowBlur = on ? 14 * k : 0; ctx.shadowOffsetY = on ? 3 * k : 0; }
  // accorcia un testo con … finché sta nella larghezza
  function taglia(ctx, t, max) {
    t = String(t || "");
    if (ctx.measureText(t).width <= max) return t;
    while (t.length > 1 && ctx.measureText(t + "…").width > max) t = t.slice(0, -1);
    return t.trimEnd() + "…";
  }
  // il carattere più grande (fino a px) con cui il testo sta in max
  function adatta(ctx, peso, px, t, max, minimo = 14) {
    for (; px > minimo; px -= 1) { font(ctx, peso, px); if (ctx.measureText(t).width <= max) return px; }
    font(ctx, peso, minimo); return minimo;
  }

  /* Marchio: il logo scelto nelle impostazioni, se no il nome scritto ("SpikeLabs" con Labs in viola).
   * allinea: "sx" | "dx" | "centro" rispetto a x. Restituisce la larghezza. */
  function marchio(ctx, x, y, h, g, logo, allinea = "dx") {
    if (logo && logo.naturalWidth) {
      const w = Math.min(h * 2.4, h * logo.naturalWidth / logo.naturalHeight), hh = w * logo.naturalHeight / logo.naturalWidth;
      const x0 = allinea === "dx" ? x - w : allinea === "centro" ? x - w / 2 : x;
      ctx.drawImage(logo, x0, y + (h - hh) / 2, w, hh);
      return w;
    }
    const nome = (g.nome || "SpikeLabs").trim();
    const px = Math.round(h * 0.42);
    font(ctx, 700, px);
    const spike = nome === "SpikeLabs";
    const w1 = ctx.measureText(spike ? "Spike" : nome).width, w2 = spike ? ctx.measureText("Labs").width : 0;
    const pad = h * 0.32, w = w1 + w2 + pad * 2;
    const x0 = allinea === "dx" ? x - w : allinea === "centro" ? x - w / 2 : x;
    ombra(ctx, true); ctx.fillStyle = C.sup; rr(ctx, x0, y, w, h, h / 2); ctx.fill(); ombra(ctx, false);
    ctx.textBaseline = "middle"; ctx.textAlign = "left";
    ctx.fillStyle = C.testo; ctx.fillText(spike ? "Spike" : nome, x0 + pad, y + h / 2 + 1);
    if (spike) { ctx.fillStyle = C.primary; ctx.fillText("Labs", x0 + pad + w1, y + h / 2 + 1); }
    return w;
  }

  function chipValutazione(ctx, x, cy, v) {
    if (!v) return 0;
    const colori = { "#": [C.primary, C.onPrimary], "=": [C.err, C.onErr], "/": [C.err, C.onErr] };
    const [bg, fg] = colori[v] || [C.sec, C.onSec];
    font(ctx, 700, 22);
    const w = Math.max(34, ctx.measureText(v).width + 18);
    ctx.fillStyle = bg; rr(ctx, x, cy - 16, w, 32, 16); ctx.fill();
    ctx.fillStyle = fg; ctx.textAlign = "center"; ctx.textBaseline = "middle"; ctx.fillText(v, x + w / 2, cy + 1);
    ctx.textAlign = "left";
    return w;
  }

  /* Sopra ogni spezzone. info = {casa, ospite, set, punti:[casa, ospite], batte:"*"|"a"|"",
   * numero, nome, descrizione, valutazione, lato:"*"|"a"}. Restituisce la striscia disegnata {y, h}
   * (per esportare solo quella). */
  function spezzone(ctx, W, H, info, g, logo) {
    const h = 84, m = 24;
    const y = g.pos === "basso" ? H - m - h : m;
    ctx.save();
    ctx.textBaseline = "middle";
    // tabellone: squadre, set, punteggio, pallino di chi batte
    if (g.tabellone !== false) {
      const x = m, wNome = 150, wSet = 44, wPt = 62, w = 16 + wNome + 10 + wSet + wPt + 16;
      ombra(ctx, true); ctx.fillStyle = C.sup; rr(ctx, x, y, w, h, 20); ctx.fill(); ombra(ctx, false);
      const xs = x + 16 + wNome + 10;
      ctx.fillStyle = C.pc; rr(ctx, xs, y + 8, wSet, h - 16, 12); ctx.fill();
      font(ctx, 700, 26); ctx.fillStyle = C.onPc; ctx.textAlign = "center"; ctx.fillText(String(info.set || ""), xs + wSet / 2, y + h / 2 + 1);
      [["*", info.casa, info.punti[0], C.casa, y + 24], ["a", info.ospite, info.punti[1], C.ospite, y + h - 24]].forEach(([lato, nome, pt, col, cy]) => {
        ctx.fillStyle = col; ctx.beginPath(); ctx.arc(x + 20, cy, 5, 0, Math.PI * 2); ctx.fill();
        font(ctx, 600, 21); ctx.fillStyle = C.testo; ctx.textAlign = "left";
        ctx.fillText(taglia(ctx, nome, wNome - 16), x + 32, cy + 1);
        font(ctx, 700, 26); ctx.textAlign = "right"; ctx.fillText(String(pt ?? ""), xs + wSet + wPt - 18, cy + 1);
        if (info.batte === lato) { ctx.fillStyle = C.primary; ctx.beginPath(); ctx.arc(xs + wSet + wPt - 6, cy, 5, 0, Math.PI * 2); ctx.fill(); }
      });
      ctx.textAlign = "left";
    }
    // giocatore e azione, al centro: numero nel cerchio, nome, descrizione e valutazione
    if (g.giocatore !== false && (info.nome || info.descrizione)) {
      font(ctx, 600, 30); const wn = Math.min(420, ctx.measureText(info.nome || "").width);
      font(ctx, 400, 23); const wd = Math.min(420, ctx.measureText(info.descrizione || "").width);
      const wv = info.valutazione ? 46 : 0;
      const d = h, wc = Math.max(wn, wd + wv) + 48, tot = (info.numero !== "" && info.numero !== undefined ? d - 18 : 0) + wc;
      let x = (W - tot) / 2;
      ombra(ctx, true);
      ctx.fillStyle = C.sup; rr(ctx, x + (tot - wc), y, wc, h, 20); ctx.fill();
      if (info.numero !== "" && info.numero !== undefined) {
        ctx.fillStyle = info.lato === "a" ? C.ospite : C.primary;
        ctx.beginPath(); ctx.arc(x + d / 2, y + h / 2, d / 2, 0, Math.PI * 2); ctx.fill();
        ombra(ctx, false);
        font(ctx, 700, 38); ctx.fillStyle = info.lato === "a" ? "#00344A" : C.onPrimary; ctx.textAlign = "center";
        ctx.fillText(String(info.numero), x + d / 2, y + h / 2 + 2);
        ctx.textAlign = "left";
        x += d - 18;
      }
      ombra(ctx, false);
      const xt = x + 32;
      font(ctx, 600, 30); ctx.fillStyle = C.testo; ctx.fillText(taglia(ctx, info.nome, 420), xt, y + 28);
      ctx.fillStyle = C.primary; ctx.fillRect(xt, y + 46, Math.max(40, Math.min(wn, 120)), 2);
      font(ctx, 400, 23); ctx.fillStyle = C.muted;
      const desc = taglia(ctx, info.descrizione, 420);
      ctx.fillText(desc, xt, y + 64);
      chipValutazione(ctx, xt + ctx.measureText(desc).width + 12, y + 64, info.valutazione);
    }
    if (g.marchio !== false) marchio(ctx, W - m, y + 6, h - 12, g, logo, "dx");
    ctx.restore();
    return { y: Math.max(0, y - 20), h: Math.min(H, h + 40) };
  }

  /* Cartello iniziale. info = {titolo, righe:[...], squadra, partite, etichetta}.
   * fotogramma: un'immagine del video (sfocata come sfondo), se c'è. */
  function cartello(ctx, W, H, info, g, logo, fotogramma) {
    ctx.save();
    ctx.fillStyle = "#0F0E0F"; ctx.fillRect(0, 0, W, H);
    if (fotogramma) {
      const r = Math.max(W / (fotogramma.videoWidth || fotogramma.width), H / (fotogramma.videoHeight || fotogramma.height));
      const fw = (fotogramma.videoWidth || fotogramma.width) * r, fh = (fotogramma.videoHeight || fotogramma.height) * r;
      ctx.filter = `blur(${14 * scala(ctx)}px) brightness(0.55) saturate(0.8)`;
      ctx.drawImage(fotogramma, (W - fw) / 2 - 20, (H - fh) / 2 - 20, fw + 40, fh + 40);
      ctx.filter = "none";
    }
    const gr = ctx.createLinearGradient(0, 0, 0, H);
    gr.addColorStop(0, "rgba(75,33,189,0.80)"); gr.addColorStop(0.55, "rgba(43,22,110,0.78)"); gr.addColorStop(1, "rgba(15,14,15,0.94)");
    ctx.fillStyle = gr; ctx.fillRect(0, 0, W, H);
    const bagliore = ctx.createRadialGradient(W / 2, H * 0.32, 10, W / 2, H * 0.32, W * 0.55);
    bagliore.addColorStop(0, "rgba(159,134,255,0.22)"); bagliore.addColorStop(1, "rgba(159,134,255,0)");
    ctx.fillStyle = bagliore; ctx.fillRect(0, 0, W, H);

    ctx.textAlign = "center"; ctx.textBaseline = "alphabetic";
    adatta(ctx, 700, 112, info.titolo, W - 160, 48);
    ctx.fillStyle = C.testo; ombra(ctx, true); ctx.fillText(info.titolo, W / 2, 268); ombra(ctx, false);

    // riga "fondamentale | giocatori", con il separatore in viola
    const righe = (info.righe || []).filter(Boolean), sep = "   |   ";
    const tutta = righe.join(sep);
    adatta(ctx, 400, 32, tutta, W - 120, 16);
    let x = W / 2 - ctx.measureText(tutta).width / 2;
    ctx.textAlign = "left";
    righe.forEach((t, i) => {
      if (i) { ctx.fillStyle = C.primary; ctx.fillText(sep, x, 336); x += ctx.measureText(sep).width; }
      ctx.fillStyle = C.onPc; ctx.fillText(t, x, 336); x += ctx.measureText(t).width;
    });
    const lg = ctx.createLinearGradient(W / 2 - 330, 0, W / 2 + 330, 0);
    lg.addColorStop(0, "rgba(159,134,255,0)"); lg.addColorStop(0.5, C.primary); lg.addColorStop(1, "rgba(159,134,255,0)");
    ctx.fillStyle = lg; ctx.fillRect(W / 2 - 330, 398, 660, 3);

    ctx.textAlign = "center";
    adatta(ctx, 600, 54, info.squadra, W - 160, 24); ctx.fillStyle = C.testo; ctx.fillText(info.squadra || "", W / 2, 498);
    adatta(ctx, 400, 26, info.partite, W - 160, 14); ctx.fillStyle = C.muted; ctx.fillText(info.partite || "", W / 2, 548);
    font(ctx, 600, 24); ctx.fillStyle = C.primary; ctx.fillText(info.etichetta || "", W / 2, 598);
    marchio(ctx, W / 2, H - 96, 56, g, logo, "centro");
    ctx.restore();
  }

  /* Didascalia piccola in basso a sinistra: cosa si sta guardando (l'utente 2026-10-16: "sovraimpressioni piccole in
   * basso per capire cosa stiamo vedendo"). info = {titolo, voci:[...]}; sopra = altezza già occupata in basso dalla
   * sovraimpressione dello spezzone (se è in basso), così non si sovrappongono. Restituisce {y, h}. */
  function didascalia(ctx, W, H, info, sopra = 0) {
    const voci = (info.voci || []).filter(Boolean);
    if (!info.titolo && !voci.length) return null;
    const h = 36, m = 24, pad = 14, sep = "  ·  ";
    const y = H - m - h - sopra;
    ctx.save();
    ctx.textBaseline = "middle";
    font(ctx, 700, 17); const wt = info.titolo ? ctx.measureText(info.titolo).width : 0;
    font(ctx, 500, 16); let resto = voci.join(sep);
    const max = W - 2 * m - 2 * pad - wt - (wt ? 18 : 0);
    resto = taglia(ctx, resto, max);
    const wr = resto ? ctx.measureText(resto).width : 0;
    const w = pad * 2 + wt + (wt && wr ? 18 : 0) + wr;
    ombra(ctx, true); ctx.fillStyle = C.sup; rr(ctx, m, y, w, h, 12); ctx.fill(); ombra(ctx, false);
    ctx.fillStyle = C.primary; rr(ctx, m, y + 8, 4, h - 16, 2); ctx.fill();
    let x = m + pad;
    if (wt) { font(ctx, 700, 17); ctx.fillStyle = C.primary; ctx.fillText(info.titolo, x, y + h / 2 + 1); x += wt + 18; }
    if (wr) { font(ctx, 500, 16); ctx.fillStyle = C.testo; ctx.fillText(resto, x, y + h / 2 + 1); }
    ctx.restore();
    return { y, h };
  }

  return { spezzone, cartello, marchio, didascalia };
})();
