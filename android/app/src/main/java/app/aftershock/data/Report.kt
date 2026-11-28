package app.aftershock.data

import app.aftershock.ai.Engine
import app.aftershock.ai.GuidedForm
import app.aftershock.ai.Triage
import org.json.JSONObject
import java.security.SecureRandom
import java.time.OffsetDateTime
import java.time.format.DateTimeFormatter

// Deterministic report assembly. The AI only classifies; date, GPS, profile, report ID and emergency code
// are built here, identically for every triage tier and identically to the web app (src/ai/report.js).

private val CODE_ABBR = mapOf(
    "trapped_person" to "ATR", "structural_collapse" to "COL", "fire" to "FUE", "gas_leak" to "GAS", "injured_person" to "HER",
    "missing_person" to "DES", "flooding" to "INU", "electrical_hazard" to "ELE", "medical_emergency" to "MED", "safe_report" to "OK", "other" to "OTR",
)
private val SEVERITY_ES = mapOf("RED" to "ROJO", "ORANGE" to "NARANJA", "YELLOW" to "AMARILLO", "GREEN" to "VERDE")
val PRIORITY = mapOf("RED" to 1, "ORANGE" to 2, "YELLOW" to 3, "GREEN" to 4)

fun buildEmergencyCode(t: Triage, severity: String = t.severity): String =
    listOfNotNull(SEVERITY_ES[severity], CODE_ABBR[t.primaryIncident], t.secondaryRisks.firstOrNull()?.let { CODE_ABBR[it] }).joinToString("-")

private val rnd = SecureRandom()
fun buildReportId(now: OffsetDateTime = OffsetDateTime.now(), city: String = "PER"): String {
    val chars = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ"
    val rand = (1..6).map { chars[rnd.nextInt(chars.length)] }.joinToString("")
    return "AS-${now.format(DateTimeFormatter.BASIC_ISO_DATE).take(8)}-$city-$rand"
}

fun maskDocument(type: String, number: String): String {
    val digits = number.filter { !it.isWhitespace() }
    return if (digits.isEmpty()) "" else "$type ****${digits.takeLast(4)}"
}

data class Profile(val name: String = "", val docType: String = "CC", val docNumber: String = "", val phone: String = "") {
    val complete get() = name.isNotBlank() && docNumber.isNotBlank()
}

data class Location(val lat: Double?, val lng: Double?, val accuracyM: Int?, val source: String) {
    fun toMap(): Map<String, Any?> = mapOf("lat" to lat, "lng" to lng, "accuracy_m" to accuracyM, "source" to source)
    companion object {
        val UNAVAILABLE = Location(null, null, null, "unavailable")
        fun fromJson(o: JSONObject?) = if (o == null || o.isNull("lat")) UNAVAILABLE
        else Location(o.getDouble("lat"), o.getDouble("lng"), o.optInt("accuracy_m"), o.optString("source", "GPS"))
    }
}

/** A citizen report as stored on the phone (queue) and uploaded to Firestore. */
data class Report(
    val reportId: String,
    val emergencyCode: String,
    val priority: Int,
    val timestamp: String,
    val location: Location,
    val reporter: Profile,
    val incident: Triage,
    val form: GuidedForm,
    val originalText: String,
    val processedBy: Engine,
    val syncStatus: String = "queued_offline",
    val cloudTriage: Triage? = null,
) {
    /** Firestore document, same fields as the web app so the command center reads both. */
    fun toFirestore(uid: String): Map<String, Any?> = buildMap {
        put("report_id", reportId)
        put("emergency_code", emergencyCode)
        put("priority", priority.toLong())
        put("timestamp", timestamp)
        put("location", location.toMap())
        put("reporter", mapOf("name" to reporter.name, "document" to maskDocument(reporter.docType, reporter.docNumber), "phone" to reporter.phone, "role" to "witness"))
        put("incident", incident.toMap())
        put("guided_form", form.toMap())
        put("original_text", originalText)
        put("processed_by", processedBy.key)
        put("platform", "android")
        put("uid", uid)
        put("sync_status", "sent")
        cloudTriage?.let { put("cloud_triage", it.toMap()) }
    }

    fun toJson(): JSONObject = JSONObject().apply {
        put("report_id", reportId); put("emergency_code", emergencyCode); put("priority", priority); put("timestamp", timestamp)
        put("location", JSONObject(location.toMap()))
        put("reporter", JSONObject(mapOf("name" to reporter.name, "docType" to reporter.docType, "docNumber" to reporter.docNumber, "phone" to reporter.phone)))
        put("incident", incident.toJson()); put("guided_form", form.toJson()); put("original_text", originalText)
        put("processed_by", processedBy.key); put("sync_status", syncStatus)
        cloudTriage?.let { put("cloud_triage", it.toJson()) }
    }

    companion object {
        fun fromJson(o: JSONObject): Report {
            val rep = o.getJSONObject("reporter")
            return Report(
                reportId = o.getString("report_id"), emergencyCode = o.getString("emergency_code"), priority = o.getInt("priority"),
                timestamp = o.getString("timestamp"), location = Location.fromJson(o.optJSONObject("location")),
                reporter = Profile(rep.optString("name"), rep.optString("docType", "CC"), rep.optString("docNumber"), rep.optString("phone")),
                incident = Triage.fromJson(o.getJSONObject("incident")), form = GuidedForm.fromJson(o.optJSONObject("guided_form")),
                originalText = o.optString("original_text"), processedBy = Engine.entries.first { it.key == o.getString("processed_by") },
                syncStatus = o.optString("sync_status", "queued_offline"),
                cloudTriage = o.optJSONObject("cloud_triage")?.let { Triage.fromJson(it) },
            )
        }

        fun assemble(triage: Triage, engine: Engine, text: String, form: GuidedForm, profile: Profile, location: Location): Report {
            val now = OffsetDateTime.now()
            return Report(
                reportId = buildReportId(now),
                emergencyCode = buildEmergencyCode(triage),
                priority = PRIORITY.getValue(triage.severity),
                timestamp = now.withNano(0).format(DateTimeFormatter.ISO_OFFSET_DATE_TIME),
                location = location, reporter = profile, incident = triage, form = form,
                originalText = text.take(1000), processedBy = engine,
            )
        }
    }
}
