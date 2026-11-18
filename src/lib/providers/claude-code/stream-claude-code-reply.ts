import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { ProviderReplyError, type ProviderReplyEvent, type ProviderReplyRequest } from "../provider-reply-stream-types";
import { parseClaudeCodeStreamLine } from "./parse-claude-code-stream-line";

const STDERR_KEEP_CHARS = 2_000;

export function buildClaudeCodeArgs(request: Omit<ProviderReplyRequest, "prompt" | "signal" | "command">): string[] {
  return [
    "--print",
    "--output-format", "stream-json",
    "--verbose", // required by stream-json in print mode
    "--include-partial-messages",
    "--model", request.model,
    "--tools", "", // phase 1: talk only; the workspace tools arrive in phase 3
    "--strict-mcp-config",
    "--setting-sources", "", // ignore the user's own hooks, CLAUDE.md and settings
    ...(request.sessionId ? ["--resume", request.sessionId] : []),
    ...(request.systemPrompt ? ["--system-prompt", request.systemPrompt] : []),
  ];
}

/** Streams a reply from the signed-in Claude Code CLI. Throws ProviderReplyError on any failure. */
export async function* streamClaudeCodeReply(request: ProviderReplyRequest): AsyncGenerator<ProviderReplyEvent> {
  const { prompt, signal, command = "claude" } = request;
  const startedAt = Date.now();
  const log = { provider: "claude-code", command, model: request.model, resumed: Boolean(request.sessionId) };
  if (signal?.aborted) throw new ProviderReplyError("Reply cancelled before it started");

  // No shell, and the prompt goes in on stdin, so its text can never become a command or a flag.
  const child = spawn(command, buildClaudeCodeArgs(request), { stdio: ["pipe", "pipe", "pipe"] });
  console.info("[ClaudeCodeReply] started", { ...log, promptChars: prompt.length });

  const exited = new Promise<{ code: number | null; spawnError?: NodeJS.ErrnoException }>((resolve) => {
    child.once("error", (spawnError) => resolve({ code: null, spawnError }));
    child.once("close", (code) => resolve({ code }));
  });
  let stderr = "";
  child.stderr.on("data", (chunk) => {
    stderr = (stderr + chunk).slice(-STDERR_KEEP_CHARS);
  });
  child.stdin.on("error", (error) => console.warn("[ClaudeCodeReply] could not write prompt to CLI", { ...log, error: error.message }));
  child.stdin.end(prompt);

  const stop = () => child.kill("SIGTERM");
  signal?.addEventListener("abort", stop, { once: true });

  let finished: { sessionId: string | null; isError: boolean; resultText: string; durationMs: number } | null = null;
  let sessionId: string | null = request.sessionId ?? null;
  let firstTextAt: number | null = null;
  let replyChars = 0;

  try {
    for await (const line of createInterface({ input: child.stdout, crlfDelay: Infinity })) {
      let parsed;
      try {
        parsed = parseClaudeCodeStreamLine(line);
      } catch (error) {
        console.warn("[ClaudeCodeReply] skipped unreadable stream line", { ...log, error: (error as Error).message });
        continue;
      }
      if (!parsed) continue;
      if (parsed.kind === "session-started") sessionId = parsed.sessionId;
      else if (parsed.kind === "finished") finished = parsed;
      else {
        if (firstTextAt === null) {
          firstTextAt = Date.now();
          console.info("[ClaudeCodeReply] first text", { ...log, timeToFirstTextMs: firstTextAt - startedAt });
        }
        replyChars += parsed.text.length;
        yield { type: "text-delta", text: parsed.text };
      }
    }

    const { code, spawnError } = await exited;
    if (spawnError) {
      const message = spawnError.code === "ENOENT"
        ? `Claude Code was not found (command \`${command}\`). Install it, or set the command you use to start it.`
        : `Could not start Claude Code: ${spawnError.message}`;
      console.error("[ClaudeCodeReply] could not start CLI", { ...log, error: spawnError.message });
      throw new ProviderReplyError(message, { cause: spawnError });
    }
    if (signal?.aborted) throw new ProviderReplyError("Reply cancelled");
    if (finished?.isError) {
      console.error("[ClaudeCodeReply] provider returned an error", { ...log, exitCode: code, error: finished.resultText });
      throw new ProviderReplyError(finished.resultText || "Claude Code reported an error without a message");
    }
    if (!finished) {
      console.error("[ClaudeCodeReply] CLI ended without a result", { ...log, exitCode: code, stderr });
      throw new ProviderReplyError(`Claude Code stopped unexpectedly (exit code ${code})${stderr ? `: ${stderr.trim()}` : ""}`);
    }

    const durationMs = Date.now() - startedAt;
    console.info("[ClaudeCodeReply] done", { ...log, durationMs, replyChars, sessionId: finished.sessionId ?? sessionId });
    yield { type: "done", sessionId: finished.sessionId ?? sessionId, durationMs };
  } finally {
    signal?.removeEventListener("abort", stop);
    // Consumer stopped early (user cancelled, browser disconnected): do not leave the CLI running.
    if (child.exitCode === null && child.signalCode === null) child.kill("SIGTERM");
  }
}
