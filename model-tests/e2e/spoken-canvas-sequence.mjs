// The whole user path, spoken: a fake microphone plays each request (made by the local voice helper) while
// hold-to-talk is held, then the real model's tool calls change the canvas, which is checked and measured.
//
// Needs: `npm run dev` (app + voice helper) with its output in DEV_LOG, a workstation id in WS, and Playwright
// (PLAYWRIGHT_MODULE, e.g. the index.mjs of an `npx playwright` install).
// Usage: node model-tests/e2e/spoken-canvas-sequence.mjs <provider> <model> [step,step]
// Writes per-step JSON and screenshots to OUT_DIR (default: a temp folder). Clears that workstation's canvas first.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { measure } from "./measure-canvas-in-page.mjs";
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? "playwright");
const HERE = path.dirname(fileURLToPath(import.meta.url));
const OUT = process.env.OUT_DIR ?? fs.mkdtempSync(path.join(os.tmpdir(), "synapse-e2e-"));
const DEV_LOG = process.env.DEV_LOG ?? "dev.log";
const [, , provider, model, only] = process.argv;
const WS = process.env.WS, BASE = process.env.BASE ?? "http://127.0.0.1:3000", H = { "content-type": "application/json", origin: BASE };
if (!WS || !provider || !model) throw new Error("Set WS=<workstation id> and pass <provider> <model>.");
const vis = (c) => c.elements.filter((e) => !e.hidden && e.kind !== "slide");
const formula = (c) => c.elements.find((e) => /sqrt|√/.test(e.content) && /4\s*a\s*c/.test(e.content));
const steps = (c) => c.elements.find((e) => e !== formula(c) && /step|solv/i.test(`${e.id} ${e.title}`));
const example = (c) => c.elements.find((e) => e !== formula(c) && /example/i.test(`${e.id} ${e.title}`));
const pos = (e) => e && `${e.cell.column},${e.cell.row}`;
const STEPS = [
  ["grid", "Make a three by two grid. Put the quadratic formula in the first box, an example equation in the second, and the steps to solve it in the third.",
    (p, c) => vis(c).length >= 3 && c.grid.columns === 3 && c.grid.rows === 2 && pos(formula(c)) === "1,1" && !!example(c) && !!steps(c)],
  ["swap", "Swap the formula box with the steps box.", (p, c) => pos(formula(c)) === pos(steps(p)) && pos(steps(c)) === pos(formula(p))],
  ["enlarge", "Make the example box two columns wide.", (p, c) => example(c)?.cell.columnSpan === 2],
  ["hide", "Hide the steps box.", (p, c) => !steps(c) || steps(c).hidden === true],
  ["add", "Add a new box with the discriminant, b squared minus four a c.",
    (p, c) => c.elements.some((e) => !p.elements.some((q) => q.id === e.id) && /4\s*a\s*c/.test(e.content) && !/sqrt|√/.test(e.content))],
  ["undo", "Undo that last change.", (p, c, h) => JSON.stringify(c.elements.map((e) => e.id).sort()) === JSON.stringify(h.hide.elements.map((e) => e.id).sort())],
  ["table", "Add a table of the squares of the numbers one to twenty in a new box at the bottom, below everything else.",
    (p, c) => { const t = c.elements.find((e) => /\|/.test(e.content) && /400/.test(e.content)); return !!t && c.elements.filter((e) => e !== t && !e.hidden).every((e) => e.cell.row < t.cell.row || e.cell.row + e.cell.rowSpan - 1 < t.cell.row + t.cell.rowSpan); }],
  ["scroll", "Scroll down to the squares table.", // Only the outcome counts: when the table box is already fully on screen, doing nothing is the right answer.
    (p, c, h, m) => m.tableFullyVisible],
  ["search", "Search the web for who first wrote down a general solution of quadratic equations, and put a short summary in a new box.",
    (p, c) => c.elements.some((e) => !p.elements.some((q) => q.id === e.id) && e.content.length > 40)],
];
const wavFor = (name, phrase) => {
  const out = path.join(OUT, `say-${name}.wav`);
  if (!fs.existsSync(out)) execFileSync("python3", [path.join(HERE, "speak-to-wav.py"), phrase, out]);
  const size = fs.statSync(out).size;
  return { out, ms: Math.ceil(((size - 44) / 2 / 48000) * 1000) };
};
const getCanvas = async () => (await (await fetch(`${BASE}/api/workspace/canvas?session=${WS}`, { headers: H })).json()).canvas;
await fetch(`${BASE}/api/workstations/${WS}`, { method: "PATCH", headers: H, body: JSON.stringify({ providerId: provider, model }) });
await fetch(`${BASE}/api/workspace/canvas?session=${WS}`, { method: "DELETE", headers: H });
const history = {}, results = [];
let prev = await getCanvas();
for (const [name, phrase, check] of STEPS.filter(([n]) => !only || only.split(",").includes(n))) {
  const { out, ms } = wavFor(name, phrase);
  const b = await chromium.launch({ args: ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream", `--use-file-for-fake-audio-capture=${out}%noloop`] });
  const p = await b.newPage({ colorScheme: "dark", viewport: { width: 1280, height: 800 } });
  const errors = [];
  p.on("pageerror", (e) => errors.push(String(e).slice(0, 200)));
  p.on("console", (m) => { if (m.type() === "error") errors.push(m.text().slice(0, 200)); });
  const t0 = Date.now();
  const logStart = fs.statSync(DEV_LOG).size;
  let m = {}, heard = "", reply = "", failure = "";
  try {
    await p.goto(BASE, { waitUntil: "networkidle" });
    await p.getByRole("button", { name: /Voice mode/ }).click();
    const talk = p.locator("[data-voice-talk]");
    await talk.waitFor({ state: "visible", timeout: 20000 });
    await p.waitForFunction(() => !document.querySelector("[data-voice-talk]")?.hasAttribute("disabled"), null, { timeout: 20000 });
    await p.waitForTimeout(1500);
    const box = await talk.boundingBox();
    await p.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await p.mouse.down();
    await p.waitForTimeout(ms - 1000);
    await p.mouse.up();
    await p.waitForTimeout(2500);
    await p.waitForFunction(() => !document.querySelector("[data-testid=voice-activity]") && !/Speaking/.test(document.querySelector("[aria-live=polite].sr-only")?.textContent ?? ""), null, { timeout: 150000, polling: 500 });
    await p.waitForTimeout(1200);
    m = await p.evaluate(measure);
    Object.assign(m, await p.evaluate(() => {
      const board = document.querySelector("[data-canvas-board]");
      const t = [...document.querySelectorAll("[data-canvas-element]")].find((el) => el.querySelector("table") && /400/.test(el.textContent));
      const tb = t?.getBoundingClientRect(), bb = board?.getBoundingClientRect();
      // A box taller than the board can't fit: the board then shows its top.
      const tallerThanBoard = !!(tb && bb && tb.height > bb.height);
      return { boardScrollTop: board?.scrollTop ?? 0, tableFullyVisible: !!(tb && bb && (tallerThanBoard ? Math.abs(tb.top - bb.top) <= 1 : tb.top >= bb.top - 1 && tb.bottom <= bb.bottom + 1)) };
    }));
    heard = await p.evaluate(() => document.querySelector("[aria-label=Reply] p.text-muted-foreground, [data-testid=voice-activity]")?.textContent ?? "");
    reply = await p.evaluate(() => document.querySelector("[data-testid=reply-words] > p:not(.sr-only)")?.textContent?.slice(0, 160) ?? "");
    await p.screenshot({ path: path.join(OUT, `seq-${provider}-${model}-${name}.png`) });
  } catch (error) { failure = String(error).slice(0, 200); }
  await b.close();
  m.toolsThisTurn = [...fs.readFileSync(DEV_LOG, "utf-8").slice(logStart).matchAll(/canvas changed \{ toolName: '(\w+)'/g)].map((x) => x[1]);
  const cur = await getCanvas();
  history[name] = cur;
  let passed = false;
  try { passed = !failure && Boolean(check(prev, cur, history, m)); } catch (e) { failure ||= String(e); }
  const row = { step: name, passed, tools: m.toolsThisTurn, seconds: Math.round((Date.now() - t0) / 1000), boxes: vis(cur).length, overlaps: m.overlaps?.length ?? null, overflowing: m.boxes?.filter((x) => x.overflow).map((x) => x.id) ?? [], heard: heard.slice(0, 90), reply, errors: errors.slice(0, 3), failure,
    // Each box after the step, so a failed check can be read without the screenshots.
    layout: cur.elements.map((e) => `${e.id}@${e.cell.column},${e.cell.row}${e.cell.columnSpan > 1 ? `x${e.cell.columnSpan}` : ""}${e.hidden ? " hidden" : ""}`) };
  results.push(row);
  console.log(JSON.stringify(row));
  prev = cur;
}
fs.writeFileSync(path.join(OUT, `seq-${provider}-${model}.json`), JSON.stringify({ provider, model, results, final: prev }, null, 1));
console.log(`SUMMARY ${provider}/${model}: ${results.filter((r) => r.passed).length}/${results.length} passed`);
