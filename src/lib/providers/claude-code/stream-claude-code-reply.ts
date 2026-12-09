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
export function logClaudeCodeToolActivity(line: string, context: Record<string, unknown>, toolInputs: StreamedToolInputs = newStreamedToolInputs()): void {
  if (line.startsWith('{"type":"stream_event"') && keepStreamedToolInput(line, toolInputs)) return;
  if (line.startsWith('{"type":"system"') && !line.includes('"subtype":"init"')) {
    // `thinking_tokens` arrives many times a second while the model thinks; the usage line below gives its total.
    if (line.includes('"subtype":"thinking_tokens"')) return;
    // E.g. `status: "requesting"`, sent for each API request: many in a row with no text means a slow or overloaded API.
    const { subtype, status, attempt, error } = JSON.parse(line) as { subtype?: string; status?: string; attempt?: number; error?: unknown };
    console.info("[ClaudeCodeReply] status", { ...context, subtype, ...(status ? { status } : {}), ...(attempt ? { attempt } : {}), ...(error ? { error } : {}) });
    return;
  }
  if (line.startsWith('{"type":"stream_event"') && line.includes('"type":"message_delta"')) {
    // One per model message: how much it wrote and how much of that was thinking, the usual cause of slow first speech.
    const event = JSON.parse(line) as { event?: { delta?: { stop_reason?: string }; usage?: { output_tokens?: number; output_tokens_details?: { thinking_tokens?: number } } } };
    const usage = event.event?.usage;
    console.info("[ClaudeCodeReply] message done", { ...context, stopReason: event.event?.delta?.stop_reason, outputTokens: usage?.output_tokens, thinkingTokens: usage?.output_tokens_details?.thinking_tokens ?? 0 });
    return;
  }
  if (line.startsWith('{"type":"rate_limit_event"') && !line.includes('"status":"allowed"')) {
    console.warn("[ClaudeCodeReply] rate limited", { ...context, line: line.slice(0, 300) });
    return;
  }
  if (!line.includes('"tool_use"') && !line.includes('"tool_result"')) return;
  type Block = { type?: string; id?: string; name?: string; tool_use_id?: string; is_error?: boolean; content?: unknown };
  const event = JSON.parse(line) as { type?: string; message?: { content?: Block[] } };
  for (const block of event.message?.content ?? []) {
    if (event.type === "assistant" && block.type === "tool_use") {
      console.info("[ClaudeCodeReply] tool use", { ...context, tool: block.name });
      if (block.id && block.name) rememberToolName(block.id, block.name);
    }
    if (event.type === "user" && block.type === "tool_result" && block.is_error) {
      // Which tool and why, so the log says what to fix: 14 bare "refused or failed" lines in one eval said nothing.
      const tool = block.tool_use_id ? toolNamesById.get(block.tool_use_id) : undefined;
      const error = toolResultText(block.content);
      console.warn("[ClaudeCodeReply] tool refused or failed", { ...context, ...(tool ? { tool } : {}), error: error.slice(0, 300) });
      // The CLI shows only the first 200 bytes of input it could not parse; the streamed input says where it broke.
      const input = block.tool_use_id ? toolInputs.byId.get(block.tool_use_id) : undefined;
      if (input !== undefined && error.includes("could not be parsed as JSON")) console.warn("[ClaudeCodeReply] tool input was not JSON", { ...context, ...(tool ? { tool } : {}), ...describeBadJson(input) });
    }
  }
}

/** One turn's streamed tool inputs by tool_use id; stream events name only the block index, so that maps to the id. */
export type StreamedToolInputs = { idByIndex: Map<number, string>; byId: Map<string, string> };
export const newStreamedToolInputs = (): StreamedToolInputs => ({ idByIndex: new Map(), byId: new Map() });

/** Collects a tool call's input as it streams; true when the line was a tool-input event and needs nothing else. */
function keepStreamedToolInput(line: string, inputs: StreamedToolInputs): boolean {
  const started = line.includes('"content_block_start"') && line.includes('"tool_use"');
  if (!started && !line.includes('"input_json_delta"')) return false;
  const { event } = JSON.parse(line) as { event?: { index?: number; content_block?: { id?: string }; delta?: { partial_json?: unknown } } };
  if (typeof event?.index !== "number") return false;
  if (started) {
    const id = event.content_block?.id;
    if (typeof id !== "string") return false;
    inputs.idByIndex.set(event.index, id);
    inputs.byId.set(id, "");
    if (inputs.byId.size > 20) inputs.byId.delete(inputs.byId.keys().next().value!);
    return false;
  }
  const id = inputs.idByIndex.get(event.index);
  if (id !== undefined && typeof event.delta?.partial_json === "string") inputs.byId.set(id, (inputs.byId.get(id) ?? "") + event.delta.partial_json);
  return true;
}

/** Where a tool input stops being JSON: the parser's reason, the bytes around that spot, and the whole input. */
export function describeBadJson(input: string): Record<string, unknown> {
  try {
    JSON.parse(input);
    return { bytes: input.length, parses: true, input: input.slice(0, 4000) };
  } catch (error) {
    const reason = (error as Error).message;
    const at = Number(/position (\d+)/.exec(reason)?.[1] ?? input.length);
    return { bytes: input.length, reason, around: input.slice(Math.max(0, at - 80), at + 80), input: input.slice(0, 4000) };
  }
}

/** Tool names by tool_use id, so a failed result can name its tool; a turn has a few dozen calls at most. */
const toolNamesById = new Map<string, string>();
function rememberToolName(id: string, name: string) {
  toolNamesById.set(id, name);
  if (toolNamesById.size > 200) toolNamesById.delete(toolNamesById.keys().next().value!);
}

/** A tool result's text: a plain string, or the text parts of a content list. */
function toolResultText(content: unknown): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content.map((part) => (part && typeof part === "object" && typeof (part as { text?: unknown }).text === "string" ? (part as { text: string }).text : "")).join(" ");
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
  const toolInputs = newStreamedToolInputs();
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
    onRawLine: (line) => logClaudeCodeToolActivity(line, { model: request.model }, toolInputs),
    logContext: { provider: "claude-code", model: request.model, resumed: Boolean(request.sessionId) },
  });
}
