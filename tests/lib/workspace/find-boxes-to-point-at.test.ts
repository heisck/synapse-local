import { describe, expect, it } from "vitest";
import type { CanvasElement, CanvasState } from "@/lib/workspace/canvas-state";
import { findBoxesToPointAt } from "@/lib/workspace/find-boxes-to-point-at";

const box = (id: string, content = id, extra: Partial<CanvasElement> = {}): CanvasElement => ({
  id, kind: "text", title: "", content, cell: { column: 1, row: 1, columnSpan: 1, rowSpan: 1 }, ...extra,
});
const board = (...elements: CanvasElement[]): CanvasState => ({ grid: { columns: 2, rows: 2 }, elements });

describe("findBoxesToPointAt", () => {
  it("points at a box added beside boxes that stayed", () => {
    expect(findBoxesToPointAt(board(box("a")), board(box("a"), box("b")))).toEqual(["b"]);
  });

  it("points at a box whose content changed", () => {
    expect(findBoxesToPointAt(board(box("a"), box("b")), board(box("a"), box("b", "new words")))).toEqual(["b"]);
  });

  it("points at a box shown again after being hidden", () => {
    expect(findBoxesToPointAt(board(box("a"), box("b", "b", { hidden: true })), board(box("a"), box("b")))).toEqual(["b"]);
  });

  it("points at nothing on a whole new board, an empty one or the first board", () => {
    expect(findBoxesToPointAt(board(box("a")), board(box("c"), box("d")))).toEqual([]);
    expect(findBoxesToPointAt(board(box("a")), board())).toEqual([]);
    expect(findBoxesToPointAt(null, board(box("a")))).toEqual([]);
  });

  it("does not point at a box that only moved, or at the slide", () => {
    const moved = box("b", "b", { cell: { column: 2, row: 1, columnSpan: 1, rowSpan: 1 } });
    expect(findBoxesToPointAt(board(box("a"), box("b")), board(box("a"), moved))).toEqual([]);
    expect(findBoxesToPointAt(board(box("a")), board(box("a"), box("s", "", { kind: "slide" })))).toEqual([]);
  });
});
