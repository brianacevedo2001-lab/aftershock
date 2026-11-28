// Closed lists shared by every triage tier (Gemini Nano, Gemini cloud, local rules).
// The AI can only pick values from these lists; it never writes free-form safety advice.

export const INCIDENT_TYPES = [
  "trapped_person", "structural_collapse", "fire", "gas_leak", "injured_person",
  "missing_person", "flooding", "electrical_hazard", "medical_emergency", "safe_report", "other",
];

export const PROTOCOLS = [
  "GAS_NO_SPARKS", "GAS_SHUT_VALVE_IF_SAFE", "DO_NOT_ENTER_STRUCTURE", "STAY_VISIBLE",
  "MOVE_TO_OPEN_AREA", "CALL_OUT_TO_VICTIM", "DO_NOT_MOVE_INJURED", "APPLY_PRESSURE_BLEEDING",
  "AVOID_POWER_LINES", "FIRE_EVACUATE_LOW", "HIGH_GROUND", "SAVE_BATTERY",
];

export const SEVERITIES = ["RED", "ORANGE", "YELLOW", "GREEN"];
export const VICTIM_STATUSES = ["conscious", "unconscious", "unknown", "deceased", "safe"];
export const RESOURCES = ["fire_rescue", "gas_control", "ambulance", "police", "structural_engineer", "shelter"];
