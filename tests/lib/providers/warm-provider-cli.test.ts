import { existsSync, mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ProviderReplyError } from "@/lib/providers/provider-reply-stream-types";
import { disposeWarmProviderClis, fingerprintWarmWorkerSetup, runWarmProviderCliTurn, type WarmCliTurnSpec, type WarmCliWorker } from "@/lib/providers/warm-provider-cli";

describe("fingerprintWarmWorkerSetup", () => {
  it("is the same for the same instructions and changes when a setting changes them", () => {
    const quizOn = "Teach. When a topic ends, offer a quiz.";
    expect(fingerprintWarmWorkerSetup(quizOn)).toBe(fingerprintWarmWorkerSetup(quizOn));
    expect(fingerprintWarmWorkerSetup(quizOn)).not.toBe(fingerprintWarmWorkerSetup("Teach. Quiz only when asked."));
    expect(fingerprintWarmWorkerSetup(quizOn)).toMatch(/^[0-9a-f]{12}$/);
  });

  it("is empty when there are no instructions", () => {
    expect(fingerprintWarmWorkerSetup(undefined)).toBe("");
    expect(fingerprintWarmWorkerSetup("")).toBe("");
  });
});

/** Answers each stdin line with a finished line after `delay` ms; "noisy" also writes 2000 lines once idle. */
const FAKE_CLI = `
const delay = Number(process.argv[1] ?? 0);
require("readline").createInterface({ input: process.stdin }).on("line", (line) => setTimeout(() => {
  console.log(JSON.stringify({ done: true }));
  if (line === "noisy") setTimeout(() => { for (let i = 0; i < 2000; i++) console.log(JSON.stringify({ noise: i })); }, 20);
}, delay));
`;
let noiseRead = 0;
const fakeSpec = (key: string, { delay = 0, stdin = "go", sessionId }: { delay?: number; stdin?: string; sessionId?: string } = {}): WarmCliTurnSpec => ({
  providerId: "codex",
  providerName: "Fake CLI",
  logPrefix: "FakeCli",
  command: process.execPath,
  args: ["-e", FAKE_CLI, String(delay)],
  key,
  sessionId,
  initialStdin: `${stdin}\n`,
  reuseStdin: () => "go\n",
  parseLine: (line) => {
    const message = JSON.parse(line) as { done?: boolean };
    if (message.done) return { kind: "finished", sessionId: "s1", isError: false, resultText: "", durationMs: 1 };
    noiseRead += 1;
    return null;
  },
});
const drain = async (spec: WarmCliTurnSpec) => {
  for await (const event of runWarmProviderCliTurn(spec)) void event;
};
const livePool = () => [...((globalThis as Record<string, unknown>).__synapseLocalWarmCliLruPool__ as Map<string, WarmCliWorker>).values()];

describe("the warm CLI pool", () => {
  beforeEach(() => {
    vi.spyOn(console, "info").mockImplementation(() => {});
    noiseRead = 0;
  });
  afterEach(() => {
    disposeWarmProviderClis();
    vi.restoreAllMocks();
  });

  it("goes back under its cap of 4 once turns that ran at the same time finish", async () => {
    await Promise.all(["a", "b", "c", "d", "e"].map((key) => drain(fakeSpec(key, { delay: 300 }))));
    expect(livePool().filter((worker) => !worker.dead)).toHaveLength(4);
  }, 15_000);

  it("keeps only the newest lines an idle CLI writes, and warns once", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    await drain(fakeSpec("noisy", { stdin: "noisy" }));
    await new Promise((resolve) => setTimeout(resolve, 400));
    await drain(fakeSpec("noisy", { sessionId: "s1" }));
    expect(noiseRead).toBe(500);
    expect(warn.mock.calls.filter(([message]) => String(message).includes("dropping its oldest waiting lines"))).toHaveLength(1);
  }, 15_000);
});

/**
 * A one-shot CLI: reads the whole prompt, answers it with one text line and a finished line, then saves (writes the file
 * named in its arguments) and exits a moment later, like Gemini CLI saving its session. "hang" never answers.
 */
