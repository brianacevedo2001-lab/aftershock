// AfterShock — Tier 3: local rule-based triage (no AI, no network, any device).
// Produces the SAME shape as the Gemini triage so the rest of the app doesn't care which tier ran.
// It is deliberately conservative: when unsure, it escalates severity and asks a follow-up question.
// Reports triaged here are re-triaged by Gemini in the cloud once they sync.

const norm = (s) =>
  s.toLowerCase().normalize("NFD").replace(/\p{M}/gu, "").replace(/\s+/g, " ");

// Keyword stems (Spanish + English), matched on accent-free lowercase text.
const KEYWORDS = {
  trapped_person: [
    "atrapad", "atrapo", "atascad", "encerrad", "no puede salir", "no pueden salir", "bajo los escombros",
    "debajo de", "sepultad", "trapped", "stuck", "buried", "pinned", "can't get out", "cant get out", "under the rubble",
  ],
  structural_collapse: [
    "colaps", "se cayo", "se cayeron", "derrumb", "desplom", "escombro", "grieta", "agrietad", "se vino abajo",
    "collapse", "fell down", "rubble", "crack", "caved in",
  ],
  fire: ["fuego", "incendio", "llamas", "se quema", "quemando", "humo", "fire", "flames", "burning", "smoke"],
  gas_leak: ["gas", "huele a", "olor a", "pipeta", "cilindro", "smell", "propane", "leak"],
  injured_person: [
    "herid", "sangr", "fractur", "golpead", "lastimad", "quebr", "injur", "hurt", "bleeding", "broken", "wounded",
  ],
  missing_person: ["desaparecid", "no encuentro", "no aparece", "perdid", "missing", "can't find", "cant find", "lost"],
  flooding: ["inund", "agua sube", "crecient", "avalancha", "lodo", "flood", "water rising", "mudslide"],
  electrical_hazard: ["cable", "electric", "chispa", "poste", "corto", "power line", "wire", "sparks", "electroc"],
  medical_emergency: [
    "no respira", "inconscien", "desmay", "infarto", "convulsi", "embarazad", "no reacciona", "no responde",
    "not breathing", "unconscious", "fainted", "heart attack", "seizure", "pregnant", "unresponsive",
  ],
  safe_report: ["estamos bien", "estoy bien", "a salvo", "todos bien", "nadie herido", "we are fine", "i'm fine", "im fine", "we're safe", "safe"],
};

// Negated harm ("sin heridas", "nadie herido", "nobody is hurt", "no está atrapado") is removed before matching.
// Strong cues may sit up to 3 words before the harm word; a bare "no" only right before it (or with one verb in
// between), so "no puede salir y está herido" still counts as trapped AND injured.
const HARM = String.raw`(?:herid\w*|lastimad\w*|golpead\w*|lesionad\w*|atrapad\w*|sangr\w*|injur\w*|hurt|trapped|wounded|bleeding)`;
const NEG_STRONG = new RegExp(String.raw`\b(?:sin|nadie|ningun[oa]?|no hay|no hubo|nobody|no one|noone|without|none|not anyone)\b(?:\s+\w+){0,3}?\s+` + HARM, "g");
const NEG_NO = new RegExp(String.raw`\b(?:no|not|isn't|aren't|wasn't)\s+(?:(?:esta|estan|estamos|estoy|hay|quedo|salio|is|are|was|were|got|seems?)\s+)?` + HARM, "g");
const stripNegations = (t) => t.replace(NEG_STRONG, " ").replace(NEG_NO, " ");

// "huele a" / "smell" only mean gas when combined with gas-like words or alone; avoid false gas on "huele a humo".
function hasGas(t) {
  if (/\bgas\b|pipeta|cilindro|propane|propano/.test(t)) return true;
  if (/(huele|olor|smell)/.test(t) && !/(humo|quemad|smoke|burn)/.test(t)) return true;
  return false;
}

