/* Calibrazione del campo nel browser (richiesta dell'utente 2026-11-11: DV4 Sync dentro SpikeLabs).
 * Stesso metodo della finestra Tk di 1_calibrate_court.py: 2+ punti su ogni linea a terra visibile; gli angoli
 * sono incroci delle linee, anche fuori inquadratura; con 3+ punti su una linea lunga si stima la curvatura
 * dell'obiettivo (k1). Conti e file .calibration.json li fa il server (calibra_web.py, court_calibration.solve).
 * URL: /calibrazione?path=<dvw della stagione> oppure ?chiave=<partita del motore>, &torna=<pagina>. */
const Q = new URLSearchParams(location.search);
const K = {
  info: null, img: null, t: 1, punti: {}, storia: [], attiva: null, res: null,
  scala: 1, off: [0, 0], drag: null, mosso: false, pan: null, modificata: false, timerCalc: null, seq: 0,
};
const cv = $("#cv"), ctx = cv.getContext("2d");
const linea = (k) => K.info.linee.find((l) => l.chiave === k);
const corpo = () => (Q.get("chiave") ? { chiave: Q.get("chiave") } : { path: Q.get("path") });

/* ------------------------------------------------------------------ geometria della vista */
const aCanvas = ([x, y]) => [x * K.scala + K.off[0], y * K.scala + K.off[1]];
const aImg = (x, y) => [(x - K.off[0]) / K.scala, (y - K.off[1]) / K.scala];
function dimensiona() {
  const r = cv.getBoundingClientRect(), d = window.devicePixelRatio || 1;
  cv.width = Math.round(r.width * d); cv.height = Math.round(r.height * d);
  ctx.setTransform(d, 0, 0, d, 0, 0);
}
function adatta() {
  if (!K.info) return;
  const r = cv.getBoundingClientRect(), w = K.info.larghezza, h = K.info.altezza;
  K.scala = Math.min(r.width / w, r.height / h);
  K.off = [(r.width - w * K.scala) / 2, (r.height - h * K.scala) / 2];
  disegna();
}

/* ------------------------------------------------------------------ disegno */
function polilinea(pts, colore, larg, tratt) {
  if (!pts || pts.length < 2) return;
  ctx.setLineDash(tratt || []);
  for (const [c, l] of [["#000", larg + 2], [colore, larg]]) {
    ctx.strokeStyle = c; ctx.lineWidth = l; ctx.beginPath();
    pts.forEach((p, i) => { const [x, y] = aCanvas(p); i ? ctx.lineTo(x, y) : ctx.moveTo(x, y); });
    ctx.stroke();
  }
  ctx.setLineDash([]);
}
function retta(l, colore) {
  // n·p + c = 0, n = l[0..1] normalizzato: segmento lungo che attraversa la vista
  const r = cv.getBoundingClientRect();
  const cen = aImg(r.width / 2, r.height / 2), n = [l[0], l[1]];
  const s = n[0] * cen[0] + n[1] * cen[1] + l[2];
  const p0 = [cen[0] - s * n[0], cen[1] - s * n[1]], d = [-n[1], n[0]], L = (r.width + r.height) / K.scala;
  polilinea([[p0[0] - d[0] * L, p0[1] - d[1] * L], [p0[0] + d[0] * L, p0[1] + d[1] * L]], colore, 1, [6, 4]);
}
function disegna() {
  const r = cv.getBoundingClientRect();
  ctx.clearRect(0, 0, r.width, r.height);
  if (!K.img) return;
  ctx.imageSmoothingEnabled = K.scala < 2;
  ctx.drawImage(K.img, K.off[0], K.off[1], K.info.larghezza * K.scala, K.info.altezza * K.scala);
  const res = K.res && K.res.campo ? K.res : null;
  if (res && $("#o-zone").checked) {
    res.zone.forEach((s) => polilinea(s, "#9fb4ff", 1, [3, 4]));
    ctx.font = "700 13px Segoe UI"; ctx.textAlign = "center"; ctx.textBaseline = "middle";
    for (const [x, y, z] of res.etichette) {
      const [cx, cy] = aCanvas([x, y]);
      ctx.fillStyle = "#000"; ctx.fillText(z, cx + 1, cy + 1); ctx.fillStyle = "#fff"; ctx.fillText(z, cx, cy);
    }
  }
  if (res && $("#o-campo").checked) {
    res.campo.forEach((s) => polilinea(s, "#00ffd0", 2));
    for (const [x, y] of res.angoli) {
      const [cx, cy] = aCanvas([x, y]);
      ctx.lineWidth = 3; ctx.strokeStyle = "#000"; ctx.strokeRect(cx - 4, cy - 4, 8, 8);
      ctx.lineWidth = 1; ctx.strokeStyle = "#00ffd0"; ctx.strokeRect(cx - 4, cy - 4, 8, 8);
      if (x < 0 || y < 0 || x > K.info.larghezza || y > K.info.altezza) {
        ctx.font = "12px Segoe UI"; ctx.fillStyle = "#00ffd0"; ctx.textAlign = "center"; ctx.fillText("angolo stimato", cx, cy + 16);
      }
    }
  }
  const rette = (K.res && K.res.rette) || {};
  if (!res || !$("#o-campo").checked) for (const l of K.info.linee) if (rette[l.chiave]) retta(rette[l.chiave], l.colore);
  for (const l of K.info.linee) {
    const rr = l.chiave === K.attiva ? 6 : 4;
    for (const p of K.punti[l.chiave]) {
      const [x, y] = aCanvas(p);
      ctx.beginPath(); ctx.arc(x, y, rr, 0, 7);
      ctx.fillStyle = l.colore; ctx.fill(); ctx.lineWidth = 2; ctx.strokeStyle = "#000"; ctx.stroke();
    }
  }
}

