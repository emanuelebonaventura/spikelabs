package it.spikelabs.camera

import android.content.Context
import android.net.Uri

/**
 * Dati del QR mostrato da SpikeLabs (telefono.py, `Telefono.qr`):
 * `spikelabs-camera://srt?h=<IP del PC, separati da virgola>&p=<porta>&k=<password>&l=<latenza ms>&n=<nome del PC>`.
 * Si ricordano sul telefono solo questi (nessun video, nessun file).
 */
data class Abbinamento(
    val indirizzi: List<String>,
    val porta: Int,
    val chiave: String,
    val latenzaMs: Int,
    val nomePc: String,
) {
    companion object {
        private const val PREF = "abbinamento"

        fun daQr(testo: String): Abbinamento? {
            val u = runCatching { Uri.parse(testo.trim()) }.getOrNull() ?: return null
            if (u.scheme != "spikelabs-camera") return null
            val chiave = u.getQueryParameter("k") ?: return null
            if (chiave.length !in 10..79) return null
            return Abbinamento(
                indirizzi = (u.getQueryParameter("h") ?: "").split(",").map { it.trim() }.filter { it.isNotEmpty() },
                porta = u.getQueryParameter("p")?.toIntOrNull() ?: 9710,
                chiave = chiave,
                latenzaMs = u.getQueryParameter("l")?.toIntOrNull() ?: 200,
                nomePc = u.getQueryParameter("n") ?: "",
            )
        }

        fun leggi(ctx: Context): Abbinamento? {
            val p = ctx.getSharedPreferences(PREF, Context.MODE_PRIVATE)
            val chiave = p.getString("k", null) ?: return null
            return Abbinamento(
                indirizzi = (p.getString("h", "") ?: "").split(",").filter { it.isNotEmpty() },
                porta = p.getInt("p", 9710),
                chiave = chiave,
                latenzaMs = p.getInt("l", 200),
                nomePc = p.getString("n", "") ?: "",
            )
        }
    }

    fun salva(ctx: Context) {
        ctx.getSharedPreferences(PREF, Context.MODE_PRIVATE).edit()
            .putString("h", indirizzi.joinToString(","))
            .putInt("p", porta)
            .putString("k", chiave)
            .putInt("l", latenzaMs)
            .putString("n", nomePc)
            .apply()
    }
}
