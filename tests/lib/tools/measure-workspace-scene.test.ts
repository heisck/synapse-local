// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { intersectRects, measureWorkspaceScene, waitForNextPaint, waitForSceneToSettle } from "@/lib/tools/measure-workspace-scene";
import { registerLiveWidget } from "@/lib/widgets/live-widgets";

function place(el: Element, x: number, y: number, width: number, height: number) {
  el.getBoundingClientRect = () => ({ x, y, width, height, top: y, left: x, right: x + width, bottom: y + height, toJSON: () => ({}) });
}
/** A canvas box: its layout position in the board (at the page origin here) and, by default, the same rectangle on screen. */
function placeBox(el: Element, x: number, y: number, width: number, height: number) {
  place(el, x, y, width, height);
  setNumber(el, { offsetLeft: x, offsetTop: y, offsetWidth: width, offsetHeight: height });
}
function setNumber(el: Element, values: Record<string, number | boolean>) {
  for (const [key, value] of Object.entries(values)) Object.defineProperty(el, key, { configurable: true, value });
}

// jsdom does not expand the overflow shorthand, so the viewer declares overflow-x/overflow-y.
function buildViewer() {
  document.documentElement.style.overflow = "visible";
  document.body.style.overflow = "visible";
  document.body.innerHTML = `<div data-voice-surface style="overflow: visible">
    <div data-scene-panel="mascot"></div>
    <div data-page-viewport style="overflow-x: auto; overflow-y: auto"><div style="overflow: visible">
      <img data-scene-page="1" data-workstation="ws-1" data-zoom="1" data-mode="fill" data-doc-width="600" data-doc-height="900"
        data-elements='[{"id":"heading_1","box":{"x":0.1,"y":0.05,"width":0.8,"height":0.1}},{"id":"answer_1","box":{"x":0.1,"y":0.9,"width":0.8,"height":0.05}}]'>
    </div></div></div>`;
  const viewer = document.querySelector("[data-page-viewport]")!;
  const image = document.querySelector("img")!;
  const mascot = document.querySelector("[data-scene-panel]")!;
  // A 400 x 279 viewer scrolled to the bottom of a 953-pixel page.
  place(viewer, 0, 100, 400, 279);
  setNumber(viewer, { clientWidth: 400, clientHeight: 279, clientLeft: 0, clientTop: 0, scrollTop: 674, scrollLeft: 0, scrollHeight: 953, scrollWidth: 400 });
  place(image, 0, 100 - 674, 400, 953);
  setNumber(image, { complete: true, naturalWidth: 600, naturalHeight: 900 });
  place(mascot, 300, 330, 60, 60);
  for (const el of [document.querySelector("[data-voice-surface]")!, image.parentElement!, document.body, document.documentElement]) place(el, 0, 0, 1024, 768);
  return { viewer, image };
}

afterEach(() => { document.body.innerHTML = ""; });

describe("waiting for the board before measurement", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("finishes in a hidden tab even when the browser pauses animation frames", async () => {
    vi.useFakeTimers();
    vi.stubGlobal("requestAnimationFrame", () => 42);
    const cancel = vi.fn();
    vi.stubGlobal("cancelAnimationFrame", cancel);
    const painted = waitForNextPaint();
    await vi.advanceTimersByTimeAsync(100);
    await painted;
    expect(cancel).toHaveBeenCalledWith(42);
  });

  it("releases pending image and widget waits immediately when a turn is interrupted", async () => {
    vi.useFakeTimers();
    document.body.innerHTML = '<div data-canvas-board><img data-canvas-media src="/loading.png"></div>';
    const unregister = registerLiveWidget("pending", { send: vi.fn(), ready: false });
    try {
      const controller = new AbortController();
      const waiting = waitForSceneToSettle(controller.signal);
      await vi.advanceTimersByTimeAsync(100);
      expect(vi.getTimerCount()).toBe(2);
      controller.abort();
      await waiting;
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      unregister();
    }
  });
});

