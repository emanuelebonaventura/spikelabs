/* Rilevazione: Panchina e overlay per OBS. Stato R e funzioni comuni in scout.js, caricato prima. */
// ------------------------------------------------------------------ panchina (pagina web pubblica)
/* Con la panchina accesa la Rilevazione manda lo stato della partita a ogni cambio (al massimo ogni 0,7 s):
 * righe, azione in corso, punteggio, formazioni. Il server (panchina.py) la mostra in sola lettura. */
const PAN = { attiva: false, t: null, firma: "", poll: null };
async function panchinaStato() {
  try { const s = await api("/api/panchina"); PAN.attiva = !!s.attiva; pulsantePanchina(s); return s; } catch { return null; }
}
function pulsantePanchina(s) {
  const b = $("#b-panchina");
  if (!b) return;
  const ko = s.attiva && (s.tunnel === "non raggiungibile" || s.tunnel === "fermo" || (s.tunnel || "").startsWith("errore") || (s.hls && s.hls.errore));
  const warn = s.attiva && !ko && (s.tunnel === "riconnessione" || s.tunnel === "lento" || (s.hls && s.hls.lento));
  b.classList.toggle("pan-on", !!s.attiva && !ko && !warn);
  b.classList.toggle("pan-warn", !!warn);
  b.classList.toggle("pan-err", !!ko);
  b.textContent = !s.attiva ? "Panchina"
    : ko ? `Panchina ⚠`
      : warn ? `Panchina ◐ ${s.spettatori || 0}`
        : `Panchina ● ${s.spettatori || 0}`;
  const det = !s.attiva ? "Pagina web pubblica per la panchina"
    : `Panchina attiva · tunnel: ${s.tunnel || "in avvio"}${s.ping_ms != null ? ` (${s.ping_ms} ms)` : ""}${s.hls && s.hls.lento ? " · codifica lenta" : ""} · ${s.spettatori || 0} collegati`;
  b.title = det;
}
function panchinaInvia(subito) {
  if (!PAN.attiva || !R.P || !R.path) return;
  clearTimeout(PAN.t);
  PAN.t = setTimeout(() => {
    const P = R.P;
    const in_corso = P.rally.filter((c) => !c.call).map((c) => ScoutEngine.toString({ ...c, type: c.type || "~", player: c.player ?? 0 }));
    const firma = [P.rows.length, P.rows.length ? P.rows[P.rows.length - 1].f.join(";") : "", in_corso.join(" "), P.serving, JSON.stringify(P.lineup), JSON.stringify(P.setter), P.subs["*"], P.subs.a, P.timeouts["*"], P.timeouts.a].join("|");
    if (firma === PAN.firma && !subito) return;
    PAN.firma = firma;
    const partita = { meta: R.dati.meta, squadre: R.dati.squadre, combinazioni: R.dati.combinazioni, chiamate: R.dati.chiamate,
      video: "", righe: P.rows.map((r) => r.f), durate: R.dati.durate || {} };
    const stato = { set: P.set, score: P.score, setsWon: P.setsWon, serving: P.serving, finished: P.finished, subs: P.subs, timeouts: P.timeouts, lineup: P.lineup, setter: P.setter };
    api("/api/panchina", { azione: "aggiorna", payload: { partita, stato, parziali: parziali(P.rows), in_corso, rec: recQui() } }).catch(() => {});
  }, subito ? 0 : 700);
}
// ------------------------------------------------------------------ overlay per OBS
/* Punteggio per la diretta (richiesta dell'utente 2026-10-24): la pagina /overlay, aggiunta in OBS come sorgente
 * Browser, legge da /api/overlay quello che la Rilevazione manda a ogni cambio. Impostazioni di questo PC
 * (localStorage overlay.cfg); le sigle per codice squadra (overlay.sigla.<codice>). */
