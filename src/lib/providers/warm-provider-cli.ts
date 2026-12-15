import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { createHash } from "node:crypto";
import { createInterface } from "node:readline";
import type { ProviderId } from "./detect-installed-provider-clis";
import {
  ProviderReplyError,
  type ProviderCliStreamLine,
  type ProviderReplyEvent,
  type StreamedToolInputLine,
} from "./provider-reply-stream-types";
import { resolveCliLaunch } from "./resolve-cli-launch";

const STDERR_KEEP_CHARS = 2_000;
const DEFAULT_INACTIVITY_TIMEOUT_MS = 120_000;
const DEFAULT_KILL_GRACE_MS = 2_000;
const WARM_IDLE_TTL_MS = 10 * 60_000;
const MAX_WARM_WORKERS = 4;
/** Pause a busy CLI's output at this many lines. Only idle workers may drop old lines. */
const MAX_WAITING_LINES = 500;

/**
 * A short fingerprint of what a CLI worker was started with (its system prompt, or its whole flag list), for a
 * warm-worker key. A worker keeps the setup it started with, so a changed prompt (the learner turned a setting on or
 * off) or a changed flag must start a new worker rather than reuse the old one.
 */
export function fingerprintWarmWorkerSetup(setup: string | undefined): string {
  return setup ? createHash("sha256").update(setup).digest("hex").slice(0, 12) : "";
}

/** Joins a tool call's streamed input pieces into its input so far, as reply events. */
function createToolInputJoiner(): (line: StreamedToolInputLine) => ProviderReplyEvent | null {
  let tool: string | null = null;
  let json = "";
  return (line) => {
    if (line.kind === "tool-input-start") {
      tool = line.tool;
      json = "";
      return { type: "tool-input", tool, partialJson: "" };
    }
    if (line.kind === "tool-input-delta") {
      if (tool === null) return null;
      json += line.json;
      return { type: "tool-input", tool, partialJson: json };
    }
    tool = null;
    json = "";
    return { type: "tool-finished" };
  };
}

function isToolInputLine(line: ProviderCliStreamLine): line is StreamedToolInputLine {
  return line.kind === "tool-input-start" || line.kind === "tool-input-delta" || line.kind === "tool-finished";
}

export interface WarmCliWorker {
  readonly providerId: ProviderId;
  readonly slotKey: string;
  readonly child: ChildProcessWithoutNullStreams;
  readonly sendToStdin: (text: string) => void;
  sessionId: string | null;
  /**
   * A conversation the CLI opened ahead of time and nobody has used yet (Codex can hold several in one process). The
   * next turn that starts a new conversation takes it, instead of a fresh process that connects to the provider first.
   */
  spareSessionId: string | null;
  /** The spare was asked for and its id has not arrived yet. */
  spareRequested: boolean;
  /** The last JSON-RPC request id sent; a new turn sends the next one. */
  lastRequestId: number;
  busy: boolean;
  dead: boolean;
  stderr: string;
  readonly exited: Promise<{ code: number | null; spawnError?: NodeJS.ErrnoException }>;
  nextLine: () => Promise<string | null>;
  /**
   * Hands each line the CLI wrote while no turn was reading to `take`, and keeps the ones it does not take for the next
   * turn, in order.
   */
  takeWaitingLines: (take: (line: string) => boolean) => void;
  markIdle: () => void;
  destroy: () => void;
  idleTimer: ReturnType<typeof setTimeout> | null;
}

