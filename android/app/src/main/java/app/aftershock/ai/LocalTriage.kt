package app.aftershock.ai

import java.text.Normalizer

// AfterShock — Tier 3: local rule-based triage (no AI, no network, any phone).
// Kotlin port of src/ai/local-triage.js (same rules, same output shape, same tests in spirit).
// Deliberately conservative: when unsure it escalates severity and asks one follow-up question.
// Reports triaged here are re-triaged by Gemini in the cloud once they sync.

private fun norm(s: String) = Normalizer.normalize(s.lowercase(), Normalizer.Form.NFD)
    .replace(Regex("\\p{M}+"), "").replace(Regex("\\s+"), " ")

private val KEYWORDS = mapOf(
    "trapped_person" to listOf(
        "atrapad", "atrapo", "atascad", "encerrad", "no puede salir", "no pueden salir", "bajo los escombros",
        "debajo de", "sepultad", "trapped", "stuck", "buried", "pinned", "can't get out", "cant get out", "under the rubble",
    ),
    "structural_collapse" to listOf(
        "colaps", "se cayo", "se cayeron", "derrumb", "desplom", "escombro", "grieta", "agrietad", "se vino abajo",
        "collapse", "fell down", "rubble", "crack", "caved in",
    ),
    "fire" to listOf("fuego", "incendio", "llamas", "se quema", "quemando", "humo", "fire", "flames", "burning", "smoke"),
    "injured_person" to listOf("herid", "sangr", "fractur", "golpead", "lastimad", "quebr", "injur", "hurt", "bleeding", "broken", "wounded"),
    "missing_person" to listOf("desaparecid", "no encuentro", "no aparece", "perdid", "missing", "can't find", "cant find", "lost"),
    "flooding" to listOf("inund", "agua sube", "crecient", "avalancha", "lodo", "flood", "water rising", "mudslide"),
    "electrical_hazard" to listOf("cable", "electric", "chispa", "poste", "corto", "power line", "wire", "sparks", "electroc"),
    "medical_emergency" to listOf(
        "no respira", "inconscien", "desmay", "infarto", "convulsi", "embarazad", "no reacciona", "no responde",
        "not breathing", "unconscious", "fainted", "heart attack", "seizure", "pregnant", "unresponsive",
    ),
    "safe_report" to listOf("estamos bien", "estoy bien", "a salvo", "todos bien", "nadie herido", "we are fine", "i'm fine", "im fine", "we're safe", "safe"),
)

// Negated harm ("sin heridas", "nadie herido", "nobody is hurt", "no está atrapado") is removed before matching.
private const val HARM = "(?:herid\\w*|lastimad\\w*|golpead\\w*|lesionad\\w*|atrapad\\w*|sangr\\w*|injur\\w*|hurt|trapped|wounded|bleeding)"
private val NEG_STRONG = Regex("\\b(?:sin|nadie|ningun[oa]?|no hay|no hubo|nobody|no one|noone|without|none|not anyone)\\b(?:\\s+\\w+){0,3}?\\s+$HARM")
private val NEG_NO = Regex("\\b(?:no|not|isn't|aren't|wasn't)\\s+(?:(?:esta|estan|estamos|estoy|hay|quedo|salio|is|are|was|were|got|seems?)\\s+)?$HARM")
private fun stripNegations(t: String) = t.replace(NEG_STRONG, " ").replace(NEG_NO, " ")

// "huele a" / "smell" mean gas unless it smells of smoke / burning.
private fun hasGas(t: String): Boolean {
    if (Regex("\\bgas\\b|pipeta|cilindro|propane|propano").containsMatchIn(t)) return true
    return Regex("huele|olor|smell").containsMatchIn(t) && !Regex("humo|quemad|smoke|burn").containsMatchIn(t)
}

private val NUMBER_WORDS = mapOf(
    "un" to 1, "una" to 1, "uno" to 1, "one" to 1, "dos" to 2, "two" to 2, "tres" to 3, "three" to 3, "cuatro" to 4, "four" to 4,
    "cinco" to 5, "five" to 5, "seis" to 6, "six" to 6, "siete" to 7, "seven" to 7, "ocho" to 8, "eight" to 8, "nueve" to 9,
    "nine" to 9, "diez" to 10, "ten" to 10,
)

private val RELATIONS = listOf(
    "vecin" to "neighbor", "neighbo" to "neighbor", "mama" to "mother", "madre" to "mother", "mother" to "mother", "mom" to "mother",
    "papa" to "father", "padre" to "father", "father" to "father", "dad" to "father", "hij" to "child", "nino" to "child", "nina" to "child",
    "child" to "child", "son" to "child", "daughter" to "child", "herman" to "sibling", "brother" to "sibling", "sister" to "sibling",
    "abuel" to "grandparent", "grand" to "grandparent", "espos" to "partner", "wife" to "partner", "husband" to "partner",
)

