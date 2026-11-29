package app.aftershock

import android.annotation.SuppressLint
import android.app.Application
import android.content.Context
import android.location.LocationManager
import android.os.Build
import android.os.CancellationSignal
import android.speech.tts.TextToSpeech
import android.speech.tts.UtteranceProgressListener
import app.aftershock.ai.TriageEngine
import app.aftershock.ai.setProtocolOverrides
import app.aftershock.data.Location
import app.aftershock.data.Profile
import app.aftershock.data.ReportQueue
import com.google.firebase.Firebase
import com.google.firebase.appcheck.appCheck
import com.google.firebase.appcheck.debug.DebugAppCheckProviderFactory
import com.google.firebase.initialize
import com.google.firebase.remoteconfig.remoteConfig
import com.google.firebase.remoteconfig.remoteConfigSettings
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.withTimeoutOrNull
import java.util.Locale
import kotlin.coroutines.resume

class App : Application() {
    lateinit var queue: ReportQueue
        private set

    override fun onCreate() {
        super.onCreate()
        Firebase.initialize(this)
        // App Check is required by Firebase AI Logic. Debug provider for the hackathon build (accepted by the rules);
        // the debug token printed in logcat is registered in the Firebase console / CLI.
        Firebase.appCheck.installAppCheckProviderFactory(DebugAppCheckProviderFactory.getInstance())
        queue = ReportQueue(this)
        // Remote Config: safety-instruction texts editable without a new release (cached → also offline).
        Firebase.remoteConfig.apply {
            setConfigSettingsAsync(remoteConfigSettings { minimumFetchIntervalInSeconds = 600 })
            setDefaultsAsync(mapOf("protocols_v1" to "{}"))
            setProtocolOverrides(getString("protocols_v1"))
            fetchAndActivate().addOnCompleteListener { setProtocolOverrides(getString("protocols_v1")) }
        }
        OfflineSpeech.prewarm(this)   // unpack the bundled offline speech models in the background
        // Once, while there is signal: ask Android to download the offline speech pack for dictation.
        val prefs = getSharedPreferences("aftershock", MODE_PRIVATE)
        if (!prefs.getBoolean("voicePrepared", false) && TriageEngine.isOnline(this)) {
            Dictation(this).prepareOffline(java.util.Locale.getDefault().language == "es")
            prefs.edit().putBoolean("voicePrepared", true).apply()
        }
    }
}

val Context.app get() = applicationContext as App

// ---------- profile (only the last 4 ID digits ever leave the phone) ----------
object ProfileStore {
    fun load(c: Context): Profile? {
        val p = c.getSharedPreferences("aftershock", Context.MODE_PRIVATE)
        return Profile(p.getString("name", "")!!, p.getString("docType", "CC")!!, p.getString("docNumber", "")!!, p.getString("phone", "")!!)
            .takeIf { it.complete }
    }
    fun save(c: Context, p: Profile) {
        c.getSharedPreferences("aftershock", Context.MODE_PRIVATE).edit()
            .putString("name", p.name.trim()).putString("docType", p.docType).putString("docNumber", p.docNumber.trim()).putString("phone", p.phone.trim())
            .apply()
    }
}

// ---------- GPS: works without data (satellites); never blocks a report for more than a few seconds ----------
object Gps {
    @SuppressLint("MissingPermission")
    suspend fun locate(c: Context, timeoutMs: Long = 8000): Location {
        val lm = c.getSystemService(LocationManager::class.java) ?: return Location.UNAVAILABLE
        val providers = listOf(LocationManager.GPS_PROVIDER, LocationManager.NETWORK_PROVIDER).filter { runCatching { lm.isProviderEnabled(it) }.getOrDefault(false) }
        if (providers.isEmpty()) return Location.UNAVAILABLE
        val fresh = if (Build.VERSION.SDK_INT >= 30) withTimeoutOrNull(timeoutMs) {
            suspendCancellableCoroutine<android.location.Location?> { cont ->
                val cancel = CancellationSignal()
                cont.invokeOnCancellation { cancel.cancel() }
                runCatching { lm.getCurrentLocation(providers.first(), cancel, c.mainExecutor) { cont.resume(it) } }.onFailure { cont.resume(null) }
            }
        } else null
        val loc = fresh ?: providers.mapNotNull { runCatching { lm.getLastKnownLocation(it) }.getOrNull() }.maxByOrNull { it.time }
        return loc?.let { Location(Math.round(it.latitude * 1e6) / 1e6, Math.round(it.longitude * 1e6) / 1e6, it.accuracy.toInt(), "GPS") } ?: Location.UNAVAILABLE
    }
}

// ---------- voice: reads the instructions aloud with the phone's own (offline) text-to-speech ----------
class Speaker(context: Context) : TextToSpeech.OnInitListener {
    private val tts = TextToSpeech(context.applicationContext, this)
    private var ready = false
    private var pending: (() -> Unit)? = null
    @Volatile private var last = -1
    var onLine: (Int) -> Unit = {}
    var onDone: () -> Unit = {}

    override fun onInit(status: Int) {
        ready = status == TextToSpeech.SUCCESS
        tts.setSpeechRate(0.95f) // calm and clear for someone under stress
        tts.setOnUtteranceProgressListener(object : UtteranceProgressListener() {
            override fun onStart(id: String) { id.toIntOrNull()?.let { onLine(it) } }
            override fun onDone(id: String) { if (id.toIntOrNull() == last) onDone() }
            @Deprecated("Deprecated in Java") override fun onError(id: String) { onDone() }
        })
        pending?.invoke(); pending = null
    }

    fun speak(lines: List<String>, spanish: Boolean) {
        val run = {
            tts.language = if (spanish) Locale.forLanguageTag("es-CO").takeIf { tts.isLanguageAvailable(it) >= 0 } ?: Locale("es") else Locale.US
            last = lines.lastIndex
            lines.forEachIndexed { i, s -> tts.speak(s, if (i == 0) TextToSpeech.QUEUE_FLUSH else TextToSpeech.QUEUE_ADD, null, "$i") }
        }
        if (ready) run() else pending = run
    }

    fun stop() { tts.stop(); onDone() }
    fun shutdown() = tts.shutdown()
}
