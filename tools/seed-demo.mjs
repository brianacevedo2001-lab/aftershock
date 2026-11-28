// Seed fictitious demo reports for the August 10, 2026 earthquake in Pereira, so the command center map,
// grouping, board, stopwatches and AI brief can be shown in the demo video.
// Every report goes through the REAL triage path the citizen app uses: some via cloud Gemini (triageReport),
// the rest via the offline rule tier (localTriage). They are written like a citizen would (anonymous session,
// same Security Rules) and tagged demo: true. Then, if .e2e-responder.json exists, a responder moves some cases
// through the stages (status + stage_times), exactly like the command center does.
// Usage: npx vite --port 5173 (dev server), then node tools/seed-demo.mjs
import { chromium } from "playwright";
import { readFileSync, existsSync } from "node:fs";

const URL = process.env.APP_URL ?? "http://localhost:5173/";
const MIN = 60_000;

// [minutes ago, lat, lng, text, guided form, tier, stages]  — names, texts and IDs are fictitious.
// stages: minutes ago each later stage was reached, e.g. { acknowledged: 30, dispatched: 22 }.
const R = [
  // 15-floor residential building partly collapsed in Álamos: 4 reports of the same incident → 1 case
  [26, 4.80402, -75.68003, "Se cayó parte de un edificio de 15 pisos en Álamos, el piso 12 quedó aplastado, hay gente atrapada", { trapped: true, collapse: true, people: 6 }, "cloud", { acknowledged: 21, dispatched: 14 }],
  [24, 4.80421, -75.68031, "edificio colapsado en Álamos, escucho personas pidiendo ayuda debajo de los escombros", { trapped: true, collapse: true, people: 3 }, "rules", { acknowledged: 21, dispatched: 14 }],
  [19, 4.80388, -75.67990, "mi mamá vive en el piso 11 del edificio de Álamos y no contesta, está atrapada", { trapped: true, people: 1 }, "rules", { acknowledged: 17, dispatched: 14 }],
  [9, 4.80410, -75.68012, "Building collapsed in Álamos, at least two people trapped on the upper floors", { trapped: true, collapse: true, people: 2 }, "cloud"],
  // Gas leak in Boston: 3 reports
  [7, 4.80811, -75.68312, "huele muchísimo a gas en toda la cuadra, la tubería se rompió con el temblor", { gas: true }, "rules"],
  [6, 4.80830, -75.68290, "fuga de gas en Boston, hay una señora mayor que no puede salir de la casa", { gas: true, trapped: true, people: 1 }, "cloud"],
  [4, 4.80795, -75.68330, "olor fuerte a gas cerca del parque de Boston", { gas: true }, "rules"],
  // Fire in Cuba: 2 reports, team on the way
  [34, 4.78903, -75.72801, "se está quemando una casa en Cuba, salió humo negro después del temblor", { fire: true }, "cloud", { acknowledged: 31, dispatched: 25 }],
  [30, 4.78921, -75.72780, "incendio en una vivienda, los vecinos están sacando a los niños", { fire: true, people: 4 }, "rules", { acknowledged: 29, dispatched: 25 }],
  // Injured / medical, scattered
  [3, 4.81431, -75.69462, "un señor se cayó de la escalera con el temblor y no responde", { unconscious: true, people: 1 }, "cloud"],
  [12, 4.81802, -75.68805, "dos personas heridas por vidrios en la calle, una sangra mucho del brazo", { injured: true, people: 2 }, "cloud", { acknowledged: 8 }],
  [16, 4.80203, -75.66012, "Villa Santana: se cayó un muro sobre una moto, el conductor está herido", { injured: true, collapse: true, people: 1 }, "rules", { acknowledged: 11 }],
  [5, 4.79402, -75.73803, "mi papá tiene dolor en el pecho desde el temblor y le cuesta respirar", { people: 1 }, "cloud"],
  [48, 4.82803, -75.72004, "en el parque industrial hay tres trabajadores con golpes leves", { injured: true, people: 3 }, "rules", { acknowledged: 44, dispatched: 38, resolved: 15 }],
  // Flooding / electrical
  [40, 4.79604, -75.71503, "se rompió un tubo matriz en El Jardín, el agua está entrando a las casas", { flooding: true }, "rules", { acknowledged: 35, dispatched: 20 }],
  [11, 4.80002, -75.69004, "cables de luz caídos en la calle en Pinares, echando chispas", {}, "cloud"],
  // Cracks / minor damage
  [52, 4.81103, -75.70002, "grietas grandes en las paredes de mi casa, salimos todos a la calle", {}, "rules", { acknowledged: 46, resolved: 30 }],
  [14, 4.82502, -75.73503, "se cayeron tejas en Corales, nadie herido pero la casa quedó sin techo", {}, "rules"],
  // Safe reports
  [44, 4.81904, -75.69503, "estamos bien, toda la familia salió a la calle sin heridas", { safe: true, people: 5 }, "rules", { acknowledged: 40, resolved: 39 }],
  [20, 4.80705, -75.70504, "We are safe, only some broken windows", { safe: true, people: 3 }, "cloud", { acknowledged: 18, resolved: 17 }],
  // One without GPS (phone denied location)
  [8, null, null, "estoy atrapada en un ascensor en un edificio de oficinas del centro, no hay luz", { trapped: true, people: 1 }, "rules"],
];
const NAMES = ["Laura Gómez", "Andrés Ríos", "Marta Salazar", "Jorge Cárdenas", "Paula Mejía", "Diego Arango", "Sofía Ramírez",
  "Camilo Ospina", "Valentina López", "Felipe Castaño", "Natalia Herrera", "Julián Cardona"];