const ONE_SHOT_CLI = `
const savePath = process.argv[1];
let input = "";
process.stdin.on("data", (chunk) => { input += chunk; });
process.stdin.on("end", () => {
  if (input === "hang") return setInterval(() => {}, 1000);
  console.log(JSON.stringify({ text: input }));
  console.log(JSON.stringify({ done: true }));
  setTimeout(() => { require("fs").writeFileSync(savePath, "saved"); process.exit(0); }, 150);
});
`;
const oneShotSpec = (savePath: string, stdin: string, extra: Partial<WarmCliTurnSpec> = {}): WarmCliTurnSpec => ({
  providerId: "gemini-cli",
  providerName: "One-shot CLI",
  logPrefix: "OneShotCli",
  command: process.execPath,
  args: ["-e", ONE_SHOT_CLI, savePath],
  key: "one-shot",
  oneShot: true,
  initialStdin: stdin,
  reuseStdin: () => stdin,
  parseLine: (line) => {
    const message = JSON.parse(line) as { text?: string; done?: boolean };
    if (message.done) return { kind: "finished", sessionId: "g1", isError: false, resultText: "", durationMs: 1 };
    return message.text !== undefined ? { kind: "text-delta", text: message.text } : null;
  },
  ...extra,
});

describe("a one-shot CLI turn", () => {
  let folder: string;
  beforeEach(() => {
    folder = mkdtempSync(path.join(os.tmpdir(), "synapse-one-shot-"));
    vi.spyOn(console, "info").mockImplementation(() => {});
  });
  afterEach(() => {
    disposeWarmProviderClis();
    rmSync(folder, { recursive: true, force: true });
    vi.restoreAllMocks();
  });

  it("closes stdin after the prompt, lets the CLI exit by itself, and never pools it", async () => {
    const savePath = path.join(folder, "session");
    const events = [];
    for await (const event of runWarmProviderCliTurn(oneShotSpec(savePath, "Hello there"))) events.push(event);

    expect(events[0]).toEqual({ type: "text-delta", text: "Hello there" });
    expect(events[1]).toMatchObject({ type: "done", sessionId: "g1" });
    // The turn waited for the CLI's own exit, so what it saved after its last line is there.
    expect(existsSync(savePath)).toBe(true);
    expect(livePool().filter((worker) => !worker.dead)).toHaveLength(0);
  }, 15_000);

  it("stops a CLI that never answers and says it stopped responding", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const turn = runWarmProviderCliTurn(oneShotSpec(path.join(folder, "s"), "hang", { inactivityTimeoutMs: 200 }));
    await expect(drainTurn(turn)).rejects.toThrow("One-shot CLI stopped responding");
  }, 15_000);

  it("stops the CLI when the reply is cancelled", async () => {
    const controller = new AbortController();
    const turn = runWarmProviderCliTurn(oneShotSpec(path.join(folder, "s"), "hang", { signal: controller.signal }));
    setTimeout(() => controller.abort(), 100);
    await expect(drainTurn(turn)).rejects.toThrow("Reply cancelled");
  }, 15_000);

  it("is stopped with the pooled CLIs when the app disposes them, though it never took a pool slot", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const turn = drainTurn(runWarmProviderCliTurn(oneShotSpec(path.join(folder, "s"), "hang", { inactivityTimeoutMs: 60_000 })));
    const ended = turn.catch(() => "ended");
    await new Promise((resolve) => setTimeout(resolve, 300));
    disposeWarmProviderClis();
    await expect(ended).resolves.toBe("ended");
    expect((globalThis as Record<string, unknown>).__synapseLocalWarmCliLiveWorkers__).toEqual(new Set());
  }, 5_000);
});

async function drainTurn(turn: AsyncGenerator<unknown>): Promise<void> {
  for await (const event of turn) void event;
}

/**
 * A CLI driven by the line it reads: "die" writes to stderr and exits 3, "error" finishes with an error, "env" answers
 * with SYNAPSE_FAKE_ENV and SYNAPSE_LAUNCH_TOKEN, "pid" with its process id, and "hang-once <file>" never answers the first time (it writes the
 * file) and answers every time after. Anything else is answered with itself.
 */
