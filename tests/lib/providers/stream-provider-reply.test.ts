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

  it("rejects an unknown model before starting the adapter, using the CLI's model list", async () => {
    listProviderModelsMock.mockResolvedValue({ source: "cli", models: [{ id: ANTIGRAVITY_MODEL, label: "Gemini 3.8 Flash Low" }] });

    const error = await errorFrom(streamProviderReply({ providerId: "antigravity", model: "no-such", prompt: "hi" }, settingsPath));

    expect((error as Error).message).toContain('Antigravity has no model "no-such".');
    expect((error as Error).message).toContain(`Models you can pick: ${ANTIGRAVITY_MODEL}.`);
    expect(streamAntigravityReplyMock).not.toHaveBeenCalled();
  });
});

describe("streamProviderReply routing", () => {
  const adapters = () => ({ "claude-code": streamClaudeCodeReplyMock, codex: streamCodexReplyMock, antigravity: streamAntigravityReplyMock, "gemini-cli": streamGeminiCliReplyMock });
  const providers = [
    { providerId: "claude-code", command: "claude", folder: WORKDIR_PATTERN },
    { providerId: "codex", command: "codex", folder: WORKDIR_PATTERN },
    { providerId: "antigravity", command: "agy", folder: WORKDIR_PATTERN },
    // Gemini CLI gets its own folder of settings (see "the live workspace view" below).
    { providerId: "gemini-cli", command: "gemini", folder: /provider-workdir[\\/]gemini-cli[\\/]plain$/ },
  ] as const;

  it.for(providers)("starts only $providerId's adapter, with the default command $command, in the provider folder, never the project folder", async ({ providerId, command, folder }) => {
    await collect(streamProviderReply({ providerId, model: "m1", prompt: "hi" }, settingsPath));

    expect(listProviderModelsMock).toHaveBeenCalledWith(providerId, command);
    expect(adapters()[providerId]).toHaveBeenCalledWith(expect.objectContaining({ command, model: "m1", prompt: "hi", workingDirectory: expect.stringMatching(folder) }));
    for (const [id, adapter] of Object.entries(adapters())) if (id !== providerId) expect(adapter).not.toHaveBeenCalled();
  });

  it.for(providers)("starts $providerId with the user's own command from the settings file", async ({ providerId }) => {
    await writeFile(settingsPath, JSON.stringify({ [providerId]: "/opt/own-cli" }), "utf8");

    await collect(streamProviderReply({ providerId, model: "m1", prompt: "hi" }, settingsPath));

    expect(listProviderModelsMock).toHaveBeenCalledWith(providerId, "/opt/own-cli");
    expect(adapters()[providerId]).toHaveBeenCalledWith(expect.objectContaining({ command: "/opt/own-cli" }));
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

  it("never offers a Plan lesson the voice-only tools, on any provider, and still offers them to Voice", async () => {
    const voiceOnly = ["show_page", "keep_teaching", "end_session", "open_typing_box"];
    const mcpToolNames = async (configPath: string) => {
      const config = JSON.parse(await readFile(configPath, "utf8"));
      return (JSON.parse(config.mcpServers.synapse_workspace.env.SYNAPSE_MCP_TOOLS_JSON) as Array<{ name: string }>).map((tool) => tool.name);
    };
    const ask = (providerId: string, model: string, key: string, reader: boolean) => collect(streamProviderReply(
      { providerId, model, prompt: "Teach", workspaceTools: true, workspaceSessionKey: key, workspaceView: view, reader }, settingsPath));

    streamClaudeCodeReplyMock.mockClear();
    await ask("claude-code", "haiku", "plan:ws-1:node-1:a", true);
    await ask("claude-code", "haiku", "voice-a", false);
    const [planClaude, voiceClaude] = streamClaudeCodeReplyMock.mock.calls.map(([request]) => request as { mcpConfigPath: string });
    const planNames = await mcpToolNames(planClaude.mcpConfigPath);
    expect(planNames).toContain("put_elements");
    for (const name of voiceOnly) expect(planNames).not.toContain(name);
    expect(await mcpToolNames(voiceClaude.mcpConfigPath)).toEqual(expect.arrayContaining(voiceOnly));

    streamAntigravityReplyMock.mockClear();
    await ask("antigravity", ANTIGRAVITY_MODEL, "plan:ws-1:node-1:b", true);
    const agy = streamAntigravityReplyMock.mock.calls[0][0] as { systemPrompt: string; mcpServers: { synapse_workspace: { env: { SYNAPSE_MCP_TOOLS_JSON: string } } } };
    expect(agy.mcpServers.synapse_workspace.env.SYNAPSE_MCP_TOOLS_JSON).not.toContain("open_typing_box");
    // Antigravity's model learns the tools from this list, not from the server.
    expect(agy.systemPrompt).toContain("- put_elements(");
    for (const name of voiceOnly) expect(agy.systemPrompt).not.toContain(`- ${name}(`);

    streamCodexReplyMock.mockClear();
    await ask("codex", "gpt-6-luna", "plan:ws-1:node-1:c", true);
    expect(streamCodexReplyMock.mock.calls[0][0]).toMatchObject({ reader: true });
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

