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

const { buildCodexArgs, buildCodexTurnStartLine, codexTurnEffort, createCodexAppServerHandler, createCodexProgressLogger, keepCodexSpareThread, logCodexMessageDone, CODEX_BOARD_TURN_RULES, streamCodexReply } = await import(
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

describe("codexTurnEffort", () => {
  it("runs board turns at medium, the talker at low, and leaves other turns at the CLI's default", () => {
    expect(codexTurnEffort({ workspaceTools: true })).toBe("medium");
    expect(codexTurnEffort({ talker: true })).toBe("low");
    expect(codexTurnEffort({})).toBeUndefined();
    const line = (effort?: "low" | "medium") => JSON.parse(buildCodexTurnStartLine(4, "t-1", "gpt-6-luna", "hi", effort)).params;
    expect(line("low").effort).toBe("low");
    expect(line()).not.toHaveProperty("effort");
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

  it("gives a board turn's teaching prompt as Codex's base instructions, replacing its coding-agent prompt, on start and on resume", async () => {
    fakeProcess.play(fixture("successful-reply.jsonl"));
    await collect(streamCodexReply({ prompt: "Hi", model: MODEL, systemPrompt: "<teach>", workspaceTools: true }));
    const startReq = fakeProcess.sentRequests.find((r) => r.method === "thread/start");
    expect(startReq?.params).toMatchObject({ baseInstructions: `${CODEX_BOARD_TURN_RULES}\n\n<teach>` });
    expect(CODEX_BOARD_TURN_RULES).toContain("never end a turn on a promise");
    expect((startReq?.params as Record<string, unknown>).developerInstructions).toBeUndefined();

    disposeWarmProviderClis();
    fakeProcess = new FakeCodexAppServer();
    fakeProcess.play(fixture("successful-reply.jsonl"));
    await collect(streamCodexReply({ prompt: "Again", model: MODEL, sessionId: SESSION_ID, systemPrompt: "<teach>", workspaceTools: true }));
    const resumeReq = fakeProcess.sentRequests.find((r) => r.method === "thread/resume");
    expect(resumeReq?.params).toMatchObject({ threadId: SESSION_ID, baseInstructions: `${CODEX_BOARD_TURN_RULES}\n\n<teach>` });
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

  it("opens a spare conversation in the warm process once a prompt is accepted, and the next new conversation takes it without a new process", async () => {
    const SPARE = "00000000-0000-4000-8000-00000000spare";
    const warm = new (class extends FakeCodexAppServer { override play() {} })();
    let spares = 0;
    warm.stdin.on("data", () => {
      const req = warm.sentRequests.at(-1);
      if (!req) return;
      const reply = (line: object) => setImmediate(() => warm.stdout.write(`${JSON.stringify(line)}\n`));
      if (req.id === 1) reply({ id: 1, result: {} });
      else if (req.id === 2) reply({ id: 2, result: { thread: { id: SESSION_ID } } });
      else if (req.method === "thread/start") {
        const id = spares++ === 0 ? SPARE : `${SPARE}-${spares}`;
        reply({ method: "thread/started", params: { thread: { id } } });
        // Codex warms the spare up in the background; its errors name the spare's thread, not the learner's.
        reply({ method: "error", params: { threadId: id, willRetry: false, error: { message: "warm-up failed" } } });
        reply({ id: req.id, result: { thread: { id } } });
      } else if (req.method === "turn/start") {
        const threadId = (req.params as { threadId: string }).threadId;
        setImmediate(() => {
          warm.stdout.write(`${JSON.stringify({ method: "item/started", params: { threadId, item: { type: "userMessage" } } })}\n`);
          setTimeout(() => {
            warm.stdout.write(`${JSON.stringify({ method: "item/agentMessage/delta", params: { threadId, delta: `On ${threadId.slice(-5)}.` } })}\n`);
            warm.stdout.write(`${JSON.stringify({ method: "turn/completed", params: { threadId, turn: { status: "completed", durationMs: 10 } } })}\n`);
          }, 20);
        });
      }
    });
    fakeProcess = warm;

    const first = await collect(streamCodexReply({ prompt: "Hi", model: MODEL, systemPrompt: "Teach.", workspaceTools: true }));
    const second = await collect(streamCodexReply({ prompt: "A new topic", model: MODEL, systemPrompt: "Teach.", workspaceTools: true }));

    expect(spawnMock).toHaveBeenCalledTimes(1);
    expect(first).toEqual([{ type: "text-delta", text: "On 000c1." }, { type: "done", sessionId: SESSION_ID, durationMs: expect.any(Number) }]);
    expect(second).toEqual([{ type: "text-delta", text: "On spare." }, { type: "done", sessionId: SPARE, durationMs: expect.any(Number) }]);
    const starts = warm.sentRequests.filter((r) => r.method === "thread/start");
    // The spare has the settings a new conversation on this worker gets; one spare is opened per use.
    expect(starts[1].params).toEqual(starts[0].params);
    expect(starts).toHaveLength(3);
    expect(warm.sentRequests.filter((r) => r.method === "turn/start").map((r) => (r.params as { threadId: string }).threadId)).toEqual([SESSION_ID, SPARE]);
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

describe("logCodexMessageDone", () => {
  it("logs each finished model message's phase and length, and nothing for other lines or broken JSON", () => {
    const info = vi.spyOn(console, "info").mockImplementation(() => {});
    info.mockClear();
    const done = (item: Record<string, unknown>) => JSON.stringify({ method: "item/completed", params: { item: { type: "agentMessage", ...item } } });
    logCodexMessageDone(done({ text: "Let's change it live.", phase: "final_answer" }), { model: "gpt-6-luna" });
    logCodexMessageDone(done({ text: "Hi" }), { model: "gpt-6-luna" });
    logCodexMessageDone(JSON.stringify({ method: "item/completed", params: { item: { type: "reasoning" } } }), {});
    logCodexMessageDone('{"method":"item/completed","type":"agentMessage"', {});
    expect(info.mock.calls).toEqual([
      ["[CodexReply] message done", { model: "gpt-6-luna", phase: "final_answer", chars: 21 }],
      ["[CodexReply] message done", { model: "gpt-6-luna", phase: "none", chars: 2 }],
    ]);
  });
});

describe("keepCodexSpareThread", () => {
  const request = { model: "gpt-6-luna", systemPrompt: "Teach.", workspaceTools: true, workingDirectory: "/w" };
  const accepted = (threadId: string) => JSON.stringify({ method: "item/started", params: { threadId, item: { type: "userMessage" } } });
  const makeWorker = () => ({ sessionId: "t-1" as string | null, spareSessionId: null as string | null, spareRequested: false, sendToStdin: vi.fn() });

  it("asks for one spare when the prompt is accepted, and none while one is coming or kept", () => {
    const worker = makeWorker();
    expect(keepCodexSpareThread(accepted("t-1"), worker, request)).toBe(false);
    expect(keepCodexSpareThread(accepted("t-1"), worker, request)).toBe(false);
    expect(worker.sendToStdin).toHaveBeenCalledTimes(1);
    const sent = JSON.parse(worker.sendToStdin.mock.calls[0][0]);
    expect(sent).toMatchObject({ method: "thread/start", params: { model: "gpt-6-luna", cwd: "/w", baseInstructions: expect.stringContaining("Teach."), dynamicTools: expect.any(Array) } });
    expect(sent.params).not.toHaveProperty("threadId");
    expect(keepCodexSpareThread(JSON.stringify({ id: sent.id, result: { thread: { id: "t-spare" } } }), worker, request)).toBe(true);
    expect(worker).toMatchObject({ spareSessionId: "t-spare", spareRequested: false });
    keepCodexSpareThread(accepted("t-1"), worker, request);
    expect(worker.sendToStdin).toHaveBeenCalledTimes(1);
  });

  it("keeps lines about another conversation from the turn, and passes this turn's lines and lines naming no thread", () => {
    const worker = makeWorker();
    expect(keepCodexSpareThread(JSON.stringify({ method: "error", params: { threadId: "t-spare", willRetry: false } }), worker, request)).toBe(true);
    expect(keepCodexSpareThread(JSON.stringify({ method: "turn/completed", params: { threadId: "t-1" } }), worker, request)).toBe(false);
    expect(keepCodexSpareThread(JSON.stringify({ id: 3, result: {} }), worker, request)).toBe(false);
    // Text that quotes a thread id inside a message is escaped, so it is not read as the line's own thread.
    expect(keepCodexSpareThread(JSON.stringify({ method: "item/agentMessage/delta", params: { threadId: "t-1", delta: '{"threadId":"t-9"}' } }), worker, request)).toBe(false);
  });

  it("warns, keeps no spare and lets a later turn ask again when Codex refuses to open one", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    warn.mockClear();
    const worker = makeWorker();
    keepCodexSpareThread(accepted("t-1"), worker, request);
    const { id } = JSON.parse(worker.sendToStdin.mock.calls[0][0]);
    expect(keepCodexSpareThread(JSON.stringify({ id, error: { code: -32600, message: "too many threads" } }), worker, request)).toBe(true);
    expect(worker).toMatchObject({ spareSessionId: null, spareRequested: false });
    expect(warn).toHaveBeenCalledWith("[CodexReply] could not open a spare conversation", { model: "gpt-6-luna", error: "too many threads" });
    keepCodexSpareThread(accepted("t-1"), worker, request);
    expect(worker.sendToStdin).toHaveBeenCalledTimes(2);
  });
});

describe("createCodexProgressLogger", () => {
  it("logs once when the conversation is ready, once when Codex accepts the prompt and once when the model starts answering, with the time from the start", () => {
    const info = vi.spyOn(console, "info").mockImplementation(() => {});
    info.mockClear();
    let clock = 1_000;
    const log = createCodexProgressLogger({ model: "gpt-6-luna" }, () => clock);
    const item = (type: string) => JSON.stringify({ method: "item/started", params: { item: { type } } });

    clock = 3_000;
    log(JSON.stringify({ jsonrpc: "2.0", id: 2, result: { thread: { id: "t-1" } } }));
    log(JSON.stringify({ jsonrpc: "2.0", id: 2, result: { thread: { id: "t-1" } } }));
    clock = 9_500;
    log(JSON.stringify({ method: "turn/started", params: {} }));
    log(item("userMessage"));
    log(item("userMessage"));
    clock = 13_000;
    log(JSON.stringify({ method: "turn/moderationMetadata", params: {} }));
    log(item("agentMessage"));

    expect(info.mock.calls).toEqual([
      ["[CodexReply] conversation ready", { model: "gpt-6-luna", afterMs: 2_000 }],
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
