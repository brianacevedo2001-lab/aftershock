// Seed fictitious demo reports (an earthquake in Pereira) so the command center map, grouping and AI brief
// can be shown in the demo video. Every report goes through the REAL triage path the citizen app uses:
// some via cloud Gemini (triageReport, online), the rest via the offline rule tier (localTriage).
// They are written like a citizen would (anonymous session, same security rules) and tagged demo: true.
// Usage: npx vite --port 5173 (dev server), then node tools/seed-demo.mjs
import { chromium } from "playwright";
import { readFileSync, existsSync } from "node:fs";

const URL = process.env.APP_URL ?? "http://localhost:5173/";
const MIN = 60_000;

// [minutes ago, lat, lng, text, guided form, tier]  — names and IDs are fictitious.
const R = [
  // Collapsed building downtown: 4 reports of the same incident (should group into 1 case)
  [62, 4.81431, -75.69462, "Se cayó parte del edificio frente a la Plaza de Bolívar, hay gente atrapada adentro", { trapped: true, collapse: true, people: 3 }, "cloud"],
  [58, 4.81448, -75.69440, "edificio colapsado en el centro, escucho personas pidiendo ayuda debajo de los escombros", { trapped: true, collapse: true, people: 2 }, "rules"],
  [51, 4.81415, -75.69489, "derrumbe de edificio carrera 7, mi hermano está atrapado en el segundo piso", { trapped: true, people: 1 }, "rules"],
  [44, 4.81462, -75.69455, "Building collapsed near the main square, at least two people trapped", { trapped: true, collapse: true, people: 2 }, "cloud"],
  // Gas leak in Álamos: 3 reports
  [40, 4.80402, -75.68003, "huele muchísimo a gas en toda la cuadra, la tubería se rompió con el temblor", { gas: true }, "rules"],
  [36, 4.80421, -75.68031, "fuga de gas en Álamos, hay una señora mayor que no puede salir de la casa", { gas: true, trapped: true, people: 1 }, "cloud"],
  [31, 4.80388, -75.67990, "olor fuerte a gas cerca del parque de Álamos", { gas: true }, "rules"],
  // Fire in Cuba: 2 reports
  [28, 4.78903, -75.72801, "se está quemando una casa en Cuba, salió humo negro después del temblor", { fire: true }, "cloud"],
  [24, 4.78921, -75.72780, "incendio en una vivienda, los vecinos están sacando a los niños", { fire: true, people: 4 }, "rules"],
  // Injured / unconscious, scattered
  [55, 4.80811, -75.68312, "un señor se cayó de la escalera con el temblor y no responde", { unconscious: true, people: 1 }, "cloud"],
  [47, 4.81802, -75.68805, "dos personas heridas por vidrios en la calle, una sangra mucho del brazo", { injured: true, people: 2 }, "cloud"],
  [39, 4.80203, -75.66012, "Villa Santana: se cayó un muro sobre una moto, el conductor está herido", { injured: true, collapse: true, people: 1 }, "rules"],
  [33, 4.79402, -75.73803, "mi papá tiene dolor en el pecho desde el temblor y le cuesta respirar", { people: 1 }, "cloud"],
  [21, 4.82803, -75.72004, "en el parque industrial hay tres trabajadores con golpes leves", { injured: true, people: 3 }, "rules"],
  // Flooding / electrical
  [50, 4.79604, -75.71503, "se rompió un tubo matriz en El Jardín, el agua está entrando a las casas", { flooding: true }, "rules"],
  [27, 4.80002, -75.69004, "cables de luz caídos en la calle en Pinares, echando chispas", {}, "cloud"],
  // Cracks / minor damage
  [45, 4.81103, -75.70002, "grietas grandes en las paredes de mi casa, salimos todos a la calle", {}, "rules"],
  [18, 4.82502, -75.73503, "se cayeron tejas en Corales, nadie herido pero la casa quedó sin techo", {}, "rules"],
  // Safe reports
  [42, 4.81904, -75.69503, "estamos bien, toda la familia salió a la calle sin heridas", { safe: true, people: 5 }, "rules"],
  [15, 4.80705, -75.70504, "We are safe, only some broken windows", { safe: true, people: 3 }, "cloud"],
  // One without GPS (phone denied location)
  [12, null, null, "estoy atrapada en un ascensor en un edificio de oficinas del centro, no hay luz", { trapped: true, people: 1 }, "rules"],
];
const NAMES = ["Laura Gómez", "Andrés Ríos", "Marta Salazar", "Jorge Cárdenas", "Paula Mejía", "Diego Arango", "Sofía Ramírez",
  "Camilo Ospina", "Valentina López", "Felipe Castaño", "Natalia Herrera", "Julián Cardona"];

const browser = await chromium.launch({ channel: "chrome" });
const ctx = await browser.newContext();
if (existsSync(".appcheck-debug-token")) {
  const tok = readFileSync(".appcheck-debug-token", "utf8").trim();
  await ctx.addInitScript((t) => { self.FIREBASE_APPCHECK_DEBUG_TOKEN = t; }, tok);
}
const page = await ctx.newPage();
await page.goto(URL);
const out = await page.evaluate(async ({ R, NAMES, MIN }) => {
  // Imported through Vite so bare specifiers (firebase/*) resolve to the same instances the app uses.
  const { db, ensureSignedIn, triageReport, localTriage, sanitizeTriage, assembleReport, doc, setDoc, serverTimestamp } =
    await import("/tools/seed-entry.js");
  const user = await ensureSignedIn();
  const log = [];
  for (const [i, [ago, lat, lng, text, form, tier]] of R.entries()) {
    let triage, processedBy;
    if (tier === "cloud") ({ triage, processedBy } = await triageReport(text, form));
    else { triage = sanitizeTriage(localTriage(text, form)); processedBy = "local_rules"; }
    const now = new Date(Date.now() - ago * MIN);
    const n = String(1000 + i * 37);
    const r = assembleReport({
      triage, processedBy, text, form, now,
      profile: { name: NAMES[i % NAMES.length], docType: "CC", docNumber: "99000" + n, phone: "" },
      location: lat == null ? { lat: null, lng: null, accuracy_m: null, source: "unavailable" } : { lat, lng, accuracy_m: 8 + (i % 5) * 4, source: "GPS" },
    });
    try {
      await setDoc(doc(db, "reports", r.report_id), { ...r, uid: user.uid, sync_status: "sent", received_at: serverTimestamp(), demo: true });
    } catch (e) {
      log.push(`FAILED ${e.code}: ${JSON.stringify({ code: r.emergency_code, priority: r.priority, len: r.original_text.length, id: r.report_id })}`);
      continue;
    }
    log.push(`${r.emergency_code.padEnd(18)} ${processedBy.padEnd(12)} ${text.slice(0, 50)}`);
  }
  return log;
}, { R, NAMES, MIN });
console.log(out.join("\n"));
console.log(`\n${out.length} demo reports written.`);
await browser.close();