/* ------------------------------------------------------------------ pannello */
function pannello() {
  const res = K.res || {}, per = res.per_linea || {};
  $("#linee").innerHTML = K.info.linee.map((l, i) => {
    const n = K.punti[l.chiave].length, m = per[l.chiave];
    const e = m == null || !res.campo ? "" : `<span class="e ${m > res.soglia ? "ko" : "ok"}">${m > res.soglia ? "⚠ " : ""}${m.toFixed(1)} px</span>`;
    return `<div class="cal-l ${l.chiave === K.attiva ? "on" : ""}" data-k="${l.chiave}"><i style="background:${l.colore}"></i>
      <span class="n">${i + 1}</span><span>${esc(l.nome)}</span><span class="c">${n ? n + " pt" : "—"}</span>${e || `<span class="e"></span>`}</div>`;
  }).join("");
  $$("#linee .cal-l").forEach((d) => d.onclick = () => attiva(d.dataset.k));
  $("#aiuto").textContent = linea(K.attiva).aiuto;
  const st = $("#stato");
  if (!K.res) { st.className = "cal-stato"; st.textContent = "Nessun punto inserito."; return; }
  if (!res.campo) { st.className = "cal-stato warn"; st.textContent = res.errore; return; }
  const c = res.cm_per_px, righe = [
    `Errore medio ${res.rms.toFixed(2).replace(".", ",")} px (${res.qualita}) · max ${res.max.toFixed(1).replace(".", ",")} px`,
    `${res.incroci} incroci calcolati`,
    `1 px ≈ ${Math.round(c.vicino)} cm (fondo vicino), ${Math.round(c.rete)} cm (rete), ${Math.round(c.lontano)} cm (fondo lontano)`,
    res.k1 ? `Curvatura dell'obiettivo corretta (k1 = ${res.k1 >= 0 ? "+" : ""}${res.k1.toFixed(3).replace(".", ",")})`
      : $("#o-obiettivo").checked ? "Curvatura dell'obiettivo: richiesti 3+ punti su una linea lunga" : "Correzione dell'obiettivo disattivata",
    ...res.avvisi.map((a) => "⚠ " + a)];
  st.className = "cal-stato " + (res.avvisi.length || res.rms >= 1.5 ? "ko" : "ok");
  st.innerHTML = righe.map(esc).join("<br>");
}
function attiva(k) { K.attiva = k; pannello(); disegna(); }

/* ------------------------------------------------------------------ calcolo (server) */
function ricalcola(alto = true, subito = false) {
  clearTimeout(K.timerCalc);
  K.timerCalc = setTimeout(async () => {
    const seq = ++K.seq;
    const vuoto = !Object.values(K.punti).some((p) => p.length);
    if (vuoto) { K.res = null; pannello(); disegna(); $("#alto").textContent = "—"; return; }
    try {
      const r = await api("/api/calibra/calcola", { ...corpo(), punti: K.punti, obiettivo: $("#o-obiettivo").checked, t: K.t, alto });
      if (seq !== K.seq) return;
      K.res = r; pannello(); disegna();
      if (alto) $("#alto").innerHTML = r.alto ? `<img src="${r.alto}" alt="Vista dall'alto">` : "—";
    } catch (e) { toast(e.message, true); }
  }, subito ? 0 : alto ? 120 : 40);
}
function modifica() { K.modificata = true; aggiornaTitolo(); }
function salvaStoria() { K.storia.push(JSON.stringify(K.punti)); K.storia.splice(0, K.storia.length - 200); }

