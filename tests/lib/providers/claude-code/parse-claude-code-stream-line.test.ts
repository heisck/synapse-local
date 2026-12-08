import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { parseClaudeCodeStreamLine } from "@/lib/providers/claude-code/parse-claude-code-stream-line";

const fixture = (name: string) =>
  readFileSync(path.join(__dirname, "../../../fixtures/claude-code-stream", name), "utf8").trim().split("\n");

describe("parseClaudeCodeStreamLine", () => {
  it("turns a recorded successful reply into session start, text deltas in order, then finished", () => {
    const parsed = fixture("successful-reply.jsonl").map(parseClaudeCodeStreamLine).filter(Boolean);

    expect(parsed).toEqual([
      { kind: "session-started", sessionId: "00000000-0000-4000-8000-000000000001" },
      { kind: "text-delta", text: "Hello there, this" },
      { kind: "text-delta", text: " is a" },
      { kind: "text-delta", text: " test." },
      {
        kind: "finished",
        sessionId: "00000000-0000-4000-8000-000000000001",
        isError: false,
        resultText: "Hello there, this is a test.",
        durationMs: 2665,
      },
    ]);
  });

  it("does not repeat the reply text from the full assistant message (only deltas are spoken)", () => {
    const texts = fixture("successful-reply.jsonl")
      .map(parseClaudeCodeStreamLine)
      .filter((line) => line?.kind === "text-delta");
    expect(texts).toHaveLength(3);
  });

  it("marks a recorded unknown-model reply as a finished error with the provider's message", () => {
    const finished = fixture("unknown-model-error.jsonl").map(parseClaudeCodeStreamLine).at(-1);
    expect(finished).toMatchObject({ kind: "finished", isError: true });
    expect(finished).toHaveProperty("resultText", expect.stringContaining("no-such-model-xyz"));
  });

  it.each(["", "   ", '{"type":"rate_limit_event"}', '{"type":"stream_event","event":{"type":"message_stop"}}', "null", "[]"])(
    "ignores %j",
    (line) => {
      expect(parseClaudeCodeStreamLine(line)).toBeNull();
    },
  );

  it("starts each text block with a space, so text after a tool call is not glued to the sentence before", () => {
    const blockStart = (type: string) => JSON.stringify({ type: "stream_event", event: { type: "content_block_start", index: 0, content_block: { type, text: "" } } });
    expect(parseClaudeCodeStreamLine(blockStart("text"))).toEqual({ kind: "text-delta", text: " " });
    expect(parseClaudeCodeStreamLine(blockStart("tool_use"))).toBeNull();
    expect(parseClaudeCodeStreamLine(JSON.stringify({ type: "stream_event", event: { type: "content_block_start", index: 0 } }))).toBeNull();
  });

  it("ignores a text delta with empty text", () => {
    const line = JSON.stringify({ type: "stream_event", event: { type: "content_block_delta", delta: { type: "text_delta", text: "" } } });
    expect(parseClaudeCodeStreamLine(line)).toBeNull();
  });

  it("ignores thinking and tool-input deltas, which must never be spoken", () => {
    const thinking = { type: "stream_event", event: { type: "content_block_delta", delta: { type: "thinking_delta", thinking: "hmm" } } };
    const toolInput = { type: "stream_event", event: { type: "content_block_delta", delta: { type: "input_json_delta", partial_json: "{" } } };
    expect(parseClaudeCodeStreamLine(JSON.stringify(thinking))).toBeNull();
    expect(parseClaudeCodeStreamLine(JSON.stringify(toolInput))).toBeNull();
  });

  it("fills safe defaults when a result event is missing fields", () => {
    expect(parseClaudeCodeStreamLine('{"type":"result"}')).toEqual({
      kind: "finished",
      sessionId: null,
      isError: false,
      resultText: "",
      durationMs: 0,
    });
  });

  it("rejects a line that is not JSON with a message quoting the start of the line", () => {
    expect(() => parseClaudeCodeStreamLine("{not json")).toThrow(/not JSON: "\{not json"/);
  });

  it("keeps the quoted part of a huge malformed line short", () => {
    let message = "";
    try {
      parseClaudeCodeStreamLine("x".repeat(100_000));
    } catch (error) {
      message = (error as Error).message;
    }
    expect(message.length).toBeLessThan(200);
  });
});
