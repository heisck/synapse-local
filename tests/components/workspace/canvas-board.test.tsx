// @vitest-environment jsdom
import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CanvasBoard, scrollBoxIntoBoard } from "@/components/workspace/canvas-board";
import { EMPTY_CANVAS, putCanvasElements, type CanvasState } from "@/lib/workspace/canvas-state";

function canvasOf(items: unknown[], columns = 3, rows = 2): CanvasState {
  const change = putCanvasElements(EMPTY_CANVAS, items, columns, rows);
  if (!change.ok) throw new Error(change.error);
  return change.canvas;
}
const GRID = canvasOf([
  { id: "formula", kind: "equation", title: "Formula", content: "$$x=\\frac{-b}{2a}$$", column: 1, row: 1 },
  { id: "code_box", kind: "code", title: "Code", content: "print(1)", column: 2, row: 1 },
  { id: "notes", title: "Notes", content: "First **step**.\n\nThen $a=1$.", column: 3, row: 1 },
  { id: "slide", kind: "slide", column: 1, row: 2, columnSpan: 2 },
  { id: "later", content: "hidden", hidden: true },
]);

function sizeBoard(width: number, height: number) {
  vi.stubGlobal("ResizeObserver", class { constructor(private cb: () => void) {} observe() { this.cb(); } disconnect() {} });
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(width);
  vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(height);
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("CanvasBoard", () => {
  it("draws each shown box in its cell with its title, and skips hidden boxes", () => {
    sizeBoard(1200, 612);
    const { container } = render(<CanvasBoard canvas={GRID} slide={<div>THE SLIDE</div>} />);
    const ids = Array.from(container.querySelectorAll<HTMLElement>("[data-canvas-element]")).map((el) => el.dataset.canvasElement);
    expect(ids).toEqual(["formula", "code_box", "notes", "slide"]);
    const slide = container.querySelector<HTMLElement>('[data-canvas-element="slide"]')!;
    // Alone in its row, the two-column slide spans the whole width.
    expect(slide.style.gridColumn).toBe("1 / span 3");
    expect(slide.style.gridRow).toBe("2 / span 1");
    expect(screen.getByText("THE SLIDE")).toBeTruthy();
    expect(screen.getByText("Formula")).toBeTruthy();
    expect(screen.queryByText("hidden")).toBeNull();
  });

  it("renders an equation with KaTeX (with or without $$), code as code and prose with inline maths and bold", () => {
    sizeBoard(1200, 612);
    const { container } = render(<CanvasBoard canvas={GRID} slide={null} />);
    expect(container.querySelector('[data-canvas-element="formula"] .katex-display')).toBeTruthy();
    expect(container.querySelector('[data-canvas-element="code_box"] pre code')?.textContent).toBe("print(1)");
    const notes = container.querySelector('[data-canvas-element="notes"]')!;
    expect(notes.querySelectorAll("p")).toHaveLength(2);
    expect(notes.querySelector("strong")?.textContent).toBe("step");
    expect(notes.querySelector(".katex")).toBeTruthy();
    expect(screen.getByText("No document open.")).toBeTruthy();
  });

  it("fits the model's rows into one screen: two rows share the board height", () => {
    sizeBoard(1200, 612);
    const { container } = render(<CanvasBoard canvas={GRID} slide={null} />);
    expect(container.querySelector<HTMLElement>("[data-columns]")!.style.gridAutoRows).toBe("300px");
  });

  it("lends a lab the slide's row height when its content needs more than half the board (2026-12-09: cut off at 1440x700)", () => {
    sizeBoard(1200, 612);
    // Every box is 40 px taller than its body (title and padding); the lab's content is 400 px tall at full size.
    vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(652);
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
      const height = this.hasAttribute("data-canvas-content") ? 400 * Number(this.style.zoom || 1) : 612;
      return { x: 0, y: 0, top: 0, left: 0, right: 1200, bottom: height, width: 1200, height, toJSON: () => ({}) };
    });
    const lab = canvasOf([
      { id: "lab", kind: "text", content: "a tall lab", column: 1, row: 1 },
      { id: "slide", kind: "slide", column: 1, row: 2 },
    ], 1, 2);
    const { container } = render(<CanvasBoard canvas={lab} slide={null} />);
    // 600 px between two rows: the lab needs 448 (440 rounded up to 16 px steps), the slide keeps the rest.
    expect(container.querySelector<HTMLElement>("[data-columns]")!.style.gridTemplateRows).toBe("448px 152px");
  });

  it("gives the whole screen to the rows in use: a lone top-row box in a 2-row grid is not left half empty", () => {
    sizeBoard(1200, 612);
    const oneRow = canvasOf([{ id: "lab", kind: "text", content: "a", column: 1, row: 1, columnSpan: 2 }], 2, 2);
    const { container } = render(<CanvasBoard canvas={oneRow} slide={null} />);
    expect(container.querySelector<HTMLElement>("[data-columns]")!.style.gridAutoRows).toBe("612px");
  });

  it("centres short content in its box on a full-width screen, but not in a box taller than a narrow, scrolling screen", () => {
    sizeBoard(1200, 612);
    const canvas = canvasOf([
      { id: "short", content: "a", column: 1, row: 1 },
      { id: "tall", content: "b", column: 2, row: 1, rowSpan: 4 },
    ], 2, 2);
    const wide = render(<CanvasBoard canvas={canvas} slide={null} />);
    const content = (id: string) => wide.container.querySelector(`[data-canvas-element="${id}"] [data-canvas-content]`)!;
    expect(content("short").className).toContain("my-auto");
    expect(content("tall").className).toContain("my-auto");
    wide.unmount();
    vi.restoreAllMocks();
    sizeBoard(300, 612);
    const narrow = render(<CanvasBoard canvas={canvas} slide={null} />);
    expect(narrow.container.querySelector('[data-canvas-element="tall"] [data-canvas-content]')!.className).not.toContain("my-auto");
  });

  it("gives the boxes the full height: the mascot floats over the board, with no strip kept for it", () => {
    sizeBoard(1200, 612);
    const { container } = render(<CanvasBoard canvas={GRID} slide={null} mascotCorner="bottom-left" reply={<p>hi</p>} />);
    expect(container.querySelector("[data-canvas-board]")!.parentElement!.className).not.toContain("mb-16");
  });

  it("keeps a waiting part in its cell, unseen and unread, then draws it in when the voice reaches it (phase 8 decision 11)", () => {
    sizeBoard(1200, 612);
    const animate = vi.fn(() => ({}) as Animation);
    HTMLElement.prototype.animate = animate as unknown as HTMLElement["animate"];
    const info = vi.spyOn(console, "info").mockImplementation(() => {});
    const { container, rerender } = render(<CanvasBoard canvas={GRID} slide={null} waiting={new Set(["notes"])} />);
    const notes = () => container.querySelector<HTMLElement>("[data-canvas-element='notes']")!;
    expect(notes().classList.contains("invisible")).toBe(true);
    expect(notes().getAttribute("aria-hidden")).toBe("true");
    expect(notes().style.gridColumn).toContain("3");
    expect(animate).not.toHaveBeenCalled();
    rerender(<CanvasBoard canvas={GRID} slide={null} waiting={new Set()} />);
    expect(notes().classList.contains("invisible")).toBe(false);
    expect(notes().hasAttribute("aria-hidden")).toBe(false);
    expect(animate.mock.contexts).toContain(notes());
    expect(info.mock.calls.some(([message, context]) => message === "[Parts] drew in" && (context as { id: string }).id === "notes")).toBe(true);
    // Nothing draws in again on the next render.
    animate.mockClear();
    rerender(<CanvasBoard canvas={GRID} slide={null} waiting={new Set()} />);
    expect(animate).not.toHaveBeenCalled();
    delete (HTMLElement.prototype as Partial<HTMLElement>).animate;
  });

  it("shows a released part at once under reduced motion", () => {
    sizeBoard(1200, 612);
    vi.stubGlobal("matchMedia", (query: string) => ({ matches: query.includes("reduce"), addEventListener() {}, removeEventListener() {} }));
    const animate = vi.fn(() => ({}) as Animation);
    HTMLElement.prototype.animate = animate as unknown as HTMLElement["animate"];
    vi.spyOn(console, "info").mockImplementation(() => {});
    const { rerender } = render(<CanvasBoard canvas={GRID} slide={null} waiting={new Set(["notes"])} />);
    rerender(<CanvasBoard canvas={GRID} slide={null} waiting={new Set()} />);
    expect(animate).not.toHaveBeenCalled();
    delete (HTMLElement.prototype as Partial<HTMLElement>).animate;
  });

  it("lights only the pointed boxes, and lights them again for a new point at the same box", () => {
    sizeBoard(1200, 612);
    const { container, rerender } = render(<CanvasBoard canvas={GRID} slide={null} pointAt={{ ids: ["notes"], key: 1 }} />);
    const ring = () => container.querySelector("[data-canvas-element='notes'] [data-point-ring]");
    const first = ring();
    expect(first).not.toBeNull();
    expect(first?.getAttribute("aria-hidden")).toBe("true");
    expect(container.querySelectorAll("[data-point-ring]")).toHaveLength(1);
    expect(container.querySelector("[data-canvas-element='notes']")?.hasAttribute("data-pointed")).toBe(true);
    rerender(<CanvasBoard canvas={GRID} slide={null} pointAt={{ ids: ["notes"], key: 2 }} />);
    expect(ring()).not.toBeNull();
    expect(ring()).not.toBe(first);
    rerender(<CanvasBoard canvas={GRID} slide={null} />);
    expect(container.querySelector("[data-point-ring]")).toBeNull();
  });

  it("covers the grid with the curtain while the next part is built, keeping the boxes under it and the reply in view", () => {
    sizeBoard(1200, 612);
    const { container, rerender } = render(<CanvasBoard canvas={GRID} slide={null} reply={<p>words</p>} curtain={<p>Building</p>} />);
    const curtain = container.querySelector("[data-board-curtain]")!;
    const board = container.querySelector<HTMLElement>("[data-canvas-board]")!;
    expect(curtain.textContent).toBe("Building");
    expect(curtain.parentElement).toBe(board.parentElement);
    expect(board.hasAttribute("inert")).toBe(true);
    expect(board.querySelectorAll("[data-canvas-element]").length).toBeGreaterThan(0);
    expect(curtain.contains(container.querySelector("[data-scene-panel='response']"))).toBe(false);
    rerender(<CanvasBoard canvas={GRID} slide={null} reply={<p>words</p>} />);
    expect(container.querySelector("[data-board-curtain]")).toBeNull();
    expect(board.hasAttribute("inert")).toBe(false);
  });

  it("fits every row on a full-width screen instead of running below it", () => {
    sizeBoard(1200, 612);
    const tall = canvasOf([{ id: "a", kind: "text", content: "a", column: 1, row: 1, rowSpan: 4 }], 1, 2);
    const { container } = render(<CanvasBoard canvas={tall} slide={null} />);
    // Rows only it covers are one row (Hydrogen p3g), and that row takes the whole height.
    expect(container.querySelector<HTMLElement>("[data-columns]")!.style.gridAutoRows).toBe("612px");
  });

  it("moves a box left under hidden ones to the top, so it gets the whole screen", () => {
    sizeBoard(1200, 612);
    const canvas = canvasOf([
      { id: "main", content: "a", column: 1, row: 1, columnSpan: 2, rowSpan: 4, hidden: true },
      { id: "quiz", content: "b", column: 1, row: 5, columnSpan: 2, rowSpan: 2 },
    ], 2, 6);
    const { container } = render(<CanvasBoard canvas={canvas} slide={null} />);
    expect(container.querySelector<HTMLElement>('[data-canvas-element="quiz"]')!.style.gridRow).toBe("1 / span 1");
    expect(container.querySelector<HTMLElement>("[data-columns]")!.style.gridAutoRows).toBe("612px");
  });

  it("stacks every box in one column on a phone (owner's p4g phone check, 2026-12-12)", () => {
    sizeBoard(390, 800);
    const { container } = render(<CanvasBoard canvas={GRID} slide={null} />);
    expect(container.querySelector<HTMLElement>("[data-columns]")!.dataset.columns).toBe("1");
    const order = Array.from(container.querySelectorAll<HTMLElement>("[data-canvas-element]")).map((el) => [el.dataset.canvasElement, el.style.gridColumn]);
    expect(order).toEqual([["formula", "1 / span 1"], ["code_box", "1 / span 1"], ["notes", "1 / span 1"], ["slide", "1 / span 1"]]);
  });

  it("reflows into fewer columns on a narrow screen, keeping reading order and never overlapping", () => {
    sizeBoard(500, 800);
    const { container } = render(<CanvasBoard canvas={GRID} slide={null} />);
    const grid = container.querySelector<HTMLElement>("[data-columns]")!;
    expect(grid.dataset.columns).toBe("2");
    const cells = Array.from(container.querySelectorAll<HTMLElement>("[data-canvas-element]")).map((el) => [el.dataset.canvasElement, el.style.gridColumn, el.style.gridRow]);
    expect(cells).toEqual([
      ["formula", "1 / span 1", "1 / span 1"],
      ["code_box", "2 / span 1", "1 / span 1"],
      ["notes", "1 / span 1", "2 / span 1"],
      ["slide", "1 / span 2", "3 / span 1"],
    ]);
  });

  it("shows the reply in its own box and scrolls a requested box into view", () => {
    sizeBoard(1200, 612);
    vi.spyOn(HTMLElement.prototype, "offsetTop", "get").mockReturnValue(900);
    vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(200);
    const scrollTo = vi.fn();
    Element.prototype.scrollTo = scrollTo;
    const { rerender } = render(<CanvasBoard canvas={GRID} slide={null} reply={<p>spoken reply</p>} />);
    expect(screen.getByRole("region", { name: "Reply" }).textContent).toBe("spoken reply");
    rerender(<CanvasBoard canvas={GRID} slide={null} reply={<p>spoken reply</p>} scrollRequest={{ id: "notes" }} />);
    expect(scrollTo).toHaveBeenCalledWith({ top: 900 + 200 - 612, behavior: "smooth" });
  });
});

