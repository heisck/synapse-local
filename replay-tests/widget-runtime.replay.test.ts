import fs from "node:fs";
import path from "node:path";
import { chromium, type Browser } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildWidgetDocument, readWidgetMessage, WIDGET_THEME_VARS } from "@/lib/widgets/build-widget-document";
import { FIT_SCALE_LIMITS } from "@/lib/workspace/fit-canvas-to-screen";

/**
 * Every widget a real model made in an eval (replay-tests/corpus/, filled by scripts/harvest-replay-boxes.mjs), run
 * through our widget page in Chromium at the box sizes the board really gives. It checks only what our runtime owns:
 * - growing to fill the box magnifies and never re-flows the layout (2026-12-09: a wrapping row put a list's tenth cell
 *   on a second line at 1.876x);
 * - nothing is left cut off or spilling sideways while shrinking further was still allowed, and nothing in a full or half
 *   box is cut off at all (2026-12-09: a `width="100%"` heart diagram stayed taller than its box at every zoom);
 * - no runtime error or broken value beyond the model's own faults recorded with the box (`knownModelFaults`).
 */
const CORPUS = path.resolve(__dirname, "corpus");
/** Frame sizes measured on a 1440x900 screen: one box, two side by side, and a quarter. */
const FRAMES = [{ name: "full", width: 1335, height: 623 }, { name: "half", width: 660, height: 623 }, { name: "quarter", width: 660, height: 300 }];
const SETTLE_MS = 1_500;

interface CorpusEntry { source: { run: string; step: string }; contentHash: string; knownModelFaults: string[]; box: { id: string; title: string; content: string } }

function darkTheme(): Record<string, string> {
  const css = fs.readFileSync(path.resolve(__dirname, "../src/app/globals.css"), "utf-8");
  const block = css.match(/\n\.dark \{([\s\S]*?)\n\}/)?.[1] ?? "";
  const vars = Object.fromEntries([...block.matchAll(/--([\w-]+):\s*([^;]+);/g)].map(([, name, value]) => [name, value.trim()]));
  return Object.fromEntries(WIDGET_THEME_VARS.filter((name) => vars[name]).map((name) => [name, vars[name]]));
}

const entries = fs.existsSync(CORPUS)
  ? fs.readdirSync(CORPUS).filter((name) => name.endsWith(".json")).sort().map((name) => ({ name, entry: JSON.parse(fs.readFileSync(path.join(CORPUS, name), "utf-8")) as CorpusEntry }))
  : [];
const theme = darkTheme();
let browser: Browser;

beforeAll(async () => { browser = await chromium.launch(); });
afterAll(async () => { await browser?.close(); });

