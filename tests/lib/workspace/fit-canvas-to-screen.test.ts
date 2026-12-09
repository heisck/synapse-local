import { describe, expect, it } from "vitest";
import { FIT_SCALE_LIMITS, growBoxesIntoEmptyCells, nextFitScale, packUsedRows, widgetFitScript } from "@/lib/workspace/fit-canvas-to-screen";
import { placeElementsInGrid, type GridCell } from "@/lib/workspace/place-elements-in-grid";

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

describe("growBoxesIntoEmptyCells", () => {
  const cell = (column: number, row: number, columnSpan: number, rowSpan = 1): GridCell => ({ column, row, columnSpan, rowSpan });
  const overlaps = (a: GridCell, b: GridCell) =>
    a.column < b.column + b.columnSpan && b.column < a.column + a.columnSpan && a.row < b.row + b.rowSpan && b.row < a.row + a.rowSpan;

  it("stretches a lone half-width box across every column", () => {
    expect(growBoxesIntoEmptyCells(new Map([["demo", cell(1, 1, 3)]]), 6).get("demo")).toEqual(cell(1, 1, 6));
  });

  it("shares the full width between boxes side by side, in the ratio the model gave", () => {
    const out = growBoxesIntoEmptyCells(new Map([["a", cell(1, 1, 1)], ["b", cell(2, 1, 2)]]), 6);
    expect(out.get("a")).toEqual(cell(1, 1, 2));
    expect(out.get("b")).toEqual(cell(3, 1, 4));
  });

  it("closes a gap between two boxes and keeps their order", () => {
    const out = growBoxesIntoEmptyCells(new Map([["b", cell(5, 1, 2)], ["a", cell(1, 1, 2)]]), 6);
    expect(out.get("a")).toEqual(cell(1, 1, 3));
    expect(out.get("b")).toEqual(cell(4, 1, 3));
  });

  it("grows a short box down into the empty quadrant beside a tall one", () => {
    const out = growBoxesIntoEmptyCells(new Map([["tall", cell(1, 1, 3, 2)], ["short", cell(4, 1, 3)]]), 6);
    expect(out.get("tall")).toEqual(cell(1, 1, 3, 2));
    expect(out.get("short")).toEqual(cell(4, 1, 3, 2));
  });

  it("fills the hole a 2x2 grid with three boxes leaves", () => {
    const out = growBoxesIntoEmptyCells(new Map([["a", cell(1, 1, 3)], ["b", cell(4, 1, 3)], ["c", cell(1, 2, 3)]]), 6);
    expect(out.get("c")).toEqual(cell(1, 2, 6));
    expect(out.get("a")).toEqual(cell(1, 1, 3));
  });

  it("never grows a box into another box", () => {
    const out = growBoxesIntoEmptyCells(new Map([["a", cell(1, 1, 2, 2)], ["b", cell(3, 2, 4)]]), 6);
    expect(overlaps(out.get("a")!, out.get("b")!)).toBe(false);
  });

  it("returns an empty map for an empty board and leaves the input untouched", () => {
    expect(growBoxesIntoEmptyCells(new Map(), 6).size).toBe(0);
    const input = new Map([["a", cell(1, 1, 2)]]);
    growBoxesIntoEmptyCells(input, 6);
    expect(input.get("a")).toEqual(cell(1, 1, 2));
  });

  it("keeps 200 random layouts inside the grid with no two boxes overlapping and no box smaller than asked", () => {
    let seed = 7;
    const random = (n: number) => { seed = (seed * 1103515245 + 12345) % 2147483648; return 1 + (seed % n); };
    for (let run = 0; run < 200; run += 1) {
      const columns = random(6);
      const placed = placeElementsInGrid({ columns, rows: 3 }, Array.from({ length: random(6) }, (_, i) => ({ id: `e${i}`, cell: { column: random(columns), row: random(3), columnSpan: random(2), rowSpan: random(2) } }))).cells;
      const out = growBoxesIntoEmptyCells(packUsedRows(placed).cells, columns);
      const cells = [...out.values()];
      cells.forEach((c, i) => {
        expect(c.column).toBeGreaterThanOrEqual(1);
        expect(c.column + c.columnSpan - 1).toBeLessThanOrEqual(columns);
        cells.slice(i + 1).forEach((other) => expect(overlaps(c, other)).toBe(false));
      });
    }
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

describe("widgetFitScript", () => {
  it("is a script that parses on its own and carries the same scaling rule as the board", () => {
    const script = widgetFitScript();
    expect(() => new Function(script)).not.toThrow();
    const source = script.match(/const nextFitScale = ([\s\S]*?);\n  const limits/)![1];
    const copied = new Function(`return (${source});`)() as typeof nextFitScale;
    const cases = [
      { boxWidth: 600, boxHeight: 400, contentWidth: 600, contentHeight: 150, scale: 1 },
      { boxWidth: 600, boxHeight: 400, contentWidth: 400, contentHeight: 300, scale: 1.5 },
      { boxWidth: 600, boxHeight: 400, contentWidth: 700, contentHeight: 100, scale: 1 },
      { boxWidth: 600, boxHeight: 400, contentWidth: 600, contentHeight: 900, scale: 1 },
    ];
    for (const measurement of cases) expect(copied(measurement, FIT_SCALE_LIMITS)).toBe(nextFitScale(measurement, FIT_SCALE_LIMITS));
  });
});