describe("CanvasBoard reply card", () => {
  it("floats the reply over the boxes, centred at the bottom until something is measured there", () => {
    render(<CanvasBoard canvas={EMPTY_CANVAS} slide={null} reply={<p>words</p>} mascotCorner="bottom-left" />);
    const reply = screen.getByRole("region", { name: "Reply" });
    expect(reply.className).toContain("absolute");
    expect(reply.getAttribute("data-caption-spot")).toBe("bottom-centre");
    expect(reply.className).not.toMatch(/p[lr]-16/);
    expect(reply.parentElement!.querySelector("[data-canvas-board]")).toBeTruthy();
  });
});

describe("CanvasBoard keeps a requested box in view", () => {
  it("scrolls the box back into view when the board shrinks, until the user scrolls", () => {
    let resize = () => {};
    let height = 612;
    vi.stubGlobal("ResizeObserver", class { constructor(cb: () => void) { resize = cb; } observe() { resize(); } disconnect() {} });
    vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(1200);
    vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockImplementation(() => height);
    vi.spyOn(HTMLElement.prototype, "offsetTop", "get").mockReturnValue(900);
    vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(200);
    const scrollTo = vi.fn();
    Element.prototype.scrollTo = scrollTo;
    const request = { id: "notes" };
    const { container } = render(<CanvasBoard canvas={GRID} slide={null} scrollRequest={request} />);
    const calls = scrollTo.mock.calls.length;
    height = 400;
    act(() => resize());
    expect(scrollTo.mock.calls.length).toBeGreaterThan(calls);
    expect(scrollTo).toHaveBeenLastCalledWith({ top: 900 + 200 - 400, behavior: "instant" });
    fireEvent.wheel(container.querySelector("[data-canvas-board]")!);
    const afterWheel = scrollTo.mock.calls.length;
    height = 300;
    act(() => resize());
    expect(scrollTo.mock.calls.length).toBe(afterWheel);
  });
});

