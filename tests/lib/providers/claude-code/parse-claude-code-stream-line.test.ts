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

  it("never turns thinking or tool input into text, which would be spoken", () => {
    const thinking = { type: "stream_event", event: { type: "content_block_delta", delta: { type: "thinking_delta", thinking: "hmm" } } };
    const toolInput = { type: "stream_event", event: { type: "content_block_delta", delta: { type: "input_json_delta", partial_json: "{" } } };
    expect(parseClaudeCodeStreamLine(JSON.stringify(thinking))).toBeNull();
    expect(parseClaudeCodeStreamLine(JSON.stringify(toolInput))).toEqual({ kind: "tool-input-delta", json: "{" });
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

  it("reads a recorded put_elements call: the tool's name, its input pieces in order, then its result going back", () => {
    const parsed = fixture("put-elements-tool-call.jsonl").map(parseClaudeCodeStreamLine).filter(Boolean);
    const toolLines = parsed.filter((line) => line && line.kind.startsWith("tool-"));

    expect(toolLines[0]).toEqual({ kind: "tool-input-start", tool: "mcp__synapse_workspace__put_elements" });
    expect(toolLines.at(-1)).toEqual({ kind: "tool-finished" });
    const json = toolLines.flatMap((line) => (line?.kind === "tool-input-delta" ? [line.json] : [])).join("");
    expect(JSON.parse(json).elements.map((element: { id: string }) => element.id)).toEqual(["a", "b", "c"]);
    // The text after the call still reads as text, with the block-start space.
    expect(parsed.filter((line) => line?.kind === "text-delta").map((line) => line?.kind === "text-delta" && line.text).join("")).toBe(" Done.");
  });

  it("ignores an empty input piece, a tool_use block with no name and a user line with no tool result", () => {
    const delta = (partial: unknown) => JSON.stringify({ type: "stream_event", event: { type: "content_block_delta", index: 0, delta: { type: "input_json_delta", partial_json: partial } } });
    expect(parseClaudeCodeStreamLine(delta(""))).toBeNull();
    expect(parseClaudeCodeStreamLine(delta(7))).toBeNull();
    expect(parseClaudeCodeStreamLine(JSON.stringify({ type: "stream_event", event: { type: "content_block_start", content_block: { type: "tool_use" } } }))).toBeNull();
    expect(parseClaudeCodeStreamLine(JSON.stringify({ type: "user", message: { content: [{ type: "text", text: "hi" }] } }))).toBeNull();
    expect(parseClaudeCodeStreamLine(JSON.stringify({ type: "user", message: { content: "hi" } }))).toBeNull();
  });
});
