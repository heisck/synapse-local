import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ProviderReplyEvent } from "@/lib/providers/provider-reply-stream-types";

const { streamProviderReplyMock } = vi.hoisted(() => ({ streamProviderReplyMock: vi.fn() }));
vi.mock("@/lib/providers/stream-provider-reply", () => ({ streamProviderReply: streamProviderReplyMock }));

const { POST } = await import("@/app/api/conversation/stream/route");
const { WorkspaceSessionStore } = await import("@/lib/tools/workspace-session-store");
// A store that keeps canvases in memory only, so these tests never write canvas files.
(globalThis as Record<string, unknown>).__synapseLocalWorkspaceSessionStore__ = new WorkspaceSessionStore();
const { ProviderReplyError } = await import("@/lib/providers/provider-reply-stream-types");

const URL_UNDER_TEST = "http://localhost:3000/api/conversation/stream";
const VALID_BODY = { providerId: "claude-code", model: "haiku", prompt: "Hi" };

function postRequest(body: unknown, headers: Record<string, string> = {}): Request {
  return new Request(URL_UNDER_TEST, {
    method: "POST",
    headers: { host: "localhost:3000", origin: "http://localhost:3000", "content-type": "application/json", ...headers },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}

/** Makes the mocked provider stream play out these events, or throw. */
function providerStreams(...steps: Array<ProviderReplyEvent | Error>) {
  streamProviderReplyMock.mockImplementation(async function* () {
    for (const step of steps) {
      if (step instanceof Error) throw step;
      yield step;
    }
  });
}

beforeEach(() => {
  streamProviderReplyMock.mockReset();
  providerStreams({ type: "done", sessionId: null, durationMs: 1 });
  vi.spyOn(console, "info").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("POST /api/conversation/stream request checks", () => {
  it("refuses a request sent from another website with 403 and never starts the provider", async () => {
    const response = await POST(postRequest(VALID_BODY, { origin: "https://evil.com" }));

    expect(response.status).toBe(403);
    expect(streamProviderReplyMock).not.toHaveBeenCalled();
  });

  it("refuses a bare POST without Origin or Sec-Fetch-Site with 403", async () => {
    const bare = new Request(URL_UNDER_TEST, {
      method: "POST",
      headers: { host: "localhost:3000", "content-type": "application/json" },
      body: JSON.stringify(VALID_BODY),
    });
    const response = await POST(bare);

    expect(response.status).toBe(403);
    expect(streamProviderReplyMock).not.toHaveBeenCalled();
  });

  it("answers 400 with an error message when the body is not valid JSON", async () => {
    const response = await POST(postRequest("{not json"));

    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: "Body must be a JSON object." });
    expect(streamProviderReplyMock).not.toHaveBeenCalled();
  });

  it("answers 400 when the model starts with a dash", async () => {
    const response = await POST(postRequest({ ...VALID_BODY, model: "--dangerously-skip-permissions" }));

    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: 'model must be a model name like "haiku".' });
    expect(streamProviderReplyMock).not.toHaveBeenCalled();
  });
});

