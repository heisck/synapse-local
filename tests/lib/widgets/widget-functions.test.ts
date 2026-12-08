import { describe, expect, it } from "vitest";
import { WIDGET_FUNCTIONS as f } from "@/lib/widgets/widget-functions";

describe("WIDGET_FUNCTIONS", () => {
  it("counts lists and text, and treats anything else as empty", () => {
    expect(f.count({ of: [1, 2, 3] })).toBe(3);
    expect(f.count({ of: "abc" })).toBe(3);
    expect(f.count({ of: undefined })).toBe(0);
  });

  it("sums, finds min/max, skipping values that are not numbers", () => {
    expect(f.sum({ of: [1, "2", "x", 3] })).toBe(6);
    expect(f.min({ of: [4, 2, 9] })).toBe(2);
    expect(f.max({ of: [4, 2, 9] })).toBe(9);
    expect(f.max({ of: [] })).toBeNull();
    // A single number is a list of one; nothing at all is empty.
    expect(f.min({ of: 7 })).toBe(7);
    expect(f.max({ of: undefined })).toBeNull();
  });

  it("reads the first and last item, or null when empty", () => {
    expect(f.first({ of: [7, 8] })).toBe(7);
    expect(f.last({ of: [7, 8] })).toBe(8);
    expect(f.last({ of: [] })).toBeNull();
  });

  it("joins with a separator, defaulting to a comma", () => {
    expect(f.join({ of: [1, 2] })).toBe("1, 2");
    expect(f.join({ of: [1, 2], with: " → " })).toBe("1 → 2");
  });
});
