import type { ProviderReplyEvent, ProviderReplyRequest } from "../provider-reply-stream-types";
import { fingerprintWarmWorkerSetup, runWarmProviderCliTurn } from "../warm-provider-cli";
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
    // The model keeps all its built-in tools. Web search/fetch are pre-approved; anything else that needs approval
    // (shell, file writes) is declined by Claude Code itself, since nobody can answer a prompt mid-voice-turn.
    "--allowedTools", "WebSearch", "WebFetch",
    ...(request.mcpConfigPath ? ["mcp__synapse_workspace__*", "--mcp-config", request.mcpConfigPath] : []),
    // Voice turns with the board, like Codex's: at the default effort haiku thought for up to 33 s before its first
    // word (2026-12-09 eval). A documented flag of the stock CLI.
    ...(request.mcpConfigPath ? ["--effort", "low"] : []),
    "--strict-mcp-config",
    "--setting-sources", "", // ignore the user's own hooks, CLAUDE.md and settings
    ...(request.sessionId ? ["--resume", request.sessionId] : []),
    ...(request.systemPrompt ? ["--system-prompt", request.systemPrompt] : []),
  ];
}

/**
 * Load our few workspace tools with the session instead of through ToolSearch, which costs a whole extra model round
 * trip per turn (about 30 s on Opus, enough to miss a voice turn's deadline). A documented setting of the stock CLI.
 */
export const CLAUDE_CODE_ENV = { ENABLE_TOOL_SEARCH: "false" } as const;

export function buildClaudeCodeStdinMessage(prompt: string, sessionId?: string | null): string {
  return `${JSON.stringify({
    type: "user",
    ...(sessionId ? { session_id: sessionId } : {}),
    message: { role: "user", content: prompt },
  })}\n`;
}

/** Logs the model's own tool calls and refusals, which the text stream never shows (AGENTS.md §5). */
export function logClaudeCodeToolActivity(line: string, context: Record<string, unknown>): void {
  if (line.startsWith('{"type":"system"') && !line.includes('"subtype":"init"')) {
    // E.g. `status: "requesting"`, sent for each API request: many in a row with no text means a slow or overloaded API.
    const event = JSON.parse(line) as { subtype?: string; status?: string; attempt?: number; error?: unknown };
    console.info("[ClaudeCodeReply] status", { ...context, subtype: event.subtype, status: event.status, attempt: event.attempt, error: event.error });
    return;
  }
  if (line.startsWith('{"type":"rate_limit_event"') && !line.includes('"status":"allowed"')) {
    console.warn("[ClaudeCodeReply] rate limited", { ...context, line: line.slice(0, 300) });
    return;
  }
  if (!line.includes('"tool_use"') && !line.includes('"tool_result"')) return;
  const event = JSON.parse(line) as { type?: string; message?: { content?: Array<{ type?: string; name?: string; is_error?: boolean }> } };
  for (const block of event.message?.content ?? []) {
    if (event.type === "assistant" && block.type === "tool_use") console.info("[ClaudeCodeReply] tool use", { ...context, tool: block.name });
    if (event.type === "user" && block.type === "tool_result" && block.is_error) console.warn("[ClaudeCodeReply] tool refused or failed", context);
  }
}

/**
 * Which warm worker a turn may reuse: same command, folder, env and every flag but the session to resume. Built from
 * the flags themselves, so a flag added later (2026-12-09: `--effort low`) can never reuse a worker started without it.
 */
export function claudeCodeWarmWorkerKey(command: string, request: Pick<ProviderReplyRequest, "model" | "systemPrompt" | "mcpConfigPath" | "workingDirectory">): string {
  const args = buildClaudeCodeArgs({ model: request.model, systemPrompt: request.systemPrompt, mcpConfigPath: request.mcpConfigPath });
  return `${command}\0${request.workingDirectory ?? ""}\0${fingerprintWarmWorkerSetup(JSON.stringify([args, CLAUDE_CODE_ENV]))}`;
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
    env: CLAUDE_CODE_ENV,
    // The API's first streamed event comes within ~3 s (Opus included); its status lines come before the request.
    isModelResponse: (line) => line.startsWith('{"type":"stream_event"') || line.startsWith('{"type":"assistant"'),
    key: claudeCodeWarmWorkerKey(command, request),
    workingDirectory: request.workingDirectory,
    sessionId: request.sessionId,
    initialStdin: buildClaudeCodeStdinMessage(request.prompt, request.sessionId),
    reuseStdin: (worker) => buildClaudeCodeStdinMessage(request.prompt, worker.sessionId ?? request.sessionId),
    signal: request.signal,
    parseLine: parseClaudeCodeStreamLine,
    onRawLine: (line) => logClaudeCodeToolActivity(line, { model: request.model }),
    logContext: { provider: "claude-code", model: request.model, resumed: Boolean(request.sessionId) },
  });
}
