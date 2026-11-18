import { EventEmitter } from "node:events";
import { readFileSync } from "node:fs";
import path from "node:path";
import { PassThrough } from "node:stream";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ProviderReplyEvent } from "@/lib/providers/provider-reply-stream-types";

/** Stands in for the `codex` child process: we script what it prints and how it exits. */
class FakeCodexProcess extends EventEmitter {
  stdin = new PassThrough();
  stdout = new PassThrough();
  stderr = new PassThrough();
  exitCode: number | null = null;
  signalCode: NodeJS.Signals | null = null;
  stdinReceived = "";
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
    this.stdin.on("data", (chunk) => (this.stdinReceived += chunk));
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

  failToStart(code: string) {
    setImmediate(() => {
      this.emit("error", Object.assign(new Error(`spawn codex ${code}`), { code }));
      this.stdout.end();
      this.stderr.end();
    });
  }
}

let fakeProcess: FakeCodexProcess;
const spawnMock = vi.fn<(command: string, args: string[], options: object) => FakeCodexProcess>(() => fakeProcess);
vi.mock("node:child_process", () => ({ spawn: spawnMock }));

const { buildCodexArgs, buildCodexStdinText, streamCodexReply } = await import("@/lib/providers/codex/stream-codex-reply");
const { ProviderReplyError } = await import("@/lib/providers/provider-reply-stream-types");

const fixture = (name: string) =>
  readFileSync(path.join(__dirname, "../../../fixtures/codex-stream", name), "utf8").trim().split("\n");
const SESSION_ID = "00000000-0000-4000-8000-0000000000c1";
const MODEL = "gpt-6-luna";
const LOCKED_FLAGS = [
  "--json",
  "--skip-git-repo-check",
  "--ignore-user-config",
  "--ignore-rules",
  "-c", 'sandbox_mode="read-only"',
  "--disable", "browser_use",
  "--disable", "in_app_browser",
  "--disable", "shell_tool",
  "--disable", "unified_exec",
  "--model", MODEL,
];

async function collect(stream: AsyncGenerator<ProviderReplyEvent>) {
  const events: ProviderReplyEvent[] = [];
  for await (const event of stream) events.push(event);
  return events;
}

