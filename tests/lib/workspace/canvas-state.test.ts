import { describe, expect, it, vi } from "vitest";
import {
  clearScreenForBiggerText,
  CANVAS_LIMITS,
  EMPTY_CANVAS,
  arrangeCanvas,
  describeCanvas,
  isCanvasActive,
  makeRoomOnScreen,
  putCanvasElements,
  SCREEN_ROWS,
  readSavedCanvas,
  removeCanvasElements,
  syncSlideElement,
  type CanvasChange,
  type CanvasState,
} from "@/lib/workspace/canvas-state";

function ok(change: CanvasChange): CanvasState {
  if (!change.ok) throw new Error(change.error);
  return change.canvas;
}
const cellOf = (canvas: CanvasState, id: string) => canvas.elements.find((e) => e.id === id)?.cell;

const QUADRATIC = [
  { id: "formula", kind: "equation", title: "Formula", content: "x=\\frac{-b\\pm\\sqrt{b^2-4ac}}{2a}", column: 1, row: 1 },
  { id: "example", kind: "equation", title: "Example", content: "x^2-5x+6=0", column: 2, row: 1 },
  { id: "step_1", title: "Step 1", content: "$$a=1$$ $$b=-5$$ $$c=6$$", column: 3, row: 1 },
  { id: "discriminant", kind: "equation", content: "b^2-4ac=1", column: 1, row: 2 },
  { id: "roots", kind: "equation", content: "x=2,\\ 3", column: 2, row: 2 },
  { id: "check", kind: "equation", content: "(x-2)(x-3)=0", column: 3, row: 2 },
];