const NUMBER_WORDS = {
  un: 1, una: 1, uno: 1, one: 1, dos: 2, two: 2, tres: 3, three: 3, cuatro: 4, four: 4, cinco: 5, five: 5,
  seis: 6, six: 6, siete: 7, seven: 7, ocho: 8, eight: 8, nueve: 9, nine: 9, diez: 10, ten: 10,
};

const RELATIONS = [
  ["vecin", "neighbor"], ["neighbo", "neighbor"], ["mama", "mother"], ["madre", "mother"], ["mother", "mother"], ["mom", "mother"],
  ["papa", "father"], ["padre", "father"], ["father", "father"], ["dad", "father"], ["hij", "child"], ["nino", "child"], ["nina", "child"],
  ["child", "child"], ["son", "child"], ["daughter", "child"], ["herman", "sibling"], ["brother", "sibling"], ["sister", "sibling"],
  ["abuel", "grandparent"], ["grand", "grandparent"], ["espos", "partner"], ["wife", "partner"], ["husband", "partner"],
];

const RESOURCES = {
  trapped_person: ["fire_rescue", "ambulance"],
  structural_collapse: ["fire_rescue", "structural_engineer"],
  fire: ["fire_rescue", "ambulance"],
  gas_leak: ["gas_control", "fire_rescue"],
  injured_person: ["ambulance"],
  missing_person: ["police", "fire_rescue"],
  flooding: ["fire_rescue", "shelter"],
  electrical_hazard: ["fire_rescue"],
  medical_emergency: ["ambulance"],
  safe_report: [],
  other: [],
};

const PROTOCOLS_FOR = {
  gas_leak: ["GAS_NO_SPARKS", "GAS_SHUT_VALVE_IF_SAFE"],
  fire: ["FIRE_EVACUATE_LOW"],
  trapped_person: ["DO_NOT_ENTER_STRUCTURE", "CALL_OUT_TO_VICTIM"],
  structural_collapse: ["DO_NOT_ENTER_STRUCTURE", "MOVE_TO_OPEN_AREA"],
  injured_person: ["APPLY_PRESSURE_BLEEDING", "DO_NOT_MOVE_INJURED"],
  medical_emergency: ["DO_NOT_MOVE_INJURED"],
  electrical_hazard: ["AVOID_POWER_LINES"],
  flooding: ["HIGH_GROUND"],
  missing_person: ["STAY_VISIBLE"],
  safe_report: ["MOVE_TO_OPEN_AREA", "SAVE_BATTERY"],
  other: ["STAY_VISIBLE", "SAVE_BATTERY"],
};

// Most life-threatening first: decides the primary incident when several match.
const PRIORITY_ORDER = [
  "trapped_person", "medical_emergency", "fire", "gas_leak", "injured_person", "structural_collapse",
  "electrical_hazard", "flooding", "missing_person", "safe_report",
];

const SUMMARY = {
  trapped_person: "person(s) trapped", structural_collapse: "structural collapse", fire: "fire", gas_leak: "suspected gas leak",
  injured_person: "injured person(s)", missing_person: "missing person(s)", flooding: "flooding", electrical_hazard: "electrical hazard",
  medical_emergency: "medical emergency", safe_report: "reporter safe", other: "unclassified emergency",
};

function detectIncidents(t) {
  const found = new Set();
  for (const [type, words] of Object.entries(KEYWORDS)) {
    if (type === "gas_leak") continue;
    if (words.some((w) => t.includes(w))) found.add(type);
  }
  if (hasGas(t)) found.add("gas_leak");
  // "safe" words are overridden by any real hazard involving people ("estamos bien pero mi vecino está atrapado").
  if (found.size > 1) found.delete("safe_report");
  // Unconscious / not breathing also covered by medical_emergency.
  return PRIORITY_ORDER.filter((x) => found.has(x));
}

