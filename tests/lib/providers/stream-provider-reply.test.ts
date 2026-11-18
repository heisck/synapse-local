import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ProviderReplyEvent } from "@/lib/providers/provider-reply-stream-types";

const { streamClaudeCodeReplyMock, listProviderModelsMock } = vi.hoisted(() => ({
  streamClaudeCodeReplyMock: vi.fn(),
  listProviderModelsMock: vi.fn(),
}));

vi.mock("@/lib/providers/claude-code/stream-claude-code-reply", () => ({ streamClaudeCodeReply: streamClaudeCodeReplyMock }));
vi.mock("@/lib/providers/list-provider-models", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/providers/list-provider-models")>()),
  listProviderModels: listProviderModelsMock,
}));

const { streamProviderReply } = await import("@/lib/providers/stream-provider-reply");
const { ProviderReplyError } = await import("@/lib/providers/provider-reply-stream-types");

const ALIASES = { source: "aliases", models: [{ id: "haiku", label: "Haiku" }, { id: "sonnet", label: "Sonnet" }] };
const CLI_LIST = { source: "cli", models: [{ id: "a", label: "A" }] };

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
  listProviderModelsMock.mockReset();
  listProviderModelsMock.mockResolvedValue(null);
  adapterRuns({ type: "done", sessionId: null, durationMs: 1 });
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

  it("throws that Codex is not supported yet, because it has no adapter", async () => {
    const error = await errorFrom(streamProviderReply({ providerId: "codex", model: "haiku", prompt: "hi" }, settingsPath));

    expect((error as Error).message).toBe("Codex is not supported yet.");
  });
});

describe("streamProviderReply command", () => {
  it("starts the adapter with the default command 'claude' when the user has set none", async () => {
    await collect(streamProviderReply({ providerId: "claude-code", model: "haiku", prompt: "hi" }, settingsPath));

    expect(listProviderModelsMock).toHaveBeenCalledWith("claude-code", "claude");
    expect(streamClaudeCodeReplyMock).toHaveBeenCalledWith(expect.objectContaining({ command: "claude", model: "haiku", prompt: "hi" }));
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