describe("POST /api/conversation/stream reply stream", () => {
  it("streams the text and the done event as server-sent events", async () => {
    providerStreams({ type: "text-delta", text: "Hi" }, { type: "done", sessionId: "s1", durationMs: 5 });

    const response = await POST(postRequest(VALID_BODY));

    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("text/event-stream; charset=utf-8");
    expect(await response.text()).toBe(
      'event: text\ndata: {"text":"Hi"}\n\nevent: done\ndata: {"sessionId":"s1","durationMs":5}\n\n',
    );
    expect(streamProviderReplyMock).toHaveBeenCalledWith(expect.objectContaining(VALID_BODY));
  });

  it("keeps a talker's brief out of the spoken text, even split across chunks, and sends it before done", async () => {
    providerStreams(
      { type: "text-delta", text: "A queue is a line. <" },
      { type: "text-delta", text: "brief>Show a queue" },
      { type: "text-delta", text: " lab.</brief>" },
      { type: "done", sessionId: "t1", durationMs: 5 },
    );

    const response = await POST(postRequest({ ...VALID_BODY, role: "talker" }));

    expect(await response.text()).toBe(
      'event: text\ndata: {"text":"A queue is a line. "}\n\nevent: brief\ndata: {"brief":"Show a queue lab."}\n\nevent: done\ndata: {"sessionId":"t1","durationMs":5}\n\n',
    );
    expect(streamProviderReplyMock).toHaveBeenCalledWith(expect.objectContaining({ role: "talker" }));
  });

  it("sends a null brief when the talker says there is nothing to build", async () => {
    providerStreams({ type: "text-delta", text: "Four. <brief>nothing to build</brief>" }, { type: "done", sessionId: null, durationMs: 1 });
    const text = await (await POST(postRequest({ ...VALID_BODY, role: "talker" }))).text();
    expect(text).toContain('event: brief\ndata: {"brief":null}');
    expect(text).not.toContain("nothing to build");
  });

  it("sends a ProviderReplyError message to the browser as an error event", async () => {
    streamProviderReplyMock.mockImplementation(async function* () {
      throw new ProviderReplyError("Claude Code was not found");
    });

    const response = await POST(postRequest(VALID_BODY));

    expect(await response.text()).toBe('event: error\ndata: {"message":"Claude Code was not found"}\n\n');
  });

  it("sends a generic error message for any other failure and logs the real error", async () => {
    const boom = new Error("disk exploded");
    streamProviderReplyMock.mockImplementation(async function* () {
      throw boom;
    });

    const response = await POST(postRequest(VALID_BODY));

    expect(await response.text()).toBe(
      'event: error\ndata: {"message":"Something went wrong while getting the reply."}\n\n',
    );
    expect(console.error).toHaveBeenCalledWith("[ConversationStreamRoute] unexpected failure", boom);
  });

  it("stops the provider stream when the browser cancels the response body", async () => {
    let finallyRan = false;
    streamProviderReplyMock.mockImplementation(async function* () {
      try {
        yield { type: "text-delta", text: "Hi" } satisfies ProviderReplyEvent;
        yield { type: "done", sessionId: null, durationMs: 1 } satisfies ProviderReplyEvent;
      } finally {
        finallyRan = true;
      }
    });

    const response = await POST(postRequest(VALID_BODY));
    const reader = response.body!.getReader();
    await reader.read();
    reader.releaseLock();
    await response.body!.cancel();

    expect(finallyRan).toBe(true);
  });

  it("aborts the signal passed to streamProviderReply immediately when cancelled mid-wait", async () => {
    let generatorAborted = false;
    streamProviderReplyMock.mockImplementation(async function* (opts) {
      yield { type: "text-delta", text: "Hi" } satisfies ProviderReplyEvent;
      await new Promise<void>((resolve) => {
        opts.signal?.addEventListener(
          "abort",
          () => {
            generatorAborted = true;
            resolve();
          },
          { once: true },
        );
      });
    });

    const response = await POST(postRequest(VALID_BODY));
    const reader = response.body!.getReader();
    await reader.read();
    const pendingSecondRead = reader.read();
    await new Promise((r) => setTimeout(r, 10));
    await reader.cancel();
    await pendingSecondRead;

    expect(generatorAborted).toBe(true);
  });
});

