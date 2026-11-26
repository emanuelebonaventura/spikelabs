package it.spikelabs.camera

import android.annotation.SuppressLint
import android.content.Context
import android.hardware.camera2.CameraCaptureSession
import android.hardware.camera2.CameraCharacteristics
import android.hardware.camera2.CameraDevice
import android.hardware.camera2.CameraManager
import android.hardware.camera2.CameraMetadata
import android.hardware.camera2.CaptureRequest
import android.hardware.camera2.CaptureResult
import android.hardware.camera2.TotalCaptureResult
import android.hardware.camera2.params.OutputConfiguration
import android.hardware.camera2.params.SessionConfiguration
import android.media.MediaCodec
import android.media.MediaCodecInfo
import android.media.MediaFormat
import android.os.Bundle
import android.os.Handler
import android.os.HandlerThread
import android.util.Log
import android.util.Range
import android.util.Size
import android.view.Surface
import java.util.concurrent.CountDownLatch
import java.util.concurrent.Executor
import java.util.concurrent.TimeUnit

/**
 * Ripresa: Camera2 (camera posteriore principale) → encoder H.264 hardware (MediaCodec, ingresso da
 * Surface) → [suFotogramma] con i dati Annex B, il tempo relativo all'avvio dell'app e se è un chiave.
 *
 * Impostazioni pensate per l'analisi video di SpikeLabs (tracciamento di giocatori e palla):
 * 1080p, 30 o 60 fps fissi, stabilizzazione elettronica e ottica spente, niente B-frame,
 * un fotogramma chiave al secondo. Esposizione, messa a fuoco e bilanciamento del bianco si possono bloccare.
 *
 * L'anteprima è facoltativa: vive nel servizio ([ServizioRipresa]), e la schermata dell'app aggiunge o toglie
 * la sua superficie ([cambiaAnteprima]) senza fermare camera ed encoder. Senza schermata la ripresa continua.
 */
