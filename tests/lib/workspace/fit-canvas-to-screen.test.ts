import { describe, expect, it } from "vitest";
import { FIT_SCALE_LIMITS, PICTURE_ROW_MIN_SHARE, boxNeedAfterMeasure, columnsThatFit, growBoxesIntoEmptyCells, measureRowNeeds, nextFitScale, packUsedRows, shareRowHeights, widgetFitScript } from "@/lib/workspace/fit-canvas-to-screen";
import { placeElementsInGrid, type GridCell } from "@/lib/workspace/place-elements-in-grid";

const cell = (row: number, rowSpan = 1, column = 1, columnSpan = 1): GridCell => ({ row, rowSpan, column, columnSpan });

describe("packUsedRows", () => {
  it("moves a quiz left in rows 5-6 to the top when the boxes above it are hidden", () => {
    const packed = packUsedRows(new Map([["quiz", cell(5, 2, 1, 2)]]));
    expect(packed.rows).toBe(1);
    expect(packed.cells.get("quiz")).toEqual(cell(1, 1, 1, 2));
  });

  it("makes rows no box divides one row, so a box spanning 4 rows over the slide does not leave it a strip (Hydrogen p3g)", () => {
    const packed = packUsedRows(new Map([["box", cell(1, 4, 1, 2)], ["slide", cell(5)]]));
    expect(packed.rows).toBe(2);
    expect(packed.cells.get("box")).toEqual(cell(1, 1, 1, 2));
    expect(packed.cells.get("slide")).toEqual(cell(2));
  });

  it("keeps a span that other boxes divide", () => {
    const packed = packUsedRows(new Map([["tall", cell(1, 2)], ["top", cell(1, 1, 2)], ["bottom", cell(2, 1, 2)]]));
    expect(packed.rows).toBe(2);
    expect(packed.cells.get("tall")).toEqual(cell(1, 2));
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

describe("measureRowNeeds", () => {
  const PICTURES = new Set(["slide", "image"]);
  const kinds: Record<string, string> = { lab: "text", slide: "slide", pic: "image", page: "widget", tall: "text" };
  const needs: Record<string, { full: number; least: number }> = { lab: { full: 422, least: 310 }, tall: { full: 600, least: 440 } };
  const measure = (cells: Array<[string, GridCell]>, rows: number) => measureRowNeeds(new Map(cells), rows, (id) => kinds[id], (id) => needs[id], PICTURES);

  it("marks a row of pictures only as able to lend (null) and keeps a text box's needs", () => {
    expect(measure([["lab", cell(1)], ["slide", cell(2)]], 2)).toEqual([{ full: 422, least: 310, hold: false }, null]);
  });

  it("holds a row with a box not measured yet, even when it shares the row with a picture", () => {
    expect(measure([["pic", cell(1)], ["page", cell(1, 1, 2)], ["slide", cell(2)]], 2)).toEqual([{ full: 0, least: 0, hold: true }, null]);
  });

  it("splits a box spanning two rows into an equal need per row and keeps the larger need in a shared row", () => {
    expect(measure([["tall", cell(1, 2)], ["lab", cell(2, 1, 2)], ["slide", cell(3)]], 3)).toEqual([
      { full: 300, least: 220, hold: false },
      { full: 422, least: 310, hold: false },
      null,
    ]);
  });
});

describe("shareRowHeights", () => {
  const need = (full: number, least = full, hold = false) => ({ full, least, hold });

  it("shares equally when no row needs more than its share", () => {
    expect(shareRowHeights(600, [need(100), null])).toEqual([300, 300]);
  });

  it("gives a lab over the slide the room it needs on a short screen (2026-12-09: cut off at 0.7x on 1440x700)", () => {
    // Board 540 px with one 12 px gap; the lab needs 422 px at full size.
    const [lab, slide] = shareRowHeights(528, [need(422, 300), null]);
    expect(lab).toBeCloseTo(264 + 264 * (1 - PICTURE_ROW_MIN_SHARE));
    expect(slide).toBeCloseTo(264 * PICTURE_ROW_MIN_SHARE);
    expect(lab + slide).toBeCloseTo(528);
  });

  it("takes only what is needed when the pictures can give more", () => {
    expect(shareRowHeights(728, [need(422), null])).toEqual([422, 306]);
  });

  it("lets a row of text or a widget lend what it doesn't need at full size", () => {
    expect(shareRowHeights(600, [need(400, 280), need(200, 140)])).toEqual([400, 200]);
  });

  it("never takes height from a held row (a box in it not measured yet)", () => {
    expect(shareRowHeights(600, [need(500, 290), need(0, 0, true)])).toEqual([300, 300]);
  });

  it("then shrinks rows toward their smallest readable size so a row short of its own can have it", () => {
    // Full sizes 474 + 326 don't fit 640; the lab still needs 347 at its smallest, the widget gives down to 243.
    const [lab, widget] = shareRowHeights(640, [need(474, 347), need(326, 243)]);
    expect(lab).toBeCloseTo(347);
    expect(widget).toBeCloseTo(293);
  });

  it("keeps each row's smallest readable size when even those don't fit, so the board scrolls instead of a box (1440x700, lab over the heart widget)", () => {
    expect(shareRowHeights(532, [need(474, 347), need(326, 243)])).toEqual([347, 243]);
  });

  it("splits what the pictures can give between needy rows by how much more each needs", () => {
    const heights = shareRowHeights(900, [need(400, 280), need(500, 350), null]);
    expect(heights[2]).toBeCloseTo(150);
    expect(heights[0]).toBeCloseTo(300 + 150 * (100 / 300));
    expect(heights[1]).toBeCloseTo(300 + 150 * (200 / 300));
  });

  it("returns no rows for no rows", () => {
    expect(shareRowHeights(500, [])).toEqual([]);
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

describe("boxNeedAfterMeasure", () => {
  const at = (scale: number, contentHeight: number, width = 600) => ({ chrome: 50, contentHeight, width, scale, fullScale: 1, minScale: 0.7 });

  it("projects the full and smallest heights from the current scale", () => {
    const need = boxNeedAfterMeasure(at(1, 200), null);
    expect([need.full, need.least, need.smallest]).toEqual([250, 190, null]);
  });

  // 2026-12-09 replay: a fractions quiz is 204 px unscaled at 0.7× (143 px shown) but 198 px at 0.76×, so projecting from
  // 0.76× said 189 px and its row shrank under it again.
  it("keeps the height measured at the smallest scale as the least, even when measured larger later", () => {
    const atSmallest = boxNeedAfterMeasure(at(0.7, 204), null);
    expect(atSmallest.least).toBeCloseTo(192.8);
    const later = boxNeedAfterMeasure(at(0.76, 198), atSmallest.smallest);
    expect(later.least).toBeCloseTo(192.8);
    expect(later.full).toBe(248);
  });

  it("forgets the smallest measurement when the box's width changes, since the content wraps anew", () => {
    const atSmallest = boxNeedAfterMeasure(at(0.7, 204), null);
    const wider = boxNeedAfterMeasure(at(0.76, 150, 900), atSmallest.smallest);
    expect([wider.least, wider.smallest]).toEqual([155, null]);
  });

  it("forgets the smallest measurement when the learner's text size changes the smallest scale", () => {
    const large = boxNeedAfterMeasure({ chrome: 50, contentHeight: 200, width: 600, scale: 1.25, fullScale: 1.25, minScale: 1.25 }, null);
    expect(large.smallest?.height).toBe(300);
    const normal = boxNeedAfterMeasure(at(1, 200), large.smallest);
    expect([normal.least, normal.smallest]).toEqual([190, null]);
  });

  it("takes the projection when content grew past the smallest measurement (an answered quiz)", () => {
    const atSmallest = boxNeedAfterMeasure(at(0.7, 204), null);
    expect(boxNeedAfterMeasure(at(0.76, 260), atSmallest.smallest).least).toBeCloseTo(232);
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

  /** Runs the real script on a fake page whose unzoomed size at each zoom comes from `layout`, and returns the zoom it settles on. */
  function settle(layout: (zoom: number) => { height: number; width: number }, frame = { width: 1335, height: 623 }, bodyMargin = 0) {
    const body = {
      style: { zoom: "" }, dataset: {} as Record<string, string>, children: [], querySelectorAll: () => [],
      get zoomNow() { return Number(this.style.zoom || 1); },
      getBoundingClientRect() { return { height: layout(this.zoomNow).height * this.zoomNow }; },
      get scrollWidth() { return Math.max(this.clientWidth, layout(this.zoomNow).width); },
      get clientWidth() { return Math.floor(frame.width / this.zoomNow); },
    };
    const listeners: Record<string, () => void> = {};
    class FakeResizeObserver { observe() {} }
    const getComputedStyle = () => ({ marginTop: `${bodyMargin}px`, marginBottom: `${bodyMargin}px` });
    class FakeMutationObserver { observe() {} }
    new Function("addEventListener", "innerWidth", "innerHeight", "document", "ResizeObserver", "MutationObserver", "getComputedStyle", widgetFitScript())(
      (name: string, run: () => void) => { listeners[name] = run; }, frame.width, frame.height, { body }, FakeResizeObserver, FakeMutationObserver, getComputedStyle);
    listeners.load();
    listeners.resize();
    return body.zoomNow;
  }

  it("stops growing a widget before its wrapping row puts the last cell on a second line", () => {
    // 2026-12-09 eval: ten 70px cells in a wrapping row fit across up to about 1.7x; past that the 10th cell wrapped.
    const zoom = settle((z) => ({ height: z * 772 > 1335 ? 400 : 300, width: 700 }));
    expect(zoom).toBeLessThanOrEqual(1335 / 772);
    expect(zoom).toBeGreaterThan(1.5);
  });

  it("counts the body's own margins, which zoom with it, so a grown widget isn't left a few pixels too tall", () => {
    // 2026-12-09 replay: body{margin:8px}, 186 px of content, a 300 px frame.
    const zoom = settle(() => ({ height: 186, width: 400 }), { width: 660, height: 300 }, 8);
    expect(zoom * (186 + 16)).toBeLessThanOrEqual(300);
  });

  it("still grows a widget that only magnifies to fill its box", () => {
    expect(settle(() => ({ height: 300, width: 600 }))).toBeGreaterThan(1.9);
  });

  it("shrinks a widget wider than its frame until it fits across", () => {
    const zoom = settle(() => ({ height: 200, width: 1600 }));
    expect(zoom * 1600).toBeLessThanOrEqual(1335 + 1);
  });
});


describe("columnsThatFit", () => {
  it("gives a phone one column and a wider board as many 180 px columns as fit", () => {
    expect(columnsThatFit(390)).toBe(1);
    expect(columnsThatFit(479)).toBe(1);
    expect(columnsThatFit(480)).toBe(2);
    expect(columnsThatFit(768)).toBe(4);
    expect(columnsThatFit(1440)).toBe(7);
  });
});
