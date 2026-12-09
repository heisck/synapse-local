import { describe, expect, it, vi } from "vitest";
import { createTalkerBriefSplitter } from "@/lib/conversation/split-talker-brief";

function run(chunks: string[]) {
  const splitter = createTalkerBriefSplitter();
  const spokenParts = chunks.map((chunk) => splitter.push(chunk));
  const end = splitter.finish();
  return { spoken: spokenParts.join("") + end.spoken, spokenParts, brief: end.brief };
}

describe("createTalkerBriefSplitter", () => {
  it("speaks the answer and holds back the brief", () => {
    expect(run(["A register is a tiny fast slot. ", "<brief>Draw the processor with three registers.</brief>"])).toMatchObject({
      spoken: "A register is a tiny fast slot. ",
      brief: "Draw the processor with three registers.",
    });
  });

  it("never speaks a tag split across chunks", () => {
    const result = run(["Here it is. <", "bri", "ef>Show a queue lab", ".</bri", "ef>"]);
    expect(result.spoken).toBe("Here it is. ");
    expect(result.spokenParts.join("")).not.toContain("<");
    expect(result.brief).toBe("Show a queue lab.");
  });

  it("speaks a lone < that turns out not to start a brief", () => {
    expect(run(["x <", " 3 is true"])).toEqual({ spoken: "x < 3 is true", spokenParts: ["x ", "< 3 is true"], brief: null });
  });

  it("returns no brief when there is none, or when it says nothing to build", () => {
    expect(run(["Four."]).brief).toBeNull();
    expect(run(["Hi! <brief>nothing to build</brief>"]).brief).toBeNull();
    expect(run(["Hi! <brief>  </brief>"]).brief).toBeNull();
    expect(run(["Paris. <brief>medium: nothing to build.</brief>"]).brief).toBeNull();
    expect(run(["Hi. <brief>Medium: none</brief>"]).brief).toBeNull();
    // haiku, 2026-12-09: "nothing to build" followed by a real change; dropping it would leave the text small.
    expect(run(["Sure. <brief>nothing to build. Enlarge the text in stack_steps.</brief>"]).brief).toBe("nothing to build. Enlarge the text in stack_steps.");
  });

  it("keeps an unclosed brief and warns", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(run(["Sure. <brief>Chart the five most populous countries"]).brief).toBe("Chart the five most populous countries");
    expect(warn).toHaveBeenCalledOnce();
    warn.mockRestore();
  });

  it("ignores anything spoken after the brief", () => {
    expect(run(["Ok. <brief>Show a stack.</brief> trailing words"])).toMatchObject({ spoken: "Ok. ", brief: "Show a stack." });
  });
});
