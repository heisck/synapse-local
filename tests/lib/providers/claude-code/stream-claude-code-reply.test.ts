import { EventEmitter } from "node:events";
import { readFileSync } from "node:fs";
import path from "node:path";
import { PassThrough } from "node:stream";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ProviderReplyEvent } from "@/lib/providers/provider-reply-stream-types";

/** Stands in for the `claude` child process: we script what it prints and how it exits. */
class FakeClaudeProcess extends EventEmitter {
  stdin = new PassThrough();
  stdout = new PassThrough();
  stderr = new PassThrough();
  exitCode: number | null = null;
  signalCode: NodeJS.Signals | null = null;
  promptReceived = "";
  kill = vi.fn((signal: NodeJS.Signals = "SIGTERM") => {
    if (this.exitCode !== null || this.signalCode !== null) return false;
    this.signalCode = signal;
    this.stdout.end();
    this.stderr.end();
    setImmediate(() => this.emit("close", null, signal));
    return true;
  });

  constructor() {
    super();
    this.stdin.on("data", (chunk) => (this.promptReceived += chunk));
  }

  printAndExit(lines: string[], exitCode = 0, stderr = "") {
    setImmediate(() => {
      for (const line of lines) this.stdout.write(`${line}\n`);
      if (stderr) this.stderr.write(stderr);
      this.stdout.end();
      this.stderr.end();
      this.exitCode = exitCode;
      setImmediate(() => this.emit("close", exitCode, null));
    });
  }

  /** Prints the lines and then keeps running until killed. */
  printAndHang(lines: string[]) {
    setImmediate(() => {
      for (const line of lines) this.stdout.write(`${line}\n`);
    });
  }

  failToStart(code: string) {
    setImmediate(() => {
      this.emit("error", Object.assign(new Error(`spawn claude ${code}`), { code }));
      this.stdout.end();
      this.stderr.end();
    });
  }
}

let fakeProcess: FakeClaudeProcess;
const spawnMock = vi.fn<(command: string, args: string[], options: object) => FakeClaudeProcess>(() => fakeProcess);
vi.mock("node:child_process", () => ({ spawn: spawnMock }));

const { streamClaudeCodeReply, buildClaudeCodeArgs, buildClaudeCodeStdinMessage, claudeCodeWarmWorkerKey } = await import(
  "@/lib/providers/claude-code/stream-claude-code-reply"
);
const { disposeWarmProviderClis } = await import("@/lib/providers/warm-provider-cli");
const { ProviderReplyError } = await import("@/lib/providers/provider-reply-stream-types");

const fixture = (name: string) =>
  readFileSync(path.join(__dirname, "../../../fixtures/claude-code-stream", name), "utf8").trim().split("\n");
const SESSION_ID = "00000000-0000-4000-8000-000000000001";

async function collect(stream: AsyncGenerator<ProviderReplyEvent>) {
  const events: ProviderReplyEvent[] = [];
  for await (const event of stream) events.push(event);
  return events;
}