describe("measureWorkspaceScene", () => {
  it("intersects rectangles and gives an empty rectangle when they do not overlap", () => {
    expect(intersectRects({ x: 0, y: 0, width: 10, height: 10 }, { x: 5, y: 5, width: 10, height: 10 })).toEqual({ x: 5, y: 5, width: 5, height: 5 });
    expect(intersectRects({ x: 0, y: 0, width: 1, height: 1 }, { x: 5, y: 5, width: 1, height: 1 })).toMatchObject({ width: 0, height: 0 });
  });

  it("reports a closed workspace and a hidden viewer without measuring a page", () => {
    expect(measureWorkspaceScene()).toEqual({ status: "workspace_closed" });
    document.body.innerHTML = "<div data-voice-surface></div>";
    expect(measureWorkspaceScene()).toMatchObject({ status: "viewer_hidden", units: "CSS pixels" });
  });

  it("reports an image that has not loaded instead of guessing its geometry", () => {
    const { image } = buildViewer();
    setNumber(image, { complete: false });
    expect(measureWorkspaceScene()).toMatchObject({ status: "image_unavailable" });
  });

  it("measures a filled page scrolled to the bottom: top cut off, heading hidden, answer visible under the mascot", () => {
    buildViewer();
    const scene = measureWorkspaceScene();
    expect(scene).toMatchObject({
      status: "measured", page: 1, workstationId: "ws-1", mode: "fill", zoom: 1,
      documentSize: { width: 600, height: 900 },
      clippedEdges: { top: true, bottom: false, left: false, right: false },
      scroll: { y: 674, maxY: 674 },
      visiblePageBounds: { x: 0, y: 100, width: 400, height: 279 },
    });
    if (scene.status !== "measured") throw new Error("expected a measurement");
    const [heading, answer] = scene.elements;
    expect(heading).toMatchObject({ id: "heading_1", coverage: 0 });
    expect(answer).toMatchObject({ id: "answer_1", coverage: 1, overlaps: ["mascot"] });
  });

  it("limits elements to the requested target", () => {
    buildViewer();
    const scene = measureWorkspaceScene("answer_1");
    expect(scene.status === "measured" && scene.elements.map((e) => e.id)).toEqual(["answer_1"]);
  });
});

