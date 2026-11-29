package app.aftershock

import android.content.Context
import android.content.Intent
import android.os.Build
import android.os.Bundle
import android.speech.RecognitionListener
import android.speech.RecognizerIntent
import android.speech.SpeechRecognizer
import android.util.Log
import org.json.JSONObject
import org.vosk.Model
import org.vosk.Recognizer
import org.vosk.android.SpeechService
import org.vosk.android.StorageService

// Voice dictation that works WITHOUT internet: the speech recognizer runs inside the app (no Google app screen).
// 1. Android's on-device recognizer when the phone has one (API 31+), fully offline.
// 2. Otherwise the default recognizer (Speech Services by Google) with "prefer offline".
// If the offline Spanish pack is missing it asks Android to download it (do it once, with signal).
/** Vosk models bundled in assets (model-en, model-es), unpacked once to internal storage and kept in memory. */
object OfflineSpeech {
    private val models = mutableMapOf<String, Model>()
    private val waiting = mutableMapOf<String, MutableList<(Model?) -> Unit>>()
    fun model(ctx: Context, lang: String, cb: (Model?) -> Unit) {
        models[lang]?.let { cb(it); return }
        waiting[lang]?.let { it += cb; return }
        waiting[lang] = mutableListOf(cb)
        StorageService.unpack(ctx.applicationContext, "model-$lang", "model-$lang",
            { m -> models[lang] = m; waiting.remove(lang)?.forEach { it(m) } },
            { e -> Log.w("AfterShock", "offline speech model $lang: ${e.message}"); waiting.remove(lang)?.forEach { it(null) } })
    }
    fun prewarm(ctx: Context) { model(ctx, "en") {}; model(ctx, "es") {} }
}

class Dictation(private val context: Context) {
    private var recognizer: SpeechRecognizer? = null
    private var vosk: SpeechService? = null
    private var session = 0
    private var langs = listOf<String>()

    val available get() = SpeechRecognizer.isRecognitionAvailable(context) || onDeviceAvailable
    private val onDeviceAvailable get() = Build.VERSION.SDK_INT >= 31 && SpeechRecognizer.isOnDeviceRecognitionAvailable(context)

