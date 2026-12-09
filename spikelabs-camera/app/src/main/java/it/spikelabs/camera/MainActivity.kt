package it.spikelabs.camera

import android.Manifest
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.PackageManager
import android.content.res.ColorStateList
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.net.Uri
import android.os.BatteryManager
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.PowerManager
import android.provider.Settings
import android.view.Gravity
import android.view.MotionEvent
import android.view.ScaleGestureDetector
import android.view.SurfaceHolder
import android.view.SurfaceView
import android.view.View
import android.view.WindowManager
import android.widget.FrameLayout
import android.widget.ImageButton
import android.widget.LinearLayout
import android.widget.TextView
import androidx.activity.ComponentActivity
import androidx.activity.result.contract.ActivityResultContracts
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import com.journeyapps.barcodescanner.ScanContract
import com.journeyapps.barcodescanner.ScanOptions

/**
 * SpikeLabs Camera: il telefono come telecamera di SpikeLabs.
 * Riprende, codifica e trasmette al PC via SRT; non registra niente sul telefono.
 *
 * Schermata: anteprima a tutto schermo, in alto a sinistra lo stato (pallino + "Live · Cavo USB · 60 fps"),
 * in alto a destra batteria e temperatura, a destra quattro pulsanti a icona (QR, fps, blocco esposizione
 * e fuoco, schermo scuro). Senza abbinamento, al centro una scheda con l'unico passo da fare.
 *
 * Ripresa e trasmissione stanno in [ServizioRipresa]: questa schermata le avvia, mostra l'anteprima e lo stato,
 * ma uscendo (Home, notifiche, schermo spento) non le ferma. Si fermano solo con "Interrompi" nella notifica.
 */
class MainActivity : ComponentActivity() {
    private lateinit var superficie: SurfaceView
    private lateinit var pallino: View
    private lateinit var stato: TextView
    private lateinit var batteriaTesto: TextView
    private lateinit var bFps: TextView
    private lateinit var bObiettivo: TextView
    private lateinit var bBlocca: ImageButton
    private lateinit var bRec: TextView
    private lateinit var schedaAbbina: LinearLayout
    private lateinit var avviso: TextView
    private lateinit var scuro: FrameLayout
    private lateinit var scuroStato: TextView
    private lateinit var bRegistrazioni: TextView
    private lateinit var pannelloReg: FrameLayout
    private var ultimoContoReg = 0L

    private var abbinamento: Abbinamento? = null
    private var superficiePronta = false
    private var errore = ""
    private var avvisoFino = 0L
    private var richiestaScuroVista = 0          // un comando arrivato a schermo spento si applica alla riaccensione
    private val ui = Handler(Looper.getMainLooper())
    private val prefs by lazy { getSharedPreferences("impostazioni", Context.MODE_PRIVATE) }
    private val servizio get() = ServizioRipresa.istanza
    private val ripresa get() = servizio?.ripresa

    private val scansione = registerForActivityResult(ScanContract()) { r ->
        servizio?.sospendi(false)                    // lo scanner ha finito con la camera
        val testo = r.contents ?: return@registerForActivityResult
        val ab = Abbinamento.daQr(testo)
        if (ab == null) {
            mostraAvviso("QR non riconosciuto")
        } else {
            ab.salva(this)
            abbinamento = ab
            errore = ""
            servizio?.cambiaAbbinamento(ab)
            mostraAvviso("Abbinato a ${ab.nomePc}")
        }
    }

    private var permessiChiesto = false

