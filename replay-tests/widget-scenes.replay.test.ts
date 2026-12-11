import fs from "node:fs";
import path from "node:path";
import { chromium, type Browser } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildWidgetDocument } from "@/lib/widgets/build-widget-document";

/**
 * Scene widgets a real model made in a lesson (replay-tests/scene-corpus/), driven with `scene` commands as
 * control_element sends them. 2026-12-09: Sonnet's compiler pipeline (s6) wrote its script inside <svg>, so the script
 * never ran and every cue showed "No handler for command scene". Each must take every cue without a widget error.
 */
const CORPUS = path.resolve(__dirname, "scene-corpus");
const entries = fs.readdirSync(CORPUS).filter((name) => name.endsWith(".json")).sort()
  .map((name) => ({ name, box: (JSON.parse(fs.readFileSync(path.join(CORPUS, name), "utf-8")) as { box: { content: string } }).box }));
let browser: Browser;

beforeAll(async () => { browser = await chromium.launch(); });
afterAll(async () => { await browser?.close(); });

type Message = { type?: string; message?: string; names?: string[] };

const SONNET_BLANK_SCENES = "<style>body{font-family:sans-serif;margin:0;padding:12px;font-size:17px}.c{display:flex;gap:10px}.b{flex:1;background:#f1f5f9;border-radius:12px;padding:10px}.b h3{margin:0 0 6px}li{margin:3px 0}.h{margin-top:12px;background:#fef3c7;border-radius:12px;padding:10px}.x{display:inline-block;background:#dbeafe;border-radius:8px;padding:5px 9px;margin:2px}[data-scene]{display:none}</style><div class='c'><div class='b' data-scene='1+'><h3>Compiler (C, C++)</h3><ul><li>Takes the whole program</li><li>Faster to run</li><li>Makes object code, uses more memory</li><li>Errors shown after the whole program is checked</li><li>Harder to debug</li></ul></div><div class='b' data-scene='2+'><h3>Interpreter (Python, Ruby)</h3><ul><li>Takes one instruction at a time</li><li>Slower to run</li><li>No intermediate code, less memory</li><li>Errors shown per instruction</li><li>Easier to debug</li></ul></div></div><div class='h' data-scene='3+'><b>Hybrid:</b> <span class='x'>Source</span>\u2192<span class='x'>Translator (compiler)</span>\u2192<span class='x'>Intermediate program</span>\u2192<span class='x'>Virtual machine (interpreter)</span>\u2192<span class='x'>Output</span></div><script>function show(n){document.querySelectorAll('[data-scene]').forEach(e=>{e.style.display=(+e.dataset.scene<=n)?'block':'none'})}show(1);synapse.on('scene',a=>show(a.n))</script>";

async function driveScenes(content: string, scenes: number[]) {
  const page = await browser.newPage({ viewport: { width: 1375, height: 663 }, colorScheme: "dark" });
  try {
    await page.setContent("<!doctype html><html><body style='margin:0'></body></html>");
    await page.evaluate((doc) => {
      (window as unknown as { got: unknown[] }).got = [];
      addEventListener("message", (event) => (window as unknown as { got: unknown[] }).got.push(event.data));
      const iframe = document.createElement("iframe");
      iframe.setAttribute("sandbox", "allow-scripts allow-forms");
      iframe.style.cssText = "border:0;width:1335px;height:623px";
      iframe.srcdoc = doc;
      document.body.append(iframe);
    }, buildWidgetDocument(content, {}, true));
    await page.waitForFunction(() => (window as unknown as { got: Message[] }).got.some((m) => m?.type === "ready"), undefined, { timeout: 10_000 });
    for (const n of scenes) {
      await page.evaluate((n) => document.querySelector("iframe")!.contentWindow!.postMessage({ synapseWidget: 1, type: "command", name: "scene", args: { n } }, "*"), n);
      await page.waitForTimeout(150);
    }
    return await page.evaluate(() => (window as unknown as { got: Message[] }).got);
  } finally {
    await page.close();
  }
}

