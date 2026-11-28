import { test } from "node:test";
import assert from "node:assert/strict";
import { clusterReports, distanceM } from "../src/command/clusters.js";

let n = 0;
function rep({ lat = 4.8133, lng = -75.6961, min = 0, primary = "trapped_person", secondary = [], severity = "RED", priority = 1, gps = true, cloud } = {}) {
  const t = new Date(Date.UTC(2026, 10, 27, 19, 0) + min * 60000).toISOString();
  return {
    report_id: `R${++n}`, priority, timestamp: t,
    location: gps ? { lat, lng } : { lat: null, lng: null },
    incident: { primary_incident: primary, secondary_risks: secondary, severity },
    ...(cloud ? { cloud_triage: cloud } : {}),
  };
}
// ~0.0009° latitude ≈ 100 m
const NEAR = 0.0009, FAR = 0.01;

test("distance sanity: 0.0009° lat ≈ 100 m", () => {
  const d = distanceM({ lat: 4.8133, lng: -75.6961 }, { lat: 4.8133 + NEAR, lng: -75.6961 });
  assert.ok(d > 95 && d < 105, `got ${d}`);
});

test("same incident, ~100 m apart, 10 min apart → one case", () => {
  const c = clusterReports([rep(), rep({ lat: 4.8133 + NEAR, min: 10 })]);
  assert.equal(c.length, 1);
  assert.equal(c[0].count, 2);
});

test("same incident but ~1 km apart → two cases", () => {
  assert.equal(clusterReports([rep(), rep({ lat: 4.8133 + FAR })]).length, 2);
});

test("same place but 2 hours apart → two cases", () => {
  assert.equal(clusterReports([rep(), rep({ min: 120 })]).length, 2);
});

test("different unrelated incidents at the same place → two cases", () => {
  assert.equal(clusterReports([rep(), rep({ primary: "flooding", severity: "ORANGE", priority: 2 })]).length, 2);
});

test("gas leak report joins a trapped+gas report nearby (secondary risk)", () => {
  const c = clusterReports([rep({ secondary: ["gas_leak"] }), rep({ primary: "gas_leak", severity: "ORANGE", priority: 2, min: 5 })]);
  assert.equal(c.length, 1);
  assert.equal(c[0].priority, 1);
});

test("reports without GPS are never merged", () => {
  assert.equal(clusterReports([rep({ gps: false }), rep({ gps: false })]).length, 2);
});

test("chain: A~B and B~C → one case", () => {
  const c = clusterReports([rep(), rep({ lat: 4.8133 + NEAR, min: 5 }), rep({ lat: 4.8133 + 2 * NEAR, min: 10 })]);
  assert.equal(c.length, 1);
  assert.equal(c[0].count, 3);
});

test("cases sorted most urgent first, lead = most urgent then earliest", () => {
  const c = clusterReports([
    rep({ primary: "safe_report", severity: "GREEN", priority: 4, lat: 4.9 }),
    rep({ primary: "injured_person", severity: "ORANGE", priority: 2, lat: 4.7 }),
    rep({ min: 3 }), rep({ min: 1, lat: 4.8133 + NEAR / 2 }),
  ]);
  assert.deepEqual(c.map((x) => x.priority), [1, 2, 4]);
  assert.equal(c[0].lead.timestamp, new Date(Date.UTC(2026, 10, 27, 19, 1)).toISOString());
});

test("cloud re-triage is used for grouping when present", () => {
  const local = rep({ primary: "other", severity: "ORANGE", priority: 2, cloud: { primary_incident: "trapped_person", secondary_risks: [], severity: "RED" } });
  assert.equal(clusterReports([local, rep({ min: 2 })]).length, 1);
});
