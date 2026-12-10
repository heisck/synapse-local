import { describe, expect, it } from "vitest";
import { buildGeminiCliArgs, buildGeminiCliStdin } from "@/lib/providers/gemini-cli/stream-gemini-cli-reply";

describe("buildGeminiCliArgs", () => {
  it("streams JSON with the model, no extensions and only our MCP server", () => {
    expect(buildGeminiCliArgs({ model: "flash" })).toEqual([
      "--output-format", "stream-json", "--model", "flash", "--extensions", "none", "--allowed-mcp-server-names", "synapse_workspace",
    ]);
  });

  it("resumes the conversation by its session id", () => {
    expect(buildGeminiCliArgs({ model: "pro", sessionId: "s-1" }).slice(-2)).toEqual(["--resume", "s-1"]);
  });

  it("never puts the learner's words in the arguments", () => {
    expect(buildGeminiCliArgs({ model: "flash" }).join(" ")).not.toMatch(/--prompt|-p\b/);
  });
});

describe("buildGeminiCliStdin", () => {
  it("leads the first message with the system prompt", () => {
    expect(buildGeminiCliStdin({ prompt: "What is a queue?", systemPrompt: "You teach." })).toBe("You teach.\n\nWhat is a queue?");
  });

  it("sends only the words on a resumed turn, which already has the system prompt", () => {
    expect(buildGeminiCliStdin({ prompt: "And a stack?", systemPrompt: "You teach.", sessionId: "s-1" })).toBe("And a stack?");
  });
});