beforeEach(() => {
  disposeWarmProviderClis();
  fakeProcess = new FakeClaudeProcess();
  spawnMock.mockClear();
  vi.spyOn(console, "info").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("buildClaudeCodeArgs", () => {
  it("asks for streamed JSON in and out with partial messages, pre-approves web, denies the shell and file edits, and no user settings", () => {
    expect(buildClaudeCodeArgs({ model: "haiku" })).toEqual([
      "--print", "--input-format", "stream-json", "--output-format", "stream-json", "--verbose", "--include-partial-messages",
      "--model", "haiku", "--allowedTools", "WebSearch", "WebFetch",
      "--disallowedTools", "Bash", "Edit", "Write", "NotebookEdit", "--strict-mcp-config", "--setting-sources", "",
    ]);
  });

  it("keeps the workspace tools in the allowed list, not swallowed by the denied list that follows", () => {
    const args = buildClaudeCodeArgs({ model: "haiku", mcpConfigPath: "/tmp/mcp.json" });
    expect(args.indexOf("mcp__synapse_workspace__*")).toBeLessThan(args.indexOf("--disallowedTools"));
    expect(args.indexOf("mcp__synapse_workspace__*")).toBeGreaterThan(args.indexOf("--allowedTools"));
  });

  it("asks for low effort on turns with the workspace tools and on the lowEffort, so the first word isn't held up by long thinking", () => {
    expect(buildClaudeCodeArgs({ model: "haiku", mcpConfigPath: "/tmp/mcp.json" }).join(" ")).toContain("--effort low");
    expect(buildClaudeCodeArgs({ model: "haiku", lowEffort: true }).join(" ")).toContain("--effort low");
    expect(buildClaudeCodeArgs({ model: "haiku", lowEffort: true })).not.toContain("--mcp-config");
    expect(buildClaudeCodeArgs({ model: "haiku" })).not.toContain("--effort");
  });

  it("adds --resume and --system-prompt only when given", () => {
    const args = buildClaudeCodeArgs({ model: "haiku", sessionId: SESSION_ID, systemPrompt: "You are speaking aloud." });
    expect(args.slice(-4)).toEqual(["--resume", SESSION_ID, "--system-prompt", "You are speaking aloud."]);
  });
});

describe("claudeCodeWarmWorkerKey", () => {
  const base = { model: "haiku", systemPrompt: "Teach.", mcpConfigPath: "/tmp/mcp.json", workingDirectory: "/w" };
  it("is the same for the same setup, whatever session is resumed", () => {
    expect(claudeCodeWarmWorkerKey("claude", base)).toBe(claudeCodeWarmWorkerKey("claude", { ...base, sessionId: SESSION_ID } as typeof base));
  });
  it("keeps a lowEffort turn (started with --effort low) off a worker started without it", () => {
    const plain = { model: "haiku", systemPrompt: "Talk.", workingDirectory: "/w" };
    expect(claudeCodeWarmWorkerKey("claude", { ...plain, lowEffort: true })).not.toBe(claudeCodeWarmWorkerKey("claude", plain));
  });
  it("changes with anything that changes the worker's flags or folder", () => {
    const key = claudeCodeWarmWorkerKey("claude", base);
    for (const changed of [{ model: "sonnet" }, { systemPrompt: "Teach. Quiz on." }, { mcpConfigPath: undefined }, { workingDirectory: "/x" }]) {
      expect(claudeCodeWarmWorkerKey("claude", { ...base, ...changed })).not.toBe(key);
    }
    expect(claudeCodeWarmWorkerKey("/opt/claude", base)).not.toBe(key);
  });
});

describe("streamClaudeCodeReply", () => {
  it("yields the text deltas in order, then done with the session id", async () => {
    fakeProcess.printAndExit(fixture("successful-reply.jsonl"));

    const events = await collect(streamClaudeCodeReply({ prompt: "Say hello", model: "haiku" }));

    expect(events.slice(0, 3)).toEqual([
      { type: "text-delta", text: "Hello there, this" },
      { type: "text-delta", text: " is a" },
      { type: "text-delta", text: " test." },
    ]);
    expect(events[3]).toMatchObject({ type: "done", sessionId: SESSION_ID });
    expect(events).toHaveLength(4);
  });

  it("yields a tool call's input joined so far after each piece, then tool-finished, then the text after it", async () => {
    fakeProcess.printAndExit(fixture("put-elements-tool-call.jsonl"));

    const events = await collect(streamClaudeCodeReply({ prompt: "Build", model: "haiku" }));

    const inputs = events.filter((event) => event.type === "tool-input");
    expect(inputs[0]).toEqual({ type: "tool-input", tool: "mcp__synapse_workspace__put_elements", partialJson: "" });
    // Each event holds everything so far, so the last one is the whole input.
    for (let n = 1; n < inputs.length; n += 1) expect((inputs[n] as { partialJson: string }).partialJson.startsWith((inputs[n - 1] as { partialJson: string }).partialJson)).toBe(true);
    expect(JSON.parse((inputs.at(-1) as { partialJson: string }).partialJson).elements).toHaveLength(3);
    expect(events.map((event) => event.type).filter((type) => type !== "tool-input")).toEqual(["tool-finished", "text-delta", "text-delta", "done"]);
  });

  it("sends the prompt on stdin, never as an argument, so it cannot act as a flag", async () => {
    fakeProcess.printAndExit(fixture("successful-reply.jsonl"));
    const prompt = "--dangerously-skip-permissions; rm -rf ~";

    await collect(streamClaudeCodeReply({ prompt, model: "haiku" }));

    const [command, args] = spawnMock.mock.calls[0];
    expect(command).toBe("claude");
    expect(args).not.toContain(prompt);
    expect(fakeProcess.promptReceived).toBe(buildClaudeCodeStdinMessage(prompt));
  });

  it("starts Claude Code with tool search off, so our tools need no extra round trip, keeping the app's environment", async () => {
    fakeProcess.printAndExit(fixture("successful-reply.jsonl"));

    await collect(streamClaudeCodeReply({ prompt: "hi", model: "haiku" }));

    const options = spawnMock.mock.calls[0][2] as { env?: Record<string, string> };
    expect(options.env?.ENABLE_TOOL_SEARCH).toBe("false");
    expect(options.env?.PATH).toBe(process.env.PATH);
  });

  it("throws the provider's own message when the model is unknown", async () => {
    fakeProcess.printAndExit(fixture("unknown-model-error.jsonl"), 1);

    const reply = collect(streamClaudeCodeReply({ prompt: "hi", model: "no-such-model-xyz" }));

    await expect(reply).rejects.toThrow(ProviderReplyError);
    await expect(reply).rejects.toThrow(/issue with the selected model \(no-such-model-xyz\)/);
  });

  it("says Claude Code was not found, naming the command, when it cannot be started", async () => {
    fakeProcess.failToStart("ENOENT");

    await expect(collect(streamClaudeCodeReply({ prompt: "hi", model: "haiku", command: "cc-missing" }))).rejects.toThrow(
      "Claude Code was not found (command `cc-missing`). Install it, or set the command you use to start it.",
    );
  });

  it("starts the user's own command when one is set", async () => {
    fakeProcess.printAndExit(fixture("successful-reply.jsonl"));

    await collect(streamClaudeCodeReply({ prompt: "hi", model: "haiku", command: "/opt/tools/claude" }));

    expect(spawnMock.mock.calls[0][0]).toBe("/opt/tools/claude");
  });

  it("reports the exit code and stderr when the CLI dies without a result", async () => {
    fakeProcess.printAndExit([fixture("successful-reply.jsonl")[0]], 2, "Error: not logged in\n");

    await expect(collect(streamClaudeCodeReply({ prompt: "hi", model: "haiku" }))).rejects.toThrow(
      "Claude Code stopped unexpectedly (exit code 2): Error: not logged in",
    );
  });

  it("keeps only the end of a huge stderr in the error", async () => {
    fakeProcess.printAndExit([], 1, `${"x".repeat(50_000)}THE-REAL-ERROR`);

    const error = await collect(streamClaudeCodeReply({ prompt: "hi", model: "haiku" })).catch((e: Error) => e);

    expect((error as Error).message).toContain("THE-REAL-ERROR");
    expect((error as Error).message.length).toBeLessThan(2_200);
  });

  it("skips an unreadable line, logs a warning, and still delivers the rest", async () => {
    const lines = fixture("successful-reply.jsonl");
    lines.splice(6, 0, "{garbage");
    fakeProcess.printAndExit(lines);

    const events = await collect(streamClaudeCodeReply({ prompt: "hi", model: "haiku" }));

    expect(events.filter((e) => e.type === "text-delta")).toHaveLength(3);
    expect(console.warn).toHaveBeenCalledWith("[ClaudeCodeReply] skipped unreadable stream line", expect.any(Object));
  });

  it("kills the CLI when the consumer stops reading early (browser disconnected)", async () => {
    fakeProcess.printAndHang(fixture("successful-reply.jsonl").slice(0, 6));

    for await (const event of streamClaudeCodeReply({ prompt: "hi", model: "haiku" })) {
      expect(event.type).toBe("text-delta");
      break;
    }

    expect(fakeProcess.kill).toHaveBeenCalledWith("SIGTERM");
  });

  it("kills the CLI and throws 'Reply cancelled' when aborted mid-reply", async () => {
    fakeProcess.printAndHang(fixture("successful-reply.jsonl").slice(0, 6));
    const controller = new AbortController();
    const received: string[] = [];

    const reply = (async () => {
      for await (const event of streamClaudeCodeReply({ prompt: "hi", model: "haiku", signal: controller.signal })) {
        if (event.type === "text-delta") {
          received.push(event.text);
          controller.abort();
        }
      }
    })();

    await expect(reply).rejects.toThrow("Reply cancelled");
    expect(received).toEqual(["Hello there, this"]);
    expect(fakeProcess.kill).toHaveBeenCalled();
  });

  it("does not start the CLI at all when already cancelled", async () => {
    const controller = new AbortController();
    controller.abort();

    await expect(collect(streamClaudeCodeReply({ prompt: "hi", model: "haiku", signal: controller.signal }))).rejects.toThrow(
      "Reply cancelled before it started",
    );
    expect(spawnMock).not.toHaveBeenCalled();
  });

  it("keeps Claude warm across matching follow-up turns without re-spawning", async () => {
    const persistent = new FakeClaudeProcess();
    let turn = 0;
    persistent.stdin.on("data", () => {
      turn += 1;
      const text = turn === 1 ? "Hi." : "Bye.";
      setImmediate(() => {
        if (turn === 1) {
          persistent.stdout.write(`${JSON.stringify({ type: "system", subtype: "init", session_id: SESSION_ID })}\n`);
        }
        persistent.stdout.write(`${JSON.stringify({ type: "stream_event", event: { type: "content_block_delta", delta: { type: "text_delta", text } } })}\n`);
        persistent.stdout.write(`${JSON.stringify({ type: "result", subtype: "success", is_error: false, session_id: SESSION_ID, result: text, duration_ms: 10 })}\n`);
      });
    });
    fakeProcess = persistent;

    const first = await collect(streamClaudeCodeReply({ prompt: "One", model: "haiku" }));
    const second = await collect(streamClaudeCodeReply({ prompt: "Two", model: "haiku", sessionId: SESSION_ID }));

    expect(spawnMock).toHaveBeenCalledTimes(1);
    expect(first[0]).toEqual({ type: "text-delta", text: "Hi." });
    expect(second[0]).toEqual({ type: "text-delta", text: "Bye." });
  });
});

describe("logClaudeCodeToolActivity", () => {
  it("logs each built-in or workspace tool the model calls, and refused calls, and ignores other lines", async () => {
    const { logClaudeCodeToolActivity } = await import("@/lib/providers/claude-code/stream-claude-code-reply");
    const info = vi.mocked(console.info);
    const warn = vi.mocked(console.warn);
    info.mockClear();
    warn.mockClear();
    logClaudeCodeToolActivity(JSON.stringify({ type: "assistant", message: { content: [{ type: "tool_use", id: "toolu_1", name: "WebSearch" }] } }), { model: "haiku" });
    logClaudeCodeToolActivity(JSON.stringify({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: "toolu_1", is_error: true, content: [{ type: "text", text: "Search failed: offline" }] }] } }), { model: "haiku" });
    logClaudeCodeToolActivity(JSON.stringify({ type: "stream_event", event: { type: "content_block_delta" } }), { model: "haiku" });
    expect(info).toHaveBeenCalledWith("[ClaudeCodeReply] tool use", { model: "haiku", tool: "WebSearch" });
    expect(warn).toHaveBeenCalledWith("[ClaudeCodeReply] tool refused or failed", { model: "haiku", tool: "WebSearch", error: "Search failed: offline" });
    expect(info).toHaveBeenCalledTimes(1);
    logClaudeCodeToolActivity(JSON.stringify({ type: "system", subtype: "status", status: "requesting" }), { model: "haiku" });
    expect(info).toHaveBeenLastCalledWith("[ClaudeCodeReply] status", { model: "haiku", subtype: "status", status: "requesting" });
    info.mockClear();
    // Sent many times a second while the model thinks (377 six-line entries in one eval's log): not logged one by one.
    logClaudeCodeToolActivity(JSON.stringify({ type: "system", subtype: "thinking_tokens", tokens: 120 }), { model: "haiku" });
    expect(info).not.toHaveBeenCalled();
    logClaudeCodeToolActivity(JSON.stringify({ type: "stream_event", event: { type: "message_delta", delta: { stop_reason: "tool_use" }, usage: { output_tokens: 172, output_tokens_details: { thinking_tokens: 90 } } } }), { model: "haiku" });
    expect(info).toHaveBeenLastCalledWith("[ClaudeCodeReply] message done", { model: "haiku", stopReason: "tool_use", outputTokens: 172, thinkingTokens: 90 });
    logClaudeCodeToolActivity(JSON.stringify({ type: "system", subtype: "init", session_id: "s" }), { model: "haiku" });
    logClaudeCodeToolActivity(JSON.stringify({ type: "rate_limit_event", rate_limit_info: { status: "rejected" } }), { model: "haiku" });
    expect(info).toHaveBeenCalledTimes(1); // only "message done" since the clear: init is not logged
    expect(warn).toHaveBeenLastCalledWith("[ClaudeCodeReply] rate limited", expect.objectContaining({ model: "haiku" }));
  });

  it("logs a tool input the CLI could not parse whole, with where it broke, keeping two calls streamed in one message apart (2026-12-09: haiku refused 7 times, log kept 200 bytes)", async () => {
    const { logClaudeCodeToolActivity, newStreamedToolInputs } = await import("@/lib/providers/claude-code/stream-claude-code-reply");
    const warn = vi.mocked(console.warn);
    warn.mockClear();
    const inputs = newStreamedToolInputs();
    const log = (event: unknown) => logClaudeCodeToolActivity(JSON.stringify(event), { model: "haiku" }, inputs);
    log({ type: "stream_event", event: { type: "content_block_start", index: 1, content_block: { type: "tool_use", id: "toolu_a", name: "mcp__synapse_workspace__put_elements" } } });
    log({ type: "stream_event", event: { type: "content_block_start", index: 2, content_block: { type: "tool_use", id: "toolu_b", name: "mcp__synapse_workspace__hide_page" } } });
    log({ type: "stream_event", event: { type: "content_block_delta", index: 1, delta: { type: "input_json_delta", partial_json: '{"columns": 1, "elements": [{"id":"lab"' } } });
    log({ type: "stream_event", event: { type: "content_block_delta", index: 2, delta: { type: "input_json_delta", partial_json: '{"page": 1}' } } });
    log({ type: "stream_event", event: { type: "content_block_delta", index: 1, delta: { type: "input_json_delta", partial_json: ' "kind":"ui"}]}' } } });
    log({ type: "assistant", message: { content: [{ type: "tool_use", id: "toolu_a", name: "mcp__synapse_workspace__put_elements" }] } });
    log({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: "toolu_a", is_error: true, content: "<tool_use_error>InputValidationError: mcp__synapse_workspace__put_elements was called with input that could not be parsed as JSON." }] } });
    const bad = '{"columns": 1, "elements": [{"id":"lab" "kind":"ui"}]}';
    expect(warn).toHaveBeenLastCalledWith("[ClaudeCodeReply] tool input was not JSON", expect.objectContaining({ model: "haiku", tool: "mcp__synapse_workspace__put_elements", bytes: bad.length, input: bad, around: expect.stringContaining('"lab" "kind"') }));
    // A refusal for any other reason does not dump the input.
    warn.mockClear();
    log({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: "toolu_b", is_error: true, content: "page 1 is not shown" }] } });
    expect(warn).toHaveBeenCalledTimes(1);
  });
});

