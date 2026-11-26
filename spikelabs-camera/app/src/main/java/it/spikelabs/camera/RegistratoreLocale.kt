package it.spikelabs.camera

import android.content.Context
import android.os.Environment
import android.os.StatFs
import org.json.JSONObject
import java.io.BufferedOutputStream
import java.io.File
import java.io.FileOutputStream
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

/**
 * Registrazione sul telefono (richiesta dell'utente 2026-10-29: "lasciare il telefono a registrare da solo, senza
 * essere collegato o collegato tramite Wi-Fi", e copia di riserva anche da collegato).
 *
 * - Stessi fotogrammi che vanno al PC, scritti in MPEG-TS ([TsMuxer]): un file TS resta leggibile anche se l'app
 *   si chiude a metà (un MP4 senza indice no). SpikeLabs lo scarica e lo trasforma in MP4 senza ricodificare.
 * - Tempi = orologio dei fotogrammi ([Orologio]): un'interruzione resta un tratto fermo, la durata non si accorcia.
 * - Accanto al file un .json con l'ora d'inizio (orologio del telefono, ms dal 1970) e il PTS del primo
 *   fotogramma nella scala del flusso: con il primo il PC calcola i timecode dall'orario dei codici, con il
 *   secondo allinea la copia di riserva alla registrazione fatta sul PC.
 * - Cartella dell'app (Movies/SpikeLabs dentro Android/data): niente permessi di archiviazione.
 */
class RegistratoreLocale(private val ctx: Context) {
    enum class Motivo { TELEFONO, RISERVA }

    @Volatile var motivo: Motivo? = null
        private set
    @Volatile var inizioMs = 0L
        private set
    @Volatile var errore = ""
    private var file: File? = null
    private var meta: File? = null
    private var out: BufferedOutputStream? = null
    private var muxer = TsMuxer()
    private var attesaChiave = true
    private var pts0 = -1L
    private var ultimoPts = -1L
    private var fps = 0
    private var byte = 0L
    private var ultimoFlush = 0L
    private var ultimoMeta = 0L

    val attivo get() = motivo != null

    /** Nome del file in scrittura (il server non lo lascia cancellare). */
    val nomeFile: String? get() = if (motivo != null) file?.name else null

    /** Secondi di registrazione (dal primo fotogramma). */
    val secondi: Long get() = if (pts0 >= 0 && ultimoPts >= pts0) (ultimoPts - pts0) / 1_000_000 else 0

    @Synchronized
    fun avvia(m: Motivo, fpsAttuali: Int): Boolean {
        if (motivo != null) {
            if (m == Motivo.TELEFONO) motivo = m       // da riserva a registrazione del telefono: continua lo stesso file
            return true
        }
        if (spazioLiberoGb(ctx) < 2.0) {
            errore = "Spazio insufficiente sul telefono"
            return false
        }
        val dir = cartella(ctx)
        val nome = "SpikeLabs " + SimpleDateFormat("yyyy-MM-dd HH.mm.ss", Locale.ITALY).format(Date()) +
            (if (m == Motivo.RISERVA) " riserva" else "")
        file = File(dir, "$nome.ts")
        meta = File(dir, "$nome.json")
        out = BufferedOutputStream(FileOutputStream(file!!), 1 shl 18)
        muxer = TsMuxer()
        attesaChiave = true
        pts0 = -1; ultimoPts = -1; byte = 0; inizioMs = 0
        fps = fpsAttuali
        motivo = m
        errore = ""
        scriviMeta(false)
        return true
    }

    /** Un fotogramma dell'encoder (stesso formato di quelli mandati al PC). Gira sul filo dell'encoder. */
    @Synchronized
    fun scrivi(dati: ByteArray, ptsUs: Long, chiave: Boolean, fpsAttuali: Int) {
        val o = out ?: return
        if (attesaChiave) {
            if (!chiave) return
            attesaChiave = false
        }
        try {
            if (pts0 < 0) {
                pts0 = ptsUs
                // ora del telefono del primo fotogramma: adesso meno quanto è passato da quando è stato ripreso
                val adesso = Orologio.adessoFlussoUs()
                val ritardoMs = if (adesso != null) (adesso - (ptsUs + TsMuxer.OFFSET_US)) / 1000 else 0
                inizioMs = System.currentTimeMillis() - ritardoMs.coerceIn(0, 5000)
            }
            ultimoPts = ptsUs
            fps = fpsAttuali
            val ts = muxer.fotogramma(dati, ptsUs, chiave)
            o.write(ts)
            byte += ts.size
            val ora = System.currentTimeMillis()
            if (ora - ultimoFlush > 1000) {          // se l'app si chiude di colpo si perde al massimo ~1 s
                o.flush(); ultimoFlush = ora
            }
            if (ora - ultimoMeta > 10_000) {
                ultimoMeta = ora
                scriviMeta(false)
                if (spazioLiberoGb(ctx) < 0.5) {
                    errore = "Registrazione sul telefono fermata: spazio esaurito"
                    fermaInterno()
                }
            }
        } catch (e: Exception) {
            errore = "Registrazione sul telefono interrotta: ${e.message}"
            fermaInterno()
        }
    }

    @Synchronized
    fun ferma() = fermaInterno()

    /** Chiede un fotogramma chiave all'avvio (il file comincia da lì). */
    fun vuoleChiave() = attivo && attesaChiave

    private fun fermaInterno() {
        runCatching { out?.flush(); out?.close() }
        out = null
        if (motivo != null) scriviMeta(true)
        motivo = null
    }

    private fun scriviMeta(fine: Boolean) {
        val m = meta ?: return
        val j = JSONObject()
            .put("file", file?.name)
            .put("motivo", if (motivo == Motivo.RISERVA) "riserva" else "telefono")
            .put("inizio_ms", inizioMs)
            .put("pts0_us", if (pts0 >= 0) pts0 + TsMuxer.OFFSET_US else -1)
            .put("secondi", secondi)
            .put("fps", fps)
            .put("byte", byte)
            .put("completa", fine)
            .put("base", Orologio.baseId)
        runCatching { m.writeText(j.toString()) }
    }

    companion object {
        fun cartella(ctx: Context): File =
            File(ctx.getExternalFilesDir(Environment.DIRECTORY_MOVIES), "SpikeLabs").also { it.mkdirs() }

        fun spazioLiberoGb(ctx: Context): Double =
            runCatching { StatFs(cartella(ctx).path).availableBytes / 1e9 }.getOrDefault(0.0)
    }
}
