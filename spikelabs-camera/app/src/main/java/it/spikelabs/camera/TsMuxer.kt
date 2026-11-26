package it.spikelabs.camera

/**
 * MPEG-TS minimo per un solo flusso H.264 (quello che il ricevitore di SpikeLabs legge con ffmpeg).
 *
 * PID: PAT 0x0000, PMT 0x1000, video 0x0100 (anche PCR). PAT e PMT prima di ogni fotogramma chiave.
 * Niente B-frame (l'encoder li ha spenti), quindi nel PES c'è solo il PTS (DTS = PTS).
 *
 * I tempi arrivano già relativi all'avvio dell'app ([Orologio]): piccoli e continui anche se il
 * collegamento si interrompe, così SpikeLabs riempie i buchi senza spostare i timecode.
 */
class TsMuxer {
    private val cc = IntArray(0x2000)

    /** Un fotogramma codificato (Annex B) → pacchetti TS da 188 byte, uno dopo l'altro. */
    fun fotogramma(dati: ByteArray, ptsUs: Long, chiave: Boolean): ByteArray {
        val out = java.io.ByteArrayOutputStream(dati.size + dati.size / 10 + 600)
        if (chiave) {
            out.write(sezione(PID_PAT, pat()))
            out.write(sezione(PID_PMT, pmt()))
        }
        val pts = (ptsUs * 9 / 100 + OFFSET_90K) and MASK33
        val pes = pes(dati, pts)
        val pcr = ((pts - 9000) and MASK33)          // PCR 100 ms prima del PTS
        var pos = 0
        var primo = true
        while (pos < pes.size) {
            val p = ByteArray(188)
            p[0] = 0x47
            p[1] = ((if (primo) 0x40 else 0) or (PID_VIDEO shr 8)).toByte()
            p[2] = (PID_VIDEO and 0xFF).toByte()
            // contenuto del campo di adattamento (senza il byte di lunghezza): PCR nel primo pacchetto
            var corpoAf = if (primo) byteArrayOf(
                ((if (chiave) 0x40 else 0) or 0x10).toByte(),            // random_access_indicator + PCR_flag
                (pcr shr 25).toByte(), (pcr shr 17).toByte(), (pcr shr 9).toByte(), (pcr shr 1).toByte(),
                ((((pcr and 1).toInt()) shl 7) or 0x7E).toByte(), 0,
            ) else null
            val resto = pes.size - pos
            val libero = 184 - (if (corpoAf != null) corpoAf.size + 1 else 0)
            if (resto < libero) {
                // ultimo pacchetto: il campo di adattamento si allunga con 0xFF fino a riempire i 188 byte
                val lungAf = 184 - resto - 1                              // adaptation_field_length
                corpoAf = when {
                    lungAf == 0 -> ByteArray(0)
                    corpoAf == null -> ByteArray(lungAf) { if (it == 0) 0 else 0xFF.toByte() }
                    else -> corpoAf + ByteArray(lungAf - corpoAf.size) { 0xFF.toByte() }
                }
            }
            val carico = if (corpoAf != null) 184 - corpoAf.size - 1 else 184
            if (corpoAf != null) {
                p[3] = (0x30 or cont(PID_VIDEO)).toByte()
                p[4] = corpoAf.size.toByte()
                System.arraycopy(corpoAf, 0, p, 5, corpoAf.size)
                System.arraycopy(pes, pos, p, 5 + corpoAf.size, carico)
            } else {
                p[3] = (0x10 or cont(PID_VIDEO)).toByte()
                System.arraycopy(pes, pos, p, 4, carico)
            }
            pos += carico
            out.write(p)
            primo = false
        }
        return out.toByteArray()
    }

    private fun cont(pid: Int): Int {
        val c = cc[pid]
        cc[pid] = (c + 1) and 0x0F
        return c
    }

    private fun pes(es: ByteArray, pts: Long): ByteArray {
        val aud = byteArrayOf(0, 0, 0, 1, 0x09, 0xF0.toByte())   // access unit delimiter
        val h = ByteArray(14)
        h[0] = 0; h[1] = 0; h[2] = 1; h[3] = 0xE0.toByte()        // stream_id video
        h[4] = 0; h[5] = 0                                         // lunghezza 0 = non limitata (video)
        h[6] = 0x80.toByte(); h[7] = 0x80.toByte(); h[8] = 5       // solo PTS
        h[9] = (0x21 or (((pts shr 30) and 0x07).toInt() shl 1)).toByte()
        h[10] = ((pts shr 22) and 0xFF).toByte()
        h[11] = ((((pts shr 15) and 0x7F).toInt() shl 1) or 1).toByte()
        h[12] = ((pts shr 7) and 0xFF).toByte()
        h[13] = ((((pts and 0x7F).toInt()) shl 1) or 1).toByte()
        return h + aud + es
    }

    private fun pat(): ByteArray = tabella(0x00, 0x0001, byteArrayOf(0x00, 0x01, (0xE0 or (PID_PMT shr 8)).toByte(), (PID_PMT and 0xFF).toByte()))