function detectPeople(t) {
  const m = t.match(/\b(\d{1,3})\s*(personas?|people|persons?|ninos?|children|heridos?|atrapados?|adultos?)/);
  if (m) return Math.min(+m[1], 999);
  for (const [w, n] of Object.entries(NUMBER_WORDS)) {
    if (new RegExp(`\\b${w}\\s+(personas?|people|persons?|ninos?|children|heridos?|atrapados?|vecin\\w*|familias?)`).test(t)) return n;
  }
  if (/\b(familia|family|varios|varias|several|muchos|many)\b/.test(t)) return 3;
  if (detectRelation(t)) return 1;
  return 0;
}

function detectRelation(t) {
  // Word-start match: avoids "persona" → "son" or "ciudad" → "dad".
  for (const [stem, rel] of RELATIONS) if (new RegExp(`\\b${stem}`).test(t)) return rel;
  return undefined;
}

function detectVictimStatus(t, incidents) {
  if (/(inconscien|no respira|no reacciona|no responde|unconscious|not breathing|unresponsive)/.test(t)) return "unconscious";
  if (/(muert|fallec|sin vida|dead|deceased)/.test(t)) return "deceased";
  if (/(responde|me habla|grita|pide ayuda|consciente|conscious|responding|shouting|calling for help)/.test(t)) return "conscious";
  if (incidents[0] === "safe_report") return "safe";
  return "unknown";
}

function severityFor(incidents, victimStatus, peopleAtRisk) {
  const p = incidents[0];
  if (!p) return "ORANGE"; // unknown → escalate, never downplay
  const lifeThreat = ["trapped_person", "medical_emergency", "fire"];
  const hazards = incidents.filter((x) => x !== "safe_report");
  if (lifeThreat.includes(p) || victimStatus === "unconscious") return "RED";
  if (hazards.includes("gas_leak") && peopleAtRisk) return "RED";
  if (hazards.length >= 2 && peopleAtRisk) return "RED"; // two combined hazards with people = always RED
  if (["injured_person", "structural_collapse", "electrical_hazard", "flooding", "missing_person", "gas_leak"].includes(p)) {
    return p === "structural_collapse" && !peopleAtRisk ? "YELLOW" : "ORANGE";
  }
  if (p === "safe_report") return hazards.length ? "YELLOW" : "GREEN";
  return "ORANGE";
}

/**
 * Local triage from free text and/or guided-form answers.
 * @param {string} text  What the citizen typed or dictated (may be empty when using only the guided form)
 * @param {{trapped?:boolean, injured?:boolean, gas?:boolean, fire?:boolean, collapse?:boolean, flooding?:boolean,
 *          unconscious?:boolean, safe?:boolean, people?:number}} [form]  Guided form answers (big buttons)
 */
