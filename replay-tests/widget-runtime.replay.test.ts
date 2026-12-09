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
      const tall = document.documentElement.scrollHeight > innerHeight + 1;
      body.style.zoom = "1";
      const heightUnzoomed = body.getBoundingClientRect().height;
      body.style.zoom = String(scale);
      return { scale, height, heightUnzoomed, wide, tall };
    });
    const messages = await page.evaluate(() => (window as unknown as { replayMessages: unknown[] }).replayMessages);
    const faults = messages.map(readWidgetMessage).flatMap((m) => (m?.type === "error" ? [m.message] : m?.type === "broken" ? m.values.map((v) => `shows ${v}`) : []));
    return { ...measured, faults: [...new Set(faults)] };
  } finally {
    await page.close();
  }
}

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
        if (frame.name !== "quarter") expect(result.tall, `taller than its box even at the smallest zoom: ${where}`).toBe(false);
        const unexpected = result.faults.filter((fault) => !entry.knownModelFaults.some((known) => fault.startsWith(known)));
        expect(unexpected, `runtime faults not known for this box: ${where}`).toEqual([]);
      });
    }
  }
});
