// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { measureBoardForModel } from "@/lib/workspace/measure-board-for-model";

function sized<T extends HTMLElement>(node: T, width: number, height: number): T {
  Object.defineProperty(node, "clientWidth", { value: width });
  Object.defineProperty(node, "clientHeight", { value: height });
  Object.defineProperty(node, "offsetWidth", { value: width });
  Object.defineProperty(node, "offsetHeight", { value: height });
  return node;
}

function board(boxes: [string, number, number][]): HTMLElement {
  const root = document.createElement("div");
  const node = sized(document.createElement("div"), 1440, 900);
  node.setAttribute("data-canvas-board", "");
  for (const [id, width, height] of boxes) {
    const box = sized(document.createElement("section"), width, height);
    box.setAttribute("data-canvas-element", id);
    node.append(box);
  }
  root.append(node);
  return root;
}

describe("measureBoardForModel", () => {
  it("reports the board and each box's resting size as laid out now", () => {
    expect(measureBoardForModel(board([["slide", 1000, 569], ["compiler_stages", 428, 900]]))).toEqual({
      width: 1440, height: 900, boxes: [{ id: "slide", width: 1000, height: 569 }, { id: "compiler_stages", width: 428, height: 900 }],
    });
  });

  it("leaves the boxes out when asked for the size only", () => {
    expect(measureBoardForModel(board([["slide", 1000, 569]]), false)).toEqual({ width: 1440, height: 900 });
  });

  it("skips boxes with no size or an id the server would refuse, and caps the list at 24", () => {
    const many: [string, number, number][] = Array.from({ length: 30 }, (_, i) => [`b${i}`, 100, 100]);
    const measured = measureBoardForModel(board([["hidden", 0, 0], ["bad id!", 100, 100], ...many]));
    expect(measured?.boxes).toHaveLength(24);
    expect(measured?.boxes?.[0].id).toBe("b0");
  });

  it("falls back to the voice surface, with no boxes, before any box is shown", () => {
    const root = document.createElement("div");
    const surface = sized(document.createElement("div"), 390, 700);
    surface.setAttribute("data-voice-surface", "");
    root.append(surface);
    expect(measureBoardForModel(root)).toEqual({ width: 390, height: 700 });
  });

  it("returns null when nothing is laid out yet", () => {
    expect(measureBoardForModel(document.createElement("div"))).toBeNull();
  });
});
