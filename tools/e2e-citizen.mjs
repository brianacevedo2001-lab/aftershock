// End-to-end check of the citizen app on a phone-sized screen, going offline and back online.
// Usage: npm run build && npx vite preview --port 4173, then node tools/e2e-citizen.mjs
// VIEWPORT=393x740 (default, Redmi Note 11 visible area in Chrome) or e.g. VIEWPORT=360x640.
import { chromium } from "playwright";
import { mkdirSync, readFileSync, existsSync } from "node:fs";

const URL = process.env.APP_URL ?? "http://localhost:4173/";
const OUT = process.env.SHOTS ?? "test-results";
const [W, H] = (process.env.VIEWPORT ?? "393x740").split("x").map(Number);
mkdirSync(OUT, { recursive: true });

const browser = await chromium.launch({ channel: "chrome" });
const ctx = await browser.newContext({
  viewport: { width: W, height: H }, deviceScaleFactor: 2, isMobile: true, hasTouch: true,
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
const settle = () => page.waitForTimeout(900); // let entrance animations finish before measuring
const shot = async (name) => { await settle(); await page.screenshot({ path: `${OUT}/${W}x${H}-${name}.png` }); };
// "No scroll": the page never scrolls sideways and the screen content fits inside <main> without scrolling.
const fits = async (where) => {
  const m = await page.evaluate(() => {
    const v = document.querySelector("#view");
    // Also catch cards squeezed by flexbox: their content would be clipped even with no scrollbar.
    const clipped = [...document.querySelectorAll(".screen > *")].filter((el) => {
      const box = el.getBoundingClientRect();
      return [...el.children].some((c) => {
        if (getComputedStyle(c).position === "absolute") return false; // decorative layers may overflow on purpose
        const r = c.getBoundingClientRect();
        return r.height > 0 && (r.bottom > box.bottom + 1 || r.top < box.top - 1);
      });
    }).map((el) => el.className.split(" ")[0]);
    return { h: document.documentElement.scrollWidth <= innerWidth, v: v.scrollHeight - v.clientHeight, clipped };
  });
  check(m.h && m.v <= 1 && !m.clipped.length, `${where}: fits the screen (overflow ${m.v}px${m.clipped.length ? `, clipped: ${m.clipped}` : ""})`);
};

// 1. Onboarding: two steps
await page.goto(URL);
await page.waitForSelector("#profile");
await page.evaluate(() => navigator.serviceWorker.ready);
await shot("1a-onboarding");
await fits("onboarding step 1");
await page.fill("input[name=name]", "Test Citizen");
await page.fill("input[name=docNumber]", "1234567890");
await page.click("#next");
await page.waitForSelector("#checks li");
await page.waitForTimeout(2500); // readiness checks (auth, SW)
await shot("1b-readiness");
await fits("onboarding step 2");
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
await shot("2-report");
await fits("report");
await page.click("#send");
await page.waitForSelector(".orb", { timeout: 5000 });
await page.waitForTimeout(500);
await page.screenshot({ path: `${OUT}/${W}x${H}-3-analyzing.png` });
await page.waitForSelector(".hero", { timeout: 20000 });
console.log("read-aloud:", await page.evaluate(() => ({ supported: "speechSynthesis" in self, speaking: speechSynthesis.speaking || speechSynthesis.pending, button: document.querySelector("#speak")?.getAttribute("aria-pressed") })));
await shot("4-result-offline");
await fits("result");
const code = (await page.textContent(".hero-code")).trim();
check(code === "ROJO-ATR-GAS", `emergency code ${code}`);
check((await page.textContent("#src")).includes("Reglas offline"), "processed by offline rules (no AI, no network)");
check((await page.locator(".todo-list li").first().textContent()).toLowerCase().includes("no encienda"), "first instruction: no sparks");
check((await page.textContent("#sync")).includes("Guardado en el celular"), "queued on the phone");
check((await page.getAttribute("#pending", "title")).includes("1 reporte"), "pending chip: 1 reporte");

// 4. Signal returns → cloud re-triage + Firestore
await ctx.setOffline(false);
await page.evaluate(() => dispatchEvent(new Event("online")));
await page.waitForFunction(() => document.querySelector("#sync")?.textContent.includes("Entregado"), null, { timeout: 60000 })
  .then(() => check(true, "delivered to Firestore after signal returned"))
  .catch(async () => check(false, `not delivered: ${await page.textContent("#sync")}`));
await shot("5-result-synced");
console.log("source:", (await page.textContent("#src")).trim(), "| cloud re-checked:", Boolean(await page.getAttribute("#src", "data-cloud")) || (await page.innerHTML("#src")).split("<svg").length > 2);

// 5. Online report → cloud AI (this laptop has no Gemini Nano)
await page.click("#again");
await page.waitForSelector("#txt");
await page.fill("#txt", "hay dos personas heridas en la calle, una sangra mucho");
await page.click("#send");
await page.waitForSelector(".hero", { timeout: 45000 });
await shot("6-result-cloud");
await fits("result (cloud)");
console.log("online report:", (await page.textContent(".hero-code")).trim(), "|", (await page.textContent("#src")).trim());

await page.click("#tab-history");
await shot("7-history");

console.log("\n--- console (warnings/errors) ---");
logs.filter((l) => /warn|error/.test(l) && !/text session|requestStorageAccess|ERR_INTERNET_DISCONNECTED/.test(l)).slice(0, 25).forEach((l) => console.log(l.slice(0, 300)));
await browser.close();
