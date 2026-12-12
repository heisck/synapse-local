import { describe, expect, it } from "vitest";
import { growBoxesIntoEmptyCells, packUsedRows, type BoxNeed } from "@/lib/workspace/fit-canvas-to-screen";
import type { GridCell } from "@/lib/workspace/place-elements-in-grid";
import { CAPTION_ROOM_PX } from "@/lib/workspace/pick-caption-spot";
import {
  SLIDE_BOX_CHROME_PX,
  SLIDE_SHRINK_FOR_CAPTION,
  hugSlideBox,
  layoutFittedBoard,
  reflowedRowHeights,
  slideBoxHeightAtWidth,
} from "@/lib/workspace/place-slide-on-board";

const cell = (column: number, row: number, columnSpan = 1, rowSpan = 1): GridCell => ({ column, row, columnSpan, rowSpan });
const WIDE = 16 / 9;
const pageShape = (size: { width: number; height: number }) => (size.width - SLIDE_BOX_CHROME_PX) / (size.height - SLIDE_BOX_CHROME_PX);
const PICTURES = new Set(["slide", "image", "video", "chart", "diagram"]);

function layout(cells: Record<string, GridCell>, board: { width: number; height: number }, slideAspect?: number, needs: Record<string, BoxNeed> = {}, captionShown?: boolean) {
  const kinds: Record<string, string> = { slide: "slide" };
  return layoutFittedBoard({
    cells: new Map(Object.entries(cells)),
    columns: 12,
    board,
    kindOf: (id) => kinds[id] ?? "text",
    needOf: (id) => needs[id] ?? { full: 300, least: 200 },
    pictureKinds: PICTURES,
    minRow: 60,
    slideAspect,
    captionShown,
  });
}

describe("hugSlideBox", () => {
  it("wraps a wide page in a short space with no band left or right", () => {
    const size = hugSlideBox({ width: 1400, height: 200 }, WIDE);
    expect(size.height).toBe(200);
    expect(size.width).toBeLessThan(1400);
    expect(pageShape(size)).toBeCloseTo(WIDE, 5);
  });

  it("wraps a wide page in a tall space with no band above or below", () => {
    const size = hugSlideBox({ width: 400, height: 900 }, WIDE);
    expect(size.width).toBe(400);
    expect(size.height).toBeCloseTo(slideBoxHeightAtWidth(400, WIDE), 5);
    expect(pageShape(size)).toBeCloseTo(WIDE, 5);
  });

  it("never returns a negative size in a space smaller than its frame", () => {
    const size = hugSlideBox({ width: 10, height: 10 }, WIDE);
    expect(size.width).toBeGreaterThanOrEqual(0);
    expect(size.height).toBeGreaterThanOrEqual(0);
  });
});

