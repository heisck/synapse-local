import { describe, expect, it } from "vitest";
import { describeBuilderTask, pickTalkerModel, readBriefMedium } from "@/lib/conversation/pick-talker-model";

describe("pickTalkerModel", () => {
  it("picks each provider's smallest model, and none for an unknown provider", () => {
    expect(pickTalkerModel("claude-code")).toBe("haiku");
    expect(pickTalkerModel("codex")).toBe("gpt-6-luna");
    expect(pickTalkerModel("antigravity")).toBe("gemini-4-hydrogen-low");
    expect(pickTalkerModel("gemini-cli")).toBe("flash-lite");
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
    expect(task).toContain("say one to three short sentences about what they show");
  });

  it("puts the screen check above a brief that says to keep boxes as they are", () => {
    const task = describeBuilderTask("The writing is too small.", "Let me make it bigger.", "Enlarge the text and keep all three where they are.");
    expect(task).toContain("The screen check outranks the brief: when put_elements says fix, fix it");
  });

  it("asks the builder only to call end_session when the voice said goodbye and briefed to end the session", () => {
    for (const brief of ["end the session", "medium: end the session."]) {
      const task = describeBuilderTask("Close the chat.", "Goodbye, see you next time.", brief);
      expect(task).toContain("call end_session now, build nothing and say nothing");
      expect(task).toContain('already said goodbye aloud: "Goodbye, see you next time."');
      expect(task).not.toContain("Build what the brief asks");
    }
  });

  it("asks only for the named changes and one sentence when the brief has nothing new to build", () => {
    for (const brief of ["nothing to build. Enlarge the text in stack_steps.", "medium: nothing to build. Hide the quiz."]) {
      const task = describeBuilderTask("Too small.", "Sure.", brief);
      expect(task).toContain("[Nothing new to build: make only the changes the brief names");
      expect(task).not.toContain("[Medium:");
      expect(task).not.toContain("one to three short sentences");
    }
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
