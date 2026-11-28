// AfterShock — tiered triage. Picks the best engine available on THIS device, right now:
//   1. Gemini Nano on-device (Firebase AI Logic hybrid, PREFER_ON_DEVICE) — offline capable
//   2. Gemini in the cloud (same hybrid model falls back automatically) — any device with signal
//   3. Local rules (no AI, no network) — any device, always works
import { getGenerativeModel, InferenceMode, Schema } from "firebase/ai";
import { ai } from "../firebase.js";
import { INCIDENT_TYPES, PROTOCOLS, SEVERITIES, VICTIM_STATUSES, RESOURCES } from "./schema.js";
import { sanitizeTriage } from "./sanitize.js";
import { localTriage } from "./local-triage.js";

const triageSchema = Schema.object({
  properties: {
    primary_incident: Schema.enumString({ enum: INCIDENT_TYPES }),
    secondary_risks: Schema.array({ items: Schema.enumString({ enum: INCIDENT_TYPES }) }),
    severity: Schema.enumString({ enum: SEVERITIES }),
    people_affected: Schema.integer(),
    victim_relation: Schema.string(),
    victim_status: Schema.enumString({ enum: VICTIM_STATUSES }),
    explosion_risk: Schema.boolean(),
    resources_needed: Schema.array({ items: Schema.enumString({ enum: RESOURCES }) }),
    protocols: Schema.array({ items: Schema.enumString({ enum: PROTOCOLS }) }),
    confidence: Schema.number(),
    follow_up_question: Schema.string(),
    summary_en: Schema.string(),
  },
  optionalProperties: ["victim_relation", "follow_up_question"],
});

// Same default the SDK uses for hybrid inference; ONLY_IN_CLOUD requires it explicitly.
export const CLOUD_MODEL = "gemini-3.5-flash-lite";

const cloudParams = {
  model: CLOUD_MODEL,
  generationConfig: { responseMimeType: "application/json", responseSchema: triageSchema, temperature: 0.1 },
};

// Hybrid model: on-device when Gemini Nano is ready, otherwise the cloud.
export const hybridModel = getGenerativeModel(ai, {
  mode: InferenceMode.PREFER_ON_DEVICE,
  inCloudParams: cloudParams,
  onDeviceParams: {
    createOptions: {
      expectedInputs: [{ type: "text", languages: ["en", "es"] }],
      expectedOutputs: [{ type: "text", languages: ["en"] }],
    },
    promptOptions: { responseConstraint: triageSchema },
  },
});

// Cloud-only model used to re-triage reports that were classified by local rules while offline.
export const cloudModel = getGenerativeModel(ai, { mode: InferenceMode.ONLY_IN_CLOUD, inCloudParams: cloudParams });

/** "available" | "downloadable" | "downloading" | "unavailable" */
export async function onDeviceStatus() {
  try {
    if (!("LanguageModel" in globalThis)) return "unavailable";
    return await LanguageModel.availability({
      expectedInputs: [{ type: "text", languages: ["en", "es"] }],
      expectedOutputs: [{ type: "text", languages: ["en"] }],
    });
  } catch {
    return "unavailable";
  }
}

// Must be called from a user click. Progress 0–100.
export function prepareOnDeviceModel(onProgress) {
  hybridModel.initializeDeviceModel?.((p) => onProgress?.(Math.round(p * 100)));
}

// Single turn: Gemini Nano does not support multi-turn chats.
export function buildPrompt(text, form = {}) {
  const checked = Object.entries(form).filter(([k, v]) => v && k !== "people").map(([k]) => k);
  const formLine = checked.length || form.people
    ? `\nGuided form answers (explicit, trust them): ${checked.join(", ") || "none"}${form.people ? `; people: ${form.people}` : ""}`
    : "";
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
${formLine}
Report: "${String(text || "(no text, use the guided form answers)").replace(/"/g, "'").slice(0, 1000)}"`;
}

const withTimeout = (p, ms) =>
  Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error("timeout")), ms))]);

async function runModel(model, text, form, ms) {
  const result = await withTimeout(model.generateContent(buildPrompt(text, form)), ms);
  const raw = JSON.parse(result.response.text());
  return { triage: sanitizeTriage(raw), source: result.response.inferenceSource === "on_device" ? "on_device" : "in_cloud" };
}

/**
 * Classify a citizen report with the best tier available.
 * @returns {Promise<{triage:object, processedBy:"on_device"|"in_cloud"|"local_rules", fallbackReason?:string}>}
 */
export async function triageReport(text, form = {}) {
  const nano = await onDeviceStatus();
  const online = navigator.onLine;

  if (nano === "available" || online) {
    try {
      // Weak signal: don't make a person in danger wait. Local rules take over after the timeout.
      const { triage, source } = await runModel(hybridModel, text, form, nano === "available" ? 30000 : 15000);
      return { triage, processedBy: source };
    } catch (e) {
      console.warn("AI triage failed, using local rules", e);
      return { triage: sanitizeTriage(localTriage(text, form)), processedBy: "local_rules", fallbackReason: String(e?.message ?? e) };
    }
  }
  return { triage: sanitizeTriage(localTriage(text, form)), processedBy: "local_rules", fallbackReason: "offline, no on-device model" };
}

/** Re-triage in the cloud a report that was classified by local rules (called when signal returns). */
export async function cloudRetriage(text, form = {}) {
  // Short wait: delivery comes first; if Gemini is slow the local triage is sent as is (never downgraded).
  const { triage } = await runModel(cloudModel, text, form, 6000);
  return triage;
}