describe("putCanvasElements", () => {
  it("names a box that arrived empty, instead of asking for its id", () => {
    for (const [raw, said] of [[null, "null"], ["stack", "string"], [[1], "a list"]] as const) {
      const change = putCanvasElements(EMPTY_CANVAS, [{ id: "first", content: "x" }, raw]);
      expect(change.ok ? "" : change.error).toMatch(new RegExp(`^Box 2 in elements arrived empty \\(${said}\\), not a box`));
    }
  });

  it("refuses an empty or missing list and says the boxes may have been lost on the way", () => {
    for (const raw of [[], "[{\"id\":\"a\"}]", undefined]) {
      const change = putCanvasElements(EMPTY_CANVAS, raw);
      expect(change.ok ? "" : change.error).toMatch(/^elements must be a non-empty list.*send elements as one JSON string instead\.$/);
    }
  });

  it("notes a text box that is a wall of prose, but not a table or a short box", () => {
    const wall = putCanvasElements(EMPTY_CANVAS, [{ id: "wall", content: "one\ntwo\nthree\nfour\nfive" }]);
    expect(wall.ok && wall.notes).toEqual([expect.stringMatching(/^wall: 5 lines of text is a wall to read/)]);
    const table = putCanvasElements(EMPTY_CANVAS, [{ id: "t", content: "Sizes:\n| a | b |\n|---|---|\n| 1 | 2 |\n| 3 | 4 |\n| 5 | 6 |" }]);
    expect(table.ok && table.notes).toBeUndefined();
    const short = putCanvasElements(EMPTY_CANVAS, [{ id: "s", content: "one\n\ntwo\nthree" }]);
    expect(short.ok && short.notes).toBeUndefined();
  });

  it("builds the 3x2 quadratic grid in one call", () => {
    const canvas = ok(putCanvasElements(EMPTY_CANVAS, QUADRATIC, 3, 2));
    expect(canvas.grid).toEqual({ columns: 3, rows: 2 });
    expect(cellOf(canvas, "check")).toEqual({ column: 3, row: 2, columnSpan: 1, rowSpan: 1 });
    expect(canvas.elements.find((e) => e.id === "step_1")?.kind).toBe("text");
    expect(isCanvasActive(canvas)).toBe(true);
  });

  it("updates only the given fields of an existing element", () => {
    const first = ok(putCanvasElements(EMPTY_CANVAS, QUADRATIC, 3, 2));
    const next = ok(putCanvasElements(first, [{ id: "roots", content: "x=2 \\text{ or } x=3" }]));
    const roots = next.elements.find((e) => e.id === "roots")!;
    expect(roots.content).toBe("x=2 \\text{ or } x=3");
    expect(roots.kind).toBe("equation");
    expect(roots.cell).toEqual(cellOf(first, "roots"));
  });

  it("moves an element into an occupied cell and pushes the occupant to the next free cell", () => {
    const first = ok(putCanvasElements(EMPTY_CANVAS, [{ id: "a", column: 1, row: 1 }, { id: "b", column: 2, row: 1 }], 2, 2));
    const next = ok(putCanvasElements(first, [{ id: "b", column: 1, row: 1 }]));
    expect(cellOf(next, "b")).toMatchObject({ column: 1, row: 1 });
    expect(cellOf(next, "a")).toMatchObject({ column: 2, row: 1 });
  });

  it("enlarges an element across two columns without overlapping its neighbours", () => {
    const first = ok(putCanvasElements(EMPTY_CANVAS, QUADRATIC, 3, 2));
    const next = ok(putCanvasElements(first, [{ id: "formula", columnSpan: 2 }]));
    expect(cellOf(next, "formula")).toEqual({ column: 1, row: 1, columnSpan: 2, rowSpan: 1 });
    const taken = new Set<string>();
    for (const { cell } of next.elements) {
      for (let c = cell.column; c < cell.column + cell.columnSpan; c++) {
        expect(taken.has(`${c},${cell.row}`)).toBe(false);
        taken.add(`${c},${cell.row}`);
      }
    }
  });

  it("hides an element without moving the others, and shows it again", () => {
    const first = ok(putCanvasElements(EMPTY_CANVAS, QUADRATIC, 3, 2));
    const hidden = ok(putCanvasElements(first, [{ id: "example", hidden: true }]));
    expect(hidden.elements.find((e) => e.id === "example")?.hidden).toBe(true);
    expect(cellOf(hidden, "roots")).toEqual(cellOf(first, "roots"));
    const shown = ok(putCanvasElements(hidden, [{ id: "example", hidden: false }]));
    expect(shown.elements.find((e) => e.id === "example")?.hidden).toBeUndefined();
    expect(cellOf(shown, "example")).toEqual(cellOf(first, "example"));
  });

  it("shows a hidden box again when its content is rewritten, but not when it is only moved", () => {
    // 2026-12-09 round 4: the model rewrote a hidden box into a quiz and hid the rest, so the screen went blank.
    const hidden = ok(putCanvasElements(ok(putCanvasElements(EMPTY_CANVAS, QUADRATIC, 3, 2)), [{ id: "example", hidden: true }]));
    const moved = ok(putCanvasElements(hidden, [{ id: "example", column: 1, row: 1 }]));
    expect(moved.elements.find((e) => e.id === "example")?.hidden).toBe(true);
    const rewritten = ok(putCanvasElements(hidden, [{ id: "example", content: "Which plate comes off first?" }]));
    expect(rewritten.elements.find((e) => e.id === "example")?.hidden).toBeUndefined();
    const keptHidden = ok(putCanvasElements(hidden, [{ id: "example", content: "Later.", hidden: true }]));
    expect(keptHidden.elements.find((e) => e.id === "example")?.hidden).toBe(true);
  });

  it.each([
    [[], "non-empty list"],
    [[{ id: "has space" }], "needs an id"],
    [[{ id: "a", kind: "hologram" }], "kind must be one of text, equation, code, slide, ui, image, video, chart, diagram, quiz, widget (a got \"hologram\")."],
    [[{ id: "a", column: 0 }], "column of a must be a whole number"],
    [[{ id: "a", row: 1.5 }], "row of a must be a whole number"],
    [[{ id: "a", content: 42 }], "content of a must be text"],
    [[{ id: "a", hidden: "yes" }], "hidden of a must be true or false"],
    [[{ id: "a", content: "x".repeat(CANVAS_LIMITS.contentChars + 1) }], "split it into more elements"],
    ["not a list", "non-empty list"],
  ])("refuses malformed input %#", (items, message) => {
    const change = putCanvasElements(EMPTY_CANVAS, items);
    expect(change.ok).toBe(false);
    if (!change.ok) expect(change.error).toContain(message);
  });

  it("refuses a grid larger than the limits and more elements than the canvas holds", () => {
    expect(putCanvasElements(EMPTY_CANVAS, [{ id: "a" }], 7).ok).toBe(false);
    expect(putCanvasElements(EMPTY_CANVAS, [{ id: "a" }], 2, 13).ok).toBe(false);
    const many = Array.from({ length: CANVAS_LIMITS.elements + 1 }, (_, i) => ({ id: `e${i}` }));
    const change = putCanvasElements(EMPTY_CANVAS, many);
    expect(change.ok).toBe(false);
  });

  it("makes room past the limit by removing the oldest hidden boxes this call did not touch, and names them", () => {
    vi.spyOn(console, "info").mockImplementation(() => {});
    const full = ok(putCanvasElements(EMPTY_CANVAS, Array.from({ length: CANVAS_LIMITS.elements }, (_, i) => ({ id: `e${i}`, hidden: i < 4 }))));
    const change = putCanvasElements(full, [{ id: "e0", content: "kept: touched now" }, { id: "n1" }, { id: "n2" }]);
    expect(change.ok).toBe(true);
    if (!change.ok) return;
    const ids = change.canvas.elements.map((element) => element.id);
    expect(ids).toHaveLength(CANVAS_LIMITS.elements);
    expect(ids).not.toContain("e1");
    expect(ids).not.toContain("e2");
    expect(ids).toEqual(expect.arrayContaining(["e0", "e3", "n1", "n2"]));
    expect(change.notes?.join(" ")).toMatch(/oldest hidden ones were removed: e1, e2/);
  });

  it("still refuses when there are too few hidden boxes to make room", () => {
    const full = ok(putCanvasElements(EMPTY_CANVAS, Array.from({ length: CANVAS_LIMITS.elements }, (_, i) => ({ id: `e${i}`, hidden: i === 0 }))));
    const change = putCanvasElements(full, [{ id: "n1" }, { id: "n2" }]);
    expect(change).toMatchObject({ ok: false, error: expect.stringMatching(/at most 24/) });
    expect(full.elements).toHaveLength(CANVAS_LIMITS.elements);
  });

  it("allows only one slide element", () => {
    const first = ok(putCanvasElements(EMPTY_CANVAS, [{ id: "slide", kind: "slide" }]));
    const change = putCanvasElements(first, [{ id: "page_two", kind: "slide" }]);
    expect(change.ok).toBe(false);
  });
});

