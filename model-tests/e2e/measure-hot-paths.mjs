// Measures the app's own hot paths against the layer 5 targets (phase 6 chunk 2, decision 1). No model is called: the
// tutor's turns are scripted, as in show-canvas-in-browser.mjs. OCR page switching is measured by
// model-tests/lib/documents/ocr-page-switch-timing.test.ts, which drives the real OCR worker.
//
// Needs an app on BASE that nobody else is using (an eval server), WS = a test workstation id; optional:
//   DEV_LOG = that server's output, for tool dispatch times from real runs ([ToolExecute] done lines);
//   LESSON=1 with DEV_LOG: first runs one real tutor turn (the default model, haiku) by pressing a board button, so a
//            production server, where the eval's test hook is off, logs real tool calls; only that turn's are read.
//            Speech goes through the voice helper as in the spoken eval (HELPER_ORIGIN = the origin it was started for);
//   DOC_WS  = a workstation with a document that is the server's active one, for cached slide navigation.
// Usage: BASE=http://127.0.0.1:3917 WS=ws-… [DEV_LOG=… [LESSON=1]] [DOC_WS=ws-…] node model-tests/e2e/measure-hot-paths.mjs
// Prints one JSON line per measurement and a table; exits 1 when a measured path misses its target.
import fs from "node:fs";
import { chromium } from "playwright";
import { shareVoiceHelper } from "./share-voice-helper.mjs";
import { treatAsActiveWorkstation } from "./treat-as-active-workstation.mjs";

const BASE = process.env.BASE ?? "http://127.0.0.1:3000", WS = process.env.WS, DEV_LOG = process.env.DEV_LOG, DOC_WS = process.env.DOC_WS;
const H = { "content-type": "application/json", origin: BASE };
const ROUNDS = Number(process.env.ROUNDS ?? 6), LESSON = process.env.LESSON === "1";
if (!WS) throw new Error("Set WS=<test workstation id>.");

const median = (xs) => { const s = [...xs].sort((a, b) => a - b); return s.length ? s[Math.floor((s.length - 1) / 2)] : null; };
const p95 = (xs) => { const s = [...xs].sort((a, b) => a - b); return s.length ? s[Math.min(s.length - 1, Math.ceil(s.length * 0.95) - 1)] : null; };
const rows = [];
const record = (path, target, values, meets, note = "") => {
  const row = { path, target, n: values.length, median: median(values), p95: p95(values), meets: values.length ? meets(values) : null, note };
  rows.push(row);
  console.log(JSON.stringify(row));
};

// Tools that wait on purpose (for the voice, the browser's measurement, a page render or a web search): their time is
// not dispatch, so they are listed apart.
const WAITING_TOOLS = new Set(["keep_teaching", "inspect_scene", "measure_scene", "perceive_page", "find_images", "find_videos", "search_web", "end_session"]);

/** Tool dispatch from real runs: every `[ToolExecute] done` line in the server's output. */
export function readToolDispatch(log) {
  const byTool = new Map();
  for (const m of log.replace(/\x1b\[[0-9;]*m/g, "").matchAll(/\[ToolExecute\] done \{([^}]*)\}/g)) {
    // dispatchMs: when the screen command went out, before any wait for the browser's measurement; older lines lack it.
    const tool = /tool: '([^']+)'/.exec(m[1])?.[1], ms = Number((/dispatchMs: ([\d.]+)/.exec(m[1]) ?? /durationMs: ([\d.]+)/.exec(m[1]))?.[1]);
    const boxes = Number(/boxes: (\d+)/.exec(m[1])?.[1] ?? NaN);
    if (!tool || !Number.isFinite(ms)) continue;
    const key = tool === "put_elements" && Number.isFinite(boxes) ? (boxes >= 10 ? "put_elements (10+ boxes)" : "put_elements (1-9 boxes)") : tool;
    byTool.set(key, [...(byTool.get(key) ?? []), ms]);
  }
  return byTool;
}

if (LESSON && !DEV_LOG) throw new Error("LESSON=1 needs DEV_LOG, the server's output, to read the turn's tool calls.");
const logStart = DEV_LOG ? fs.statSync(DEV_LOG).size : 0;
const readLogSinceStart = () => { const all = fs.readFileSync(DEV_LOG); return all.subarray(LESSON ? logStart : 0).toString("utf-8"); };

const box = (id, column, row, content) => ({ id, kind: "text", title: "", content, cell: { column, row, columnSpan: 1, rowSpan: 1 } });
// The learner's button: pressing it starts a turn (tell_tutor), which the scripted tutor answers with a new board.
const goBox = { id: "go", kind: "ui", title: "", content: "", cell: { column: 1, row: 5, columnSpan: 5, rowSpan: 1 },
  data: { root: "b", elements: { b: { type: "Button", props: { label: "Next board" }, on: { press: { action: "tell_tutor", params: { message: "next board" } } }, children: [] } } } };
const boardOf = (n, round) => ({ grid: { columns: 5, rows: 5 }, elements: [...Array.from({ length: n }, (_, i) => box(`b${i}`, (i % 5) + 1, Math.floor(i / 5) + 1, `Box ${i + 1}, round ${round}: a stack keeps the last item on top.`)), goBox] });