describe("scene widgets from real lessons", () => {
  it.each(entries)("$name takes every scene cue without a widget error", async ({ box }) => {
    const got = await driveScenes(box.content, [2, 3, 4, 5, 6, 7, 1]);
    expect(got.filter((m) => m?.type === "error").map((m) => m.message)).toEqual([]);
    expect(got.some((m) => m?.type === "commands" && m.names?.includes("scene"))).toBe(true);
  }, 30_000);

  it("plays a widget's data-scene parts with no script, one scene at a time", async () => {
    const html = `<svg viewBox="0 0 300 100"><g data-scene="1"><text x="10" y="50">scan</text></g><g data-scene="2"><text x="10" y="50">parse</text></g><g data-scene="2+"><circle cx="250" cy="50" r="20"/></g></svg>`;
    const page = await browser.newPage();
    try {
      await page.setContent(buildWidgetDocument(html, {}, true));
      await page.waitForTimeout(300);
      const visible = () => page.evaluate(() => Array.from(document.querySelectorAll("[data-scene]")).map((el) => getComputedStyle(el).opacity));
      await page.waitForTimeout(600);
      expect(await visible()).toEqual(["1", "0", "0"]);
      await page.evaluate(() => (window as unknown as { synapse: { scene: (n: number) => void } }).synapse.scene(2));
      await page.waitForTimeout(600);
      expect(await visible()).toEqual(["0", "1", "1"]);
    } finally {
      await page.close();
    }
  }, 30_000);

  it("shows the parts of the scene that is on even when the widget's own CSS and scene script hide them", async () => {
    // Sonnet, compiler deck 2026-12-10: [data-scene]{display:none} and a script comparing +"1+" (NaN) left the box blank.
    const html = SONNET_BLANK_SCENES;
    const page = await browser.newPage();
    try {
      await page.setContent(buildWidgetDocument(html, {}, true));
      await page.waitForTimeout(800);
      const seen = () => page.evaluate(() => Array.from(document.querySelectorAll("[data-scene]")).map((el) => {
        const style = getComputedStyle(el);
        return style.display !== "none" && style.opacity === "1";
      }));
      expect(await seen()).toEqual([true, false, false]);
      await page.evaluate(() => window.postMessage({ synapseWidget: 1, type: "command", name: "scene", args: { n: 3 } }, "*"));
      await page.waitForTimeout(800);
      expect(await seen()).toEqual([true, true, true]);
      // The compiler and interpreter columns keep their side-by-side layout.
      const [left, right] = await page.evaluate(() => Array.from(document.querySelectorAll(".b")).map((el) => el.getBoundingClientRect().left));
      expect(right).toBeGreaterThan(left!);
    } finally {
      await page.close();
    }
  }, 30_000);

  it("stacks scene parts inside a centred flex row without squeezing the row's layout (Sonnet's compiler widget, 2026-12-10)", async () => {
    // The slot is a flex row: the scene parts share one spot in it, and the 2+ card sits where the 1 card was.
    const html = `<style>body{margin:0;font-family:sans-serif}.slot{display:flex;justify-content:center;align-items:center;min-height:90px;width:100%}.card{width:80%;border:3px solid #4a6cf7}</style>`
      + `<div class="slot"><div class="card" data-scene="1">Target language: ?</div><div class="card" data-scene="2+">Target<br>LOAD b<br>MUL c</div></div>`;
    const page = await browser.newPage();
    try {
      await page.setViewportSize({ width: 660, height: 300 });
      await page.setContent(buildWidgetDocument(html, {}, true));
      await page.waitForTimeout(300);
      const boxes = () => page.evaluate(() => Array.from(document.querySelectorAll(".card")).map((el) => { const r = el.getBoundingClientRect(); return { top: Math.round(r.top), left: Math.round(r.left), width: Math.round(r.width) }; }));
      const [first, second] = await boxes();
      expect(second.left).toBe(first.left);
      expect(second.width).toBe(first.width);
      // The cards keep their 80% of the row, centred.
      const slotWidth = await page.evaluate(() => document.querySelector(".slot")!.getBoundingClientRect().width);
      expect(Math.abs(first.width - slotWidth * 0.8)).toBeLessThanOrEqual(2);
    } finally {
      await page.close();
    }
  }, 30_000);

  it("shrinks a widget whose body is fixed to the frame until its centred content is not cut off top or bottom (2026-12-10)", async () => {
    // Sonnet's compiler widget: body{height:100vh;display:flex;flex-direction:column;justify-content:center}, content
    // taller than a 300 px box. Zoom shrank the 100vh body with the content, so it stayed cut off at any zoom.
    const html = `<style>body{margin:0;display:flex;flex-direction:column;align-items:center;justify-content:center;height:100vh;gap:18px}.card{border:3px solid #4a6cf7;padding:14px;font-size:22px;width:80%}</style>`
      + `<div class="card" id="first">Source<br>result = a + b * c / d</div><div class="card">Compiler</div><div class="card" id="last">LOAD b<br>MUL c<br>DIV d<br>ADD a</div>`;
    const page = await browser.newPage();
    try {
      await page.setViewportSize({ width: 660, height: 300 });
      await page.setContent(buildWidgetDocument(html, {}, true));
      await page.waitForTimeout(500);
      const seen = await page.evaluate(() => ({
        zoom: Number(document.body.style.zoom || 1),
        top: document.getElementById("first")!.getBoundingClientRect().top,
        bottom: document.getElementById("last")!.getBoundingClientRect().bottom,
        scrolls: document.documentElement.scrollHeight > innerHeight + 1,
      }));
      expect(seen.zoom).toBeLessThan(1);
      expect(seen.top).toBeGreaterThanOrEqual(0);
      expect(seen.bottom).toBeLessThanOrEqual(301);
      expect(seen.scrolls).toBe(false);
    } finally {
      await page.close();
    }
  }, 30_000);

  it("shrinks a widget whose inner wrapper is fixed to the frame until its centred content is not cut off (2026-12-10)", async () => {
    // Sonnet's translation widget: <div class="w"> with height:100vh and a centred flex column, taller than 300 px.
    // Only the body was let grow, so the wrapper kept its content cut off at zoom 0.986.
    const html = `<style>body{margin:0}.w{display:flex;flex-direction:column;align-items:center;justify-content:center;gap:14px;height:100vh;font-size:22px}.c{border:2px solid #4a7dff;padding:10px 18px}</style>`
      + `<div class="w"><div class="c" id="first">total = 2 + 3</div><div>↓</div><div class="c">Compiler</div><div>↓</div><div class="c" id="last">LOAD R1, 2<br>ADD R1, 3<br>STORE total, R1</div></div>`;
    const page = await browser.newPage();
    try {
      await page.setViewportSize({ width: 660, height: 300 });
      await page.setContent(buildWidgetDocument(html, {}, true));
      await page.waitForTimeout(500);
      const seen = await page.evaluate(() => ({
        zoom: Number(document.body.style.zoom || 1),
        top: document.getElementById("first")!.getBoundingClientRect().top,
        bottom: document.getElementById("last")!.getBoundingClientRect().bottom,
        scrolls: document.documentElement.scrollHeight > innerHeight + 1,
      }));
      expect(seen.zoom).toBeLessThan(1);
      expect(seen.top).toBeGreaterThanOrEqual(0);
      expect(seen.bottom).toBeLessThanOrEqual(301);
      expect(seen.scrolls).toBe(false);
    } finally {
      await page.close();
    }
  }, 30_000);

  it("shrinks a height:100% wrapper that our body padding leaves a few pixels short of the frame (phase 7 r9 eval)", async () => {
    // Haiku's outline_idea: html and body 100% high, a centred column 100% high. Our body{padding:2px} made it 296 px in a
    // 300 px frame, so the frame-high test missed it and the steps stayed cut off top and bottom.
    const steps = Array.from({ length: 8 }, (_, n) => `<div class="c"${n === 0 ? ' id="first"' : n === 7 ? ' id="last"' : ""}>Step ${n + 1}</div>`).join("");
    const html = `<style>html,body{height:100%}.w{height:100%;display:flex;flex-direction:column;justify-content:center;gap:10px;font-size:16px}.c{border:2px solid #4a7dff;padding:6px 12px}</style>`
      + `<div class="w">${steps}</div>`;
    const page = await browser.newPage();
    try {
      await page.setViewportSize({ width: 660, height: 300 });
      await page.setContent(buildWidgetDocument(html, {}, true));
      await page.waitForTimeout(500);
      const seen = await page.evaluate(() => ({
        zoom: Number(document.body.style.zoom || 1),
        top: document.getElementById("first")!.getBoundingClientRect().top,
        bottom: document.getElementById("last")!.getBoundingClientRect().bottom,
      }));
      expect(seen.zoom).toBeLessThan(1);
      expect(seen.top).toBeGreaterThanOrEqual(0);
      expect(seen.bottom).toBeLessThanOrEqual(301);
    } finally {
      await page.close();
    }
  }, 30_000);

  it("leaves a full-frame wrapper whose content fits alone (2026-12-10)", async () => {
    const html = `<style>body{margin:0}.w{display:flex;align-items:center;justify-content:center;height:100vh}</style><div class="w" id="w"><b>small</b></div>`;
    const page = await browser.newPage();
    try {
      await page.setViewportSize({ width: 660, height: 300 });
      await page.setContent(buildWidgetDocument(html, {}, true));
      await page.waitForTimeout(500);
      const seen = await page.evaluate(() => ({ unpinned: document.body.dataset.fitUnpinned ?? "", height: document.getElementById("w")!.style.height }));
      expect(seen).toEqual({ unpinned: "", height: "" });
    } finally {
      await page.close();
    }
  }, 30_000);

  it("stacks sibling scene parts in one spot, so a part that is off leaves no gap above the one shown", async () => {
    const part = (n: string, label: string) => `<div data-scene="${n}" style="height:120px">${label}</div>`;
    const html = `<div id="stage">${part("1", "scan")}${part("2", "parse")}${part("3", "emit")}${part("3+", "summary")}</div>`
      + `<div id="loose">Words ${part("1", "a")}${part("2", "b")}</div>`;
    const page = await browser.newPage();
    try {
      await page.setViewportSize({ width: 600, height: 800 });
      await page.setContent(buildWidgetDocument(html, {}, true));
      await page.waitForTimeout(300);
      const tops = () => page.evaluate(() => Array.from(document.querySelectorAll("#stage [data-scene]")).map((el) => Math.round(el.getBoundingClientRect().top)));
      // The page scales a widget to fit, so a part's 120 px is measured, not assumed.
      const partHeight = await page.evaluate(() => Math.round(document.querySelector("#stage [data-scene]")!.getBoundingClientRect().height));
      const [scan, parse, emit, summary] = await tops();
      // The three exclusive parts share a top; the "3+" part sits below them, not below three parts' worth of space.
      expect(parse).toBe(scan);
      expect(emit).toBe(scan);
      expect(summary).toBe(scan! + partHeight);
      await page.evaluate(() => (window as unknown as { synapse: { scene: (n: number) => void } }).synapse.scene(3));
      expect(await tops()).toEqual([scan, scan, scan, scan! + partHeight]);
      // A parent with words of its own is left in normal flow.
      expect(await page.evaluate(() => getComputedStyle(document.getElementById("loose")!).display)).toBe("block");
    } finally {
      await page.close();
    }
  }, 30_000);
});
