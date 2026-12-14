import { describe, expect, it } from "vitest";
import { hashSeed, seededShuffle } from "@/lib/seeded-shuffle";

describe("seededShuffle", () => {
  it("gives the same order for the same seed and keeps every item", () => {
    const items = ["a", "b", "c", "d", "e", "f"];
    const first = seededShuffle(items, "node-7");
    expect(seededShuffle(items, "node-7")).toEqual(first);
    expect([...first].sort()).toEqual(items);
    expect(items).toEqual(["a", "b", "c", "d", "e", "f"]);
  });

  it("orders differently for different seeds", () => {
    const items = Array.from({ length: 10 }, (_, i) => i);
    expect(seededShuffle(items, "seed-one")).not.toEqual(seededShuffle(items, "seed-two"));
  });

  it("handles empty and single-item lists", () => {
    expect(seededShuffle([], "x")).toEqual([]);
    expect(seededShuffle(["only"], "x")).toEqual(["only"]);
  });
});

describe("hashSeed", () => {
  it("is FNV-1a: the empty string gives the offset basis", () => {
    expect(hashSeed("")).toBe(2166136261);
    expect(hashSeed("abc")).toBe(hashSeed("abc"));
    expect(hashSeed("abc")).not.toBe(hashSeed("abd"));
  });
});
