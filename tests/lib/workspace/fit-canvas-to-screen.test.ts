import { describe, expect, it } from "vitest";
import { FIT_SCALE_LIMITS, nextFitScale, packUsedRows } from "@/lib/workspace/fit-canvas-to-screen";
import type { GridCell } from "@/lib/workspace/place-elements-in-grid";

const cell = (row: number, rowSpan = 1, column = 1, columnSpan = 1): GridCell => ({ row, rowSpan, column, columnSpan });

describe("packUsedRows", () => {
  it("moves a quiz left in rows 5-6 to the top when the boxes above it are hidden", () => {
    const packed = packUsedRows(new Map([["quiz", cell(5, 2, 1, 2)]]));
    expect(packed.rows).toBe(2);
    expect(packed.cells.get("quiz")).toEqual(cell(1, 2, 1, 2));
  });

  it("drops an empty row between boxes but keeps order, spans and columns", () => {
    const packed = packUsedRows(new Map([["a", cell(1, 2)], ["b", cell(1, 1, 2)], ["c", cell(4, 1, 2)]]));
    expect(packed.rows).toBe(3);
    expect(packed.cells.get("a")).toEqual(cell(1, 2));
    expect(packed.cells.get("b")).toEqual(cell(1, 1, 2));
    expect(packed.cells.get("c")).toEqual(cell(3, 1, 2));
  });

  it("gives one row for an empty screen", () => {
    expect(packUsedRows(new Map()).rows).toBe(1);
  });
});

describe("nextFitScale", () => {
  it("grows short content to fill a tall box, up to the largest scale", () => {
    expect(nextFitScale({ boxWidth: 1000, boxHeight: 600, contentWidth: 1000, contentHeight: 100, scale: 1 })).toBe(FIT_SCALE_LIMITS.max);
    expect(nextFitScale({ boxWidth: 1000, boxHeight: 600, contentWidth: 1000, contentHeight: 400, scale: 1 })).toBeCloseTo(Math.sqrt(1.5), 2);
  });

  it("shrinks content taller than its box to fit at once, but never below the smallest readable scale", () => {
    expect(nextFitScale({ boxWidth: 500, boxHeight: 300, contentWidth: 500, contentHeight: 400, scale: 1 })).toBe(0.75);
    expect(nextFitScale({ boxWidth: 500, boxHeight: 100, contentWidth: 500, contentHeight: 1000, scale: 1 })).toBe(FIT_SCALE_LIMITS.min);
  });

  it("settles on fixed-size content within a few steps instead of swinging", () => {
    let scale = 1;
    for (let step = 0; step < 6; step += 1) scale = nextFitScale({ boxWidth: 800, boxHeight: 500, contentWidth: 800 / scale, contentHeight: 400, scale });
    expect(scale * 400).toBeGreaterThan(500 * 0.94);
    expect(scale * 400).toBeLessThanOrEqual(500 * 1.03);
  });

  it("never stays a few pixels too tall: a stack that grows as the learner pushes ends up fitting exactly", () => {
    let scale = 1.45;
    for (const height of [300, 340, 380, 420, 460]) {
      for (let step = 0; step < 3; step += 1) scale = nextFitScale({ boxWidth: 600, boxHeight: 400, contentWidth: 600 / scale, contentHeight: height, scale });
      expect(height * scale).toBeLessThanOrEqual(400);
      expect(height * scale).toBeGreaterThan(400 * 0.9);
    }
  });

  it("keeps a scale that overflows by less than a pixel", () => {
    expect(nextFitScale({ boxWidth: 600, boxHeight: 400, contentWidth: 600, contentHeight: 400.3, scale: 1 })).toBe(1);
  });

  it("shrinks content wider than its box until it fits across", () => {
    expect(nextFitScale({ boxWidth: 400, boxHeight: 600, contentWidth: 500, contentHeight: 200, scale: 1 })).toBeCloseTo(0.8, 2);
  });

  it("keeps the scale when the change would be tiny, and when nothing is measured yet", () => {
    expect(nextFitScale({ boxWidth: 1000, boxHeight: 600, contentWidth: 1000, contentHeight: 590, scale: 1 })).toBe(1);
    expect(nextFitScale({ boxWidth: 0, boxHeight: 0, contentWidth: 0, contentHeight: 0, scale: 1.2 })).toBe(1.2);
  });
});