export function localTriage(text = "", form = {}) {
  const raw = norm(text);
  const t = stripNegations(raw);
  let incidents = detectIncidents(t);

  // Guided form answers are explicit user input: they always win over keywords.
  const fromForm = [
    ["trapped", "trapped_person"], ["unconscious", "medical_emergency"], ["fire", "fire"], ["gas", "gas_leak"],
    ["injured", "injured_person"], ["collapse", "structural_collapse"], ["flooding", "flooding"], ["safe", "safe_report"],
  ];
  for (const [key, type] of fromForm) if (form[key] && !incidents.includes(type)) incidents.push(type);
  // "A salvo" pressed on its own is the person's explicit answer: it wins over alarm words left in the text.
  // Threats to people are dropped; other hazards stay as context (secondary) and cap the severity at YELLOW.
  const onlySafe = form.safe && !fromForm.some(([k]) => k !== "safe" && form[k]);
  if (onlySafe) {
    const hazards = incidents.filter((x) => !["safe_report", "trapped_person", "injured_person", "medical_emergency", "missing_person"].includes(x));
    incidents = ["safe_report", ...hazards.sort((a, b) => PRIORITY_ORDER.indexOf(a) - PRIORITY_ORDER.indexOf(b))];
  } else {
    if (incidents.length > 1) {
      const i = incidents.indexOf("safe_report");
      if (i >= 0) incidents.splice(i, 1);
    }
    incidents.sort((a, b) => PRIORITY_ORDER.indexOf(a) - PRIORITY_ORDER.indexOf(b));
  }

  const primary = incidents[0] ?? "other";
  const secondary = incidents.slice(1, 3);
  let people = Number.isInteger(form.people) ? form.people : detectPeople(t);
  if (!people && ["trapped_person", "injured_person", "medical_emergency", "missing_person"].includes(primary)) people = 1;
  const victimStatus = form.unconscious ? "unconscious" : detectVictimStatus(t, incidents);
  const peopleAtRisk = (!onlySafe && people > 0) || ["trapped_person", "injured_person", "medical_emergency"].some((x) => incidents.includes(x));
  const severity = onlySafe
    ? (incidents.length > 1 ? "YELLOW" : "GREEN")
    : severityFor(incidents.length ? incidents : ["other"], victimStatus, peopleAtRisk);
  const explosion = incidents.includes("gas_leak") && (incidents.includes("fire") || incidents.includes("electrical_hazard") || peopleAtRisk);

  const resources = [...new Set(incidents.flatMap((x) => RESOURCES[x]))];
  if ((severity === "RED" || people > 0) && primary !== "safe_report" && !resources.includes("ambulance")) resources.push("ambulance");

  const protocols = [];
  // Immediate-danger hazards first (gas → no sparks before anything else), then the rest by incident priority.
  const hazardFirst = ["gas_leak", "fire", "electrical_hazard"].filter((x) => incidents.includes(x));
  const ordered = [...new Set([...hazardFirst, ...(incidents.length ? incidents : ["other"])])];
  for (const x of ordered) for (const p of PROTOCOLS_FOR[x]) if (!protocols.includes(p)) protocols.push(p);
  if (primary !== "safe_report" && !protocols.includes("STAY_VISIBLE")) protocols.push("STAY_VISIBLE");

  // Confidence: explicit form answers are reliable; keyword guesses are not.
  const usedForm = fromForm.some(([k]) => form[k]);
  let confidence = usedForm ? 0.85 : incidents.length ? Math.min(0.55 + 0.1 * incidents.length, 0.75) : 0.2;
  const result = {
    primary_incident: primary,
    secondary_risks: secondary,
    severity,
    people_affected: people,
    victim_status: victimStatus,
    explosion_risk: explosion,
    resources_needed: resources,
    protocols: protocols.slice(0, 4),
    confidence: Math.round(confidence * 100) / 100,
    summary_en: summaryFor(primary, secondary, people),
  };
  const relation = detectRelation(raw);
  if (relation) result.victim_relation = relation;
  if (confidence < 0.7) result.follow_up_question = followUp(primary, t);
  return result;
}

function summaryFor(primary, secondary, people) {
  const who = people > 1 ? `${people} people` : people === 1 ? "1 person" : "no people reported";
  const extra = secondary.length ? ` with ${secondary.map((s) => SUMMARY[s]).join(" and ")}` : "";
  return `Local triage (no AI): ${SUMMARY[primary]}${extra}; ${who}.`;
}

function followUp(primary, t) {
  const es = /[a-z]/.test(t) && !/\b(the|is|my|i|we)\b/.test(t);
  const q = {
    trapped_person: ["¿La persona responde cuando la llama?", "Does the person respond when you call?"],
    structural_collapse: ["¿Hay personas dentro?", "Is anyone inside?"],
    gas_leak: ["¿Hay personas cerca del olor a gas?", "Are there people near the gas smell?"],
    other: ["¿Hay personas atrapadas o heridas?", "Is anyone trapped or injured?"],
  };
  const pair = q[primary] ?? q.other;
  return es ? pair[0] : pair[1];
}
