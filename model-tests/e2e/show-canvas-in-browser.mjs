// Shows a canvas in the real app, with no model: loads it (PUT /api/workspace/canvas), opens voice mode in both themes,
// runs a few clicks, and saves screenshots plus the page's own measurement (widget errors, broken media, state).
//
// Needs `npm run dev`, a test workstation id in WS (only this browser treats it as active), and Playwright (PLAYWRIGHT_MODULE).
// Usage: node model-tests/e2e/show-canvas-in-browser.mjs <canvas.json> [steps.json]
//   steps.json: [{"click": "Push 4"}, {"tab": "Cost"}, {"clickIn": "stack_demo", "text": "Pop"}, {"wait": 500}, {"shot": "after-push"}]
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { treatAsActiveWorkstation } from "./treat-as-active-workstation.mjs";
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? "playwright");
const BASE = process.env.BASE ?? "http://127.0.0.1:3000", WS = process.env.WS, H = { "content-type": "application/json", origin: BASE };
const OUT = process.env.OUT_DIR ?? fs.mkdtempSync(path.join(os.tmpdir(), "synapse-canvas-"));
const [, , canvasFile, stepsFile] = process.argv;
if (!WS || !canvasFile) throw new Error("Set WS=<workstation id> and pass <canvas.json>.");
const canvas = JSON.parse(fs.readFileSync(canvasFile, "utf-8"));
const steps = stepsFile ? JSON.parse(fs.readFileSync(stepsFile, "utf-8")) : [];
const name = path.basename(canvasFile, ".json");

const browser = await chromium.launch();
for (const theme of ["dark", "light"]) {
  const put = await fetch(`${BASE}/api/workspace/canvas?session=${WS}`, { method: "PUT", headers: H, body: JSON.stringify({ canvas }) });
  const kept = (await put.json()).canvas?.elements?.length;
  const page = await browser.newPage({ colorScheme: theme, viewport: { width: 1280, height: 800 } });
  await treatAsActiveWorkstation(page, WS, BASE);
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e).slice(0, 300)));
  const timeline = [];
  const started = Date.now();
  page.on("console", (m) => { if (/\[WidgetControl\]|first audio|\[WidgetEvent\]/.test(m.text())) timeline.push(`${Date.now() - started}ms ${m.text().slice(0, 160)}`); });
  // 409: the page viewer asks for the test page, which the server refuses because the test workstation is only active in this browser.
  page.on("console", (m) => { if (m.type() === "error" && !/status of 409/.test(m.text())) errors.push(m.text().slice(0, 300)); });
  // A step list may script the tutor: the test page answers each turn itself with these events (no model is called),
  // and the prompts it was sent are printed, so learner clicks and timed controls can be checked without a provider.
  const prompts = [];
  const reply = steps.find((step) => step.reply)?.reply;
  if (reply) {
    await page.route("**/api/conversation/stream", async (route) => {
      prompts.push(JSON.parse(route.request().postData() ?? "{}").prompt?.split("\n\n[Current browser measurement]")[0]);
      const body = reply.map(([event, data]) => `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`).join("");
      await route.fulfill({ status: 200, headers: { "content-type": "text/event-stream" }, body });
    });
  }
  await page.goto(BASE, { waitUntil: "networkidle" });
  await page.getByRole("button", { name: /Voice mode/ }).click();
  await page.locator("[data-canvas-board]").waitFor({ timeout: 20000 });
  await page.waitForTimeout(2500);
  const shot = async (label) => page.screenshot({ path: path.join(OUT, `${name}-${theme}-${label}.png`) });
  await shot("start");
  for (const step of steps) {
    if (step.click) await page.getByRole("button", { name: step.click, exact: true }).first().click();
    if (step.tab) await page.getByRole("tab", { name: step.tab, exact: true }).first().click();
    if (step.clickIn) await page.frameLocator(`[data-canvas-element="${step.clickIn}"] iframe`).getByText(step.text, { exact: true }).first().click();
    if (step.wait) await page.waitForTimeout(step.wait);
    if (step.shot) await shot(step.shot);
    if (step.read) console.log(JSON.stringify({ theme, [step.read]: await page.locator(step.read).first().innerText().catch(() => null) }));
  }
  const problems = await page.evaluate(() => [...document.querySelectorAll("[data-widget-error], [data-media-error]")].map((n) => n.getAttribute("data-widget-error") ?? n.getAttribute("data-media-error")));
  console.log(JSON.stringify({ theme, sent: canvas.elements.length, kept, problems, ...(reply ? { prompts, timeline } : {}), pageErrors: errors.slice(0, 5) }));
  await page.close();
}
await browser.close();
console.log(`Screenshots in ${OUT}`);
