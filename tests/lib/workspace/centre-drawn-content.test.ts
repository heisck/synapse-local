// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { centringShiftX, measureDrawnExtent } from "@/lib/workspace/centre-drawn-content";

describe("centringShiftX", () => {
  const view = { left: 0, right: 1000 };

  it("moves left-huddled content to the middle (r11: three cards at the left of a full-screen box)", () => {
    expect(centringShiftX(view, { left: 10, right: 310 })).toBe(340);
  });

  it("moves right-huddled content back left", () => {
    expect(centringShiftX(view, { left: 700, right: 980 })).toBe(-340);
  });

  it("leaves content that is already centred, within the tolerance", () => {
    expect(centringShiftX(view, { left: 345, right: 645 })).toBe(0);
    expect(centringShiftX(view, { left: 0, right: 1000 })).toBe(0);
  });

  it("never moves content that does not fit across, so nothing is pushed out of sight", () => {
    expect(centringShiftX(view, { left: -20, right: 600 })).toBe(0);
    expect(centringShiftX(view, { left: 100, right: 1040 })).toBe(0);
  });

  it("works in a view that does not start at 0", () => {
    expect(centringShiftX({ left: 200, right: 600 }, { left: 200, right: 300 })).toBe(150);
  });
});

describe("measureDrawnExtent", () => {
  it("excludes hidden .synapse-scene-off future scenes when ignoreHidden is true so floating captions use empty space", () => {
    const root = document.createElement("div");
    const scene1 = document.createElement("div");
    scene1.style.border = "1px solid rgb(0, 0, 0)";
    scene1.getBoundingClientRect = () => new DOMRect(20, 20, 400, 120);

    const scene2 = document.createElement("div");
    scene2.className = "synapse-scene-off";
    scene2.style.border = "1px solid rgb(0, 0, 0)";
    scene2.getBoundingClientRect = () => new DOMRect(20, 160, 400, 460);

    root.append(scene1, scene2);
    document.body.append(root);

    // Centering (ignoreHidden = false) counts future scenes so layout stays stable across steps.
    expect(measureDrawnExtent(root, 800, false)).toEqual({ left: 20, top: 20, right: 420, bottom: 620 });
    // Caption placement (ignoreHidden = true) sees only the currently visible scene, freeing the bottom 460px!
    expect(measureDrawnExtent(root, 800, true)).toEqual({ left: 20, top: 20, right: 420, bottom: 140 });

    root.remove();
  });
});
