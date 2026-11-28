// Groups duplicate reports: several people reporting the same emergency become ONE case.
// Two reports belong together when they are the same kind of incident, close in space and in time.
// Reports without GPS are never merged (we can't know they are the same place).

export const CLUSTER_RADIUS_M = 150;
export const CLUSTER_WINDOW_MIN = 45;

export function distanceM(a, b) {
  const R = 6371000;
  const rad = (d) => (d * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

/** The triage responders should trust: the cloud re-triage when there is one, otherwise the original. */
export const effectiveTriage = (r) => r.cloud_triage ?? r.incident;

const hasGps = (r) => r.location && r.location.lat != null && r.location.lng != null;
const timeOf = (r) => Date.parse(r.timestamp);

function sameCase(a, b, radius, windowMin) {
  if (!hasGps(a) || !hasGps(b)) return false;
  const ta = effectiveTriage(a), tb = effectiveTriage(b);
  // Same main incident, or one report's main incident is a secondary risk in the other.
  const related = ta.primary_incident === tb.primary_incident
    || tb.secondary_risks?.includes(ta.primary_incident) || ta.secondary_risks?.includes(tb.primary_incident);
  if (!related) return false;
  if (Math.abs(timeOf(a) - timeOf(b)) > windowMin * 60000) return false;
  return distanceM(a.location, b.location) <= radius;
}

/**
 * @param {object[]} reports
 * @returns {{id:string, reports:object[], priority:number, severity:string, lead:object, count:number, center:{lat:number,lng:number}|null, latest:string}[]}
 *          sorted most urgent first, then most recent.
 */
export function clusterReports(reports, { radius = CLUSTER_RADIUS_M, windowMin = CLUSTER_WINDOW_MIN } = {}) {
  const parent = reports.map((_, i) => i);
  const find = (i) => (parent[i] === i ? i : (parent[i] = find(parent[i])));
  for (let i = 0; i < reports.length; i++) {
    for (let j = i + 1; j < reports.length; j++) {
      if (sameCase(reports[i], reports[j], radius, windowMin)) parent[find(i)] = find(j);
    }
  }
  const groups = new Map();
  reports.forEach((r, i) => {
    const k = find(i);
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(r);
  });

  const clusters = [...groups.values()].map((list) => {
    // Lead report: most urgent, then earliest (first person who raised the alarm).
    const sorted = [...list].sort((a, b) => a.priority - b.priority || timeOf(a) - timeOf(b));
    const lead = sorted[0];
    const gps = list.filter(hasGps);
    return {
      id: lead.report_id,
      reports: sorted,
      lead,
      count: list.length,
      priority: lead.priority,
      severity: effectiveTriage(lead).severity,
      center: gps.length
        ? { lat: gps.reduce((s, r) => s + r.location.lat, 0) / gps.length, lng: gps.reduce((s, r) => s + r.location.lng, 0) / gps.length }
        : null,
      latest: list.map((r) => r.timestamp).sort().at(-1),
    };
  });
  return clusters.sort((a, b) => a.priority - b.priority || b.latest.localeCompare(a.latest));
}
