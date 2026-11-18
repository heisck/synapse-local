import type { ProviderReplyEvent, ProviderReplyRequest } from "../provider-reply-stream-types";
import { runStreamingProviderCli } from "../run-streaming-provider-cli";
import { parseCodexStreamLine } from "./parse-codex-stream-line";

/**
 * Read-only sandbox: Codex cannot write files or reach the network, whatever the user's own config says
 * (`--ignore-user-config`; login still comes from the user's CODEX_HOME). Checked 2026-11-18: asked to
 * `echo hi > proof.txt`, it replied the workspace is read-only and no file appeared.
 */
export function buildCodexArgs(request: Pick<ProviderReplyRequest, "model" | "sessionId">): string[] {
  const lockedDown = [
    "--json",
    "--skip-git-repo-check",
    "--ignore-user-config",
    "--ignore-rules",
    "-c", 'sandbox_mode="read-only"', // `exec resume` has no --sandbox flag; config works for both
    "--disable", "browser_use",
    "--disable", "in_app_browser",
    "--disable", "shell_tool",
    "--disable", "unified_exec",
    "--model", request.model,
  ];
  // The trailing "-" makes Codex read the prompt from stdin.
  return request.sessionId ? ["exec", "resume", ...lockedDown, request.sessionId, "-"] : ["exec", ...lockedDown, "-"];
}

export function buildCodexStdinText(request: Pick<ProviderReplyRequest, "prompt" | "systemPrompt" | "sessionId">): string {
  // shortcut: codex exec has no system-prompt flag, so it leads the first message; upgrade if one appears.
  return request.systemPrompt && !request.sessionId ? `${request.systemPrompt}\n\n${request.prompt}` : request.prompt;
}

/** Streams a reply from the signed-in Codex CLI in a read-only sandbox. Throws ProviderReplyError on any failure. */
export function streamCodexReply(request: ProviderReplyRequest): AsyncGenerator<ProviderReplyEvent> {
  return runStreamingProviderCli({
    providerName: "Codex",
    logPrefix: "CodexReply",
    command: request.command ?? "codex",
    args: buildCodexArgs(request),
    stdinText: buildCodexStdinText(request),
    workingDirectory: request.workingDirectory,
    sessionId: request.sessionId,
    signal: request.signal,
    parseLine: parseCodexStreamLine,
    logContext: { provider: "codex", model: request.model, resumed: Boolean(request.sessionId) },
  });
}