describe("arrangeCanvas and removeCanvasElements", () => {
  const grid = ok(putCanvasElements(EMPTY_CANVAS, QUADRATIC, 3, 2));

  it("swaps two elements and keeps their content", () => {
    const swapped = ok(arrangeCanvas(grid, { swap: ["example", "roots"] }));
    expect(cellOf(swapped, "example")).toEqual(cellOf(grid, "roots"));
    expect(cellOf(swapped, "roots")).toEqual(cellOf(grid, "example"));
    expect(swapped.elements.find((e) => e.id === "roots")?.content).toBe("x=2,\\ 3");
  });

  it("refuses a swap with a missing or repeated id and names the real ids", () => {
    const missing = arrangeCanvas(grid, { swap: ["example", "nope"] });
    expect(missing.ok).toBe(false);
    if (!missing.ok) expect(missing.error).toContain("formula, example");
    expect(arrangeCanvas(grid, { swap: ["roots", "roots"] }).ok).toBe(false);
    expect(arrangeCanvas(grid, { swap: "roots" }).ok).toBe(false);
  });

  it("reflows into fewer columns without overlap, growing rows", () => {
    const narrow = ok(arrangeCanvas(grid, { columns: 2 }));
    expect(narrow.grid.columns).toBe(2);
    expect(Math.max(...narrow.elements.map((e) => e.cell.column))).toBeLessThanOrEqual(2);
    expect(new Set(narrow.elements.map((e) => `${e.cell.column},${e.cell.row}`)).size).toBe(6);
  });

  it("removes elements without moving the rest, and refuses unknown ids", () => {
    const removed = ok(removeCanvasElements(grid, ["formula"]));
    expect(removed.elements.map((e) => e.id)).not.toContain("formula");
    expect(cellOf(removed, "example")).toEqual(cellOf(grid, "example"));
    expect(removeCanvasElements(grid, ["ghost"]).ok).toBe(false);
    expect(removeCanvasElements(grid, []).ok).toBe(false);
  });
});