/* ------------------------------------------------------------------ fotogramma */
function fmt(t) { const m = Math.floor(t / 60); return `${m}:${(t - m * 60).toFixed(1).padStart(4, "0")}`; }
let timerFoto = null;
function vaiA(t, subito) {
  K.t = Math.min(Math.max(0, t), K.info.durata);
  $("#t-slider").value = K.t;
  $("#t-lbl").textContent = `${fmt(K.t)} / ${fmt(K.info.durata)}`;
  clearTimeout(timerFoto);
  timerFoto = setTimeout(caricaFoto, subito ? 0 : 200);
}
function caricaFoto() {
  $("#caricamento").classList.remove("hidden");
  const im = new Image();
  im.onload = () => {
    const primo = !K.img; K.img = im; $("#caricamento").classList.add("hidden");
    if (primo) adatta(); else disegna();
    if (K.res && K.res.campo) ricalcola(true);
  };
  im.onerror = () => { $("#caricamento").classList.add("hidden"); toast("Fotogramma non leggibile", true); };
  im.src = `/api/calibra/fotogramma?chiave=${encodeURIComponent(K.info.chiave)}&t=${K.t.toFixed(2)}`;
}

/* ------------------------------------------------------------------ lente */
function lente(x, y) {
  const lc = $("#lente"), lx = lc.getContext("2d"), N = 150, Z = 4;
  lx.fillStyle = "#000"; lx.fillRect(0, 0, N, N);
  if (!K.img) return;
  const [ix, iy] = aImg(x, y), n = N / Z, x0 = ix - n / 2, y0 = iy - n / 2;
  lx.imageSmoothingEnabled = false;
  lx.drawImage(K.img, x0, y0, n, n, 0, 0, N, N);
  for (const l of K.info.linee) for (const [px, py] of K.punti[l.chiave]) {
    const qx = (px - x0) * Z, qy = (py - y0) * Z;
    if (qx >= 0 && qx <= N && qy >= 0 && qy <= N) { lx.strokeStyle = l.colore; lx.lineWidth = 2; lx.beginPath(); lx.arc(qx, qy, 4, 0, 7); lx.stroke(); }
  }
  const m = N / 2; lx.strokeStyle = linea(K.attiva).colore; lx.lineWidth = 1; lx.beginPath();
  lx.moveTo(m, 0); lx.lineTo(m, m - 6); lx.moveTo(m, m + 6); lx.lineTo(m, N);
  lx.moveTo(0, m); lx.lineTo(m - 6, m); lx.moveTo(m + 6, m); lx.lineTo(N, m); lx.stroke();
  let txt = `px  ${Math.round(ix)}, ${Math.round(iy)}`;
  const r = K.res;
  if (r && r.H) {
    // pixel → corretto dalla distorsione → cm sul campo (omografia H)
    const [[cx, cy], R] = r.k1c, dx = ix - cx, dy = iy - cy, f = 1 + r.k1 * ((dx * dx + dy * dy) / (R * R));
    const ux = cx + dx * f, uy = cy + dy * f, H = r.H, w = H[2][0] * ux + H[2][1] * uy + H[2][2];
    txt += `\ncm  ${Math.round((H[0][0] * ux + H[0][1] * uy + H[0][2]) / w)}, ${Math.round((H[1][0] * ux + H[1][1] * uy + H[1][2]) / w)}`;
  }
  $("#coord").textContent = txt;
}

