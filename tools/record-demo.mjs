// Records the citizen flow (airplane mode → report → result → signal returns → delivered) as a video,
// used to build the animated GIF in the README. Same setup as tools/e2e-citizen.mjs.
// Usage: npm run build && npx vite preview --port 4173, then node tools/record-demo.mjs
import { chromium } from "playwright";
import { mkdirSync, readFileSync, existsSync } from "node:fs";

const URL = process.env.APP_URL ?? "http://localhost:4173/";
const OUT = "test-results/video";
mkdirSync(OUT, { recursive: true });
const size = { width: 393, height: 740 };
const opts = { viewport: size, deviceScaleFactor: 2, isMobile: true, hasTouch: true, locale: "en-US",
  geolocation: { latitude: 4.813333, longitude: -75.696111, accuracy: 8 }, permissions: ["geolocation"] };
const browser = await chromium.launch({ channel: "chrome" });
const token = existsSync(".appcheck-debug-token") ? readFileSync(".appcheck-debug-token", "utf8").trim() : null;

// 1. onboarding off camera
const setup = await browser.newContext(opts);
if (token) await setup.addInitScript((t) => { self.FIREBASE_APPCHECK_DEBUG_TOKEN = t; }, token);
const p0 = await setup.newPage();
await p0.goto(URL);
await p0.waitForSelector("#profile");
await p0.fill("input[name=name]", "Test Citizen");
await p0.fill("input[name=docNumber]", "1234567890");
await p0.click("#next");
await p0.waitForSelector("#start");
await p0.waitForTimeout(2500);
await p0.click("#start");
await p0.waitForSelector("#txt");
const state = await setup.storageState();
await setup.close();

// 2. the recorded flow
const ctx = await browser.newContext({ ...opts, storageState: state, recordVideo: { dir: OUT, size } });
if (token) await ctx.addInitScript((t) => { self.FIREBASE_APPCHECK_DEBUG_TOKEN = t; }, token);
const page = await ctx.newPage();
const t0 = Date.now();
const mark = (label) => console.log(`${((Date.now() - t0) / 1000).toFixed(1)}s ${label}`);
await page.goto(URL);
await page.waitForSelector("#txt");
await page.waitForTimeout(1200);
await ctx.setOffline(true);
await page.evaluate(() => dispatchEvent(new Event("offline")));
mark("offline");
await page.waitForTimeout(1200);
await page.click("#txt");
await page.keyboard.type("My neighbor is trapped and I smell gas", { delay: 55 });
await page.waitForTimeout(500);
await page.click('.flag[data-k="trapped"]');
await page.waitForTimeout(700);
mark("send");
await page.click("#send");
await page.waitForSelector(".hero", { timeout: 20000 });
mark("result");
await page.waitForTimeout(4500);
await ctx.setOffline(false);
await page.evaluate(() => dispatchEvent(new Event("online")));
mark("online");
await page.waitForFunction(() => document.querySelector("#sync")?.textContent.includes("Delivered"), null, { timeout: 60000 });
mark("delivered");
await page.waitForTimeout(2500);
await ctx.close();
console.log("video:", await page.video().path());
await browser.close();