const OVL = { firma: "", t: null, poll: null };
const OVL_DEF = { pos: "tl", nomi: "sigla", ordine: "casa", parziali: true, avvisi: true, visibile: true, scala: 1, col: { "*": "#ffb870", a: "#8ad7ff" } };
function ovlCfg() { const c = store.get("overlay.cfg", {}) || {}; return { ...OVL_DEF, ...c, col: { ...OVL_DEF.col, ...(c.col || {}) } }; }
function ovlSigla(t) {
  const q = (R.dati && R.dati.squadre[t]) || {};
  const def = (q.codice || "").replace(/\d+$/, "") || (q.nome || "").replace(/[^A-Za-zÀ-ú]/g, "").slice(0, 3);
  return store.get("overlay.sigla." + (q.codice || q.nome || t), "") || def.toUpperCase();
}
function overlayInvia(subito) {
  clearTimeout(OVL.t);
  OVL.t = setTimeout(() => {
    const P = R.P;
    const stato = P && R.dati ? {
      squadre: { "*": { nome: R.dati.squadre["*"].nome, sigla: ovlSigla("*") }, a: { nome: R.dati.squadre.a.nome, sigla: ovlSigla("a") } },
      set: P.set, score: P.score, setsWon: P.setsWon, serving: P.serving, finished: P.finished, timeouts: P.timeouts,
      parziali: parziali(P.rows), sx: lato("sx"), cfg: ovlCfg(),
    } : null;
    const firma = JSON.stringify(stato);
    if (firma === OVL.firma && !subito) return;
    OVL.firma = firma;
    api("/api/overlay", { stato }).catch(() => {});
  }, subito ? 0 : 120);
}
function overlayDialogo() {
  const c = ovlCfg(), url = location.origin + "/overlay";
  const sq = (t) => (R.dati && R.dati.squadre[t]) || {};
  const opz = (v, l, cur) => `<option value="${v}" ${String(cur) === String(v) ? "selected" : ""}>${l}</option>`;
  dialog(`<h2>Overlay punteggio per OBS</h2>
    <p class="note">In OBS: Sorgenti → + → <b>Browser</b>, incollare l'URL, larghezza 1920, altezza 1080. Lo sfondo è trasparente; il punteggio segue la rilevazione in tempo reale. Le impostazioni valgono subito, senza toccare OBS.</p>
    <div class="ov-t">OBS su questo PC</div>
    <div class="row-actions" style="margin:4px 0 10px"><input type="text" readonly value="${esc(url)}" id="ov-url" style="flex:1"><button id="ov-copia">Copia URL</button><button id="ov-apri" class="ghost">Anteprima</button></div>
    <div class="ov-t">OBS su un altro PC (altra rete)</div>
    <div id="ov-rem" class="ov-rem"></div>
    <div class="ov-g">
      <label>Posizione <select id="ov-pos">${opz("tl", "In alto a sinistra", c.pos)}${opz("tr", "In alto a destra", c.pos)}${opz("tc", "In alto al centro", c.pos)}${opz("bl", "In basso a sinistra", c.pos)}${opz("br", "In basso a destra", c.pos)}${opz("bc", "In basso al centro", c.pos)}</select></label>
      <label>Dimensione <select id="ov-scala">${[0.75, 1, 1.25, 1.5].map((v) => opz(v, Math.round(v * 100) + "%", c.scala)).join("")}</select></label>
      <label>Nomi <select id="ov-nomi">${opz("sigla", "Sigla", c.nomi)}${opz("nome", "Nome completo", c.nomi)}</select></label>
      <label>Ordine <select id="ov-ordine">${opz("casa", "Casa sopra", c.ordine)}${opz("lati", "Squadra di sinistra sopra", c.ordine)}</select></label>
      ${["*", "a"].map((t) => `<label>${esc(sq(t).nome || (t === "*" ? "Casa" : "Ospite"))}<span style="display:flex;gap:6px"><input type="text" id="ov-sig-${t === "*" ? "h" : "a"}" maxlength="6" value="${esc(ovlSigla(t))}" style="width:90px" title="Sigla"><input type="color" id="ov-col-${t === "*" ? "h" : "a"}" value="${esc(c.col[t])}" title="Colore"></span></label>`).join("")}
    </div>
    <div style="display:flex;gap:18px;flex-wrap:wrap;margin-top:10px">
      <label class="chk"><input type="checkbox" id="ov-parz" ${c.parziali ? "checked" : ""}> Parziali dei set</label>
      <label class="chk"><input type="checkbox" id="ov-avv" ${c.avvisi ? "checked" : ""}> Time-out, set point e match point</label>
      <label class="chk"><input type="checkbox" id="ov-vis" ${c.visibile ? "checked" : ""}> Overlay visibile</label>
    </div>
    <div class="row-actions"><div class="grow"></div><button class="primary" onclick="chiudiDialog()">Chiudi</button></div>`);
  const applica = () => {
    const n = {
      pos: $("#ov-pos").value, scala: Number($("#ov-scala").value), nomi: $("#ov-nomi").value, ordine: $("#ov-ordine").value,
      parziali: $("#ov-parz").checked, avvisi: $("#ov-avv").checked, visibile: $("#ov-vis").checked,
      col: { "*": $("#ov-col-h").value, a: $("#ov-col-a").value },
    };
    store.set("overlay.cfg", n);
    for (const [t, id] of [["*", "#ov-sig-h"], ["a", "#ov-sig-a"]]) {
      const q = sq(t);
      store.set("overlay.sigla." + (q.codice || q.nome || t), $(id).value.trim().toUpperCase());
    }
    overlayInvia(true);
  };
  $$("#dlg-card select, #dlg-card input[type=checkbox], #dlg-card input[type=color]").forEach((el) => el.addEventListener("input", applica));
  $$("#ov-sig-h, #ov-sig-a").forEach((el) => el.addEventListener("input", applica));
  $("#ov-copia").onclick = async () => { try { await navigator.clipboard.writeText(url); toast("URL copiato"); } catch (e) { $("#ov-url").select(); } };
  $("#ov-apri").onclick = () => window.open(url + "?prova", "_blank", "width=960,height=540");
  // accesso da un'altra rete: tunnel della Panchina, indirizzo con la chiave dell'overlay (niente PIN)
  let rigenera = false;
  const remoto = (st) => {
    const el = $("#ov-rem");
    if (!el || !st) return;
    if (!st.attiva) {
      el.innerHTML = `<span class="small">Richiede la Panchina attiva (tunnel Cloudflare). L'indirizzo pubblico cambia a ogni avvio della Panchina: da aggiornare in OBS.</span>
        <button id="ov-rem-on" class="primary">Attiva accesso remoto</button>`;
      $("#ov-rem-on").onclick = async () => {
        const pin = store.get("panchina.pin", "") || String(1000 + Math.floor(Math.random() * 9000));
        try {
          remoto(await api("/api/panchina", { azione: "avvia", pin, qualita: store.get("panchina.qualita", 720) }));
          store.set("panchina.pin", pin);
          await panchinaStato(); PAN.firma = ""; panchinaInvia(true);
        } catch (e) { toast(e.message, true); }
      };
    } else if (st.cloudflared === false) {
      el.innerHTML = `<span class="small">Accesso remoto non disponibile: <b>cloudflared</b> non trovato (cartella <code>bin</code> dell'app).</span>`;
    } else if (!st.overlay_url) {
      el.innerHTML = `<span class="small">Tunnel: ${esc(st.tunnel || "in avvio")}…</span>`;
    } else {
      if ($("#ov-rem-url") && $("#ov-rem-url").value === st.overlay_url) return;
      el.innerHTML = `<div class="row-actions" style="margin:0"><input type="text" readonly id="ov-rem-url" value="${esc(st.overlay_url)}" style="flex:1"><button id="ov-rem-copia">Copia URL</button><button id="ov-rem-key" class="ghost" title="Genera una chiave nuova: l'URL attuale smette di funzionare">Nuova chiave</button></div>
        <span class="small">Valido finché la Panchina resta attiva. La chiave nell'indirizzo sostituisce il PIN e dà accesso solo al punteggio.</span>`;
      $("#ov-rem-copia").onclick = async () => { try { await navigator.clipboard.writeText(st.overlay_url); toast("URL copiato"); } catch (e) { $("#ov-rem-url").select(); } };
      $("#ov-rem-key").onclick = async () => {
        if (!rigenera) { rigenera = true; $("#ov-rem-key").textContent = "Confermare: nuova chiave"; return; }
        rigenera = false;
        remoto(await api("/api/panchina", { azione: "overlay-chiave" }));
        toast("Chiave rigenerata: aggiornare l'URL in OBS");
      };
    }
  };
  const giro = async () => {
    if ($("#dlg").classList.contains("hidden") || !$("#ov-rem")) return clearInterval(OVL.poll);
    remoto(await api("/api/panchina").catch(() => null));
  };
  clearInterval(OVL.poll); OVL.poll = setInterval(giro, 1500); giro();
}
$("#b-overlay").onclick = () => overlayDialogo();

