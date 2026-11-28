package it.spikelabs.camera

import android.util.Log
import java.io.BufferedOutputStream
import java.io.IOException
import java.io.InputStream
import java.io.OutputStream
import java.net.Socket
import io.github.thibaultbee.srtdroid.core.enums.SockOpt
import io.github.thibaultbee.srtdroid.core.enums.Transtype
import io.github.thibaultbee.srtdroid.core.models.SrtSocket
import java.net.DatagramPacket
import java.net.DatagramSocket
import java.net.Inet4Address
import java.net.InetAddress
import java.net.InetSocketAddress
import java.net.NetworkInterface
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.LinkedBlockingQueue
import java.util.concurrent.TimeUnit
import kotlin.concurrent.thread

/**
 * Invio SRT verso il PC (caller → ricevitore di SpikeLabs in ascolto sulla porta del QR).
 *
 * - Ricerca del PC: annunci UDP `SPIKELABS1 <nome> <porta> [n]` sulla porta 9712 (telefono.py). Si tengono
 *   quelli con il nome del PC del QR; si preferisce la rete del cavo USB (tethering), poi il Wi-Fi,
 *   infine gli indirizzi scritti nel QR. A ogni annuncio numerato si risponde `SPIKELABS-T <n> <base> <ora>`
 *   con l'ora dell'orologio dei fotogrammi ([Orologio.adessoFlussoUs]): il timecode dei codici sul PC.
 * - Comandi dal PC (1.4): l'annuncio può avere `fps=60/<versione> scuro=1/<versione> rec=1/<versione>`; ogni
 *   comando si applica una volta sola per versione ([suComando]) e il PC lo ripete solo per 60 s (un'app riaperta
 *   non riprende un comando vecchio). La risposta riporta lo stato attuale del telefono ([statoApp]).
 * - Collegato in Wi-Fi, se compare il PC sulla rete del cavo (tethering acceso dopo) si passa al cavo.
 * - Se il collegamento cade si riprova ogni secondo. Dopo ogni collegamento si parte da un fotogramma
 *   chiave ([richiediChiave]), così il PC decodifica subito.
 * - Se la rete non regge e la coda cresce, si butta tutto fino al prossimo fotogramma chiave invece di
 *   accumulare ritardo.
 */
