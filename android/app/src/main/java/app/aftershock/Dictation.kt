package app.aftershock

import android.content.Context
import android.content.Intent
import android.os.Build
import android.os.Bundle
import android.speech.RecognitionListener
import android.speech.RecognizerIntent
import android.speech.SpeechRecognizer
import android.util.Log

// Voice dictation that works WITHOUT internet: the speech recognizer runs inside the app (no Google app screen).
// 1. Android's on-device recognizer when the phone has one (API 31+), fully offline.
// 2. Otherwise the default recognizer (Speech Services by Google) with "prefer offline".
// If the offline Spanish pack is missing it asks Android to download it (do it once, with signal).
class Dictation(private val context: Context) {
    private var recognizer: SpeechRecognizer? = null
    private var langs = listOf<String>()

    val available get() = SpeechRecognizer.isRecognitionAvailable(context) || onDeviceAvailable
    private val onDeviceAvailable get() = Build.VERSION.SDK_INT >= 31 && SpeechRecognizer.isOnDeviceRecognitionAvailable(context)

    private fun intent(lang: String) = Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH)
        .putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
        .putExtra(RecognizerIntent.EXTRA_LANGUAGE, lang)
        .putExtra(RecognizerIntent.EXTRA_PREFER_OFFLINE, true)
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
        // Colombian Spanish first; offline packs are often published as es-US / es-ES.
        langs = if (spanish) listOf("es-CO", "es-US", "es-ES") else listOf("en-US")
        attempt(0, onDevice = onDeviceAvailable, onPartial, onFinal, onEnd)
    }

    private fun attempt(i: Int, onDevice: Boolean, onPartial: (String) -> Unit, onFinal: (String) -> Unit, onEnd: (Int?) -> Unit) {
        val r = if (onDevice && Build.VERSION.SDK_INT >= 31) SpeechRecognizer.createOnDeviceSpeechRecognizer(context)
        else SpeechRecognizer.createSpeechRecognizer(context)
        recognizer = r
        r.setRecognitionListener(object : RecognitionListener {
            override fun onPartialResults(b: Bundle) { b.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)?.firstOrNull()?.let(onPartial) }
            override fun onResults(b: Bundle) {
                b.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)?.firstOrNull()?.let(onFinal)
                onEnd(null)
            }
            override fun onError(error: Int) {
                Log.i("AfterShock", "dictation error $error (lang ${langs.getOrNull(i)}, onDevice=$onDevice)")
                r.destroy()
                val langProblem = error == SpeechRecognizer.ERROR_LANGUAGE_NOT_SUPPORTED || error == SpeechRecognizer.ERROR_LANGUAGE_UNAVAILABLE
                when {
                    langProblem && i + 1 < langs.size -> attempt(i + 1, onDevice, onPartial, onFinal, onEnd)
                    // on-device engine can't do it: try the default recognizer (prefer offline) once
                    onDevice && (langProblem || error == SpeechRecognizer.ERROR_CLIENT || error == SpeechRecognizer.ERROR_SERVER) -> attempt(0, false, onPartial, onFinal, onEnd)
                    else -> onEnd(error)
                }
            }
            override fun onReadyForSpeech(p: Bundle?) {}
            override fun onBeginningOfSpeech() {}
            override fun onRmsChanged(rms: Float) {}
            override fun onBufferReceived(b: ByteArray?) {}
            override fun onEndOfSpeech() {}
            override fun onEvent(t: Int, p: Bundle?) {}
        })
        r.startListening(intent(langs[i]))
    }

    fun stop() {
        recognizer?.runCatching { stopListening(); destroy() }
        recognizer = null
    }
}
