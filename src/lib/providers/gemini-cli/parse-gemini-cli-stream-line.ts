import type { ProviderCliStreamLine } from "../run-streaming-provider-cli";
import { describeArgShape } from "../../tools/describe-arg-shape";

/**
 * Reads one line of `gemini --output-format stream-json`. Format read from Gemini CLI 0.73.0's source (2026-12-10):
 *   {"type":"init","session_id":...,"model":...}
 *   {"type":"message","role":"user"|"assistant","content":"...","delta":true}
 *   {"type":"tool_use","tool_name":...,"tool_id":...,"parameters":{...}}
 *   {"type":"tool_result","tool_id":...,"status":"success"|"error","output":...,"error":{"type","message"}}
 *   {"type":"error","severity":"warning"|"error","message":...}      (not fatal)
 *   {"type":"result","status":"success"|"error","error":{"type","message"},"stats":{"duration_ms":...}}
 */
interface RawGeminiEvent {
  type?: string;
  session_id?: unknown;
  role?: unknown;
  content?: unknown;
  tool_name?: unknown;
  parameters?: unknown;
  status?: unknown;
  severity?: unknown;
  message?: unknown;
  error?: { type?: unknown; message?: unknown };
  stats?: { duration_ms?: unknown };
}

/** Returns null for events we do not use (the echoed user message, tool steps, warnings). */
export function parseGeminiCliStreamLine(line: string): ProviderCliStreamLine | null {
  if (!line.trim()) return null;
  let event: RawGeminiEvent | null;
  try {
    event = JSON.parse(line);
  } catch (error) {
    throw new SyntaxError(`Gemini CLI stream line is not JSON: ${JSON.stringify(line.slice(0, 120))}`, { cause: error });
  }

  if (event?.type === "init" && typeof event.session_id === "string") return { kind: "session-started", sessionId: event.session_id };
  if (event?.type === "message" && event.role === "assistant") {
    return typeof event.content === "string" && event.content ? { kind: "text-delta", text: event.content } : null;
  }
  if (event?.type === "result") {
    const isError = event.status !== "success";
    const message = typeof event.error?.message === "string" ? event.error.message : "";
    return {
      kind: "finished",
      sessionId: null,
      isError,
      resultText: isError ? message || "Gemini CLI reported an error without a message" : "",
      durationMs: typeof event.stats?.duration_ms === "number" ? event.stats.duration_ms : 0,
    };
  }
  return null;
}

/**
 * Logs tool calls, failed tool results and the CLI's own warnings, which the text stream never shows (AGENTS.md §5).
 * Only the arguments' shape is logged, never their content.
 */
export function logGeminiCliActivity(line: string, context: Record<string, unknown>): void {
  if (!/"type":"(tool_use|tool_result|error)"/.test(line)) return;
  let event: RawGeminiEvent;
  try {
    event = JSON.parse(line) as RawGeminiEvent;
  } catch {
    return; // parseGeminiCliStreamLine reports unreadable lines
  }
  if (event.type === "tool_use") {
    console.info("[GeminiCliReply] tool use", { ...context, tool: event.tool_name, argShape: describeArgShape(event.parameters) });
  } else if (event.type === "tool_result" && event.status === "error") {
    console.warn("[GeminiCliReply] tool failed", { ...context, error: event.error?.type, message: event.error?.message });
  } else if (event.type === "error") {
    console.warn("[GeminiCliReply] CLI warning", { ...context, severity: event.severity, message: event.message });
  }
}
