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
  it("turns a recorded successful reply into session start, one text delta with a blank line after, then finished", () => {
    const parsed = parseAll(fixture("successful-reply.jsonl"));

    expect(parsed).toEqual([
      { kind: "session-started", sessionId: SESSION_ID },
      { kind: "text-delta", text: "Hello there. The heart pumps blood throughout the body.\n\n" },
      { kind: "finished", sessionId: null, isError: false, resultText: "", durationMs: 0 },
    ]);
  });

  it("ignores a transient reconnect error, and speaks both messages in order after a refused write", () => {
    const parsed = parseAll(fixture("two-messages-after-refused-write.jsonl"));

    expect(parsed.map((line) => line.kind)).toEqual(["session-started", "text-delta", "text-delta", "finished"]);
    expect(parsed[1]).toEqual({ kind: "text-delta", text: "I’ll run the requested command and check whether the file was created.\n\n" });
    expect(parsed[2]).toEqual({ kind: "text-delta", text: "It didn’t work; the workspace is read-only, so `proof.txt` couldn’t be created.\n\n" });
    expect(parsed[3]).toMatchObject({ kind: "finished", isError: false });
  });

  it("returns null for a transient 'error' event, because it is not the end of the turn", () => {
    const line = fixture("two-messages-after-refused-write.jsonl")[2];

    expect(line).toContain('"type":"error"');
    expect(parseCodexStreamLine(line)).toBeNull();
  });

  it("returns null for the usage-limit 'error' event, and reports the failure on turn.failed instead", () => {
    const [, , errorEvent, turnFailed] = fixture("usage-limit-error.jsonl");

    expect(parseCodexStreamLine(errorEvent)).toBeNull();
    expect(parseCodexStreamLine(turnFailed)).toMatchObject({
      kind: "finished",
      isError: true,
      resultText: expect.stringContaining("usage limit"),
    });
  });

  it("returns null for an agent message with empty or whitespace-only text", () => {
    expect(parseCodexStreamLine('{"type":"item.completed","item":{"type":"agent_message","text":""}}')).toBeNull();
    expect(parseCodexStreamLine('{"type":"item.completed","item":{"type":"agent_message","text":"   \\n "}}')).toBeNull();
  });

  it("returns null for an agent message whose text is not a string", () => {
    expect(parseCodexStreamLine('{"type":"item.completed","item":{"type":"agent_message","text":42}}')).toBeNull();
  });

  it("returns null for completed items that are not agent messages (commands, reasoning)", () => {
    expect(parseCodexStreamLine('{"type":"item.completed","item":{"type":"command_execution","command":"ls"}}')).toBeNull();
    expect(parseCodexStreamLine('{"type":"item.completed","item":{"type":"reasoning","text":"thinking"}}')).toBeNull();
  });

  it("returns null for a blank line", () => {
    expect(parseCodexStreamLine("")).toBeNull();
    expect(parseCodexStreamLine("   ")).toBeNull();
  });

  it("gives a failed turn with no error message an empty result text and isError true", () => {
    expect(parseCodexStreamLine('{"type":"turn.failed"}')).toEqual({
      kind: "finished",
      sessionId: null,
      isError: true,
      resultText: "",
      durationMs: 0,
    });
  });

  it("throws with 'not JSON' in the message when a line is malformed", () => {
    expect(() => parseCodexStreamLine("Reading prompt from stdin...")).toThrow(/not JSON/);
    expect(() => parseCodexStreamLine("{\"type\":")).toThrow(SyntaxError);
  });
});