describe("measureWorkspaceScene canvas", () => {
  function buildCanvas() {
    document.body.innerHTML = `<div data-voice-surface style="overflow: visible">
      <div data-canvas-board style="overflow-x: hidden; overflow-y: auto"><div data-columns="2" style="overflow: visible">
        <section data-canvas-element="formula" data-kind="equation" style="overflow: visible"><div data-canvas-body></div></section>
        <section data-canvas-element="steps" data-kind="text" style="overflow: visible"><div data-canvas-body></div></section>
        <section data-canvas-element="roots" data-kind="text" style="overflow: visible"><div data-canvas-body></div></section>
      </div></div></div>`;
    const board = document.querySelector("[data-canvas-board]")!;
    const [formula, steps, roots] = Array.from(document.querySelectorAll("[data-canvas-element]"));
    for (const el of [document.querySelector("[data-voice-surface]")!, board.firstElementChild!, document.body, document.documentElement]) place(el, 0, 0, 1024, 768);
    place(board, 0, 0, 1000, 600);
    setNumber(board, { clientWidth: 1000, clientHeight: 600, clientLeft: 0, clientTop: 0, scrollTop: 0, scrollHeight: 900, scrollWidth: 1000 });
    placeBox(formula, 0, 0, 494, 294);
    placeBox(steps, 506, 0, 494, 294);
    // The third row starts below the board: it is reachable only by scrolling.
    placeBox(roots, 0, 612, 494, 294);
    for (const body of Array.from(document.querySelectorAll("[data-canvas-body]"))) setNumber(body, { scrollHeight: 100, clientHeight: 250, scrollWidth: 400, clientWidth: 400 });
    return { formula, steps, roots };
  }

  it("reports every box, which need a scroll, which overflow, and no overlaps for a clean grid", () => {
    const { steps } = buildCanvas();
    setNumber(steps.querySelector("[data-canvas-body]")!, { scrollHeight: 800, clientHeight: 250 });
    const scene = measureWorkspaceScene() as { canvas: { columns: number; elements: { id: string; coverage: number }[]; overlaps: unknown[]; needScroll: string[]; overflowing: string[]; scroll: { maxY: number } } };
    expect(scene.canvas.columns).toBe(2);
    expect(scene.canvas.elements.map((e) => e.id)).toEqual(["formula", "steps", "roots"]);
    expect(scene.canvas.overlaps).toEqual([]);
    expect(scene.canvas.needScroll).toEqual(["roots"]);
    expect(scene.canvas.overflowing).toEqual(["steps"]);
    expect(scene.canvas.scroll.maxY).toBe(300);
  });

  it("reports broken values: read from a box's text, or as its widget frame reported them", () => {
    const { formula, steps } = buildCanvas();
    formula.querySelector("[data-canvas-body]")!.innerHTML = "<div data-canvas-content><p>Total: NaN</p><pre>let x = NaN</pre></div>";
    steps.querySelector("[data-canvas-body]")!.innerHTML = `<div data-widget-frame="steps" data-widget-broken='["[object Object] in \\"Item [object Object]\\""]'></div>`;
    const scene = measureWorkspaceScene() as { canvas: { elements: { id: string; widget?: { brokenValues?: string[] } }[] } };
    expect(scene.canvas.elements.map((e) => e.widget?.brokenValues)).toEqual([['NaN in "Total: NaN"'], ['[object Object] in "Item [object Object]"'], undefined]);
  });

  it("names overlapping boxes", () => {
    const { roots } = buildCanvas();
    placeBox(roots, 400, 100, 300, 100);
    const scene = measureWorkspaceScene() as { canvas: { overlaps: [string, string][] } };
    expect(scene.canvas.overlaps).toEqual([["formula", "roots"], ["steps", "roots"]]);
  });

  it("reports no overlap for a box still sliding into its cell, measuring where it will rest", () => {
    const { roots } = buildCanvas();
    // Mid-animation the box is drawn on top of the formula, but its layout cell is the free third row.
    place(roots, 100, 50, 494, 294);
    const scene = measureWorkspaceScene() as { canvas: { overlaps: unknown[]; elements: { id: string; bounds: { y: number } }[] } };
    expect(scene.canvas.overlaps).toEqual([]);
    expect(scene.canvas.elements.find((e) => e.id === "roots")?.bounds.y).toBe(612);
  });

  it("places boxes on screen relative to a scrolled board", () => {
    buildCanvas();
    // Scrolled so the third row fills the view and the first row has gone above it.
    setNumber(document.querySelector("[data-canvas-board]")!, { scrollTop: 312 });
    const scene = measureWorkspaceScene() as { canvas: { elements: { id: string; bounds: { y: number }; coverage: number }[]; needScroll: string[] } };
    expect(scene.canvas.elements.find((e) => e.id === "roots")?.bounds.y).toBe(300);
    expect(scene.canvas.needScroll).toEqual(["formula", "steps"]);
  });

  function addCard() {
    const surface = document.querySelector("[data-voice-surface]")!;
    // The board fills the area here, so the third row shows from 612 px down.
    place(document.querySelector("[data-canvas-board]")!, 0, 0, 1000, 768);
    surface.insertAdjacentHTML("beforeend", `<div data-scene-panel="response"><div data-caption-card data-open></div></div>`);
    const card = surface.querySelector("[data-scene-panel=response]")!;
    setNumber(card, { offsetWidth: 1000, offsetHeight: 200 });
    const roots = document.querySelector("[data-canvas-element=roots]")!;
    roots.insertAdjacentHTML("beforeend", `<button aria-label="Check answer"></button>`);
    place(roots.querySelector("button")!, 100, 650, 80, 30);
  }

  it("names a control the reply card covers (Astra review, 2026-12-12)", () => {
    buildCanvas();
    addCard();
    const scene = measureWorkspaceScene() as { canvas: { caption: { spot: string; covers?: { id: string; control: string }[] } } };
    expect(scene.canvas.caption.spot).toBe("bottom-centre");
    expect(scene.canvas.caption.covers).toEqual([{ id: "roots", control: "Check answer" }]);
  });

  it("names no control of a box still waiting to draw in (review, 2026-12-12)", () => {
    buildCanvas();
    addCard();
    document.querySelector("[data-canvas-element=roots]")!.setAttribute("data-waiting", "");
    const scene = measureWorkspaceScene() as { canvas: { caption: { covers?: unknown } } };
    expect(scene.canvas.caption).not.toHaveProperty("covers");
  });

  it("places the card with the board's focus, as the board does", () => {
    buildCanvas();
    addCard();
    (document.querySelector("[data-canvas-board]") as HTMLElement).dataset.captionFocus = "roots";
    const scene = measureWorkspaceScene() as { canvas: { caption: { spot: string; covers?: unknown } } };
    expect(scene.canvas.caption.spot).toBe("top-centre");
    expect(scene.canvas.caption).not.toHaveProperty("covers");
  });

  it("leaves the canvas out when no boxes are on screen", () => {
    buildViewer();
    expect(measureWorkspaceScene()).not.toHaveProperty("canvas");
  });
});