    private fun intent(lang: String, preferOffline: Boolean = true) = Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH)
        .putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
        .putExtra(RecognizerIntent.EXTRA_LANGUAGE, lang)
        .putExtra(RecognizerIntent.EXTRA_PREFER_OFFLINE, preferOffline)
        .putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, true)
        .putExtra(RecognizerIntent.EXTRA_SPEECH_INPUT_COMPLETE_SILENCE_LENGTH_MILLIS, 2500L)

    /** Prepare offline dictation (download the language pack while there is signal). */
    fun prepareOffline(spanish: Boolean) {
        if (Build.VERSION.SDK_INT < 33 || !onDeviceAvailable) return
        runCatching {
            val r = SpeechRecognizer.createOnDeviceSpeechRecognizer(context)
            r.triggerModelDownload(intent(if (spanish) "es-US" else "en-US"))
            r.destroy()
        }.onFailure { Log.i("AfterShock", "offline voice pack: ${it.message}") }
    }

    fun start(spanish: Boolean, onPartial: (String) -> Unit, onFinal: (String) -> Unit, onEnd: (error: Int?) -> Unit) {
        stop()
        val id = ++session
        // Colombian Spanish first; offline packs are often published as es-US / es-ES.
        langs = if (spanish) listOf("es-CO", "es-US", "es-ES") else listOf("en-US")
        if (!app.aftershock.ai.TriageEngine.isOnline(context) || !available) startVosk(id, spanish, onPartial, onFinal, onEnd)
        else attempt(0, onDevice = onDeviceAvailable, preferOffline = true, onPartial, onFinal, onEnd)
    }

    private fun attempt(i: Int, onDevice: Boolean, preferOffline: Boolean, onPartial: (String) -> Unit, onFinal: (String) -> Unit, onEnd: (Int?) -> Unit) {
        val r = if (onDevice && Build.VERSION.SDK_INT >= 31) SpeechRecognizer.createOnDeviceSpeechRecognizer(context)
        else SpeechRecognizer.createSpeechRecognizer(context)
        recognizer = r
        r.setRecognitionListener(object : RecognitionListener {
            override fun onPartialResults(b: Bundle) { b.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)?.firstOrNull()?.let(onPartial) }
            override fun onResults(b: Bundle) {
                b.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)?.firstOrNull()?.let(onFinal)
                r.destroy(); if (recognizer === r) recognizer = null
                onEnd(null)
            }
            override fun onError(error: Int) {
                Log.i("AfterShock", "dictation error $error (lang ${langs.getOrNull(i)}, onDevice=$onDevice, preferOffline=$preferOffline)")
                r.destroy()
                if (recognizer !== r) return   // stopped or restarted meanwhile: ignore late callbacks
                val langProblem = error == SpeechRecognizer.ERROR_LANGUAGE_NOT_SUPPORTED || error == SpeechRecognizer.ERROR_LANGUAGE_UNAVAILABLE
                val online = app.aftershock.ai.TriageEngine.isOnline(context)
                when {
                    langProblem && i + 1 < langs.size -> attempt(i + 1, onDevice, preferOffline, onPartial, onFinal, onEnd)
                    // on-device engine can't do it: the default recognizer, still preferring offline
                    onDevice && (langProblem || error == SpeechRecognizer.ERROR_CLIENT || error == SpeechRecognizer.ERROR_SERVER) -> attempt(0, false, true, onPartial, onFinal, onEnd)
                    // no offline language pack on this phone but there is signal: recognize online (and fetch the pack)
                    langProblem && preferOffline && online -> { prepareOffline(langs[0].startsWith("es")); attempt(0, false, false, onPartial, onFinal, onEnd) }
                    // no language pack and no signal: the recognizer bundled in the app
                    langProblem -> { recognizer = null; startVosk(session, langs[0].startsWith("es"), onPartial, onFinal, onEnd) }
                    else -> { recognizer = null; onEnd(error) }
                }
            }
            override fun onReadyForSpeech(p: Bundle?) {}
            override fun onBeginningOfSpeech() {}
            override fun onRmsChanged(rms: Float) {}
            override fun onBufferReceived(b: ByteArray?) {}
            override fun onEndOfSpeech() {}
            override fun onEvent(t: Int, p: Bundle?) {}
        })
        r.startListening(intent(langs[i], preferOffline))
    }

    /** Offline dictation with Vosk: partial words while speaking; ends at the first pause or after 12 s. */
    private fun startVosk(id: Int, spanish: Boolean, onPartial: (String) -> Unit, onFinal: (String) -> Unit, onEnd: (Int?) -> Unit) {
        Log.i("AfterShock", "dictation: offline (Vosk ${if (spanish) "es" else "en"})")
        OfflineSpeech.model(context, if (spanish) "es" else "en") { m ->
            if (id != session) return@model                       // stopped while the model was loading
            if (m == null) { onEnd(SpeechRecognizer.ERROR_LANGUAGE_UNAVAILABLE); return@model }
            val svc = runCatching { SpeechService(Recognizer(m, 16000f), 16000f) }.getOrElse { onEnd(SpeechRecognizer.ERROR_AUDIO); return@model }
            vosk = svc
            fun texto(h: String?, k: String) = h?.let { runCatching { JSONObject(it).optString(k) }.getOrNull() }?.trim()?.takeIf { it.isNotEmpty() }
            fun terminar(final: String?) {
                if (id != session) return
                stopVosk(); final?.let(onFinal); onEnd(null)
            }
            svc.startListening(object : org.vosk.android.RecognitionListener {
                override fun onPartialResult(h: String?) { if (id == session) texto(h, "partial")?.let(onPartial) }
                override fun onResult(h: String?) { texto(h, "text")?.let { terminar(it) } }
                override fun onFinalResult(h: String?) { terminar(texto(h, "text")) }
                override fun onError(e: Exception?) { Log.w("AfterShock", "Vosk: ${e?.message}"); if (id == session) { stopVosk(); onEnd(SpeechRecognizer.ERROR_CLIENT) } }
                override fun onTimeout() { terminar(null) }
            }, 12_000)
        }
    }

    private fun stopVosk() { vosk?.runCatching { stop(); shutdown() }; vosk = null }

    fun stop() {
        session++
        recognizer?.runCatching { stopListening(); destroy() }
        recognizer = null
        stopVosk()
    }
}
