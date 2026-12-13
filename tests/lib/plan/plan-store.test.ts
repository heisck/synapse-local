import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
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

  it("rejects unsafe fingerprints and node ids to prevent path traversal", async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "synapse-plan-safe-"));
    tempDirs.push(dir);
    const store = new PlanStore(dir);

    await expect(store.getMap("../etc/passwd")).rejects.toThrow("Invalid document fingerprint");
    await expect(store.getNodeContent(FINGERPRINT, "../escape")).rejects.toThrow("Invalid node id");
  });
});
