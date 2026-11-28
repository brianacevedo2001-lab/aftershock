// Catálogo de instrucciones de seguridad VERIFICADAS. La IA solo elige códigos; nunca redacta consejos.
// TODO: validar cada texto contra guías oficiales (Cruz Roja Colombiana / UNGRD) y citar la fuente en el README.
// Se actualiza sin publicar versión vía Firebase Remote Config (clave "protocols_v1"); este catálogo es el respaldo offline.

export const PROTOCOL_TEXT = {
  GAS_NO_SPARKS: {
    es: "No encienda luces, fósforos ni use interruptores.",
    en: "Do not light matches or use switches.",
  },
  GAS_SHUT_VALVE_IF_SAFE: {
    es: "Si es seguro, cierre el registro de gas desde afuera.",
    en: "If safe, shut off the gas valve from outside.",
  },
  DO_NOT_ENTER_STRUCTURE: {
    es: "No entre a la estructura; podría colapsar.",
    en: "Do not enter the structure; it may collapse.",
  },
  STAY_VISIBLE: {
    es: "Aléjese y quédese donde los rescatistas puedan verlo.",
    en: "Move away and stay where rescuers can see you.",
  },
  MOVE_TO_OPEN_AREA: {
    es: "Diríjase a un área abierta, lejos de muros y postes.",
    en: "Go to an open area away from walls and poles.",
  },
  CALL_OUT_TO_VICTIM: {
    es: "Desde un lugar seguro, llame a la persona y escuche si responde.",
    en: "From a safe spot, call out and listen for a response.",
  },
  DO_NOT_MOVE_INJURED: {
    es: "No mueva a la persona herida salvo peligro inminente.",
    en: "Do not move the injured person unless in immediate danger.",
  },
  APPLY_PRESSURE_BLEEDING: {
    es: "Si hay sangrado, presione la herida con un paño limpio.",
    en: "If bleeding, press the wound with a clean cloth.",
  },
  AVOID_POWER_LINES: {
    es: "Manténgase lejos de cables eléctricos caídos.",
    en: "Stay away from fallen power lines.",
  },
  FIRE_EVACUATE_LOW: {
    es: "Salga agachado, por debajo del humo.",
    en: "Get out staying low, below the smoke.",
  },
  HIGH_GROUND: {
    es: "Busque un terreno alto y no cruce corrientes de agua.",
    en: "Seek high ground; do not cross moving water.",
  },
  SAVE_BATTERY: {
    es: "Ahorre batería: baje el brillo y cierre otras apps.",
    en: "Save battery: lower brightness, close other apps.",
  },
};

// Texts published in Remote Config ("protocols_v1") override the built-in catalog, code by code.
let overrides = {};
export function setProtocolOverrides(map) { overrides = map && typeof map === "object" ? map : {}; }

export function instructionsFor(codes, lang = navigator.language?.startsWith("es") ? "es" : "en") {
  return codes.map((c) => overrides[c]?.[lang] || PROTOCOL_TEXT[c]?.[lang]).filter(Boolean);
}
