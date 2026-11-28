package app.aftershock.ai

import org.json.JSONArray
import org.json.JSONObject

// Closed lists shared by every triage tier (Gemini Nano, Gemini cloud, local rules) — same as src/ai/schema.js.
// The AI can only pick values from these lists; it never writes free-form safety advice.
val INCIDENT_TYPES = listOf(
    "trapped_person", "structural_collapse", "fire", "gas_leak", "injured_person",
    "missing_person", "flooding", "electrical_hazard", "medical_emergency", "safe_report", "other",
)
val PROTOCOLS = listOf(
    "GAS_NO_SPARKS", "GAS_SHUT_VALVE_IF_SAFE", "DO_NOT_ENTER_STRUCTURE", "STAY_VISIBLE",
    "MOVE_TO_OPEN_AREA", "CALL_OUT_TO_VICTIM", "DO_NOT_MOVE_INJURED", "APPLY_PRESSURE_BLEEDING",
    "AVOID_POWER_LINES", "FIRE_EVACUATE_LOW", "HIGH_GROUND", "SAVE_BATTERY",
)
val SEVERITIES = listOf("RED", "ORANGE", "YELLOW", "GREEN")
val VICTIM_STATUSES = listOf("conscious", "unconscious", "unknown", "deceased", "safe")
val RESOURCES = listOf("fire_rescue", "gas_control", "ambulance", "police", "structural_engineer", "shelter")

/** Guided-form answers (the big buttons). */
data class GuidedForm(
    val trapped: Boolean = false,
    val injured: Boolean = false,
    val unconscious: Boolean = false,
    val gas: Boolean = false,
    val fire: Boolean = false,
    val collapse: Boolean = false,
    val flooding: Boolean = false,
    val safe: Boolean = false,
    val people: Int = 0,
) {
    val any get() = trapped || injured || unconscious || gas || fire || collapse || flooding || safe
    fun checked(): List<String> = buildList {
        if (trapped) add("trapped"); if (injured) add("injured"); if (unconscious) add("unconscious")
        if (gas) add("gas"); if (fire) add("fire"); if (collapse) add("collapse"); if (flooding) add("flooding"); if (safe) add("safe")
    }
    fun toMap(): Map<String, Any> = buildMap {
        checked().forEach { put(it, true) }
        if (people > 0) put("people", people)
    }
    fun toJson() = JSONObject(toMap())
    companion object {
        fun fromJson(o: JSONObject?) = if (o == null) GuidedForm() else GuidedForm(
            trapped = o.optBoolean("trapped"), injured = o.optBoolean("injured"), unconscious = o.optBoolean("unconscious"),
            gas = o.optBoolean("gas"), fire = o.optBoolean("fire"), collapse = o.optBoolean("collapse"),
            flooding = o.optBoolean("flooding"), safe = o.optBoolean("safe"), people = o.optInt("people", 0),
        )
    }
}

/** The triage result: identical shape for the three tiers and for the web app. */
data class Triage(
    val primaryIncident: String,
    val secondaryRisks: List<String>,
    val severity: String,
    val peopleAffected: Int,
    val victimStatus: String,
    val explosionRisk: Boolean,
    val resourcesNeeded: List<String>,
    val protocols: List<String>,
    val confidence: Double,
    val summaryEn: String,
    val victimRelation: String? = null,
    val followUpQuestion: String? = null,
) {
    /** Same keys as the web app / Firestore documents. */
    fun toMap(): Map<String, Any> = buildMap {
        put("primary_incident", primaryIncident)
        put("secondary_risks", secondaryRisks)
        put("severity", severity)
        put("people_affected", peopleAffected.toLong())
        put("victim_status", victimStatus)
        put("explosion_risk", explosionRisk)
        put("resources_needed", resourcesNeeded)
        put("protocols", protocols)
        put("confidence", confidence)
        put("summary_en", summaryEn)
        victimRelation?.let { put("victim_relation", it) }
        followUpQuestion?.let { put("follow_up_question", it) }
    }

    fun toJson(): JSONObject = JSONObject().apply {
        toMap().forEach { (k, v) -> put(k, if (v is List<*>) JSONArray(v) else v) }
    }

    companion object {
        fun fromJson(o: JSONObject) = Triage(
            primaryIncident = o.optString("primary_incident", "other"),
            secondaryRisks = o.optJSONArray("secondary_risks").strings(),
            severity = o.optString("severity", "ORANGE"),
            peopleAffected = o.optInt("people_affected", 0),
            victimStatus = o.optString("victim_status", "unknown"),
            explosionRisk = o.optBoolean("explosion_risk", false),
            resourcesNeeded = o.optJSONArray("resources_needed").strings(),
            protocols = o.optJSONArray("protocols").strings(),
            confidence = o.optDouble("confidence", 0.5),
            summaryEn = o.optString("summary_en", ""),
            victimRelation = o.optString("victim_relation").ifBlank { null },
            followUpQuestion = o.optString("follow_up_question").ifBlank { null },
        )
    }
}

fun JSONArray?.strings(): List<String> = if (this == null) emptyList() else (0 until length()).map { optString(it) }.filter { it.isNotBlank() }