/** Shows one widget in a sandboxed frame of the given size, as the board does, and measures it once it settles. */
async function replay(content: string, frame: { width: number; height: number }) {
  const page = await browser.newPage({ viewport: { width: frame.width + 40, height: frame.height + 40 }, colorScheme: "dark" });
  try {
    await page.setContent("<!doctype html><html><body style='margin:0;background:#0b130e'></body></html>");
    await page.evaluate(({ doc, width, height }) => {
      (window as unknown as { replayMessages: unknown[] }).replayMessages = [];
      addEventListener("message", (event) => (window as unknown as { replayMessages: unknown[] }).replayMessages.push(event.data));
      const iframe = document.createElement("iframe");
      iframe.setAttribute("sandbox", "allow-scripts allow-forms");
      iframe.style.cssText = `border:0;display:block;width:${width}px;height:${height}px`;
      iframe.srcdoc = doc;
      document.body.append(iframe);
    }, { doc: buildWidgetDocument(content, theme, true), ...frame });
    await page.waitForFunction(() => (window as unknown as { replayMessages: Array<{ type?: string }> }).replayMessages.some((m) => m?.type === "ready"), undefined, { timeout: 10_000 });
    await page.waitForTimeout(SETTLE_MS);
    const widget = page.frames().find((f) => f !== page.mainFrame())!;
    const measured = await widget.evaluate(() => {
      const body = document.body;
      const scale = Number(body.style.zoom || 1);
      const height = body.getBoundingClientRect().height / scale;
      const wide = body.scrollWidth > body.clientWidth + 1;
      // Less the runtime's own downward centring move, which extends the page's scroll height but is not content.
      const shiftY = Number(body.dataset.centreShiftY ?? 0);
      const tall = document.documentElement.scrollHeight - Math.max(0, shiftY) > innerHeight + 1;
      body.style.zoom = "1";
      const heightUnzoomed = body.getBoundingClientRect().height;
      body.style.zoom = String(scale);
      // Where the drawn content sits after the runtime centred it, in frame pixels.
      let left = Infinity, right = -Infinity, top = Infinity, bottom = -Infinity;
      for (const el of body.querySelectorAll("*")) {
        const r = el.getBoundingClientRect();
        if (r.width && r.height && !["SCRIPT", "STYLE"].includes(el.tagName) && getComputedStyle(el).backgroundColor !== "rgba(0, 0, 0, 0)") { left = Math.min(left, r.left); right = Math.max(right, r.right); top = Math.min(top, r.top); bottom = Math.max(bottom, r.bottom); }
      }
      return { scale, height, heightUnzoomed, wide, tall, shift: Number(body.dataset.centreShift ?? 0), shiftY, drawn: { left, right, top, bottom }, view: innerWidth, viewHeight: innerHeight };
    });
    const messages = await page.evaluate(() => (window as unknown as { replayMessages: unknown[] }).replayMessages);
    const faults = messages.map(readWidgetMessage).flatMap((m) => (m?.type === "error" ? [m.message] : m?.type === "broken" ? m.values.map((v) => `shows ${v}`) : []));
    return { ...measured, faults: [...new Set(faults)], messages: messages.filter((m) => (m as { type?: string })?.type === "drawn").slice(-1) };
  } finally {
    await page.close();
  }
}

const LEFT_CARDS = `<div style="display:flex;gap:12px;padding:16px">${["C", "Java", "Python"].map((name) => `<div style="background:#1d2b22;padding:12px;width:140px">${name}</div>`).join("")}</div>`;
const WIDE_TABLE = `<table style="width:100%;background:#1d2b22"><tr><td>Stage</td><td>Input</td><td>Output</td></tr><tr><td>Lexer</td><td>characters</td><td>tokens</td></tr></table>`;

