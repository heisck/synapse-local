import fs from "node:fs";
import path from "node:path";
import { chromium, type Browser } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildWidgetDocument } from "@/lib/widgets/build-widget-document";

/**
 * Models draw labels as pills (`border-radius: 999px`). On a narrow box their words wrap and the pill turns into a lumpy
 * blob (owner, p4g "1. SCANNER (LEXICAL ANALYSIS)", 2026-12-12). After the widget settles, no element still shaped as a
 * pill may hold more than one line, and the fix must not flip back and forth with the fit.
 */
const CORPUS = path.resolve(__dirname, "corpus");
const SIZES = [{ width: 320, height: 520 }, { width: 1200, height: 420 }];

const entries = fs.readdirSync(CORPUS).filter((name) => name.endsWith(".json")).sort()
  .map((name) => ({ name, content: (JSON.parse(fs.readFileSync(path.join(CORPUS, name), "utf-8")) as { box: { content: string } }).box.content }))
  .filter(({ content }) => typeof content === "string" && /border-radius:\s*(9{2,}px|[5-9]\dpx|50%)/.test(content));

/** p4g's compiler_stages badge, as Gemini Hydrogen wrote it. */
const P4G_BADGE = `<style>.stage-badge { font-size: 12px; font-weight: 600; text-transform: uppercase; letter-spacing: 0.05em; color: var(--primary); background: var(--card); border: 1px solid var(--border); padding: 4px 12px; border-radius: 999px; display: inline-block; }</style>
<div style="width: 150px"><div class="stage-badge">1. Scanner (Lexical Analysis)</div></div>
<div><span class="stage-badge" id="short">2. Parser</span></div>
<div id="dot" style="width: 64px; height: 64px; border-radius: 50%; background: #ccc; display: flex; align-items: center; text-align: center">two lines</div>`;

let browser: Browser;
beforeAll(async () => { browser = await chromium.launch(); });
afterAll(async () => { await browser?.close(); });

/** Every element still shaped as a pill and holding more than one line, how often a pill changed in 1 s, and the ids' radii. */
async function readPills(content: string, size: { width: number; height: number }) {
  const page = await browser.newPage({ viewport: { width: size.width + 40, height: size.height + 40 } });
  try {
    await page.setContent("<!doctype html><html><body style='margin:0'></body></html>");
    await page.evaluate(({ doc, size }) => {
      const iframe = document.createElement("iframe");
      iframe.setAttribute("sandbox", "allow-scripts allow-forms");
      iframe.style.cssText = `border:0;display:block;width:${size.width}px;height:${size.height}px`;
      iframe.srcdoc = doc;
      document.body.append(iframe);
    }, { doc: buildWidgetDocument(content), size });
    await page.waitForTimeout(1_200);
    const widget = page.frames().find((frame) => frame !== page.mainFrame())!;
    return await widget.evaluate(async () => {
      let flips = 0;
      new MutationObserver((records) => { flips += records.length; }).observe(document.body, { subtree: true, attributes: true, attributeFilter: ["data-synapse-pill-radius"] });
      await new Promise((done) => setTimeout(done, 1_000));
      const wrapped: string[] = [];
      for (const el of Array.from(document.body.getElementsByTagName("*")) as HTMLElement[]) {
        if (el.namespaceURI !== "http://www.w3.org/1999/xhtml" || !el.offsetWidth || !el.offsetHeight) continue;
        const style = getComputedStyle(el);
        const radius = style.borderTopLeftRadius.endsWith("%") ? parseFloat(style.borderTopLeftRadius) / 100 * el.offsetHeight : parseFloat(style.borderTopLeftRadius);
        if (radius < el.offsetHeight / 2 - 1 || el.offsetWidth < 1.5 * el.offsetHeight) continue;
        const line = style.lineHeight === "normal" ? parseFloat(style.fontSize) * 1.2 : parseFloat(style.lineHeight);
        if (el.clientHeight - parseFloat(style.paddingTop) - parseFloat(style.paddingBottom) > line * 1.5) wrapped.push((el.textContent || "").trim().slice(0, 40));
      }
      const radiusOf = (id: string) => { const el = document.getElementById(id); return el ? getComputedStyle(el).borderTopLeftRadius : null; };
      const badge = document.querySelector<HTMLElement>(".stage-badge");
      return { wrapped, flips, badge: badge ? getComputedStyle(badge).borderTopLeftRadius : null, short: radiusOf("short"), dot: radiusOf("dot") };
    });
  } finally {
    await page.close();
  }
}

describe("pills in real model widgets stay on one line or lose their round ends", () => {
  it("has widgets with pills to check", () => { expect(entries.length).toBeGreaterThan(5); });

  it("squares p4g's wrapped stage badge, keeps a one-line pill and a circle round", async () => {
    const { wrapped, flips, badge, short, dot } = await readPills(P4G_BADGE, { width: 600, height: 400 });
    expect({ wrapped, flips }).toEqual({ wrapped: [], flips: 0 });
    expect(badge).toBe("12px");
    expect(short).toBe("999px");
    expect(dot).toBe("50%");
  });

  for (const { name, content } of entries) {
    for (const size of SIZES) {
      it.concurrent(`${name} at ${size.width}x${size.height}`, async ({ expect }) => {
        const { wrapped, flips } = await readPills(content, size);
        expect({ wrapped, flips }).toEqual({ wrapped: [], flips: 0 });
      });
    }
  }
});
