import { describe, expect, it } from "vitest";
import { BARGE_IN, createBargeInDetector } from "@/lib/voice/barge-in";

describe("createBargeInDetector", () => {
  it("fires once only after confident speech is held past holdMs", () => {
    const detector = createBargeInDetector(BARGE_IN);
    expect(detector.frame(0.8, 100, true)).toBe(false);
    expect(detector.frame(0.85, 399, true)).toBe(false);
    expect(detector.frame(0.85, 400, true)).toBe(true);
    expect(detector.frame(0.9, 500, true)).toBe(false);
  });

  it("resets when probability drops below releaseBelow or when not listening", () => {
    const detector = createBargeInDetector(BARGE_IN);
    expect(detector.frame(0.8, 100, true)).toBe(false);
    // Hysteresis zone (between 0.3 and 0.7) preserves the run without advancing.
    expect(detector.frame(0.5, 250, true)).toBe(false);
    expect(detector.frame(0.2, 300, true)).toBe(false);
    // Must hold another full 300ms after reset.
    expect(detector.frame(0.8, 350, true)).toBe(false);
    expect(detector.frame(0.8, 649, true)).toBe(false);
    expect(detector.frame(0.8, 650, true)).toBe(true);

    // Leaving listening state resets the latch so a new speech run can fire again.
    expect(detector.frame(0.8, 700, false)).toBe(false);
    expect(detector.frame(0.8, 800, true)).toBe(false);
    expect(detector.frame(0.8, 1100, true)).toBe(true);
  });
});
