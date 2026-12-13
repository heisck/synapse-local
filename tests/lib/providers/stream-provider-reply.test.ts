import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ProviderReplyEvent } from "@/lib/providers/provider-reply-stream-types";

const { streamClaudeCodeReplyMock, streamAntigravityReplyMock, streamCodexReplyMock, streamGeminiCliReplyMock, listProviderModelsMock } = vi.hoisted(() => ({
  streamClaudeCodeReplyMock: vi.fn(),
  streamGeminiCliReplyMock: vi.fn(),
  streamAntigravityReplyMock: vi.fn(),
  streamCodexReplyMock: vi.fn(),
  listProviderModelsMock: vi.fn(),
}));

vi.mock("@/lib/providers/claude-code/stream-claude-code-reply", () => ({ streamClaudeCodeReply: streamClaudeCodeReplyMock }));
vi.mock("@/lib/providers/antigravity/stream-antigravity-reply", () => ({ streamAntigravityReply: streamAntigravityReplyMock }));
vi.mock("@/lib/providers/codex/stream-codex-reply", () => ({ streamCodexReply: streamCodexReplyMock }));
vi.mock("@/lib/providers/gemini-cli/stream-gemini-cli-reply", () => ({ streamGeminiCliReply: streamGeminiCliReplyMock }));
vi.mock("@/lib/providers/list-provider-models", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/providers/list-provider-models")>()),
  listProviderModels: listProviderModelsMock,
}));

const { getActiveWorkstationMock } = vi.hoisted(() => ({ getActiveWorkstationMock: vi.fn() }));
vi.mock("@/lib/workstations/workstation-store", () => ({ getSharedWorkstationStore: () => ({ getActive: getActiveWorkstationMock }) }));

const { streamProviderReply } = await import("@/lib/providers/stream-provider-reply");
const { getSharedWorkspaceSessionStore } = await import("@/lib/tools/workspace-session-store");
const { ProviderReplyError } = await import("@/lib/providers/provider-reply-stream-types");

const ALIASES = { source: "aliases", models: [{ id: "haiku", label: "Haiku" }, { id: "sonnet", label: "Sonnet" }] };
const CLI_LIST = { source: "cli", models: [{ id: "a", label: "A" }] };
const ANTIGRAVITY_MODEL = "gemini-3.8-flash-low";
const WORKDIR_PATTERN = /synapse-local[\\/]provider-workdir$/;

let dir: string;
let settingsPath: string;

/** Makes the mocked Claude Code adapter play out these events or errors. */
function adapterRuns(...steps: Array<ProviderReplyEvent | Error>) {
  streamClaudeCodeReplyMock.mockImplementation(async function* () {
    for (const step of steps) {
      if (step instanceof Error) throw step;
      yield step;
    }
  });
}

async function collect(stream: AsyncGenerator<ProviderReplyEvent>) {
  const events: ProviderReplyEvent[] = [];
  for await (const event of stream) events.push(event);
  return events;
}

/** Runs the stream and returns the error it threw, so the test can check the message and type. */
async function errorFrom(stream: AsyncGenerator<ProviderReplyEvent>): Promise<unknown> {
  try {
    await collect(stream);
  } catch (error) {
    return error;
  }
  throw new Error("expected the stream to throw, but it finished");
}