beforeEach(() => {
  fakeProcess = new FakeCodexProcess();
  spawnMock.mockClear();
  vi.spyOn(console, "info").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("buildCodexArgs", () => {
  it("starts a new conversation in a read-only sandbox, reading the prompt from stdin", () => {
    expect(buildCodexArgs({ model: MODEL })).toEqual(["exec", ...LOCKED_FLAGS, "-"]);
  });

  it("resumes a conversation by id with the same locked-down flags", () => {
    expect(buildCodexArgs({ model: MODEL, sessionId: SESSION_ID })).toEqual(["exec", "resume", ...LOCKED_FLAGS, SESSION_ID, "-"]);
  });

  it("never asks for a sandbox that can write files or bypass approvals", () => {
    for (const args of [buildCodexArgs({ model: MODEL }), buildCodexArgs({ model: MODEL, sessionId: SESSION_ID })]) {
      const joined = args.join(" ");
      expect(joined).not.toContain("--dangerously-bypass-approvals-and-sandbox");
      expect(joined).not.toContain("danger-full-access");
      expect(joined).not.toContain("workspace-write");
    }
  });
});

describe("buildCodexStdinText", () => {
  it("prepends the system prompt to the first message only, when there is no session yet", () => {
    expect(buildCodexStdinText({ prompt: "Hi", systemPrompt: "<system>" })).toBe("<system>\n\nHi");
  });

  it("does not repeat the system prompt when resuming a conversation", () => {
    expect(buildCodexStdinText({ prompt: "Hi again", systemPrompt: "<system>", sessionId: SESSION_ID })).toBe("Hi again");
  });
});

describe("streamCodexReply", () => {
  it("streams the recorded reply's text, then done with the session id from thread.started", async () => {
    fakeProcess.printAndExit(fixture("successful-reply.jsonl"));

    const events = await collect(streamCodexReply({ prompt: "What is the heart?", model: MODEL }));

    expect(events).toEqual([
      { type: "text-delta", text: "Hello there. The heart pumps blood throughout the body.\n\n" },
      { type: "done", sessionId: SESSION_ID, durationMs: expect.any(Number) },
    ]);
  });

  it("speaks both messages in order after a refused write, ignoring the reconnect notice", async () => {
    fakeProcess.printAndExit(fixture("two-messages-after-refused-write.jsonl"));

    const events = await collect(streamCodexReply({ prompt: "Write proof.txt", model: MODEL }));

    expect(events.map((event) => event.type)).toEqual(["text-delta", "text-delta", "done"]);
    expect(events.at(-1)).toMatchObject({ sessionId: SESSION_ID });
  });

  it("never passes the prompt as an argument, so it cannot act as a flag", async () => {
    fakeProcess.printAndExit(fixture("successful-reply.jsonl"));
    const prompt = "--dangerously-bypass-approvals-and-sandbox";

    await collect(streamCodexReply({ prompt, model: MODEL }));

    const [, args] = spawnMock.mock.calls[0];
    expect(args).not.toContain(prompt);
    expect(args.join(" ")).not.toContain(prompt);
  });

  it("sends exactly the prompt on stdin when there is no system prompt", async () => {
    fakeProcess.printAndExit(fixture("successful-reply.jsonl"));
    const prompt = "Count from one to five.";

    await collect(streamCodexReply({ prompt, model: MODEL }));

    expect(fakeProcess.stdinReceived).toBe(prompt);
  });

  it("sends the system prompt followed by the prompt on stdin for a new conversation", async () => {
    fakeProcess.printAndExit(fixture("successful-reply.jsonl"));

    await collect(streamCodexReply({ prompt: "Hi", model: MODEL, systemPrompt: "<system>" }));

    expect(fakeProcess.stdinReceived).toBe("<system>\n\nHi");
  });

  it("starts the default command 'codex' when the user has set none", async () => {
    fakeProcess.printAndExit(fixture("successful-reply.jsonl"));

    await collect(streamCodexReply({ prompt: "hi", model: MODEL }));

    expect(spawnMock.mock.calls[0][0]).toBe("codex");
  });

  it("starts the user's own command when one is set", async () => {
    fakeProcess.printAndExit(fixture("successful-reply.jsonl"));

    await collect(streamCodexReply({ prompt: "hi", model: MODEL, command: "/opt/tools/codex" }));

    expect(spawnMock.mock.calls[0][0]).toBe("/opt/tools/codex");
  });

  it("runs the CLI in the working directory it is given", async () => {
    fakeProcess.printAndExit(fixture("successful-reply.jsonl"));

    await collect(streamCodexReply({ prompt: "hi", model: MODEL, workingDirectory: "/cache/synapse-local/provider-workdir" }));

    expect(spawnMock.mock.calls[0][2]).toMatchObject({ cwd: "/cache/synapse-local/provider-workdir" });
  });

  it("rejects with the provider's usage-limit message when the turn fails, even on exit code 1", async () => {
    fakeProcess.printAndExit(fixture("usage-limit-error.jsonl"), 1);

    const reply = collect(streamCodexReply({ prompt: "hi", model: MODEL }));

    await expect(reply).rejects.toThrow(ProviderReplyError);
    await expect(reply).rejects.toThrow("usage limit");
  });

  it("says Codex was not found, naming the command, when it cannot be started", async () => {
    fakeProcess.failToStart("ENOENT");

    await expect(collect(streamCodexReply({ prompt: "hi", model: MODEL }))).rejects.toThrow(
      "Codex was not found (command `codex`). Install it, or set the command you use to start it.",
    );
  });
});