const browser = await chromium.launch();
try {
  // One real tutor turn, for tool dispatch on this server: a board button starts it, as a learner's press would.
  if (LESSON) {
    const lessonBox = { ...goBox, id: "lesson", cell: { column: 1, row: 1, columnSpan: 5, rowSpan: 1 },
      data: { root: "b", elements: { b: { type: "Button", props: { label: "Start lesson" }, on: { press: { action: "tell_tutor", params: { message: "Show me how a stack works with plates, as scenes you play while you talk, then point at the top plate." } } }, children: [] } } } };
    await fetch(`${BASE}/api/workspace/canvas?session=${WS}`, { method: "PUT", headers: H, body: JSON.stringify({ canvas: { grid: { columns: 5, rows: 5 }, elements: [lessonBox] } }) });
    const lesson = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    await shareVoiceHelper(lesson, BASE);
    await treatAsActiveWorkstation(lesson, WS, BASE);
    await lesson.goto(BASE, { waitUntil: "networkidle" });
    await lesson.getByRole("button", { name: /Voice mode|Resume voice/ }).click();
    await lesson.getByRole("button", { name: "Start lesson", exact: true }).waitFor({ timeout: 20000 });
    await lesson.waitForTimeout(5200);
    await lesson.getByRole("button", { name: "Start lesson", exact: true }).click();
    // The turn is over when its tools have stopped for 30 s (it speaks between them), or after 4 minutes.
    const count = () => (readLogSinceStart().match(/\[ToolExecute\] done/g) ?? []).length;
    let seen = 0, quietSince = Date.now();
    for (const end = Date.now() + 240_000; Date.now() < end; await lesson.waitForTimeout(1000)) {
      const now = count();
      if (now !== seen) { seen = now; quietSince = Date.now(); }
      if (seen && Date.now() - quietSince > 30_000) break;
    }
    if (!seen) console.log(JSON.stringify({ path: "tool dispatch", note: "the lesson turn called no tools in 4 minutes" }));
    await lesson.close();
  }
  if (DEV_LOG) {
    const byTool = readToolDispatch(readLogSinceStart());
    if (!byTool.size) console.log(JSON.stringify({ path: "tool dispatch", note: `no [ToolExecute] lines in ${DEV_LOG}: run a lesson on this server first, or set LESSON=1` }));
    const dispatch = [...byTool].filter(([tool]) => !WAITING_TOOLS.has(tool));
    for (const [tool, ms] of dispatch) record(`tool dispatch: ${tool}`, "< 20 ms", ms, (v) => p95(v) < 20);
    for (const [tool, ms] of byTool) if (WAITING_TOOLS.has(tool)) console.log(JSON.stringify({ path: `waits (not dispatch): ${tool}`, n: ms.length, median: median(ms) }));
  }

  // Board update to painted frame (target under 50 ms), for one box and for twenty.
  await fetch(`${BASE}/api/workspace/canvas?session=${WS}`, { method: "PUT", headers: H, body: JSON.stringify({ canvas: boardOf(1, 0) }) });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  await treatAsActiveWorkstation(page, WS, BASE);
  const painted = [];
  page.on("console", (m) => { const hit = /\[WorkspaceCanvas\] painted/.test(m.text()); if (hit) m.args()[1]?.jsonValue().then((v) => painted.push(v)).catch(() => {}); });
  let nextBoard = null;
  await page.route("**/api/conversation/stream", async (route) => {
    const body = [["tool", { type: "set_canvas", canvas: nextBoard }], ["done", { sessionId: "measure-hot-paths" }]]
      .map(([event, data]) => `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`).join("");
    await route.fulfill({ status: 200, headers: { "content-type": "text/event-stream" }, body });
  });
  await page.goto(BASE, { waitUntil: "networkidle" });
  await page.getByRole("button", { name: /Voice mode|Resume voice/ }).click();
  await page.locator("[data-canvas-board]").waitFor({ timeout: 20000 });
  for (const size of [1, 20]) {
    const ms = [];
    for (let round = 1; round <= ROUNDS; round++) {
      nextBoard = boardOf(size, round);
      const before = painted.length;
      // tell_tutor sends at most one turn every 5 s.
      await page.waitForTimeout(5200);
      await page.getByRole("button", { name: "Next board", exact: true }).click();
      await page.getByText(`Box ${size}, round ${round}:`, { exact: false }).first().waitFor({ timeout: 15000 });
      for (let i = 0; i < 20 && painted.length === before; i++) await page.waitForTimeout(100);
      const hit = painted.slice(before).find((p) => p.boxes === size + 1);
      if (hit) ms.push(hit.ms);
    }
    record(`board update to paint: ${size} box${size > 1 ? "es" : ""}`, "< 50 ms", ms, (v) => p95(v) < 50);
  }

  // Frame rate while a scene widget animates (target 60 FPS): frames counted in the page and in the widget for 3 s.
  const anim = { id: "ball", kind: "widget", title: "", cell: { column: 1, row: 1, columnSpan: 5, rowSpan: 4 },
    content: "<div style='height:240px;position:relative'><div id=b style='position:absolute;width:40px;height:40px;border-radius:50%;background:#4a8'></div></div><script>const b=document.getElementById('b');let t=0;(function f(){t+=1;b.style.left=(150+120*Math.sin(t/20))+'px';b.style.top=(100+80*Math.cos(t/15))+'px';requestAnimationFrame(f);})();</script>" };
  nextBoard = { grid: { columns: 5, rows: 5 }, elements: [anim, goBox] };
  await page.waitForTimeout(5200);
  await page.getByRole("button", { name: "Next board", exact: true }).click();
  await page.locator('[data-canvas-element="ball"] iframe').waitFor({ timeout: 15000 });
  await page.waitForTimeout(1500);
  const countFrames = () => new Promise((resolve) => { const gaps = []; let last = performance.now(); const end = last + 3000; const f = (t) => { gaps.push(t - last); last = t; if (t < end) requestAnimationFrame(f); else resolve(gaps); }; requestAnimationFrame(f); });
  const frame = page.frames().find((f) => f !== page.mainFrame() && f.parentFrame() === page.mainFrame());
  const [pageGaps, widgetGaps] = await Promise.all([page.evaluate(countFrames), frame ? frame.evaluate(countFrames) : Promise.resolve([])]);
  for (const [where, gaps] of [["page", pageGaps], ["widget", widgetGaps]]) {
    const fps = gaps.length ? (gaps.length / (gaps.reduce((a, b) => a + b, 0) / 1000)) : 0;
    const row = { path: `animation frame rate (${where})`, target: "60 FPS", n: gaps.length, median: Number(fps.toFixed(1)), p95: null, meets: fps >= 57, note: `longest frame ${Math.round(Math.max(0, ...gaps))} ms` };
    rows.push(row);
    console.log(JSON.stringify(row));
  }
  await page.close();

  // Cached slide navigation (target under 100 ms): pages already seen, from the click to the new page painted.
  if (DOC_WS) {
    const active = (await (await fetch(`${BASE}/api/workstations`, { headers: H })).json()).workstations?.find((w) => w.active);
    if (active?.id !== DOC_WS) console.log(JSON.stringify({ path: "cached slide navigation", note: `skipped: the server's active workstation is ${active?.id}, not DOC_WS ${DOC_WS}` }));
    else {
      const doc = await browser.newPage({ viewport: { width: 1440, height: 900 } });
      await doc.goto(BASE, { waitUntil: "networkidle" });
      // The slide viewer lives in voice mode, beside the board.
      await doc.getByRole("button", { name: /Voice mode|Resume voice/ }).click();
      const viewer = doc.locator("[data-testid=slide-viewer]").first();
      await viewer.waitFor({ timeout: 20000 });
      // Pressing a page arrow and timing until the new page's image is decoded and a frame has painted.
      const turn = (label) => doc.evaluate(async (label) => {
        // No page buttons any more: the arrow keys on the page turn it.
        const pageViewport = document.querySelector("[data-testid=slide-viewer] [data-page-viewport]");
        const from = Number(document.querySelector("[data-testid=slide-viewer]").getAttribute("data-page"));
        const want = label === "Next page" ? from + 1 : from - 1;
        const t0 = performance.now();
        pageViewport.dispatchEvent(new KeyboardEvent("keydown", { key: label === "Next page" ? "ArrowRight" : "ArrowLeft", bubbles: true }));
        for (;;) {
          const img = document.querySelector(`[data-testid=slide-viewer] img[data-scene-page="${want}"]`);
          if (img && img.complete && img.naturalWidth > 0) break;
          await new Promise((r) => setTimeout(r, 2));
          if (performance.now() - t0 > 10000) return null;
        }
        await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
        return performance.now() - t0;
      }, label);
      const cold = [], warm = [];
      for (let i = 0; i < 4; i++) cold.push(await turn("Next page"));
      for (let i = 0; i < 4; i++) warm.push(await turn("Previous page"));
      for (let i = 0; i < 4; i++) warm.push(await turn("Next page"));
      record("slide navigation, first visit", "(not a target)", cold.filter((v) => v !== null), () => true);
      record("slide navigation, cached", "< 100 ms", warm.filter((v) => v !== null), (v) => p95(v) < 100);
      await doc.close();
    }
  }
} finally {
  await browser.close();
}

const fmt = (v) => (v === null || v === undefined ? "-" : typeof v === "number" ? (Number.isInteger(v) ? String(v) : v.toFixed(1)) : String(v));
console.log("\n| Path | Target | n | Median | p95 | Meets |\n| --- | --- | --- | --- | --- | --- |");
for (const r of rows) console.log(`| ${r.path} | ${r.target} | ${r.n} | ${fmt(r.median)} | ${fmt(r.p95)} | ${r.meets === null ? "-" : r.meets ? "yes" : `no${r.note ? ` (${r.note})` : ""}`} |`);
process.exitCode = rows.some((r) => r.meets === false) ? 1 : 0;