private val RESOURCES_FOR = mapOf(
    "trapped_person" to listOf("fire_rescue", "ambulance"), "structural_collapse" to listOf("fire_rescue", "structural_engineer"),
    "fire" to listOf("fire_rescue", "ambulance"), "gas_leak" to listOf("gas_control", "fire_rescue"), "injured_person" to listOf("ambulance"),
    "missing_person" to listOf("police", "fire_rescue"), "flooding" to listOf("fire_rescue", "shelter"), "electrical_hazard" to listOf("fire_rescue"),
    "medical_emergency" to listOf("ambulance"), "safe_report" to emptyList(), "other" to emptyList(),
)

private val PROTOCOLS_FOR = mapOf(
    "gas_leak" to listOf("GAS_NO_SPARKS", "GAS_SHUT_VALVE_IF_SAFE"), "fire" to listOf("FIRE_EVACUATE_LOW"),
    "trapped_person" to listOf("DO_NOT_ENTER_STRUCTURE", "CALL_OUT_TO_VICTIM"), "structural_collapse" to listOf("DO_NOT_ENTER_STRUCTURE", "MOVE_TO_OPEN_AREA"),
    "injured_person" to listOf("APPLY_PRESSURE_BLEEDING", "DO_NOT_MOVE_INJURED"), "medical_emergency" to listOf("DO_NOT_MOVE_INJURED"),
    "electrical_hazard" to listOf("AVOID_POWER_LINES"), "flooding" to listOf("HIGH_GROUND"), "missing_person" to listOf("STAY_VISIBLE"),
    "safe_report" to listOf("MOVE_TO_OPEN_AREA", "SAVE_BATTERY"), "other" to listOf("STAY_VISIBLE", "SAVE_BATTERY"),
)

// Most life-threatening first: decides the primary incident when several match.
private val PRIORITY_ORDER = listOf(
    "trapped_person", "medical_emergency", "fire", "gas_leak", "injured_person", "structural_collapse",
    "electrical_hazard", "flooding", "missing_person", "safe_report",
)
private fun rank(x: String) = PRIORITY_ORDER.indexOf(x).let { if (it < 0) 99 else it }

private val SUMMARY = mapOf(
    "trapped_person" to "person(s) trapped", "structural_collapse" to "structural collapse", "fire" to "fire", "gas_leak" to "suspected gas leak",
    "injured_person" to "injured person(s)", "missing_person" to "missing person(s)", "flooding" to "flooding", "electrical_hazard" to "electrical hazard",
    "medical_emergency" to "medical emergency", "safe_report" to "reporter safe", "other" to "unclassified emergency",
)

private fun detectIncidents(t: String): MutableList<String> {
    val found = mutableSetOf<String>()
    KEYWORDS.forEach { (type, words) -> if (words.any { t.contains(it) }) found += type }
    if (hasGas(t)) found += "gas_leak"
    if (found.size > 1) found -= "safe_report"
    return PRIORITY_ORDER.filter { it in found }.toMutableList()
}

private fun detectRelation(t: String) = RELATIONS.firstOrNull { (stem, _) -> Regex("\\b$stem").containsMatchIn(t) }?.second

private fun detectPeople(t: String): Int {
    Regex("\\b(\\d{1,3})\\s*(personas?|people|persons?|ninos?|children|heridos?|atrapados?|adultos?)").find(t)?.let {
        return minOf(it.groupValues[1].toInt(), 999)
    }
    for ((w, n) in NUMBER_WORDS) {
        if (Regex("\\b$w\\s+(personas?|people|persons?|ninos?|children|heridos?|atrapados?|vecin\\w*|familias?)").containsMatchIn(t)) return n
    }
    if (Regex("\\b(familia|family|varios|varias|several|muchos|many)\\b").containsMatchIn(t)) return 3
    if (detectRelation(t) != null) return 1
    return 0
}

private fun detectVictimStatus(t: String, incidents: List<String>): String = when {
    Regex("inconscien|no respira|no reacciona|no responde|unconscious|not breathing|unresponsive").containsMatchIn(t) -> "unconscious"
    Regex("muert|fallec|sin vida|dead|deceased").containsMatchIn(t) -> "deceased"
    Regex("responde|me habla|grita|pide ayuda|consciente|conscious|responding|shouting|calling for help").containsMatchIn(t) -> "conscious"
    incidents.firstOrNull() == "safe_report" -> "safe"
    else -> "unknown"
}

private fun severityFor(incidents: List<String>, victimStatus: String, peopleAtRisk: Boolean): String {
    val p = incidents.firstOrNull() ?: return "ORANGE"
    val hazards = incidents.filter { it != "safe_report" }
    if (p in listOf("trapped_person", "medical_emergency", "fire") || victimStatus == "unconscious") return "RED"
    if ("gas_leak" in hazards && peopleAtRisk) return "RED"
    if (hazards.size >= 2 && peopleAtRisk) return "RED"
    if (p in listOf("injured_person", "structural_collapse", "electrical_hazard", "flooding", "missing_person", "gas_leak")) {
        return if (p == "structural_collapse" && !peopleAtRisk) "YELLOW" else "ORANGE"
    }
    if (p == "safe_report") return if (hazards.isNotEmpty()) "YELLOW" else "GREEN"
    return "ORANGE"
}

