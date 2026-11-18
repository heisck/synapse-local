import { EventEmitter } from "node:events";
import { readFileSync } from "node:fs";
import path from "node:path";
import { PassThrough } from "node:stream";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ProviderReplyEvent } from "@/lib/providers/provider-reply-stream-types";

/** Stands in for the `agy` child process: we script what it prints and how it exits. */
class FakeAntigravityProcess extends EventEmitter {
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
      this.emit("error", Object.assign(new Error(`spawn agy ${code}`), { code }));
      this.stdout.end();
      this.stderr.end();
    });
  }
}

let fakeProcess: FakeAntigravityProcess;
const spawnMock = vi.fn<(command: string, args: string[], options: object) => FakeAntigravityProcess>(() => fakeProcess);
vi.mock("node:child_process", () => ({ spawn: spawnMock }));

const { ANTIGRAVITY_LOCKED_DOWN_SETTINGS, buildAntigravityArgs, streamAntigravityReply } = await import(
  "@/lib/providers/antigravity/stream-antigravity-reply"
);
const { disposeWarmProviderClis } = await import("@/lib/providers/warm-provider-cli");
const { ProviderReplyError } = await import("@/lib/providers/provider-reply-stream-types");

const fixture = (name: string) =>
  readFileSync(path.join(__dirname, "../../../fixtures/antigravity-stream", name), "utf8").trim().split("\n");
const SESSION_ID = "00000000-0000-4000-8000-0000000000a1";
const MODEL = "gemini-3.8-flash-low";

async function collect(stream: AsyncGenerator<ProviderReplyEvent>) {
  const events: ProviderReplyEvent[] = [];
  for await (const event of stream) events.push(event);
  return events;
}