describe("scrollBoxIntoBoard", () => {
  function boardWithBox({ top, height, scrollTop, view }: { top: number; height: number; scrollTop: number; view: number }) {
    const board = document.createElement("div");
    const box = document.createElement("section");
    box.setAttribute("data-canvas-element", "table");
    board.append(box);
    Object.defineProperty(box, "offsetTop", { value: top });
    Object.defineProperty(box, "offsetHeight", { value: height });
    Object.defineProperty(board, "clientHeight", { value: view });
    board.scrollTop = scrollTop;
    const scrollTo = vi.fn();
    board.scrollTo = scrollTo as unknown as typeof board.scrollTo;
    return { board, scrollTo };
  }

  it("scrolls down just far enough to show a box below the view, bottom border included", () => {
    const { board, scrollTo } = boardWithBox({ top: 500, height: 300, scrollTop: 0, view: 600 });
    scrollBoxIntoBoard(board, "table", "instant");
    expect(scrollTo).toHaveBeenCalledWith({ top: 200, behavior: "instant" });
  });

  it("scrolls up to a box above the view", () => {
    const { board, scrollTo } = boardWithBox({ top: 100, height: 200, scrollTop: 400, view: 600 });
    scrollBoxIntoBoard(board, "table", "smooth");
    expect(scrollTo).toHaveBeenCalledWith({ top: 100, behavior: "smooth" });
  });

  it("shows the top of a box taller than the board", () => {
    const { board, scrollTo } = boardWithBox({ top: 500, height: 900, scrollTop: 0, view: 600 });
    scrollBoxIntoBoard(board, "table", "instant");
    expect(scrollTo).toHaveBeenCalledWith({ top: 500, behavior: "instant" });
  });

  it("leaves the board alone when the box is already fully in view, or missing", () => {
    const { board, scrollTo } = boardWithBox({ top: 100, height: 200, scrollTop: 50, view: 600 });
    scrollBoxIntoBoard(board, "table", "instant");
    scrollBoxIntoBoard(board, "no_such_box", "instant");
    expect(scrollTo).not.toHaveBeenCalled();
  });
});