fun localTriage(text: String, form: GuidedForm = GuidedForm()): Triage {
    val raw = norm(text)
    val t = stripNegations(raw)
    var incidents = detectIncidents(t)

    // Guided form answers are explicit user input: they always win over keywords.
    val fromForm = listOf(
        form.trapped to "trapped_person", form.unconscious to "medical_emergency", form.fire to "fire", form.gas to "gas_leak",
        form.injured to "injured_person", form.collapse to "structural_collapse", form.flooding to "flooding", form.safe to "safe_report",
    )
    fromForm.forEach { (on, type) -> if (on && type !in incidents) incidents += type }
    // "A salvo" pressed on its own wins over alarm words left in the text (threats to people are dropped).
    val onlySafe = form.safe && fromForm.dropLast(1).none { it.first }
    if (onlySafe) {
        val hazards = incidents.filter { it !in listOf("safe_report", "trapped_person", "injured_person", "medical_emergency", "missing_person") }
        incidents = (listOf("safe_report") + hazards.sortedBy(::rank)).toMutableList()
    } else {
        if (incidents.size > 1) incidents.remove("safe_report")
        incidents.sortBy(::rank)
    }

    val primary = incidents.firstOrNull() ?: "other"
    val secondary = incidents.drop(1).take(2)
    var people = if (form.people > 0) form.people else detectPeople(t)
    if (people == 0 && primary in listOf("trapped_person", "injured_person", "medical_emergency", "missing_person")) people = 1
    val victimStatus = if (form.unconscious) "unconscious" else detectVictimStatus(t, incidents)
    val peopleAtRisk = (!onlySafe && people > 0) || listOf("trapped_person", "injured_person", "medical_emergency").any { it in incidents }
    val severity = if (onlySafe) (if (incidents.size > 1) "YELLOW" else "GREEN")
    else severityFor(incidents.ifEmpty { listOf("other") }, victimStatus, peopleAtRisk)
    val explosion = "gas_leak" in incidents && ("fire" in incidents || "electrical_hazard" in incidents || peopleAtRisk)

    val resources = incidents.flatMap { RESOURCES_FOR[it].orEmpty() }.distinct().toMutableList()
    if ((severity == "RED" || people > 0) && primary != "safe_report" && "ambulance" !in resources) resources += "ambulance"

    // Immediate-danger hazards first (gas → no sparks before anything else), then the rest by priority.
    val hazardFirst = listOf("gas_leak", "fire", "electrical_hazard").filter { it in incidents }
    val ordered = (hazardFirst + incidents.ifEmpty { listOf("other") }).distinct()
    val protocols = ordered.flatMap { PROTOCOLS_FOR[it].orEmpty() }.distinct().toMutableList()
    if (primary != "safe_report" && "STAY_VISIBLE" !in protocols) protocols += "STAY_VISIBLE"

    val usedForm = fromForm.any { it.first }
    val confidence = if (usedForm) 0.85 else if (incidents.isNotEmpty()) minOf(0.55 + 0.1 * incidents.size, 0.75) else 0.2
    val who = when { people > 1 -> "$people people"; people == 1 -> "1 person"; else -> "no people reported" }
    val extra = if (secondary.isNotEmpty()) " with " + secondary.joinToString(" and ") { SUMMARY.getValue(it) } else ""
    return Triage(
        primaryIncident = primary,
        secondaryRisks = secondary,
        severity = severity,
        peopleAffected = people,
        victimStatus = victimStatus,
        explosionRisk = explosion,
        resourcesNeeded = resources,
        protocols = protocols.take(4),
        confidence = Math.round(confidence * 100) / 100.0,
        summaryEn = "Local triage (no AI): ${SUMMARY.getValue(primary)}$extra; $who.",
        victimRelation = detectRelation(raw),
        followUpQuestion = if (confidence < 0.7) followUp(primary, t) else null,
    )
}

private fun followUp(primary: String, t: String): String {
    val es = !Regex("\\b(the|is|my|i|we)\\b").containsMatchIn(t)
    val q = mapOf(
        "trapped_person" to ("¿La persona responde cuando la llama?" to "Does the person respond when you call?"),
        "structural_collapse" to ("¿Hay personas dentro?" to "Is anyone inside?"),
        "gas_leak" to ("¿Hay personas cerca del olor a gas?" to "Are there people near the gas smell?"),
        "other" to ("¿Hay personas atrapadas o heridas?" to "Is anyone trapped or injured?"),
    )
    val pair = q[primary] ?: q.getValue("other")
    return if (es) pair.first else pair.second
}
