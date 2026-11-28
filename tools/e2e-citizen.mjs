// End-to-end check of the citizen app on a phone-sized screen, going offline and back online.
// Usage: npm run build && npx vite preview --port 4173, then node tools/e2e-citizen.mjs
import { chromium } from "playwright";
import { mkdirSync, readFileSync, existsSync } from "node:fs";

const URL = process.env.APP_URL ?? "http://localhost:4173/";
const OUT = process.env.SHOTS ?? "test-results";
mkdirSync(OUT, { recursive: true });

const browser = await chromium.launch({ channel: "chrome" });
const ctx = await browser.newContext({
  viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true,
  locale: "es-CO", geolocation: { latitude: 4.813333, longitude: -75.696111, accuracy: 8 }, permissions: ["geolocation"],
});
// Registered App Check debug token (local file, never committed) so AI Logic and Firestore accept requests.
if (existsSync(".appcheck-debug-token")) {
  const tok = readFileSync(".appcheck-debug-token", "utf8").trim();
  await ctx.addInitScript((t) => { self.FIREBASE_APPCHECK_DEBUG_TOKEN = t; }, tok);
}
const page = await ctx.newPage();
const logs = [];
page.on("console", (m) => logs.push(`[${m.type()}] ${m.text()}`));
page.on("pageerror", (e) => logs.push(`[pageerror] ${e.message}`));
const check = (cond, msg) => { console.log(`${cond ? "✔" : "✖"} ${msg}`); if (!cond) process.exitCode = 1; };
const noHScroll = async (where) => check(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `no horizontal scroll (${where})`);

// 1. Onboarding (online, first time)
await page.goto(URL);
await page.waitForSelector("#profile");
await page.evaluate(() => navigator.serviceWorker.ready);
await page.fill("input[name=name]", "Test Citizen");
await page.fill("input[name=docNumber]", "1234567890");
await page.waitForTimeout(2500); // readiness checks (auth, SW)
await page.screenshot({ path: `${OUT}/1-onboarding.png`, fullPage: true });
await noHScroll("onboarding");
check(await page.locator(".checks li.done").count() >= 2, "readiness: app cached + session/location ready");
await page.click("#start");
await page.waitForSelector("#txt");

// 2. Lose signal, reload: the app must still open (service worker)
await ctx.setOffline(true);
await page.reload();
await page.waitForSelector("#txt", { timeout: 10000 });
check(true, "app opens with NO network (service worker)");
check((await page.textContent("#net")).includes("Sin señal"), "status shows 'Sin señal'");

// 3. Report offline
await page.fill("#txt", "mi vecina está atrapada, huele a gas");
await page.click('.flag[data-k="trapped"]');
await page.screenshot({ path: `${OUT}/2-report.png`, fullPage: true });
await noHScroll("report");
await page.click("#send");
await page.waitForSelector(".sev", { timeout: 20000 });
await page.screenshot({ path: `${OUT}/3-result-offline.png`, fullPage: true });
await noHScroll("result");
const code = (await page.textContent(".code")).trim();
check(code === "ROJO-ATR-GAS", `emergency code ${code}`);
check((await page.textContent(".badge")).includes("Reglas offline"), "processed by offline rules (no AI, no network)");
check((await page.locator(".steps li").first().textContent()).toLowerCase().includes("no encienda"), "first instruction: no sparks");
check((await page.textContent(".sync")).includes("Guardado en el celular"), "queued on the phone");
check((await page.textContent("#pending")).includes("1 reporte"), "pending banner: 1 reporte");

// 4. Signal returns → cloud re-triage + Firestore
await ctx.setOffline(false);
await page.evaluate(() => dispatchEvent(new Event("online")));
await page.waitForFunction(() => document.querySelector(".sync")?.textContent.includes("Entregado"), null, { timeout: 60000 })
  .then(() => check(true, "delivered to Firestore after signal returned"))
  .catch(async () => check(false, `not delivered: ${await page.textContent(".sync")}`));
await page.screenshot({ path: `${OUT}/4-result-synced.png`, fullPage: true });
const badge = await page.textContent(".badge");
console.log("badge:", badge.trim());

// 5. Online report → cloud AI (this laptop has no Gemini Nano)
await page.click("#again");
await page.fill("#txt", "hay dos personas heridas en la calle, una sangra mucho");
await page.click("#send");
await page.waitForSelector(".sev", { timeout: 45000 });
await page.screenshot({ path: `${OUT}/5-result-cloud.png`, fullPage: true });
console.log("online report:", (await page.textContent(".code")).trim(), "|", (await page.textContent(".badge")).trim());

await page.click("#tab-history");
await page.screenshot({ path: `${OUT}/6-history.png`, fullPage: true });

console.log("\n--- console (warnings/errors) ---");
logs.filter((l) => /warn|error/.test(l)).slice(0, 25).forEach((l) => console.log(l.slice(0, 300)));
await browser.close();
