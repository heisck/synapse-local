import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ProviderReplyEvent } from "@/lib/providers/provider-reply-stream-types";
import type { CoursePlanMap, GeneratedNodeContent } from "@/lib/plan/plan-types";

const { streamProviderReplyMock } = vi.hoisted(() => ({ streamProviderReplyMock: vi.fn() }));
vi.mock("@/lib/providers/stream-provider-reply", () => ({ streamProviderReply: streamProviderReplyMock }));
vi.mock("@/lib/plan/extract-document-pages", () => ({
  extractDocumentPages: vi.fn(async (_ws: unknown, opts: { startPage: number }) => [
    { page: opts.startPage, title: "Cash", text: "Cash is an asset.", hasDiagram: false, mode: "digital-fast", fromCache: true },
  ]),
}));

const { POST } = await import("@/app/api/plan/[workstationId]/nodes/[nodeId]/stream/route");
const { PlanStore } = await import("@/lib/plan/plan-store");
const { WorkspaceSessionStore } = await import("@/lib/tools/workspace-session-store");

const FINGERPRINT = "e".repeat(64);
const WORKSTATION = { id: "ws-1", name: "Accounts.pdf", fingerprint: FINGERPRINT, pageCount: 3, active: true };
const MAP: CoursePlanMap = {
  version: 1,
  fingerprint: FINGERPRINT,
  workstationId: "ws-1",
  title: "Accounts",
  pageCount: 3,
  mappedThroughPage: 3,
  status: "ready",
  updatedAt: "2026-12-13T00:00:00.000Z",
  skippedPages: [],
  sections: [
    {
      id: "sec-1",
      title: "Basics",
      summary: "",
      nodes: [
        { id: "node-1", index: 1, sectionId: "sec-1", kind: "lesson", title: "Cash", goal: "Know cash", pages: [1], concepts: ["Cash"], hasDiagram: false, estimatedMinutes: 3 },
      ],
    },
  ],
};

let dir: string;
let planStore: InstanceType<typeof PlanStore>;
let sessionStore: InstanceType<typeof WorkspaceSessionStore>;
const g = globalThis as Record<string, unknown>;

beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), "synapse-plan-stream-"));
  planStore = new PlanStore(dir);
  await planStore.saveMap(MAP);
  sessionStore = new WorkspaceSessionStore();
  g.__synapseLocalPlanStore__ = planStore;
  g.__synapseLocalWorkspaceSessionStore__ = sessionStore;
  g.__synapseLocalWorkstationStore__ = { getById: async (id: string) => (id === "ws-1" ? WORKSTATION : null) };
  streamProviderReplyMock.mockReset();
  vi.spyOn(console, "info").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(async () => {
  delete g.__synapseLocalPlanStore__;
  delete g.__synapseLocalWorkspaceSessionStore__;
  delete g.__synapseLocalWorkstationStore__;
  vi.restoreAllMocks();
  await fs.rm(dir, { recursive: true, force: true });
});

function providerStreams(...events: ProviderReplyEvent[]) {
  streamProviderReplyMock.mockImplementation(async function* () {
    yield* events;
  });
}

async function postAndReadEvents(): Promise<string[]> {
  const response = await POST(
    new Request("http://127.0.0.1:3000/api/plan/ws-1/nodes/node-1/stream", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ providerId: "claude-code", model: "sonnet" }),
    }),
    { params: Promise.resolve({ workstationId: "ws-1", nodeId: "node-1" }) },
  );
  const text = await response.text();
  return [...text.matchAll(/^event: (\w+)$/gm)].map((m) => m[1]);
}

describe("POST /api/plan/[workstationId]/nodes/[nodeId]/stream", () => {
  it("sends an error and saves nothing when the model finishes without building a screen or saying anything", async () => {
    providerStreams({ type: "done", sessionId: null, durationMs: 5 });

    expect(await postAndReadEvents()).toEqual(["error"]);
    expect(await planStore.getNodeContent(FINGERPRINT, "node-1")).toBeNull();
  });

  it("sends an error when the provider stream stops without finishing", async () => {
    providerStreams({ type: "text-delta", text: "Here is" });

    expect(await postAndReadEvents()).toEqual(["text", "error"]);
  });

  it("counts the written explanation as the lesson's speech, so a scene cue after it is not refused as silent", async () => {
    providerStreams({ type: "text-delta", text: "The shaded region is every point that obeys both rules." }, { type: "done", sessionId: null, durationMs: 5 });
    const noteSpokenText = vi.spyOn(sessionStore, "noteSpokenText");

    await postAndReadEvents();

    expect(noteSpokenText).toHaveBeenCalledWith(expect.stringMatching(/^plan:ws-1:node-1:/), 55);
  });

  it("deletes its board session when the stream ends", async () => {
    providerStreams({ type: "done", sessionId: null, durationMs: 5 });
    const deleteSession = vi.spyOn(sessionStore, "deleteSession");

    await postAndReadEvents();

    expect(deleteSession).toHaveBeenCalledWith(expect.stringMatching(/^plan:ws-1:node-1:/));
  });

  it("rebuilds instead of serving cached content saved for a different kind of level", async () => {
    const examContent: GeneratedNodeContent = {
      nodeId: "node-1",
      kind: "exam",
      title: "Old exam",
      screens: [{ title: "Old", canvas: { boxes: [] } } as never],
      activities: [],
      summaryTakeaways: [],
      generatedAt: "2026-12-12T00:00:00.000Z",
    };
    await planStore.saveNodeContent(FINGERPRINT, examContent);
    providerStreams({ type: "done", sessionId: null, durationMs: 5 });

    await postAndReadEvents();

    expect(streamProviderReplyMock).toHaveBeenCalledTimes(1);
  });
});