export interface WarmCliTurnSpec {
  providerId: ProviderId;
  providerName: string;
  logPrefix: string;
  command: string;
  args: string[];
  /**
   * Arguments looked up only when a new CLI has to start (a reused one already has its own), added after `args`:
   * e.g. Codex asks for the user's MCP servers to turn off, which costs a process start.
   */
  argsForNewCli?: () => Promise<string[]>;
  /** Extra environment for the CLI, on top of the app's own. */
  env?: Record<string, string>;
  /** Cache key matching identical command + model + workingDirectory. Unused when `oneShot`. */
  key: string;
  /**
   * One process for this turn only, never pooled or reused: stdin closes after `initialStdin`, and the turn reads until
   * the CLI exits by itself (Gemini CLI answers one prompt and exits; killing it early could cut off its session save).
   */
  oneShot?: boolean;
  workingDirectory?: string;
  sessionId?: string;
  initialStdin: string;
  reuseStdin: (worker: WarmCliWorker) => string;
  parseLine: (line: string) => ProviderCliStreamLine | null;
  /** Sees every line first; returning true means the line is not this turn's (e.g. about another conversation) and is skipped. */
  onRawLine?: (line: string, worker: WarmCliWorker, abortTurn: () => void) => boolean | void;
  /**
   * Sees the lines an idle CLI wrote before a turn decides whether to reuse it; returning true takes the line. Codex's
   * spare conversation usually opens after the turn that asked for it ended, so its id waits here until read.
   */
  onWaitingLine?: (line: string, worker: WarmCliWorker) => boolean;
  signal?: AbortSignal;
  logContext?: Record<string, unknown>;
  inactivityTimeoutMs?: number;
  /**
   * Recognises the model's own output (not the CLI's start-up or status lines). When given, a turn with no model output
   * after `firstResponseTimeoutMs` is retried once on a fresh CLI: nothing has run yet, so the retry cannot repeat a tool call.
   */
  isModelResponse?: (line: string) => boolean;
  firstResponseTimeoutMs?: number;
}

const DEFAULT_FIRST_RESPONSE_TIMEOUT_MS = 30_000;

/** The model never started answering: the request stalled at the provider. */
class ModelNeverRespondedError extends ProviderReplyError {}

const GLOBAL_POOL_KEY = "__synapseLocalWarmCliLruPool__";
const GLOBAL_EXIT_KEY = "__synapseLocalWarmCliExitHook__";
const GLOBAL_LIVE_KEY = "__synapseLocalWarmCliLiveWorkers__";

/** Every CLI still running, pooled or not: one-shot and overflow turns never take a pool slot but must die with the app. */
function liveWorkers(): Set<WarmCliWorker> {
  const g = globalThis as Record<string, unknown>;
  let live = g[GLOBAL_LIVE_KEY] as Set<WarmCliWorker> | undefined;
  if (!live) {
    live = new Set();
    g[GLOBAL_LIVE_KEY] = live;
  }
  return live;
}

function getWarmPool(): Map<string, WarmCliWorker> {
  const g = globalThis as Record<string, unknown>;
  let pool = g[GLOBAL_POOL_KEY] as Map<string, WarmCliWorker> | undefined;
  if (!pool) {
    pool = new Map();
    g[GLOBAL_POOL_KEY] = pool;
  }
  if (!g[GLOBAL_EXIT_KEY]) {
    g[GLOBAL_EXIT_KEY] = true;
    process.once("exit", () => disposeWarmProviderClis());
  }
  return pool;
}

function terminateChild(child: ChildProcessWithoutNullStreams, tag: string): void {
  if (child.exitCode !== null || child.signalCode !== null) return;
  child.kill("SIGTERM");
  const timer = setTimeout(() => {
    if (child.exitCode === null && child.signalCode === null) {
      console.warn(`${tag} warm CLI did not exit after SIGTERM, sending SIGKILL`);
      child.kill("SIGKILL");
    }
  }, DEFAULT_KILL_GRACE_MS);
  timer.unref?.();
}

function evictOverflow(pool: Map<string, WarmCliWorker>): void {
  for (const [slotKey, candidate] of pool.entries()) {
    if (pool.size <= MAX_WARM_WORKERS) break;
    if (candidate.busy) continue;
    pool.delete(slotKey);
    candidate.destroy();
  }
}

