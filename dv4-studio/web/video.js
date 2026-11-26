"use strict";
/* Pagina Video: unione delle parti di una partita e cattura dal vivo.
 * Il lavoro vero lo fa video.py con ffmpeg; qui si sceglie e si guarda andare. */
$("#nav").innerHTML = nav("/video");
$("#btn-help").onclick = () => $("#help").classList.toggle("hidden");

const hms = (s) => { s = Math.max(0, Math.round(s || 0)); return `${Math.floor(s / 3600)}:${String(Math.floor(s / 60) % 60).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`; };
const mb = (b) => (b >= 1 << 30 ? (b / (1 << 30)).toFixed(2) + " GB"
  : b >= 100 << 20 ? Math.round(b / (1 << 20)) + " MB"
    : b >= 1 << 20 ? (b / (1 << 20)).toFixed(1) + " MB" : Math.round(b / 1024) + " KB");

// ====================================================================== unione
const U = { parti: [], out: "", job: null, ris: [], fps: [] };

async function aggiungi() {
  const r = await api("/api/scegli", { tipo: "video-multi" });
  const paths = Array.isArray(r.path) ? r.path : (r.path ? [r.path] : []);
  if (!paths.length) return;
  const nuovi = paths.filter((p) => !U.parti.some((x) => x.path === p));
  if (!nuovi.length) return toast("File già presenti nell'elenco");
  toast("Lettura dei file…");
  const d = await api("/api/video/info", { paths: nuovi });
  U.ris = d.risoluzioni; U.fps = d.fps;
  U.parti = U.parti.concat(d.parti);
  riempiOpzioni();
  disegnaParti();
}
function riempiOpzioni() {
  if (!U.ris.length || $("#u-ris").options.length) return;
  $("#u-ris").innerHTML = U.ris.map(([et, h]) => `<option value="${h}">${esc(et)}</option>`).join("");
  $("#u-fps").innerHTML = U.fps.map((f) => `<option value="${f}">${f === "originale" ? "come l'originale" : f + " fps"}</option>`).join("");
}
function disegnaParti() {
  const box = $("#u-lista");
  if (!U.parti.length) {
    box.innerHTML = `<div class="empty">Nessun file. Parti da aggiungere in ordine di riproduzione (riordinabili).</div>`;
    $("#u-tot").textContent = "";
  } else {
    box.innerHTML = U.parti.map((p, i) => `<div class="parte ${p.esiste ? "" : "ko"}">
      <span class="n">${i + 1}</span>
      <span><span class="nm" title="${esc(p.path)}">${esc(p.nome)}</span>
        <div class="dt">${p.esiste ? `<b>${hms(p.durata)}</b> · ${p.larghezza}x${p.altezza} · ${p.fps ?? "?"} fps · ${esc(p.codec)} · ${mb(p.dimensione)}${p.audio ? " · con audio" : ""}`
      : "file non trovato"}</div></span>
      <span class="az"><button data-su="${i}" ${i ? "" : "disabled"}>↑</button><button data-giu="${i}" ${i < U.parti.length - 1 ? "" : "disabled"}>↓</button><button data-via="${i}">✕</button></span>
    </div>`).join("");
    const tot = U.parti.reduce((s, p) => s + (p.durata || 0), 0);
    $("#u-tot").textContent = `${U.parti.length} parti · ${hms(tot)} in tutto`;
    $$("#u-lista [data-su]").forEach((b) => b.onclick = () => { const i = +b.dataset.su; [U.parti[i - 1], U.parti[i]] = [U.parti[i], U.parti[i - 1]]; disegnaParti(); });
    $$("#u-lista [data-giu]").forEach((b) => b.onclick = () => { const i = +b.dataset.giu; [U.parti[i + 1], U.parti[i]] = [U.parti[i], U.parti[i + 1]]; disegnaParti(); });
    $$("#u-lista [data-via]").forEach((b) => b.onclick = () => { U.parti.splice(+b.dataset.via, 1); disegnaParti(); });
  }
  aggiornaPiano();
}
/* dice in anticipo se si copia (niente riconversione) o se si riconverte, e perché */
async function aggiornaPiano() {
  const el = $("#u-piano");
  $("#u-vai").disabled = !(U.parti.filter((p) => p.esiste).length >= 2 && U.out);
  if (U.parti.filter((p) => p.esiste).length < 2) { el.textContent = "Almeno due file richiesti."; el.className = "piano"; return; }
  const d = await api("/api/video/piano", {
    paths: U.parti.map((p) => p.path), altezza: Number($("#u-ris").value || 0), fps: $("#u-fps").value || "originale",
  }).catch(() => null);
  if (!d) return;
  const p = d.piano;
  el.className = "piano " + p.modo;
  el.innerHTML = p.modo === "copia"
    ? `<b>Unione senza ricodifica</b>: ${esc(p.perche)}. Nessun fotogramma perso, pochi secondi.`
    : `<b>Ricodifica necessaria</b>: ${esc(p.perche)}. Durata stimata: circa la durata della partita, in base al PC.`;
}
$("#u-add").onclick = () => aggiungi().catch((e) => toast(e.message, true));
$("#u-vuota").onclick = () => { U.parti = []; disegnaParti(); };
$("#u-ris").onchange = aggiornaPiano;
$("#u-fps").onchange = aggiornaPiano;
$("#u-dove").onclick = async () => {
  const prima = U.parti[0];
  const sug = prima ? prima.path.replace(/(\.[^.\\/]+)?$/, "") + " - intera.mp4" : "";
  const { path } = await api("/api/scegli", { tipo: "salva-file-video", iniziale: sug });
  if (!path) return;
  U.out = path; $("#u-out").textContent = path; aggiornaPiano();
};
$("#u-vai").onclick = async () => {
  try {
    const r = await api("/api/video/unisci", {
      paths: U.parti.map((p) => p.path), out: U.out,
      altezza: Number($("#u-ris").value || 0), fps: $("#u-fps").value, qualita: Number($("#u-q").value),
    });
    U.job = r.chiave;
    $("#u-fatto").classList.add("hidden");
    $("#u-prog").classList.remove("hidden"); $("#u-bar").style.width = "0%"; $("#u-msg").textContent = "avvio…";
    $("#u-vai").disabled = true;
    pollUnione();
  } catch (e) { toast(e.message, true); }
};
function pollUnione() {
  const t = setInterval(async () => {
    const j = (await api("/api/lavori").catch(() => ({})))[U.job];
    if (!j) return;
    $("#u-bar").style.width = j.avanzamento + "%";
    $("#u-msg").textContent = j.messaggio;
    if (j.stato === "in corso") return;
    clearInterval(t);
    $("#u-vai").disabled = false;
    setTimeout(() => $("#u-prog").classList.add("hidden"), 2500);
    if (j.stato !== "fatto") return toast("Unione non riuscita: " + j.messaggio, true);
    mostraRisultato(j.risultato);
    toast("Video unito");
  }, 1200);
}
function mostraRisultato(r) {
  if (!r) return;
  const el = $("#u-fatto");
  el.classList.remove("hidden");
  const f = r.file || {};
  const perso = Math.abs(r.scarto || 0) > 0.5;
  el.innerHTML = `<h4>Fatto${r.modo === "copia" ? " (senza riconvertire)" : ""}</h4>
    <div>${esc(f.nome || "")} · ${hms(f.durata)} · ${f.larghezza}x${f.altezza} · ${f.fps ?? "?"} fps · ${mb(f.dimensione || 0)}</div>
    <div class="${perso ? "warn" : "ok"}">Durata attesa ${hms(r.durata_attesa)}, nel file ${hms(r.durata_vera)} —
      ${perso ? `scarto di ${r.scarto.toFixed(2)} s (circa ${r.fotogrammi_scarto} fotogrammi)` : "nessuna perdita"}.</div>
    <table><tbody>${(r.parti || []).map((p, i) => `<tr><td>${i + 1}</td><td>${hms(p.inizio)}</td><td>${esc(p.nome)}</td></tr>`).join("")}</tbody></table>
    <div class="tools" style="margin-top:8px"><button id="u-apri">Apri la cartella</button></div>`;
  $("#u-apri").onclick = () => api("/api/apri-cartella", { path: f.path }).catch(() => {});
}
disegnaParti();

