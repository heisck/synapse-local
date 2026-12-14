import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { POST } from "@/app/api/plan/[workstationId]/progress/route";
import { PlanStore } from "@/lib/plan/plan-store";

const FINGERPRINT = "f".repeat(64);
const g = globalThis as Record<string, unknown>;
let dir: string;
let store: PlanStore;

beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), "synapse-plan-progress-"));
  store = new PlanStore(dir);
  g.__synapseLocalPlanStore__ = store;
  g.__synapseLocalWorkstationStore__ = { getById: async () => ({ id: "ws-1", fingerprint: FINGERPRINT }) };
});

afterEach(async () => {
  delete g.__synapseLocalPlanStore__;
  delete g.__synapseLocalWorkstationStore__;
  await fs.rm(dir, { recursive: true, force: true });
});

function complete(body: object) {
  return POST(
    new Request("http://127.0.0.1:3000/api/plan/ws-1/progress", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    }),
    { params: Promise.resolve({ workstationId: "ws-1" }) },
  );
}

describe("POST /api/plan/[workstationId]/progress", () => {
  it("gives the tier's standard XP when the runner sends none or zero", async () => {
    expect((await complete({ nodeId: "node-1", tier: "lesson", stars: 3 })).status).toBe(200);
    expect((await complete({ nodeId: "node-2", tier: "milestone", stars: 3, xpEarned: 0 })).status).toBe(200);

    expect((await store.getProgress(FINGERPRINT)).xp).toBe(40 + 150);
  });

  it("keeps a positive XP the runner earned", async () => {
    await complete({ nodeId: "node-1", tier: "activity", stars: 2, xpEarned: 75 });

    expect((await store.getProgress(FINGERPRINT)).xp).toBe(75);
  });
});
