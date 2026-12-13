import { describe, expect, it } from "vitest";
import { pickTrailWorld, TRAIL_WORLDS } from "@/lib/plan/trail-scenery";

describe("TRAIL_WORLDS scenery catalog", () => {
  it("provides at least 25 distinct named SVG worlds with varied sky, birds, and flora", () => {
    expect(TRAIL_WORLDS.length).toBeGreaterThanOrEqual(25);
    const ids = new Set(TRAIL_WORLDS.map((w) => w.id));
    const names = new Set(TRAIL_WORLDS.map((w) => w.name));
    expect(ids.size).toBe(TRAIL_WORLDS.length);
    expect(names.size).toBe(TRAIL_WORLDS.length);
    expect(new Set(TRAIL_WORLDS.map((w) => w.flora)).size).toBeGreaterThanOrEqual(6);
    expect(new Set(TRAIL_WORLDS.map((w) => w.celestial)).size).toBeGreaterThanOrEqual(5);
  });

  it("deterministically assigns varied worlds across different slide fingerprints", () => {
    const a1 = pickTrailWorld("a".repeat(64));
    const a2 = pickTrailWorld("a".repeat(64));
    expect(a1.id).toBe(a2.id);

    const uniqueAssigned = new Set(
      Array.from({ length: 40 }, (_, i) => pickTrailWorld(`deck-fingerprint-${i}`).id),
    );
    expect(uniqueAssigned.size).toBeGreaterThanOrEqual(15);
  });
});
