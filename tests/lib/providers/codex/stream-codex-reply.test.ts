import { EventEmitter } from "node:events";
import { readFileSync } from "node:fs";
import path from "node:path";
import { PassThrough } from "node:stream";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ProviderReplyEvent } from "@/lib/providers/provider-reply-stream-types";

/** Stands in for `codex app-server --stdio`: answers JSON-RPC handshake requests with the scripted fixture lines. */
class FakeCodexAppServer extends EventEmitter {
  stdin = new PassThrough();
  stdout = new PassThrough();
  stderr = new PassThrough();
  exitCode: number | null = null;
  signalCode: NodeJS.Signals | null = null;
  sentRequests: Array<Record<string, unknown>> = [];
  private scripted: string[] = [];
  private index = 0;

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
    let buf = "";
    this.stdin.on("data", (chunk) => {
      buf += chunk.toString();
      const lines = buf.split("\n");
      buf = lines.pop() ?? "";
      for (const line of lines.filter(Boolean)) {
        const parsed = JSON.parse(line) as Record<string, unknown>;
        this.sentRequests.push(parsed);
        this.respondTo(parsed);
      }
    });
    this.stdin.on("finish", () => {
      if (this.exitCode === null && this.signalCode === null) {
        this.stdout.end();
        this.stderr.end();
        this.exitCode = this.exitCodeOnFinish;
        setImmediate(() => this.emit("close", this.exitCodeOnFinish, null));
      }
    });
  }

  private exitCodeOnFinish = 0;

  play(lines: string[], exitCode = 0) {
    this.scripted = lines;
    this.exitCodeOnFinish = exitCode;
  }

  private respondTo(req: Record<string, unknown>) {
    if (req.id === 1 && this.scripted[0]) {
      setImmediate(() => this.stdout.write(`${this.scripted[0]}\n`));
    } else if (req.id === 2 && this.scripted[1]) {
      setImmediate(() => this.stdout.write(`${this.scripted[1]}\n`));
    } else if (req.id === 3) {
      setImmediate(() => {
        for (let i = 2; i < this.scripted.length; i++) {
          this.stdout.write(`${this.scripted[i]}\n`);
        }
      });
    }
    this.index += 1;
  }

  failToStart(code: string) {
    setImmediate(() => {
      this.emit("error", Object.assign(new Error(`spawn codex ${code}`), { code }));
      this.stdout.end();
      this.stderr.end();
    });
  }
}

let fakeProcess: FakeCodexAppServer;
const spawnMock = vi.fn<(command: string, args: string[], options: object) => FakeCodexAppServer>(() => fakeProcess);
vi.mock("node:child_process", () => ({ spawn: spawnMock }));

const { buildCodexArgs, createCodexAppServerHandler, createCodexProgressLogger, streamCodexReply } = await import(
  "@/lib/providers/codex/stream-codex-reply"
);
const { disposeWarmProviderClis } = await import("@/lib/providers/warm-provider-cli");
const { ProviderReplyError } = await import("@/lib/providers/provider-reply-stream-types");

const fixture = (name: string) =>
  readFileSync(path.join(__dirname, "../../../fixtures/codex-stream", name), "utf8").trim().split("\n");
const SESSION_ID = "00000000-0000-4000-8000-0000000000c1";
const MODEL = "gpt-6-luna";

async function collect(stream: AsyncGenerator<ProviderReplyEvent>) {
  const events: ProviderReplyEvent[] = [];
  for await (const event of stream) events.push(event);
  return events;
}

