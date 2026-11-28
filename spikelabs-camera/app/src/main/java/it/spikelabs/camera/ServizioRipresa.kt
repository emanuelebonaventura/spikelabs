package it.spikelabs.camera

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.net.wifi.WifiManager
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.PowerManager
import android.util.Log
import android.view.Surface

/**
 * Servizio in primo piano che tiene accese ripresa e trasmissione (decisione dell'utente 2026-10-25: "a me
 * interessa che l'app non si chiuda o che non si interrompa il video, è la cosa più importante").
 *
 * Prima ripresa e trasmissione stavano nella schermata e si fermavano a ogni pausa (tasto Home, tendina delle
 * notifiche, chiamata, schermo spento). Ora:
 * - continuano con l'app in secondo piano, lo schermo spento o la schermata chiusa dall'elenco delle app;
 * - si fermano solo con "Interrompi" nella notifica fissa;
 * - CPU sveglia (wake lock parziale), Wi-Fi a bassa latenza, annunci del PC ricevuti anche a schermo spento;
 * - controllo ogni 2 s: se l'encoder non dà fotogrammi da 4 s (camera presa da un'altra app, errore) la
 *   ripresa si riavvia da sola; la trasmissione resta collegata e riparte da un fotogramma chiave.
 * Nella registrazione sul PC un'interruzione breve è un tratto fermo, i timecode non si spostano ([Orologio]).
 */
class ServizioRipresa : Service() {
    var abbinamento: Abbinamento? = null
        private set
    var ripresa: Ripresa? = null
        private set
    var trasmettitore: Trasmettitore? = null
        private set
    @Volatile var errore = ""
    /** Camera lasciata ad altri (scansione del QR): il controllo non la riprende. */
    @Volatile var sospesa = false
        private set
    var riavvii = 0
        private set
    /** Schermo scuro chiesto dal PC: la schermata lo applica ([richiestaScuro] cambia a ogni comando). */
    @Volatile var scuroChiesto = false
        private set
    @Volatile var richiestaScuro = 0
        private set
    /** Schermo scuro attivo nella schermata (lo imposta la schermata, va al PC nelle risposte). */
    @Volatile var scuroAttivo = false

