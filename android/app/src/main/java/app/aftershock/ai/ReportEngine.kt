package app.aftershock.ai

// AfterShock — motor de reportes híbrido para Android (Firebase AI Logic + Gemini Nano vía AICore)
// La IA SOLO interpreta el texto. Hora, GPS, perfil, ID y código los arma la app (determinístico).
//
// build.gradle.kts (módulo app) — versiones según docs oficiales nov 2026:
//   plugins { id("com.google.devtools.ksp"); kotlin("plugin.serialization") }
//   implementation("com.google.firebase:firebase-ai:18.2.0")
//   implementation("com.google.firebase:firebase-ai-ondevice:16.0.0-beta08")
//   implementation("com.google.firebase:firebase-appcheck-debug:20.1.0")
//   minSdk = 26

import com.google.firebase.Firebase
import com.google.firebase.ai.InferenceMode
import com.google.firebase.ai.OnDeviceConfig
import com.google.firebase.ai.ai
import com.google.firebase.ai.annotations.Generable
import com.google.firebase.ai.type.GenerativeBackend
import kotlinx.serialization.Serializable
import java.time.OffsetDateTime
import java.time.format.DateTimeFormatter
import java.util.UUID

// ---------- 1. Lo único que genera la IA ----------
// En el dispositivo NO se admiten enum class anotadas ni esquemas manuales: usamos String
// y validamos contra listas cerradas en código. Salida corta (< ~256 tokens on-device).

@Serializable
@Generable(description = "Emergency triage classification of a citizen report")
data class Triage(
    val primaryIncident: String,      // uno de INCIDENT_TYPES
    val secondaryRisk: String,        // uno de INCIDENT_TYPES o "none"
    val severity: String,             // RED | ORANGE | YELLOW | GREEN
    val peopleAffected: Int,
    val victimStatus: String,         // conscious | unconscious | unknown | safe
    val explosionRisk: Boolean,
    val resources: List<String>,      // de RESOURCES
    val protocols: List<String>,      // de PROTOCOLS, máx 4
    val confidence: Double,           // 0..1
    val followUpQuestion: String? = null,
) {
    companion object // requerido por KSP para generar firebaseAISchema()
}

val INCIDENT_TYPES = setOf(
    "trapped_person", "structural_collapse", "fire", "gas_leak", "injured_person",
    "missing_person", "flooding", "electrical_hazard", "medical_emergency", "safe_report", "other",
)
val SEVERITIES = setOf("RED", "ORANGE", "YELLOW", "GREEN")
val RESOURCES = setOf("fire_rescue", "gas_control", "ambulance", "police", "structural_engineer", "shelter")
val PROTOCOLS = setOf(
    "GAS_NO_SPARKS", "GAS_SHUT_VALVE_IF_SAFE", "DO_NOT_ENTER_STRUCTURE", "STAY_VISIBLE",
    "MOVE_TO_OPEN_AREA", "CALL_OUT_TO_VICTIM", "DO_NOT_MOVE_INJURED", "APPLY_PRESSURE_BLEEDING",
    "AVOID_POWER_LINES", "FIRE_EVACUATE_LOW", "HIGH_GROUND", "SAVE_BATTERY",
)

// ---------- 2. Modelo híbrido ----------

val model = Firebase.ai(backend = GenerativeBackend.googleAI())
    .generativeModel(
        modelName = "gemini-3.5-flash-lite", // nube (fallback). Verificar nombre vigente en la consola.
        onDeviceConfig = OnDeviceConfig(mode = InferenceMode.PREFER_ON_DEVICE),
    )

// Estado / descarga del modelo local: usar FirebaseAIOnDevice.checkStatus() y
// FirebaseAIOnDevice.download() (Flow<DownloadStatus>) en la pantalla de onboarding
// "Listo para emergencias sin señal". El SDK NO descarga el modelo durante una inferencia.

// ---------- 3. Prompt (una vuelta, en inglés: docs dicen que solo EN y KO están validados on-device) ----------

private fun buildPrompt(userText: String): String = """
You are an emergency triage classifier for earthquakes and disasters.
Classify the citizen report (may be in Spanish). Use ONLY these values:
primaryIncident/secondaryRisk: ${INCIDENT_TYPES.joinToString()} (secondaryRisk may be "none")
severity: RED (immediate threat to life: trapped, unconscious, fire, gas near people), ORANGE (injured or severe damage), YELLOW (property damage only), GREEN (reporter is safe). Two combined hazards = RED.
victimStatus: conscious, unconscious, unknown, safe
resources: ${RESOURCES.joinToString()}
protocols (max 4, most urgent first): ${PROTOCOLS.joinToString()}
Never invent facts; use "unknown" or 0. If confidence < 0.7 add ONE short followUpQuestion in the reporter's language.

Example: "mi vecina está atrapada, huele a gas" ->
primaryIncident=trapped_person, secondaryRisk=gas_leak, severity=RED, peopleAffected=1, victimStatus=unknown, explosionRisk=true, resources=[fire_rescue,gas_control,ambulance], protocols=[GAS_NO_SPARKS,DO_NOT_ENTER_STRUCTURE,GAS_SHUT_VALVE_IF_SAFE,STAY_VISIBLE], confidence=0.91

Report: "${userText.replace("\"", "'").take(600)}"
""".trimIndent()