beforeEach(() => {
  disposeWarmProviderClis();
  fakeProcess = new FakeAntigravityProcess();
  spawnMock.mockClear();
  vi.spyOn(console, "info").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("buildAntigravityArgs", () => {
  it("asks for stream-json in and out, the model, no slash commands and the locked-down settings", () => {
    const args = buildAntigravityArgs({ model: MODEL });

    expect(args).toEqual([
      "--print=",
      "--input-format", "stream-json",
      "--output-format", "stream-json",
      "--model", MODEL,
      "--disable-slash-commands",
      "--settings", JSON.stringify(ANTIGRAVITY_LOCKED_DOWN_SETTINGS),
    ]);
  });

  it("starts with --print= so the prompt is never read from the arguments", () => {
    expect(buildAntigravityArgs({ model: MODEL })[0]).toBe("--print=");
  });

  it("adds --conversation with the id only when a session id is given", () => {
    expect(buildAntigravityArgs({ model: MODEL })).not.toContain("--conversation");
    expect(buildAntigravityArgs({ model: MODEL, sessionId: SESSION_ID }).slice(-2)).toEqual(["--conversation", SESSION_ID]);
  });

  it("denies command, file read, file write and URL reads, allows nothing, and asks for review", () => {
    expect(ANTIGRAVITY_LOCKED_DOWN_SETTINGS).toEqual({
      toolPermission: "request-review",
      allowNonWorkspaceAccess: false,
      permissions: {
        allow: [],
        deny: ["command(*)", "read_file(*)", "write_file(*)", "read_url(*)"],
      },
    });
  });

  it("passes the locked-down settings as JSON that parses back to the same object", () => {
    const args = buildAntigravityArgs({ model: MODEL });
    const settings = args[args.indexOf("--settings") + 1];

    expect(JSON.parse(settings)).toEqual(ANTIGRAVITY_LOCKED_DOWN_SETTINGS);
  });
});

describe("streamAntigravityReply", () => {
  it("streams the recorded reply's text deltas in order, then done with the conversation id", async () => {
    fakeProcess.printAndExit(fixture("successful-reply.jsonl"));

    const events = await collect(streamAntigravityReply({ prompt: "What is the heart?", model: MODEL }));

    expect(events.slice(0, 4)).toEqual([
      { type: "text-delta", text: "The heart" },
      { type: "text-delta", text: " is a muscular organ located in the " },
      { type: "text-delta", text: "chest." },
      { type: "text-delta", text: "\n" },
    ]);
    expect(events[4]).toMatchObject({ type: "done", sessionId: SESSION_ID, durationMs: expect.any(Number) });
    expect(events).toHaveLength(5);
  });

  it("never passes the prompt as an argument, so it cannot act as a flag", async () => {
    fakeProcess.printAndExit(fixture("successful-reply.jsonl"));
    const prompt = "--dangerously-skip-permissions";

    await collect(streamAntigravityReply({ prompt, model: MODEL }));

    const [, args] = spawnMock.mock.calls[0];
    expect(args).not.toContain(prompt);
    expect(args.join(" ")).not.toContain(prompt);
  });

  it("sends exactly one stream-json user message on stdin, ending in a newline", async () => {
    fakeProcess.printAndExit(fixture("successful-reply.jsonl"));
    const prompt = "Count from one to five.";

    await collect(streamAntigravityReply({ prompt, model: MODEL }));

    expect(fakeProcess.stdinReceived).toBe(`${JSON.stringify({ event: "user", message: { role: "user", content: prompt } })}\n`);
    expect(fakeProcess.stdinReceived.split("\n")).toHaveLength(2);
  });

  it("prepends the system prompt to the first message only, when there is no session yet", async () => {
    fakeProcess.printAndExit(fixture("successful-reply.jsonl"));

    await collect(streamAntigravityReply({ prompt: "Hi", model: MODEL, systemPrompt: "<system>" }));

    expect(JSON.parse(fakeProcess.stdinReceived).message.content).toBe("<system>\n\nHi");
  });

  it("does not repeat the system prompt when resuming a conversation", async () => {
    fakeProcess.printAndExit(fixture("successful-reply.jsonl"));

    await collect(streamAntigravityReply({ prompt: "Hi again", model: MODEL, systemPrompt: "<system>", sessionId: SESSION_ID }));

    expect(JSON.parse(fakeProcess.stdinReceived).message.content).toBe("Hi again");
  });

  it("starts the default command 'agy' when the user has set none", async () => {
    fakeProcess.printAndExit(fixture("successful-reply.jsonl"));

    await collect(streamAntigravityReply({ prompt: "hi", model: MODEL }));

    expect(spawnMock.mock.calls[0][0]).toBe("agy");
  });

  it("starts the user's own command when one is set", async () => {
    fakeProcess.printAndExit(fixture("successful-reply.jsonl"));

    await collect(streamAntigravityReply({ prompt: "hi", model: MODEL, command: "/opt/tools/agy" }));

    expect(spawnMock.mock.calls[0][0]).toBe("/opt/tools/agy");
  });

  it("runs the CLI in the working directory it is given", async () => {
    fakeProcess.printAndExit(fixture("successful-reply.jsonl"));

    await collect(streamAntigravityReply({ prompt: "hi", model: MODEL, workingDirectory: "/cache/synapse-local/provider-workdir" }));

    expect(spawnMock.mock.calls[0][2]).toMatchObject({ cwd: "/cache/synapse-local/provider-workdir" });
  });

  it("passes the conversation id to the CLI when resuming", async () => {
    fakeProcess.printAndExit(fixture("successful-reply.jsonl"));

    await collect(streamAntigravityReply({ prompt: "hi", model: MODEL, sessionId: SESSION_ID }));

    expect(spawnMock.mock.calls[0][1]).toEqual(expect.arrayContaining(["--conversation", SESSION_ID]));
  });

  it("rejects with the provider's message when the input is refused, even on exit code 1", async () => {
    fakeProcess.printAndExit(fixture("input-error.jsonl"), 1);

    const reply = collect(streamAntigravityReply({ prompt: "hi", model: MODEL }));

    await expect(reply).rejects.toThrow(ProviderReplyError);
    await expect(reply).rejects.toThrow('missing the "message" field');
  });

  it("says Antigravity was not found, naming the command, when it cannot be started", async () => {
    fakeProcess.failToStart("ENOENT");

    await expect(collect(streamAntigravityReply({ prompt: "hi", model: MODEL }))).rejects.toThrow(
      "Antigravity was not found (command `agy`). Install it, or set the command you use to start it.",
    );
  });

  it("keeps the agy process warm across matching follow-up turns without re-spawning", async () => {
    const persistent = new FakeAntigravityProcess();
    let turns = 0;
    persistent.stdin.on("data", () => {
      turns += 1;
      if (turns === 1) {
        setImmediate(() => {
          persistent.stdout.write(`${JSON.stringify({ event: "init", conversation_id: SESSION_ID })}\n`);
          persistent.stdout.write(`${JSON.stringify({ event: "step_update", step_update: { step_type: "agent_response", text_delta: "One" } })}\n`);
          persistent.stdout.write(`${JSON.stringify({ event: "result", result: { conversation_id: SESSION_ID, status: "SUCCESS", response: "One", duration_seconds: 0.1 } })}\n`);
        });
      } else {
        setImmediate(() => {
          persistent.stdout.write(`${JSON.stringify({ event: "step_update", step_update: { step_type: "agent_response", text_delta: "Two" } })}\n`);
          persistent.stdout.write(`${JSON.stringify({ event: "result", result: { conversation_id: SESSION_ID, status: "SUCCESS", response: "Two", duration_seconds: 0.1 } })}\n`);
        });
      }
    });
    fakeProcess = persistent;

    const first = await collect(streamAntigravityReply({ prompt: "First", model: MODEL, systemPrompt: "<system>" }));
    const second = await collect(
      streamAntigravityReply({ prompt: "Second", model: MODEL, systemPrompt: "<system>", sessionId: SESSION_ID }),
    );

    expect(spawnMock).toHaveBeenCalledTimes(1);
    expect(first.map((e) => e.type)).toEqual(["text-delta", "done"]);
    expect(second).toEqual([{ type: "text-delta", text: "Two" }, { type: "done", sessionId: SESSION_ID, durationMs: expect.any(Number) }]);
    const sentLines = persistent.stdinReceived.trim().split("\n").map((l) => JSON.parse(l) as { message: { content: string } });
    expect(sentLines.map((l) => l.message.content)).toEqual(["<system>\n\nFirst", "Second"]);
  });

  it("keeps Model A warm when switching to Model B and returning to Model A", async () => {
    const makePersistent = (sid: string, label: string) => {
      const p = new FakeAntigravityProcess();
      p.stdin.on("data", () => {
        setImmediate(() => {
          p.stdout.write(`${JSON.stringify({ event: "init", conversation_id: sid })}\n`);
          p.stdout.write(`${JSON.stringify({ event: "step_update", step_update: { step_type: "agent_response", text_delta: label } })}\n`);
          p.stdout.write(`${JSON.stringify({ event: "result", result: { conversation_id: sid, status: "SUCCESS", response: label, duration_seconds: 0.1 } })}\n`);
        });
      });
      return p;
    };

    const procA = makePersistent("sess-a", "From A");
    const procB = makePersistent("sess-b", "From B");
    fakeProcess = procA;
    await collect(streamAntigravityReply({ prompt: "Hi A", model: "gemini-3.8-flash-low" }));

    fakeProcess = procB;
    await collect(streamAntigravityReply({ prompt: "Hi B", model: "claude-sonnet-5-5-low" }));

    const backToA = await collect(
      streamAntigravityReply({ prompt: "Back A", model: "gemini-3.8-flash-low", sessionId: "sess-a" }),
    );
    expect(spawnMock).toHaveBeenCalledTimes(2);
    expect(backToA[0]).toEqual({ type: "text-delta", text: "From A" });
  });
});