class Trasmettitore(
    private val ab: Abbinamento,
    private val richiediChiave: () -> Unit,
    private val suComando: (Map<String, String>) -> Unit = {},
    private val statoApp: () -> String = { "" },
) {
    /** ADB = cavo USB con il Debug USB (adb reverse, nessuna rete); USB = rete del tethering. */
    enum class Rete { USB, WIFI, ALTRA, ADB }

    data class Stato(
        val collegato: Boolean,
        val destinazione: String,
        val rete: Rete?,
        val bitrateKbps: Int,
        val messaggio: String,
    )

    @Volatile var stato = Stato(false, "", null, 0, "Ricerca del PC ${ab.nomePc}…")
        private set

    @Volatile private var attivo = false
    @Volatile private var collegato = false
    @Volatile private var attendiChiave = true
    private val coda = LinkedBlockingQueue<ByteArray>(600)
    private val annunci = ConcurrentHashMap<String, Long>()       // indirizzo del PC → ultimo annuncio (ms)
    private var socket: SrtSocket? = null
    private var ricerca: DatagramSocket? = null
    private var byteInviati = 0L
    private val versioni = HashMap<String, String>()     // comando → ultima versione applicata
    // cavo USB con il Debug USB (2026-11-28): il PC tiene `adb reverse` di 9715 (flusso) e 9716 (controllo)
    private var tcp: Socket? = null
    private var tcpOut: OutputStream? = null
    @Volatile private var ctlCollegato = false
    private var ctlSocket: Socket? = null

    fun avvia() {
        if (attivo) return
        attivo = true
        thread(name = "srt-invio", isDaemon = true) { giroInvio() }
        thread(name = "ricerca-pc", isDaemon = true) { giroRicerca() }
        thread(name = "controllo-cavo", isDaemon = true) { giroControlloCavo() }
    }

    fun ferma() {
        attivo = false
        runCatching { ricerca?.close() }
        runCatching { socket?.close() }
        runCatching { tcp?.close() }
        runCatching { ctlSocket?.close() }
        coda.clear()
    }

    /** Pacchetti TS di un fotogramma. Senza collegamento si scartano: sul telefono non resta niente. */
    fun invia(ts: ByteArray, chiave: Boolean) {
        if (!collegato) return
        if (attendiChiave) {
            if (!chiave) return
            attendiChiave = false
        }
        var i = 0
        while (i < ts.size) {                       // messaggi SRT da 7 pacchetti (1316 byte)
            val n = minOf(1316, ts.size - i)
            if (!coda.offer(ts.copyOfRange(i, i + n))) {
                coda.clear()                        // rete troppo lenta: si riparte dal prossimo chiave
                attendiChiave = true
                richiediChiave()
                return
            }
            i += n
        }
    }

    // ---- invio
    private fun giroInvio() {
        var t0 = System.currentTimeMillis()
        var controlloCavo = 0L
        while (attivo) {
            if (!collegato) {
                collega()
                if (!collegato) {
                    Thread.sleep(1000)
                    continue
                }
                t0 = System.currentTimeMillis(); byteInviati = 0
            }
            val adesso = System.currentTimeMillis()
            if (stato.rete != Rete.ADB && adesso - controlloCavo > 2000) {
                controlloCavo = adesso
                // cavo con Debug USB ricomparso (canale di controllo collegato) o rete del tethering: si torna al cavo
                if (ctlCollegato || (stato.rete != Rete.USB && destinazione()?.second == Rete.USB)) {
                    scollega("Passaggio al cavo USB…")
                    continue
                }
            }
            val pezzo = coda.poll(500, TimeUnit.MILLISECONDS) ?: continue
            try {
                val o = tcpOut
                if (o != null) o.write(pezzo) else socket?.send(pezzo)
                byteInviati += pezzo.size
            } catch (e: Exception) {
                Log.w(TAG, "invio interrotto: ${e.message}")
                scollega("Collegamento interrotto: nuovo tentativo…")
                continue
            }
            val ora = System.currentTimeMillis()
            if (ora - t0 >= 1000) {
                stato = stato.copy(bitrateKbps = (byteInviati * 8 / (ora - t0)).toInt())
                t0 = ora; byteInviati = 0
            }
        }
        scollega("Trasmissione ferma")
    }

    /** Cavo con il Debug USB: 127.0.0.1:9715 arriva al PC attraverso `adb reverse`. Senza cavo o senza
     *  SpikeLabs dall'altra parte (manca l'"OK" entro 1,5 s) si passa subito al Wi-Fi. */
    private fun collegaCavo(): Boolean {
        val s = Socket()
        try {
            s.tcpNoDelay = true
            s.connect(InetSocketAddress("127.0.0.1", PORTA_CAVO), 400)
            s.soTimeout = 1500
            val o = BufferedOutputStream(s.getOutputStream(), 1 shl 16)
            o.write("SPIKELABS-USB ${ab.chiave}\n".toByteArray()); o.flush()
            if (leggiRiga(s.getInputStream()) != "OK") throw IOException("nessuna risposta dal PC")
            s.soTimeout = 0
            tcp = s
            tcpOut = object : OutputStream() {             // ogni pezzo va subito sul cavo
                override fun write(b: Int) { o.write(b) }
                override fun write(b: ByteArray, off: Int, len: Int) { o.write(b, off, len); o.flush() }
            }
            coda.clear()
            attendiChiave = true
            collegato = true
            richiediChiave()
            stato = Stato(true, "cavo USB", Rete.ADB, 0, "Collegato")
            return true
        } catch (e: Exception) {
            runCatching { s.close() }
            return false
        }
    }

    private fun collega() {
        if (collegaCavo()) return
        val (dest, rete) = destinazione() ?: run {
            stato = Stato(false, "", null, 0, "Ricerca del PC ${ab.nomePc}… (cavo USB con Debug USB attivo, oppure stessa rete Wi-Fi)")
            return
        }
        stato = Stato(false, dest, rete, 0, "Collegamento a $dest…")
        val s = SrtSocket()
        try {
            s.setSockFlag(SockOpt.TRANSTYPE, Transtype.LIVE)
            s.setSockFlag(SockOpt.PASSPHRASE, ab.chiave)
            s.setSockFlag(SockOpt.PBKEYLEN, 16)
            s.setSockFlag(SockOpt.LATENCY, ab.latenzaMs)
            s.setSockFlag(SockOpt.CONNTIMEO, 2000)
            s.setSockFlag(SockOpt.PEERIDLETIMEO, 2000)
            s.connect(dest, ab.porta)
            socket = s
            coda.clear()
            attendiChiave = true
            collegato = true
            richiediChiave()
            stato = Stato(true, dest, rete, 0, "Collegato")
        } catch (e: Exception) {
            Log.w(TAG, "collegamento a $dest non riuscito: ${e.message}")
            runCatching { s.close() }
            stato = Stato(false, dest, rete, 0, "PC $dest non raggiungibile: nuovo tentativo…")
        }
    }

    private fun scollega(msg: String) {
        collegato = false
        runCatching { socket?.close() }
        socket = null
        runCatching { tcp?.close() }
        tcp = null
        tcpOut = null
        coda.clear()
        stato = Stato(false, "", null, 0, msg)
    }

    // ---- canale di controllo via cavo: stessi annunci e risposte del broadcast UDP, una riga per messaggio
    private fun giroControlloCavo() {
        while (attivo) {
            try {
                Socket().use { s ->
                    s.tcpNoDelay = true
                    s.connect(InetSocketAddress("127.0.0.1", PORTA_CAVO_CTL), 400)
                    s.soTimeout = 3000                       // annunci ogni mezzo secondo: 3 s di silenzio = cavo perso
                    ctlSocket = s
                    val o = s.getOutputStream()
                    o.write("SPIKELABS-CTL ${ab.chiave}\n".toByteArray()); o.flush()
                    val inp = s.getInputStream()
                    if (leggiRiga(inp) != "OK") return@use
                    ctlCollegato = true
                    while (attivo) {
                        val riga = leggiRiga(inp) ?: break
                        val parti = riga.split(" ")
                        if (parti.size >= 3 && parti[0] == "SPIKELABS1") {
                            gestisciAnnuncio(parti)?.let { o.write("$it\n".toByteArray()); o.flush() }
                        }
                    }
                }
            } catch (_: Exception) {
            }
            ctlCollegato = false
            ctlSocket = null
            if (attivo) Thread.sleep(1000)
        }
    }

    /** Comandi dell'annuncio (una volta per versione) e risposta con l'orologio dei fotogrammi, o null. */
    private fun gestisciAnnuncio(parti: List<String>): String? {
        val kv = parti.drop(4).mapNotNull { p -> p.split("=", limit = 2).takeIf { it.size == 2 } }
            .associate { it[0] to it[1] }
        val nuovi = HashMap<String, String>()
        synchronized(versioni) {
            for ((chiave, valore) in kv) {
                val (v, ver) = valore.split("/", limit = 2).let { it[0] to it.getOrNull(1) }
                if (ver != null && versioni[chiave] != ver) {
                    versioni[chiave] = ver
                    nuovi[chiave] = v
                }
            }
        }
        if (nuovi.isNotEmpty()) suComando(nuovi)
        // PC dalla versione del 25/10: annuncio numerato, si risponde subito con l'ora dell'orologio dei
        // fotogrammi, così il PC sa quando è stato ripreso ogni fotogramma
        val ts = Orologio.adessoFlussoUs() ?: return null
        if (parti.size < 4) return null
        return "SPIKELABS-T ${parti[3]} ${Orologio.baseId} $ts ${statoApp()}".trim()
    }

    private fun leggiRiga(inp: InputStream): String? {
        val sb = StringBuilder()
        while (sb.length < 400) {
            val c = inp.read()
            if (c < 0) return if (sb.isEmpty()) null else sb.toString()
            if (c == '\n'.code) return sb.toString().trim()
            sb.append(c.toChar())
        }
        return sb.toString()
    }

    // ---- ricerca del PC
    private fun giroRicerca() {
        while (attivo) {
            try {
                DatagramSocket(null).use { so ->
                    ricerca = so
                    so.reuseAddress = true
                    so.broadcast = true
                    so.bind(InetSocketAddress(PORTA_ANNUNCIO))
                    val buf = ByteArray(256)
                    while (attivo) {
                        val pk = DatagramPacket(buf, buf.size)
                        so.receive(pk)
                        val parti = String(pk.data, 0, pk.length).trim().split(" ")
                        val da = pk.address.hostAddress
                        if (da != null && parti.size >= 3 && parti[0] == "SPIKELABS1" && parti[1] == ab.nomePc) {
                            annunci[da] = System.currentTimeMillis()
                            gestisciAnnuncio(parti)?.let {
                                val r = it.toByteArray()
                                runCatching { so.send(DatagramPacket(r, r.size, pk.address, pk.port)) }
                            }
                        }
                    }
                }
            } catch (e: Exception) {
                if (attivo) Thread.sleep(1000)
            }
        }
    }

    private fun destinazione(): Pair<String, Rete>? {
        val ora = System.currentTimeMillis()
        val recenti = annunci.filterValues { ora - it < 3500 }.keys.map { it to reteDi(it) }
        recenti.firstOrNull { it.second == Rete.USB }?.let { return it }
        recenti.firstOrNull { it.second == Rete.WIFI }?.let { return it }
        recenti.firstOrNull()?.let { return it }
        // nessun annuncio (broadcast filtrato dalla rete): indirizzi del QR, prima quelli in una rete del telefono
        return ab.indirizzi.map { it to reteDi(it) }.sortedBy { it.second.ordinal }.firstOrNull { it.second != Rete.ALTRA }
            ?: ab.indirizzi.firstOrNull()?.let { it to Rete.ALTRA }
    }

    companion object {
        private const val TAG = "SpikeLabsCamera"
        const val PORTA_ANNUNCIO = 9712
        const val PORTA_CAVO = 9715          // flusso via cavo (adb reverse)
        const val PORTA_CAVO_CTL = 9716      // orologio e comandi via cavo (adb reverse)

        /** Rete del telefono che contiene l'indirizzo: USB (rndis/ncm/usb), Wi-Fi (wlan) o altra. */
        fun reteDi(ip: String): Rete {
            val dest = runCatching { InetAddress.getByName(ip) }.getOrNull() as? Inet4Address ?: return Rete.ALTRA
            val d = dest.address
            for (ni in NetworkInterface.getNetworkInterfaces() ?: return Rete.ALTRA) {
                if (!ni.isUp) continue
                for (ia in ni.interfaceAddresses) {
                    val a = ia.address as? Inet4Address ?: continue
                    val pref = ia.networkPrefixLength.toInt()
                    if (pref <= 0 || pref > 32) continue
                    if (stessaRete(a.address, d, pref)) {
                        val n = ni.name.lowercase()
                        return when {
                            n.startsWith("rndis") || n.startsWith("ncm") || n.startsWith("usb") -> Rete.USB
                            n.startsWith("wlan") || n.startsWith("ap") || n.startsWith("swlan") -> Rete.WIFI
                            else -> Rete.ALTRA
                        }
                    }
                }
            }
            return Rete.ALTRA
        }

        private fun stessaRete(a: ByteArray, b: ByteArray, pref: Int): Boolean {
            val x = (a[0].toInt() and 0xFF shl 24) or (a[1].toInt() and 0xFF shl 16) or (a[2].toInt() and 0xFF shl 8) or (a[3].toInt() and 0xFF)
            val y = (b[0].toInt() and 0xFF shl 24) or (b[1].toInt() and 0xFF shl 16) or (b[2].toInt() and 0xFF shl 8) or (b[3].toInt() and 0xFF)
            val m = if (pref == 32) -1 else (-1 shl (32 - pref))
            return (x and m) == (y and m)
        }
    }
}