    private val muxer = TsMuxer()
    /** Registrazione sul telefono (da sola o copia di riserva di quella del PC). */
    val registratore by lazy { RegistratoreLocale(this) }
    private val serverFile by lazy {
        ServerFile(this, { abbinamento?.chiave }, { registratore.nomeFile })
    }
    private val principale = Handler(Looper.getMainLooper())
    private var anteprima: Surface? = null
    private var sveglia: PowerManager.WakeLock? = null
    private var wifi: WifiManager.WifiLock? = null
    private var multicast: WifiManager.MulticastLock? = null
    private var tAvvio = 0L

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onCreate() {
        super.onCreate()
        istanza = this
        Orologio.prepara(this)
        val canale = NotificationChannel(CANALE, "Trasmissione", NotificationManager.IMPORTANCE_LOW)
        getSystemService(NotificationManager::class.java).createNotificationChannel(canale)
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (intent?.action == AZIONE_STOP) {
            prefsRec().edit().remove("rec").apply()      // "Interrompi" ferma anche la registrazione sul telefono
            ferma()
            stopForeground(STOP_FOREGROUND_REMOVE)
            stopSelf()
            return START_NOT_STICKY
        }
        try {
            startForeground(NOTIFICA, notifica(), ServiceInfo.FOREGROUND_SERVICE_TYPE_CAMERA)
        } catch (e: Exception) {
            // Android non permette di aprire la camera da un servizio riavviato in secondo piano: si aspetta l'app
            Log.w(TAG, "servizio in primo piano non avviato: ${e.message}")
            stopSelf()
            return START_NOT_STICKY
        }
        if (sveglia == null) {
            sveglia = getSystemService(PowerManager::class.java)
                .newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "spikelabs:ripresa").apply { setReferenceCounted(false); acquire() }
            val wm = getSystemService(WifiManager::class.java)
            wifi = wm.createWifiLock(WifiManager.WIFI_MODE_FULL_LOW_LATENCY, "spikelabs:rete").apply { setReferenceCounted(false); acquire() }
            multicast = wm.createMulticastLock("spikelabs").apply { setReferenceCounted(false); acquire() }
        }
        abbinamento = Abbinamento.leggi(this)
        if (trasmettitore == null) avviaTrasmissione()
        serverFile.avvia()
        if (ripresa == null && !sospesa) avviaRipresa()
        if (!registratore.attivo) prefsRec().getString("rec", null)?.let { m ->
            runCatching { RegistratoreLocale.Motivo.valueOf(m) }.getOrNull()?.let { registra(it) }
        }
        principale.removeCallbacks(controllo)
        principale.postDelayed(controllo, 2000)
        // START_STICKY: se Android chiude il processo per memoria lo riavvia (la ripresa riparte dal servizio)
        return START_STICKY
    }

    override fun onDestroy() {
        ferma()
        istanza = null
        super.onDestroy()
    }

    // ---- comandi dalla schermata
    fun impostaAnteprima(s: Surface?) {
        anteprima = s
        ripresa?.cambiaAnteprima(s)
    }

    /** Lascia la camera (scansione del QR) o la riprende; la trasmissione resta collegata. */
    fun sospendi(si: Boolean) {
        sospesa = si
        if (si) {
            ripresa?.ferma(); ripresa = null
        } else if (ripresa == null) {
            principale.postDelayed({ if (istanza != null && ripresa == null && !sospesa) avviaRipresa() }, 300)
        }
    }

    fun cambiaAbbinamento(ab: Abbinamento) {
        abbinamento = ab
        trasmettitore?.ferma()
        trasmettitore = null
        avviaTrasmissione()
        aggiornaNotifica()
    }

    fun cambiaFps() {
        ripresa?.ferma()
        ripresa = null
        // la camera si chiude in modo asincrono: si riapre poco dopo; la trasmissione resta collegata
        principale.postDelayed({ if (istanza != null && ripresa == null) avviaRipresa() }, 500)
    }

    /** Obiettivo (P principale, G grandangolo): ricrea la ripresa (~1 s di flusso fermo), come il cambio di fps.
     *  Non durante una registrazione sul telefono (gli fps potrebbero cambiare a metà file). */
    fun cambiaObiettivo(codice: String): String? {
        val o = Ripresa.obiettivi(this).firstOrNull { it.codice == codice } ?: return "Obiettivo non disponibile"
        if (o.codice == obiettivoScelto().codice) return null
        if (registratore.attivo) return "Obiettivo non modificabile durante la registrazione"
        prefs().edit().putString("obiettivo", o.codice).apply()
        cambiaFps()
        return null
    }

    /** Zoom digitale sull'obiettivo: si applica subito, senza fermare ripresa e trasmissione. */
    fun impostaZoom(z: Float) {
        val v = z.coerceIn(1f, obiettivoScelto().zoomMax)
        prefs().edit().putFloat("zoom", v).apply()
        ripresa?.impostaZoom(v)
    }

    fun zoomScelto() = prefs().getFloat("zoom", 1f).coerceIn(1f, obiettivoScelto().zoomMax)

    fun obiettivoScelto(): Ripresa.Obiettivo =
        Ripresa.obiettivo(this, prefs().getString("obiettivo", "P")) ?: Ripresa.Obiettivo("P", "Principale", "0", 1f, 1f, 1f, listOf(30))

    private fun prefs() = getSharedPreferences("impostazioni", Context.MODE_PRIVATE)

    /** Comandi dal PC (annunci): fps 30/60, obiettivo (cam=P|G), zoom (1-4), schermo scuro, registrazione sul telefono (1 = da sola, R = copia di
     *  riserva della registrazione del PC, 0 = ferma; 0R = ferma solo se è una copia di riserva).
     *  Arrivano dal filo della rete, si eseguono sul principale. */
    private fun comandoPc(c: Map<String, String>) = principale.post {
        c["fps"]?.toIntOrNull()?.let { fps ->
            if (fps in obiettivoScelto().fps && fps != (ripresa?.fps ?: fpsScelti()) && !registratore.attivo) {
                prefs().edit().putInt("fps", fps).apply()
                cambiaFps()
            }
        }
        c["cam"]?.let { cambiaObiettivo(it) }
        c["zoom"]?.toFloatOrNull()?.let { impostaZoom(it) }
        c["scuro"]?.let {
            scuroChiesto = it == "1"
            richiestaScuro++
        }
        when (c["rec"]) {
            "1" -> registra(RegistratoreLocale.Motivo.TELEFONO)
            "R" -> registra(RegistratoreLocale.Motivo.RISERVA)
            "0" -> fermaRegistrazione()
            "0R" -> if (registratore.motivo == RegistratoreLocale.Motivo.RISERVA) fermaRegistrazione()
        }
    }

    /** La registrazione in corso si ricorda: se l'app si chiude (crash, Android) riparte registrando, in un file nuovo. */
    fun registra(m: RegistratoreLocale.Motivo) {
        if (registratore.avvia(m, ripresa?.fps ?: fpsScelti())) {
            ripresa?.richiediChiave()
            prefsRec().edit().putString("rec", registratore.motivo?.name).apply()
        }
        aggiornaNotifica()
    }

    fun fermaRegistrazione() {
        registratore.ferma()
        prefsRec().edit().remove("rec").apply()
        aggiornaNotifica()
    }

    private fun prefsRec() = getSharedPreferences("registrazione", Context.MODE_PRIVATE)

    private fun statoPerPc(): String {
        val acceso = getSystemService(PowerManager::class.java)?.isInteractive != false
        val r = registratore
        val rec = when (r.motivo) { RegistratoreLocale.Motivo.TELEFONO -> "1"; RegistratoreLocale.Motivo.RISERVA -> "R"; null -> "0" }
        return "fps=${ripresa?.fps ?: fpsScelti()} scuro=${if (scuroAttivo) 1 else 0} schermo=${if (acceso) 1 else 0} " +
            "disp=${obiettivoScelto().fps.joinToString(",")} cam=${obiettivoScelto().codice} " +
            "cams=${Ripresa.obiettivi(this).joinToString(",") { it.codice }} " +
            "zoom=${"%.2f".format(java.util.Locale.ROOT, ripresa?.zoom ?: zoomScelto())} " +
            "zmax=${"%.1f".format(java.util.Locale.ROOT, obiettivoScelto().zoomMax)} rec=$rec recs=${r.secondi} " +
            "libero=${"%.1f".format(java.util.Locale.ROOT, RegistratoreLocale.spazioLiberoGb(this))} http=${ServerFile.PORTA}" +
            (if (r.errore.isNotEmpty()) " recerr=1" else "")
    }

    /** fps voluti se l'obiettivo li ha (il grandangolo del moto g86 solo 30): tornando al principale tornano i 60. */
    fun fpsScelti(): Int {
        val disp = obiettivoScelto().fps
        val voluti = prefs().getInt("fps", 30)
        return if (voluti in disp) voluti else disp.firstOrNull() ?: 30
    }

    // ---- interno
    private fun avviaTrasmissione() {
        val ab = abbinamento ?: return
        trasmettitore = Trasmettitore(ab, { ripresa?.richiediChiave() }, ::comandoPc, ::statoPerPc).also { it.avvia() }
    }

    private fun avviaRipresa() {
        errore = ""
        tAvvio = System.currentTimeMillis()
        val fps = fpsScelti()
        val r = Ripresa(this, anteprima, fps, obiettivoScelto(), zoomScelto(),
            suFotogramma = { dati, pts, chiave ->
                trasmettitore?.invia(muxer.fotogramma(dati, pts, chiave), chiave)
                registratore.scrivi(dati, pts, chiave, fps)
            },
            suErrore = { m -> errore = m; Log.w(TAG, m) })
        ripresa = r
        r.avvia()
        trasmettitore?.let { ripresa?.richiediChiave() }
    }

    private val controllo = object : Runnable {
        override fun run() {
            val r = ripresa
            val ora = System.currentTimeMillis()
            if (r != null && ora - r.ultimoFotogramma < 2000) errore = ""      // i fotogrammi escono: niente errore
            if (r == null && !sospesa && istanza != null) {
                avviaRipresa()                       // ripresa caduta e non ripartita: si riprova
            } else if (r != null && ora - tAvvio > 5000 && ora - maxOf(r.ultimoFotogramma, tAvvio) > 4000) {
                Log.w(TAG, "nessun fotogramma da 4 s: ripresa riavviata ($errore)")
                riavvii++
                r.ferma()
                ripresa = null
                principale.postDelayed({ if (istanza != null && ripresa == null) avviaRipresa() }, 800)
            }
            aggiornaNotifica()
            principale.postDelayed(this, 2000)
        }
    }

    private var testoNotifica = ""

    private fun aggiornaNotifica() {
        val t = testoStato()
        if (t == testoNotifica) return
        testoNotifica = t
        getSystemService(NotificationManager::class.java).notify(NOTIFICA, notifica())
    }

    fun testoStato(): String {
        val tx = trasmettitore?.stato ?: return if (abbinamento == null) "Non abbinato" else "Avvio"
        val fps = ripresa?.fps ?: fpsScelti()
        val rec = if (registratore.attivo) "REC ${durata(registratore.secondi)} · " else ""
        return rec + when {
            tx.collegato -> "Live · " + (when (tx.rete) { Trasmettitore.Rete.USB, Trasmettitore.Rete.ADB -> "Cavo USB"; Trasmettitore.Rete.WIFI -> "Wi-Fi"; else -> "Rete" }) + " · $fps fps" + ottica()
            tx.destinazione.isNotEmpty() -> "Collegamento a ${abbinamento?.nomePc}"
            else -> "Ricerca di ${abbinamento?.nomePc}"
        }
    }

    /** " · Grandangolo · 1.5x" (niente con principale a 1x). */
    fun ottica(): String {
        val o = obiettivoScelto()
        val z = ripresa?.zoom ?: zoomScelto()
        return (if (o.codice == "G") " · Grandangolo" else "") + (if (z > 1.01f) " · ${"%.1f".format(java.util.Locale.ROOT, z)}x" else "")
    }

    private fun durata(s: Long) = if (s >= 3600) "%d:%02d:%02d".format(s / 3600, s / 60 % 60, s % 60) else "%d:%02d".format(s / 60, s % 60)

    private fun notifica(): Notification {
        val apri = PendingIntent.getActivity(this, 0, Intent(this, MainActivity::class.java)
            .addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP), PendingIntent.FLAG_IMMUTABLE)
        val stop = PendingIntent.getService(this, 1, Intent(this, ServizioRipresa::class.java).setAction(AZIONE_STOP),
            PendingIntent.FLAG_IMMUTABLE)
        return Notification.Builder(this, CANALE)
            .setSmallIcon(R.drawable.icona_notifica)
            .setContentTitle("SpikeLabs Camera")
            .setContentText(testoNotifica.ifEmpty { "Trasmissione attiva" })
            .setOngoing(true)
            .setContentIntent(apri)
            .addAction(Notification.Action.Builder(null, "Interrompi", stop).build())
            .setForegroundServiceBehavior(Notification.FOREGROUND_SERVICE_IMMEDIATE)
            .build()
    }

    private fun ferma() {
        principale.removeCallbacks(controllo)
        registratore.ferma()
        serverFile.ferma()
        trasmettitore?.ferma(); trasmettitore = null
        ripresa?.ferma(); ripresa = null
        runCatching { sveglia?.release() }; sveglia = null
        runCatching { wifi?.release() }; wifi = null
        runCatching { multicast?.release() }; multicast = null
    }

    companion object {
        private const val TAG = "SpikeLabsCamera"
        private const val CANALE = "trasmissione"
        private const val NOTIFICA = 1
        const val AZIONE_STOP = "it.spikelabs.camera.STOP"

        /** Il servizio in esecuzione (stesso processo dell'app): la schermata lo legge per anteprima e stato. */
        @Volatile var istanza: ServizioRipresa? = null
            private set

        fun avvia(ctx: Context) = ctx.startForegroundService(Intent(ctx, ServizioRipresa::class.java))
    }
}