    private val permessi = registerForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) {
        if (checkSelfPermission(Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED) avvia()
        else errore = "Permesso camera negato"
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        WindowCompat.setDecorFitsSystemWindows(window, false)
        WindowInsetsControllerCompat(window, window.decorView).apply {
            hide(WindowInsetsCompat.Type.systemBars())
            systemBarsBehavior = WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
        }
        Orologio.prepara(this)
        abbinamento = Abbinamento.leggi(this)
        setContentView(costruisci())
    }

    override fun onResume() {
        super.onResume()
        val mancano = listOf(Manifest.permission.CAMERA, Manifest.permission.POST_NOTIFICATIONS)
            .filter { checkSelfPermission(it) != PackageManager.PERMISSION_GRANTED }
        if (checkSelfPermission(Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED) avvia()
        if (mancano.isNotEmpty() && !permessiChiesto) {
            permessiChiesto = true
            permessi.launch(mancano.toTypedArray())
        }
        ui.post(aggiorna)
    }

    override fun onPause() {
        super.onPause()
        ui.removeCallbacks(aggiorna)              // ripresa e trasmissione continuano nel servizio
    }

    // ---- servizio di ripresa
    private fun fpsScelti() = servizio?.fpsScelti() ?: prefs.getInt("fps", 30)

    /** Avvia il servizio (se non c'è già) e gli dà la superficie dell'anteprima. */
    private fun avvia() {
        if (checkSelfPermission(Manifest.permission.CAMERA) != PackageManager.PERMISSION_GRANTED) return
        if (servizio == null) ServizioRipresa.avvia(this)
        chiediBatteriaSenzaLimiti()
        collegaAnteprima()
    }

    /** Il servizio nasce in modo asincrono: si aspetta che ci sia, poi gli si passa la superficie. */
    private fun collegaAnteprima(tentativi: Int = 20) {
        val s = servizio
        if (s == null) {
            if (tentativi > 0) ui.postDelayed({ collegaAnteprima(tentativi - 1) }, 100)
            return
        }
        s.impostaAnteprima(if (superficiePronta) superficie.holder.surface else null)
    }

    /** Una volta sola: chiede ad Android di non limitare l'app col risparmio energetico (finestra di sistema). */
    private fun chiediBatteriaSenzaLimiti() {
        val pm = getSystemService(PowerManager::class.java) ?: return
        if (pm.isIgnoringBatteryOptimizations(packageName) || prefs.getBoolean("batteriaChiesta", false)) return
        prefs.edit().putBoolean("batteriaChiesta", true).apply()
        runCatching {
            startActivity(Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, Uri.parse("package:$packageName")))
        }
    }

    // ---- stato a schermo, ogni mezzo secondo
    private val aggiorna = object : Runnable {
        override fun run() {
            val ab = abbinamento
            val tx = servizio?.trasmettitore?.stato
            val fps = ripresa?.fps ?: fpsScelti()
            val err = errore.ifEmpty { servizio?.errore ?: "" }
            val (testo, colore) = when {
                err.isNotEmpty() -> err to COL_ERR
                ab == null -> "Non abbinato" to COL_WARN
                tx == null -> "Avvio" to COL_TENUE
                tx.collegato -> {
                    val rete = when (tx.rete) { Trasmettitore.Rete.USB, Trasmettitore.Rete.ADB -> "Cavo USB"; Trasmettitore.Rete.WIFI -> "Wi-Fi"; else -> "Rete" }
                    "Live · $rete · $fps fps${servizio?.ottica() ?: ""}" to COL_OK
                }
                tx.destinazione.isNotEmpty() -> "Collegamento a ${ab.nomePc}" to COL_WARN
                else -> "Ricerca di ${ab.nomePc}" to COL_WARN
            }
            val reg = servizio?.registratore
            val rec = reg?.attivo == true
            val testoRec = if (rec) "REC ${durata(reg!!.secondi)} · " else ""
            stato.text = testoRec + testo
            (pallino.background as GradientDrawable).setColor(colore)
            scuroStato.text = testoRec + testo
            scuroStato.setTextColor(colore)
            schedaAbbina.visibility = if (ab == null) View.VISIBLE else View.GONE
            batteriaTesto.text = batteria()
            bFps.text = "$fps"
            val ob = servizio?.obiettivoScelto()?.codice ?: prefs.getString("obiettivo", "P")
            bObiettivo.text = if (ob == "G") "GA" else "1×"
            (bObiettivo.background as GradientDrawable).setColor(if (ob == "G") COL_ACCENTO else COL_PULSANTE)
            bObiettivo.setTextColor(if (ob == "G") COL_SU_ACCENTO else COL_TESTO)
            bRec.text = if (rec) "■" else "●"
            bRec.setTextColor(if (rec) COL_TESTO else COL_REC)
            (bRec.background as GradientDrawable).setColor(if (rec) COL_REC_SFONDO else COL_PULSANTE)
            reg?.errore?.takeIf { it.isNotEmpty() }?.let { mostraAvviso(it); reg.errore = "" }
            val bloccata = ripresa?.bloccata == true
            bBlocca.setImageResource(if (bloccata) R.drawable.ic_lucchetto else R.drawable.ic_lucchetto_aperto)
            bBlocca.imageTintList = ColorStateList.valueOf(if (bloccata) COL_SU_ACCENTO else COL_TESTO)
            (bBlocca.background as GradientDrawable).setColor(if (bloccata) COL_ACCENTO else COL_PULSANTE)
            servizio?.let { s ->               // schermo scuro chiesto dal PC
                if (s.richiestaScuro != richiestaScuroVista) {
                    richiestaScuroVista = s.richiestaScuro
                    schermoScuro(s.scuroChiesto)
                }
                s.scuroAttivo = scuro.visibility == View.VISIBLE
            }
            if (System.currentTimeMillis() - ultimoContoReg > 5000) {      // conteggio ogni 5 s (lettura della cartella)
                ultimoContoReg = System.currentTimeMillis()
                val f = fileRegistrazioni()
                bRegistrazioni.text = if (f.isEmpty()) "Registrazioni: nessuna"
                    else "Registrazioni: ${f.size} · ${gb(f.sumOf { it.length() })}"
            }
            if (avviso.visibility == View.VISIBLE && System.currentTimeMillis() > avvisoFino) avviso.visibility = View.GONE
            ui.postDelayed(this, 500)
        }
    }

    private fun batteria(): String {
        val i = registerReceiver(null, IntentFilter(Intent.ACTION_BATTERY_CHANGED)) ?: return ""
        val liv = i.getIntExtra(BatteryManager.EXTRA_LEVEL, -1) * 100 / i.getIntExtra(BatteryManager.EXTRA_SCALE, 100).coerceAtLeast(1)
        val carica = i.getIntExtra(BatteryManager.EXTRA_PLUGGED, 0) != 0
        val caldo = (getSystemService(PowerManager::class.java)?.currentThermalStatus ?: 0) >= PowerManager.THERMAL_STATUS_MODERATE
        return (if (caldo) "Temperatura alta · " else "") + "$liv%" + (if (carica) " ⚡" else "")
    }

    private fun mostraAvviso(t: String) {
        avviso.text = t
        avviso.visibility = View.VISIBLE
        avvisoFino = System.currentTimeMillis() + 2500
    }

    // ---- interfaccia
    private fun costruisci(): View {
        val radice = FrameLayout(this).apply { setBackgroundColor(Color.BLACK) }

        // anteprima 16:9 al centro
        superficie = SurfaceView(this)
        superficie.holder.setFixedSize(1920, 1080)
        superficie.holder.addCallback(object : SurfaceHolder.Callback {
            override fun surfaceCreated(h: SurfaceHolder) { superficiePronta = true; collegaAnteprima() }
            override fun surfaceChanged(h: SurfaceHolder, f: Int, w: Int, hh: Int) {}
            // la superficie sparisce: il servizio smette di disegnarci ma continua a riprendere e trasmettere
            override fun surfaceDestroyed(h: SurfaceHolder) { superficiePronta = false; servizio?.impostaAnteprima(null) }
        })
        val cornice = object : FrameLayout(this) {
            override fun onMeasure(wm: Int, hm: Int) {
                val w = MeasureSpec.getSize(wm); val h = MeasureSpec.getSize(hm)
                val (lw, lh) = if (w * 9 > h * 16) (h * 16 / 9) to h else w to (w * 9 / 16)
                super.onMeasure(MeasureSpec.makeMeasureSpec(lw, MeasureSpec.EXACTLY), MeasureSpec.makeMeasureSpec(lh, MeasureSpec.EXACTLY))
            }
        }
        cornice.addView(superficie, FrameLayout.LayoutParams(-1, -1))
        // zoom digitale con due dita sull'anteprima (1x-4x); si applica senza interrompere la ripresa
        val pizzico = ScaleGestureDetector(this, object : ScaleGestureDetector.SimpleOnScaleGestureListener() {
            override fun onScale(d: ScaleGestureDetector): Boolean {
                val s = servizio ?: return false
                s.impostaZoom(s.zoomScelto() * d.scaleFactor)
                mostraAvviso("Zoom ${"%.1f".format(java.util.Locale.ROOT, s.zoomScelto())}×")
                return true
            }
        })
        superficie.setOnTouchListener { _, e: MotionEvent -> pizzico.onTouchEvent(e); true }
        radice.addView(cornice, FrameLayout.LayoutParams(-2, -2, Gravity.CENTER))

        // stato in alto a sinistra: pallino colorato + testo breve
        val chip = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            setPadding(dp(14), dp(8), dp(16), dp(8))
            background = tondo(COL_VELO, 20)
        }
        pallino = View(this).apply { background = GradientDrawable().apply { shape = GradientDrawable.OVAL; setColor(COL_WARN) } }
        chip.addView(pallino, LinearLayout.LayoutParams(dp(10), dp(10)).apply { rightMargin = dp(10) })
        stato = TextView(this).apply { textSize = 14f; setTextColor(COL_TESTO); typeface = Typeface.create("sans-serif-medium", Typeface.NORMAL) }
        chip.addView(stato)
        radice.addView(chip, FrameLayout.LayoutParams(-2, -2, Gravity.TOP or Gravity.START).apply { setMargins(dp(20), dp(16), 0, 0) })

        // batteria in alto a destra
        batteriaTesto = TextView(this).apply {
            textSize = 13f; setTextColor(COL_TENUE)
            setPadding(dp(12), dp(6), dp(12), dp(6)); background = tondo(COL_VELO, 16)
        }
        radice.addView(batteriaTesto, FrameLayout.LayoutParams(-2, -2, Gravity.TOP or Gravity.END).apply { setMargins(0, dp(16), dp(20), 0) })

        // pulsanti a icona sul lato destro
        val colonna = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL; gravity = Gravity.CENTER }
        val bQr = icona(R.drawable.ic_qr, "Abbina con il QR") { scansionaQr() }
        bFps = TextView(this).apply {
            gravity = Gravity.CENTER; textSize = 15f; setTextColor(COL_TESTO)
            typeface = Typeface.create("sans-serif-medium", Typeface.NORMAL)
            background = tondo(COL_PULSANTE, 28)
            contentDescription = "Fotogrammi al secondo"
            setOnClickListener { cambiaFps() }
        }
        bObiettivo = TextView(this).apply {
            gravity = Gravity.CENTER; textSize = 14f; setTextColor(COL_TESTO)
            typeface = Typeface.create("sans-serif-medium", Typeface.NORMAL)
            background = tondo(COL_PULSANTE, 28)
            contentDescription = "Obiettivo: principale o grandangolo"
            tooltipText = "Obiettivo: principale (1×) o grandangolo (GA)"
            setOnClickListener { cambiaObiettivo() }
        }
        bBlocca = icona(R.drawable.ic_lucchetto_aperto, "Blocca esposizione e fuoco") { ripresa?.let { it.blocca(!it.bloccata) } }
        val bScuro = icona(R.drawable.ic_luna, "Schermo scuro") { schermoScuro(true) }
        bRec = TextView(this).apply {
            gravity = Gravity.CENTER; textSize = 22f; setTextColor(COL_REC)
            background = tondo(COL_PULSANTE, 28)
            contentDescription = "Registrazione sul telefono"
            setOnClickListener { registrazione() }
        }
        listOf(bRec, bQr, bObiettivo, bFps, bBlocca, bScuro).forEach {
            // sei pulsanti: più piccoli, così la colonna non arriva alla batteria in alto
            colonna.addView(it, LinearLayout.LayoutParams(dp(46), dp(46)).apply { setMargins(0, dp(4), 0, dp(4)) })
        }
        radice.addView(colonna, FrameLayout.LayoutParams(-2, -2, Gravity.END or Gravity.CENTER_VERTICAL).apply { rightMargin = dp(20) })

        // scheda al centro finché il telefono non è abbinato
        schedaAbbina = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER_HORIZONTAL
            setPadding(dp(28), dp(24), dp(28), dp(24))
            background = tondo(COL_SCHEDA, 28)
            visibility = View.GONE
            minimumWidth = dp(380)
        }
        schedaAbbina.addView(TextView(this).apply {
            text = "Abbinamento con SpikeLabs"; textSize = 20f; setTextColor(COL_TESTO)
            typeface = Typeface.create("sans-serif-medium", Typeface.NORMAL); gravity = Gravity.CENTER
        }, LinearLayout.LayoutParams(-2, -2))
        schedaAbbina.addView(TextView(this).apply {
            text = "Sul PC: Registrazione › Telefono Android"; textSize = 14f; setTextColor(COL_TENUE)
            gravity = Gravity.CENTER; setPadding(0, dp(8), 0, dp(18))
        }, LinearLayout.LayoutParams(-2, -2))
        schedaAbbina.addView(TextView(this).apply {
            text = "Scansione QR"; textSize = 15f; setTextColor(COL_SU_ACCENTO); gravity = Gravity.CENTER
            typeface = Typeface.create("sans-serif-medium", Typeface.NORMAL)
            setPadding(dp(24), dp(12), dp(24), dp(12)); background = tondo(COL_ACCENTO, 24)
            setOnClickListener { scansionaQr() }
        }, LinearLayout.LayoutParams(-2, -2))
        radice.addView(schedaAbbina, FrameLayout.LayoutParams(-2, -2, Gravity.CENTER))

        // registrazioni sul telefono, in basso a sinistra: elenco con eliminazione (l'utente 2026-12-05: "per
        // cancellare i video dal telefono non ho opzione nel telefono"; la cartella dell'app, Android/data, da
        // Android 11 non si apre con il gestore file del telefono)
        bRegistrazioni = TextView(this).apply {
            textSize = 13f; setTextColor(COL_TESTO)
            setPadding(dp(14), dp(8), dp(14), dp(8)); background = tondo(COL_VELO, 18)
            setOnClickListener { mostraRegistrazioni() }
        }
        radice.addView(bRegistrazioni, FrameLayout.LayoutParams(-2, -2, Gravity.BOTTOM or Gravity.START).apply { setMargins(dp(20), 0, 0, dp(16)) })
        pannelloReg = FrameLayout(this).apply {
            setBackgroundColor(0xE6000000.toInt()); visibility = View.GONE
            setOnClickListener { visibility = View.GONE }
        }
        radice.addView(pannelloReg, FrameLayout.LayoutParams(-1, -1))

        // avviso breve in basso
        avviso = TextView(this).apply {
            textSize = 14f; setTextColor(COL_TESTO); visibility = View.GONE
            setPadding(dp(16), dp(10), dp(16), dp(10)); background = tondo(COL_SCHEDA, 20)
        }
        radice.addView(avviso, FrameLayout.LayoutParams(-2, -2, Gravity.BOTTOM or Gravity.CENTER_HORIZONTAL).apply { bottomMargin = dp(24) })

        // schermo scuro: la trasmissione continua, lo schermo consuma e scalda meno. Tocco = esce
        scuro = FrameLayout(this).apply {
            setBackgroundColor(Color.BLACK)
            visibility = View.GONE
            setOnClickListener { schermoScuro(false) }
        }
        scuroStato = TextView(this).apply { textSize = 13f; gravity = Gravity.CENTER; alpha = 0.5f }
        scuro.addView(scuroStato, FrameLayout.LayoutParams(-1, -2, Gravity.CENTER))
        radice.addView(scuro, FrameLayout.LayoutParams(-1, -1))
        return radice
    }

    private fun scansionaQr() {
        servizio?.sospendi(true)                     // la camera serve allo scanner
        scansione.launch(ScanOptions().apply {
            setDesiredBarcodeFormats(ScanOptions.QR_CODE)
            setPrompt("")
            setBeepEnabled(false)
            setOrientationLocked(false)
        })
    }

    /** Registrazione sul telefono: per lasciarlo a registrare da solo (senza PC o in Wi-Fi). */
    private fun registrazione() {
        val s = servizio ?: return
        if (s.registratore.attivo) {
            s.fermaRegistrazione()
            mostraAvviso("Registrazione sul telefono fermata")
        } else {
            s.registra(RegistratoreLocale.Motivo.TELEFONO)
            mostraAvviso(if (s.registratore.attivo) "Registrazione sul telefono avviata" else s.registratore.errore.ifEmpty { "Registrazione non avviata" })
            s.registratore.errore = ""
        }
    }

    // ---- registrazioni sul telefono: elenco ed eliminazione
    private fun fileRegistrazioni(): List<java.io.File> =
        RegistratoreLocale.cartella(this).listFiles { f -> f.name.endsWith(".ts") }?.sortedByDescending { it.lastModified() } ?: emptyList()

    private fun gb(b: Long) = if (b >= 1e9) "%.1f GB".format(java.util.Locale.ITALY, b / 1e9) else "%d MB".format(b / 1_000_000)

    private fun inCorso() = servizio?.registratore?.nomeFile

    private fun elimina(f: java.io.File) {
        f.delete()
        java.io.File(f.parentFile, f.name.removeSuffix(".ts") + ".json").delete()
    }

    private fun conferma(titolo: String, testo: String, azione: () -> Unit) {
        android.app.AlertDialog.Builder(this, android.R.style.Theme_DeviceDefault_Dialog_Alert)
            .setTitle(titolo).setMessage(testo)
            .setNegativeButton("Annulla", null)
            .setPositiveButton("Elimina") { _, _ -> azione() }
            .show()
    }

    private fun mostraRegistrazioni() {
        pannelloReg.removeAllViews()
        val lista = fileRegistrazioni()
        val scheda = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(24), dp(20), dp(24), dp(20)); background = tondo(COL_SCHEDA, 24)
            isClickable = true                                 // il tocco sulla scheda non chiude il pannello
        }
        val testa = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL; gravity = Gravity.CENTER_VERTICAL }
        testa.addView(TextView(this).apply {
            text = "Registrazioni sul telefono"; textSize = 18f; setTextColor(COL_TESTO)
            typeface = Typeface.create("sans-serif-medium", Typeface.NORMAL)
        }, LinearLayout.LayoutParams(0, -2, 1f))
        testa.addView(TextView(this).apply {
            text = "Chiudi"; textSize = 14f; setTextColor(COL_ACCENTO); setPadding(dp(12), dp(6), dp(4), dp(6))
            setOnClickListener { pannelloReg.visibility = View.GONE }
        })
        scheda.addView(testa)
        scheda.addView(TextView(this).apply {
            text = "Spazio libero ${"%.0f".format(RegistratoreLocale.spazioLiberoGb(this@MainActivity))} GB · " +
                "Scaricamento sul PC: pannello del telefono › Registrazioni sul telefono"
            textSize = 12f; setTextColor(COL_TENUE); setPadding(0, dp(4), 0, dp(12))
        })
        val elenco = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        val fmt = java.text.SimpleDateFormat("dd/MM/yyyy HH:mm", java.util.Locale.ITALY)
        if (lista.isEmpty()) elenco.addView(TextView(this).apply { text = "Nessuna registrazione"; textSize = 14f; setTextColor(COL_TENUE) })
        for (f in lista) {
            val riga = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL; gravity = Gravity.CENTER_VERTICAL; setPadding(0, dp(6), 0, dp(6)) }
            val corrente = f.name == inCorso()
            val tipo = if (f.name.contains("riserva")) "copia di riserva" else "registrazione"
            riga.addView(TextView(this).apply {
                // inizio della registrazione dal nome del file ("SpikeLabs 2026-12-05 11.08.01"), se no l'ultima modifica
                val inizio = Regex("""(\d{4})-(\d\d)-(\d\d) (\d\d)\.(\d\d)""").find(f.name)?.destructured
                    ?.let { (a, m, g, h, mi) -> "$g/$m/$a $h:$mi" } ?: fmt.format(java.util.Date(f.lastModified()))
                text = "$inizio · $tipo · ${gb(f.length())}" + if (corrente) " · in corso" else ""
                textSize = 14f; setTextColor(if (corrente) COL_REC else COL_TESTO)
            }, LinearLayout.LayoutParams(0, -2, 1f))
            if (!corrente) riga.addView(TextView(this).apply {
                text = "Elimina"; textSize = 13f; setTextColor(COL_ERR)
                setPadding(dp(14), dp(6), dp(14), dp(6)); background = tondo(COL_PULSANTE, 16)
                setOnClickListener {
                    conferma("Elimina registrazione", "${f.name} (${gb(f.length())}) verrà eliminata dal telefono. Operazione non annullabile.") {
                        elimina(f); ultimoContoReg = 0; mostraRegistrazioni(); mostraAvviso("Registrazione eliminata")
                    }
                }
            })
            elenco.addView(riga)
        }
        scheda.addView(android.widget.ScrollView(this).apply { addView(elenco) }, LinearLayout.LayoutParams(-1, 0, 1f))
        val eliminabili = lista.filter { it.name != inCorso() }
        if (eliminabili.size > 1) scheda.addView(TextView(this).apply {
            text = "Elimina tutte (${eliminabili.size} · ${gb(eliminabili.sumOf { it.length() })})"
            textSize = 14f; setTextColor(COL_ERR); gravity = Gravity.CENTER
            setPadding(dp(16), dp(10), dp(16), dp(10)); background = tondo(COL_PULSANTE, 20)
            setOnClickListener {
                conferma("Elimina tutte le registrazioni", "${eliminabili.size} registrazioni (${gb(eliminabili.sumOf { it.length() })}) verranno eliminate dal telefono. Operazione non annullabile.") {
                    eliminabili.forEach { elimina(it) }; ultimoContoReg = 0; mostraRegistrazioni(); mostraAvviso("Registrazioni eliminate")
                }
            }
        }, LinearLayout.LayoutParams(-1, -2).apply { topMargin = dp(12) })
        pannelloReg.addView(scheda, FrameLayout.LayoutParams(dp(560), -1, Gravity.CENTER).apply { setMargins(0, dp(24), 0, dp(24)) })
        pannelloReg.visibility = View.VISIBLE
    }

    private fun durata(s: Long) = if (s >= 3600) "%d:%02d:%02d".format(s / 3600, s / 60 % 60, s % 60) else "%d:%02d".format(s / 60, s % 60)

    private fun cambiaFps() {
        if (servizio?.registratore?.attivo == true) return mostraAvviso("Fps non modificabili durante la registrazione")
        val disp = servizio?.obiettivoScelto()?.fps ?: Ripresa.fpsDisponibili(this)
        val ora = ripresa?.fps ?: fpsScelti()
        val nuovo = if (ora == 60) 30 else 60
        if (nuovo !in disp) return mostraAvviso("$nuovo fps non disponibili a 1080p con questo obiettivo")
        prefs.edit().putInt("fps", nuovo).apply()
        errore = ""
        mostraAvviso("$nuovo fps")
        servizio?.cambiaFps()
    }

    /** Principale ↔ grandangolo (il grandangolo può avere solo 30 fps). */
    private fun cambiaObiettivo() {
        val s = servizio ?: return
        val l = Ripresa.obiettivi(this)
        if (l.size < 2) return mostraAvviso("Grandangolo non disponibile a 1080p")
        val nuovo = if (s.obiettivoScelto().codice == "G") "P" else "G"
        s.cambiaObiettivo(nuovo)?.let { return mostraAvviso(it) }
        errore = ""
        mostraAvviso(if (nuovo == "G") "Grandangolo" else "Obiettivo principale")
    }

    private fun schermoScuro(si: Boolean) {
        scuro.visibility = if (si) View.VISIBLE else View.GONE
        servizio?.scuroAttivo = si
        window.attributes = window.attributes.apply {
            screenBrightness = if (si) 0.01f else WindowManager.LayoutParams.BRIGHTNESS_OVERRIDE_NONE
        }
    }

    private fun icona(res: Int, descrizione: String, azione: () -> Unit) = ImageButton(this).apply {
        setImageResource(res)
        imageTintList = ColorStateList.valueOf(COL_TESTO)
        background = tondo(COL_PULSANTE, 28)
        contentDescription = descrizione
        tooltipText = descrizione
        setOnClickListener { azione() }
    }

    private fun tondo(colore: Int, raggioDp: Int) = GradientDrawable().apply {
        cornerRadius = dp(raggioDp).toFloat(); setColor(colore)
    }

    private fun dp(v: Int) = (v * resources.displayMetrics.density).toInt()

    companion object {
        private val COL_VELO = 0x99000000.toInt()
        private val COL_SCHEDA = 0xF01C1B1D.toInt()
        private val COL_PULSANTE = 0xCC2B292B.toInt()
        private val COL_TESTO = 0xFFE6E1E3.toInt()
        private val COL_TENUE = 0xFFA8A0AC.toInt()
        private val COL_ACCENTO = 0xFF9F86FF.toInt()
        private val COL_SU_ACCENTO = 0xFF1A0056.toInt()
        private val COL_OK = 0xFF7FD89A.toInt()
        private val COL_WARN = 0xFFFFCF70.toInt()
        private val COL_ERR = 0xFFFFB4AB.toInt()
        private val COL_REC = 0xFFFF5A5F.toInt()
        private val COL_REC_SFONDO = 0xFFB3261E.toInt()
    }
}
