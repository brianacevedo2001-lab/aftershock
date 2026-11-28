import { test } from "node:test";
import assert from "node:assert/strict";
import { localTriage } from "../src/ai/local-triage.js";
import { INCIDENT_TYPES, PROTOCOLS } from "../src/ai/schema.js";

const RESOURCES = ["fire_rescue", "gas_control", "ambulance", "police", "structural_engineer", "shelter"];

function assertValidShape(r) {
  assert.ok(INCIDENT_TYPES.includes(r.primary_incident), `bad primary ${r.primary_incident}`);
  r.secondary_risks.forEach((x) => assert.ok(INCIDENT_TYPES.includes(x)));
  assert.ok(["RED", "ORANGE", "YELLOW", "GREEN"].includes(r.severity));
  assert.ok(Number.isInteger(r.people_affected) && r.people_affected >= 0);
  assert.ok(["conscious", "unconscious", "unknown", "deceased", "safe"].includes(r.victim_status));
  assert.equal(typeof r.explosion_risk, "boolean");
  r.resources_needed.forEach((x) => assert.ok(RESOURCES.includes(x)));
  assert.ok(r.protocols.length >= 1 && r.protocols.length <= 4);
  r.protocols.forEach((x) => assert.ok(PROTOCOLS.includes(x), `bad protocol ${x}`));
  assert.ok(r.confidence >= 0 && r.confidence <= 1);
  assert.equal(typeof r.summary_en, "string");
}

test("trapped neighbor + gas → RED, explosion risk, no-sparks first", () => {
  const r = localTriage("mi vecina está atrapada, huele a gas");
  assertValidShape(r);
  assert.equal(r.primary_incident, "trapped_person");
  assert.deepEqual(r.secondary_risks, ["gas_leak"]);
  assert.equal(r.severity, "RED");
  assert.equal(r.explosion_risk, true);
  assert.equal(r.protocols[0], "GAS_NO_SPARKS");
  assert.equal(r.victim_relation, "neighbor");
  assert.ok(r.resources_needed.includes("gas_control"));
});

test("English: trapped + gas → RED", () => {
  const r = localTriage("my neighbor is trapped, I smell gas");
  assertValidShape(r);
  assert.equal(r.primary_incident, "trapped_person");
  assert.equal(r.severity, "RED");
});

test("household safe, patio wall fell → YELLOW, not RED", () => {
  const r = localTriage("estamos bien, solo se cayó una pared del patio");
  assertValidShape(r);
  assert.equal(r.primary_incident, "structural_collapse");
  assert.equal(r.severity, "YELLOW");
});

test("only safe → GREEN", () => {
  const r = localTriage("estamos bien, todos a salvo");
  assertValidShape(r);
  assert.equal(r.primary_incident, "safe_report");
  assert.equal(r.severity, "GREEN");
  assert.equal(r.victim_status, "safe");
});

test("unconscious person → RED", () => {
  const r = localTriage("mi papá está inconsciente y no reacciona");
  assertValidShape(r);
  assert.equal(r.severity, "RED");
  assert.equal(r.victim_status, "unconscious");
  assert.ok(r.resources_needed.includes("ambulance"));
});

test("injured with bleeding → ORANGE with bleeding protocol", () => {
  const r = localTriage("hay dos personas heridas, una está sangrando");
  assertValidShape(r);
  assert.equal(r.primary_incident, "injured_person");
  assert.equal(r.severity, "ORANGE");
  assert.equal(r.people_affected, 2);
  assert.ok(r.protocols.includes("APPLY_PRESSURE_BLEEDING"));
});

test("smoke smell is fire, not gas", () => {
  const r = localTriage("huele a humo en el edificio");
  assertValidShape(r);
  assert.equal(r.primary_incident, "fire");
  assert.ok(!r.secondary_risks.includes("gas_leak"));
});

test("word-boundary relations: 'persona' is not 'son', 'ciudad' is not 'dad'", () => {
  const r = localTriage("una persona herida en la ciudad");
  assert.equal(r.victim_relation, undefined);
});

test("unknown text → escalates to ORANGE with a follow-up question", () => {
  const r = localTriage("ayuda por favor");
  assertValidShape(r);
  assert.equal(r.primary_incident, "other");
  assert.equal(r.severity, "ORANGE");
  assert.ok(r.confidence < 0.7);
  assert.match(r.follow_up_question, /¿/);
});

test("guided form only (no text) works and is high confidence", () => {
  const r = localTriage("", { trapped: true, gas: true, people: 3 });
  assertValidShape(r);
  assert.equal(r.primary_incident, "trapped_person");
  assert.equal(r.severity, "RED");
  assert.equal(r.people_affected, 3);
  assert.ok(r.confidence >= 0.8);
  assert.equal(r.follow_up_question, undefined);
});

test("guided form overrides a 'safe' keyword", () => {
  const r = localTriage("estoy bien", { injured: true });
  assert.equal(r.primary_incident, "injured_person");
});
