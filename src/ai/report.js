// AfterShock — motor de reportes de emergencia con inferencia híbrida (Firebase AI Logic)
// La IA SOLO interpreta el texto. Fecha, GPS, perfil, ID y código los arma la app (determinístico).

import { initializeApp } from "firebase/app";
import { getAI, getGenerativeModel, GoogleAIBackend, InferenceMode, Schema } from "firebase/ai";
import { initializeAppCheck, ReCaptchaEnterpriseProvider } from "firebase/app-check";
import { firebaseConfig, RECAPTCHA_SITE_KEY } from "../firebase-config.js";

const app = initializeApp(firebaseConfig);

// App Check es obligatorio para Firebase AI Logic (en desarrollo: debug token)
if (location.hostname === "localhost") self.FIREBASE_APPCHECK_DEBUG_TOKEN = true;
initializeAppCheck(app, {
  provider: new ReCaptchaEnterpriseProvider(RECAPTCHA_SITE_KEY),
  isTokenAutoRefreshEnabled: true,
});

const ai = getAI(app, { backend: new GoogleAIBackend() });

// ---------- 1. Esquema de salida (lo único que genera la IA) ----------

export const INCIDENT_TYPES = [
  "trapped_person", "structural_collapse", "fire", "gas_leak", "injured_person",
  "missing_person", "flooding", "electrical_hazard", "medical_emergency", "safe_report", "other",
];

export const PROTOCOLS = [
  "GAS_NO_SPARKS", "GAS_SHUT_VALVE_IF_SAFE", "DO_NOT_ENTER_STRUCTURE", "STAY_VISIBLE",
  "MOVE_TO_OPEN_AREA", "CALL_OUT_TO_VICTIM", "DO_NOT_MOVE_INJURED", "APPLY_PRESSURE_BLEEDING",
  "AVOID_POWER_LINES", "FIRE_EVACUATE_LOW", "HIGH_GROUND", "SAVE_BATTERY",
];

const reportSchema = Schema.object({
  properties: {
    primary_incident: Schema.enumString({ enum: INCIDENT_TYPES }),
    secondary_risks: Schema.array({ items: Schema.enumString({ enum: INCIDENT_TYPES }) }),
    severity: Schema.enumString({ enum: ["RED", "ORANGE", "YELLOW", "GREEN"] }),
    people_affected: Schema.integer(),
    victim_relation: Schema.string(),
    victim_status: Schema.enumString({ enum: ["conscious", "unconscious", "unknown", "deceased", "safe"] }),
    explosion_risk: Schema.boolean(),
    resources_needed: Schema.array({
      items: Schema.enumString({ enum: ["fire_rescue", "gas_control", "ambulance", "police", "structural_engineer", "shelter"] }),
    }),
    protocols: Schema.array({ items: Schema.enumString({ enum: PROTOCOLS }) }),
    confidence: Schema.number(),
    follow_up_question: Schema.string(),
    summary_en: Schema.string(),
  },
  optionalProperties: ["victim_relation", "follow_up_question"],
});

// ---------- 2. Modelo híbrido ----------

export const model = getGenerativeModel(ai, {
  mode: InferenceMode.PREFER_ON_DEVICE,
  inCloudParams: {
    generationConfig: { responseMimeType: "application/json", responseSchema: reportSchema, temperature: 0.1 },
  },
  onDeviceParams: {
    promptOptions: { responseConstraint: reportSchema },
  },
});

// Llamar desde un clic en onboarding: "Preparar para emergencias sin señal"
export function prepareOfflineModel(onProgress) {
  model.initializeDeviceModel((p) => onProgress?.(Math.round(p * 100)));
}

export async function onDeviceStatus() {
  try {
    return globalThis.LanguageModel ? await LanguageModel.availability() : "unavailable";
  } catch {
    return "unavailable";
  }
}

// ---------- 3. Prompt (una sola vuelta: Nano no soporta multi-turno) ----------

