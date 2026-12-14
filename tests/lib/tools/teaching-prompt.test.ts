import { describe, expect, it } from "vitest";
import { buildBuilderPrompt, buildTeachingPrompt, buildVoicePrompt } from "@/lib/tools/teaching-prompt";

// Structure only: which sections each role gets, what it must never see, and rules taken out after evals. Whether a
// model follows the wording is checked by the replay and model tests, not by pinning sentences here.
const sectionLine = (prompt: string, heading: string) => prompt.split("\n").find((line) => line.startsWith(heading));

describe("buildVoicePrompt (phase 8 decision 11)", () => {
  const voice = buildVoicePrompt({ quizAfterTopic: false });
  const tutor = buildTeachingPrompt({ quizAfterTopic: false });

  it("keeps every teaching rule the one-model tutor has, word for word", () => {
    for (const heading of ["HOW TO EXPLAIN.", "TEACH BY EAR.", "CONNECTED LEARNING.", "EXPLAIN BY SHOWING.", "SOLVING A PROBLEM WITH THE LEARNER."]) {
      const section = sectionLine(tutor, heading);
      expect(section, heading).toBeDefined();
      expect(voice).toContain(section);
    }
  });

  it("has none of the box-writing rules and no tool it cannot call", () => {
    for (const writing of ["put_elements", "data-scene=", "QUALITY.", "THE SCREEN IS YOUR WHOLE SPACE", "arrange_elements"]) expect(voice).not.toContain(writing);
  });

  it("names the parts tools it does call", () => {
    for (const tool of ["build_parts", "show_part", "show_earlier_boxes", "keep_teaching", "control_element"]) expect(voice).toContain(tool);
  });

  it("changes only with the quiz setting, and offers a quiz part only when it is on", () => {
    const on = buildVoicePrompt({ quizAfterTopic: true });
    expect(on).not.toBe(voice);
    expect(on).toContain("then a quiz part");
    expect(buildVoicePrompt({ quizAfterTopic: false })).toBe(voice);
  });

  it("keeps out the rules taken out after evals (p10l: the opening line alone; the one-sentence slide intro)", () => {
    for (const prompt of [voice, tutor]) expect(prompt).not.toContain("from its title, then open it.");
    expect(voice).not.toContain("say one sentence about its idea");
  });
});

describe("buildBuilderPrompt (phase 8 decision 11)", () => {
  const builder = buildBuilderPrompt();

  it("has the box sections: scenes, the screen and quality", () => {
    for (const heading of ["SCENES.", "THE SCREEN.", "QUALITY."]) expect(sectionLine(builder, heading), heading).toBeDefined();
  });

  it("has no teaching voice, lesson tools or clean-screen rule, which belong to the voice", () => {
    for (const voiceRule of ["show_page", "keep_teaching", "build_parts", "HOW TO EXPLAIN", "TEACHING A DOCUMENT", "A new topic gets a clean screen"]) expect(builder).not.toContain(voiceRule);
  });
});
