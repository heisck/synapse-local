import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { parseCodexStreamLine } from "@/lib/providers/codex/parse-codex-stream-line";

const fixture = (name: string) =>
  readFileSync(path.join(__dirname, "../../../fixtures/codex-stream", name), "utf8").trim().split("\n");

const SESSION_ID = "00000000-0000-4000-8000-0000000000c1";

function parseAll(lines: string[]) {
  return lines.map(parseCodexStreamLine).filter((line) => line !== null);
}

describe("parseCodexStreamLine", () => {
  it("turns a recorded app-server reply into session start, word deltas, message break, then finished", () => {
    const parsed = parseAll(fixture("successful-reply.jsonl"));

    expect(parsed).toEqual([
      { kind: "session-started", sessionId: SESSION_ID },
      { kind: "text-delta", text: "Hello there. " },
      { kind: "text-delta", text: "The heart pumps blood throughout the body." },
      { kind: "text-delta", text: "\n\n" },
      { kind: "finished", sessionId: SESSION_ID, isError: false, resultText: "", durationMs: 42 },
    ]);
  });

  it("ignores transient reconnect errors and keeps both messages separated after a refused write", () => {
    const parsed = parseAll(fixture("two-messages-after-refused-write.jsonl"));

    expect(parsed.map((line) => line.kind)).toEqual([
      "session-started",
      "text-delta",
      "text-delta",
      "text-delta",
      "text-delta",
      "finished",
    ]);
    expect(parsed[1]).toEqual({ kind: "text-delta", text: "I’ll check." });
    expect(parsed[2]).toEqual({ kind: "text-delta", text: "\n\n" });
    expect(parsed[3]).toEqual({
      kind: "text-delta",
      text: "It didn’t work; the workspace is read-only, so `proof.txt` couldn’t be created.",
    });
    expect(parsed[5]).toMatchObject({ kind: "finished", isError: false });
  });

  it("returns null for a transient 'error' notification with willRetry: true", () => {
    const line = fixture("two-messages-after-refused-write.jsonl")[3];

    expect(line).toContain('"willRetry":true');
    expect(parseCodexStreamLine(line)).toBeNull();
  });

  it("returns a failed finished event when turn/completed has status 'failed'", () => {
    const lines = fixture("usage-limit-error.jsonl");
    const last = lines.at(-1)!;

    expect(parseCodexStreamLine(last)).toMatchObject({
      kind: "finished",
      sessionId: SESSION_ID,
      isError: true,
      resultText: expect.stringContaining("usage limit"),
    });
  });

  it("returns a failed finished event when a JSON-RPC request returns an error or willRetry: false", () => {
    expect(parseCodexStreamLine('{"id":2,"error":{"code":-32602,"message":"bad model"}}')).toEqual({
      kind: "finished",
      sessionId: null,
      isError: true,
      resultText: "bad model",
      durationMs: 0,
    });
    expect(parseCodexStreamLine('{"method":"error","params":{"willRetry":false,"error":{"message":"fatal"}}}')).toEqual({
      kind: "finished",
      sessionId: null,
      isError: true,
      resultText: "fatal",
      durationMs: 0,
    });
  });

  it("returns null for empty deltas, non-agent items, and blank lines", () => {
    expect(parseCodexStreamLine('{"method":"item/agentMessage/delta","params":{"delta":""}}')).toBeNull();
    expect(parseCodexStreamLine('{"method":"item/completed","params":{"item":{"type":"agentMessage","text":""}}}')).toBeNull();
    expect(parseCodexStreamLine('{"method":"item/completed","params":{"item":{"type":"commandExecution","command":"ls"}}}')).toBeNull();
    expect(parseCodexStreamLine("")).toBeNull();
    expect(parseCodexStreamLine("   ")).toBeNull();
  });

  it("throws with 'not JSON' in the message when a line is malformed", () => {
    expect(() => parseCodexStreamLine("Reading prompt from stdin...")).toThrow(/not JSON/);
    expect(() => parseCodexStreamLine('{"method":')).toThrow(SyntaxError);
  });
});
