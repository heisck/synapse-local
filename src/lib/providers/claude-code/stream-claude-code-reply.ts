import type { ProviderReplyEvent, ProviderReplyRequest } from "../provider-reply-stream-types";
import { runWarmProviderCliTurn } from "../warm-provider-cli";
import { parseClaudeCodeStreamLine } from "./parse-claude-code-stream-line";

export function buildClaudeCodeArgs(
  request: Pick<ProviderReplyRequest, "model" | "sessionId" | "systemPrompt" | "mcpConfigPath">,
): string[] {
  return [
    "--print",
    "--input-format", "stream-json",
    "--output-format", "stream-json",
    "--verbose", // required by stream-json in print mode
    "--include-partial-messages",
    "--model", request.model,
    "--tools", "", // built-in host tools stay disabled; workspace tools arrive only via our ephemeral MCP bridge
    ...(request.mcpConfigPath
      ? ["--mcp-config", request.mcpConfigPath, "--allowedTools", "mcp__synapse_workspace__*"]
      : []),
    "--strict-mcp-config",
    "--setting-sources", "", // ignore the user's own hooks, CLAUDE.md and settings
    ...(request.sessionId ? ["--resume", request.sessionId] : []),
    ...(request.systemPrompt ? ["--system-prompt", request.systemPrompt] : []),
  ];
}

export function buildClaudeCodeStdinMessage(prompt: string, sessionId?: string | null): string {
  return `${JSON.stringify({
    type: "user",
    ...(sessionId ? { session_id: sessionId } : {}),
    message: { role: "user", content: prompt },
  })}\n`;
}

/** Streams a reply from Claude Code, keeping the stream-json worker warm across matching follow-up turns. */
export function streamClaudeCodeReply(request: ProviderReplyRequest): AsyncGenerator<ProviderReplyEvent> {
  const command = request.command ?? "claude";
  return runWarmProviderCliTurn({
    providerId: "claude-code",
    providerName: "Claude Code",
    logPrefix: "ClaudeCodeReply",
    command,
    args: buildClaudeCodeArgs(request),
    key: `${command}\0${request.model}\0${request.workingDirectory ?? ""}\0${request.mcpConfigPath ?? ""}`,
    workingDirectory: request.workingDirectory,
    sessionId: request.sessionId,
    initialStdin: buildClaudeCodeStdinMessage(request.prompt, request.sessionId),
    reuseStdin: (worker) => buildClaudeCodeStdinMessage(request.prompt, worker.sessionId ?? request.sessionId),
    signal: request.signal,
    parseLine: parseClaudeCodeStreamLine,
    logContext: { provider: "claude-code", model: request.model, resumed: Boolean(request.sessionId) },
  });
}