beforeEach(async () => {
  dir = await mkdtemp(path.join(os.tmpdir(), "synapse-stream-reply-"));
  settingsPath = path.join(dir, "provider-commands.json");
  streamClaudeCodeReplyMock.mockReset();
  streamAntigravityReplyMock.mockReset();
  streamCodexReplyMock.mockReset();
  listProviderModelsMock.mockReset();
  listProviderModelsMock.mockResolvedValue(null);
  adapterRuns({ type: "done", sessionId: null, durationMs: 1 });
  streamAntigravityReplyMock.mockImplementation(async function* () {
    yield { type: "done", sessionId: null, durationMs: 1 };
  });
  streamCodexReplyMock.mockImplementation(async function* () {
    yield { type: "done", sessionId: null, durationMs: 1 };
  });
  streamGeminiCliReplyMock.mockReset();
  streamGeminiCliReplyMock.mockImplementation(async function* () {
    yield { type: "done", sessionId: null, durationMs: 1 };
  });
  vi.spyOn(console, "info").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

describe("streamProviderReply provider checks", () => {
  it("throws a ProviderReplyError for a provider this app does not know", async () => {
    const error = await errorFrom(streamProviderReply({ providerId: "x", model: "haiku", prompt: "hi" }, settingsPath));

    expect(error).toBeInstanceOf(ProviderReplyError);
    expect((error as Error).message).toBe('Unknown provider "x".');
    expect(streamClaudeCodeReplyMock).not.toHaveBeenCalled();
  });

  it("routes codex to its adapter with the default command 'codex' and the working folder", async () => {
    await collect(streamProviderReply({ providerId: "codex", model: "gpt-6-luna", prompt: "hi" }, settingsPath));

    expect(listProviderModelsMock).toHaveBeenCalledWith("codex", "codex");
    expect(streamCodexReplyMock).toHaveBeenCalledWith(
      expect.objectContaining({
        command: "codex",
        model: "gpt-6-luna",
        prompt: "hi",
        workingDirectory: expect.stringMatching(WORKDIR_PATTERN),
      }),
    );
    expect(streamClaudeCodeReplyMock).not.toHaveBeenCalled();
    expect(streamAntigravityReplyMock).not.toHaveBeenCalled();
  });

  it("starts the codex adapter with the user's own command from the settings file", async () => {
    await writeFile(settingsPath, JSON.stringify({ codex: "/opt/codex" }), "utf8");

    await collect(streamProviderReply({ providerId: "codex", model: "gpt-6-luna", prompt: "hi" }, settingsPath));

    expect(streamCodexReplyMock).toHaveBeenCalledWith(expect.objectContaining({ command: "/opt/codex" }));
  });

  it("rejects an unknown codex model before starting the adapter, using its CLI model list", async () => {
    listProviderModelsMock.mockResolvedValue({ source: "cli", models: [{ id: "gpt-6-luna", label: "GPT 6 Luna" }] });

    const error = await errorFrom(streamProviderReply({ providerId: "codex", model: "no-such", prompt: "hi" }, settingsPath));

    expect((error as Error).message).toContain('Codex has no model "no-such".');
    expect((error as Error).message).toContain("Models you can pick: gpt-6-luna.");
    expect(streamCodexReplyMock).not.toHaveBeenCalled();
  });

  it("routes Gemini CLI to its adapter with the default command 'gemini', in its own folder of settings", async () => {
    await collect(streamProviderReply({ providerId: "gemini-cli", model: "flash", prompt: "hi" }, settingsPath));

    expect(streamGeminiCliReplyMock).toHaveBeenCalledWith(
      expect.objectContaining({ command: "gemini", model: "flash", workingDirectory: expect.stringMatching(/provider-workdir[\\/]gemini-cli[\\/]plain$/) }),
    );
    expect(streamClaudeCodeReplyMock).not.toHaveBeenCalled();
  });
});

describe("streamProviderReply command", () => {
  it("starts the adapter with the default command 'claude' when the user has set none", async () => {
    await collect(streamProviderReply({ providerId: "claude-code", model: "haiku", prompt: "hi" }, settingsPath));

    expect(listProviderModelsMock).toHaveBeenCalledWith("claude-code", "claude");
    expect(streamClaudeCodeReplyMock).toHaveBeenCalledWith(expect.objectContaining({ command: "claude", model: "haiku", prompt: "hi" }));
  });

  it("starts the adapter in the provider working folder, never the project folder", async () => {
    await collect(streamProviderReply({ providerId: "claude-code", model: "haiku", prompt: "hi" }, settingsPath));

    expect(streamClaudeCodeReplyMock).toHaveBeenCalledWith(
      expect.objectContaining({ workingDirectory: expect.stringMatching(WORKDIR_PATTERN) }),
    );
  });

  it("routes antigravity to its adapter with the default command 'agy' and the working folder", async () => {
    listProviderModelsMock.mockResolvedValue({ source: "cli", models: [{ id: ANTIGRAVITY_MODEL, label: "Gemini 3.8 Flash Low" }] });

    await collect(streamProviderReply({ providerId: "antigravity", model: ANTIGRAVITY_MODEL, prompt: "hi" }, settingsPath));

    expect(listProviderModelsMock).toHaveBeenCalledWith("antigravity", "agy");
    expect(streamAntigravityReplyMock).toHaveBeenCalledWith(
      expect.objectContaining({
        command: "agy",
        model: ANTIGRAVITY_MODEL,
        prompt: "hi",
        workingDirectory: expect.stringMatching(WORKDIR_PATTERN),
      }),
    );
    expect(streamClaudeCodeReplyMock).not.toHaveBeenCalled();
  });

  it("starts the antigravity adapter with the user's own command from the settings file", async () => {
    await writeFile(settingsPath, JSON.stringify({ antigravity: "/opt/agy" }), "utf8");

    await collect(streamProviderReply({ providerId: "antigravity", model: "anything", prompt: "hi" }, settingsPath));

    expect(streamAntigravityReplyMock).toHaveBeenCalledWith(expect.objectContaining({ command: "/opt/agy" }));
  });

  it("rejects an unknown antigravity model before starting the adapter, using its CLI model list", async () => {
    listProviderModelsMock.mockResolvedValue({ source: "cli", models: [{ id: ANTIGRAVITY_MODEL, label: "Gemini 3.8 Flash Low" }] });

    const error = await errorFrom(streamProviderReply({ providerId: "antigravity", model: "no-such", prompt: "hi" }, settingsPath));

    expect((error as Error).message).toContain('Antigravity has no model "no-such".');
    expect((error as Error).message).toContain(`Models you can pick: ${ANTIGRAVITY_MODEL}.`);
    expect(streamAntigravityReplyMock).not.toHaveBeenCalled();
  });

  it("starts the adapter with the user's own command from the settings file", async () => {
    await writeFile(settingsPath, JSON.stringify({ "claude-code": "/opt/claude" }), "utf8");

    await collect(streamProviderReply({ providerId: "claude-code", model: "haiku", prompt: "hi" }, settingsPath));

    expect(listProviderModelsMock).toHaveBeenCalledWith("claude-code", "/opt/claude");
    expect(streamClaudeCodeReplyMock).toHaveBeenCalledWith(expect.objectContaining({ command: "/opt/claude" }));
  });
});

describe("streamProviderReply events", () => {
  it("yields the adapter's events unchanged and in order", async () => {
    adapterRuns(
      { type: "text-delta", text: "Hel" },
      { type: "text-delta", text: "lo" },
      { type: "done", sessionId: "s1", durationMs: 9 },
    );

    const events = await collect(streamProviderReply({ providerId: "claude-code", model: "haiku", prompt: "hi" }, settingsPath));

    expect(events).toEqual([
      { type: "text-delta", text: "Hel" },
      { type: "text-delta", text: "lo" },
      { type: "done", sessionId: "s1", durationMs: 9 },
    ]);
  });
});

describe("streamProviderReply model checks", () => {
  it("rejects a model the CLI did not list before starting the adapter, and lists the models to pick", async () => {
    listProviderModelsMock.mockResolvedValue(CLI_LIST);

    const error = await errorFrom(streamProviderReply({ providerId: "claude-code", model: "zzz", prompt: "hi" }, settingsPath));

    expect(error).toBeInstanceOf(ProviderReplyError);
    expect((error as Error).message).toContain('has no model "zzz"');
    expect((error as Error).message).toContain("Models you can pick: a.");
    expect(streamClaudeCodeReplyMock).not.toHaveBeenCalled();
  });

  it("adds the model list to an adapter error before any text when the model is not in an alias list", async () => {
    listProviderModelsMock.mockResolvedValue(ALIASES);
    adapterRuns(new ProviderReplyError("Claude Code rejected the model."));

    const error = await errorFrom(streamProviderReply({ providerId: "claude-code", model: "claude-typo", prompt: "hi" }, settingsPath));

    expect(error).toBeInstanceOf(ProviderReplyError);
    expect((error as Error).message).toBe(
      "Claude Code rejected the model. Models you can pick: haiku, sonnet (or a full model name).",
    );
  });

  it("does not change the adapter error once text has been sent", async () => {
    listProviderModelsMock.mockResolvedValue(ALIASES);
    adapterRuns({ type: "text-delta", text: "partial" }, new ProviderReplyError("Connection dropped."));

    const error = await errorFrom(streamProviderReply({ providerId: "claude-code", model: "claude-typo", prompt: "hi" }, settingsPath));

    expect((error as Error).message).toBe("Connection dropped.");
  });

  it("does not change the adapter error for a model that is a known alias", async () => {
    listProviderModelsMock.mockResolvedValue(ALIASES);
    adapterRuns(new ProviderReplyError("Claude Code was not found"));

    const error = await errorFrom(streamProviderReply({ providerId: "claude-code", model: "haiku", prompt: "hi" }, settingsPath));

    expect((error as Error).message).toBe("Claude Code was not found");
  });

  it("rethrows an error that is not a ProviderReplyError unchanged", async () => {
    listProviderModelsMock.mockResolvedValue(ALIASES);
    const original = new Error("disk exploded");
    adapterRuns(original);

    const error = await errorFrom(streamProviderReply({ providerId: "claude-code", model: "claude-typo", prompt: "hi" }, settingsPath));

    expect(error).toBe(original);
  });
});

describe("streamProviderReply with the live workspace view", () => {
  const WS = { id: "ws-1", name: "Worksheet", format: "pdf", pageCount: 3, currentPage: 1, fingerprint: "f".repeat(64) };
  const view: { workstationId: string; page: number; mode: "fit" | "fill" | "cover"; zoom: number; viewerVisible: boolean } = { workstationId: "ws-1", page: 2, mode: "fill", zoom: 1, viewerVisible: true };
  const turn = (workspaceSessionKey: string, workspaceView = view) => collect(streamProviderReply(
    { providerId: "claude-code", model: "haiku", prompt: "Scroll down", workspaceTools: true, workspaceSessionKey, workspaceView }, settingsPath));

  beforeEach(() => {
    vi.stubEnv("HOME", dir);
    getActiveWorkstationMock.mockResolvedValue(WS);
  });
  afterEach(() => vi.unstubAllEnvs());

  it("gives Gemini CLI a folder whose settings load only our trusted MCP server and read-only built-in tools", async () => {
    await collect(streamProviderReply(
      { providerId: "gemini-cli", model: "flash", prompt: "Scroll down", workspaceTools: true, workspaceSessionKey: "gem-a", workspaceView: view }, settingsPath));

    const request = streamGeminiCliReplyMock.mock.calls[0][0];
    expect(request.workingDirectory).toMatch(/gemini-cli[\\/]workspace-[0-9a-f]{32}$/);
    const settings = JSON.parse(await readFile(path.join(request.workingDirectory, ".gemini", "settings.json"), "utf8"));
    expect(Object.keys(settings.mcpServers)).toEqual(["synapse_workspace"]);
    expect(settings.mcpServers.synapse_workspace).toMatchObject({ trust: true, env: { SYNAPSE_WORKSPACE_SESSION: "gem-a" } });
    expect(settings.tools.core).not.toContain("run_shell_command");
    expect(settings.tools.core).not.toContain("write_file");
    expect(settings.tools.core).not.toContain("replace");
    // Gemini CLI sees the MCP schemas itself, so it is not given Antigravity's generic tool list.
    expect(request.systemPrompt).not.toContain("call_mcp_tool");
  });

  it("logs each Codex tool call it runs in-process, with the tool, outcome and provider (l9 eval)", async () => {
    streamCodexReplyMock.mockClear();
    const info = vi.spyOn(console, "info").mockImplementation(() => {});
    await collect(streamProviderReply(
      { providerId: "codex", model: "gpt-6-luna", prompt: "Hi", workspaceTools: true, workspaceSessionKey: "codex-log", workspaceView: view }, settingsPath));
    const request = streamCodexReplyMock.mock.calls[0][0] as { onToolCall: (name: string, args: unknown) => Promise<{ ok: boolean }> };
    const out = await request.onToolCall("no_such_tool", {});
    expect(out.ok).toBe(false);
    expect(info).toHaveBeenCalledWith("[ToolExecute] done", expect.objectContaining({ tool: "no_such_tool", ok: false, provider: "codex" }));
    info.mockRestore();
  });

  it("refuses a turn whose view belongs to a workstation that is no longer active", async () => {
    getActiveWorkstationMock.mockResolvedValue({ ...WS, id: "ws-2" });
    const error = await errorFrom(streamProviderReply(
      { providerId: "claude-code", model: "haiku", prompt: "Hi", workspaceTools: true, workspaceSessionKey: "view-a", workspaceView: view }, settingsPath));
    expect(error).toBeInstanceOf(ProviderReplyError);
    expect((error as Error).message).toMatch(/active workstation changed/);
  });

  it("drops an old pan and focus once the user changed page, sizing or zoom, and keeps them otherwise", async () => {
    const store = getSharedWorkspaceSessionStore();
    const focus = { panX: 0.4, panY: -0.2, focusElementId: "q2", focusBox: { x: 0, y: 0, width: 1, height: 1 } };
    store.syncContext("view-b", { ...view, ...focus });
    await turn("view-b");
    expect(store.getState("view-b")).toMatchObject(focus);

    await turn("view-b", { ...view, mode: "fit" });
    expect(store.getState("view-b")).toMatchObject({ mode: "fit", panX: 0, panY: 0, focusElementId: null, focusBox: null });
  });

  it("tells the model the board's size with the turn, and keeps it out of the saved view", async () => {
    streamClaudeCodeReplyMock.mockClear();
    delete (globalThis as Record<string, unknown>).__synapseLocalEphemeralMcpDir__;
    await turn("board-a", { ...view, board: { width: 1200, height: 600 } } as typeof view);
    const request = streamClaudeCodeReplyMock.mock.calls[0][0] as { prompt: string };
    expect(request.prompt).toContain("Screen for boxes: 1200×600 px (wide, 2.0:1).");
    expect(getSharedWorkspaceSessionStore().getState("board-a")).not.toHaveProperty("board");
  });

  it("tells a request with no view (the builder) the board as measured, without moving the learner's place", async () => {
    streamClaudeCodeReplyMock.mockClear();
    await turn("board-b", { ...view, page: 4 });
    const store = getSharedWorkspaceSessionStore();
    await collect(streamProviderReply({ providerId: "claude-code", model: "haiku", prompt: "Build", workspaceTools: true, workspaceSessionKey: "board-b",
      board: { width: 1440, height: 900 } }, settingsPath));
    const request = streamClaudeCodeReplyMock.mock.calls[1][0] as { prompt: string };
    expect(request.prompt).toContain("Screen for boxes: 1440×900 px");
    expect(store.getState("board-b")).toMatchObject({ page: 4 });
    expect(store.getState("board-b")).not.toHaveProperty("board");
  });

  it("runs a talker turn with no screen tools and the talker prompt, which still describes the document", async () => {
    streamClaudeCodeReplyMock.mockClear();
    await collect(streamProviderReply(
      { providerId: "claude-code", model: "haiku", prompt: "What is a queue?", workspaceTools: true, workspaceSessionKey: "talker-a", role: "talker" }, settingsPath));
    const request = streamClaudeCodeReplyMock.mock.calls[0][0] as { workspaceTools?: boolean; talker?: boolean; mcpConfigPath?: string; systemPrompt: string; prompt: string };
    expect(request.workspaceTools).toBe(false);
    expect(request.talker).toBe(true);
    expect(request.mcpConfigPath).toBeUndefined();
    expect(request.systemPrompt).toContain("you cannot build anything yourself");
    expect(request.prompt).toMatch(/^\[Now: Active document: "Worksheet"[^\]]*Canvas[^\]]*\]\n\nWhat is a queue\?$/);
  });

  it("gives the voice the parts prompt and the builder the box prompt, each with its own tools (phase 8 decision 11)", async () => {
    streamClaudeCodeReplyMock.mockClear();
    delete (globalThis as Record<string, unknown>).__synapseLocalEphemeralMcpDir__;
    for (const role of ["voice", "builder"] as const) {
      await collect(streamProviderReply(
        { providerId: "claude-code", model: "haiku", prompt: "Teach stacks", workspaceTools: true, workspaceSessionKey: `roles-${role}`, role }, settingsPath));
    }
    const [voice, builder] = streamClaudeCodeReplyMock.mock.calls.map(([request]) => request as { systemPrompt: string; mcpConfigPath?: string; toolRole?: string });
    expect(voice.systemPrompt).toContain("PLAN THE SCREEN IN PARTS.");
    expect(voice.systemPrompt).not.toContain("put_elements");
    expect(builder.systemPrompt).toContain("You are never heard");
    expect(builder.systemPrompt).not.toContain("keep_teaching");
    expect([voice.toolRole, builder.toolRole]).toEqual(["voice", "builder"]);
    expect(voice.mcpConfigPath).toMatch(/-voice\.json$/);
    expect(builder.mcpConfigPath).toMatch(/-builder\.json$/);
  });

  it("continues a board turn once, in the same session, when its reply promised something on screen and nothing changed", async () => {
    streamClaudeCodeReplyMock.mockClear();
    delete (globalThis as Record<string, unknown>).__synapseLocalEphemeralMcpDir__;
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.spyOn(console, "info").mockImplementation(() => {});
    const store = getSharedWorkspaceSessionStore();
    streamClaudeCodeReplyMock
      .mockImplementationOnce(async function* () {
        yield { type: "text-delta", text: "Sure, try this quick check about stacks." };
        yield { type: "done", sessionId: "s-9", durationMs: 4 };
      })
      .mockImplementationOnce(async function* () {
        store.applyCommand("promise-a", { type: "hide_page" });
        yield { type: "done", sessionId: "s-9", durationMs: 3 };
      });
    const events = await turn("promise-a");
    const requests = streamClaudeCodeReplyMock.mock.calls.map(([request]) => request as { prompt: string; sessionId?: string; mcpConfigPath?: string });
    expect(requests).toHaveLength(2);
    expect(requests[1]).toMatchObject({ sessionId: "s-9", prompt: expect.stringContaining("no tool ran, so the screen did not change") });
    expect(requests[1].mcpConfigPath).toBe(requests[0].mcpConfigPath);
    expect(events.filter((e) => e.type === "done")).toEqual([{ type: "done", sessionId: "s-9", durationMs: 7 }]);
    vi.restoreAllMocks();
  });

  it("sends the screen as it is now with every turn's message, so a reused CLI process never works from an old screen", async () => {
    streamClaudeCodeReplyMock.mockClear();
    delete (globalThis as Record<string, unknown>).__synapseLocalEphemeralMcpDir__;
    const store = getSharedWorkspaceSessionStore();
    await turn("now-a");
    store.syncContext("now-a", { canvas: { grid: { columns: 2, rows: 2 }, elements: [{ id: "queue_lab", kind: "text", title: "Queue", content: "a", cell: { column: 1, row: 1, columnSpan: 1, rowSpan: 1 } }] } });
    await turn("now-a");
    const [first, second] = streamClaudeCodeReplyMock.mock.calls.map(([request]) => request as { prompt: string; systemPrompt: string });
    expect(first.prompt).toContain("Canvas: empty.");
    expect(second.prompt).toContain("queue_lab [text]");
    expect(second.systemPrompt).toBe(first.systemPrompt);
  });

  it("lists every workspace tool's exact arguments for Antigravity, whose models do not see MCP schemas", async () => {
    listProviderModelsMock.mockResolvedValue({ source: "cli", models: [{ id: ANTIGRAVITY_MODEL, label: "Flash" }] });
    streamAntigravityReplyMock.mockImplementation(async function* () {});
    // The MCP folder is remembered per process; an earlier test made it under a HOME that is now deleted.
    delete (globalThis as Record<string, unknown>).__synapseLocalEphemeralMcpDir__;
    await collect(streamProviderReply(
      { providerId: "antigravity", model: ANTIGRAVITY_MODEL, prompt: "Next page", workspaceTools: true, workspaceSessionKey: "view-agy" }, settingsPath));
    const { systemPrompt } = streamAntigravityReplyMock.mock.calls[0][0] as { systemPrompt: string };
    expect(systemPrompt).toContain("get_page_index(startPage?: integer >=1)");
    expect(systemPrompt).toContain("show_page(page: integer >=1)");
    expect(systemPrompt).toContain("layout?: visual-left|visual-right|visual-top|text-top|visual-only");
    expect(systemPrompt).toContain("mascotCorner?: top-left|top-right|bottom-left|bottom-right");
    expect(systemPrompt).toContain("set_screen_sharing(enabled: boolean)");
  });
});

