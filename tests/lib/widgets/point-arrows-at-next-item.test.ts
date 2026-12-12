import { describe, expect, it } from "vitest";
import { arrowTurn, pointArrowsAtNextItemScript, unturnedRect } from "@/lib/widgets/point-arrows-at-next-item";

const box = (left: number, top: number, width = 40, height = 20) => ({ left, top, right: left + width, bottom: top + height });

describe("arrowTurn", () => {
  it("leaves a right arrow alone when the next item is beside it", () => {
    expect(arrowTurn("→", box(100, 40), box(150, 30, 80, 40))).toBe(0);
  });

  it("turns a right arrow down when the next item wrapped onto the line below (owner, 2026-12-12)", () => {
    expect(arrowTurn("→", box(300, 40), box(0, 80, 120, 40))).toBe(90);
    expect(arrowTurn(" &rarr; ".replace("&rarr;", "→"), box(0, 60), box(0, 90, 300, 40))).toBe(90);
  });

  it("turns a down arrow to point right when the next item sits beside it", () => {
    expect(arrowTurn("↓", box(100, 40), box(150, 30))).toBe(270);
  });

  it("points left when the next item is to the left on the same line (a row-reverse flow)", () => {
    expect(arrowTurn("→", box(200, 40), box(80, 40))).toBe(180);
  });

  it("knows ascii and other arrow glyphs, and ignores text that is not one arrow", () => {
    expect(arrowTurn("->", box(300, 40), box(0, 80))).toBe(90);
    expect(arrowTurn("⇒", box(300, 40), box(0, 80))).toBe(90);
    expect(arrowTurn("A", box(300, 40), box(0, 80))).toBeNull();
    expect(arrowTurn("→ next", box(300, 40), box(0, 80))).toBeNull();
    expect(arrowTurn("", box(300, 40), box(0, 80))).toBeNull();
  });

  it("does not call an item on the same line 'below' when its top is a pixel lower", () => {
    expect(arrowTurn("→", box(100, 40, 40, 20), box(150, 41, 40, 18))).toBe(0);
  });
});

describe("pointArrowsAtNextItemScript", () => {
  it("is valid JavaScript that carries the turn rule with it", () => {
    const source = pointArrowsAtNextItemScript();
    expect(() => new Function(source)).not.toThrow();
    expect(source).toContain("arrowTurn");
  });
});

describe("unturnedRect", () => {
  const fake = (rect: { top: number; bottom: number; left: number; right: number }, turn?: string) =>
    ({ getBoundingClientRect: () => ({ ...rect, width: rect.right - rect.left, height: rect.bottom - rect.top }), dataset: turn ? { synapseArrowTurn: turn } : {} }) as unknown as HTMLElement;

  it("keeps the box of an arrow we have not turned, or turned half way", () => {
    expect(unturnedRect(fake({ top: 0, bottom: 20, left: 0, right: 100 }))).toEqual({ top: 0, bottom: 20, left: 0, right: 100 });
    expect(unturnedRect(fake({ top: 0, bottom: 20, left: 0, right: 100 }, "180"))).toEqual({ top: 0, bottom: 20, left: 0, right: 100 });
  });

  it("swaps width and height back about the centre for a quarter turn, so a turned arrow measures as it lays out (no flip-flop)", () => {
    expect(unturnedRect(fake({ top: -40, bottom: 60, left: 40, right: 60 }, "90"))).toEqual({ top: 0, bottom: 20, left: 0, right: 100 });
    expect(unturnedRect(fake({ top: -40, bottom: 60, left: 40, right: 60 }, "270"))).toEqual({ top: 0, bottom: 20, left: 0, right: 100 });
  });
});
