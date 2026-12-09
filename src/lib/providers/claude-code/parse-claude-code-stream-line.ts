/**
 * Reads one line of `claude -p --output-format stream-json --verbose --include-partial-messages`.
 * Format checked against Claude Code 2.1.325 on 2026-11-17.
 */
import type { StreamedToolInputLine } from "../run-streaming-provider-cli";

export type ClaudeCodeStreamLine =
  | { kind: "session-started"; sessionId: string }
  | { kind: "text-delta"; text: string }
  | StreamedToolInputLine
  | { kind: "finished"; sessionId: string | null; isError: boolean; resultText: string; durationMs: number };

/** Only the fields we read; everything else in the CLI's events is ignored. */
interface RawClaudeCodeEvent {
  type?: string;
  subtype?: string;
  session_id?: unknown;
  is_error?: unknown;
  result?: unknown;
  duration_ms?: unknown;
  event?: { type?: string; delta?: { type?: string; text?: unknown; partial_json?: unknown }; content_block?: { type?: string; name?: unknown } };
  message?: { content?: unknown };
}

/** Returns null for events we do not use (status, rate limits, message boundaries, the full assistant message). */
export function parseClaudeCodeStreamLine(line: string): ClaudeCodeStreamLine | null {
  if (!line.trim()) return null;

  let event: RawClaudeCodeEvent | null;
  try {
    event = JSON.parse(line);
  } catch (error) {
    throw new SyntaxError(`Claude Code stream line is not JSON: ${JSON.stringify(line.slice(0, 120))}`, { cause: error });
  }

  if (event?.type === "system" && event.subtype === "init" && typeof event.session_id === "string") {
    return { kind: "session-started", sessionId: event.session_id };
  }

  // Text after a tool call starts a new text block, and its first words follow the last sentence with no space
  // ("a short quiz.Great. Two questions…" in the 2026-12-08 eval). A space at each text block's start keeps them apart.
  if (event?.type === "stream_event" && event.event?.type === "content_block_start" && event.event.content_block?.type === "text") {
    return { kind: "text-delta", text: " " };
  }

  if (event?.type === "stream_event" && event.event?.type === "content_block_delta" && event.event.delta?.type === "text_delta") {
    const text = event.event.delta.text;
    return typeof text === "string" && text ? { kind: "text-delta", text } : null;
  }

  // A tool call's input streams as JSON pieces after a tool_use block names the tool (recorded 2026-12-09).
  if (event?.type === "stream_event" && event.event?.type === "content_block_start" && event.event.content_block?.type === "tool_use") {
    const name = event.event.content_block.name;
    return typeof name === "string" ? { kind: "tool-input-start", tool: name } : null;
  }
  if (event?.type === "stream_event" && event.event?.type === "content_block_delta" && event.event.delta?.type === "input_json_delta") {
    const json = event.event.delta.partial_json;
    return typeof json === "string" && json ? { kind: "tool-input-delta", json } : null;
  }
  // The CLI prints each tool result it sends back to the model as a user message.
  if (event?.type === "user" && Array.isArray(event.message?.content) && event.message.content.some((block) => (block as { type?: unknown } | null)?.type === "tool_result")) {
    return { kind: "tool-finished" };
  }

  if (event?.type === "result") {
    return {
      kind: "finished",
      sessionId: typeof event.session_id === "string" ? event.session_id : null,
      isError: event.is_error === true,
      resultText: typeof event.result === "string" ? event.result : "",
      durationMs: typeof event.duration_ms === "number" ? event.duration_ms : 0,
    };
  }

  return null;
}