describe("layoutFittedBoard", () => {
  it("moves a full-width slide under a tall box to a side column (Hydrogen p3g: a 175 px strip)", () => {
    const result = layout({ notes: cell(1, 1, 12, 4), slide: cell(1, 5, 12) }, { width: 1400, height: 700 }, WIDE);
    expect(result.slide?.side).toBe("right");
    expect(result.columnsTemplate).toBe("repeat(12, minmax(0, 1fr)) 972px");
    expect(result.cells.get("slide")).toEqual(cell(13, 1, 1, 1));
    expect(result.cells.get("notes")).toEqual(cell(1, 1, 12, 1));
    expect(result.rowHeights).toEqual([700]);
    // Most of the width, its own shape: far bigger than the strip it was.
    expect(result.slide!.size.width).toBeCloseTo(971.6, 0);
    expect(pageShape(result.slide!.size)).toBeCloseTo(WIDE, 5);
  });

  it("puts a slide that came first in a left side column and shifts the other boxes right", () => {
    const result = layout({ slide: cell(1, 1, 12), notes: cell(1, 2, 6), quiz: cell(7, 2, 6) }, { width: 1400, height: 700 }, WIDE);
    expect(result.slide?.side).toBe("left");
    expect(result.columnsTemplate).toBe("972px repeat(12, minmax(0, 1fr))");
    expect(result.cells.get("notes")!.column).toBe(2);
    expect(result.cells.get("quiz")!.column).toBe(8);
  });

  it("leaves boxes side by side beside the slide their least width each", () => {
    const result = layout({ a: cell(1, 1, 4), b: cell(5, 1, 4), c: cell(9, 1, 4), slide: cell(1, 2, 12) }, { width: 1400, height: 700 }, WIDE);
    expect(result.slide?.side).toBe("right");
    // Three boxes of 180 px and two gaps: 1400 - 12 - 564.
    expect(result.columnsTemplate).toBe("repeat(12, minmax(0, 1fr)) 824px");
  });

  it("keeps the slide stacked when the boxes beside it would leave it no room", () => {
    const boxes = Object.fromEntries(Array.from({ length: 6 }, (_, i) => [`b${i}`, cell(i * 2 + 1, 1, 2)]));
    const result = layout({ ...boxes, slide: cell(1, 2, 12) }, { width: 1200, height: 700 }, WIDE);
    expect(result.slide?.side).toBeUndefined();
  });

  it("gives a portrait page the full height of a side column", () => {
    const result = layout({ notes: cell(1, 1, 12), slide: cell(1, 2, 12) }, { width: 1400, height: 700 }, 1 / Math.SQRT2);
    expect(result.slide?.side).toBe("right");
    expect(result.slide!.size.height).toBeCloseTo(700, 5);
    expect(result.slide!.size.width).toBeLessThan(971);
  });

  it("keeps a slide stacked on a portrait board, its row as tall as the page at full width", () => {
    const result = layout({ notes: cell(1, 1, 12), slide: cell(1, 2, 12) }, { width: 800, height: 1000 }, WIDE);
    expect(result.slide?.side).toBeUndefined();
    expect(result.slide!.size.width).toBe(800);
    expect(pageShape(result.slide!.size)).toBeCloseTo(WIDE, 5);
  });

  it("lets a stacked slide's row take room a short box does not need", () => {
    const result = layout({ notes: cell(1, 1, 12), slide: cell(1, 2, 12) }, { width: 900, height: 1200 }, WIDE, { notes: { full: 150, least: 100 } });
    // The page at 900 px wide needs ~498 px: the row gets it, not just an equal half of a short board.
    expect(result.rowHeights[1]).toBeGreaterThanOrEqual(slideBoxHeightAtWidth(900, WIDE) - 0.5);
    expect(result.slide!.size.width).toBe(900);
  });

  it("keeps the model's layout when it put a box beside the slide in the same row", () => {
    const result = layout({ slide: cell(1, 1, 8), notes: cell(9, 1, 4) }, { width: 1400, height: 700 }, WIDE);
    expect(result.slide?.side).toBeUndefined();
    expect(result.columnsTemplate).toBe("repeat(12, minmax(0, 1fr))");
    expect(pageShape(result.slide!.size)).toBeCloseTo(WIDE, 5);
  });

  it("keeps a slide that is alone on the board where it is, wrapped to its shape, a little narrower for the reply card", () => {
    // Whole, the page would be 1232 px wide, leaving 168 px: it gives up 136 px (11%) so the card has a corner.
    const result = layout({ slide: cell(1, 1, 12) }, { width: 1400, height: 700 }, WIDE);
    expect(result.slide?.side).toBeUndefined();
    expect(result.slide!.size.width).toBe(1400 - CAPTION_ROOM_PX);
    expect(result.slide!.justify).toBe("end");
    expect(pageShape(result.slide!.size)).toBeCloseTo(WIDE, 5);
  });

  it("moves a page that already leaves the card room to the right of its row, at full size", () => {
    const result = layout({ slide: cell(1, 1, 12) }, { width: 1800, height: 600 }, WIDE);
    expect(result.slide!.size.height).toBe(600);
    expect(result.slide!.justify).toBe("end");
    expect(1800 - result.slide!.size.width).toBeGreaterThanOrEqual(CAPTION_ROOM_PX);
  });

  it("keeps the page whole and centred when making room for the card would shrink it by more than a fifth", () => {
    const whole = hugSlideBox({ width: 700, height: 2000 }, WIDE);
    const result = layout({ slide: cell(1, 1, 12) }, { width: 700, height: 2000 }, WIDE);
    expect(result.slide!.size).toEqual(whole);
    expect(result.slide!.justify).toBe("center");
    expect(700 * (1 - SLIDE_SHRINK_FOR_CAPTION)).toBeLessThan(CAPTION_ROOM_PX);
  });

  it("weighs the side column against the stacked page as shrunk for the card, not as it was before (Astra review, 2026-12-12)", () => {
    const cells = { notes: cell(1, 1, 12), slide: cell(1, 2, 12) };
    const needs = { notes: { full: 120, least: 80 } };
    const withCard = layout(cells, { width: 900, height: 520 }, WIDE, needs, true);
    const withoutCard = layout(cells, { width: 900, height: 520 }, WIDE, needs, false);
    // Whole, the stacked page beats the side column; shrunk to leave the card room, it no longer does.
    expect(withoutCard.slide?.side).toBeUndefined();
    expect(withCard.slide?.side).toBe("right");
    expect(withCard.slide!.size.width).toBeLessThan(withoutCard.slide!.size.width);
  });

  it("keeps the page whole and centred when no reply card shows", () => {
    const result = layout({ slide: cell(1, 1, 12) }, { width: 1400, height: 700 }, WIDE, {}, false);
    expect(result.slide!.size).toEqual(hugSlideBox({ width: 1400, height: 700 }, WIDE));
    expect(result.slide!.justify).toBeUndefined();
  });

  it("keeps a page between other rows whole: the card sits at the board's top or bottom, never beside it (review, 2026-12-12)", () => {
    const needs = { notes: { full: 120, least: 80 }, more: { full: 120, least: 80 } };
    const middle = layout({ notes: cell(1, 1, 12), slide: cell(1, 2, 12), more: cell(1, 3, 12) }, { width: 1400, height: 1400 }, WIDE, needs);
    expect(middle.slide!.justify).toBeUndefined();
    expect(middle.slide!.size.width).toBe(1400);
    const last = layout({ notes: cell(1, 1, 12), slide: cell(1, 2, 12) }, { width: 1400, height: 1400 }, WIDE, needs);
    expect(last.slide!.justify).toBeDefined(); // weighed for the card, unlike the page in the middle
  });

  it("does not move a page that shares its rows with other boxes", () => {
    const result = layout({ notes: cell(1, 1, 6), slide: cell(7, 1, 6) }, { width: 1400, height: 700 }, WIDE);
    expect(result.slide!.justify).toBeUndefined();
  });

  it("without the page's shape, packs the boards as before and treats the slide as a picture", () => {
    const cells = new Map(Object.entries({ notes: cell(1, 1, 12, 4), slide: cell(1, 5, 12) }));
    const result = layout(Object.fromEntries(cells), { width: 1400, height: 700 });
    const packed = packUsedRows(cells);
    expect(result.cells).toEqual(growBoxesIntoEmptyCells(packed.cells, 12));
    expect(result.slide).toBeUndefined();
    expect(result.columnsTemplate).toBe("repeat(12, minmax(0, 1fr))");
  });

  it("ignores a page shape that is zero or not a number", () => {
    expect(layout({ notes: cell(1, 1, 12), slide: cell(1, 2, 12) }, { width: 1400, height: 700 }, 0).slide).toBeUndefined();
    expect(layout({ notes: cell(1, 1, 12), slide: cell(1, 2, 12) }, { width: 1400, height: 700 }, Number.NaN).slide).toBeUndefined();
  });
});

describe("reflowedRowHeights", () => {
  it("gives a row the page has to itself the page's height at that width", () => {
    const cells = new Map(Object.entries({ notes: cell(1, 1), slide: cell(1, 2) }));
    expect(reflowedRowHeights(cells, 2, 240, { id: "slide", width: 360, aspect: WIDE })).toEqual([240, slideBoxHeightAtWidth(360, WIDE)]);
  });

  it("keeps the row height when another box shares the page's row", () => {
    const cells = new Map(Object.entries({ notes: cell(1, 1), slide: cell(2, 1) }));
    expect(reflowedRowHeights(cells, 1, 240, { id: "slide", width: 180, aspect: WIDE })).toEqual([240]);
  });
});
