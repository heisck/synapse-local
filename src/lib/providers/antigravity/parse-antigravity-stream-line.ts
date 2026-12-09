import type { ProviderCliStreamLine } from "../run-streaming-provider-cli";
import { describeArgShape } from "../../tools/describe-arg-shape";

/**
 * Reads one line of `agy --print= --input-format stream-json --output-format stream-json`.
 * Format checked against Antigravity CLI 1.5.10 on 2026-11-18:
 *   {"event":"init","conversation_id":...}
 *   {"event":"step_update","step_update":{"step_type":"agent_response","state":"ACTIVE","text_delta":"..."}}
 *   {"event":"step_update","step_update":{"step_type":"tool",...}}   (tool attempts: never spoken)
 *   {"event":"result","result":{"conversation_id":...,"status":"SUCCESS"|"ERROR","response":...,"error":...,"duration_seconds":...}}
 */

interface RawAntigravityEvent {
  event?: string;
  conversation_id?: unknown;
  step_update?: { step_type?: string; text_delta?: unknown };
  result?: { conversation_id?: unknown; status?: unknown; response?: unknown; error?: unknown; duration_seconds?: unknown; denied_actions?: unknown };
}

/** Returns null for events we do not use (user input, tool steps, empty deltas). */
export function parseAntigravityStreamLine(line: string): ProviderCliStreamLine | null {
  if (!line.trim()) return null;

  let event: RawAntigravityEvent | null;
  try {
    event = JSON.parse(line);
  } catch (error) {
    throw new SyntaxError(`Antigravity stream line is not JSON: ${JSON.stringify(line.slice(0, 120))}`, { cause: error });
  }

  if (event?.event === "init" && typeof event.conversation_id === "string") {
    return { kind: "session-started", sessionId: event.conversation_id };
  }

  if (event?.event === "step_update" && event.step_update?.step_type === "agent_response") {
    const text = event.step_update.text_delta;
    return typeof text === "string" && text ? { kind: "text-delta", text } : null;
  }

  if (event?.event === "result") {
    const result = event.result ?? {};
    const denied = Array.isArray(result.denied_actions) && result.denied_actions.length > 0 && !result.response;
    const isError = result.status !== "SUCCESS" || denied;
    const errorText = typeof result.error === "string" && result.error ? result.error : denied ? "Antigravity refused the requested tool." : "";
    const responseText = typeof result.response === "string" ? result.response : "";
    return {
      kind: "finished",
      sessionId: typeof result.conversation_id === "string" ? result.conversation_id : null,
      isError,
      resultText: isError ? errorText : responseText,
      durationMs: typeof result.duration_seconds === "number" ? Math.round(result.duration_seconds * 1000) : 0,
    };
  }

  return null;
}

type AntigravityToolStep = { state?: string; step_type?: string; tool_name?: string; duration_seconds?: unknown; tool_info?: { parameters?: { ToolName?: unknown; Arguments?: unknown } } };

/**
 * Logs each tool step the model finished, which the text stream never shows (AGENTS.md §5). agy sends every MCP call
 * through one `call_mcp_tool` whose Arguments the model writes freely, so the arguments' shape is logged too (no
 * content): hydrogen-low sent `elements: [null]` four times in one turn (2026-12-09). A step that ended in ERROR is
 * logged as a warning.
 */
export function logAntigravityToolActivity(line: string, context: Record<string, unknown>): void {
  if (!line.includes('"step_type":"tool"') || !/"state":"(DONE|ERROR)"/.test(line)) return;
  const step = (JSON.parse(line) as { step_update?: AntigravityToolStep }).step_update;
  if (step?.step_type !== "tool" || (step.state !== "DONE" && step.state !== "ERROR")) return;
  const parameters = step.tool_info?.parameters;
  // A failed step is the one worth reading: hydrogen's refused `elements: []` call left no DONE step (2026-12-09).
  const log = step.state === "ERROR" ? console.warn : console.info;
  log(step.state === "ERROR" ? "[AntigravityReply] tool failed" : "[AntigravityReply] tool use", {
    ...context,
    tool: typeof parameters?.ToolName === "string" ? parameters.ToolName : step.tool_name,
    durationMs: typeof step.duration_seconds === "number" ? Math.round(step.duration_seconds * 1000) : null,
    ...(parameters?.Arguments !== undefined ? { argShape: describeArgShape(parameters.Arguments) } : {}),
  });
}