function caricaQR() {
  if (window.qrcode) return Promise.resolve(true);
  return new Promise((ok) => {
    const s = document.createElement("script");
    s.src = "/web/lib/qrcode.js";
    s.onload = () => ok(true); s.onerror = () => ok(false);
    document.head.appendChild(s);
  });
}
async function panchina() {
  const s0 = (await panchinaStato()) || {};
  const pin = s0.pin || store.get("panchina.pin", "") || String(1000 + Math.floor(Math.random() * 9000));
  const lanInit = s0.attiva ? !!s0.lan : !!store.get("panchina.lan", false);
  dialog(`<h2>Panchina</h2>
    <p class="note">Pagina web pubblica in sola lettura con la partita aperta: punteggio, formazioni, numeri, tabellino, ultime azioni con il replay, distribuzione del palleggiatore e video dal vivo durante la registrazione dalla telecamera. Accesso con PIN.</p>
    <div class="pan-g">
      <label>PIN <input type="text" id="pan-pin" inputmode="numeric" maxlength="8" value="${esc(pin)}"></label>
      <label>Video <select id="pan-q">
        <option value="480">480p · Palestra / 4G (25 fps, leggero)</option>
        <option value="720">720p · Standard (30 fps)</option>
        <option value="1080">1080p · Alta (30 fps)</option>
      </select></label>
    </div>
    <label class="chk pan-lan"><input type="checkbox" id="pan-lan" ${lanInit ? "checked" : ""}> Accesso anche in rete locale (stesso Wi-Fi o hotspot, stesso PIN)</label>
    <div id="pan-info" class="pan-info"></div>
    <div class="row-actions"><button id="pan-ferma" class="ghost">Ferma la panchina</button><button id="pan-riavvia" class="ghost hidden" title="Riapre il tunnel sullo stesso indirizzo">Riavvia tunnel</button><button id="pan-nuovo" class="ghost hidden" title="Indirizzo e QR nuovi: i tablet collegati vanno ricollegati">Nuovo indirizzo</button><div class="grow"></div><button onclick="chiudiDialog()">Chiudi</button><button class="primary" id="pan-avvia">${s0.attiva ? "Applica" : "Avvia"}</button></div>`);
  const qDef = String(s0.qualita || store.get("panchina.qualita", 720));
  $("#pan-q").value = ["480", "720", "1080"].includes(qDef) ? qDef : "720";
  $("#pan-ferma").classList.toggle("hidden", !s0.attiva);
  let qrUrl = "";
  const badgeTunnel = (s) => {
    const st = s.tunnel || "in avvio";
    const cls = (st === "non raggiungibile" || st === "fermo" || st.startsWith("errore")) ? "err"
      : (st === "riconnessione" || st === "lento" || st === "in avvio" || st === "in pubblicazione" || st.startsWith("download")) ? "warn" : "ok";
    const ms = s.ping_ms != null ? ` · ${s.ping_ms} ms` : "";
    const proto = s.protocollo ? ` · ${s.protocollo.toUpperCase()}` : "";
    const err = s.tunnel_errore && cls !== "ok" ? `<div class="small err">${esc(s.tunnel_errore)}</div>` : "";
    return `<span class="pan-st ${cls}">${esc(st)}${esc(ms)}${esc(proto)}</span>${err}`;
  };
  const rigaVideo = (s) => {
    if (!s.attiva) return "";
    const h = s.hls;
    if (s.video) {
      const det = h ? ` · ${h.altezza}p @${h.fps} fps (${h.encoder || "x264"}${h.speed != null ? ` · ${h.speed}×` : ""})` : "";
      const avv = h && h.errore ? `<div class="small err">${esc(h.errore)}</div>`
        : h && h.lento ? `<div class="small warn">Codifica in ritardo (${h.speed}×): ridurre la qualità a 480p.</div>` : "";
      return `Video dal vivo: <b>attivo</b><span class="small">${esc(det)}</span>${avv}`;
    }
    if (h && h.errore) return `Video dal vivo: <span class="err">${esc(h.errore)}</span>`;
    if (s.registrazione) return "Registrazione avviata prima della Panchina: video disponibile dalla registrazione successiva.";
    return "Video: nessuna registrazione dalla telecamera. Punteggio, azioni e numeri restano visibili.";
  };
  const disegna = async (s) => {
    if (!s || !$("#pan-info")) return;
    pulsantePanchina(s);
    $("#pan-riavvia").classList.toggle("hidden", !s.attiva || s.cloudflared === false);
    $("#pan-nuovo").classList.toggle("hidden", !s.attiva || s.cloudflared === false);
    if (!s.attiva) {
      qrUrl = "";
      $("#pan-info").innerHTML = `<span class="small">Panchina spenta.</span>`;
      return;
    }
    const tunnel = !s.cloudflared ? `Accesso esterno non disponibile: <b>cloudflared</b> non trovato (cartella <code>bin</code> dell'app).`
      : s.url ? `Indirizzo pubblico: <a href="${esc(s.url)}" target="_blank" rel="noopener">${esc(s.url)}</a> ${badgeTunnel(s)}`
        : `Tunnel: ${badgeTunnel(s)}`;
    const lanRiga = s.lan && s.lan_urls && s.lan_urls.length
      ? `<br><span class="small">Rete locale: ${s.lan_urls.map((u) => `<a href="${esc(u)}" target="_blank" rel="noopener">${esc(u)}</a>`).join(" · ")}</span>`
      : "";
    let qrBox = $("#pan-qr");
    if (!qrBox) {
      $("#pan-info").innerHTML = `<div class="pan-qr" id="pan-qr"></div><div class="pan-t" id="pan-t"></div>`;
      qrBox = $("#pan-qr");
    }
    $("#pan-t").innerHTML = `${tunnel}${lanRiga}<br><span class="small">In questo PC: ${esc(s.locale)}</span><br>${rigaVideo(s)}<br>Collegati: <b>${s.spettatori}</b> · PIN <b>${esc(s.pin)}</b>`;
    const targetQr = s.url || (s.lan_urls && s.lan_urls[0]) || "";
    if (targetQr && targetQr !== qrUrl && (await caricaQR()) && $("#pan-qr")) {
      qrUrl = targetQr;
      const q = qrcode(0, "M"); q.addData(targetQr); q.make();
      $("#pan-qr").innerHTML = q.createSvgTag({ cellSize: 4, margin: 2 });
    } else if (!targetQr) {
      qrUrl = "";
      qrBox.innerHTML = "";
    }
  };
  const giro = async () => { if ($("#dlg").classList.contains("hidden") || !$("#pan-info")) return clearInterval(PAN.poll); disegna(await api("/api/panchina").catch(() => null)); };
  clearInterval(PAN.poll); PAN.poll = setInterval(giro, 1500);
  disegna({ ...s0 });
  $("#pan-avvia").onclick = async () => {
    const p = $("#pan-pin").value.trim();
    if (!/^\d{4,8}$/.test(p)) return toast("Il PIN deve avere da 4 a 8 cifre", true);
    const q = Number($("#pan-q").value), lan = $("#pan-lan").checked;
    store.set("panchina.pin", p); store.set("panchina.qualita", q); store.set("panchina.lan", lan);
    try {
      const s = await api("/api/panchina", { azione: "avvia", pin: p, qualita: q, lan });
      PAN.attiva = true; PAN.firma = ""; panchinaInvia(true);
      $("#pan-avvia").textContent = "Applica"; $("#pan-ferma").classList.remove("hidden");
      disegna({ ...s, cloudflared: (await api("/api/panchina")).cloudflared });
    } catch (e) { toast(e.message, true); }
  };
  $("#pan-riavvia").onclick = async () => {
    qrUrl = "";
    try {
      const s = await api("/api/panchina", { azione: "riavvia-tunnel" });
      toast(s.url ? "Tunnel Cloudflare riavviato sullo stesso indirizzo" : "Tunnel Cloudflare riavviato: indirizzo in arrivo");
      disegna({ ...s, cloudflared: true });
    } catch (e) { toast(e.message, true); }
  };
  let nuovoArmato = 0;
  $("#pan-nuovo").onclick = async () => {
    const b = $("#pan-nuovo");
    if (Date.now() - nuovoArmato > 4000) {          // secondo clic entro 4 s: l'indirizzo vecchio smette di funzionare
      nuovoArmato = Date.now(); b.textContent = "Confermare nuovo indirizzo";
      setTimeout(() => { if ($("#pan-nuovo")) $("#pan-nuovo").textContent = "Nuovo indirizzo"; }, 4000);
      return;
    }
    nuovoArmato = 0; b.textContent = "Nuovo indirizzo"; qrUrl = "";
    try {
      const s = await api("/api/panchina", { azione: "nuovo-indirizzo" });
      toast("Indirizzo nuovo in arrivo: i tablet vanno ricollegati con il QR nuovo");
      disegna({ ...s, cloudflared: true });
    } catch (e) { toast(e.message, true); }
  };
  $("#pan-ferma").onclick = async () => {
    await api("/api/panchina", { azione: "ferma" }).catch(() => {});
    PAN.attiva = false; $("#pan-ferma").classList.add("hidden"); $("#pan-riavvia").classList.add("hidden"); $("#pan-nuovo").classList.add("hidden"); $("#pan-avvia").textContent = "Avvia";
    disegna(await api("/api/panchina").catch(() => null));
  };
}
$("#b-panchina").onclick = () => panchina();
panchinaStato();
setInterval(() => { if (PAN.attiva) panchinaStato(); }, 10000);
