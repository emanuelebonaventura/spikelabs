package it.spikelabs.camera

import android.util.Log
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
    enum class Rete { USB, WIFI, ALTRA }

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

    fun avvia() {
        if (attivo) return
        attivo = true
        thread(name = "srt-invio", isDaemon = true) { giroInvio() }
        thread(name = "ricerca-pc", isDaemon = true) { giroRicerca() }
    }

    fun ferma() {
        attivo = false
        runCatching { ricerca?.close() }
        runCatching { socket?.close() }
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
            if (stato.rete != Rete.USB && adesso - controlloCavo > 2000) {
                controlloCavo = adesso
                if (destinazione()?.second == Rete.USB) {
                    scollega("Passaggio al cavo USB…")
                    continue
                }
            }
            val pezzo = coda.poll(500, TimeUnit.MILLISECONDS) ?: continue
            try {
                socket?.send(pezzo)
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

    private fun collega() {
        val (dest, rete) = destinazione() ?: run {
            stato = Stato(false, "", null, 0, "Ricerca del PC ${ab.nomePc}… (cavo USB con tethering attivo, oppure stessa rete Wi-Fi)")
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
        coda.clear()
        stato = Stato(false, "", null, 0, msg)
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
                            val kv = parti.drop(4).mapNotNull { p -> p.split("=", limit = 2).takeIf { it.size == 2 } }
                                .associate { it[0] to it[1] }
                            val nuovi = HashMap<String, String>()
                            for ((chiave, valore) in kv) {
                                val (v, ver) = valore.split("/", limit = 2).let { it[0] to it.getOrNull(1) }
                                if (ver != null && versioni[chiave] != ver) {
                                    versioni[chiave] = ver
                                    nuovi[chiave] = v
                                }
                            }
                            if (nuovi.isNotEmpty()) suComando(nuovi)
                            // PC dalla versione del 25/10: annuncio numerato, si risponde subito con l'ora
                            // dell'orologio dei fotogrammi, così il PC sa quando è stato ripreso ogni fotogramma
                            val ts = Orologio.adessoFlussoUs()
                            if (parti.size >= 4 && ts != null) {
                                val r = "SPIKELABS-T ${parti[3]} ${Orologio.baseId} $ts ${statoApp()}".trim().toByteArray()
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
