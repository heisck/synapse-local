import { useState } from "react";
import { describe, expect, it } from "vitest";
import { render } from "vitest-browser-react";
import { CanvasBoard } from "@/components/workspace/canvas-board";
import { measureDrawnExtent } from "@/lib/workspace/centre-drawn-content";
import { SlideViewer } from "@/components/workspace/slide-viewer";
import { EMPTY_CANVAS, putCanvasElements, type CanvasState } from "@/lib/workspace/canvas-state";
import type { WorkstationRecord } from "@/lib/workstations/workstation-store";

/**
 * Phase 8 decision 17 (owner, 2026-12-12): the page is never a strip at the bottom. Its box takes the page's shape,
 * a lone page moves to a side column on a wide screen, and there is no control bar.
 */
const WS: WorkstationRecord = {
  id: "ws-1",
  name: "Compilers",
  filePath: "/home/user/compilers.pdf",
  format: "pdf",
  fingerprint: "a".repeat(64),
  pageCount: 9,
  currentPage: 3,
  active: true,
  createdAt: "2026-12-12T00:00:00Z",
  lastOpenedAt: "2026-12-12T00:00:00Z",
};

const pageFetchOf = (size: { width: number; height: number }): typeof fetch => async () =>
  new Response(JSON.stringify({ analysis: { page: 3, format: "pdf", size, mode: "digital-fast", lines: [], elements: [], rawText: "", timingsMs: {}, rssMb: 0, peakMb: 0, engineVersion: "test" } }));

function canvasOf(items: unknown[], columns: number, rows: number): CanvasState {
  const change = putCanvasElements(EMPTY_CANVAS, items, columns, rows);
  if (!change.ok) throw new Error(change.error);
  return change.canvas;
}

/** p3g's board: a box over four rows, the slide full width under it. */
const P3G = canvasOf([
  { id: "notes", title: "Compiler stages", content: "Source code goes in.\n\nThe lexer makes tokens.\n\nThe parser builds a tree.", column: 1, row: 1, columnSpan: 6, rowSpan: 4 },
  { id: "slide", kind: "slide", column: 1, row: 5, columnSpan: 6 },
], 6, 5);

function Board({ width, height, canvas = P3G, pageSize = { width: 1600, height: 900 }, reply }: {
  width: number; height: number; canvas?: CanvasState; pageSize?: { width: number; height: number }; reply?: React.ReactNode;
}) {
  const [aspect, setAspect] = useState<number>();
  const [zoom, setZoom] = useState(1);
  const slide = (
    <SlideViewer workstation={WS} page={3} fillHeight zoom={zoom} panX={0} panY={0} fetchImpl={pageFetchOf(pageSize)}
      onPageAspect={setAspect} onViewportChange={(patch) => { if (patch.zoom) setZoom(patch.zoom); if (patch.reset) setZoom(1); }} />
  );
  return (
    <div style={{ width, height, display: "flex", flexDirection: "column" }}>
      <CanvasBoard canvas={canvas} slide={slide} slideAspect={aspect} reply={reply} />
    </div>
  );
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 700));
const slideBox = (root: HTMLElement) => root.querySelector<HTMLElement>('[data-canvas-element="slide"]')!;
/** The empty band between the page and its viewer, on each axis (px). */
function band(root: HTMLElement) {
  const viewport = root.querySelector<HTMLElement>("[data-page-viewport]")!;
  const page = viewport.firstElementChild as HTMLElement;
  return { x: viewport.clientWidth - page.offsetWidth, y: viewport.clientHeight - page.offsetHeight, page: page.getBoundingClientRect() };
}