// ====================================================================== cattura
const C = { dev: [], opz: [], out: store.get("video.out", ""), timer: null, t0: 0 };
if (C.out) $("#c-out").textContent = C.out;

async function cercaPeriferiche() {
  $("#c-msg").textContent = "Ricerca periferiche…";
  try {
    const d = await api("/api/video/periferiche");
    C.dev = d.video || [];
    $("#c-dev").innerHTML = C.dev.map((v, i) => `<option value="${i}">${esc(v.nome)}</option>`).join("");
    const vere = C.dev.filter((v) => !v.id.startsWith("__")).length;
    $("#c-msg").textContent = vere ? `${vere} telecamer${vere > 1 ? "e collegate" : "a collegata"}` : "Nessuna telecamera collegata (disponibile la cattura dello schermo)";
    const scelto = store.get("video.dev", "");
    const i = C.dev.findIndex((v) => v.id === scelto);
    $("#c-dev").value = String(i >= 0 ? i : 0);
    await cercaModalita();
  } catch (e) { $("#c-msg").textContent = e.message; }
}
async function cercaModalita() {
  const dev = C.dev[Number($("#c-dev").value) || 0];
  if (!dev) return;
  store.set("video.dev", dev.id);
  const tel = dev.id === "__telefono__";
  $("#c-tel").classList.toggle("hidden", !tel);
  if (tel && !$("#c-tel").children.length) pannelloTelefono($("#c-tel"));
  // anteprima della webcam prima di registrare (il telefono ha la sua nel pannello)
  $("#c-ant").classList.toggle("hidden", tel);
  if (!C.ant) C.ant = anteprimaWebcam($("#c-ant"), () => {
    const d = C.dev[Number($("#c-dev").value) || 0] || {}, o = C.opz[Number($("#c-mod").value)] || {};
    return { periferica: d.id, formato: o.formato || "", tipo: o.tipo || "", larghezza: o.larghezza || 0, altezza: o.altezza || 0, fps: o.fps || "" };
  });
  if (tel) C.ant.spegni();
  $("#c-mod").innerHTML = `<option>Ricerca formati…</option>`;
  const d = await api("/api/video/opzioni?periferica=" + encodeURIComponent(dev.id)).catch(() => ({ opzioni: [] }));
  C.opz = d.opzioni || [];
  $("#c-mod").innerHTML = C.opz.length
    ? C.opz.map((o, i) => `<option value="${i}"${o.predefinita ? " selected" : ""}>${esc(o.etichetta)}</option>`).join("")
    : `<option value="-1">automatico</option>`;
  aggiornaVai();
  if (C.ant && !tel) C.ant.aggiorna();
}
/* "Quando": adesso (con durata facoltativa) oppure a un'ora, come la Programmazione di DV4.
 * Il conto dei giorni si fa qui e si scrive in chiaro, così non ci sono sorprese. */
