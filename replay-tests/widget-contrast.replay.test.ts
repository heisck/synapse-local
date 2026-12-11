import fs from "node:fs";
import path from "node:path";
import { chromium, type Browser } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildWidgetDocument, WIDGET_THEME_VARS } from "@/lib/widgets/build-widget-document";

/**
 * Every saved widget's text must read on the dark board once the widget has settled: at least 3:1 (WCAG AA for large
 * text) against the nearest opaque background behind it. Colours are measured on a canvas pixel, so oklch() theme
 * colours count: the widget's own contrast mender read only rgb() and passed 9 of 72 widgets with text at 1.0–1.9:1
 * (2026-12-10, haiku's code samples on #eef boxes in the compiler deck).
 */
const CORPUS = path.resolve(__dirname, "corpus");
const SETTLE_MS = 1_200;

function darkTheme(): Record<string, string> {
  const css = fs.readFileSync(path.resolve(__dirname, "../src/app/globals.css"), "utf-8");
  const block = css.match(/\n\.dark \{([\s\S]*?)\n\}/)?.[1] ?? "";
  const vars = Object.fromEntries([...block.matchAll(/--([\w-]+):\s*([^;]+);/g)].map(([, name, value]) => [name, value.trim()]));
  return Object.fromEntries(WIDGET_THEME_VARS.filter((name) => vars[name]).map((name) => [name, vars[name]]));
}

const entries = fs.existsSync(CORPUS)
  ? fs.readdirSync(CORPUS).filter((name) => name.endsWith(".json")).sort().map((name) => ({ name, content: (JSON.parse(fs.readFileSync(path.join(CORPUS, name), "utf-8")) as { box: { content: string } }).box.content }))
  : [];
const theme = darkTheme();
let browser: Browser;

beforeAll(async () => { browser = await chromium.launch(); });
afterAll(async () => { await browser?.close(); });

/** The text of the widget under 3:1 against what is behind it, as `tag ratio "text"`. */
async function lowContrastText(content: string): Promise<string[]> {
  const page = await browser.newPage({ colorScheme: "dark", viewport: { width: 940, height: 640 } });
  try {
    await page.setContent("<!doctype html><html><body style='margin:0;background:#0b130e'></body></html>");
    await page.evaluate((doc) => {
      const iframe = document.createElement("iframe");
      iframe.setAttribute("sandbox", "allow-scripts allow-forms");
      iframe.style.cssText = "border:0;display:block;width:900px;height:600px";
      iframe.srcdoc = doc;
      document.body.append(iframe);
    }, buildWidgetDocument(content, theme, true));
    await page.waitForTimeout(SETTLE_MS);
    const widget = page.frames().find((frame) => frame !== page.mainFrame())!;
    return await widget.evaluate(async () => {
      // Measure the rest state, not a frame inside a fade: a box that toggles a class on a timer (haiku's blinking
      // "Compiler", 0.4 s transition every 1.1 s) read 1.23:1 when sampled mid-fade. Finite animations only; an
      // endless one never finishes. Measuring runs in the same task, so no timer can start a new fade in between.
      const finite = document.getAnimations().filter((a) => Number.isFinite(Number(a.effect?.getComputedTiming().endTime)));
      await Promise.race([Promise.all(finite.map((a) => a.finished.catch(() => undefined))), new Promise((done) => setTimeout(done, 2_000))]);
      const pixel = document.createElement("canvas").getContext("2d")!;
      const rgb = (value: string) => {
        pixel.clearRect(0, 0, 1, 1);
        pixel.fillStyle = "rgba(0, 0, 0, 0)";
        pixel.fillStyle = value;
        pixel.fillRect(0, 0, 1, 1);
        const d = pixel.getImageData(0, 0, 1, 1).data;
        return d[3] < 128 ? null : [d[0], d[1], d[2]];
      };
      const luminance = (p: number[]) => { const [r, g, b] = p.map((c) => { c /= 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
      const ratio = (a: number[], b: number[]) => { const x = luminance(a), y = luminance(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
      const low: string[] = [];
      for (const el of document.body.querySelectorAll("*")) {
        if (el.closest("svg") || !Array.from(el.childNodes).some((node) => node.nodeType === 3 && node.textContent!.trim())) continue;
        const style = getComputedStyle(el);
        if (style.display === "none" || style.visibility === "hidden") continue;
        const fg = rgb(style.color);
        if (!fg) continue;
        let bg = [18, 22, 20];
        for (let node: Element | null = el; node; node = node.parentElement) {
          const found = rgb(getComputedStyle(node).backgroundColor);
          if (found) { bg = found; break; }
        }
        const r = ratio(fg, bg);
        if (r < 3) low.push(`${el.tagName} ${r.toFixed(2)} "${el.textContent!.trim().slice(0, 30)}"`);
      }
      return low;
    });
  } finally {
    await page.close();
  }
}

describe("widget text reads on the dark board (replayed corpus)", () => {
  it.each(entries)("$name has no text under 3:1 against what is behind it", async ({ content }) => {
    expect(await lowContrastText(content)).toEqual([]);
  }, 30_000);
});
