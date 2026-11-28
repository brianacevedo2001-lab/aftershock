// Opens the installed Google Chrome with Gemini Nano flags in a dedicated test profile
// and reports LanguageModel availability. Usage: node tools/nano-check.mjs [--download]
import { chromium } from "playwright";

const ctx = await chromium.launchPersistentContext(".chrome-test-profile", {
  channel: "chrome",
  headless: false,
  args: [
    "--enable-features=OptimizationGuideOnDeviceModel:BypassPerfRequirement/true,PromptAPIForGeminiNano,PromptAPIForGeminiNanoMultimodalInput",
  ],
});
const page = ctx.pages()[0] ?? (await ctx.newPage());
await page.goto("https://example.com");
const info = await page.evaluate(async () => {
  if (!("LanguageModel" in self)) return { api: false };
  return { api: true, availability: await LanguageModel.availability() };
});
console.log("version:", ctx.browser()?.version?.() ?? "chrome", JSON.stringify(info));

if (process.argv.includes("--download") && info.availability && info.availability !== "unavailable") {
  // create() needs a user gesture: trigger it from a real click.
  await page.evaluate(() => {
    const b = document.createElement("button");
    b.id = "dl"; b.textContent = "download";
    b.onclick = async () => {
      window.__p = 0;
      try {
        const s = await LanguageModel.create({
          monitor(m) { m.addEventListener("downloadprogress", (e) => (window.__p = e.loaded)); },
        });
        window.__ok = await s.prompt("Reply with the single word: ready");
      } catch (e) { window.__ok = "ERROR " + e.message; }
    };
    document.body.append(b);
  });
  await page.click("#dl");
  for (let i = 0; i < 360; i++) {
    const r = await page.evaluate(() => ({ p: window.__p, ok: window.__ok }));
    if (i % 6 === 0) console.log(`progress ${Math.round((r.p ?? 0) * 100)}%`);
    if (r.ok) { console.log("result:", r.ok); break; }
    await page.waitForTimeout(5000);
  }
}
await ctx.close();
