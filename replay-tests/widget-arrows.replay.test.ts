import fs from "node:fs";
import path from "node:path";
import { chromium, type Browser } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildWidgetDocument } from "@/lib/widgets/build-widget-document";
import { nextItemAfter, unturnedRect } from "@/lib/widgets/point-arrows-at-next-item";

/**
 * Real model widgets draw a flow as a flex row of stages with an arrow element between each (Haiku's compiler chain:
 * `<div class="a">&rarr;</div>`). Our base CSS wraps a row that doesn't fit, so on a narrow box the next stage drops
 * below while its arrow still pointed right (owner, 2026-12-12). After the widget settles at each size, every arrow
 * between flex items must point where the next item really is, and stay put (no turning back and forth with the fit).
 */
const CORPUS = path.resolve(__dirname, "corpus");
const SIZES = [{ width: 320, height: 520 }, { width: 1200, height: 420 }];
const ARROW = /^\s*(→|⟶|➜|➔|➝|⇒|->|=>|&rarr;)\s*$/;

const entries = fs.readdirSync(CORPUS).filter((name) => name.endsWith(".json")).sort()
  .map((name) => ({ name, content: (JSON.parse(fs.readFileSync(path.join(CORPUS, name), "utf-8")) as { box: { content: string } }).box.content }))
  .filter(({ content }) => typeof content === "string" && />\s*(→|&rarr;|⟶|➜|➔|->)\s*</.test(content));

let browser: Browser;
beforeAll(async () => { browser = await chromium.launch(); });
afterAll(async () => { await browser?.close(); });

/** Each arrow between flex items: whether the next item is below it, its rotation, and how often it turned in 1 s. */
async function readArrows(content: string, size: { width: number; height: number }) {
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
    return await widget.evaluate(async ({ arrowSource, nextSource, rectSource }) => {
      const arrow = new RegExp(arrowSource);
      const nextItem = new Function(`return (${nextSource})`)() as (el: Element, own: DOMRect) => Element | null;
      const ownRect = new Function(`return (${rectSource})`)() as (el: HTMLElement) => DOMRect;
      let turns = 0;
      new MutationObserver((records) => { turns += records.length; }).observe(document.body, { subtree: true, attributes: true, attributeFilter: ["data-synapse-arrow-turn"] });
      await new Promise((done) => setTimeout(done, 1_000));
      const shown = (el: Element) => { const r = el.getBoundingClientRect(); return r.width > 0 || r.height > 0; };
      const found: { text: string; below: boolean; rotate: string }[] = [];
      for (const el of Array.from(document.body.getElementsByTagName("*")) as HTMLElement[]) {
        if (el.childElementCount || !arrow.test(el.textContent || "") || !el.parentElement || !/flex|grid/.test(getComputedStyle(el.parentElement).display) || !shown(el)) continue;
        const own = ownRect(el);
        const next = nextItem(el, own);
        if (!next) continue;
        found.push({ text: el.textContent!.trim(), below: next.getBoundingClientRect().top >= own.bottom - 1, rotate: getComputedStyle(el).rotate });
      }
      return { found, turns };
    }, { arrowSource: ARROW.source, nextSource: nextItemAfter.toString(), rectSource: unturnedRect.toString() });
  } finally {
    await page.close();
  }
}

describe("arrows in real model widgets point at the next item", () => {
  it("has widgets with arrows to check", () => { expect(entries.length).toBeGreaterThan(5); });

  for (const { name, content } of entries) {
    for (const size of SIZES) {
      // Each case has its own page, so they run side by side (one after another took about 5 minutes for 130).
      it.concurrent(`${name} at ${size.width}x${size.height}`, async ({ expect }) => {
        const { found, turns } = await readArrows(content, size);
        for (const a of found) {
          if (!/^(→|⟶|➜|➔|➝|⇒|->|=>)$/.test(a.text)) continue;
          expect({ ...a, rotate: a.below ? a.rotate : a.rotate === "none" || a.rotate === "0deg" ? "none" : a.rotate }).toEqual({ ...a, rotate: a.below ? "90deg" : "none" });
        }
        expect(turns).toBe(0);
      });
    }
  }

  it("turns Haiku's compiler chain down on a narrow box and leaves it level on a wide one", async () => {
    const chain = entries.find(({ name }) => name.startsWith("claude-code-haiku-final-chain-"));
    expect(chain).toBeDefined();
    const narrow = await readArrows(chain!.content, SIZES[0]);
    const wide = await readArrows(chain!.content, SIZES[1]);
    expect(narrow.found.some((a) => a.below && a.rotate === "90deg")).toBe(true);
    expect(wide.found.filter((a) => a.below)).toEqual([]);
  });

  it("points an arrow that shares a scene spot with the next node at what follows, not back at that node (Luna, 2026-12-12)", async () => {
    const flow = entries.find(({ name }) => name.startsWith("codex-gpt-6-luna-final-compilation_detailed_flow-"));
    expect(flow).toBeDefined();
    const wide = await readArrows(flow!.content, SIZES[1]);
    expect(wide.found.length).toBeGreaterThan(3);
    expect(wide.found.map((a) => a.rotate).filter((r) => r !== "none")).toEqual([]);
  });
});
