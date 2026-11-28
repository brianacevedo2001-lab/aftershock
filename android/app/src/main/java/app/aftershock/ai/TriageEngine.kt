@file:OptIn(com.google.firebase.ai.type.PublicPreviewAPI::class)

package app.aftershock.ai

import android.content.Context
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import android.util.Log
import com.google.firebase.Firebase
import com.google.firebase.ai.GenerativeModel
import com.google.firebase.ai.InferenceMode
import com.google.firebase.ai.InferenceSource
import com.google.firebase.ai.OnDeviceConfig
import com.google.firebase.ai.ai
import com.google.firebase.ai.ondevice.FirebaseAIOnDevice
import com.google.firebase.ai.ondevice.OnDeviceModelStatus
import com.google.firebase.ai.type.GenerativeBackend
import com.google.firebase.ai.type.Schema
import com.google.firebase.ai.type.generationConfig
import kotlinx.coroutines.withTimeout
import org.json.JSONObject

// AfterShock — tiered triage, same contract as the web app (src/ai/triage.js):
//   1. Gemini Nano on the device (Firebase AI Logic hybrid, PREFER_ON_DEVICE via AICore) — works offline
//   2. Gemini in the cloud (the same hybrid model falls back automatically) — any phone with signal
//   3. Local rules (no AI, no network) — any phone, always works

const val CLOUD_MODEL = "gemini-3.5-flash-lite"

enum class Engine(val key: String) { ON_DEVICE("on_device"), IN_CLOUD("in_cloud"), LOCAL_RULES("local_rules") }

data class TriageResult(val triage: Triage, val engine: Engine)

private val triageSchema = Schema.obj(
    properties = mapOf(
        "primary_incident" to Schema.enumeration(INCIDENT_TYPES),
        "secondary_risks" to Schema.array(Schema.enumeration(INCIDENT_TYPES)),
        "severity" to Schema.enumeration(SEVERITIES),
        "people_affected" to Schema.integer(),
        "victim_relation" to Schema.string(),
        "victim_status" to Schema.enumeration(VICTIM_STATUSES),
        "explosion_risk" to Schema.boolean(),
        "resources_needed" to Schema.array(Schema.enumeration(RESOURCES)),
        "protocols" to Schema.array(Schema.enumeration(PROTOCOLS)),
        "confidence" to Schema.double(),
        "follow_up_question" to Schema.string(),
        "summary_en" to Schema.string(),
    ),
    optionalProperties = listOf("victim_relation", "follow_up_question"),
)

private val config = generationConfig {
    responseMimeType = "application/json"
    responseSchema = triageSchema
    temperature = 0.1f
}

private val ai by lazy { Firebase.ai(backend = GenerativeBackend.googleAI()) }

/** Hybrid model: on-device when Gemini Nano is ready, otherwise the cloud. */
val hybridModel: GenerativeModel by lazy {
    ai.generativeModel(
        modelName = CLOUD_MODEL,
        generationConfig = config,
        onDeviceConfig = OnDeviceConfig(mode = InferenceMode.PREFER_ON_DEVICE, maxOutputTokens = 256, temperature = 0.1f),
    )
}

/** Cloud-only model, used to re-triage reports that local rules classified while offline. */
private val cloudModel: GenerativeModel by lazy { ai.generativeModel(modelName = CLOUD_MODEL, generationConfig = config) }

object TriageEngine {
    private const val TAG = "AfterShock"

    /** "available" | "downloadable" | "downloading" | "unavailable" — whether Gemini Nano can run on this phone. */
    suspend fun onDeviceStatus(): String = try {
        when (FirebaseAIOnDevice.checkStatus()) {
            OnDeviceModelStatus.AVAILABLE -> "available"
            OnDeviceModelStatus.DOWNLOADABLE -> "downloadable"
            OnDeviceModelStatus.DOWNLOADING -> "downloading"
            else -> "unavailable"
        }
    } catch (e: Throwable) {
        Log.i(TAG, "On-device model not supported here: ${e.message}")
        "unavailable"
    }

    /** Ask AICore to download Gemini Nano when the phone supports it (Settings → "prepare for emergencies"). */
    suspend fun downloadOnDeviceModel(onProgress: (String) -> Unit) {
        try {
            FirebaseAIOnDevice.download().collect { onProgress(it::class.simpleName ?: "…") }
        } catch (e: Throwable) {
            Log.w(TAG, "On-device download failed", e)
        }
    }