/** Terminates and clears warm CLI processes (all providers, or one specific provider). */
export function disposeWarmProviderClis(providerId?: ProviderId): void {
  const pool = getWarmPool();
  for (const [slotKey, worker] of [...pool.entries()]) {
    if (providerId && worker.providerId !== providerId) continue;
    pool.delete(slotKey);
    worker.destroy();
  }
  for (const worker of [...liveWorkers()]) {
    if (providerId && worker.providerId !== providerId) continue;
    liveWorkers().delete(worker);
    worker.destroy();
  }
}

/**
 * The app's environment plus `extra`, without the launch token: the CLI runs what the model asks, and the token would
 * let that drive this app's API (phase 10 review).
 */
function cliEnvironment(extra: Record<string, string> | undefined): NodeJS.ProcessEnv {
  const env = { ...process.env, ...extra };
  delete env.SYNAPSE_LAUNCH_TOKEN;
  return env;
}

function spawnWarmWorker(
  spec: WarmCliTurnSpec,
  slotKey: string,
  pool: Map<string, WarmCliWorker>,
): WarmCliWorker {
  const tag = `[${spec.logPrefix}]`;
  const launch = resolveCliLaunch(spec.command, spec.args);
  const child = spawn(launch.file, launch.args, {
    stdio: ["pipe", "pipe", "pipe"],
    cwd: spec.workingDirectory,
    env: cliEnvironment(spec.env),
  });

  const lineBuffer: Array<string | null> = [];
  const lineWaiters: Array<(line: string | null) => void> = [];
  let droppedLines = 0;
  const trimIdleLines = () => {
    if (lineBuffer.length <= MAX_WAITING_LINES) return;
    lineBuffer.splice(0, lineBuffer.length - MAX_WAITING_LINES);
    if (droppedLines++ === 0) console.warn(`${tag} idle CLI keeps writing; dropping its oldest waiting lines`, { max: MAX_WAITING_LINES });
  };
  const pushLine = (line: string | null) => {
    const waiter = lineWaiters.shift();
    if (waiter) return waiter(line);
    lineBuffer.push(line);
    if (!worker.busy) trimIdleLines();
    else if (lineBuffer.length >= MAX_WAITING_LINES && !child.stdout.isPaused()) child.stdout.pause();
  };

  let exitedResolved = false;
  let settleExited!: (result: { code: number | null; spawnError?: NodeJS.ErrnoException }) => void;
  const exited = new Promise<{ code: number | null; spawnError?: NodeJS.ErrnoException }>((resolve) => {
    settleExited = resolve;
  });

  const finishClose = (result: { code: number | null; spawnError?: NodeJS.ErrnoException }) => {
    worker.dead = true;
    if (worker.idleTimer) {
      clearTimeout(worker.idleTimer);
      worker.idleTimer = null;
    }
    if (pool.get(slotKey) === worker) pool.delete(slotKey);
    liveWorkers().delete(worker);
    if (!exitedResolved) {
      exitedResolved = true;
      settleExited(result);
    }
    pushLine(null);
  };

  child.once("error", (spawnError) => finishClose({ code: null, spawnError }));
  child.once("close", (code) => finishClose({ code }));

  const rl = createInterface({ input: child.stdout, crlfDelay: Infinity });
  rl.on("line", (line) => pushLine(line));
  rl.once("close", () => pushLine(null));

  let destroyed = false;
  const worker: WarmCliWorker = {
    providerId: spec.providerId,
    slotKey,
    child,
    sendToStdin: (text) => {
      if (!child.stdin.writableEnded && !worker.dead) child.stdin.write(text);
    },
    sessionId: spec.sessionId ?? null,
    spareSessionId: null,
    spareRequested: false,
    // The first turn's handshake uses ids 1-3 (initialize, thread, turn/start).
    lastRequestId: 3,
    busy: true,
    dead: false,
    stderr: "",
    exited,
    nextLine: () => {
      if (lineBuffer.length <= MAX_WAITING_LINES / 2 && child.stdout.isPaused() && !worker.dead) child.stdout.resume();
      if (lineBuffer.length > 0) return Promise.resolve(lineBuffer.shift() ?? null);
      if (worker.dead) return Promise.resolve(null);
      return new Promise((resolve) => lineWaiters.push(resolve));
    },
    takeWaitingLines: (take) => {
      const kept = lineBuffer.filter((line) => line === null || !take(line));
      lineBuffer.splice(0, lineBuffer.length, ...kept);
    },
    markIdle: () => {
      worker.busy = false;
      // readline can deliver the rest of a chunk even after stdout pauses at the limit.
      trimIdleLines();
      child.stdout.resume();
    },
    destroy: () => {
      if (destroyed) return;
      destroyed = true;
      if (worker.idleTimer) {
        clearTimeout(worker.idleTimer);
        worker.idleTimer = null;
      }
      worker.dead = true;
      rl.close();
      // Descendants can keep the pipes open even after the CLI exits.
      child.stdout.destroy();
      child.stderr.destroy();
      if (!child.stdin.writableEnded) child.stdin.end();
      terminateChild(child, tag);
    },
    idleTimer: null,
  };

  child.stderr.on("data", (chunk) => {
    worker.stderr = (worker.stderr + chunk).slice(-STDERR_KEEP_CHARS);
  });
  liveWorkers().add(worker);
  child.stdin.on("error", (error) => {
    console.warn(`${tag} could not write prompt to warm CLI`, { error: error.message });
  });

  return worker;
}