const responder = existsSync(".e2e-responder.json") ? JSON.parse(readFileSync(".e2e-responder.json", "utf8")) : null;

const browser = await chromium.launch({ channel: "chrome" });
const ctx = await browser.newContext();
if (existsSync(".appcheck-debug-token")) {
  const tok = readFileSync(".appcheck-debug-token", "utf8").trim();
  await ctx.addInitScript((t) => { self.FIREBASE_APPCHECK_DEBUG_TOKEN = t; }, tok);
}
const page = await ctx.newPage();
await page.goto(URL);
const out = await page.evaluate(async ({ R, NAMES, MIN, responder }) => {
  // Imported through Vite so bare specifiers (firebase/*) resolve to the same instances the app uses.
  const m = await import("/tools/seed-entry.js");
  const user = await m.ensureSignedIn();
  const log = [];
  const written = [];
  for (const [i, [ago, lat, lng, text, form, tier, stages]] of R.entries()) {
    let triage, processedBy;
    if (tier === "cloud") ({ triage, processedBy } = await m.triageReport(text, form));
    else { triage = m.sanitizeTriage(m.localTriage(text, form)); processedBy = "local_rules"; }
    const now = new Date(Date.now() - ago * MIN);
    const r = m.assembleReport({
      triage, processedBy, text, form, now,
      profile: { name: NAMES[i % NAMES.length], docType: "CC", docNumber: "99000" + (1000 + i * 37), phone: "" },
      location: lat == null ? { lat: null, lng: null, accuracy_m: null, source: "unavailable" } : { lat, lng, accuracy_m: 8 + (i % 5) * 4, source: "GPS" },
    });
    try {
      await m.setDoc(m.doc(m.db, "reports", r.report_id), { ...r, uid: user.uid, sync_status: "sent", received_at: m.serverTimestamp(), demo: true });
      written.push([r.report_id, stages]);
      log.push(`${r.emergency_code.padEnd(18)} ${processedBy.padEnd(12)} ${text.slice(0, 50)}`);
    } catch (e) {
      log.push(`FAILED ${e.code}: ${r.report_id}`);
    }
  }
  // A responder moves some cases through the stages, like the command center does.
  if (responder) {
    await m.signInWithEmailAndPassword(m.auth, responder.email, responder.password);
    const batch = m.writeBatch(m.db);
    let n = 0;
    for (const [id, stages] of written) {
      if (!stages) continue;
      const order = ["acknowledged", "dispatched", "resolved"].filter((s) => stages[s] != null);
      const last = order.at(-1);
      const stage_times = Object.fromEntries(order.map((s) => [s, m.Timestamp.fromMillis(Date.now() - stages[s] * MIN)]));
      batch.update(m.doc(m.db, "reports", id), { status: last, stage_times, assigned_to: responder.email, updated_at: stage_times[last] });
      n++;
    }
    await batch.commit();
    log.push(`responder moved ${n} reports through the stages`);
    await m.signOut(m.auth);
  }
  return log;
}, { R, NAMES, MIN, responder });
console.log(out.join("\n"));
await browser.close();