describe("syncSlideElement", () => {
  const grid = ok(putCanvasElements(EMPTY_CANVAS, [{ id: "notes", column: 1, row: 1 }], 2, 1));

  it("adds the slide in a free cell when a page is shown, hides it on hide, and brings it back", () => {
    const shown = syncSlideElement(grid, true);
    expect(shown.elements.find((e) => e.kind === "slide")?.cell).toMatchObject({ column: 2, row: 1 });
    const hidden = syncSlideElement(shown, false);
    expect(hidden.elements.find((e) => e.kind === "slide")?.hidden).toBe(true);
    const back = syncSlideElement(hidden, true);
    expect(back.elements.find((e) => e.kind === "slide")?.hidden).toBeUndefined();
    expect(syncSlideElement(back, true)).toBe(back);
  });
});

describe("describeCanvas and readSavedCanvas", () => {
  it("lists ids, kinds, titles and cells in one line, with no content", () => {
    const canvas = ok(putCanvasElements(EMPTY_CANVAS, [{ id: "formula", kind: "equation", title: "Formula", content: "SECRET", columnSpan: 2 }], 3, 2));
    const line = describeCanvas(canvas);
    expect(line).toBe('Canvas 3 columns x 2 rows: formula [equation] "Formula" column 1, row 1 spanning 2x1.');
    expect(line).not.toContain("SECRET");
    expect(describeCanvas(EMPTY_CANVAS)).toBe("Canvas: empty.");
  });

  it("round-trips a saved canvas, including hidden elements never placed", () => {
    const canvas = ok(putCanvasElements(EMPTY_CANVAS, [...QUADRATIC, { id: "later", hidden: true }], 3, 2));
    expect(readSavedCanvas(JSON.parse(JSON.stringify(canvas)))).toEqual(canvas);
  });

  it.each([null, "junk", { grid: { columns: 99 }, elements: [] }, { grid: { columns: 2, rows: 2 }, elements: [{ id: "bad id" }] }])(
    "falls back to an empty canvas for a corrupt file %#",
    (raw) => {
      expect(readSavedCanvas(raw).elements).toEqual([]);
    },
  );
});

describe("review regressions", () => {
  it("restores a saved canvas whose box was pushed past the cell limit, re-placing only that box", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const saved = {
      grid: { columns: 1, rows: 1 },
      elements: [
        { id: "a", kind: "text", title: "", content: "A", cell: { column: 1, row: 50, columnSpan: 1, rowSpan: 1 } },
        { id: "b", kind: "text", title: "", content: "B", cell: { column: 1, row: 51, columnSpan: 1, rowSpan: 1 } },
      ],
    };
    const restored = readSavedCanvas(saved);
    expect(restored.elements.map((e) => e.id)).toEqual(["a", "b"]);
    expect(restored.elements.find((e) => e.id === "a")?.cell.row).toBe(50);
    expect(warn).not.toHaveBeenCalled();
    warn.mockRestore();
  });

  it("drops only the malformed box from a saved canvas, and says so", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const restored = readSavedCanvas({ grid: { columns: 2, rows: 1 }, elements: [{ id: "good", content: "ok" }, { id: "bad id", content: "x" }] });
    expect(restored.elements.map((e) => e.id)).toEqual(["good"]);
    expect(warn).toHaveBeenCalledWith("[CanvasStore] dropped malformed boxes from a saved canvas", { dropped: 1 });
    warn.mockRestore();
  });

  it("gives the auto slide box an unused id when slide and slide_page are taken", () => {
    const canvas = ok(putCanvasElements(EMPTY_CANVAS, [{ id: "slide", content: "notes" }, { id: "slide_page", content: "more" }], 3, 1));
    const withSlide = syncSlideElement(canvas, true);
    const ids = withSlide.elements.map((e) => e.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(withSlide.elements.find((e) => e.kind === "slide")?.id).toBe("slide_page_2");
  });

  it("refuses a cell index past the limit", () => {
    expect(putCanvasElements(EMPTY_CANVAS, [{ id: "a", row: CANVAS_LIMITS.cellIndex + 1 }]).ok).toBe(false);
  });
});