/**
 * Streams one conversation turn through a bounded LRU pool of warm CLI workers (max 4 across
 * providers/models), deduplicated per provider+command+model+workdir so closing Voice Mode,
 * switching models and returning, or refreshing the page reuses the warm process.
 */
export async function* runWarmProviderCliTurn(spec: WarmCliTurnSpec): AsyncGenerator<ProviderReplyEvent> {
  try {
    yield* runWarmProviderCliTurnOnce(spec);
  } catch (error) {
    if (!(error instanceof ModelNeverRespondedError)) throw error;
    console.warn(`[${spec.logPrefix}] model never started answering, retrying once on a fresh CLI`, { command: spec.command, ...spec.logContext });
    yield* runWarmProviderCliTurnOnce({ ...spec, isModelResponse: undefined });
  }
}

async function* runWarmProviderCliTurnOnce(spec: WarmCliTurnSpec): AsyncGenerator<ProviderReplyEvent> {
  if (spec.signal?.aborted) throw new ProviderReplyError("Reply cancelled before it started");

  const pool = getWarmPool();
  const slotKey = `${spec.providerId}\0${spec.key}`;
  const tag = `[${spec.logPrefix}]`;
  const inactivityTimeoutMs = spec.inactivityTimeoutMs ?? DEFAULT_INACTIVITY_TIMEOUT_MS;
  const startedAt = Date.now();
  const log = { command: spec.command, ...spec.logContext };

  const findReusable = () => {
    const found = spec.oneShot ? undefined : pool.get(slotKey);
    const idle = found !== undefined && !found.dead && !found.busy;
    if (idle && spec.onWaitingLine) found.takeWaitingLines((line) => spec.onWaitingLine!(line, found));
    // A new conversation takes the spare the CLI opened ahead, if it has one.
    const spare = idle && spec.sessionId === undefined && found.spareSessionId !== null;
    const canReuse = idle && (spare || (spec.sessionId !== undefined && found.sessionId === spec.sessionId));
    return { found, takesSpare: spare, canReuse, reuse: canReuse ? found : undefined };
  };
  let reusable = findReusable();
  let lateArgs: string[] = [];
  if (!reusable.canReuse && spec.argsForNewCli) {
    try {
      lateArgs = await spec.argsForNewCli();
    } catch (error) {
      if (!spec.signal?.aborted) throw error;
    }
    if (spec.signal?.aborted) throw new ProviderReplyError("Reply cancelled before it started");
    // Another turn may have started or freed a CLI for this slot meanwhile; decide on the pool as it is now.
    reusable = findReusable();
  }
  const { found: existing, takesSpare, canReuse, reuse } = reusable;

  let worker: WarmCliWorker;
  let ownsPoolSlot = true;
  if (reuse) {
    worker = reuse;
    // Refresh LRU order.
    pool.delete(slotKey);
    pool.set(slotKey, worker);
    if (worker.idleTimer) {
      clearTimeout(worker.idleTimer);
      worker.idleTimer = null;
    }
    worker.busy = true;
    if (takesSpare) {
      worker.sessionId = worker.spareSessionId;
      worker.spareSessionId = null;
    }
    console.info(`${tag} reused warm CLI`, { ...log, sessionId: worker.sessionId, ...(takesSpare ? { spare: true } : {}) });
    worker.sendToStdin(spec.reuseStdin(worker));
  } else {
    if (existing && !existing.busy) {
      pool.delete(slotKey);
      existing.destroy();
    } else if (existing?.busy || spec.oneShot) {
      ownsPoolSlot = false;
    }
    worker = spawnWarmWorker(lateArgs.length ? { ...spec, args: [...spec.args, ...lateArgs] } : spec, slotKey, pool);
    if (ownsPoolSlot) {
      pool.set(slotKey, worker);
      evictOverflow(pool);
    }
    console.info(`${tag} started`, { ...log, workingDirectory: spec.workingDirectory, warm: ownsPoolSlot });
    worker.sendToStdin(spec.initialStdin);
    if (spec.oneShot) worker.child.stdin.end();
  }

  let timedOut = false;
  let turnFailed = false;
  let turnDone = false;
  let inactivityTimer: ReturnType<typeof setTimeout> | null = null;

  const killTurnWorker = () => {
    if (pool.get(slotKey) === worker) pool.delete(slotKey);
    worker.destroy();
  };

  const resetInactivityTimer = () => {
    if (inactivityTimer) clearTimeout(inactivityTimer);
    if (!Number.isFinite(inactivityTimeoutMs) || inactivityTimeoutMs <= 0) return;
    inactivityTimer = setTimeout(() => {
      timedOut = true;
      console.error(`${tag} warm CLI stopped responding`, { ...log, inactivityTimeoutMs });
      killTurnWorker();
    }, inactivityTimeoutMs);
    inactivityTimer.unref?.();
  };
  let responded = !spec.isModelResponse;
  let neverResponded = false;
  const firstResponseTimeoutMs = spec.firstResponseTimeoutMs ?? DEFAULT_FIRST_RESPONSE_TIMEOUT_MS;
  const firstResponseTimer = responded ? null : setTimeout(() => {
    neverResponded = true;
    console.warn(`${tag} no model output yet, stopping this CLI`, { ...log, firstResponseTimeoutMs });
    killTurnWorker();
  }, firstResponseTimeoutMs);
  firstResponseTimer?.unref?.();

  const onAbort = () => killTurnWorker();
  spec.signal?.addEventListener("abort", onAbort, { once: true });

  let firstTextAt: number | null = null;
  const joinToolInput = createToolInputJoiner();
  let replyChars = 0;

  try {
    let finished: Extract<ProviderCliStreamLine, { kind: "finished" }> | null = null;
    for (;;) {
      // Measure time waiting for the provider, excluding time a slow caller spends consuming a yield.
      resetInactivityTimer();
      const line = await worker.nextLine();
      if (line === null) break;
      if (inactivityTimer) clearTimeout(inactivityTimer);
      if (spec.signal?.aborted) throw new ProviderReplyError("Reply cancelled");
      if (!responded && spec.isModelResponse!(line)) {
        responded = true;
        clearTimeout(firstResponseTimer!);
      }

      if (spec.onRawLine) {
        try {
          if (spec.onRawLine(line, worker, killTurnWorker) === true) continue;
        } catch (error) {
          console.warn(`${tag} skipped unreadable stream line`, { ...log, error: (error as Error).message });
          continue;
        }
      }

      let parsed: ProviderCliStreamLine | null;
      try {
        parsed = spec.parseLine(line);
      } catch (error) {
        console.warn(`${tag} skipped unreadable stream line`, { ...log, error: (error as Error).message });
        continue;
      }
      if (!parsed) continue;

      if (parsed.kind === "session-started") {
        worker.sessionId = parsed.sessionId;
      } else if (parsed.kind === "finished") {
        finished = parsed;
        if (parsed.sessionId) worker.sessionId = parsed.sessionId;
        // A one-shot CLI is left to finish and exit by itself; the inactivity timer still guards a hang.
        if (!spec.oneShot) break;
      } else if (isToolInputLine(parsed)) {
        const event = joinToolInput(parsed);
        if (event) yield event;
      } else {
        if (firstTextAt === null) {
          firstTextAt = Date.now();
          console.info(`${tag} first text`, { ...log, timeToFirstTextMs: firstTextAt - startedAt, reused: canReuse });
        }
        replyChars += parsed.text.length;
        yield { type: "text-delta", text: parsed.text };
      }
    }

    if (spec.signal?.aborted) throw new ProviderReplyError("Reply cancelled");
    if (spec.oneShot && finished) await worker.exited;
    if (!finished) {
      const { code, spawnError } = await worker.exited;
      turnFailed = true;
      if (spawnError) {
        const message =
          spawnError.code === "ENOENT"
            ? `${spec.providerName} was not found (command \`${spec.command}\`). Install it, or set the command you use to start it.`
            : `Could not start ${spec.providerName}: ${spawnError.message}`;
        console.error(`${tag} could not start CLI`, { ...log, error: spawnError.message });
        throw new ProviderReplyError(message, { cause: spawnError });
      }
      if (spec.signal?.aborted) throw new ProviderReplyError("Reply cancelled");
      if (neverResponded) {
        throw new ModelNeverRespondedError(`${spec.providerName} did not start answering within ${Math.round(firstResponseTimeoutMs / 1000)}s`);
      }
      if (timedOut) {
        throw new ProviderReplyError(`${spec.providerName} stopped responding (no output for ${Math.round(inactivityTimeoutMs / 1000)}s)`);
      }
      console.error(`${tag} CLI ended without a result`, { ...log, exitCode: code, stderr: worker.stderr });
      throw new ProviderReplyError(
        `${spec.providerName} stopped unexpectedly (exit code ${code})${worker.stderr ? `: ${worker.stderr.trim()}` : ""}`,
      );
    }

    if (spec.signal?.aborted) {
      turnFailed = true;
      throw new ProviderReplyError("Reply cancelled");
    }
    if (finished.isError) {
      turnFailed = true;
      console.error(`${tag} provider returned an error`, { ...log, error: finished.resultText });
      throw new ProviderReplyError(finished.resultText || `${spec.providerName} reported an error without a message`);
    }

    turnDone = true;
    if (inactivityTimer) clearTimeout(inactivityTimer);
    const durationMs = Date.now() - startedAt;
    console.info(`${tag} done`, { ...log, durationMs, replyChars, sessionId: worker.sessionId, reused: canReuse });
    yield { type: "done", sessionId: worker.sessionId, durationMs };
  } finally {
    if (inactivityTimer) clearTimeout(inactivityTimer);
    if (firstResponseTimer) clearTimeout(firstResponseTimer);
    spec.signal?.removeEventListener("abort", onAbort);
    if (!turnDone || turnFailed || spec.signal?.aborted || worker.dead || !ownsPoolSlot) {
      killTurnWorker();
    } else {
      worker.markIdle();
      // Busy CLIs could not be evicted when the pool went over its cap; trim it now that this one is free.
      evictOverflow(pool);
    }
    if (!worker.dead && !worker.busy) {
      worker.idleTimer = setTimeout(() => {
        if (pool.get(slotKey) === worker && !worker.busy) {
          pool.delete(slotKey);
          worker.destroy();
        }
      }, WARM_IDLE_TTL_MS);
      worker.idleTimer.unref?.();
    }
  }
}