describe("a request that stalls before the model answers", () => {
  const startUp = () => fixture("successful-reply.jsonl").slice(0, 3); // init, status "requesting", rate limit: no model output

  it("retries once on a fresh CLI after 30 s with no model output, and the user gets the retry's reply", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      const stalled = new FakeClaudeProcess();
      stalled.printAndHang(startUp());
      spawnMock.mockImplementationOnce(() => stalled);
      fakeProcess.printAndExit(fixture("successful-reply.jsonl"));

      const reply = collect(streamClaudeCodeReply({ prompt: "hi", model: "opus" }));
      await vi.advanceTimersByTimeAsync(30_000);
      const events = await reply;

      expect(stalled.kill).toHaveBeenCalled();
      expect(spawnMock).toHaveBeenCalledTimes(2);
      expect(fakeProcess.promptReceived).toBe(buildClaudeCodeStdinMessage("hi"));
      expect(events.at(-1)).toMatchObject({ type: "done", sessionId: SESSION_ID });
    } finally {
      vi.useRealTimers();
    }
  });

  it("gives up with a clear error when the retry stalls too, instead of retrying forever", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      fakeProcess.printAndHang(startUp());
      const second = new FakeClaudeProcess();
      second.printAndHang(startUp());
      spawnMock.mockImplementationOnce(() => fakeProcess).mockImplementationOnce(() => second);

      const reply = collect(streamClaudeCodeReply({ prompt: "hi", model: "opus" }));
      const failed = expect(reply).rejects.toThrow(/stopped responding/);
      await vi.advanceTimersByTimeAsync(30_000 + 120_000);
      await failed;
      expect(spawnMock).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it("never retries once the model has started answering, so a tool call cannot run twice", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      const lines = fixture("successful-reply.jsonl");
      fakeProcess.printAndHang(lines.slice(0, 4)); // first stream_event: the model is answering
      const reply = collect(streamClaudeCodeReply({ prompt: "hi", model: "opus" }));
      await vi.advanceTimersByTimeAsync(45_000);
      expect(spawnMock).toHaveBeenCalledTimes(1);
      expect(fakeProcess.kill).not.toHaveBeenCalled();
      for (const line of lines.slice(4)) fakeProcess.stdout.write(`${line}\n`);
      fakeProcess.stdout.end();
      expect((await reply).at(-1)).toMatchObject({ type: "done" });
    } finally {
      vi.useRealTimers();
    }
  });
});
