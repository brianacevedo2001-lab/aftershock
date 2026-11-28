// UI strings. English is the default for judges; Spanish for the people we build this for.
const STR = {
  en: {
    tagline: "Thinks locally when the network is gone. Syncs when it comes back.",
    online: "Online", offline: "No signal", pending: (n) => `${n} report${n === 1 ? "" : "s"} waiting for signal`,
    // onboarding
    ob_title: "Get ready before you need it",
    ob_sub: "Set this up once, with signal. After that AfterShock works without internet.",
    ob_profile: "Who is reporting?",
    name: "Full name", doc_type: "Type", doc_number: "ID number", phone: "Phone (optional)",
    doc_hint: "Only the last 4 digits ever leave your phone.",
    ob_ready: "Emergency readiness",
    chk_app: "App saved for offline use", chk_session: "Secure session", chk_location: "Location (GPS works without data)",
    chk_ai: "AI on this device",
    ai_available: "Gemini Nano ready — works with no signal",
    ai_downloadable: "Gemini Nano can be downloaded to this device",
    ai_downloading: "Downloading Gemini Nano…",
    ai_unavailable: "Not supported here — uses cloud AI with signal and offline rules without it",
    download_ai: "Download on-device AI", allow_location: "Allow location",
    start: "I'm ready", save: "Save", needs_signal: "Needs signal",
    // report
    what_happening: "What is happening?",
    pending_short: (n) => `${n} pending`,
    placeholder: "e.g. My neighbor is trapped and I smell gas",
    dictate: "Dictate", listening: "Listening…", tap_to_speak: "Tap and speak", voice_sub: "Say what you see, no typing needed", dictation_unavailable: "Dictation needs signal on this device. Type or use the buttons.",
    quick: "Tap what applies",
    f_trapped: "Trapped", f_injured: "Injured", f_unconscious: "Unconscious", f_gas: "Gas smell",
    f_fire: "Fire", f_collapse: "Collapse", f_flooding: "Flooding", f_safe: "I'm safe",
    step_of: (a, b) => `Step ${a} of ${b}`, next: "Next", back: "Back",
    an_steps: ["Reading your report", "Classifying the emergency", "Choosing safety steps"],
    details: "Details", sev_short: { RED: "Critical", ORANGE: "Urgent", YELLOW: "Damage", GREEN: "Safe" },
    hero_q: "Tell us what happened", sos_hint: "Works without signal",
    people: "People affected",
    send: "Send report",
    need_input: "Write what is happening or tap at least one button.",
    analyzing: { on_device: "Analyzing on this device…", in_cloud: "Analyzing in the cloud…", local_rules: "Analyzing offline…" },
    // follow-up
    one_question: "One quick question", yes: "Yes", no: "No", dont_know: "Don't know", skip: "Skip",
    // result
    sev: { RED: "RED — life at immediate risk", ORANGE: "ORANGE — injured or serious damage", YELLOW: "YELLOW — damage, nobody at risk", GREEN: "GREEN — safe" },
    do_now: "Do this now", listen: "Listen", stop_voice: "Stop", step_n: (n) => `Step ${n}.`, resources: "Help requested", code: "Emergency code",
    processed: { on_device: "On-device AI (Gemini Nano)", in_cloud: "Cloud AI (Gemini)", local_rules: "Offline rules (no AI)" },
    cloud_checked: "Re-checked by cloud AI",
    sync: { queued_offline: "Saved on phone — will send when signal returns", sending: "Sending…", sent: "Delivered to rescue teams", error: "Not sent yet — retrying" },
    location: "Location", no_location: "Location unavailable", report_id: "Report ID",
    new_report: "New report", my_reports: "My reports", report_tab: "Report",
    no_reports: "No reports yet.",
    resources_l: { fire_rescue: "Fire & rescue", gas_control: "Gas company", ambulance: "Ambulance", police: "Police", structural_engineer: "Structural engineer", shelter: "Shelter" },
    edit_profile: "Profile",
    privacy: "Your ID number stays on this device.",
  },
  es: {
    tagline: "Piensa en tu celular cuando no hay red. Sincroniza cuando vuelve.",
    online: "En línea", offline: "Sin señal", pending: (n) => `${n} reporte${n === 1 ? "" : "s"} esperando señal`,
    ob_title: "Prepárate antes de necesitarlo",
    ob_sub: "Configúralo una vez, con señal. Después AfterShock funciona sin internet.",
    ob_profile: "¿Quién reporta?",
    name: "Nombre completo", doc_type: "Tipo", doc_number: "Número de documento", phone: "Teléfono (opcional)",
    doc_hint: "Solo los últimos 4 dígitos salen de tu celular.",
    ob_ready: "Listo para emergencias",
    chk_app: "App guardada para usar sin internet", chk_session: "Sesión segura", chk_location: "Ubicación (el GPS funciona sin datos)",
    chk_ai: "IA en este equipo",
    ai_available: "Gemini Nano listo — funciona sin señal",
    ai_downloadable: "Se puede descargar Gemini Nano en este equipo",
    ai_downloading: "Descargando Gemini Nano…",
    ai_unavailable: "No disponible aquí — usa IA en la nube con señal y reglas offline sin ella",
    download_ai: "Descargar IA local", allow_location: "Permitir ubicación",
    start: "Estoy listo", save: "Guardar", needs_signal: "Requiere señal",
    what_happening: "¿Qué está pasando?",
    pending_short: (n) => `${n} en cola`,
    placeholder: "Ej.: Mi vecina está atrapada y huele a gas",
    dictate: "Dictar", listening: "Escuchando…", tap_to_speak: "Toca y habla", voice_sub: "Cuenta lo que ves, sin escribir", dictation_unavailable: "El dictado necesita señal en este equipo. Escribe o usa los botones.",
    quick: "Toca lo que aplique",
    f_trapped: "Atrapados", f_injured: "Heridos", f_unconscious: "Inconsciente", f_gas: "Olor a gas",
    f_fire: "Fuego", f_collapse: "Derrumbe", f_flooding: "Inundación", f_safe: "A salvo",
    step_of: (a, b) => `Paso ${a} de ${b}`, next: "Siguiente", back: "Atrás",
    an_steps: ["Leyendo tu reporte", "Clasificando la emergencia", "Eligiendo instrucciones de seguridad"],
    details: "Detalles", sev_short: { RED: "Crítico", ORANGE: "Urgente", YELLOW: "Daños", GREEN: "A salvo" },
    hero_q: "Cuéntanos qué pasó", sos_hint: "Funciona sin señal",
    people: "Personas afectadas",
    send: "Enviar reporte",
    need_input: "Escribe qué pasa o toca al menos un botón.",
    analyzing: { on_device: "Analizando en este equipo…", in_cloud: "Analizando en la nube…", local_rules: "Analizando sin internet…" },
    one_question: "Una pregunta rápida", yes: "Sí", no: "No", dont_know: "No sé", skip: "Omitir",
    sev: { RED: "ROJO — vida en riesgo inmediato", ORANGE: "NARANJA — heridos o daño grave", YELLOW: "AMARILLO — daños, nadie en riesgo", GREEN: "VERDE — a salvo" },
    do_now: "Haz esto ahora", listen: "Escuchar", stop_voice: "Detener", step_n: (n) => `Paso ${n}.`, resources: "Ayuda solicitada", code: "Código de emergencia",
    processed: { on_device: "IA en el equipo (Gemini Nano)", in_cloud: "IA en la nube (Gemini)", local_rules: "Reglas offline (sin IA)" },
    cloud_checked: "Revisado por la IA en la nube",
    sync: { queued_offline: "Guardado en el celular — se envía cuando vuelva la señal", sending: "Enviando…", sent: "Entregado a los equipos de rescate", error: "Aún no enviado — reintentando" },
    location: "Ubicación", no_location: "Ubicación no disponible", report_id: "ID del reporte",
    new_report: "Nuevo reporte", my_reports: "Mis reportes", report_tab: "Reportar",
    no_reports: "Aún no hay reportes.",
    resources_l: { fire_rescue: "Bomberos y rescate", gas_control: "Empresa de gas", ambulance: "Ambulancia", police: "Policía", structural_engineer: "Ingeniero estructural", shelter: "Albergue" },
    edit_profile: "Perfil",
    privacy: "Tu número de documento se queda en este equipo.",
  },
};

const LANG_KEY = "aftershock.lang";
export let lang = (() => {
  try { const s = localStorage.getItem(LANG_KEY); if (s === "en" || s === "es") return s; } catch {}
  return navigator.language?.toLowerCase().startsWith("es") ? "es" : "en";
})();

export function setLang(l) {
  lang = l;
  try { localStorage.setItem(LANG_KEY, l); } catch {}
  document.documentElement.lang = l;
}

export const t = (key) => STR[lang][key] ?? STR.en[key] ?? key;