const SCRIPTED_CLI = `
const fs = require("fs");
const say = (message) => console.log(JSON.stringify(message));
require("readline").createInterface({ input: process.stdin }).on("line", (line) => {
  if (line === "die") { process.stderr.write("boom"); process.exit(3); }
  if (line === "error") return say({ done: true, error: "rate limited" });
  if (line === "finish-then-noise") return process.stdout.write('{"done":true}\\n' + '{}\\n'.repeat(1000));
  if (line === "keep-pipes") {
    const helper = require("child_process").spawn(process.execPath, ["-e", "setTimeout(() => {}, 15000)"], { stdio: ["ignore", "inherit", "inherit"] });
    return say({ text: String(helper.pid) });
  }
  if (line === "burst") {
    for (let i = 0; i < 3000; i++) say({ text: String(i).padStart(80, "0") });
    return say({ done: true });
  }
  if (line.startsWith("hang-once ")) {
    const marker = line.slice(10);
    if (!fs.existsSync(marker)) { fs.writeFileSync(marker, ""); say({ status: "connecting" }); return; }
  }
  say({ text: line === "env" ? \`\${process.env.SYNAPSE_FAKE_ENV}|\${process.env.SYNAPSE_LAUNCH_TOKEN}\` : line === "pid" ? String(process.pid) : line });
  say({ done: true });
});
`;
const scriptedSpec = (stdin: string, extra: Partial<WarmCliTurnSpec> = {}): WarmCliTurnSpec => ({
  providerId: "codex",
  providerName: "Scripted CLI",
  logPrefix: "ScriptedCli",
  command: process.execPath,
  args: ["-e", SCRIPTED_CLI],
  key: "scripted",
  initialStdin: `${stdin}\n`,
  reuseStdin: () => `${stdin}\n`,
  parseLine: (line) => {
    const message = JSON.parse(line) as { text?: string; done?: boolean; error?: string };
    if (message.done) return { kind: "finished", sessionId: "s1", isError: Boolean(message.error), resultText: message.error ?? "", durationMs: 1 };
    return message.text !== undefined ? { kind: "text-delta", text: message.text } : null;
  },
  ...extra,
});
const replyText = async (spec: WarmCliTurnSpec) => {
  let text = "";
  for await (const event of runWarmProviderCliTurn(spec)) if (event.type === "text-delta") text += event.text;
  return text;
};