function minuti(txt) {
  const t = String(txt || "").trim();
  if (!t) return 0;
  const m = /^(\d+):([0-5]\d)$/.exec(t);
  if (m) return Number(m[1]) * 60 + Number(m[2]);
  return /^\d+$/.test(t) ? Number(t) : -1;           // -1 = scritto male
}
function prossima(hhmm, dopo) {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(hhmm || "").trim());
  if (!m) return 0;
  const base = dopo ? dopo * 1000 : Date.now();
  const d = new Date(base);
  const q = new Date(d.getFullYear(), d.getMonth(), d.getDate(), Number(m[1]), Number(m[2]), 0, 0);
  if (q.getTime() <= base + (dopo ? 0 : 5000)) q.setDate(q.getDate() + 1);
  return q.getTime() / 1000;
}
const giorno = (ts) => {
  const d = new Date(ts * 1000);
  const stesso = d.toDateString() === new Date().toDateString();
  return (stesso ? "oggi" : "domani") + " alle " + d.toTimeString().slice(0, 5);
};
const durataTxt = (s) => (s >= 3600 ? `${Math.floor(s / 3600)}h ${Math.round(s % 3600 / 60)}min` : `${Math.round(s / 60)} min`);

function quando() {
  const prog = $("#c-quando").value === "ora";
  $("#c-l-dur").classList.toggle("hidden", prog);
  $("#c-l-ini").classList.toggle("hidden", !prog);
  $("#c-l-fin").classList.toggle("hidden", !prog);
  const msg = $("#c-quando-msg");
  if (!prog) {
    const m = minuti($("#c-dur").value);
    if (m < 0) { msg.className = "piano riconverti"; msg.textContent = "Formato della durata: ore:minuti (es. 2:30)."; return { ok: false }; }
    msg.className = "piano";
    msg.innerHTML = m ? `Avvio immediato · stop automatico dopo <b>${durataTxt(m * 60)}</b>.`
      : "Avvio immediato · stop manuale.";
    return { ok: true, prog: false, durata_min: m };
  }
  const i = prossima($("#c-ini").value);
  if (!i) { msg.className = "piano"; msg.textContent = "Impostare l'ora di inizio."; return { ok: false }; }
  const f = $("#c-fin").value ? prossima($("#c-fin").value, i) : 0;
  msg.className = "piano copia";
  msg.innerHTML = `Avvio automatico <b>${giorno(i)}</b> (tra ${durataTxt(i - Date.now() / 1000)})`
    + (f ? ` · stop <b>${giorno(f)}</b>, durata ${durataTxt(f - i)}.` : " · stop manuale.")
    + " Avvio anticipato con <b>Avvia ora</b>.";
  return { ok: true, prog: true, inizio_ts: i, fine_ts: f };
}
function aggiornaVai() {
  const q = quando();
  const pronti = C.dev.length && C.out && !C.inCorso;
  $("#c-vai").classList.toggle("hidden", !!q.prog);
  $("#c-prog").classList.toggle("hidden", !q.prog);
  $("#c-vai").disabled = !(pronti && q.ok);
  $("#c-prog").disabled = !(pronti && q.ok);
}
$("#c-quando").onchange = aggiornaVai;
["c-dur", "c-ini", "c-fin"].forEach((id) => { $("#" + id).oninput = aggiornaVai; });
$("#c-ric").onclick = () => cercaPeriferiche();
$("#c-dev").onchange = () => cercaModalita();
$("#c-mod").onchange = () => { if (C.ant) C.ant.aggiorna(); };
$("#c-dove").onclick = async () => {
  const { path } = await api("/api/scegli", { tipo: "salva-file-video", iniziale: C.out });
  if (!path) return;
  C.out = path; store.set("video.out", path); $("#c-out").textContent = path; aggiornaVai();
};
function cfgCattura() {
  const dev = C.dev[Number($("#c-dev").value) || 0];
  const o = C.opz[Number($("#c-mod").value)] || {};
  return { periferica: dev.id, formato: o.formato || "", tipo: o.tipo || "",
    larghezza: o.larghezza || 0, altezza: o.altezza || 0, fps: o.fps || "",
    qualita: Number($("#c-q").value), file: C.out };
}
$("#c-vai").onclick = async () => {
  const q = quando();
  try {
    const r = await api("/api/video/cattura", { ...cfgCattura(), durata_min: q.durata_min || 0 });
    if (!r.ok) return toast("Avvio non riuscito: " + r.errore, true);
    $("#c-fatto").classList.add("hidden");
    toast("Registrazione avviata");
    seguiCattura();
  } catch (e) { toast(e.message, true); }
};
$("#c-prog").onclick = async () => {
  const q = quando();
  try {
    const r = await api("/api/video/cattura", { ...cfgCattura(), azione: "programma", inizio_ts: q.inizio_ts, fine_ts: q.fine_ts });
    if (!r.ok) return toast("Programmazione non riuscita: " + r.errore, true);
    $("#c-fatto").classList.add("hidden");
    toast("Registrazione programmata · avvio alle " + new Date(r.inizio * 1000).toTimeString().slice(0, 5));
    seguiCattura();
  } catch (e) { toast(e.message, true); }
};
$("#c-adesso").onclick = () => api("/api/video/cattura", { azione: "adesso" }).catch((e) => toast(e.message, true));
$("#c-annulla").onclick = async () => {
  await api("/api/video/cattura", { azione: "annulla" }).catch(() => {});
  toast("Programmazione annullata");
};
$("#c-stop").onclick = async () => {
  $("#c-stop").disabled = true;
  try {
    const r = await api("/api/video/cattura", { azione: "ferma" });
    if (!r.ok) toast(r.errore, true);
    else {
      $("#c-fatto").classList.remove("hidden");
      $("#c-fatto").innerHTML = `<h4>Registrazione terminata</h4>
        <div>${esc(r.file)}</div>
        <div class="${r.persi ? "warn" : "ok"}">${hms(r.durata)} di video · ${r.persi ? `${r.persi} fotogrammi non arrivati in tempo` : "nessun fotogramma perso"}</div>`;
      toast("Registrazione salvata");
    }
  } catch (e) { toast(e.message, true); }
  $("#c-stop").disabled = false;
};

