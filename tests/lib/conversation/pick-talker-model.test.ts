import { describe, expect, it } from "vitest";
import { describeBuilderTask, pickTalkerModel, readBriefMedium } from "@/lib/conversation/pick-talker-model";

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
    expect(task).not.toContain("[Medium:");
  });

  it("passes on the medium the voice chose at the start of its brief", () => {
    const task = describeBuilderTask("How does a for loop run?", "Let me show you.", "medium: Code trace. Step through i from 0 to 2.");
    expect(task).toContain("[Medium: code trace. Build it as the teaching rules say for that medium.]");
  });
});

describe("readBriefMedium", () => {
  it("reads the medium up to the first full stop or line end, and nothing from a brief without one", () => {
    expect(readBriefMedium("  Medium : slider lab\nShow padding.")).toBe("slider lab");
    expect(readBriefMedium("medium: side by side. Compare TCP and UDP.")).toBe("side by side");
    expect(readBriefMedium("Show a slider lab. medium: chart")).toBeNull();
    expect(readBriefMedium("medium: .")).toBeNull();
    expect(readBriefMedium("")).toBeNull();
  });
});
