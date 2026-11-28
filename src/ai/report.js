// AfterShock — deterministic report assembly. The AI only classifies; date, GPS, profile,
// report ID and emergency code are built here, identically for every triage tier.

const CODE_ABBR = {
  trapped_person: "ATR", structural_collapse: "COL", fire: "FUE", gas_leak: "GAS", injured_person: "HER",
  missing_person: "DES", flooding: "INU", electrical_hazard: "ELE", medical_emergency: "MED", safe_report: "OK", other: "OTR",
};
const SEVERITY_ES = { RED: "ROJO", ORANGE: "NARANJA", YELLOW: "AMARILLO", GREEN: "VERDE" };
export const PRIORITY = { RED: 1, ORANGE: 2, YELLOW: 3, GREEN: 4 };

export function buildEmergencyCode(t) {
  const parts = [SEVERITY_ES[t.severity], CODE_ABBR[t.primary_incident]];
  if (t.secondary_risks?.[0]) parts.push(CODE_ABBR[t.secondary_risks[0]]);
  return parts.join("-");
}

export function buildReportId(cityCode = "PER", d = new Date()) {
  const date = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, "0")}${String(d.getDate()).padStart(2, "0")}`;
  const rand = crypto.getRandomValues(new Uint32Array(2)).reduce((s, n) => s + n.toString(36), "").slice(0, 6).toUpperCase().padEnd(6, "0");
  return `AS-${date}-${cityCode}-${rand}`;
}

export function localIsoTime(d = new Date()) {
  const off = -d.getTimezoneOffset();
  const sign = off >= 0 ? "+" : "-";
  const pad = (n) => String(Math.floor(Math.abs(n))).padStart(2, "0");
  const local = new Date(d.getTime() + off * 60000).toISOString().slice(0, 19);
  return `${local}${sign}${pad(off / 60)}:${pad(off % 60)}`;
}

// The full ID number never leaves the device in clear text.
export function maskDocument(docType, docNumber = "") {
  const digits = String(docNumber).replace(/\s/g, "");
  return digits ? `${docType} ****${digits.slice(-4)}` : "";
}

export function getLocation(timeout = 15000) {
  return new Promise((resolve) => {
    if (!navigator.geolocation) return resolve({ lat: null, lng: null, accuracy_m: null, source: "unavailable" });
    navigator.geolocation.getCurrentPosition(
      (p) => resolve({ lat: +p.coords.latitude.toFixed(6), lng: +p.coords.longitude.toFixed(6), accuracy_m: Math.round(p.coords.accuracy), source: "GPS" }),
      () => resolve({ lat: null, lng: null, accuracy_m: null, source: "unavailable" }),
      { enableHighAccuracy: true, timeout, maximumAge: 60000 },
    );
  });
}

/**
 * @param {object} p
 * @param {object} p.triage       sanitized triage result
 * @param {string} p.processedBy  "on_device" | "in_cloud" | "local_rules"
 * @param {string} p.text         original citizen text
 * @param {object} p.form         guided-form answers
 * @param {object} p.profile      {name, docType, docNumber, phone}
 * @param {object} p.location
 */
export function assembleReport({ triage, processedBy, text, form = {}, profile, location, now = new Date() }) {
  return {
    report_id: buildReportId("PER", now),
    emergency_code: buildEmergencyCode(triage),
    priority: PRIORITY[triage.severity],
    timestamp: localIsoTime(now),
    location,
    reporter: {
      name: profile?.name ?? "",
      document: maskDocument(profile?.docType ?? "ID", profile?.docNumber),
      phone: profile?.phone ?? "",
      role: "witness",
    },
    incident: triage,
    guided_form: form,
    original_text: String(text ?? "").slice(0, 1000),
    processed_by: processedBy,
    sync_status: "queued_offline",
  };
}
