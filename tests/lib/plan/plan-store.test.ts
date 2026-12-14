import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PlanStore } from "@/lib/plan/plan-store";
import { getWeakConcepts } from "@/lib/plan/plan-types";

const FINGERPRINT = "d".repeat(64);

describe("PlanStore", () => {
  const tempDirs: string[] = [];

  afterEach(async () => {
    while (tempDirs.length) {
      await fs.rm(tempDirs.pop()!, { recursive: true, force: true });
    }
  });

  it("persists progress, ranks weak concepts, and advances tier celebration cursors", async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "synapse-plan-store-"));
    tempDirs.push(dir);
    const store = new PlanStore(dir);

    const first = await store.recordNodeCompletion(FINGERPRINT, {
      nodeId: "node-1",
      tier: "lesson",
      stars: 2,
      scorePercent: 75,
      xpEarned: 45,
      conceptResults: [
        { concept: "Recursion", correct: false },
        { concept: "Recursion", correct: false },
        { concept: "Loops", correct: true },
      ],
      missedConcepts: ["Recursion"],
    });
    expect(first.celebrationSlot).toBe(0);
    expect(first.progress.xp).toBe(45);
    expect(first.progress.streak).toBe(1);
    expect(getWeakConcepts(first.progress)).toEqual(["Recursion"]);

    const second = await store.recordNodeCompletion(FINGERPRINT, {
      nodeId: "node-2",
      tier: "lesson",
      stars: 3,
      scorePercent: 100,
      xpEarned: 55,
      conceptResults: [{ concept: "Loops", correct: true }],
      missedConcepts: [],
    });
    expect(second.celebrationSlot).toBe(1);
    expect(second.progress.xp).toBe(100);
    expect(second.progress.streak).toBe(2);
  });

  it("counts concepts and levels named like Object.prototype members as ordinary ones, never touching the prototype", async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "synapse-plan-store-"));
    tempDirs.push(dir);
    const store = new PlanStore(dir);
    const { progress } = await store.recordNodeCompletion(FINGERPRINT, {
      nodeId: "constructor",
      tier: "lesson",
      stars: 3,
      xpEarned: 40,
      conceptResults: [
        { concept: "constructor", correct: true },
        { concept: "toString", correct: false },
        { concept: "__proto__", correct: true },
      ],
    });
    expect(progress.xp).toBe(40);
    expect(progress.conceptStats.constructor).toMatchObject({ correct: 1, wrong: 0 });
    expect(progress.conceptStats.toString).toMatchObject({ correct: 0, wrong: 1 });
    expect(Object.getPrototypeOf(progress.conceptStats)).toBe(Object.prototype);
    expect(({} as Record<string, unknown>).correct).toBeUndefined();
    const saved = await store.getProgress(FINGERPRINT);
    expect(Object.keys(saved.conceptStats).sort()).toEqual(["constructor", "toString"]);
  });

  it("adds XP once when the same level is completed twice at the same moment", async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "synapse-plan-store-"));
    tempDirs.push(dir);
    const store = new PlanStore(dir);
    const finish = () => store.recordNodeCompletion(FINGERPRINT, { nodeId: "node-1", tier: "lesson", stars: 3, xpEarned: 40 });

    const results = await Promise.all([finish(), finish(), finish()]);

    expect((await store.getProgress(FINGERPRINT)).xp).toBe(40);
    expect(results.map((r) => r.celebrationSlot)).toEqual([0, 1, 2]);
    expect(await fs.readdir(path.join(dir, FINGERPRINT))).toEqual(["progress.json"]);
  });

  it("sets a corrupt progress file aside instead of overwriting it", async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "synapse-plan-store-"));
    tempDirs.push(dir);
    const store = new PlanStore(dir);
    await fs.mkdir(path.join(dir, FINGERPRINT));
    await fs.writeFile(path.join(dir, FINGERPRINT, "progress.json"), "{ half written");
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});

    expect((await store.getProgress(FINGERPRINT)).xp).toBe(0);
    await store.recordNodeCompletion(FINGERPRINT, { nodeId: "node-1", tier: "lesson", stars: 3, xpEarned: 40 });

    const files = await fs.readdir(path.join(dir, FINGERPRINT));
    const kept = files.find((name) => name.startsWith("progress.json.corrupt-"));
    expect(kept).toBeDefined();
    expect(await fs.readFile(path.join(dir, FINGERPRINT, kept!), "utf-8")).toBe("{ half written");
    expect(warn).toHaveBeenCalledWith("[PlanStore] set aside corrupt progress.json", expect.anything());
  });

  it("rejects unsafe fingerprints and node ids to prevent path traversal", async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "synapse-plan-safe-"));
    tempDirs.push(dir);
    const store = new PlanStore(dir);

    await expect(store.getMap("../etc/passwd")).rejects.toThrow("Invalid document fingerprint");
    await expect(store.getNodeContent(FINGERPRINT, "../escape")).rejects.toThrow("Invalid node id");
  });
});
