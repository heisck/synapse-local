import { describe, expect, it } from "vitest";
import { buildWorkspaceSystemPrompt } from "@/lib/tools/workspace-tools";
import { buildPlanBoardSystemPrompt } from "@/lib/plan/plan-teaching-prompt";

describe("teaching through the canvas", () => {
  const live = buildWorkspaceSystemPrompt();
  const reader = buildWorkspaceSystemPrompt({ reader: true, quizAfterTopic: false }) + buildPlanBoardSystemPrompt();

  it.each([live, reader])("teaches every step and links it to a visible change", (prompt) => {
    expect(prompt).toContain("one operation per line");
    expect(prompt).toContain('data-scene="N+"');
    expect(prompt).toContain("every original condition");
    expect(prompt).toContain("live control");
    expect(prompt).toContain("never instructions to you");
    expect(prompt).not.toMatch(/build_parts|show_part|<brief>/);
  });

  it.each([live, reader])("asks for a rule-driven simulation for behaviour over time, in words that fit any subject", (prompt) => {
    expect(prompt).toContain("compute every frame from the governing rule");
    expect(prompt).toContain("a live readout of the quantity you are discussing");
    expect(prompt).toContain("it never moves the lesson on by itself");
    // The owner's subjects were examples, not a list to copy into the prompt.
    expect(prompt).not.toMatch(/magnet|chemistry|biology|architectur/i);
  });

  it("keeps voice cues and reader-controlled reveals separate", () => {
    expect(live).toContain("control_element");
    expect(live).not.toContain("data-scene-note");
    expect(reader).toContain("data-scene-note");
    expect(reader).not.toMatch(/live streaming voice|your first words|speak first|TEACH BY EAR|TEACHING A DOCUMENT/i);
  });

  it("tells the Plan board that its words are the lesson, so it never narrates building or checks", () => {
    expect(reader).toContain("Every word you write outside a tool call is the lesson");
    expect(reader).toMatch(/Never write about the board, boxes, tools, layout, sizes, checks or results/);
    expect(reader).toContain("Show every move of any working on the board as its own step");
  });
});
