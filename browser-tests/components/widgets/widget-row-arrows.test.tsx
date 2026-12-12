import { describe, expect, it } from "vitest";
import { render } from "vitest-browser-react";
import type { Spec } from "@json-render/core";
import { CatalogueBox } from "@/components/widgets/catalogue-box";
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
