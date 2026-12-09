import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { vi } from "vitest";
import { logAntigravityToolActivity, parseAntigravityStreamLine } from "@/lib/providers/antigravity/parse-antigravity-stream-line";

const fixture = (name: string) =>
  readFileSync(path.join(__dirname, "../../../fixtures/antigravity-stream", name), "utf8").trim().split("\n");

const SESSION_ID = "00000000-0000-4000-8000-0000000000a1";

function parseAll(lines: string[]) {
  return lines.map(parseAntigravityStreamLine).filter((line) => line !== null);
}

describe("parseAntigravityStreamLine", () => {
  it("turns a recorded successful reply into session start, four text deltas in order, then finished", () => {
    const parsed = parseAll(fixture("successful-reply.jsonl"));

    expect(parsed).toEqual([
      { kind: "session-started", sessionId: SESSION_ID },
      { kind: "text-delta", text: "The heart" },
      { kind: "text-delta", text: " is a muscular organ located in the " },
      { kind: "text-delta", text: "chest." },
      { kind: "text-delta", text: "\n" },
      {
        kind: "finished",
        sessionId: SESSION_ID,
        isError: false,
        resultText: "The heart is a muscular organ located in the chest.\n",
        durationMs: 3524,
      },
    ]);
  });

  it("speaks only the agent's words when the reply attempted tools that were refused", () => {
    const parsed = parseAll(fixture("tool-attempts-refused.jsonl"));
    const texts = parsed.flatMap((line) => (line.kind === "text-delta" ? [line.text] : []));

    expect(texts).toEqual(["Both actions were blocked by deny rules.", "\n"]);
    expect(texts.join("")).not.toContain("echo hi");
  });

  it("never speaks the command or file a refused tool step tried to run", () => {
    const toolLines = fixture("tool-attempts-refused.jsonl").filter((line) => line.includes('"step_type":"tool"'));

    expect(toolLines.length).toBeGreaterThan(0);
    for (const line of toolLines) expect(parseAntigravityStreamLine(line)).toBeNull();
  });

  it("marks a recorded input error as a finished error carrying the provider's message", () => {
    const finished = parseAll(fixture("input-error.jsonl")).at(-1);

    expect(finished).toMatchObject({ kind: "finished", isError: true, sessionId: SESSION_ID });
    expect(finished).toHaveProperty("resultText", expect.stringContaining('missing the "message" field'));
  });

  it.each([
    ["an empty line", ""],
    ["a whitespace-only line", "   "],
    ["a user_input step", '{"event":"step_update","step_update":{"step_type":"user_input","state":"DONE"}}'],
    ["an agent_response delta with empty text", '{"event":"step_update","step_update":{"step_type":"agent_response","text_delta":""}}'],
    ["an agent_response delta with no text", '{"event":"step_update","step_update":{"step_type":"agent_response"}}'],
    ["an unknown event", '{"event":"heartbeat"}'],
  ])("ignores %s", (_label, line) => {
    expect(parseAntigravityStreamLine(line)).toBeNull();
  });

  it("counts a result with no status as an error", () => {
    const line = JSON.stringify({ event: "result", result: { conversation_id: SESSION_ID, response: "looks fine" } });

    expect(parseAntigravityStreamLine(line)).toMatchObject({ kind: "finished", isError: true });
  });

  it("throws a short, readable error for a malformed line", () => {
    expect(() => parseAntigravityStreamLine("{not json")).toThrow(/not JSON/);
  });

  it("keeps the quoted part of the error short even for a huge malformed line", () => {
    const huge = `{${"a".repeat(100_000)}`;

    let message = "";
    try {
      parseAntigravityStreamLine(huge);
    } catch (error) {
      message = (error as Error).message;
    }

    expect(message).toContain("not JSON");
    expect(message.length).toBeLessThan(300);
  });
});

describe("parseAntigravityStreamLine refused tools", () => {
  it("turns a successful result with only refused actions and no response into an error, not silence", () => {
    const line = JSON.stringify({ event: "result", result: { status: "SUCCESS", response: "", denied_actions: [{ tool: "mcp" }] } });
    expect(parseAntigravityStreamLine(line)).toMatchObject({ kind: "finished", isError: true, resultText: "Antigravity refused the requested tool." });
  });

  it("keeps a reply that answered despite a refused action", () => {
    const line = JSON.stringify({ event: "result", result: { status: "SUCCESS", response: "Done.", denied_actions: [{ tool: "command" }] } });
    expect(parseAntigravityStreamLine(line)).toMatchObject({ kind: "finished", isError: false, resultText: "Done." });
  });
});

describe("logAntigravityToolActivity", () => {
  const step = (state: string, Arguments: unknown) => JSON.stringify({ event: "step_update", step_update: { step_index: 3, state, step_type: "tool", tool_name: "call_mcp_tool", duration_seconds: 0.69,
    tool_info: { name: "call_mcp_tool", parameters: { Arguments, ServerName: "synapse_workspace", ToolName: "put_elements" } } } });

  it("logs a finished MCP tool step by its tool name, time and argument shape, without the content", () => {
    const info = vi.spyOn(console, "info").mockImplementation(() => {});
    logAntigravityToolActivity(step("DONE", { columns: 1, elements: [null, { id: "stack_demo", content: "secret words" }] }), { model: "m" });
    expect(info).toHaveBeenCalledWith("[AntigravityReply] tool use", { model: "m", tool: "put_elements", durationMs: 690, argShape: { columns: "number", elements: ["null", "object(id,content)"] } });
    expect(JSON.stringify(info.mock.calls)).not.toContain("secret words");
    vi.restoreAllMocks();
  });

  it("warns about a failed tool step with its argument shape, from a step that ended in ERROR", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    logAntigravityToolActivity(step("ERROR", { columns: 1, elements: [] }), { model: "m" });
    expect(warn).toHaveBeenCalledWith("[AntigravityReply] tool failed", { model: "m", tool: "put_elements", durationMs: 690, argShape: { columns: "number", elements: [] } });
    vi.restoreAllMocks();
  });

  it("warns about each failed built-in tool in a recorded stream", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    for (const line of fixture("tool-attempts-refused.jsonl")) logAntigravityToolActivity(line, {});
    expect(warn.mock.calls.map(([, fields]) => (fields as { tool: string }).tool)).toEqual(["run_command", "write_file"]);
    vi.restoreAllMocks();
  });

  it("ignores a tool step still running, text and other events", () => {
    const info = vi.spyOn(console, "info").mockImplementation(() => {});
    logAntigravityToolActivity(step("ACTIVE", {}), {});
    logAntigravityToolActivity('{"event":"step_update","step_update":{"step_type":"agent_response","state":"DONE","text_delta":"tool DONE"}}', {});
    logAntigravityToolActivity('{"event":"result","result":{"status":"SUCCESS"}}', {});
    expect(info).not.toHaveBeenCalled();
    vi.restoreAllMocks();
  });
});
