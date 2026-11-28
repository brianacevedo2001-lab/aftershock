// Records the command center (loading screen → live map → charts → board with stopwatches) for the README GIF.
// Needs a responder account in .e2e-responder.json (git-ignored) and the Vite dev server on :5173.
import { chromium } from "playwright";
import { mkdirSync, readFileSync, existsSync } from "node:fs";

const URL = process.env.APP_URL ?? "http://localhost:5173/command.html";
const OUT = "test-results/video-cmd";
mkdirSync(OUT, { recursive: true });
const size = { width: 1440, height: 900 };
const cred = JSON.parse(readFileSync(".e2e-responder.json", "utf8"));
const token = existsSync(".appcheck-debug-token") ? readFileSync(".appcheck-debug-token", "utf8").trim() : null;
const browser = await chromium.launch({ channel: "chrome" });

// 1. sign in off camera (the session persists in IndexedDB)
const setup = await browser.newContext({ viewport: size, locale: "en-US" });
if (token) await setup.addInitScript((t) => { self.FIREBASE_APPCHECK_DEBUG_TOKEN = t; }, token);
const p0 = await setup.newPage();
await p0.goto(URL);
await p0.waitForSelector("#login-form", { state: "visible" });
await p0.fill("input[name=email]", cred.email);
await p0.fill("input[name=password]", cred.password);
await p0.click("#login-btn");
await p0.waitForSelector("#dash:not([hidden])", { timeout: 30000 });
const state = await setup.storageState({ indexedDB: true });
await setup.close();

// 2. the recorded visit: real loading steps, map flies to the cases, then the board
const ctx = await browser.newContext({ viewport: size, locale: "en-US", storageState: state, recordVideo: { dir: OUT, size } });
if (token) await ctx.addInitScript((t) => { self.FIREBASE_APPCHECK_DEBUG_TOKEN = t; }, token);
await ctx.addInitScript(() => { try { localStorage.setItem("aftershock.lang", "en"); localStorage.setItem("aftershock.view", "board"); } catch {} });
const page = await ctx.newPage();
const t0 = Date.now();
const mark = (l) => console.log(`${((Date.now() - t0) / 1000).toFixed(1)}s ${l}`);
await page.goto(URL);
await page.waitForSelector("#dash.revealed", { timeout: 40000 });
mark("revealed");
await page.waitForTimeout(4500); // map flies to the cases, KPIs count up, charts draw
await page.mouse.move(820, 560);
await page.locator("#board").scrollIntoViewIfNeeded();
await page.evaluate(() => scrollBy({ top: -60, behavior: "smooth" }));
mark("board");
await page.waitForTimeout(2500);
const red = page.locator(".bcol[data-col=dispatched] .bcard").first();
await red.click({ position: { x: 60, y: 20 } });
mark("card open");
await page.waitForTimeout(4000); // stopwatches tick second by second
await ctx.close();
console.log("video:", await page.video().path());
await browser.close();
