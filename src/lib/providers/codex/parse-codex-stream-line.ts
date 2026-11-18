import type { ProviderCliStreamLine } from "../run-streaming-provider-cli";

/**
 * Reads one line of `codex exec --json`. Format checked against codex-cli 0.169.0-alpha.11.1 on 2026-11-18:
 *   {"type":"thread.started","thread_id":...}
 *   {"type":"item.completed","item":{"type":"agent_message","text":"..."}}   (whole messages, no word-by-word deltas)
 *   {"type":"error","message":"Reconnecting... 2/5 ..."}                       (transient: not the end of the turn)
 *   {"type":"turn.completed","usage":{...}}  or  {"type":"turn.failed","error":{"message":...}}
 */

interface RawCodexEvent {
  type?: string;
  thread_id?: unknown;
  item?: { type?: string; text?: unknown };
  error?: { message?: unknown };
}

/** Returns null for events we do not use (turn start, reasoning, tool items, transient errors). */
export function parseCodexStreamLine(line: string): ProviderCliStreamLine | null {
  if (!line.trim()) return null;

  let event: RawCodexEvent | null;
  try {
    event = JSON.parse(line);
  } catch (error) {
    throw new SyntaxError(`Codex stream line is not JSON: ${JSON.stringify(line.slice(0, 120))}`, { cause: error });
  }

  if (event?.type === "thread.started" && typeof event.thread_id === "string") {
    return { kind: "session-started", sessionId: event.thread_id };
  }

  if (event?.type === "item.completed" && event.item?.type === "agent_message") {
    const text = event.item.text;
    // Each message arrives whole; the blank line keeps two messages from running into one sentence when spoken.
    return typeof text === "string" && text.trim() ? { kind: "text-delta", text: `${text}\n\n` } : null;
  }

  if (event?.type === "turn.completed") {
    return { kind: "finished", sessionId: null, isError: false, resultText: "", durationMs: 0 };
  }

  if (event?.type === "turn.failed") {
    const message = typeof event.error?.message === "string" ? event.error.message : "";
    return { kind: "finished", sessionId: null, isError: true, resultText: message, durationMs: 0 };
  }

  return null;
}