    fun isOnline(context: Context): Boolean {
        val cm = context.getSystemService(ConnectivityManager::class.java) ?: return false
        val caps = cm.getNetworkCapabilities(cm.activeNetwork) ?: return false
        return caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET) && caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_VALIDATED)
    }

    /** Which engine would run right now (shown on the report screen, honestly). */
    suspend fun engineNow(context: Context): Engine = when {
        onDeviceStatus() == "available" -> Engine.ON_DEVICE
        isOnline(context) -> Engine.IN_CLOUD
        else -> Engine.LOCAL_RULES
    }

    /** Classify a citizen report with the best tier available on THIS phone, right now. */
    suspend fun triage(context: Context, text: String, form: GuidedForm): TriageResult {
        val nano = onDeviceStatus() == "available"
        if (nano || isOnline(context)) {
            try {
                // Weak signal: don't make a person in danger wait; local rules take over after the timeout.
                return runModel(hybridModel, text, form, if (nano) 30_000 else 15_000)
            } catch (e: Throwable) {
                Log.w(TAG, "AI triage failed, using local rules", e)
            }
        }
        return TriageResult(sanitizeTriage(localTriage(text, form)), Engine.LOCAL_RULES)
    }

    /** Re-triage in the cloud a report classified by local rules (called when signal returns). */
    suspend fun cloudRetriage(text: String, form: GuidedForm, timeoutMs: Long = 6_000): Triage = runModel(cloudModel, text, form, timeoutMs).triage

    private suspend fun runModel(model: GenerativeModel, text: String, form: GuidedForm, ms: Long): TriageResult {
        val response = withTimeout(ms) { model.generateContent(buildPrompt(text, form)) }
        val raw = response.text ?: error("empty response")
        // On-device answers may wrap the JSON in prose or fences: keep the outermost object.
        val json = raw.substring(raw.indexOf('{').coerceAtLeast(0), raw.lastIndexOf('}') + 1)
        val engine = if (response.inferenceSource == InferenceSource.ON_DEVICE) Engine.ON_DEVICE else Engine.IN_CLOUD
        Log.i(TAG, "Triage by $engine")
        return TriageResult(sanitizeTriage(JSONObject(json)), engine)
    }

    // Single turn: Gemini Nano does not support multi-turn chats. Same prompt as the web app.
    fun buildPrompt(text: String, form: GuidedForm): String {
        val checked = form.checked()
        val formLine = if (checked.isNotEmpty() || form.people > 0)
            "\nGuided form answers (explicit, trust them): ${checked.joinToString(", ").ifEmpty { "none" }}${if (form.people > 0) "; people: ${form.people}" else ""}"
        else ""
        val report = text.ifBlank { "(no text, use the guided form answers)" }.replace("\"", "'").take(1000)
        return """You are an emergency triage classifier for earthquake and disaster response.
Read the citizen report (any language, often Spanish) and return ONLY the JSON defined by the schema.

Severity rules:
- RED: immediate threat to life (trapped person, unconscious victim, fire, gas leak with people nearby, collapse with people inside).
- ORANGE: injured people or severe structural damage, no immediate threat to life.
- YELLOW: property damage, nobody at risk.
- GREEN: the person reports being safe.
- Two combined hazards (e.g. trapped person + gas) are ALWAYS RED.

Rules:
- Do NOT invent facts. If unknown, use "unknown" or 0.
- "protocols": choose only codes that apply, most urgent first, max 4. Codes: ${PROTOCOLS.joinToString(", ")}.
- "confidence": 0 to 1. If below 0.7, write ONE short "follow_up_question" in the user's language.
- "summary_en": one sentence in English for international responders.

Examples:
Report: "mi vecina está atrapada, huele a gas"
{"primary_incident":"trapped_person","secondary_risks":["gas_leak"],"severity":"RED","people_affected":1,"victim_relation":"neighbor","victim_status":"unknown","explosion_risk":true,"resources_needed":["fire_rescue","gas_control","ambulance"],"protocols":["GAS_NO_SPARKS","DO_NOT_ENTER_STRUCTURE","GAS_SHUT_VALVE_IF_SAFE","STAY_VISIBLE"],"confidence":0.91,"summary_en":"One neighbor trapped with a suspected gas leak; explosion risk."}

Report: "estamos bien, solo se cayó una pared del patio"
{"primary_incident":"safe_report","secondary_risks":["structural_collapse"],"severity":"YELLOW","people_affected":0,"victim_status":"safe","explosion_risk":false,"resources_needed":["structural_engineer"],"protocols":["MOVE_TO_OPEN_AREA","SAVE_BATTERY"],"confidence":0.88,"summary_en":"Household safe; a patio wall collapsed."}
$formLine
Report: "$report""""
    }
}
