import { describe, expect, it } from "vitest";
import { render } from "vitest-browser-react";
import { page as browserPage } from "vitest/browser";
import { CanvasBoard } from "@/components/workspace/canvas-board";
import { measureDrawnExtent } from "@/lib/workspace/centre-drawn-content";
import { EMPTY_CANVAS, putCanvasElements, type CanvasState } from "@/lib/workspace/canvas-state";
import { measureBoardDrawing } from "@/lib/workspace/pick-caption-spot";
// Luna's board in eval p5l (2026-12-11): a diagram and a widget side by side over the slide.
import p5lBoard from "./fixtures/p5l-full-board.json";

function canvasOf(items: unknown[], columns: number, rows: number): CanvasState {
  const change = putCanvasElements(EMPTY_CANVAS, items, columns, rows);
  if (!change.ok) throw new Error(change.error);
  return change.canvas;
}

/** Waits until `read` holds the same value for 750 ms: the card is placed 250 ms after the boxes stop changing. */
async function settled<T>(read: () => T): Promise<T> {
  let last = read(), same = 0;
  for (let i = 0; i < 40 && same < 5; i++) {
    await new Promise((resolve) => setTimeout(resolve, 150));
    const next = read();
    same = JSON.stringify(next) === JSON.stringify(last) ? same + 1 : 0;
    last = next;
  }
  return last;
}

const Page = ({ canvas }: { canvas: CanvasState }) => (
  <div style={{ width: 1200, height: 700, display: "flex", flexDirection: "column" }}>
    <CanvasBoard canvas={canvas} slide={null} reply={<p style={{ height: 80 }}>The lexer turns characters into tokens.</p>} />
  </div>
);

const overlap = (a: DOMRect, b: DOMRect) => Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left)) * Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top));

