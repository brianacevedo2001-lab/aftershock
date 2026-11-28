// Validates any triage result (Nano, cloud or local) against the closed lists and applies
// safety rules in code, so a model mistake can never downplay an emergency.
import { INCIDENT_TYPES, PROTOCOLS, SEVERITIES, VICTIM_STATUSES, RESOURCES } from "./schema.js";

const pick = (v, list, dflt) => (list.includes(v) ? v : dflt);
const pickAll = (arr, list, max) => [...new Set((Array.isArray(arr) ? arr : []).filter((x) => list.includes(x)))].slice(0, max);
const RANK = { RED: 0, ORANGE: 1, YELLOW: 2, GREEN: 3 };

export function sanitizeTriage(raw = {}) {
  const primary = pick(raw.primary_incident, INCIDENT_TYPES, "other");
  const secondary = pickAll(raw.secondary_risks, INCIDENT_TYPES, 3).filter((x) => x !== primary);
  let severity = pick(raw.severity, SEVERITIES, "ORANGE");
  const people = Number.isFinite(+raw.people_affected) ? Math.max(0, Math.min(999, Math.round(+raw.people_affected))) : 0;
  const victimStatus = pick(raw.victim_status, VICTIM_STATUSES, "unknown");
  const hazards = [primary, ...secondary].filter((x) => !["safe_report", "other"].includes(x));

  // Safety rules enforced in code (never trust the model to downgrade):
  const escalate = (to) => { if (RANK[to] < RANK[severity]) severity = to; };
  if (["trapped_person", "medical_emergency", "fire"].includes(primary)) escalate("RED");
  if (victimStatus === "unconscious") escalate("RED");
  if (hazards.length >= 2 && (people > 0 || hazards.includes("trapped_person"))) escalate("RED"); // two hazards = RED
  if (hazards.includes("gas_leak") && people > 0) escalate("RED");
  if (primary === "other") escalate("ORANGE");

  let protocols = pickAll(raw.protocols, PROTOCOLS, 4);
  if (hazards.includes("gas_leak") && !protocols.includes("GAS_NO_SPARKS")) protocols = ["GAS_NO_SPARKS", ...protocols].slice(0, 4);
  if (!protocols.length) protocols = ["STAY_VISIBLE", "SAVE_BATTERY"];

  let confidence = Number.isFinite(+raw.confidence) ? Math.max(0, Math.min(1, +raw.confidence)) : 0.5;
  confidence = Math.round(confidence * 100) / 100;

  const out = {
    primary_incident: primary,
    secondary_risks: secondary,
    severity,
    people_affected: people,
    victim_status: victimStatus,
    explosion_risk: Boolean(raw.explosion_risk) || (hazards.includes("gas_leak") && hazards.length >= 2),
    resources_needed: pickAll(raw.resources_needed, RESOURCES, 6),
    protocols,
    confidence,
    summary_en: typeof raw.summary_en === "string" ? raw.summary_en.slice(0, 200) : "",
  };
  if (typeof raw.victim_relation === "string" && raw.victim_relation.trim()) out.victim_relation = raw.victim_relation.slice(0, 40);
  if (typeof raw.follow_up_question === "string" && raw.follow_up_question.trim() && confidence < 0.7) {
    out.follow_up_question = raw.follow_up_question.slice(0, 160);
  }
  return out;
}

export const moreUrgent = (a, b) => (RANK[a] <= RANK[b] ? a : b);
