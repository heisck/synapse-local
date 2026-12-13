import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { CELEBRATION_CATALOG, pickCelebration } from "@/lib/plan/celebration-catalog";

describe("CELEBRATION_CATALOG", () => {
  it("contains at least 50 distinct studio Lottie celebrations backed by valid JSON files on disk", () => {
    expect(CELEBRATION_CATALOG.length).toBeGreaterThanOrEqual(50);

    const ids = new Set<string>();
    const files = new Set<string>();
    for (const asset of CELEBRATION_CATALOG) {
      expect(ids.has(asset.id)).toBe(false);
      expect(files.has(asset.file)).toBe(false);
      ids.add(asset.id);
      files.add(asset.file);

      const diskPath = path.join(process.cwd(), "public", asset.file.replace(/^\//, ""));
      expect(fs.existsSync(diskPath)).toBe(true);
      const parsed = JSON.parse(fs.readFileSync(diskPath, "utf-8")) as { v?: string; layers?: unknown[] };
      expect(typeof parsed.v).toBe("string");
      expect(Array.isArray(parsed.layers)).toBe(true);
    }
  });

  it("rotates cleanly through distinct celebrations per tier without repeating back-to-back", () => {
    for (const tier of ["lesson", "activity", "milestone"] as const) {
      const first = pickCelebration(tier, 0);
      const second = pickCelebration(tier, 1);
      const third = pickCelebration(tier, 2);
      expect(first.tier).toBe(tier);
      expect(second.tier).toBe(tier);
      expect(first.id).not.toBe(second.id);
      expect(second.id).not.toBe(third.id);
    }
  });
});