class Ripresa(
    private val ctx: Context,
    private var anteprima: Surface?,
    val fps: Int,
    /** Obiettivo scelto ([Obiettivo.codice]: P principale, G grandangolo). */
    val obiettivo: Obiettivo,
    zoomIniziale: Float,
    private val suFotogramma: (dati: ByteArray, ptsUs: Long, chiave: Boolean) -> Unit,
    private val suErrore: (String) -> Unit,
) {
    val misura = Size(1920, 1080)
    private val thread = HandlerThread("ripresa").also { it.start() }
    private val handler = Handler(thread.looper)
    private val esegui = Executor { handler.post(it) }
    private var camera: CameraDevice? = null
    private var sessione: CameraCaptureSession? = null
    private var encoder: MediaCodec? = null
    private var ingresso: Surface? = null
    private var config: ByteArray? = null          // SPS e PPS
    @Volatile private var fuocoAttuale: Float? = null
    /** Ultimo fotogramma uscito dall'encoder (ms): il servizio riavvia la ripresa se si ferma. */
    @Volatile var ultimoFotogramma = 0L
        private set
    var bloccata = false
        private set
    /** Zoom rispetto all'obiettivo (1 = nessuno), digitale; si cambia senza fermare la ripresa ([impostaZoom]). */
    @Volatile var zoom = zoomIniziale.coerceIn(1f, obiettivo.zoomMax)
        private set

    @SuppressLint("MissingPermission")
    fun avvia() {
        val cm = ctx.getSystemService(CameraManager::class.java)
        val id = obiettivo.id.takeIf { fps in obiettivo.fps } ?: sceltaCamera(cm)
            ?: return suErrore("Nessuna camera posteriore con 1080p a $fps fps")
        Orologio.tempoReale = cm.getCameraCharacteristics(id).get(CameraCharacteristics.SENSOR_INFO_TIMESTAMP_SOURCE) ==
            CameraMetadata.SENSOR_INFO_TIMESTAMP_SOURCE_REALTIME
        try {
            avviaEncoder()
        } catch (e: Exception) {
            return suErrore("Encoder H.264 non disponibile: ${e.message}")
        }
        cm.openCamera(id, esegui, object : CameraDevice.StateCallback() {
            override fun onOpened(c: CameraDevice) {
                camera = c
                apriSessione(c)
            }

            override fun onDisconnected(c: CameraDevice) {
                c.close(); camera = null
                suErrore("Camera occupata da un'altra app")
            }

            override fun onError(c: CameraDevice, errore: Int) {
                c.close(); camera = null
                suErrore("Errore della camera ($errore)")
            }
        })
    }

    fun ferma() {
        runCatching { sessione?.close() }
        runCatching { camera?.close() }
        runCatching { encoder?.stop() }
        runCatching { encoder?.release() }
        runCatching { ingresso?.release() }
        sessione = null; camera = null; encoder = null; ingresso = null
        thread.quitSafely()
    }

    /**
     * Mette o toglie la superficie dell'anteprima ricreando solo la sessione: camera ed encoder restano accesi.
     * Togliendola aspetta che la camera smetta di scriverci (la superficie sta per essere distrutta).
     */
    fun cambiaAnteprima(s: Surface?) {
        val fatto = CountDownLatch(1)
        handler.post {
            runCatching { sessione?.stopRepeating(); sessione?.abortCaptures() }
            runCatching { sessione?.close() }
            sessione = null
            anteprima = s
            camera?.let { runCatching { apriSessione(it) }.onFailure { e -> suErrore("Sessione della camera: ${e.message}") } }
            fatto.countDown()
        }
        fatto.await(1500, TimeUnit.MILLISECONDS)
    }

    /** Il prossimo fotogramma sarà un chiave (dopo un nuovo collegamento al PC). */
    fun richiediChiave() {
        runCatching { encoder?.setParameters(Bundle().apply { putInt(MediaCodec.PARAMETER_KEY_REQUEST_SYNC_FRAME, 0) }) }
    }

    /** Zoom digitale (1 = obiettivo intero), applicato alla richiesta ripetuta: la ripresa non si interrompe. */
    fun impostaZoom(z: Float) {
        zoom = z.coerceIn(1f, obiettivo.zoomMax)
        handler.post { ripeti() }
    }

    /** Blocca (o sblocca) esposizione, bilanciamento del bianco e messa a fuoco sui valori attuali. */
    fun blocca(si: Boolean) {
        bloccata = si
        handler.post { ripeti() }
    }

    // ---- camera
    private fun sceltaCamera(cm: CameraManager): String? {
        val candidate = cm.cameraIdList.filter {
            cm.getCameraCharacteristics(it).get(CameraCharacteristics.LENS_FACING) == CameraCharacteristics.LENS_FACING_BACK
        }
        return candidate.firstOrNull { id ->
            val ch = cm.getCameraCharacteristics(id)
            val mappa = ch.get(CameraCharacteristics.SCALER_STREAM_CONFIGURATION_MAP) ?: return@firstOrNull false
            val ok1080 = mappa.getOutputSizes(MediaCodec::class.java)?.contains(misura) == true
            val okFps = ch.get(CameraCharacteristics.CONTROL_AE_AVAILABLE_TARGET_FPS_RANGES)
                ?.any { it.lower == fps && it.upper == fps } == true
            ok1080 && okFps
        }
    }

    private fun apriSessione(c: CameraDevice) {
        val uscite = listOfNotNull(anteprima?.let { OutputConfiguration(it) }, OutputConfiguration(ingresso!!))
        c.createCaptureSession(SessionConfiguration(SessionConfiguration.SESSION_REGULAR, uscite, esegui,
            object : CameraCaptureSession.StateCallback() {
                override fun onConfigured(s: CameraCaptureSession) {
                    sessione = s
                    ripeti()
                }

                override fun onConfigureFailed(s: CameraCaptureSession) = suErrore("Configurazione della camera non riuscita")
            }))
    }

    private fun ripeti() {
        val c = camera ?: return
        val s = sessione ?: return
        val r = c.createCaptureRequest(CameraDevice.TEMPLATE_RECORD).apply {
            anteprima?.let { addTarget(it) }
            addTarget(ingresso!!)
            set(CaptureRequest.CONTROL_AE_TARGET_FPS_RANGE, Range(fps, fps))
            set(CaptureRequest.CONTROL_VIDEO_STABILIZATION_MODE, CameraMetadata.CONTROL_VIDEO_STABILIZATION_MODE_OFF)
            set(CaptureRequest.LENS_OPTICAL_STABILIZATION_MODE, CameraMetadata.LENS_OPTICAL_STABILIZATION_MODE_OFF)
            // grandangolo sulla camera principale (camere logiche): zoom < 1; zoom digitale = moltiplicato
            set(CaptureRequest.CONTROL_ZOOM_RATIO, (obiettivo.zoomBase * zoom).coerceIn(obiettivo.zoomMin, obiettivo.zoomLimite))
            set(CaptureRequest.CONTROL_AE_LOCK, bloccata)
            set(CaptureRequest.CONTROL_AWB_LOCK, bloccata)
            val fuoco = fuocoAttuale
            if (bloccata && fuoco != null) {
                set(CaptureRequest.CONTROL_AF_MODE, CameraMetadata.CONTROL_AF_MODE_OFF)
                set(CaptureRequest.LENS_FOCUS_DISTANCE, fuoco)
            } else {
                set(CaptureRequest.CONTROL_AF_MODE, CameraMetadata.CONTROL_AF_MODE_CONTINUOUS_VIDEO)
            }
        }.build()
        runCatching {
            s.setRepeatingRequest(r, object : CameraCaptureSession.CaptureCallback() {
                override fun onCaptureCompleted(s: CameraCaptureSession, q: CaptureRequest, ris: TotalCaptureResult) {
                    if (!bloccata) fuocoAttuale = ris.get(CaptureResult.LENS_FOCUS_DISTANCE)
                }
            }, handler)
        }.onFailure {
            // sessione appena chiusa da un cambio di anteprima: la nuova rifà la richiesta, non è un errore
            if (it !is IllegalStateException) suErrore("Richiesta alla camera non riuscita: ${it.message}")
        }
    }

    // ---- encoder
    private fun avviaEncoder() {
        val f = MediaFormat.createVideoFormat(MediaFormat.MIMETYPE_VIDEO_AVC, misura.width, misura.height).apply {
            setInteger(MediaFormat.KEY_COLOR_FORMAT, MediaCodecInfo.CodecCapabilities.COLOR_FormatSurface)
            setInteger(MediaFormat.KEY_BIT_RATE, if (fps >= 60) 16_000_000 else 10_000_000)
            setInteger(MediaFormat.KEY_FRAME_RATE, fps)
            setInteger(MediaFormat.KEY_I_FRAME_INTERVAL, 1)
            setInteger(MediaFormat.KEY_MAX_B_FRAMES, 0)
            setInteger(MediaFormat.KEY_PRIORITY, 0)                     // tempo reale
            setInteger(MediaFormat.KEY_PREPEND_HEADER_TO_SYNC_FRAMES, 1)
            setInteger(MediaFormat.KEY_BITRATE_MODE, MediaCodecInfo.EncoderCapabilities.BITRATE_MODE_CBR)
        }
        val e = MediaCodec.createEncoderByType(MediaFormat.MIMETYPE_VIDEO_AVC)
        e.setCallback(object : MediaCodec.Callback() {
            override fun onInputBufferAvailable(c: MediaCodec, i: Int) {}

            override fun onOutputBufferAvailable(c: MediaCodec, i: Int, info: MediaCodec.BufferInfo) {
                try {
                    val buf = c.getOutputBuffer(i)
                    if (buf != null && info.size > 0) {
                        val dati = ByteArray(info.size)
                        buf.position(info.offset); buf.get(dati)
                        if (info.flags and MediaCodec.BUFFER_FLAG_CODEC_CONFIG != 0) {
                            config = dati
                        } else {
                            val chiave = info.flags and MediaCodec.BUFFER_FLAG_KEY_FRAME != 0
                            // SPS/PPS davanti a ogni chiave, anche se l'encoder non li ripete da sé
                            val conConfig = if (chiave && config != null && !iniziaConSps(dati)) config!! + dati else dati
                            ultimoFotogramma = System.currentTimeMillis()
                            suFotogramma(conConfig, Orologio.relativo(info.presentationTimeUs), chiave)
                        }
                    }
                } catch (ex: Exception) {
                    Log.w("SpikeLabsCamera", "uscita encoder: ${ex.message}")
                } finally {
                    runCatching { c.releaseOutputBuffer(i, false) }
                }
            }

            override fun onError(c: MediaCodec, ex: MediaCodec.CodecException) = suErrore("Errore dell'encoder: ${ex.diagnosticInfo}")
            override fun onOutputFormatChanged(c: MediaCodec, formato: MediaFormat) {}
        }, handler)
        e.configure(f, null, null, MediaCodec.CONFIGURE_FLAG_ENCODE)
        ingresso = e.createInputSurface()
        e.start()
        encoder = e
    }

    private fun iniziaConSps(d: ByteArray): Boolean {
        val i = when {
            d.size > 4 && d[0] == 0.toByte() && d[1] == 0.toByte() && d[2] == 0.toByte() && d[3] == 1.toByte() -> 4
            d.size > 3 && d[0] == 0.toByte() && d[1] == 0.toByte() && d[2] == 1.toByte() -> 3
            else -> return false
        }
        return (d[i].toInt() and 0x1F) == 7
    }

    /**
     * Obiettivo posteriore utilizzabile a 1080p. [zoomBase] è il rapporto di zoom che dà la sua inquadratura sulla
     * camera [id]: 1 per una camera a sé, < 1 se il grandangolo è raggiungibile solo dalla camera principale
     * (camera logica: Android sceglie il sensore in base allo zoom).
     */
    data class Obiettivo(val codice: String, val nome: String, val id: String, val zoomBase: Float,
                         val zoomMin: Float, val zoomLimite: Float, val fps: List<Int>) {
        /** Zoom massimo offerto: oltre 4x il digitale non serve per riprendere un campo. */
        val zoomMax get() = minOf(4f, zoomLimite / zoomBase).coerceAtLeast(1f)
    }

    companion object {
        @Volatile private var cacheObiettivi: List<Obiettivo>? = null

        /**
         * Obiettivi posteriori a 1080p: P = principale (la prima camera posteriore, quella dell'app Fotocamera a 1x),
         * G = grandangolo, se c'è: una camera posteriore con focale più corta, oppure lo zoom < 1 della principale.
         * Moto g86 (misurato 2026-11-12): principale 4,81 mm 30/60 fps, grandangolo 1,66 mm (camera 2) solo 30.
         */
        fun obiettivi(ctx: Context): List<Obiettivo> = cacheObiettivi ?: run {
            val cm = ctx.getSystemService(CameraManager::class.java)
            class Cam(val id: String, val focale: Float, val zmin: Float, val zmax: Float, val fps: List<Int>)
            val cams = cm.cameraIdList.mapNotNull { id ->
                val ch = cm.getCameraCharacteristics(id)
                if (ch.get(CameraCharacteristics.LENS_FACING) != CameraCharacteristics.LENS_FACING_BACK) return@mapNotNull null
                val mappa = ch.get(CameraCharacteristics.SCALER_STREAM_CONFIGURATION_MAP) ?: return@mapNotNull null
                if (mappa.getOutputSizes(MediaCodec::class.java)?.contains(Size(1920, 1080)) != true) return@mapNotNull null
                val fps = ch.get(CameraCharacteristics.CONTROL_AE_AVAILABLE_TARGET_FPS_RANGES)
                    ?.filter { it.lower == it.upper && (it.upper == 30 || it.upper == 60) }?.map { it.upper }?.distinct()?.sorted()
                    ?: emptyList()
                if (fps.isEmpty()) return@mapNotNull null
                val z = ch.get(CameraCharacteristics.CONTROL_ZOOM_RATIO_RANGE) ?: Range(1f, 1f)
                Cam(id, ch.get(CameraCharacteristics.LENS_INFO_AVAILABLE_FOCAL_LENGTHS)?.minOrNull() ?: 0f, z.lower, z.upper, fps)
            }
            val p = cams.firstOrNull() ?: return@run emptyList()
            val out = mutableListOf(Obiettivo("P", "Principale", p.id, 1f, p.zmin, p.zmax, p.fps))
            val g = cams.drop(1).filter { it.focale > 0f && it.focale < p.focale * 0.8f }.minByOrNull { it.focale }
            if (g != null) out += Obiettivo("G", "Grandangolo", g.id, 1f, g.zmin, g.zmax, g.fps)
            else if (p.zmin <= 0.75f) out += Obiettivo("G", "Grandangolo", p.id, p.zmin, p.zmin, p.zmax, p.fps)
            out.also { cacheObiettivi = it }
        }

        fun obiettivo(ctx: Context, codice: String?): Obiettivo? =
            obiettivi(ctx).let { l -> l.firstOrNull { it.codice == codice } ?: l.firstOrNull() }

        /** fps disponibili a 1080p sull'obiettivo (30 e/o 60). */
        fun fpsDisponibili(ctx: Context, codice: String? = null): List<Int> = obiettivo(ctx, codice)?.fps ?: emptyList()
    }
}
