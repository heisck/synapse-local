import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CoursePlanMap, GeneratedNodeContent } from "@/lib/plan/plan-types";

const { authorPlanNodeMock } = vi.hoisted(() => ({ authorPlanNodeMock: vi.fn() }));
vi.mock("@/lib/plan/author-plan-node", () => ({ authorPlanNode: authorPlanNodeMock }));

const { POST } = await import("@/app/api/plan/[workstationId]/nodes/[nodeId]/route");
const { PlanStore } = await import("@/lib/plan/plan-store");

const FINGERPRINT = "a".repeat(64);
const g = globalThis as Record<string, unknown>;
const NODE = { id: "node-4", index: 4, sectionId: "sec-1", kind: "activity" as const, title: "Debits", goal: "Know debits", pages: [4], concepts: ["Debit"], hasDiagram: false, estimatedMinutes: 3 };
const MAP: CoursePlanMap = {
  version: 1, fingerprint: FINGERPRINT, workstationId: "ws-1", title: "Accounts", pageCount: 4, mappedThroughPage: 4,
  status: "ready", updatedAt: "", skippedPages: [], sections: [{ id: "sec-1", title: "Basics", summary: "", nodes: [NODE] }],
};
function content(kind: GeneratedNodeContent["kind"]): GeneratedNodeContent {
  return { nodeId: "node-4", kind, title: "x", activities: [], summaryTakeaways: [], generatedAt: "" };
}

let dir: string;
let store: InstanceType<typeof PlanStore>;

beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), "synapse-plan-node-"));
  store = new PlanStore(dir);
  await store.saveMap(MAP);
  g.__synapseLocalPlanStore__ = store;
  g.__synapseLocalWorkstationStore__ = { getById: async () => ({ id: "ws-1", fingerprint: FINGERPRINT }) };
  authorPlanNodeMock.mockReset().mockResolvedValue(content("activity"));
});

afterEach(async () => {
  delete g.__synapseLocalPlanStore__;
  delete g.__synapseLocalWorkstationStore__;
  await fs.rm(dir, { recursive: true, force: true });
});

function open() {
  return POST(
    new Request("http://127.0.0.1:3000/api/plan/ws-1/nodes/node-4", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ providerId: "claude-code", model: "sonnet" }),
    }),
    { params: Promise.resolve({ workstationId: "ws-1", nodeId: "node-4" }) },
  );
}

describe("POST /api/plan/[workstationId]/nodes/[nodeId]", () => {
  it("serves cached content of the same kind without asking the model", async () => {
    await store.saveNodeContent(FINGERPRINT, content("activity"));

    expect(await (await open()).json()).toMatchObject({ cached: true });
    expect(authorPlanNodeMock).not.toHaveBeenCalled();
  });

  it("authors the level again when the cached content was saved for a different kind of level", async () => {
    await store.saveNodeContent(FINGERPRINT, content("exam"));

    expect(await (await open()).json()).toMatchObject({ cached: false, content: { kind: "activity" } });
    expect(authorPlanNodeMock).toHaveBeenCalledTimes(1);
  });

  it("refuses to write a teaching level, which only the live board builds, without asking the model", async () => {
    await store.saveMap({ ...MAP, sections: [{ ...MAP.sections[0], nodes: [{ ...NODE, kind: "lesson" }] }] });

    const res = await open();
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ error: "This level is built on the live board. Open it from the trail." });
    expect(authorPlanNodeMock).not.toHaveBeenCalled();
  });
});