describe("our widget runtime centres what a model drew to one side (owner, 2026-12-11)", () => {
  it("moves three small cards at the left of a full box to its middle", async () => {
    const result = await replay(LEFT_CARDS, FRAMES[0]);
    expect(result.shift).toBeGreaterThan(0);
    const slackLeft = result.drawn.left, slackRight = result.view - result.drawn.right;
    expect(Math.abs(slackLeft - slackRight), `left ${slackLeft} right ${slackRight}`).toBeLessThanOrEqual(14);
  });

  it("counts parts a later scene will show, so a centred row with its back half hidden stays put (Haiku arch_split)", async () => {
    const card = (name: string, hidden = false) => `<div style="background:#1d2b22;padding:12px;width:140px${hidden ? ";visibility:hidden" : ""}">${name}</div>`;
    const result = await replay(`<div style="display:flex;justify-content:center;gap:12px">${card("Front end")}${card("IR")}${card("Back end", true)}${card("Target", true)}</div>`, FRAMES[0]);
    expect(result.shift).toBe(0);
  });

  it("re-centres when the widget's own script adds cards to the row after it loads", async () => {
    const growing = LEFT_CARDS.replace('<div style="display:flex', '<div id="row" style="display:flex') +
      `<script>setTimeout(() => { for (const name of ["Go", "Rust"]) { const card = document.createElement("div"); card.style.cssText = "background:#1d2b22;padding:12px;width:140px"; card.textContent = name; document.getElementById("row").append(card); } }, 300);</script>`;
    const result = await replay(growing, FRAMES[0]);
    const slackLeft = result.drawn.left, slackRight = result.view - result.drawn.right;
    expect(Math.abs(slackLeft - slackRight), `left ${slackLeft} right ${slackRight}`).toBeLessThanOrEqual(14);
  });

  it("tells the board where the centred content is drawn", async () => {
    const result = await replay(LEFT_CARDS, FRAMES[0]);
    const drawn = result.messages.find((m) => (m as { type?: string })?.type === "drawn") as { left: number; right: number } | undefined;
    expect(drawn, "no drawn message").toBeDefined();
    expect(Math.abs(drawn!.left - result.drawn.left)).toBeLessThanOrEqual(2);
    expect(Math.abs(drawn!.right - result.drawn.right)).toBeLessThanOrEqual(2);
  });

  it("moves a short row drawn across the top of a tall box down to its middle (Neon and Astra reviews, 2026-12-12)", async () => {
    const result = await replay(LEFT_CARDS, FRAMES[1]);
    expect(result.shiftY).toBeGreaterThan(0);
    const slackTop = result.drawn.top, slackBottom = result.viewHeight - result.drawn.bottom;
    expect(Math.abs(slackTop - slackBottom), `top ${slackTop} bottom ${slackBottom}`).toBeLessThanOrEqual(14);
    const drawn = result.messages.find((m) => (m as { type?: string })?.type === "drawn") as { top: number; bottom: number } | undefined;
    expect(Math.abs(drawn!.top - result.drawn.top), "the board is told where it now draws").toBeLessThanOrEqual(2);
  });

  it("does not move a page that runs past the bottom of its box", async () => {
    const long = `<div style="background:#1d2b22;padding:12px">${"<p>A line of notes.</p>".repeat(60)}</div>`;
    const result = await replay(long, FRAMES[2]);
    expect(result.shiftY).toBe(0);
  });

  it("leaves a table that already spans the box where it is", async () => {
    const result = await replay(WIDE_TABLE, FRAMES[0]);
    expect(result.shift).toBe(0);
  });
});

describe.skipIf(!entries.length)("real model widgets replayed through our widget runtime", () => {
  for (const { name, entry } of entries) {
    for (const frame of FRAMES) {
      it.concurrent(`${name} in a ${frame.name} box (${frame.width}x${frame.height})`, async () => {
        const result = await replay(entry.box.content, frame);
        const where = `${entry.source.run}/${entry.source.step} ${entry.box.id}, ${frame.name}, zoom ${result.scale}`;
        if (result.scale > 1) expect(result.height, `growing re-flowed the layout: ${where}`).toBeLessThanOrEqual(result.heightUnzoomed * 1.02 + 1);
        const canShrink = result.scale > FIT_SCALE_LIMITS.min + 0.001;
        expect(canShrink && result.tall, `cut off while it could still shrink: ${where}`).toBe(false);
        expect(canShrink && result.wide, `spills sideways while it could still shrink: ${where}`).toBe(false);
        // A full or half box is big enough for any one idea at the smallest zoom; a quarter box may hold too much.
        expect(result.drawn.left >= -1 || result.shift === 0, `centring pushed content off the left: ${where}`).toBe(true);
        expect(result.drawn.right <= result.view + 1 || result.shift === 0, `centring pushed content off the right: ${where}`).toBe(true);
        expect(result.drawn.bottom <= result.viewHeight + 1 || result.shiftY === 0, `centring pushed content off the bottom: ${where}`).toBe(true);
        if (frame.name !== "quarter") expect(result.tall, `taller than its box even at the smallest zoom: ${where}`).toBe(false);
        const unexpected = result.faults.filter((fault) => !entry.knownModelFaults.some((known) => fault.startsWith(known)));
        expect(unexpected, `runtime faults not known for this box: ${where}`).toEqual([]);
      });
    }
  }
});
