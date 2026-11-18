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

const { streamClaudeCodeReply, buildClaudeCodeArgs, buildClaudeCodeStdinMessage } = await import(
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
  it("asks for streamed JSON in and out with partial messages, no tools and no user settings", () => {
    expect(buildClaudeCodeArgs({ model: "haiku" })).toEqual([
      "--print", "--input-format", "stream-json", "--output-format", "stream-json", "--verbose", "--include-partial-messages",
      "--model", "haiku", "--tools", "", "--strict-mcp-config", "--setting-sources", "",
    ]);
  });

  it("adds --resume and --system-prompt only when given", () => {
    const args = buildClaudeCodeArgs({ model: "haiku", sessionId: SESSION_ID, systemPrompt: "You are speaking aloud." });
    expect(args.slice(-4)).toEqual(["--resume", SESSION_ID, "--system-prompt", "You are speaking aloud."]);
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

  it("sends the prompt on stdin, never as an argument, so it cannot act as a flag", async () => {
    fakeProcess.printAndExit(fixture("successful-reply.jsonl"));
    const prompt = "--dangerously-skip-permissions; rm -rf ~";

    await collect(streamClaudeCodeReply({ prompt, model: "haiku" }));

    const [command, args] = spawnMock.mock.calls[0];
    expect(command).toBe("claude");
    expect(args).not.toContain(prompt);
    expect(fakeProcess.promptReceived).toBe(buildClaudeCodeStdinMessage(prompt));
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