// ---------- 4. Reporte final ----------

data class Location(val lat: Double?, val lng: Double?, val accuracyM: Int?, val source: String)
data class Profile(val name: String, val docType: String, val docNumber: String)

data class EmergencyReport(
    val reportId: String,
    val emergencyCode: String,
    val priority: Int,
    val timestamp: String,
    val location: Location,
    val reporterName: String,
    val reporterDocument: String,
    val triage: Triage,
    val originalText: String,
    val processedBy: String,      // ON_DEVICE | IN_CLOUD | PENDING
    val syncStatus: String,       // queued_offline | sent
)

private val ABBR = mapOf(
    "trapped_person" to "ATR", "structural_collapse" to "COL", "fire" to "FUE", "gas_leak" to "GAS",
    "injured_person" to "HER", "missing_person" to "DES", "flooding" to "INU", "electrical_hazard" to "ELE",
    "medical_emergency" to "MED", "safe_report" to "OK", "other" to "OTR",
)
private val SEV_ES = mapOf("RED" to "ROJO", "ORANGE" to "NARANJA", "YELLOW" to "AMARILLO", "GREEN" to "VERDE")
private val PRIORITY = mapOf("RED" to 1, "ORANGE" to 2, "YELLOW" to 3, "GREEN" to 4)

/** Normaliza la salida de la IA contra las listas cerradas (nunca confiar ciegamente). */
private fun Triage.sanitized(): Triage {
    val primary = primaryIncident.takeIf { it in INCIDENT_TYPES } ?: "other"
    val secondary = secondaryRisk.takeIf { it in INCIDENT_TYPES } ?: "none"
    var sev = severity.uppercase().takeIf { it in SEVERITIES } ?: "ORANGE"
    // Regla dura: dos peligros combinados = ROJO (aunque el modelo diga otra cosa)
    if (secondary != "none" && primary != "safe_report") sev = "RED"
    return copy(
        primaryIncident = primary,
        secondaryRisk = secondary,
        severity = sev,
        peopleAffected = peopleAffected.coerceAtLeast(0),
        resources = resources.filter { it in RESOURCES },
        protocols = protocols.filter { it in PROTOCOLS }.take(4).ifEmpty { listOf("STAY_VISIBLE") },
        confidence = confidence.coerceIn(0.0, 1.0),
    )
}

private fun fallbackTriage() = Triage(
    primaryIncident = "other", secondaryRisk = "none", severity = "ORANGE", peopleAffected = 0,
    victimStatus = "unknown", explosionRisk = false, resources = emptyList(),
    protocols = listOf("STAY_VISIBLE", "SAVE_BATTERY"), confidence = 0.0,
)

suspend fun createEmergencyReport(
    userText: String,
    profile: Profile,
    location: Location,        // del FusedLocationProvider / LocationManager (GPS funciona sin datos)
    isOnline: Boolean,
    cityCode: String = "PER",
): EmergencyReport {
    var processedBy = "PENDING"
    val triage = try {
        val response = model.generateObject(Triage.firebaseAISchema(), buildPrompt(userText))
        processedBy = response.response.inferenceSource.toString() // ON_DEVICE | IN_CLOUD
        response.getObject()?.sanitized() ?: fallbackTriage()
    } catch (e: Exception) {
        // Sin modelo local y sin red: el reporte NO se pierde; queda para triage en la nube.
        fallbackTriage()
    }

    val code = buildList {
        add(SEV_ES.getValue(triage.severity))
        add(ABBR.getValue(triage.primaryIncident))
        ABBR[triage.secondaryRisk]?.let { add(it) }
    }.joinToString("-")

    val now = OffsetDateTime.now()
    return EmergencyReport(
        reportId = "AS-${now.format(DateTimeFormatter.BASIC_ISO_DATE).take(8)}-$cityCode-" +
            UUID.randomUUID().toString().take(6).uppercase(),
        emergencyCode = code,
        priority = PRIORITY.getValue(triage.severity),
        timestamp = now.withNano(0).format(DateTimeFormatter.ISO_OFFSET_DATE_TIME),
        location = location,
        reporterName = profile.name,
        reporterDocument = "${profile.docType} ****${profile.docNumber.takeLast(4)}", // nunca en claro
        triage = triage,
        originalText = userText,
        processedBy = processedBy,
        syncStatus = if (isOnline) "sent" else "queued_offline", // Firestore offline encola solo
    )
}
