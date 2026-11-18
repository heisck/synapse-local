import type { ProviderCliStreamLine } from "../run-streaming-provider-cli";

/**
 * Reads one line of `codex app-server --stdio` JSON-RPC output.
 * Checked against codex-cli 0.169.0-alpha.11.1 on 2026-11-18:
 *   {"id":2,"result":{"thread":{"id":"..."}}}                              (thread/start or thread/resume)
 *   {"method":"item/agentMessage/delta","params":{"delta":"..."}}           (word-by-word deltas)
 *   {"method":"item/completed","params":{"item":{"type":"agentMessage"}}}   (message boundary)
 *   {"method":"error","params":{"willRetry":true,"error":{"message":...}}}  (transient reconnect notice)
 *   {"method":"turn/completed","params":{"threadId":"...","turn":{"status":"completed"|"failed",...}}}
 */

interface RawCodexAppServerLine {
  id?: unknown;
  method?: unknown;
  result?: { thread?: { id?: unknown } };
  error?: { message?: unknown };
  params?: {
    threadId?: unknown;
    delta?: unknown;
    willRetry?: unknown;
    error?: { message?: unknown };
    item?: { type?: unknown; text?: unknown };
    turn?: {
      status?: unknown;
      durationMs?: unknown;
      error?: { message?: unknown } | null;
    };
  };
}

/** Returns null for handshake, progress, tool, and transient reconnect events. */
export function parseCodexStreamLine(line: string): ProviderCliStreamLine | null {
  if (!line.trim()) return null;

  let msg: RawCodexAppServerLine | null;
  try {
    msg = JSON.parse(line);
  } catch (error) {
    throw new SyntaxError(`Codex stream line is not JSON: ${JSON.stringify(line.slice(0, 120))}`, { cause: error });
  }
  if (!msg || typeof msg !== "object") return null;

  if (typeof msg.id === "number" && msg.error) {
    const message = typeof msg.error.message === "string" ? msg.error.message : "";
    return { kind: "finished", sessionId: null, isError: true, resultText: message, durationMs: 0 };
  }

  if (msg.id === 2 && typeof msg.result?.thread?.id === "string") {
    return { kind: "session-started", sessionId: msg.result.thread.id };
  }

  if (msg.method === "item/agentMessage/delta") {
    const delta = msg.params?.delta;
    return typeof delta === "string" && delta ? { kind: "text-delta", text: delta } : null;
  }

  if (msg.method === "item/completed" && msg.params?.item?.type === "agentMessage") {
    const text = msg.params.item.text;
    // Separate multiple agent messages in the same turn so they do not run into one sentence.
    return typeof text === "string" && text.trim() ? { kind: "text-delta", text: "\n\n" } : null;
  }

  if (msg.method === "turn/completed") {
    const turn = msg.params?.turn;
    const status = turn?.status;
    const isError = status === "failed" || status === "interrupted";
    const message = typeof turn?.error?.message === "string" ? turn.error.message : "";
    return {
      kind: "finished",
      sessionId: typeof msg.params?.threadId === "string" ? msg.params.threadId : null,
      isError,
      resultText: isError ? message : "",
      durationMs: typeof turn?.durationMs === "number" ? turn.durationMs : 0,
    };
  }

  // `willRetry: true` (or "Reconnecting...") is a transient reconnect notice, not fatal.
  if (msg.method === "error" && msg.params?.willRetry === false) {
    const message = typeof msg.params.error?.message === "string" ? msg.params.error.message : "";
    return { kind: "finished", sessionId: null, isError: true, resultText: message, durationMs: 0 };
  }

  return null;
}