describe("the reply card floats where it hides least of what the boxes draw (owner, 2026-12-11)", () => {
  it("leaves the bottom when the bottom row is full of text, and covers no drawn words", async () => {
    const long = Array.from({ length: 60 }, (_, i) => `word${i}`).join(" ");
    const canvas = canvasOf([
      { id: "top", title: "Short", content: "One line.", column: 1, row: 1 },
      { id: "bottom", title: "Long", content: long, column: 1, row: 2, columnSpan: 2 },
    ], 2, 2);
    const screen = await render(<Page canvas={canvas} />);
    const card = () => screen.container.querySelector<HTMLElement>("[aria-label=Reply]")!;
    const spot = await settled(() => card().dataset.captionSpot);
    expect(spot).toMatch(/^top/);
    const text = screen.container.querySelector('[data-canvas-element="bottom"] [data-canvas-content]')!.getBoundingClientRect();
    expect(overlap(card().getBoundingClientRect(), text)).toBe(0);
  });

  it("stays at the bottom centre over an empty board", async () => {
    const screen = await render(<Page canvas={EMPTY_CANVAS} />);
    const spot = await settled(() => screen.container.querySelector<HTMLElement>("[aria-label=Reply]")!.dataset.captionSpot);
    expect(spot).toBe("bottom-centre");
  });

  it("keeps off the floating mascot that sits over the board (owner, 2026-12-11)", async () => {
    const screen = await render(
      <div style={{ position: "relative" }}>
        <Page canvas={EMPTY_CANVAS} />
        <div data-testid="corner-mascot" style={{ position: "absolute", left: 568, top: 620, width: 64, height: 64 }} />
      </div>,
    );
    const card = () => screen.container.querySelector<HTMLElement>("[aria-label=Reply]")!;
    const spot = await settled(() => card().dataset.captionSpot);
    expect(spot).toBe("bottom-centre"); // stepped up over the mascot, not sent to the top
    const mascot = screen.container.querySelector("[data-testid=corner-mascot]")!.getBoundingClientRect();
    expect(overlap(card().getBoundingClientRect(), mascot)).toBe(0);
  });

  it("keeps its spot and width while the caption grows from one line to three (owner's screencast, 2026-12-12)", async () => {
    const canvas = canvasOf([
      { id: "frame", title: "Cash account", content: "Debit is the left side.", column: 1, row: 1 },
      { id: "other", title: "Shelves", content: "Credit is the right side.", column: 2, row: 1 },
    ], 2, 1);
    const Captioned = ({ words }: { words: string }) => (
      <div style={{ width: 1200, height: 700, display: "flex", flexDirection: "column" }}>
        <CanvasBoard canvas={canvas} slide={null} reply={<div data-caption-words=""><p style={{ lineHeight: "24px", margin: 0 }}>{words}</p></div>} />
      </div>
    );
    const screen = await render(<Captioned words="Debit is left." />);
    const card = () => screen.container.querySelector<HTMLElement>("[aria-label=Reply]")!;
    const where = () => { const box = card().getBoundingClientRect(); return { spot: card().dataset.captionSpot, left: Math.round(box.left), width: Math.round(box.width) }; };
    const short = await settled(where);
    await screen.rerender(<Captioned words={Array.from({ length: 30 }, () => "debit").join(" ")} />);
    const long = await settled(where);
    expect(long).toEqual(short);
  });

  describe("on a full board it keeps off the box being taught (eval p5l, 2026-12-11)", () => {
    const page = "data:image/svg+xml;utf8," + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="1600" height="900"><rect width="1600" height="900" fill="#eee"/></svg>');
    // A letterboxed page in a wide panel, as the slide viewer draws it (a plain <img>, as there).
    // eslint-disable-next-line @next/next/no-img-element
    const slide = <div style={{ height: "100%", display: "flex", alignItems: "center", justifyContent: "center", background: "#111" }}><img src={page} alt="" style={{ maxWidth: "100%", maxHeight: "100%" }} /></div>;
    const Full = ({ focus, waiting }: { focus?: string; waiting?: ReadonlySet<string> }) => (
      <div style={{ width: 1400, height: 760, display: "flex", flexDirection: "column" }}>
        <CanvasBoard canvas={p5lBoard as unknown as CanvasState} slide={slide} pointAt={focus ? { ids: [focus], key: 1 } : undefined} waiting={waiting}
          reply={<p style={{ height: 90 }}>The front end reads the source, the back end writes the machine code.</p>} />
      </div>
    );
    const boxOf = (container: HTMLElement, id: string) => container.querySelector<HTMLElement>(`[data-canvas-element="${id}"]`)!;

    it("measures a diagram as its nodes and arrows and the slide as its page, not their whole boxes", async () => {
      const screen = await render(<Full />);
      const board = screen.container.querySelector<HTMLElement>("[data-canvas-board]")!;
      await settled(() => board.querySelectorAll(".react-flow__node").length + (board.querySelector("img")?.getBoundingClientRect().width ?? 0));
      const origin = board.parentElement!.getBoundingClientRect();
      const rects = measureBoardDrawing(board, origin, measureDrawnExtent);
      const area = (id: string) => { const r = boxOf(screen.container, id).getBoundingClientRect(); return r.width * r.height; };
      const sizes = rects.map((rect) => rect.width * rect.height);
      const [slideRect, diagramRect] = ["slide", "compilation_meaning"].map((id) => {
        const r = boxOf(screen.container, id).getBoundingClientRect();
        return sizes[rects.findIndex((rect) => Math.abs(rect.left - (r.left - origin.left)) < r.width && Math.abs(rect.top - (r.top - origin.top)) < r.height / 2)];
      });
      expect(diagramRect).toBeLessThan(0.7 * area("compilation_meaning")); // was the whole box: the library's corner credit stretched it
      expect(slideRect).toBeLessThan(0.7 * area("slide")); // was the whole panel, dark margins included
      // The page is the document's own, so the card may cover it before the model's drawing (owner, 2026-12-12).
      expect(rects.filter((rect) => rect.page).map((rect) => rect.id)).toEqual(["slide"]);
      const taught = measureBoardDrawing(board, origin, measureDrawnExtent, ["slide"]);
      expect(taught.some((rect) => rect.page)).toBe(false);
    });

    it("counts no drawing for a box still waiting for the voice: it is invisible", async () => {
      const screen = await render(<Full waiting={new Set(["compiler_architecture"])} />);
      const board = screen.container.querySelector<HTMLElement>("[data-canvas-board]")!;
      await settled(() => board.querySelectorAll(".react-flow__node").length);
      const hidden = boxOf(screen.container, "compiler_architecture").getBoundingClientRect();
      const origin = board.parentElement!.getBoundingClientRect();
      const rects = measureBoardDrawing(board, origin, measureDrawnExtent).filter((rect) => !rect.frame);
      expect(rects).toHaveLength(2);
      expect(rects.some((rect) => rect.left >= hidden.left - origin.left - 1 && rect.top < hidden.bottom - origin.top)).toBe(false);
    });

    it.each(["compiler_architecture", "compilation_meaning", "slide"])("does not cover %s while it is being taught", async (focus) => {
      const screen = await render(<Full focus={focus} />);
      const card = () => screen.container.querySelector<HTMLElement>("[aria-label=Reply]")!;
      await settled(() => card().dataset.captionSpot);
      const taught = boxOf(screen.container, focus);
      const drawn = Array.from(taught.querySelectorAll("iframe, img, .react-flow__node"));
      expect(drawn.length).toBeGreaterThan(0);
      for (const part of drawn) expect(overlap(card().getBoundingClientRect(), part.getBoundingClientRect())).toBe(0);
    });

    it("keeps the reply card and the mascot on screen on a phone, where the boxes stack and scroll (owner, p4g, 2026-12-12)", async () => {
      const screen = await render(
        <div style={{ position: "relative", width: 390, height: 800 }}>
          <div style={{ width: 390, height: 800, display: "flex", flexDirection: "column" }}>
            <CanvasBoard canvas={p5lBoard as unknown as CanvasState} slide={slide} pointAt={{ ids: ["compilation_meaning"], key: 1 }}
              reply={<p style={{ height: 90 }}>The front end reads the source, the back end writes the machine code.</p>} />
          </div>
          <div data-testid="corner-mascot" style={{ position: "absolute", right: 12, bottom: 12, width: 56, height: 56 }} />
        </div>,
      );
      const card = () => screen.container.querySelector<HTMLElement>("[aria-label=Reply]")!;
      await settled(() => card().dataset.captionSpot);
      const board = screen.container.querySelector<HTMLElement>("[data-canvas-board]")!.getBoundingClientRect();
      const placed = card().getBoundingClientRect();
      const mascot = screen.container.querySelector("[data-testid=corner-mascot]")!.getBoundingClientRect();
      await browserPage.screenshot({ path: "../../shots/out/caption-phone-390.png" });
      // One column: each box takes the board's width instead of two squeezed 180 px columns.
      for (const box of screen.container.querySelectorAll<HTMLElement>("[data-canvas-element]")) expect(box.offsetWidth).toBeGreaterThan(board.width * 0.9);
      expect(placed.width).toBeGreaterThan(0);
      expect(placed.left).toBeGreaterThanOrEqual(board.left - 1);
      expect(placed.right).toBeLessThanOrEqual(board.right + 1);
      expect(placed.top).toBeGreaterThanOrEqual(board.top - 1);
      expect(placed.bottom).toBeLessThanOrEqual(board.bottom + 1);
      expect(overlap(placed, mascot)).toBe(0);
    });
  });
});
