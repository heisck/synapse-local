import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { ProviderReplyError, type ProviderReplyEvent } from "./provider-reply-stream-types";

/** What a provider's line parser reports; every adapter maps its CLI's own events to these. */
export type ProviderCliStreamLine =
  | { kind: "session-started"; sessionId: string }
  | { kind: "text-delta"; text: string }
  | { kind: "finished"; sessionId: string | null; isError: boolean; resultText: string; durationMs: number };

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
  sessionId?: string;
  signal?: AbortSignal;
  parseLine: (line: string) => ProviderCliStreamLine | null;
  /** Extra log context (model, resumed...). Never the prompt text. */
  logContext?: Record<string, unknown>;
}

const STDERR_KEEP_CHARS = 2_000;

/** Starts a provider CLI, yields its text deltas, then done. Throws ProviderReplyError on any failure. */
export async function* runStreamingProviderCli(run: StreamingProviderCliRun): AsyncGenerator<ProviderReplyEvent> {
  const { providerName, logPrefix, command, signal } = run;
  const tag = `[${logPrefix}]`;
  const startedAt = Date.now();
  const log = { command, ...run.logContext };
  if (signal?.aborted) throw new ProviderReplyError("Reply cancelled before it started");

  // No shell, and user text goes in on stdin, so it can never become a command or a flag.
  const child = spawn(command, run.args, { stdio: ["pipe", "pipe", "pipe"], cwd: run.workingDirectory });
  console.info(`${tag} started`, { ...log, workingDirectory: run.workingDirectory, stdinChars: run.stdinText.length });

  const exited = new Promise<{ code: number | null; spawnError?: NodeJS.ErrnoException }>((resolve) => {
    child.once("error", (spawnError) => resolve({ code: null, spawnError }));
    child.once("close", (code) => resolve({ code }));
  });
  let stderr = "";
  child.stderr.on("data", (chunk) => {
    stderr = (stderr + chunk).slice(-STDERR_KEEP_CHARS);
  });
  child.stdin.on("error", (error) => console.warn(`${tag} could not write prompt to CLI`, { ...log, error: error.message }));
  child.stdin.end(run.stdinText);

  const stop = () => child.kill("SIGTERM");
  signal?.addEventListener("abort", stop, { once: true });

  let finished: Extract<ProviderCliStreamLine, { kind: "finished" }> | null = null;
  let sessionId: string | null = run.sessionId ?? null;
  let firstTextAt: number | null = null;
  let replyChars = 0;

  try {
    for await (const line of createInterface({ input: child.stdout, crlfDelay: Infinity })) {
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
      else {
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
    signal?.removeEventListener("abort", stop);
    // Consumer stopped early (user cancelled, browser disconnected): do not leave the CLI running.
    if (child.exitCode === null && child.signalCode === null) child.kill("SIGTERM");
  }
}
