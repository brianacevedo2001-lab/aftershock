package app.aftershock.ai

import org.json.JSONObject

// Validates any triage result (Nano, cloud or local) against the closed lists and applies the safety rules
// in code, so a model mistake can never downplay an emergency. Port of src/ai/sanitize.js.

private val RANK = mapOf("RED" to 0, "ORANGE" to 1, "YELLOW" to 2, "GREEN" to 3)

fun moreUrgent(a: String, b: String) = if (RANK.getValue(a) <= RANK.getValue(b)) a else b

fun sanitizeTriage(raw: JSONObject): Triage {
    fun pick(v: String?, list: List<String>, dflt: String) = if (v != null && v in list) v else dflt
    fun pickAll(key: String, list: List<String>, max: Int) = raw.optJSONArray(key).strings().filter { it in list }.distinct().take(max)

    val primary = pick(raw.optString("primary_incident"), INCIDENT_TYPES, "other")
    val secondary = pickAll("secondary_risks", INCIDENT_TYPES, 3).filter { it != primary }
    var severity = pick(raw.optString("severity"), SEVERITIES, "ORANGE")
    val people = raw.optDouble("people_affected", 0.0).let { if (it.isFinite()) it.toInt().coerceIn(0, 999) else 0 }
    val victimStatus = pick(raw.optString("victim_status"), VICTIM_STATUSES, "unknown")
    val hazards = (listOf(primary) + secondary).filter { it != "safe_report" && it != "other" }

    fun escalate(to: String) { if (RANK.getValue(to) < RANK.getValue(severity)) severity = to }
    if (primary in listOf("trapped_person", "medical_emergency", "fire")) escalate("RED")
    if (victimStatus == "unconscious") escalate("RED")
    if (hazards.size >= 2 && (people > 0 || "trapped_person" in hazards)) escalate("RED") // two hazards = RED
    if ("gas_leak" in hazards && people > 0) escalate("RED")
    if (primary == "other") escalate("ORANGE")

    var protocols = pickAll("protocols", PROTOCOLS, 4)
    if ("gas_leak" in hazards && "GAS_NO_SPARKS" !in protocols) protocols = (listOf("GAS_NO_SPARKS") + protocols).take(4)
    if (protocols.isEmpty()) protocols = listOf("STAY_VISIBLE", "SAVE_BATTERY")

    val confidence = raw.optDouble("confidence", 0.5).let { if (it.isFinite()) it.coerceIn(0.0, 1.0) else 0.5 }.let { Math.round(it * 100) / 100.0 }
    return Triage(
        primaryIncident = primary,
        secondaryRisks = secondary,
        severity = severity,
        peopleAffected = people,
        victimStatus = victimStatus,
        explosionRisk = raw.optBoolean("explosion_risk", false) || ("gas_leak" in hazards && hazards.size >= 2),
        resourcesNeeded = pickAll("resources_needed", RESOURCES, 6),
        protocols = protocols,
        confidence = confidence,
        summaryEn = raw.optString("summary_en", "").take(200),
        victimRelation = raw.optString("victim_relation").trim().ifBlank { null }?.take(40),
        followUpQuestion = raw.optString("follow_up_question").trim().ifBlank { null }?.take(160)?.takeIf { confidence < 0.7 },
    )
}

/** Re-applies the safety rules to a Triage built in code (local rules). */
fun sanitizeTriage(t: Triage) = sanitizeTriage(t.toJson())
