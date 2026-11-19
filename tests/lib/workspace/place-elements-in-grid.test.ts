import { describe, expect, it } from "vitest";
import { placeElementsInGrid, swapElementCells, type GridCell } from "@/lib/workspace/place-elements-in-grid";

function expectNoOverlapInside(columns: number, cells: Map<string, GridCell>) {
  const seen = new Map<string, string>();
  for (const [id, cell] of cells) {
    expect(cell.column).toBeGreaterThanOrEqual(1);
    expect(cell.column + cell.columnSpan - 1).toBeLessThanOrEqual(columns);
    for (let r = cell.row; r < cell.row + cell.rowSpan; r++) {
      for (let c = cell.column; c < cell.column + cell.columnSpan; c++) {
        const key = `${c},${r}`;
        expect(seen.get(key), `${id} overlaps ${seen.get(key)} at ${key}`).toBeUndefined();
        seen.set(key, id);
      }
    }
  }
}

const at = (column: number, row: number, columnSpan = 1, rowSpan = 1) => ({ column, row, columnSpan, rowSpan });

describe("placeElementsInGrid", () => {
  it("returns an empty placement for no elements", () => {
    const placed = placeElementsInGrid({ columns: 3, rows: 2 }, []);
    expect(placed.cells.size).toBe(0);
    expect(placed.grid).toEqual({ columns: 3, rows: 2 });
  });

  it("keeps requested cells when they are free, as in the 3x2 quadratic grid", () => {
    const ids = ["formula", "example", "step_1", "discriminant", "roots", "check"];
    const elements = ids.map((id, i) => ({ id, cell: at((i % 3) + 1, Math.floor(i / 3) + 1) }));
    const placed = placeElementsInGrid({ columns: 3, rows: 2 }, elements);
    elements.forEach(({ id, cell }) => expect(placed.cells.get(id)).toEqual(cell));
  });

  it("bumps a clashing element to the next free cell after the one it asked for", () => {
    const placed = placeElementsInGrid({ columns: 3, rows: 2 }, [
      { id: "a", cell: at(2, 1) },
      { id: "b", cell: at(2, 1) },
    ]);
    expect(placed.cells.get("a")).toEqual(at(2, 1));
    expect(placed.cells.get("b")).toEqual(at(3, 1));
  });

  it("lets priority elements keep their cell and moves the occupant", () => {
    const placed = placeElementsInGrid({ columns: 2, rows: 1 }, [
      { id: "old", cell: at(1, 1) },
      { id: "moved", cell: at(1, 1) },
    ], ["moved"]);
    expect(placed.cells.get("moved")).toEqual(at(1, 1));
    expect(placed.cells.get("old")).toEqual(at(2, 1));
  });

  it("clamps a cell past the right edge and a span wider than the grid", () => {
    const placed = placeElementsInGrid({ columns: 3, rows: 2 }, [
      { id: "edge", cell: at(9, 1, 2) },
      { id: "wide", cell: at(1, 2, 8) },
    ]);
    expect(placed.cells.get("edge")).toEqual(at(2, 1, 2));
    expect(placed.cells.get("wide")).toEqual(at(1, 2, 3));
    expectNoOverlapInside(3, placed.cells);
  });

  it("grows rows past a full grid so the canvas scrolls instead of overlapping", () => {
    const elements = Array.from({ length: 7 }, (_, i) => ({ id: `e${i}` }));
    const placed = placeElementsInGrid({ columns: 3, rows: 2 }, elements);
    expect(placed.grid.rows).toBe(3);
    expect(placed.cells.get("e6")).toEqual(at(1, 3));
    expectNoOverlapInside(3, placed.cells);
  });

  it("auto-places elements with malformed cells from the top left", () => {
    const placed = placeElementsInGrid({ columns: "x", rows: -4 }, [
      { id: "a", cell: { column: "two", row: Number.NaN, columnSpan: -1, rowSpan: null } },
      { id: "b", cell: { column: 1 } },
    ]);
    expect(placed.grid.columns).toBe(1);
    expect(placed.cells.get("a")).toEqual(at(1, 1));
    expect(placed.cells.get("b")).toEqual(at(1, 2));
  });

  it("caps columns at six and ignores a duplicate id", () => {
    const placed = placeElementsInGrid({ columns: 40, rows: 1 }, [
      { id: "a", cell: at(5, 1) },
      { id: "a", cell: at(1, 1) },
    ]);
    expect(placed.grid.columns).toBe(6);
    expect(placed.cells.size).toBe(1);
    expect(placed.cells.get("a")).toEqual(at(5, 1));
  });

  it("places 200 mixed-span elements without overlap", () => {
    const elements = Array.from({ length: 200 }, (_, i) => ({ id: `e${i}`, cell: at((i * 7) % 5 + 1, (i % 13) + 1, (i % 3) + 1, (i % 2) + 1) }));
    const placed = placeElementsInGrid({ columns: 4, rows: 3 }, elements);
    expect(placed.cells.size).toBe(200);
    expectNoOverlapInside(4, placed.cells);
  });
});

describe("swapElementCells", () => {
  const elements = [
    { id: "a", cell: at(1, 1, 2) },
    { id: "b", cell: at(3, 2) },
    { id: "c", cell: at(1, 2) },
  ];

  it("swaps positions and keeps each element's span and other fields", () => {
    const swapped = swapElementCells(elements, "a", "b");
    expect(swapped?.find((e) => e.id === "a")?.cell).toEqual(at(3, 2, 2));
    expect(swapped?.find((e) => e.id === "b")?.cell).toEqual(at(1, 1));
    expect(swapped?.find((e) => e.id === "c")).toBe(elements[2]);
  });

  it("returns null for a missing id", () => {
    expect(swapElementCells(elements, "a", "missing")).toBeNull();
  });

  it("leaves a valid grid once re-placed with the swapped pair first", () => {
    const swapped = swapElementCells(elements, "a", "b")!;
    const placed = placeElementsInGrid({ columns: 3, rows: 2 }, swapped, ["a", "b"]);
    expectNoOverlapInside(3, placed.cells);
    expect(placed.cells.get("b")).toEqual(at(1, 1));
  });
});