describe("ui boxes and textSize", () => {
  const STACK = { root: "v", elements: { v: { type: "ArrayView", props: { items: [1, 2], layout: "stack" } } } };

  it("stores a checked ui spec and keeps it when only the title changes", () => {
    const first = ok(putCanvasElements(EMPTY_CANVAS, [{ id: "stack", kind: "ui", data: STACK }]));
    const data = first.elements[0].data;
    expect(data).toMatchObject({ root: "v", elements: { v: { children: [] } } });
    const renamed = ok(putCanvasElements(first, [{ id: "stack", title: "A stack" }]));
    expect(renamed.elements[0].data).toBe(data);
  });

  it("refuses a ui box without data, and data on a text box", () => {
    const missing = putCanvasElements(EMPTY_CANVAS, [{ id: "w", kind: "ui" }]);
    expect(!missing.ok && missing.error).toContain("needs data");
    const stray = putCanvasElements(EMPTY_CANVAS, [{ id: "t", kind: "text", content: "hi", data: STACK }]);
    expect(!stray.ok && stray.error).toContain("data is only for");
  });

  it("passes the spec checker's error back with the box id", () => {
    const bad = putCanvasElements(EMPTY_CANVAS, [{ id: "w", kind: "ui", data: { root: "x", elements: { x: { type: "Nope" } } } }]);
    expect(!bad.ok && bad.error).toMatch(/^w: .*unknown type "Nope"/);
  });

  it("returns notes about dropped props", () => {
    const change = putCanvasElements(EMPTY_CANVAS, [{ id: "w", kind: "ui", data: { root: "t", elements: { t: { type: "Text", props: { text: "a", font: "x" } } } } }]);
    expect(change.ok && change.notes?.[0]).toContain("w: Ignored unknown props: t.font");
  });

  it("drops data when a ui box becomes text", () => {
    const first = ok(putCanvasElements(EMPTY_CANVAS, [{ id: "w", kind: "ui", data: STACK }]));
    const text = ok(putCanvasElements(first, [{ id: "w", kind: "text", content: "plain" }]));
    expect(text.elements[0].data).toBeUndefined();
  });

  it("sets, keeps and resets textSize, and lists it in the summary", () => {
    const big = ok(putCanvasElements(EMPTY_CANVAS, [{ id: "notes", content: "hi", textSize: "large" }]));
    expect(big.elements[0].textSize).toBe("large");
    expect(describeCanvas(big)).toContain("text large");
    expect(ok(putCanvasElements(big, [{ id: "notes", content: "bye" }])).elements[0].textSize).toBe("large");
    expect(ok(putCanvasElements(big, [{ id: "notes", textSize: "normal" }])).elements[0].textSize).toBeUndefined();
    const bad = putCanvasElements(EMPTY_CANVAS, [{ id: "n", textSize: "huge" }]);
    expect(!bad.ok && bad.error).toContain("textSize of n must be one of small, normal, large, xlarge (got \"huge\").");
  });

  it("restores a saved ui box and drops a saved one whose spec no longer checks", () => {
    const saved = ok(putCanvasElements(EMPTY_CANVAS, [{ id: "w", kind: "ui", data: STACK }]));
    const broken = { ...saved, elements: [...saved.elements, { ...saved.elements[0], id: "old", data: { root: "z", elements: {} } }] };
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(readSavedCanvas(JSON.parse(JSON.stringify(broken))).elements.map((e) => e.id)).toEqual(["w"]);
    warn.mockRestore();
  });
});

