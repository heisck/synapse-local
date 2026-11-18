import type { ProviderReplyEvent, ProviderReplyRequest } from "../provider-reply-stream-types";
import { runStreamingProviderCli } from "../run-streaming-provider-cli";
import { parseClaudeCodeStreamLine } from "./parse-claude-code-stream-line";

export function buildClaudeCodeArgs(request: Pick<ProviderReplyRequest, "model" | "sessionId" | "systemPrompt">): string[] {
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
export function streamClaudeCodeReply(request: ProviderReplyRequest): AsyncGenerator<ProviderReplyEvent> {
  return runStreamingProviderCli({
    providerName: "Claude Code",
    logPrefix: "ClaudeCodeReply",
    command: request.command ?? "claude",
    args: buildClaudeCodeArgs(request),
    stdinText: request.prompt,
    workingDirectory: request.workingDirectory,
    sessionId: request.sessionId,
    signal: request.signal,
    parseLine: parseClaudeCodeStreamLine,
    logContext: { provider: "claude-code", model: request.model, resumed: Boolean(request.sessionId) },
  });
}
