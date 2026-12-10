import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { ProviderReplyError, type ProviderReplyEvent } from "./provider-reply-stream-types";

/** What a provider's line parser reports; every adapter maps its CLI's own events to these. */
export type ProviderCliStreamLine =
  | { kind: "session-started"; sessionId: string }
  | { kind: "text-delta"; text: string }
  | StreamedToolInputLine
  | { kind: "finished"; sessionId: string | null; isError: boolean; resultText: string; durationMs: number };

/** A tool call's input as it streams in, then the moment its result goes back (decision 20; Claude Code only). */
export type StreamedToolInputLine =
  | { kind: "tool-input-start"; tool: string }
  | { kind: "tool-input-delta"; json: string }
  | { kind: "tool-finished" };

/** Joins a tool call's streamed input pieces into its input so far, as reply events. */
export function createToolInputJoiner(): (line: StreamedToolInputLine) => ProviderReplyEvent | null {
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

export function isToolInputLine(line: ProviderCliStreamLine): line is StreamedToolInputLine {
  return line.kind === "tool-input-start" || line.kind === "tool-input-delta" || line.kind === "tool-finished";
}

export interface StreamingProviderCliRun {
  providerName: string;
  /** Log prefix, e.g. "ClaudeCodeReply". */
  logPrefix: string;
  command: string;
  args: string[];
  /** Written to the CLI's stdin, then stdin is closed. User text goes here, never into args. */
  stdinText: string;
  /** Where the CLI runs: an empty folder, so it never picks up a project's files or instructions. */
  workingDirectory?: string;
  /** Extra environment for the CLI, on top of ours. */
  env?: Record<string, string>;
  sessionId?: string;
  signal?: AbortSignal;
  parseLine: (line: string) => ProviderCliStreamLine | null;
  /** Extra log context (model, resumed...). Never the prompt text. */
  logContext?: Record<string, unknown>;
  /** Fail if the CLI prints nothing to stdout or stderr for this long (default 120s). */
  inactivityTimeoutMs?: number;
  /** Wait this long after SIGTERM before sending SIGKILL (default 2s). */
  killGraceMs?: number;
  /** Optional interactive hook: keeps stdin open after `stdinText` and runs for every stdout line. */
  onRawLine?: (line: string, sendToStdin: (text: string) => void, closeStdin: () => void) => void;
}

const STDERR_KEEP_CHARS = 2_000;
const DEFAULT_INACTIVITY_TIMEOUT_MS = 120_000;
const DEFAULT_KILL_GRACE_MS = 2_000;

function terminateChildProcess(
  child: ReturnType<typeof spawn>,
  tag: string,
  log: Record<string, unknown>,
  killGraceMs: number,
): () => void {
  if (child.exitCode !== null || child.signalCode !== null) return () => {};
  child.kill("SIGTERM");
  const timer = setTimeout(() => {
    if (child.exitCode === null && child.signalCode === null) {
      console.warn(`${tag} CLI did not exit after SIGTERM, sending SIGKILL`, log);
      child.kill("SIGKILL");
    }
  }, killGraceMs);
  timer.unref?.();
  return () => clearTimeout(timer);
}

/** Starts a provider CLI, yields its text deltas, then done. Throws ProviderReplyError on any failure. */
export async function* runStreamingProviderCli(run: StreamingProviderCliRun): AsyncGenerator<ProviderReplyEvent> {
  const {
    providerName,
    logPrefix,
    command,
    signal,
    inactivityTimeoutMs = DEFAULT_INACTIVITY_TIMEOUT_MS,
    killGraceMs = DEFAULT_KILL_GRACE_MS,
  } = run;
  const tag = `[${logPrefix}]`;
  const startedAt = Date.now();
  const log = { command, ...run.logContext };
  if (signal?.aborted) throw new ProviderReplyError("Reply cancelled before it started");

  // No shell, and user text goes in on stdin, so it can never become a command or a flag.
  const child = spawn(command, run.args, {
    stdio: ["pipe", "pipe", "pipe"],
    cwd: run.workingDirectory,
    ...(run.env ? { env: { ...process.env, ...run.env } } : {}),
  });
  console.info(`${tag} started`, { ...log, workingDirectory: run.workingDirectory, stdinChars: run.stdinText.length });

  let terminating = false;
  let cancelKillTimer = () => {};
  const stopChild = () => {
    if (terminating) return;
    terminating = true;
    cancelKillTimer = terminateChildProcess(child, tag, log, killGraceMs);
  };
  const exited = new Promise<{ code: number | null; spawnError?: NodeJS.ErrnoException }>((resolve) => {
    child.once("error", (spawnError) => resolve({ code: null, spawnError }));
    child.once("close", (code) => resolve({ code }));
  }).finally(() => cancelKillTimer());

  let timedOut = false;
  let inactivityTimer: ReturnType<typeof setTimeout> | null = null;
  const resetInactivityTimer = () => {
    if (inactivityTimer) clearTimeout(inactivityTimer);
    if (!Number.isFinite(inactivityTimeoutMs) || inactivityTimeoutMs <= 0) return;
    inactivityTimer = setTimeout(() => {
      timedOut = true;
      console.error(`${tag} CLI stopped responding`, { ...log, inactivityTimeoutMs });
      stopChild();
    }, inactivityTimeoutMs);
    inactivityTimer.unref?.();
  };
  resetInactivityTimer();

  let stderr = "";
  child.stdout.on("data", resetInactivityTimer);
  child.stderr.on("data", (chunk) => {
    resetInactivityTimer();
    stderr = (stderr + chunk).slice(-STDERR_KEEP_CHARS);
  });
  child.stdin.on("error", (error) => console.warn(`${tag} could not write prompt to CLI`, { ...log, error: error.message }));
  const sendToStdin = (text: string) => {
    if (!child.stdin.writableEnded) child.stdin.write(text);
  };
  const closeStdin = () => {
    if (!child.stdin.writableEnded) child.stdin.end();
  };
  if (run.onRawLine) child.stdin.write(run.stdinText);
  else child.stdin.end(run.stdinText);

  signal?.addEventListener("abort", stopChild, { once: true });

  let finished: Extract<ProviderCliStreamLine, { kind: "finished" }> | null = null;
  let sessionId: string | null = run.sessionId ?? null;
  let firstTextAt: number | null = null;
  const joinToolInput = createToolInputJoiner();
  let replyChars = 0;

  try {
    for await (const line of createInterface({ input: child.stdout, crlfDelay: Infinity })) {
      if (run.onRawLine) {
        try {
          run.onRawLine(line, sendToStdin, closeStdin);
        } catch (error) {
          console.warn(`${tag} skipped unreadable stream line`, { ...log, error: (error as Error).message });
          continue;
        }
      }
      let parsed;
      try {
        parsed = run.parseLine(line);
      } catch (error) {
        console.warn(`${tag} skipped unreadable stream line`, { ...log, error: (error as Error).message });
        continue;
      }
      if (!parsed) continue;
      if (parsed.kind === "session-started") sessionId = parsed.sessionId;
      else if (parsed.kind === "finished") finished = parsed;
      else if (isToolInputLine(parsed)) {
        const event = joinToolInput(parsed);
        if (event) yield event;
      } else {
        if (firstTextAt === null) {
          firstTextAt = Date.now();
          console.info(`${tag} first text`, { ...log, timeToFirstTextMs: firstTextAt - startedAt });
        }
        replyChars += parsed.text.length;
        yield { type: "text-delta", text: parsed.text };
      }
    }

    const { code, spawnError } = await exited;
    if (spawnError) {
      const message = spawnError.code === "ENOENT"
        ? `${providerName} was not found (command \`${command}\`). Install it, or set the command you use to start it.`
        : `Could not start ${providerName}: ${spawnError.message}`;
      console.error(`${tag} could not start CLI`, { ...log, error: spawnError.message });
      throw new ProviderReplyError(message, { cause: spawnError });
    }
    if (signal?.aborted) throw new ProviderReplyError("Reply cancelled");
    if (timedOut) {
      throw new ProviderReplyError(`${providerName} stopped responding (no output for ${Math.round(inactivityTimeoutMs / 1000)}s)`);
    }
    if (finished?.isError) {
      console.error(`${tag} provider returned an error`, { ...log, exitCode: code, error: finished.resultText });
      throw new ProviderReplyError(finished.resultText || `${providerName} reported an error without a message`);
    }
    if (!finished) {
      console.error(`${tag} CLI ended without a result`, { ...log, exitCode: code, stderr });
      throw new ProviderReplyError(`${providerName} stopped unexpectedly (exit code ${code})${stderr ? `: ${stderr.trim()}` : ""}`);
    }

    const durationMs = Date.now() - startedAt;
    console.info(`${tag} done`, { ...log, durationMs, replyChars, sessionId: finished.sessionId ?? sessionId });
    yield { type: "done", sessionId: finished.sessionId ?? sessionId, durationMs };
  } finally {
    if (inactivityTimer) clearTimeout(inactivityTimer);
    signal?.removeEventListener("abort", stopChild);
    // Consumer stopped early (user cancelled, browser disconnected): do not leave the CLI running.
    if (child.exitCode === null && child.signalCode === null) stopChild();
  }
}