describe("shorthand kinds", () => {
  it("stores an image box as a one-component spec and reports bad data with the box id", () => {
    const canvas = ok(putCanvasElements(EMPTY_CANVAS, [{ id: "heart", kind: "image", data: { url: "https://upload.wikimedia.org/h.jpg", alt: "Heart" } }]));
    expect(canvas.elements[0].data).toMatchObject({ root: "main", elements: { main: { type: "Image", props: { alt: "Heart" } } } });
    const bad = putCanvasElements(EMPTY_CANVAS, [{ id: "q", kind: "quiz", data: { questions: [] } }]);
    expect(!bad.ok && bad.error).toMatch(/^q: .*questions/);
  });

  it("keeps every shorthand kind when a saved canvas is read back (restart, or GET then PUT)", () => {
    const boxes = [
      { id: "pic", kind: "image", data: { url: "https://upload.wikimedia.org/h.jpg", alt: "Heart" } },
      { id: "clip", kind: "video", data: { url: "https://upload.wikimedia.org/beat.webm" } },
      { id: "bars", kind: "chart", data: { type: "bar", labels: ["A", "B"], series: [{ name: "n", values: [1, 2] }] } },
      { id: "flow", kind: "diagram", data: { nodes: [{ id: "a" }, { id: "b" }], edges: [{ from: "a", to: "b" }] } },
      { id: "check", kind: "quiz", data: { questions: [{ question: "1+1?", options: ["2", "3"], answer: 0 }] } },
    ];
    const saved = ok(putCanvasElements(EMPTY_CANVAS, boxes, 2, 3));
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const restored = readSavedCanvas(JSON.parse(JSON.stringify(saved)));
    expect(warn).not.toHaveBeenCalled();
    warn.mockRestore();
    expect(restored.elements.map((e) => e.id)).toEqual(boxes.map((b) => b.id));
    expect(restored.elements.map((e) => e.data)).toEqual(saved.elements.map((e) => e.data));
  });

  it("still checks a stored-shape spec: a chart box whose spec root is not a Chart is refused", () => {
    const change = putCanvasElements(EMPTY_CANVAS, [{ id: "c", kind: "chart", data: { root: "main", elements: { main: { type: "Text", props: { text: "hi" } } } } }]);
    expect(change.ok).toBe(false);
  });

  it("asks for data when a box becomes a chart without it", () => {
    const first = ok(putCanvasElements(EMPTY_CANVAS, [{ id: "c", content: "text" }]));
    const change = putCanvasElements(first, [{ id: "c", kind: "chart" }]);
    expect(!change.ok && change.error).toContain("data is the Chart props");
  });
});

describe("widget boxes", () => {
  it("takes HTML up to the widget limit, and refuses an empty or oversized one", () => {
    const html = "<canvas id=c></canvas><script>/* draw */</script>";
    expect(ok(putCanvasElements(EMPTY_CANVAS, [{ id: "sim", kind: "widget", content: html }])).elements[0].content).toBe(html);
    expect(ok(putCanvasElements(EMPTY_CANVAS, [{ id: "big", kind: "widget", content: "x".repeat(CANVAS_LIMITS.contentChars + 1) }])).elements[0].kind).toBe("widget");
    const empty = putCanvasElements(EMPTY_CANVAS, [{ id: "w", kind: "widget" }]);
    expect(!empty.ok && empty.error).toContain("content must be the widget's HTML");
    const huge = putCanvasElements(EMPTY_CANVAS, [{ id: "w", kind: "widget", content: "x".repeat(CANVAS_LIMITS.widgetChars + 1) }]);
    expect(!huge.ok && huge.error).toContain("make the widget smaller");
  });

  it("refuses turning a long widget into a text box, since its HTML would pass the text limit", () => {
    const widget = ok(putCanvasElements(EMPTY_CANVAS, [{ id: "w", kind: "widget", content: "x".repeat(CANVAS_LIMITS.contentChars + 1) }]));
    const change = putCanvasElements(widget, [{ id: "w", kind: "text" }]);
    expect(!change.ok && change.error).toContain("split it into more elements");
  });

  it("still holds text boxes to the shorter limit", () => {
    const long = putCanvasElements(EMPTY_CANVAS, [{ id: "t", content: "x".repeat(CANVAS_LIMITS.contentChars + 1) }]);
    expect(!long.ok && long.error).toContain("split it into more elements");
  });
});