/* mentre registra: tempo che sale, anteprima e pallino rosso anche in cima alla pagina */
function seguiCattura() {
  if (C.timer) return;
  C.timer = setInterval(async () => {
    const s = await api("/api/video/cattura").catch(() => null);
    if (!s) return;
    if (!s.in_corso && !s.programmata) { if (s.ultima) mostraFineCattura(s.ultima); stopSegui(); return; }
    C.inCorso = true;
    $("#c-attesa").classList.toggle("hidden", !s.programmata);
    $("#c-badge").classList.toggle("hidden", !s.in_corso);
    $("#stato-rec").classList.toggle("hidden", !s.in_corso);
    $("#c-vai").classList.add("hidden"); $("#c-prog").classList.add("hidden");
    $("#c-adesso").classList.toggle("hidden", !s.programmata);
    $("#c-annulla").classList.toggle("hidden", !s.programmata);
    $("#c-stop").classList.toggle("hidden", !s.in_corso);
    if (s.programmata) {
      $("#c-manca").textContent = hms(Math.max(0, s.manca));
      $("#c-info").textContent = "avvio automatico alle " + new Date(s.inizio * 1000).toTimeString().slice(0, 5);
    } else {
      $("#c-t").textContent = $("#rec-t").textContent = hms(s.secondi);
      $("#c-info").textContent = [s.resta ? "stop automatico tra " + hms(s.resta) : "",
        s.persi ? `${s.persi} fotogrammi non arrivati in tempo` : "",
        s.arretrato >= 3 ? `⚠ scrittura in ritardo di ${Math.round(s.arretrato)} s: il PC non regge la codifica` : ""].filter(Boolean).join(" · ");
    }
    if (s.anteprima) {
      $("#c-img").src = "/api/video/anteprima.jpg?t=" + Date.now();
      $(".anteprima-box").classList.add("on");
    }
    if (s.errore) $("#c-msg").textContent = s.errore;
  }, 700);
  C.inCorso = true;
  aggiornaVai();
}
function stopSegui() {
  clearInterval(C.timer); C.timer = null; C.inCorso = false;
  $("#c-badge").classList.add("hidden"); $("#stato-rec").classList.add("hidden");
  $("#c-attesa").classList.add("hidden"); $("#c-adesso").classList.add("hidden"); $("#c-annulla").classList.add("hidden");
  $("#c-stop").classList.add("hidden");
  $(".anteprima-box").classList.remove("on");
  $("#c-info").textContent = "";
  aggiornaVai();
}
function mostraFineCattura(r) {
  if (!r || !r.ok) return;
  $("#c-fatto").classList.remove("hidden");
  $("#c-fatto").innerHTML = `<h4>Registrazione terminata all'ora prevista</h4><div>${esc(r.file)}</div>
    <div class="${r.persi ? "warn" : "ok"}">${hms(r.durata)} di video · ${r.persi ? `${r.persi} fotogrammi non arrivati in tempo` : "nessun fotogramma perso"}</div>`;
}
(async () => {
  await cercaPeriferiche();
  const s = await api("/api/video/cattura").catch(() => null);
  if (s && (s.in_corso || s.programmata)) { C.out = s.file; $("#c-out").textContent = s.file; seguiCattura(); }
  aggiornaVai();
})();
