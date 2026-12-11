import { describe, expect, it } from "vitest";
import { KEEP_TEACHING_PROMPT, NEXT_PART_STARTS_SPOKEN, NO_RECAP, STALLED_LESSON_PROMPT } from "@/lib/tools/lesson-pacing";

describe("lesson pacing", () => {
  it("tells a lesson turn the page starts to speak before it builds, with no recap (haiku, r7 eval)", () => {
    expect(KEEP_TEACHING_PROMPT.startsWith("(Not spoken: go on with the lesson")).toBe(true);
    expect(KEEP_TEACHING_PROMPT).toContain(NEXT_PART_STARTS_SPOKEN);
    expect(KEEP_TEACHING_PROMPT).toContain(NO_RECAP);
    expect(NEXT_PART_STARTS_SPOKEN).toContain("say one short spoken sentence about it before you build any box");
    expect(KEEP_TEACHING_PROMPT.endsWith(")")).toBe(true);
  });

  it("tells a lesson turn after a talk-only one to teach the next untaught slide (gpt-6-luna, l6 and l7 evals)", () => {
    expect(STALLED_LESSON_PROMPT.startsWith("(Not spoken: your last turn only talked and the lesson did not move")).toBe(true);
    expect(STALLED_LESSON_PROMPT).toContain("teach the next slide you have not taught yet");
    expect(STALLED_LESSON_PROMPT).toContain(NEXT_PART_STARTS_SPOKEN);
    expect(STALLED_LESSON_PROMPT).toContain(NO_RECAP);
    expect(STALLED_LESSON_PROMPT.endsWith(")")).toBe(true);
  });
});
