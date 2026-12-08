import { describe, expect, it } from "vitest";
import { describeBuilderTask, pickTalkerModel } from "@/lib/conversation/pick-talker-model";

describe("pickTalkerModel", () => {
  it("picks each provider's smallest model, and none for an unknown provider", () => {
    expect(pickTalkerModel("claude-code")).toBe("haiku");
    expect(pickTalkerModel("codex")).toBe("gpt-6-luna");
    expect(pickTalkerModel("antigravity")).toBe("gemini-4-hydrogen-low");
    expect(pickTalkerModel("gemini-cli")).toBeNull();
  });
});

describe("describeBuilderTask", () => {
  it("gives the builder the learner's words, what the voice said and its brief, and asks it not to repeat", () => {
    const task = describeBuilderTask("What is a register?", " A register is a tiny fast slot. ", "Draw the processor.");
    expect(task.startsWith("What is a register?\n")).toBe(true);
    expect(task).toContain('already answered aloud: "A register is a tiny fast slot."');
    expect(task).toContain("[Its brief for you: Draw the processor.]");
    expect(task).toContain("Don't repeat what the voice said");
  });
});
