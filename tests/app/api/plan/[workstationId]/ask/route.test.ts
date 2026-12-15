import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { streamProviderReplyMock } = vi.hoisted(() => ({ streamProviderReplyMock: vi.fn() }));
vi.mock("@/lib/providers/stream-provider-reply", () => ({ streamProviderReply: streamProviderReplyMock }));

const { POST } = await import("@/app/api/plan/[workstationId]/ask/route");
const { WorkspaceSessionStore } = await import("@/lib/tools/workspace-session-store");

const WORKSTATION = { id: "ws-1", name: "Algebra.pdf", fingerprint: "a".repeat(64), pageCount: 9, currentPage: 3, active: true };
const g = globalThis as Record<string, unknown>;

beforeEach(() => {
  g.__synapseLocalWorkspaceSessionStore__ = new WorkspaceSessionStore();
  g.__synapseLocalWorkstationStore__ = { getById: async (id: string) => (id === "ws-1" ? WORKSTATION : null) };
  streamProviderReplyMock.mockReset();
  streamProviderReplyMock.mockImplementation(async function* () {
    yield { type: "done", sessionId: null, durationMs: 5 };
  });
  vi.spyOn(console, "info").mockImplementation(() => {});
});

afterEach(() => {
  delete g.__synapseLocalWorkspaceSessionStore__;
  delete g.__synapseLocalWorkstationStore__;
  vi.restoreAllMocks();
});

/** Asks the route a question and returns the prompt and system prompt it gave the provider. */
async function ask(extra: Record<string, unknown>): Promise<{ prompt: string; systemPrompt: string }> {
  const response = await POST(
    new Request("http://127.0.0.1:3000/api/plan/ws-1/ask", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ providerId: "claude-code", model: "haiku", question: "what is x squared", pages: [], ...extra }),
    }),
    { params: Promise.resolve({ workstationId: "ws-1" }) },
  );
  await response.text();
  return streamProviderReplyMock.mock.calls[0][0];
}

describe("POST /api/plan/[workstationId]/ask", () => {
  it("tells the tutor a spoken question came through speech recognition, naming the document it is about", async () => {
    const { prompt, systemPrompt } = await ask({ via: "speech" });
    expect(prompt).toMatch(/Learner question: \(Not spoken: the learner said this aloud and speech recognition wrote it down/);
    expect(prompt).toContain('"Algebra.pdf", page 3');
    expect(prompt).toMatch(/\n\nwhat is x squared$/);
    // The system prompt says what the note means, and never offers the Type box Plan does not have.
    expect(systemPrompt).toContain("Their words open with the app's note on how they arrived");
    expect(systemPrompt).not.toContain("open_typing_box");
  });

  it("tells the tutor a typed question is exactly as written", async () => {
    const { prompt } = await ask({ via: "keyboard" });
    expect(prompt).toMatch(/Learner question: \(Not spoken: the learner typed this, so its spelling, symbols and code are exactly as they wrote them\.\)\n\nwhat is x squared$/);
  });

  it("adds no note for an input it does not know, so a page cannot claim one by sending any text", async () => {
    for (const via of [undefined, "telepathy", "Keyboard"]) {
      streamProviderReplyMock.mockClear();
      const { prompt } = await ask({ via });
      expect(prompt).toMatch(/Learner question: what is x squared$/);
    }
  });
});