/* ------------------------------------------------------------------ mouse e tasti */
function colpito(x, y) {
  let best = null, bd = 9;
  for (const l of K.info.linee) K.punti[l.chiave].forEach((p, i) => {
    const [px, py] = aCanvas(p), d = Math.hypot(px - x, py - y);
    if (d <= bd) { best = [l.chiave, i]; bd = d; }
  });
  return best;
}
const pos = (e) => { const r = cv.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
cv.addEventListener("contextmenu", (e) => e.preventDefault());
cv.addEventListener("mousedown", (e) => {
  if (!K.img) return;
  const [x, y] = pos(e);
  if (e.button === 1 || (e.button === 0 && e.shiftKey)) { e.preventDefault(); K.pan = [x, y, [...K.off]]; cv.classList.add("pan"); return; }
  if (e.button === 2) {
    const h = colpito(x, y);
    if (h) { salvaStoria(); K.punti[h[0]].splice(h[1], 1); modifica(); ricalcola(); disegna(); pannello(); }
    return;
  }
  if (e.button !== 0) return;
  const h = colpito(x, y);
  if (h) { salvaStoria(); K.drag = h; K.mosso = false; if (h[0] !== K.attiva) attiva(h[0]); return; }
  const [ix, iy] = aImg(x, y);
  if (ix >= 0 && iy >= 0 && ix < K.info.larghezza && iy < K.info.altezza) {
    salvaStoria();
    K.punti[K.attiva].push([Math.round(ix * 10) / 10, Math.round(iy * 10) / 10]);
    modifica(); disegna(); pannello(); ricalcola();
  }
});
window.addEventListener("mousemove", (e) => {
  if (!K.info) return;
  const [x, y] = pos(e);
  if (K.pan) { K.off = [K.pan[2][0] + x - K.pan[0], K.pan[2][1] + y - K.pan[1]]; disegna(); return; }
  if (K.drag) {
    const [ix, iy] = aImg(x, y);
    K.punti[K.drag[0]][K.drag[1]] = [Math.round(Math.min(Math.max(ix, 0), K.info.larghezza - 1) * 10) / 10,
      Math.round(Math.min(Math.max(iy, 0), K.info.altezza - 1) * 10) / 10];
    K.mosso = true; disegna(); ricalcola(false);
  }
  if (e.target === cv || K.drag) lente(x, y);
});
window.addEventListener("mouseup", () => {
  if (K.pan) { K.pan = null; cv.classList.remove("pan"); return; }
  if (K.drag) { if (!K.mosso) K.storia.pop(); else { modifica(); ricalcola(true); } K.drag = null; }
});
cv.addEventListener("wheel", (e) => {
  e.preventDefault();
  if (!K.img) return;
  const [x, y] = pos(e), f = e.deltaY < 0 ? 1.25 : 1 / 1.25, nuova = Math.min(Math.max(K.scala * f, 0.05), 40);
  K.off = [x - (x - K.off[0]) * (nuova / K.scala), y - (y - K.off[1]) * (nuova / K.scala)];
  K.scala = nuova; disegna();
}, { passive: false });

function annulla() { if (!K.storia.length) return; K.punti = JSON.parse(K.storia.pop()); modifica(); disegna(); pannello(); ricalcola(); }
function svuota() { if (!K.punti[K.attiva].length) return; salvaStoria(); K.punti[K.attiva] = []; modifica(); disegna(); pannello(); ricalcola(); }
async function ricomincia() {
  if (!Object.values(K.punti).some((p) => p.length)) return;
  if (!(await confermaTema("Ricomincia", "Tutti i punti inseriti vengono eliminati.", "Elimina i punti", true))) return;
  salvaStoria(); for (const k in K.punti) K.punti[k] = [];
  modifica(); disegna(); pannello(); ricalcola();
}
document.addEventListener("keydown", (e) => {
  if (!K.info || !$("#dlg").classList.contains("hidden")) return;
  if (e.target.matches("input[type=text], input[type=number], textarea")) return;
  const tasti = K.info.linee.map((l) => l.chiave);
  if (/^[1-9]$/.test(e.key) && !e.ctrlKey && tasti[Number(e.key) - 1]) { attiva(tasti[Number(e.key) - 1]); e.preventDefault(); }
  else if (e.key === "Tab") { e.preventDefault(); const i = tasti.indexOf(K.attiva); attiva(tasti[(i + (e.shiftKey ? tasti.length - 1 : 1)) % tasti.length]); }
  else if (e.ctrlKey && e.key.toLowerCase() === "z") { e.preventDefault(); annulla(); }
  else if (e.ctrlKey && e.key.toLowerCase() === "s") { e.preventDefault(); salva(); }
  else if (e.key === "Delete") { e.preventDefault(); svuota(); }
  else if (e.key.toLowerCase() === "f" && !e.ctrlKey) adatta();
  else if (e.key === "?") guida();
});

/* ------------------------------------------------------------------ salvataggio */
async function salva() {
  const r = K.res;
  if (!r || !r.campo) return toast((r && r.errore) || "Calibrazione incompleta", true);
  if ((r.avvisi.length || r.rms >= 1.5) && !(await confermaTema("Calibrazione da verificare",
    esc(r.avvisi.length ? r.avvisi.join(" ") : `Errore medio ${r.rms.toFixed(2).replace(".", ",")} px, oltre la soglia di 1,5 px.`)
    + "<br>Salvare comunque?", "Salva comunque"))) return;
  try {
    const s = await api("/api/calibra/salva", { ...corpo(), punti: K.punti, obiettivo: $("#o-obiettivo").checked, t: K.t });
    K.modificata = false; aggiornaTitolo();
    toast(`Calibrazione salvata · errore medio ${s.rms.toFixed(2).replace(".", ",")} px`);
  } catch (e) { toast(e.message, true); }
}
function aggiornaTitolo() {
  $("#b-salva").textContent = K.modificata ? "● Salva calibrazione" : "Salva calibrazione";
}
window.addEventListener("beforeunload", (e) => { if (K.modificata) { e.preventDefault(); e.returnValue = ""; } });

function guida() {
  dialog(`<div class="guida-cal"><h2>Guida alla calibrazione</h2><ol>
    <li><b>Linee, non angoli.</b> Ogni linea a terra visibile, anche solo in parte, è un vincolo. Gli angoli sono calcolati come incroci, anche fuori inquadratura.</li>
    <li><b>Minimo:</b> le due laterali e due linee trasversali. Ogni linea in più riduce l'errore e fa da controllo incrociato.</li>
    <li><b>2-4 punti per linea</b>, il più distanti possibile, agli estremi del tratto visibile. Le linee dei 3 m continuano nel tratteggio fuori dal campo.</li>
    <li><b>Zoom sulle linee lontane</b> (rotellina): nella metà lontana 1 pixel vale decine di cm.</li>
    <li><b>Solo linee a terra</b>: niente nastro della rete, pali, antenne, linee di altri sport. Punto al centro della riga.</li>
    <li><b>Fotogramma pulito</b>: con la barra in alto, un momento senza giocatori sulle linee (riscaldamento, time-out).</li>
    <li><b>Controllo</b>: il campo proiettato (azzurro) sopra tutte le righe, la vista dall'alto un rettangolo dritto, errore medio sotto 1,5 px.</li>
    <li><b>Curvatura dell'obiettivo</b>: con "Correzione obiettivo" attiva e 3+ punti (sinistra, centro, destra) su una linea lunga, soprattutto il fondo vicino, il campo proiettato segue la curva della riga.</li></ol>
    <p class="small">Tasti: 1-7 o Tab linea attiva · Ctrl+Z annulla · Canc svuota la linea · F adatta la vista · Ctrl+S salva</p>
    <div class="row-actions"><div class="grow"></div><button class="primary" id="g-ok">Chiudi</button></div></div>`);
  $("#g-ok").onclick = chiudiDialog;
}

/* ------------------------------------------------------------------ avvio */
(async () => {
  $("#nav").innerHTML = nav("/motore");
  const torna = Q.get("torna") || "/motore";
  $("#b-torna").href = torna;
  $("#b-torna").textContent = torna.startsWith("/motore") ? "← Analisi video e modello" : torna.startsWith("/correzione") ? "← Post-scout" : torna.startsWith("/bozza") ? "← Scout automatico" : "← Partite";
  try { K.info = await api("/api/calibra/apri", corpo()); }
  catch (e) { $("#titolo").textContent = "Calibrazione non disponibile"; $("#stato").textContent = e.message; return toast(e.message, true); }
  document.title = "Calibrazione · " + K.info.titolo + " · SpikeLabs";
  $("#titolo").textContent = K.info.titolo;
  $("#file").textContent = `Video: ${K.info.video.split(/[\\/]/).pop()} · ${K.info.larghezza}×${K.info.altezza}`;
  for (const l of K.info.linee) K.punti[l.chiave] = [];
  K.attiva = K.info.linee[0].chiave;
  const s = K.info.salvata;
  if (s) {
    for (const [k, v] of Object.entries(s.punti)) K.punti[k] = v.map((p) => [p[0], p[1]]);
    $("#o-obiettivo").checked = s.obiettivo; K.t = s.t;
    $("#file").textContent += ` · calibrazione esistente (errore ${(s.errore ?? 0).toFixed(2).replace(".", ",")} px)`;
  } else K.t = Math.min(1, K.info.durata);
  $("#t-slider").max = K.info.durata;
  dimensiona(); pannello(); vaiA(K.t, true); ricalcola(true, true);
  $("#t-slider").oninput = (e) => vaiA(Number(e.target.value));
  $$(".cal-tempo button").forEach((b) => b.onclick = () => vaiA(K.t + Number(b.dataset.d)));
  $("#o-campo").onchange = disegna; $("#o-zone").onchange = disegna;
  $("#o-obiettivo").onchange = () => { modifica(); ricalcola(); };
  $("#b-annulla").onclick = annulla; $("#b-svuota").onclick = svuota; $("#b-adatta").onclick = adatta;
  $("#b-ricomincia").onclick = ricomincia; $("#b-salva").onclick = salva; $("#b-guida").onclick = guida;
  new ResizeObserver(() => { dimensiona(); disegna(); }).observe($("#wrap"));
})();
