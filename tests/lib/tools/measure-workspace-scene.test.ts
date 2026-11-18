// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { intersectRects, measureWorkspaceScene } from "@/lib/tools/measure-workspace-scene";

function place(el: Element, x: number, y: number, width: number, height: number) {
  el.getBoundingClientRect = () => ({ x, y, width, height, top: y, left: x, right: x + width, bottom: y + height, toJSON: () => ({}) });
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
