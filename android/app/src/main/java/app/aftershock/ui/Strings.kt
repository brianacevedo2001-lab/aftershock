package app.aftershock.ui

import java.util.Locale

// UI strings (English for judges, Spanish for Colombian users). Same wording as the web app (src/i18n.js).
class S(val es: Boolean) {
    private fun p(es: String, en: String) = if (this.es) es else en
    val appName = "AfterShock"
    val online = p("En línea", "Online")
    val offline = p("Sin señal", "No signal")
    fun pending(n: Int) = p("$n en cola", "$n queued")
    val tabReport = p("Reportar", "Report")
    val tabHistory = p("Mis reportes", "My reports")
    val tabProfile = p("Perfil", "Profile")

    val obTitle = p("Prepárate antes de necesitarlo", "Get ready before you need it")
    val obSub = p("Configúralo una vez, con señal. Después AfterShock funciona sin internet.", "Set it up once, with signal. Then AfterShock works without internet.")
    val who = p("¿Quién reporta?", "Who is reporting?")
    val name = p("Nombre completo", "Full name")
    val docType = p("Tipo", "Type")
    val docNumber = p("Número de documento", "ID number")
    val phone = p("Teléfono (opcional)", "Phone (optional)")
    val privacy = p("Solo los últimos 4 dígitos salen de tu celular.", "Only the last 4 digits leave your phone.")
    val ready = p("Listo para emergencias", "Ready for emergencies")
    val readyHint = p("Permite la ubicación para que los rescatistas te encuentren, también sin datos (GPS).", "Allow location so rescuers can find you, even without data (GPS).")
    val save = p("Guardar y empezar", "Save and start")

    val whatHappening = p("¿Qué está pasando?", "What is happening?")
    val placeholder = p("Ej.: Mi vecina está atrapada y huele a gas", "e.g. My neighbor is trapped and I smell gas")
    val tapToSpeak = p("Toca y habla", "Tap and speak")
    val voiceSub = p("Cuenta lo que ves, sin escribir", "Say what you see, no typing needed")
    val dictationUnavailable = p("El dictado no está disponible en este equipo. Escribe o usa los botones.", "Dictation is not available on this phone. Type or use the buttons.")
    val listening = p("Escuchando… toca para terminar", "Listening… tap to finish")
    val dictationOffline = p("No se entendió el audio. Si estás sin internet, prepara la voz en español en Ajustes → Idioma → Voz sin conexión. Mientras tanto escribe o usa los botones.", "Could not recognize the audio. Without internet, download offline speech in Settings → Language. Meanwhile type or use the buttons.")
    val people = p("Personas afectadas", "People affected")
    val send = p("Enviar reporte", "Send report")
    val sosHint = p("Funciona sin señal", "Works without signal")
    val needInput = p("Escribe qué pasa o toca al menos un botón.", "Describe what happens or tap at least one button.")
    val gps = "GPS"

    val flags = mapOf(
        "trapped" to p("Atrapados", "Trapped"), "injured" to p("Heridos", "Injured"), "unconscious" to p("Inconsciente", "Unconscious"),
        "gas" to p("Olor a gas", "Gas smell"), "fire" to p("Fuego", "Fire"), "collapse" to p("Derrumbe", "Collapse"),
        "flooding" to p("Inundación", "Flooding"), "safe" to p("A salvo", "Safe"),
    )
    val engine = mapOf(
        "on_device" to p("IA en el equipo (Gemini Nano)", "On-device AI (Gemini Nano)"),
        "in_cloud" to p("IA en la nube (Gemini)", "Cloud AI (Gemini)"),
        "local_rules" to p("Reglas offline (sin IA)", "Offline rules (no AI)"),
    )
    val analyzing = mapOf(
        "on_device" to p("Analizando en tu celular…", "Analyzing on your phone…"),
        "in_cloud" to p("Analizando con Gemini…", "Analyzing with Gemini…"),
        "local_rules" to p("Analizando sin señal…", "Analyzing without signal…"),
    )
    val anSteps = listOf(p("Leyendo tu reporte", "Reading your report"), p("Clasificando la emergencia", "Classifying the emergency"), p("Eligiendo instrucciones", "Choosing instructions"))

    val oneQuestion = p("Una pregunta rápida", "One quick question")
    val yes = p("Sí", "Yes"); val no = p("No", "No"); val dontKnow = p("No sé", "Don't know"); val skip = p("Saltar", "Skip")

    val sevShort = mapOf("RED" to p("Crítico", "Critical"), "ORANGE" to p("Urgente", "Urgent"), "YELLOW" to p("Daños", "Damage"), "GREEN" to p("A salvo", "Safe"))
    val sev = mapOf(
        "RED" to p("ROJO — vida en riesgo inmediato", "RED — life at immediate risk"),
        "ORANGE" to p("NARANJA — heridos o daño grave", "ORANGE — injured or serious damage"),
        "YELLOW" to p("AMARILLO — daños, nadie en riesgo", "YELLOW — damage, nobody at risk"),
        "GREEN" to p("VERDE — a salvo", "GREEN — safe"),
    )
    val doNow = p("Haz esto ahora", "Do this now")
    val listen = p("Escuchar", "Listen")
    val stop = p("Detener", "Stop")
    fun stepN(n: Int) = p("Paso $n.", "Step $n.")
    val sync = mapOf(
        "queued_offline" to p("Guardado en el celular — se envía cuando vuelva la señal", "Saved on the phone — sent when signal returns"),
        "sending" to p("Enviando…", "Sending…"),
        "sent" to p("Entregado a los rescatistas", "Delivered to rescuers"),
        "error" to p("No se pudo enviar — reintentando", "Could not send — retrying"),
    )
    val cloudChecked = p("Revisado por Gemini en la nube", "Re-checked by Gemini in the cloud")
    val resources = mapOf(
        "fire_rescue" to p("Bomberos y rescate", "Fire & rescue"), "gas_control" to p("Empresa de gas", "Gas company"), "ambulance" to p("Ambulancia", "Ambulance"),
        "police" to p("Policía", "Police"), "structural_engineer" to p("Ingeniero estructural", "Structural engineer"), "shelter" to p("Albergue", "Shelter"),
    )
    val newReport = p("Nuevo reporte", "New report")
    val noReports = p("Aún no has enviado reportes.", "You haven't sent any reports yet.")

    companion object {
        fun forDevice() = S(Locale.getDefault().language == "es")
    }
}
