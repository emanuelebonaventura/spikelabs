package it.spikelabs.camera

import org.junit.Assert.assertEquals
import org.junit.Assume.assumeTrue
import org.junit.Test
import java.io.File

/**
 * Fotogrammi H.264 veri (file Annex B fatto con ffmpeg, percorso in SPIKELABS_H264) → TsMuxer → file .ts
 * (SPIKELABS_TS). Il controllo con ffmpeg (decodifica, tempi, buco riempito) lo fa lo script di prova sul PC.
 * Fra il fotogramma 180 e il 181 i tempi saltano di 2 s, come un collegamento che cade e riprende.
 */
class TsMuxerTest {
    @Test
    fun fileTs() {
        val ingresso = System.getenv("SPIKELABS_H264")
        assumeTrue(ingresso != null)
        val dati = File(ingresso!!).readBytes()
        val m = TsMuxer()
        val out = File(System.getenv("SPIKELABS_TS")).outputStream()
        var n = 0
        var prima = java.io.ByteArrayOutputStream()
        for ((a, b) in nal(dati)) {
            val tipo = dati[a].toInt() and 0x1F
            prima.write(byteArrayOf(0, 0, 0, 1)); prima.write(dati, a, b - a)
            if (tipo == 1 || tipo == 5) {                      // una slice = un fotogramma (x264 senza slice multiple)
                val pts = n * 1_000_000L / 60 + (if (n >= 180) 2_000_000L else 0L)
                val ts = m.fotogramma(prima.toByteArray(), pts, tipo == 5)
                assertEquals(0, ts.size % 188)
                out.write(ts)
                prima = java.io.ByteArrayOutputStream()
                n++
            }
        }
        out.close()
        println("fotogrammi: $n")
    }

    /** Inizio e fine di ogni NAL (dopo il codice di inizio 00 00 01 / 00 00 00 01). */
    private fun nal(d: ByteArray): List<Pair<Int, Int>> {
        val inizi = mutableListOf<Int>()
        var i = 0
        while (i + 3 <= d.size) {
            if (d[i] == 0.toByte() && d[i + 1] == 0.toByte() && d[i + 2] == 1.toByte()) { inizi.add(i + 3); i += 3 } else i++
        }
        return inizi.mapIndexed { k, s ->
            var e = if (k + 1 < inizi.size) inizi[k + 1] - 3 else d.size
            if (k + 1 < inizi.size && e > s && d[e - 1] == 0.toByte()) e--          // codice a 4 byte
            s to e
        }
    }
}