describe("clearScreenForBiggerText", () => {
  const two = ok(putCanvasElements(EMPTY_CANVAS, [{ id: "lesson", kind: "text", content: "Push and pop", column: 1, row: 1 }, { id: "check", kind: "text", content: "Who comes off?", column: 1, row: 2 }], 1, 2));

  it("hides the other boxes when a box's words are made large, so it can fill the screen", () => {
    // 2026-12-09 round 4: the stack lesson was made large beside a quiz, and its buttons were cut off.
    const after = ok(putCanvasElements(two, [{ id: "lesson", textSize: "large" }]));
    const cleared = clearScreenForBiggerText(two, after, new Set(["lesson"]));
    expect(cleared).toMatchObject({ hidden: ["check"], enlarged: ["lesson"] });
    expect(cleared.canvas.elements.filter((e) => !e.hidden).map((e) => e.id)).toEqual(["lesson"]);
  });

  it("leaves the screen alone when the size did not grow, or when the others came in the same put", () => {
    const large = ok(putCanvasElements(two, [{ id: "lesson", textSize: "large" }]));
    const again = ok(putCanvasElements(large, [{ id: "lesson", content: "Push, pop, peek" }]));
    expect(clearScreenForBiggerText(large, again, new Set(["lesson"])).hidden).toEqual([]);
    const small = ok(putCanvasElements(two, [{ id: "lesson", textSize: "small" }]));
    expect(clearScreenForBiggerText(two, small, new Set(["lesson"])).hidden).toEqual([]);
    const both = ok(putCanvasElements(two, [{ id: "lesson", textSize: "xlarge" }, { id: "check", content: "Who?" }]));
    expect(clearScreenForBiggerText(two, both, new Set(["lesson", "check"]))).toMatchObject({ hidden: [], enlarged: ["lesson"] });
  });
});

describe("makeRoomOnScreen", () => {
  const rowsOf = (ids: string[]) => ids.map((id, index) => ({ id, kind: id === "slide" ? "slide" : "text", content: id, column: 1, row: index + 1 }));

  it("hides the oldest boxes until the shown ones fit the screen's rows, keeping the ones just put", () => {
    // 2026-12-09 round 4: five full-width boxes in five rows, every one cut off.
    const canvas = ok(putCanvasElements(EMPTY_CANVAS, rowsOf(["stack", "padding", "check", "compiler", "chart"]), 1, 5));
    const room = makeRoomOnScreen(canvas, new Set(["chart"]));
    expect(room.hidden).toEqual(["stack", "padding"]);
    expect(room.canvas.elements.filter((e) => !e.hidden).map((e) => e.id)).toEqual(["check", "compiler", "chart"]);
    expect(room.canvas.elements.find((e) => e.id === "stack")?.content).toBe("stack");
    expect(SCREEN_ROWS).toBe(3);
  });

  it("never hides the document's slide or a box the call put, even when they alone need more rows", () => {
    const canvas = ok(putCanvasElements(EMPTY_CANVAS, rowsOf(["slide", "a", "b", "c"]), 1, 4));
    expect(makeRoomOnScreen(canvas, new Set(["a", "b", "c"])).hidden).toEqual([]);
    expect(makeRoomOnScreen(canvas, new Set(["c"])).hidden).toEqual(["a"]);
  });

  it("leaves a screen that fits, or boxes side by side in few rows, as it was", () => {
    const sideBySide = ok(putCanvasElements(EMPTY_CANVAS, ["a", "b", "c", "d", "e", "f"].map((id, i) => ({ id, kind: "text", content: id, column: (i % 3) + 1, row: Math.floor(i / 3) + 1 })), 3, 2));
    const room = makeRoomOnScreen(sideBySide, new Set());
    expect(room.hidden).toEqual([]);
    expect(room.canvas).toBe(sideBySide);
  });
});
