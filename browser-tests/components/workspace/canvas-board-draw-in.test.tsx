import { describe, expect, it } from "vitest";
import { render } from "vitest-browser-react";
import { CanvasBoard } from "@/components/workspace/canvas-board";
import { EMPTY_CANVAS, putCanvasElements, type CanvasState } from "@/lib/workspace/canvas-state";

/** Phase 8 decision 11: a part waits unseen in its cell, then draws in, piece by piece in reading order. */
function canvasOf(items: unknown[], columns: number, rows: number): CanvasState {
  const change = putCanvasElements(EMPTY_CANVAS, items, columns, rows);
  if (!change.ok) throw new Error(change.error);
  return change.canvas;
}

const CANVAS = canvasOf([
  { id: "story", title: "Story", content: "The lexer reads characters.", column: 1, row: 1 },
  { id: "steps", title: "Steps", content: "First it reads a letter.\n\nThen it groups letters into a word.\n\nLast it labels the word as a token.", column: 2, row: 1 },
], 2, 1);

const Page = ({ waiting }: { waiting: ReadonlySet<string> }) => (
  <div style={{ width: 1200, height: 600, display: "flex", flexDirection: "column" }}>
    <CanvasBoard canvas={CANVAS} slide={null} waiting={waiting} />
  </div>
);

describe("a part the voice reaches draws in (phase 8 decision 11)", () => {
  it("keeps the waiting part's place, then fades its frame and brings its pieces in from the top, one after another", async () => {
    const screen = await render(<Page waiting={new Set(["steps"])} />);
    const box = () => screen.container.querySelector<HTMLElement>('[data-canvas-element="steps"]')!;
    await new Promise((resolve) => setTimeout(resolve, 300));
    const placeWhileWaiting = box().getBoundingClientRect();
    expect(getComputedStyle(box()).visibility).toBe("hidden");
    expect(placeWhileWaiting.width).toBeGreaterThan(200);

    await screen.rerender(<Page waiting={new Set()} />);
    expect(getComputedStyle(box()).visibility).toBe("visible");
    const placeAfter = box().getBoundingClientRect();
    expect(Math.abs(placeAfter.left - placeWhileWaiting.left)).toBeLessThan(1);
    expect(Math.abs(placeAfter.width - placeWhileWaiting.width)).toBeLessThan(1);

    expect(box().getAnimations().length).toBe(1);
    const pieces = Array.from(box().querySelectorAll<HTMLElement>("[data-canvas-body] *")).filter((el) => el.getAnimations().length);
    expect(pieces.length).toBeGreaterThanOrEqual(3);
    const starts = pieces.map((el) => ({ top: el.getBoundingClientRect().top, delay: Number((el.getAnimations()[0].effect as KeyframeEffect).getTiming().delay) }));
    const byDelay = [...starts].sort((a, b) => a.delay - b.delay);
    expect(byDelay.map((each) => each.top)).toEqual([...byDelay.map((each) => each.top)].sort((a, b) => a - b));
    expect(byDelay[byDelay.length - 1].delay).toBeLessThanOrEqual(120 + 480);
    expect(screen.container.querySelector<HTMLElement>('[data-canvas-element="story"]')!.getAnimations()).toHaveLength(0);
  });
});
