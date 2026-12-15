import { describe, expect, it } from "vitest";
import { render } from "vitest-browser-react";
import type { Spec } from "@json-render/core";
import { CatalogueBox } from "@/components/widgets/catalogue-box";
import { buildWidgetDocument } from "@/lib/widgets/build-widget-document";
// Haiku's ui spec in eval (2026-12-11): three cards in a Row with a "→" heading between each.
import haikuFlow from "../../../replay-tests/spec-corpus/claude-code-haiku-final-compiler_flow-36f531.json";

/** Each arrow heading in the box: its rotation, and whether the next item starts below it. */
function readArrows(box: HTMLElement) {
  return Array.from(box.querySelectorAll("h1")).filter((h) => h.textContent?.trim() === "→").map((h) => {
    const next = h.nextElementSibling!.getBoundingClientRect();
    return { below: next.top >= h.getBoundingClientRect().bottom - 1, rotate: getComputedStyle(h).rotate };
  });
}

async function arrowsAt(width: number) {
  const screen = await render(<div data-testid="box" style={{ width }}><CatalogueBox id="flow" spec={haikuFlow.box.data as unknown as Spec} /></div>);
  await new Promise((resolve) => setTimeout(resolve, 300));
  const arrows = readArrows(screen.getByTestId("box").element() as HTMLElement);
  await screen.unmount();
  return arrows;
}

describe("arrows in a ui-spec row point at the next card", () => {
  it("turns them down when the cards wrap below on a narrow box", async () => {
    const arrows = await arrowsAt(300);
    expect(arrows.length).toBeGreaterThan(0);
    for (const a of arrows) expect(a).toEqual({ below: true, rotate: "90deg" });
  });

  it("leaves them level when the cards sit side by side", async () => {
    const arrows = await arrowsAt(1100);
    expect(arrows.length).toBeGreaterThan(0);
    for (const a of arrows) expect(a).toEqual({ below: false, rotate: "none" });
  });
});

it("keeps both ends of a centred queue visible in the narrow box beside a slide", async () => {
  const frame = document.createElement("iframe");
  frame.width = "335";
  frame.height = "620";
  frame.srcdoc = buildWidgetDocument(`
    <div style="display:flex;flex-direction:column;align-items:center">
      <div data-scene="1" style="display:flex;gap:14px;font-size:24px">
        <div style="width:170px">Menu</div>→<div style="width:170px">Ticket</div>→<div style="width:170px">Poster</div>
      </div>
    </div>`);
  const loaded = new Promise<void>(resolve => { frame.onload = () => resolve(); });
  document.body.append(frame);
  try {
    await loaded;
    await new Promise(resolve => setTimeout(resolve, 300));
    const labels = frame.contentDocument!.querySelectorAll<HTMLElement>("[data-scene] > div");
    expect(labels.length).toBe(3);
    for (const label of labels) {
      const rect = label.getBoundingClientRect();
      expect(rect.left).toBeGreaterThanOrEqual(-1);
      expect(rect.right).toBeLessThanOrEqual(frame.clientWidth + 1);
      expect(label.scrollWidth).toBeLessThanOrEqual(label.clientWidth + 1);
    }
  } finally {
    frame.remove();
  }
});

it("marks the current line while retaining earlier working and moves the mark back on review", async () => {
  const frame = document.createElement("iframe");
  const loaded = new Promise<void>(resolve => { frame.onload = () => resolve(); });
  frame.srcdoc = buildWidgetDocument('<div data-scene="1+">2x = 6</div><div data-scene="2+">x = 3</div>');
  document.body.append(frame);
  try {
    await loaded;
    const [first, second] = frame.contentDocument!.querySelectorAll<HTMLElement>("[data-scene]");
    const api = frame.contentWindow as Window & { synapse: { scene: (n: number) => void } };
    const marker = (el: HTMLElement) => getComputedStyle(el).boxShadow;
    expect(marker(first)).not.toBe("none");
    api.synapse.scene(2);
    expect(first.classList.contains("synapse-scene-off")).toBe(false);
    expect(marker(first)).toBe("none");
    expect(marker(second)).not.toBe("none");
    api.synapse.scene(1);
    expect(marker(first)).not.toBe("none");
    expect(second.classList.contains("synapse-scene-off")).toBe(true);
  } finally {
    frame.remove();
  }
});