beforeEach(() => {
  disposeWarmProviderClis();
  fakeProcess = new FakeCodexAppServer();
  spawnMock.mockClear();
  vi.spyOn(console, "info").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("buildCodexArgs", () => {
  it("starts app-server --stdio read-only with web search and images on, and the shell, browsers, computer use and the user's apps, hooks and plugins off", () => {
    const args = buildCodexArgs();

    expect(args.slice(0, 6)).toEqual(["app-server", "--stdio", "-c", 'sandbox_mode="read-only"', "-c", "mcp_servers={}"]);
    for (const builtIn of ["view_image", "image_generation"]) expect(args).not.toContain(builtIn);
    for (const disabled of ["shell_tool", "unified_exec", "browser_use", "in_app_browser", "computer_use", "apps", "hooks", "plugins", "remote_plugin", "skill_search"]) {
      const idx = args.indexOf(disabled);
      expect(idx).toBeGreaterThan(0);
      expect(args[idx - 1]).toBe("--disable");
    }
    const joined = args.join(" ");
    expect(joined).not.toContain("danger-full-access");
    expect(joined).not.toContain("workspace-write");
  });
});

describe("createCodexAppServerHandler", () => {
  it("declines any server-initiated approval or tool call request", () => {
    const handler = createCodexAppServerHandler({ model: MODEL, prompt: "Hi" });
    const sent: string[] = [];
    const close = vi.fn();

    handler('{"id":99,"method":"item/commandExecution/requestApproval","params":{}}', (t) => sent.push(t), close);
    handler('{"id":100,"method":"item/tool/call","params":{}}', (t) => sent.push(t), close);
    handler('{"id":101,"method":"unknown/request","params":{}}', (t) => sent.push(t), close);

    expect(JSON.parse(sent[0])).toEqual({ jsonrpc: "2.0", id: 99, result: { decision: "decline" } });
    expect(JSON.parse(sent[1])).toEqual({ jsonrpc: "2.0", id: 100, result: { success: false, contentItems: [] } });
    expect(JSON.parse(sent[2])).toMatchObject({ jsonrpc: "2.0", id: 101, error: { code: -32601 } });
    expect(close).not.toHaveBeenCalled();
  });
});

describe("streamCodexReply", () => {
  it("streams word-by-word text deltas in order, then done with the thread id", async () => {
    fakeProcess.play(fixture("successful-reply.jsonl"));

    const events = await collect(streamCodexReply({ prompt: "What is the heart?", model: MODEL }));

    expect(events).toEqual([
      { type: "text-delta", text: "Hello there. " },
      { type: "text-delta", text: "The heart pumps blood throughout the body." },
      { type: "text-delta", text: "\n\n" },
      { type: "done", sessionId: SESSION_ID, durationMs: expect.any(Number) },
    ]);
  });

  it("ignores transient reconnect notices and separates multiple messages", async () => {
    fakeProcess.play(fixture("two-messages-after-refused-write.jsonl"));

    const events = await collect(streamCodexReply({ prompt: "Write proof.txt", model: MODEL }));

    expect(events.map((event) => event.type)).toEqual(["text-delta", "text-delta", "text-delta", "text-delta", "done"]);
    expect(events.at(-1)).toMatchObject({ sessionId: SESSION_ID });
  });

  it("never passes the prompt as an argument, sending it inside JSON-RPC turn/start", async () => {
    fakeProcess.play(fixture("successful-reply.jsonl"));
    const prompt = "--dangerously-bypass-approvals-and-sandbox";

    await collect(streamCodexReply({ prompt, model: MODEL }));

    const [, args] = spawnMock.mock.calls[0];
    expect(args.join(" ")).not.toContain(prompt);
    const turnStart = fakeProcess.sentRequests.find((r) => r.method === "turn/start");
    expect(turnStart?.params).toMatchObject({ input: [{ type: "text", text: prompt }], model: MODEL });
  });

  it("uses thread/start with read-only sandbox and untrusted approvalPolicy, and thread/resume when sessionId is set", async () => {
    fakeProcess.play(fixture("successful-reply.jsonl"));
    await collect(
      streamCodexReply({
        prompt: "Hi",
        model: MODEL,
        workingDirectory: "/cache/synapse-local/provider-workdir",
        systemPrompt: "<system>",
      }),
    );

    const startReq = fakeProcess.sentRequests.find((r) => r.method === "thread/start");
    expect(startReq?.params).toMatchObject({
      cwd: "/cache/synapse-local/provider-workdir",
      model: MODEL,
      sandbox: "read-only",
      approvalPolicy: "untrusted",
      developerInstructions: "<system>",
    });

    disposeWarmProviderClis();
    fakeProcess = new FakeCodexAppServer();
    fakeProcess.play(fixture("successful-reply.jsonl"));
    await collect(streamCodexReply({ prompt: "Again", model: MODEL, sessionId: SESSION_ID, systemPrompt: "<system>" }));

    const resumeReq = fakeProcess.sentRequests.find((r) => r.method === "thread/resume");
    expect(resumeReq?.params).toMatchObject({ threadId: SESSION_ID, model: MODEL, sandbox: "read-only" });
    expect((resumeReq?.params as Record<string, unknown>).developerInstructions).toBeUndefined();
  });

  it("reuses a warm Codex app-server worker on Turn 2 without re-running initialize or thread/start", async () => {
    class WarmCodexServer extends FakeCodexAppServer {
      override play() { /* driven dynamically on req.id */ }
    }
    const warm = new WarmCodexServer();
    let reqCount = 0;
    warm.stdin.on("data", () => {
      const req = warm.sentRequests.at(-1);
      if (!req) return;
      reqCount += 1;
      if (req.id === 1) {
        setImmediate(() => warm.stdout.write(`${JSON.stringify({ id: 1, result: {} })}\n`));
      } else if (req.id === 2) {
        setImmediate(() => warm.stdout.write(`${JSON.stringify({ id: 2, result: { thread: { id: SESSION_ID } } })}\n`));
      } else if (req.method === "turn/start") {
        const text = reqCount <= 3 ? "Turn one." : "Turn two.";
        setImmediate(() => {
          warm.stdout.write(`${JSON.stringify({ method: "item/agentMessage/delta", params: { delta: text } })}\n`);
          warm.stdout.write(`${JSON.stringify({ method: "turn/completed", params: { threadId: SESSION_ID, turn: { status: "completed", durationMs: 10 } } })}\n`);
        });
      }
    });
    fakeProcess = warm;

    const first = await collect(streamCodexReply({ prompt: "Hi", model: MODEL }));
    const second = await collect(streamCodexReply({ prompt: "Next", model: MODEL, sessionId: SESSION_ID }));

    expect(spawnMock).toHaveBeenCalledTimes(1);
    expect(first[0]).toEqual({ type: "text-delta", text: "Turn one." });
    expect(second[0]).toEqual({ type: "text-delta", text: "Turn two." });
    expect(warm.sentRequests.map((r) => r.method)).toEqual(["initialize", "thread/start", "turn/start", "turn/start"]);
  });

  it("starts the default command 'codex' or the user's command", async () => {
    fakeProcess.play(fixture("successful-reply.jsonl"));
    await collect(streamCodexReply({ prompt: "hi", model: MODEL }));
    expect(spawnMock.mock.calls[0][0]).toBe("codex");

    fakeProcess = new FakeCodexAppServer();
    fakeProcess.play(fixture("successful-reply.jsonl"));
    await collect(streamCodexReply({ prompt: "hi", model: MODEL, command: "/opt/tools/codex" }));
    expect(spawnMock.mock.calls[1][0]).toBe("/opt/tools/codex");
  });

  it("rejects with the provider's usage-limit message when the turn fails", async () => {
    fakeProcess.play(fixture("usage-limit-error.jsonl"), 0);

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

describe("createCodexProgressLogger", () => {
  it("logs once when Codex accepts the prompt and once when the model starts answering, with the time from the start", () => {
    const info = vi.spyOn(console, "info").mockImplementation(() => {});
    info.mockClear();
    let clock = 1_000;
    const log = createCodexProgressLogger({ model: "gpt-6-luna" }, () => clock);
    const item = (type: string) => JSON.stringify({ method: "item/started", params: { item: { type } } });

    clock = 9_500;
    log(JSON.stringify({ method: "turn/started", params: {} }));
    log(item("userMessage"));
    log(item("userMessage"));
    clock = 13_000;
    log(JSON.stringify({ method: "turn/moderationMetadata", params: {} }));
    log(item("agentMessage"));

    expect(info.mock.calls).toEqual([
      ["[CodexReply] prompt accepted", { model: "gpt-6-luna", afterMs: 8_500 }],
      ["[CodexReply] model started answering", { model: "gpt-6-luna", afterMs: 12_000 }],
    ]);
  });

  it("ignores lines that are not JSON-RPC items, without throwing", () => {
    const info = vi.spyOn(console, "info").mockImplementation(() => {});
    info.mockClear();
    const log = createCodexProgressLogger({});
    log("not json at all");
    log("");
    expect(info).not.toHaveBeenCalled();
  });
});