describe("the page on the board (phase 8 decision 17)", () => {
  it("gives p3g's strip of a slide its own height under a short box, wrapped to its shape", async () => {
    const screen = await render(<Board width={1400} height={700} />);
    await settle();
    const { x, y, page } = band(screen.container);
    // Was a 175 px strip; now whichever layout shows it bigger.
    expect(page.height).toBeGreaterThan(450);
    expect(Math.abs(x)).toBeLessThanOrEqual(2);
    expect(Math.abs(y)).toBeLessThanOrEqual(2);
  });

  it("moves a slide under a box that needs the height to a side column on a wide screen", async () => {
    const long = Array.from({ length: 14 }, (_, i) => `Step ${i + 1}: the compiler reads, checks and rewrites the program.`).join("\n\n");
    const canvas = canvasOf([
      { id: "notes", title: "Compiler stages", content: long, column: 1, row: 1, columnSpan: 6, rowSpan: 4 },
      { id: "slide", kind: "slide", column: 1, row: 5, columnSpan: 6 },
    ], 6, 5);
    const screen = await render(<Board width={1400} height={700} canvas={canvas} />);
    await settle();
    const box = slideBox(screen.container);
    expect(box.dataset.slideSide).toBe("right");
    const { x, y, page } = band(screen.container);
    expect(page.width).toBeGreaterThan(750);
    expect(Math.abs(x)).toBeLessThanOrEqual(2);
    expect(Math.abs(y)).toBeLessThanOrEqual(2);
    // The other box takes the full height beside it.
    const notes = screen.container.querySelector<HTMLElement>('[data-canvas-element="notes"]')!.getBoundingClientRect();
    expect(notes.height).toBeGreaterThan(650);
    expect(notes.right).toBeLessThanOrEqual(box.getBoundingClientRect().left);
    // Narrowed after its first fit, the box's text is re-centred, not left pushed off its right edge.
    await new Promise((resolve) => setTimeout(resolve, 1500));
    const body = screen.container.querySelector<HTMLElement>('[data-canvas-element="notes"] [data-canvas-body]')!.getBoundingClientRect();
    const lines = [...screen.container.querySelectorAll<HTMLElement>('[data-canvas-element="notes"] [data-canvas-content] > *')];
    expect(lines.length).toBeGreaterThan(0);
    for (const line of lines) expect(line.getBoundingClientRect().right).toBeLessThanOrEqual(body.right + 1);
  });

  it("fills its box edge to edge on a phone, where the boxes stack", async () => {
    const screen = await render(<Board width={390} height={800} />);
    await settle();
    expect(slideBox(screen.container).dataset.slideSide).toBe("stacked");
    const { x, y, page } = band(screen.container);
    expect(page.width).toBeGreaterThan(330);
    expect(Math.abs(x)).toBeLessThanOrEqual(2);
    expect(Math.abs(y)).toBeLessThanOrEqual(2);
  });

  it("has no control bar; Ctrl and the wheel zoom, a plain wheel is left to the board, a double-click resets", async () => {
    const screen = await render(<Board width={1400} height={700} />);
    await settle();
    const viewer = screen.container.querySelector<HTMLElement>("[data-testid=slide-viewer]")!;
    expect(viewer.querySelectorAll("button")).toHaveLength(0);
    const viewport = viewer.querySelector<HTMLElement>("[data-page-viewport]")!;
    const rect = viewport.getBoundingClientRect();
    const at = { clientX: rect.left + rect.width / 2, clientY: rect.top + rect.height / 2, bubbles: true, cancelable: true };
    // Review, 2026-12-12: a plain wheel over a fitted page zoomed it, taking the board's scrolling.
    const plain = new WheelEvent("wheel", { ...at, deltaY: -300 });
    viewport.dispatchEvent(plain);
    await settle();
    expect(plain.defaultPrevented).toBe(false);
    expect(viewer.querySelector("img")!.dataset.zoom).toBe("1");
    viewport.dispatchEvent(new WheelEvent("wheel", { ...at, deltaY: -300, ctrlKey: true }));
    await settle();
    expect(Number(viewer.querySelector("img")!.dataset.zoom)).toBeGreaterThan(1);
    viewport.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
    await settle();
    expect(viewer.querySelector("img")!.dataset.zoom).toBe("1");
  });

  it("after a pinch, two fingers move the page and a held button drags it, not the picture (owner, 2026-12-12)", async () => {
    const screen = await render(<Board width={1400} height={700} />);
    await settle();
    const viewer = screen.container.querySelector<HTMLElement>("[data-testid=slide-viewer]")!;
    const viewport = viewer.querySelector<HTMLElement>("[data-page-viewport]")!;
    const img = viewer.querySelector("img")!;
    const rect = viewport.getBoundingClientRect();
    const at = { clientX: rect.left + rect.width / 2, clientY: rect.top + rect.height / 2, bubbles: true, cancelable: true };
    // A touchpad pinch is a wheel with Ctrl.
    viewport.dispatchEvent(new WheelEvent("wheel", { ...at, deltaY: -300, ctrlKey: true }));
    await settle();
    const zoomed = Number(img.dataset.zoom);
    expect(zoomed).toBeGreaterThan(1);
    expect(viewport.scrollWidth).toBeGreaterThan(viewport.clientWidth);
    // Two fingers are a plain wheel: left to the browser to scroll, the zoom unchanged.
    const scroll = new WheelEvent("wheel", { ...at, deltaY: 120, deltaX: 60 });
    viewport.dispatchEvent(scroll);
    await settle();
    expect(scroll.defaultPrevented).toBe(false);
    expect(Number(img.dataset.zoom)).toBe(zoomed);
    // Holding the button down drags the page, with no picture drag or selection starting.
    expect(img.draggable).toBe(false);
    const before = viewport.scrollLeft;
    const down = new PointerEvent("pointerdown", { ...at, pointerType: "mouse", button: 0, pointerId: 1 });
    viewport.dispatchEvent(down);
    expect(down.defaultPrevented).toBe(true);
    // Stopping the default must not stop the page taking focus: the arrow keys need it.
    expect(document.activeElement).toBe(viewport);
    viewport.dispatchEvent(new PointerEvent("pointermove", { ...at, clientX: at.clientX - 80, pointerType: "mouse", pointerId: 1 }));
    viewport.dispatchEvent(new PointerEvent("pointerup", { ...at, pointerType: "mouse", pointerId: 1 }));
    expect(viewport.scrollLeft).toBeGreaterThan(before);
  });

  it("shows a diagram without the React Flow label", async () => {
    const canvas = canvasOf([{ id: "flow", kind: "diagram", title: "Stages", data: { nodes: [{ id: "a" }, { id: "b" }], edges: [{ from: "a", to: "b" }] }, column: 1, row: 1 }], 1, 1);
    const screen = await render(<Board width={900} height={500} canvas={canvas} />);
    await settle();
    expect(screen.container.querySelector(".react-flow")).not.toBeNull();
    expect(screen.container.querySelector(".react-flow__attribution")).toBeNull();
  });

  it("narrows the reply card beside a widget over a wide page, hiding neither (owner's screen, 2026-12-12)", async () => {
    const canvas = canvasOf([
      { id: "widget", title: "Try it", content: "Type a sum and press run.\n\nThe lexer splits it into tokens.", column: 1, row: 1, columnSpan: 2 },
      { id: "slide", kind: "slide", column: 1, row: 2, columnSpan: 2 },
    ], 2, 2);
    const words = "The lexer reads the characters one by one and groups them into tokens, so the parser never sees a raw space.".split(" ");
    const reply = <div data-caption-words=""><p style={{ fontSize: 18, lineHeight: 1.6 }}>{words.map((word, i) => <span key={i}>{word} </span>)}</p></div>;
    const screen = await render(<Board width={1060} height={700} canvas={canvas} reply={reply} />);
    await new Promise((resolve) => setTimeout(resolve, 1500));
    const card = screen.container.querySelector<HTMLElement>("[aria-label=Reply]")!;
    const { page } = band(screen.container);
    // What the widget draws: its words, not its whole block.
    const edges = measureDrawnExtent(screen.container.querySelector('[data-canvas-element="widget"] [data-canvas-content]')!)!;
    const text = new DOMRect(edges.left, edges.top, edges.right - edges.left, edges.bottom - edges.top);
    const overlap = (a: DOMRect, b: DOMRect) => Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left)) * Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top));
    // Was full width at the top centre, over the widget (owner's screenshot). The page picture never loads here: it
    // must count as its frame (it was measured as its alt-text line, so the card went over it).
    expect(Number(card.dataset.captionWidth)).toBeLessThan(704);
    expect(overlap(card.getBoundingClientRect(), page)).toBe(0);
    expect(overlap(card.getBoundingClientRect(), text)).toBe(0);
  });

  it("sits off every box frame when there is free space, not across a box's empty part (p4g, 2026-12-12)", async () => {
    // p4g at 1440x900: the slide and a box drawn only near its top. The card sat bottom-centre across the box's frame
    // while the space under the slide was empty.
    const canvas = canvasOf([
      { id: "slide", kind: "slide", column: 1, row: 1, columnSpan: 2 },
      { id: "stages", title: "Stages of a compiler", content: "1. Scanner\n\nBreaks total = 2 + 3 into 5 tokens.", column: 1, row: 2, columnSpan: 2 },
    ], 2, 2);
    const words = "The symbol table is like a shared notebook that every stage uses to look up variable names and their types.".split(" ");
    const reply = <div data-caption-words=""><p style={{ fontSize: 18, lineHeight: 1.6 }}>{words.map((word, i) => <span key={i}>{word} </span>)}</p></div>;
    const screen = await render(<Board width={1408} height={860} canvas={canvas} reply={reply} />);
    await new Promise((resolve) => setTimeout(resolve, 1500));
    const card = screen.container.querySelector<HTMLElement>("[aria-label=Reply]")!.getBoundingClientRect();
    const frames = ["slide", "stages"].map((id) => screen.container.querySelector(`[data-canvas-element="${id}"]`)!.getBoundingClientRect());
    const overlap = (a: DOMRect, b: DOMRect) => Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left)) * Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top));
    for (const frame of frames) expect(overlap(card, frame)).toBe(0);
  });

  it("centres the card in the free space beside a side-column widget, not in the board's corner (owner, 2026-12-12)", async () => {
    // The owner's p4g screenshot: the slide on the left, a tall widget on the right, the card under the slide. It sat
    // at the board's left edge; it should sit in the middle of the space under the slide.
    const long = Array.from({ length: 12 }, (_, i) => `Stage ${i + 1}: the compiler reads and rewrites the program.`).join("\n\n");
    const canvas = canvasOf([
      { id: "stages", title: "Stages of a compiler", content: long, column: 1, row: 1, columnSpan: 6, rowSpan: 4 },
      { id: "slide", kind: "slide", column: 1, row: 5, columnSpan: 6 },
    ], 6, 5);
    const words = "The symbol table is like a shared notebook that every stage uses.".split(" ");
    const reply = <div data-caption-words=""><p style={{ fontSize: 18, lineHeight: 1.6 }}>{words.map((word, i) => <span key={i}>{word} </span>)}</p></div>;
    const screen = await render(<Board width={1408} height={860} canvas={canvas} reply={reply} />);
    await new Promise((resolve) => setTimeout(resolve, 1500));
    const card = screen.container.querySelector<HTMLElement>("[aria-label=Reply]")!.getBoundingClientRect();
    const boxes = ["slide", "stages"].map((id) => screen.container.querySelector(`[data-canvas-element="${id}"]`)!.getBoundingClientRect());
    const overlap = (a: DOMRect, b: DOMRect) => Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left)) * Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top));
    for (const box of boxes) expect(overlap(card, box)).toBe(0);
    // Its free span: between the board's insets and the boxes beside it at its height.
    const board = screen.container.querySelector("[data-canvas-board]")!.parentElement!.getBoundingClientRect();
    const level = boxes.filter((box) => box.top < card.bottom && box.bottom > card.top);
    const right = Math.min(board.right - 12, ...level.filter((box) => box.left >= card.right).map((box) => box.left - 8));
    const left = Math.max(board.left + 12, ...level.filter((box) => box.right <= card.left).map((box) => box.right + 8));
    expect(Math.abs((card.left - left) - (right - card.right))).toBeLessThanOrEqual(2);
  });
});