describe("a warm CLI turn that goes wrong, or is reused", () => {
  beforeEach(() => {
    vi.spyOn(console, "info").mockImplementation(() => {});
    vi.spyOn(console, "error").mockImplementation(() => {});
  });
  afterEach(() => {
    disposeWarmProviderClis();
    vi.restoreAllMocks();
  });

  it("reports a cancelled reply when the provider's startup lookup is interrupted", async () => {
    const controller = new AbortController();
    const turn = scriptedSpec("hi", {
      signal: controller.signal,
      argsForNewCli: async () => {
        controller.abort();
        throw controller.signal.reason;
      },
    });
    await expect(replyText(turn)).rejects.toThrow(ProviderReplyError);
  });

  it("settles the cancelled CLI even when a grandchild keeps both output pipes open", async () => {
    const controller = new AbortController();
    const turn = runWarmProviderCliTurn(scriptedSpec("keep-pipes", { signal: controller.signal }));
    const first = await turn.next();
    if (!first.value || first.value.type !== "text-delta") throw new Error("Missing helper pid");
    const pid = Number(first.value.text);
    const [worker] = livePool();
    try {
      controller.abort();
      await expect(turn.next()).rejects.toThrow("Reply cancelled");
      await worker.exited;
      expect(process.kill(pid, 0)).toBe(true);
    } finally {
      try { process.kill(pid, "SIGKILL"); } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ESRCH") throw error;
      }
    }
  }, 5_000);

  it("caps idle output even when the last reply and a burst of extra lines arrive together", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    await replyText(scriptedSpec("finish-then-noise"));
    let waiting = 0;
    livePool()[0].takeWaitingLines(() => { waiting++; return true; });
    expect(waiting).toBe(500);
  });

  it("pauses and resumes a busy CLI without timing out or losing queued output", async () => {
    const turn = runWarmProviderCliTurn(scriptedSpec("burst", { inactivityTimeoutMs: 500 }));
    const first = await turn.next();
    expect(first.value).toMatchObject({ type: "text-delta", text: "0".repeat(80) });
    const [worker] = livePool();
    await vi.waitFor(() => expect(worker.child.stdout.isPaused()).toBe(true));
    await new Promise((resolve) => setTimeout(resolve, 700));
    expect(worker.dead).toBe(false);
    const rest: number[] = [];
    for await (const event of turn) if (event.type === "text-delta") rest.push(Number(event.text));
    expect(rest).toEqual(Array.from({ length: 2999 }, (_, i) => i + 1));
    expect(worker.child.stdout.isPaused()).toBe(false);
  });

  it("says the CLI is not installed when its command does not exist", async () => {
    await expect(replyText(scriptedSpec("hi", { command: path.join(os.tmpdir(), "synapse-no-such-cli") }))).rejects.toThrow(
      /Scripted CLI was not found \(command `.*synapse-no-such-cli`\)/,
    );
  });

  it("reports the exit code and stderr of a CLI that dies mid-turn, and pools nothing", async () => {
    await expect(replyText(scriptedSpec("die"))).rejects.toThrow("Scripted CLI stopped unexpectedly (exit code 3): boom");
    expect(livePool().filter((worker) => !worker.dead)).toHaveLength(0);
  }, 15_000);

  it("throws the provider's own error text and drops that CLI", async () => {
    await expect(replyText(scriptedSpec("error"))).rejects.toThrow("rate limited");
    expect(livePool().filter((worker) => !worker.dead)).toHaveLength(0);
  }, 15_000);

  it("passes its extra environment to the CLI but never the app's launch token", async () => {
    vi.stubEnv("SYNAPSE_LAUNCH_TOKEN", "secret-token");
    try {
      expect(await replyText(scriptedSpec("env", { env: { SYNAPSE_FAKE_ENV: "from-spec" } }))).toBe("from-spec|undefined");
      expect(await replyText(scriptedSpec("env", { key: "no-extra-env" }))).toBe("undefined|undefined");
    } finally {
      vi.unstubAllEnvs();
    }
  }, 15_000);

  it("reuses the idle CLI for the same conversation and starts a new one for another", async () => {
    const first = await replyText(scriptedSpec("pid"));
    expect(await replyText(scriptedSpec("pid", { sessionId: "s1" }))).toBe(first);
    expect(await replyText(scriptedSpec("pid", { sessionId: "another" }))).not.toBe(first);
  }, 15_000);

  it("retries once on a fresh CLI when the model never starts answering", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const folder = mkdtempSync(path.join(os.tmpdir(), "synapse-hang-once-"));
    try {
      const spec = scriptedSpec(`hang-once ${path.join(folder, "marker")}`, {
        isModelResponse: (line) => line.includes('"text"'),
        firstResponseTimeoutMs: 300,
      });
      expect(await replyText(spec)).toBe(`hang-once ${path.join(folder, "marker")}`);
      expect(warn.mock.calls.some(([message]) => String(message).includes("retrying once on a fresh CLI"))).toBe(true);
    } finally {
      rmSync(folder, { recursive: true, force: true });
    }
  }, 15_000);

  it("stops the pooled CLIs of one provider and leaves the others", async () => {
    await replyText(scriptedSpec("hi"));
    await replyText(scriptedSpec("hi", { providerId: "claude-code" }));
    const workers = livePool();
    const codex = workers.find((worker) => worker.providerId === "codex")!;
    disposeWarmProviderClis("codex");
    await codex.exited;
    expect(codex.dead).toBe(true);
    expect(livePool().map((worker) => worker.providerId)).toEqual(["claude-code"]);
  }, 15_000);

  it("terminates a worker only once when destroy is called repeatedly (e.g. abort + finally)", async () => {
    await replyText(scriptedSpec("hi"));
    const worker = livePool()[0]!;
    const killSpy = vi.spyOn(worker.child, "kill");
    worker.destroy();
    worker.destroy();
    await worker.exited;
    expect(killSpy.mock.calls.filter(([sig]) => sig === "SIGTERM")).toHaveLength(1);
  }, 15_000);
});
