package it.spikelabs.camera

import android.content.Context
import android.util.Log
import org.json.JSONArray
import org.json.JSONObject
import java.io.BufferedInputStream
import java.io.File
import java.io.OutputStream
import java.net.ServerSocket
import java.net.Socket
import java.net.URLDecoder
import kotlin.concurrent.thread

/**
 * Le registrazioni del telefono per SpikeLabs: piccolo server HTTP sulla porta [PORTA] (rete del cavo o Wi-Fi).
 * Ogni richiesta deve avere `k=<password dell'abbinamento>`: senza, 403.
 *
 * - GET /elenco → [{nome, byte, ...json della registrazione}] dalla più recente
 * - GET /file/<nome> → il file .ts (anche con Range, per riprendere uno scaricamento interrotto)
 * - GET /elimina/<nome> → cancella file e .json (non la registrazione in corso)
 */
class ServerFile(
    private val ctx: Context,
    private val chiave: () -> String?,
    private val inCorso: () -> String?,
) {
    @Volatile private var server: ServerSocket? = null

    fun avvia() {
        if (server != null) return
        thread(name = "server-file", isDaemon = true) {
            try {
                val s = ServerSocket(PORTA)
                server = s
                while (!s.isClosed) {
                    val c = s.accept()
                    thread(isDaemon = true) { runCatching { gestisci(c) }.onFailure { Log.w(TAG, "richiesta: ${it.message}") }; runCatching { c.close() } }
                }
            } catch (e: Exception) {
                Log.w(TAG, "server file: ${e.message}")
            } finally {
                server = null
            }
        }
    }

    fun ferma() {
        runCatching { server?.close() }
        server = null
    }

    private fun gestisci(c: Socket) {
        c.soTimeout = 30_000
        val inp = BufferedInputStream(c.getInputStream())
        val prima = leggiRiga(inp) ?: return
        val intest = mutableMapOf<String, String>()
        while (true) {
            val r = leggiRiga(inp) ?: break
            if (r.isEmpty()) break
            val i = r.indexOf(':')
            if (i > 0) intest[r.substring(0, i).trim().lowercase()] = r.substring(i + 1).trim()
        }
        val out = c.getOutputStream()
        val parti = prima.split(" ")
        if (parti.size < 2 || parti[0] != "GET") return risposta(out, 405, "text/plain", "metodo non ammesso".toByteArray())
        val (perc, q) = parti[1].split("?", limit = 2).let { it[0] to (it.getOrNull(1) ?: "") }
        val param = q.split("&").mapNotNull { p -> p.split("=", limit = 2).takeIf { it.size == 2 } }
            .associate { URLDecoder.decode(it[0], "UTF-8") to URLDecoder.decode(it[1], "UTF-8") }
        val k = chiave()
        if (k.isNullOrEmpty() || param["k"] != k) return risposta(out, 403, "text/plain", "accesso negato".toByteArray())
        val dir = RegistratoreLocale.cartella(ctx)
        when {
            perc == "/elenco" -> {
                val arr = JSONArray()
                dir.listFiles { f -> f.name.endsWith(".ts") }?.sortedByDescending { it.lastModified() }?.forEach { f ->
                    val m = File(dir, f.name.removeSuffix(".ts") + ".json")
                    val j = runCatching { JSONObject(m.readText()) }.getOrDefault(JSONObject())
                    j.put("nome", f.name).put("byte", f.length()).put("modificato", f.lastModified())
                        .put("in_corso", f.name == inCorso())
                    arr.put(j)
                }
                val spazio = JSONObject().put("libero_gb", RegistratoreLocale.spazioLiberoGb(ctx)).put("registrazioni", arr)
                risposta(out, 200, "application/json", spazio.toString().toByteArray())
            }
            perc.startsWith("/file/") -> {
                val f = fileSicuro(dir, perc.removePrefix("/file/")) ?: return risposta(out, 404, "text/plain", "non trovato".toByteArray())
                invia(out, f, intest["range"])
            }
            perc.startsWith("/elimina/") -> {
                val f = fileSicuro(dir, perc.removePrefix("/elimina/")) ?: return risposta(out, 404, "text/plain", "non trovato".toByteArray())
                if (f.name == inCorso()) return risposta(out, 409, "text/plain", "registrazione in corso".toByteArray())
                f.delete(); File(dir, f.name.removeSuffix(".ts") + ".json").delete()
                risposta(out, 200, "application/json", "{\"ok\":true}".toByteArray())
            }
            else -> risposta(out, 404, "text/plain", "non trovato".toByteArray())
        }
    }

    /** Solo file .ts della cartella delle registrazioni, niente percorsi. */
    private fun fileSicuro(dir: File, nomeUrl: String): File? {
        val nome = URLDecoder.decode(nomeUrl, "UTF-8")
        if (nome.contains('/') || nome.contains('\\') || nome.contains("..") || !nome.endsWith(".ts")) return null
        return File(dir, nome).takeIf { it.isFile }
    }

    private fun invia(out: OutputStream, f: File, range: String?) {
        val tot = f.length()
        var da = 0L
        Regex("bytes=(\\d+)-").find(range ?: "")?.let { da = it.groupValues[1].toLong().coerceIn(0, tot) }
        val testa = StringBuilder()
            .append(if (da > 0) "HTTP/1.1 206 Partial Content\r\n" else "HTTP/1.1 200 OK\r\n")
            .append("Content-Type: video/mp2t\r\n")
            .append("Content-Length: ${tot - da}\r\n")
            .append("Accept-Ranges: bytes\r\n")
        if (da > 0) testa.append("Content-Range: bytes $da-${tot - 1}/$tot\r\n")
        testa.append("Connection: close\r\n\r\n")
        out.write(testa.toString().toByteArray())
        f.inputStream().use { s ->
            s.skip(da)
            val buf = ByteArray(1 shl 16)
            var resto = tot - da
            while (resto > 0) {
                val n = s.read(buf, 0, minOf(buf.size.toLong(), resto).toInt())
                if (n <= 0) break
                out.write(buf, 0, n)
                resto -= n
            }
        }
        out.flush()
    }

    private fun risposta(out: OutputStream, codice: Int, tipo: String, corpo: ByteArray) {
        val stato = mapOf(200 to "OK", 403 to "Forbidden", 404 to "Not Found", 405 to "Method Not Allowed", 409 to "Conflict")[codice] ?: "OK"
        out.write("HTTP/1.1 $codice $stato\r\nContent-Type: $tipo; charset=utf-8\r\nContent-Length: ${corpo.size}\r\nConnection: close\r\n\r\n".toByteArray())
        out.write(corpo)
        out.flush()
    }

    private fun leggiRiga(inp: BufferedInputStream): String? {
        val sb = StringBuilder()
        while (true) {
            val b = inp.read()
            if (b < 0) return if (sb.isEmpty()) null else sb.toString()
            if (b == '\n'.code) return sb.toString().trimEnd('\r')
            sb.append(b.toChar())
            if (sb.length > 8192) return null
        }
    }

    companion object {
        private const val TAG = "SpikeLabsCamera"
        const val PORTA = 9714
    }
}
