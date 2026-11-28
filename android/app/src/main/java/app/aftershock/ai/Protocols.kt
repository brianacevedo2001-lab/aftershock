package app.aftershock.ai

// Verified safety instructions. The AI only picks codes; it never writes advice. Same catalog as src/ai/protocols.js.
private val PROTOCOL_TEXT = mapOf(
    "GAS_NO_SPARKS" to ("No encienda luces, fósforos ni use interruptores." to "Do not light matches or use switches."),
    "GAS_SHUT_VALVE_IF_SAFE" to ("Si es seguro, cierre el registro de gas desde afuera." to "If safe, shut off the gas valve from outside."),
    "DO_NOT_ENTER_STRUCTURE" to ("No entre a la estructura; podría colapsar." to "Do not enter the structure; it may collapse."),
    "STAY_VISIBLE" to ("Aléjese y quédese donde los rescatistas puedan verlo." to "Move away and stay where rescuers can see you."),
    "MOVE_TO_OPEN_AREA" to ("Diríjase a un área abierta, lejos de muros y postes." to "Go to an open area away from walls and poles."),
    "CALL_OUT_TO_VICTIM" to ("Desde un lugar seguro, llame a la persona y escuche si responde." to "From a safe spot, call out and listen for a response."),
    "DO_NOT_MOVE_INJURED" to ("No mueva a la persona herida salvo peligro inminente." to "Do not move the injured person unless in immediate danger."),
    "APPLY_PRESSURE_BLEEDING" to ("Si hay sangrado, presione la herida con un paño limpio." to "If bleeding, press the wound with a clean cloth."),
    "AVOID_POWER_LINES" to ("Manténgase lejos de cables eléctricos caídos." to "Stay away from fallen power lines."),
    "FIRE_EVACUATE_LOW" to ("Salga agachado, por debajo del humo." to "Get out staying low, below the smoke."),
    "HIGH_GROUND" to ("Busque un terreno alto y no cruce corrientes de agua." to "Seek high ground; do not cross moving water."),
    "SAVE_BATTERY" to ("Ahorre batería: baje el brillo y cierre otras apps." to "Save battery: lower brightness, close other apps."),
)

// Texts published in Remote Config ("protocols_v1") override the built-in catalog, code by code.
// Remote Config keeps the last fetched values on the phone, so overrides also apply offline.
@Volatile private var overrides: Map<String, Pair<String, String>> = emptyMap()

fun setProtocolOverrides(json: String) {
    overrides = runCatching {
        val o = org.json.JSONObject(json)
        o.keys().asSequence().mapNotNull { code ->
            val e = o.optJSONObject(code) ?: return@mapNotNull null
            val es = e.optString("es"); val en = e.optString("en")
            if (es.isBlank() || en.isBlank()) null else code to (es to en)
        }.toMap()
    }.getOrDefault(emptyMap())
}

fun instructionsFor(codes: List<String>, spanish: Boolean): List<String> =
    codes.mapNotNull { (overrides[it] ?: PROTOCOL_TEXT[it])?.let { p -> if (spanish) p.first else p.second } }