describe("POST /api/conversation/stream previews of boxes still streaming in (decision 20)", () => {
  const PUT = "mcp__synapse_workspace__put_elements";
  // The pieces of a real put_elements call as Claude Code streamed them (haiku, 2026-12-09).
  const PIECES = ['{"elements": [{"id":"a","', 'kind":"text","content":', '"The heart pumps bl', 'ood."},{"id":', '"b","kind":"text', '","content":"Four chambers."},{"id":"c', '","kind":"text","content', '":"About 70 beats a minute."}]', "}"];

  function toolInputEvents(tool: string, pieces: string[]): ProviderReplyEvent[] {
    const events: ProviderReplyEvent[] = [{ type: "tool-input", tool, partialJson: "" }];
    let json = "";
    for (const piece of pieces) events.push({ type: "tool-input", tool, partialJson: (json += piece) });
    return events;
  }

  function toolEvents(text: string): Array<{ type: string; canvas?: { elements: Array<{ id: string }> } | null }> {
    return [...text.matchAll(/event: tool\ndata: (.*)\n\n/g)].map((match) => JSON.parse(match[1]));
  }

  it("shows each finished box as a preview on top of the current canvas, then clears the previews when the call returns", async () => {
    const session = "preview-test";
    const { getSharedWorkspaceSessionStore } = await import("@/lib/tools/workspace-session-store");
    getSharedWorkspaceSessionStore().applyCommand(session, {
      type: "set_canvas",
      canvas: { grid: { columns: 2, rows: 2 }, elements: [{ id: "old", kind: "text", title: "", content: "Already here", cell: { column: 1, row: 1, columnSpan: 1, rowSpan: 1 } }] },
    });
    providerStreams(...toolInputEvents(PUT, PIECES), { type: "tool-finished" }, { type: "text-delta", text: "Done." }, { type: "done", sessionId: "p1", durationMs: 5 });

    const text = await (await POST(postRequest({ ...VALID_BODY, workspaceTools: true, workspaceSessionKey: session }))).text();

    const previews = toolEvents(text);
    expect(previews.map((command) => command.type)).toEqual(["preview_canvas", "preview_canvas", "preview_canvas", "preview_canvas", "preview_canvas"]);
    // The first is the call's start (the board as it is), so the build curtain can rise while the call is written.
    expect(previews.slice(0, 4).map((command) => command.canvas?.elements.map((element) => element.id))).toEqual([["old"], ["old", "a"], ["old", "a", "b"], ["old", "a", "b", "c"]]);
    expect(previews[4].canvas).toBeNull();
    // The store, and so the canvas the real call builds on, is untouched by previews.
    expect(getSharedWorkspaceSessionStore().getState(session).canvas?.elements.map((element) => element.id)).toEqual(["old"]);
    expect(text.indexOf('"canvas":null')).toBeLessThan(text.indexOf('event: text\ndata: {"text":"Done."}'));
    expect(text).toContain('event: done\ndata: {"sessionId":"p1","durationMs":5}');
  });

  it("starts each workspace reply's lesson part count at zero, so the part cap counts one reply only", async () => {
    const session = "part-count-test";
    const { getSharedWorkspaceSessionStore } = await import("@/lib/tools/workspace-session-store");
    const store = getSharedWorkspaceSessionStore();
    for (let part = 0; part < 5; part++) store.countPartInReply(session);
    providerStreams({ type: "text-delta", text: "Next part." }, { type: "done", sessionId: "p2", durationMs: 5 });
    await (await POST(postRequest({ ...VALID_BODY, workspaceTools: true, workspaceSessionKey: session }))).text();
    expect(store.countPartInReply(session)).toBe(1);
  });

  it("keeps the builder reply's part count and ended state when a talker aside runs beside it (review)", async () => {
    const session = "talker-aside-test";
    const { getSharedWorkspaceSessionStore } = await import("@/lib/tools/workspace-session-store");
    const store = getSharedWorkspaceSessionStore();
    for (let part = 0; part < 5; part++) store.countPartInReply(session);
    store.endReply(session);
    providerStreams({ type: "text-delta", text: "Good question." }, { type: "done", sessionId: "t1", durationMs: 5 });
    await (await POST(postRequest({ ...VALID_BODY, role: "talker", workspaceTools: true, workspaceSessionKey: session }))).text();
    expect(store.hasReplyEnded(session)).toBe(true);
    expect(store.countPartInReply(session)).toBe(6);
  });

  it("keeps the voice's plan and silence count while its builder runs, and carries only the builder's own commands (phase 8)", async () => {
    const session = "builder-beside-voice";
    const { getSharedWorkspaceSessionStore } = await import("@/lib/tools/workspace-session-store");
    const store = getSharedWorkspaceSessionStore();
    store.planParts(session, [{ id: "lexer", title: "Lexer", shows: "Tokens" }]);
    const voiceCommands: string[] = [];
    const stopVoice = store.subscribe(session, (command) => voiceCommands.push(command.type));
    store.noteSpokenText(session, 5);
    store.applyCommand(session, { type: "show_part", id: "lexer" }, "voice");
    let builderStream = "";
    streamProviderReplyMock.mockImplementation(async function* () {
      store.applyCommand(session, { type: "hide_page" }, "builder");
      yield { type: "text-delta", text: "Building the lexer box now." } as ProviderReplyEvent;
      yield { type: "done", sessionId: "b1", durationMs: 5 } as ProviderReplyEvent;
    });
    builderStream = await (await POST(postRequest({ ...VALID_BODY, role: "builder", workspaceTools: true, workspaceSessionKey: session }))).text();
    stopVoice();
    expect(store.plannedParts(session).map((part) => part.id)).toEqual(["lexer"]);
    // The builder's words are never spoken, so they do not count as words after the shown part.
    expect(store.charsSpokenSinceScreenChange(session)).toBe(0);
    expect(builderStream).toContain('"type":"hide_page"');
    expect(voiceCommands).toEqual(["show_part"]);
  });

  it("keeps the plan for the page's next lesson reply and drops it for a new learner turn (p11h: the builder's box was refused)", async () => {
    const session = "chained-lesson-reply";
    const { getSharedWorkspaceSessionStore } = await import("@/lib/tools/workspace-session-store");
    const store = getSharedWorkspaceSessionStore();
    store.planParts(session, [{ id: "lexer", title: "Lexer", shows: "Tokens" }]);
    providerStreams({ type: "text-delta", text: "Next, the parser." }, { type: "done", sessionId: "v1", durationMs: 5 });
    await (await POST(postRequest({ ...VALID_BODY, role: "voice", workspaceTools: true, workspaceSessionKey: session, continuesLesson: true }))).text();
    expect(store.plannedParts(session).map((part) => part.id)).toEqual(["lexer"]);
    providerStreams({ type: "text-delta", text: "Good question." }, { type: "done", sessionId: "v1", durationMs: 5 });
    await (await POST(postRequest({ ...VALID_BODY, role: "voice", workspaceTools: true, workspaceSessionKey: session }))).text();
    expect(store.plannedParts(session)).toEqual([]);
  });

  it("previews nothing for other tools or when the turn has no workspace tools, and only marks the build for videos", async () => {
    const events: ProviderReplyEvent[] = [
      ...toolInputEvents("mcp__synapse_workspace__find_images", ['{"query": "heart"}']),
      { type: "tool-finished" },
      ...toolInputEvents(PUT, ['{"elements": [{"id":"v","kind":"video","data":{"url":"https://youtu.be/x"}}', "]}"]),
      { type: "tool-finished" },
      { type: "text-delta", text: "Hi" },
      { type: "done", sessionId: null, durationMs: 1 },
    ];
    providerStreams(...events);
    const videoOnly = toolEvents(await (await POST(postRequest({ ...VALID_BODY, workspaceTools: true, workspaceSessionKey: "preview-none" }))).text());
    expect(videoOnly.map((command) => command.canvas?.elements.map((element) => element.id) ?? null)).toEqual([[], null]);

    providerStreams(...toolInputEvents(PUT, PIECES), { type: "tool-finished" }, { type: "text-delta", text: "Hi" }, { type: "done", sessionId: null, durationMs: 1 });
    const text = await (await POST(postRequest(VALID_BODY))).text();
    expect(toolEvents(text)).toEqual([]);
    expect(text).toBe('event: text\ndata: {"text":"Hi"}\n\nevent: done\ndata: {"sessionId":null,"durationMs":1}\n\n');
  });

  it("skips a preview the canvas refuses and still clears the ones shown", async () => {
    providerStreams(
      ...toolInputEvents(PUT, ['{"elements": [{"id":"a","kind":"text","content":"One"}', ',{"id":"b","kind":"nonsense"}', "]}"]),
      { type: "tool-finished" },
      { type: "done", sessionId: null, durationMs: 1 },
    );
    const previews = toolEvents(await (await POST(postRequest({ ...VALID_BODY, workspaceTools: true, workspaceSessionKey: "preview-refused" }))).text());
    expect(previews.map((command) => command.canvas?.elements.map((element) => element.id) ?? null)).toEqual([[], ["a"], null]);
  });
});