function buildPrompt(userText) {
  return `You are an emergency triage classifier for earthquake and disaster response.
Read the citizen report (any language, often Spanish) and return ONLY the JSON defined by the schema.

Severity rules:
- RED: immediate threat to life (trapped person, unconscious victim, fire, gas leak with people nearby, collapse with people inside).
- ORANGE: injured people or severe structural damage, no immediate threat to life.
- YELLOW: property damage, nobody at risk.
- GREEN: the person reports being safe.
- Two combined hazards (e.g. trapped person + gas) are ALWAYS RED.

Rules:
- Do NOT invent facts. If unknown, use "unknown" or 0.
- "protocols": choose only codes that apply, most urgent first, max 4.
- "confidence": 0 to 1. If below 0.7, write ONE short "follow_up_question" in the user's language.
- "summary_en": one sentence in English for international responders.

Examples:
Report: "mi vecina está atrapada, huele a gas"
{"primary_incident":"trapped_person","secondary_risks":["gas_leak"],"severity":"RED","people_affected":1,"victim_relation":"neighbor","victim_status":"unknown","explosion_risk":true,"resources_needed":["fire_rescue","gas_control","ambulance"],"protocols":["GAS_NO_SPARKS","DO_NOT_ENTER_STRUCTURE","GAS_SHUT_VALVE_IF_SAFE","STAY_VISIBLE"],"confidence":0.91,"summary_en":"One neighbor trapped with a suspected gas leak; explosion risk."}

Report: "estamos bien, solo se cayó una pared del patio"
{"primary_incident":"safe_report","secondary_risks":["structural_collapse"],"severity":"YELLOW","people_affected":0,"victim_status":"safe","explosion_risk":false,"resources_needed":["structural_engineer"],"protocols":["MOVE_TO_OPEN_AREA","SAVE_BATTERY"],"confidence":0.88,"summary_en":"Household safe; a patio wall collapsed."}

Report: "${userText.replace(/"/g, "'").slice(0, 1000)}"`;
}

// ---------- 4. Datos del dispositivo (todo funciona sin internet) ----------

function getLocation() {
  return new Promise((resolve) => {
    navigator.geolocation.getCurrentPosition(
      (p) => resolve({ lat: +p.coords.latitude.toFixed(6), lng: +p.coords.longitude.toFixed(6), accuracy_m: Math.round(p.coords.accuracy), source: "GPS" }),
      () => resolve({ lat: null, lng: null, accuracy_m: null, source: "unavailable" }),
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 60000 },
    );
  });
}

function localIsoTime(d = new Date()) {
  const off = -d.getTimezoneOffset();
  const sign = off >= 0 ? "+" : "-";
  const pad = (n) => String(Math.floor(Math.abs(n))).padStart(2, "0");
  const local = new Date(d.getTime() + off * 60000).toISOString().slice(0, 19);
  return `${local}${sign}${pad(off / 60)}:${pad(off % 60)}`;
}

const CODE_ABBR = {
  trapped_person: "ATR", structural_collapse: "COL", fire: "FUE", gas_leak: "GAS", injured_person: "HER",
  missing_person: "DES", flooding: "INU", electrical_hazard: "ELE", medical_emergency: "MED", safe_report: "OK", other: "OTR",
};
const SEVERITY_ES = { RED: "ROJO", ORANGE: "NARANJA", YELLOW: "AMARILLO", GREEN: "VERDE" };
const PRIORITY = { RED: 1, ORANGE: 2, YELLOW: 3, GREEN: 4 };

function buildEmergencyCode(ai) {
  const parts = [SEVERITY_ES[ai.severity], CODE_ABBR[ai.primary_incident]];
  if (ai.secondary_risks?.[0]) parts.push(CODE_ABBR[ai.secondary_risks[0]]);
  return parts.join("-");
}

function buildReportId(cityCode = "PER") {
  const d = new Date();
  const date = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, "0")}${String(d.getDate()).padStart(2, "0")}`;
  const rand = crypto.getRandomValues(new Uint32Array(1))[0].toString(36).slice(0, 6).toUpperCase();
  return `AS-${date}-${cityCode}-${rand}`;
}

// ---------- 5. Generar el reporte completo ----------

/**
 * @param {string} userText  Lo que dijo/escribió la persona
 * @param {{name:string, docType:string, docNumber:string}} profile  Perfil guardado al instalar
 */
export async function createEmergencyReport(userText, profile) {
  const [location, deviceStatus] = await Promise.all([getLocation(), onDeviceStatus()]);
  const timestamp = localIsoTime();

  let aiResult;
  let processedBy = deviceStatus === "available" ? "on-device (Gemini Nano)" : "cloud (Gemini)";

  try {
    const result = await model.generateContent(buildPrompt(userText));
    aiResult = JSON.parse(result.response.text());
  } catch (err) {
    // Sin Nano y sin red: el reporte NO se pierde. Queda pendiente de análisis en la nube.
    processedBy = "pending (no model, no network)";
    aiResult = {
      primary_incident: "other", secondary_risks: [], severity: "ORANGE", people_affected: 0,
      victim_status: "unknown", explosion_risk: false, resources_needed: [], protocols: ["STAY_VISIBLE", "SAVE_BATTERY"],
      confidence: 0, follow_up_question: "", summary_en: "Unprocessed report, needs cloud triage.",
    };
  }

  return {
    report_id: buildReportId(),
    emergency_code: buildEmergencyCode(aiResult),
    priority: PRIORITY[aiResult.severity],
    timestamp,
    location,
    reporter: {
      name: profile.name,
      document: `${profile.docType} ****${profile.docNumber.slice(-4)}`, // el número completo nunca va en claro
      role: "witness",
    },
    incident: aiResult,
    original_text: userText,
    processed_by: processedBy,
    sync_status: navigator.onLine ? "sending" : "queued_offline",
  };
}
