import { describe, expect, it } from "vitest";
import { centringShiftX } from "@/lib/workspace/centre-drawn-content";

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
