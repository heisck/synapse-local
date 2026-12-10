import { afterEach, describe, expect, it, vi } from "vitest";
import { logGeminiCliActivity, parseGeminiCliStreamLine } from "@/lib/providers/gemini-cli/parse-gemini-cli-stream-line";

const line = (event: object) => JSON.stringify({ timestamp: "2026-12-10T00:00:00.000Z", ...event });

afterEach(() => vi.restoreAllMocks());

describe("parseGeminiCliStreamLine", () => {
  it("reads the session id from init", () => {
    expect(parseGeminiCliStreamLine(line({ type: "init", session_id: "s-1", model: "flash" }))).toEqual({ kind: "session-started", sessionId: "s-1" });
  });

  it("speaks assistant chunks and never the echoed user message", () => {
    expect(parseGeminiCliStreamLine(line({ type: "message", role: "assistant", content: "Hello", delta: true }))).toEqual({ kind: "text-delta", text: "Hello" });
    expect(parseGeminiCliStreamLine(line({ type: "message", role: "user", content: "the learner's words" }))).toBeNull();
    expect(parseGeminiCliStreamLine(line({ type: "message", role: "assistant", content: "" }))).toBeNull();
  });

  it("ignores tool steps and warnings", () => {
    expect(parseGeminiCliStreamLine(line({ type: "tool_use", tool_name: "put_elements", tool_id: "t1", parameters: {} }))).toBeNull();
    expect(parseGeminiCliStreamLine(line({ type: "tool_result", tool_id: "t1", status: "success", output: "ok" }))).toBeNull();
    expect(parseGeminiCliStreamLine(line({ type: "error", severity: "warning", message: "Loop detected" }))).toBeNull();
    expect(parseGeminiCliStreamLine("   ")).toBeNull();
  });

  it("finishes on a successful result with its duration", () => {
    expect(parseGeminiCliStreamLine(line({ type: "result", status: "success", stats: { duration_ms: 1234, total_tokens: 9 } }))).toEqual({
      kind: "finished", sessionId: null, isError: false, resultText: "", durationMs: 1234,
    });
  });

  it("reports a failed result's message, or a clear one when it has none", () => {
    expect(parseGeminiCliStreamLine(line({ type: "result", status: "error", error: { type: "AuthError", message: "Please sign in" }, stats: {} }))).toMatchObject({
      kind: "finished", isError: true, resultText: "Please sign in", durationMs: 0,
    });
    expect(parseGeminiCliStreamLine(line({ type: "result", status: "error" }))).toMatchObject({ isError: true, resultText: "Gemini CLI reported an error without a message" });
  });

  it("rejects a line that is not JSON with a clear error", () => {
    expect(() => parseGeminiCliStreamLine("Loaded cached credentials.")).toThrow(/not JSON/);
  });
});

describe("logGeminiCliActivity", () => {
  it("logs a tool call's argument shape, never its content", () => {
    const info = vi.spyOn(console, "info").mockImplementation(() => {});
    logGeminiCliActivity(line({ type: "tool_use", tool_name: "put_elements", parameters: { element: { text: "secret notes" } } }), { model: "flash" });
    expect(info).toHaveBeenCalledWith("[GeminiCliReply] tool use", expect.objectContaining({ model: "flash", tool: "put_elements" }));
    expect(JSON.stringify(info.mock.calls)).not.toContain("secret notes");
  });

  it("warns on a failed tool and on the CLI's own errors, and ignores the rest", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const info = vi.spyOn(console, "info").mockImplementation(() => {});
    logGeminiCliActivity(line({ type: "tool_result", status: "error", error: { type: "MCP_ERROR", message: "bad id" } }), {});
    logGeminiCliActivity(line({ type: "error", severity: "error", message: "Blocked" }), {});
    logGeminiCliActivity(line({ type: "tool_result", status: "success", output: "ok" }), {});
    logGeminiCliActivity(line({ type: "message", role: "assistant", content: "hi" }), {});
    logGeminiCliActivity('{"type":"tool_use", broken', {});
    expect(warn).toHaveBeenCalledTimes(2);
    expect(info).not.toHaveBeenCalled();
  });
});