    private fun pmt(): ByteArray = tabella(
        0x02, 0x0001,
        byteArrayOf(
            (0xE0 or (PID_VIDEO shr 8)).toByte(), (PID_VIDEO and 0xFF).toByte(),   // PCR PID
            0xF0.toByte(), 0x00,                                                   // nessun descrittore di programma
            0x1B,                                                                  // H.264
            (0xE0 or (PID_VIDEO shr 8)).toByte(), (PID_VIDEO and 0xFF).toByte(),
            0xF0.toByte(), 0x00,
        ),
    )

    private fun tabella(id: Int, idEst: Int, corpo: ByteArray): ByteArray {
        val lung = 5 + corpo.size + 4
        val s = byteArrayOf(
            id.toByte(), (0xB0 or (lung shr 8)).toByte(), (lung and 0xFF).toByte(),
            (idEst shr 8).toByte(), (idEst and 0xFF).toByte(), 0xC1.toByte(), 0x00, 0x00,
        ) + corpo
        val crc = crc32(s)
        return s + byteArrayOf((crc shr 24).toByte(), (crc shr 16).toByte(), (crc shr 8).toByte(), crc.toByte())
    }

    private fun sezione(pid: Int, tab: ByteArray): ByteArray {
        val p = ByteArray(188) { 0xFF.toByte() }
        p[0] = 0x47
        p[1] = (0x40 or (pid shr 8)).toByte()
        p[2] = (pid and 0xFF).toByte()
        p[3] = (0x10 or cont(pid)).toByte()
        p[4] = 0                                   // pointer_field
        System.arraycopy(tab, 0, p, 5, tab.size)
        return p
    }

    companion object {
        const val PID_PAT = 0x0000
        const val PID_PMT = 0x1000
        const val PID_VIDEO = 0x0100
        private const val MASK33 = (1L shl 33) - 1
        private const val OFFSET_90K = 90_000L          // 1 s: il PCR (PTS − 100 ms) non va mai sotto zero
        const val OFFSET_US = OFFSET_90K * 100 / 9

        private val TAB = IntArray(256).also { t ->
            for (i in 0 until 256) {
                var c = i shl 24
                repeat(8) { c = if (c and 0x80000000.toInt() != 0) (c shl 1) xor 0x04C11DB7 else c shl 1 }
                t[i] = c
            }
        }

        fun crc32(b: ByteArray): Int {
            var crc = -1
            for (x in b) crc = (crc shl 8) xor TAB[((crc ushr 24) xor (x.toInt() and 0xFF)) and 0xFF]
            return crc
        }
    }
}

/**
 * Base dei tempi: il primo fotogramma ripreso dopo l'accensione del telefono. Si salva nelle preferenze con il
 * numero di avvii del telefono, così resta la stessa anche se l'app si chiude e si riapre: per SpikeLabs un'app
 * chiusa a metà partita è un buco di tempo, non un ritorno indietro (misurato: con la base ripartita da zero il
 * PC chiudeva il buco e il file risultava 5 s più corto). Dopo 12 ore si riparte da zero (tempi piccoli).
 */
object Orologio {
    private const val DODICI_ORE_US = 12L * 3600 * 1_000_000
    private var base = -1L
    private var prefs: android.content.SharedPreferences? = null
    private var avvio = -1

    fun prepara(ctx: android.content.Context) {
        prefs = ctx.getSharedPreferences("orologio", android.content.Context.MODE_PRIVATE)
        avvio = runCatching { android.provider.Settings.Global.getInt(ctx.contentResolver, android.provider.Settings.Global.BOOT_COUNT) }.getOrDefault(-1)
        val p = prefs!!
        if (p.getInt("avvio", -2) == avvio) base = p.getLong("base", -1L)
    }

    /** Orologio dei timestamp del sensore: `elapsedRealtime` se la camera dichiara REALTIME, se no `nanoTime`. */
    @Volatile var tempoReale = false

    /**
     * Ora attuale nella scala dei PTS del flusso (microsecondi, scarto di [TsMuxer.OFFSET_US] compreso), o null
     * prima del primo fotogramma. Il PC la chiede con gli annunci e allinea il suo orologio a quello dei fotogrammi.
     */
    @Synchronized
    fun adessoFlussoUs(): Long? {
        if (base < 0) return null
        val oraUs = if (tempoReale) android.os.SystemClock.elapsedRealtimeNanos() / 1000 else System.nanoTime() / 1000
        return oraUs - base + TsMuxer.OFFSET_US
    }

    /** Cambia quando l'orologio riparte da zero: il PC butta le misure fatte prima. */
    val baseId: Long get() = base

    @Synchronized
    fun relativo(sensoreUs: Long): Long {
        // L'orologio dei PTS si sceglie dal fotogramma stesso: quello dei due "adesso" più vicino al suo tempo.
        // La camera può dichiarare REALTIME e l'encoder ricevere i tempi in MONOTONIC (moto g86, 31/10: timecode
        // spostati del tempo passato in sospensione dall'accensione, 35 giorni).
        val realeUs = android.os.SystemClock.elapsedRealtimeNanos() / 1000
        val monoUs = System.nanoTime() / 1000
        tempoReale = kotlin.math.abs(realeUs - sensoreUs) < kotlin.math.abs(monoUs - sensoreUs)
        if (base < 0 || sensoreUs < base || sensoreUs - base > DODICI_ORE_US) {
            base = sensoreUs
            prefs?.edit()?.putInt("avvio", avvio)?.putLong("base", base)?.apply()
        }
        return sensoreUs - base
    }
}
