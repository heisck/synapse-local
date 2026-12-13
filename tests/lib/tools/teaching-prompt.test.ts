import { describe, expect, it } from "vitest";
import { buildBuilderPrompt, buildTeachingPrompt, buildVoicePrompt } from "@/lib/tools/teaching-prompt";

describe("buildTeachingPrompt", () => {
  it("keeps tool mechanics out of the spoken lesson (phase 8 r12: Haiku said a box was 'hidden again by the screen's layout rule')", () => {
    const prompt = buildTeachingPrompt({ quizAfterTopic: false });
    expect(prompt).toContain("Talk only about the subject: what a tool result tells you (a box hidden to make room, a refused call, a layout note) is for you to act on without a word to the learner.");
  });

  it("says the document's opening sentence is never the whole reply, in both the one-model and the voice prompt (p10l: gpt-6-luna stopped after it)", () => {
    for (const p of [buildTeachingPrompt({ quizAfterTopic: false }), buildVoicePrompt({ quizAfterTopic: false })]) {
      expect(p).toContain("then, in the same reply, show_page the slide to start from (slide 1 when the learner asks for the start) and teach it");
      expect(p).toContain("That sentence is never a whole reply");
      expect(p).not.toContain("from its title, then open it.");
    }
  });
});

describe("buildVoicePrompt (phase 8 decision 11)", () => {
  const prompt = buildVoicePrompt({ quizAfterTopic: false });

  it("teaches the parts protocol: plan with build_parts, show each with show_part, never describe a part before it shows", () => {
    expect(prompt).toContain("call build_parts once, where that topic begins in your speech");
    expect(prompt).toContain("call show_part where it should appear");
    expect(prompt).toContain("Never describe a part before its show_part");
    expect(prompt).toContain("show_part answers with what the box really shows (onScreen): talk about that, not your plan");
    expect(prompt).toContain("you never write boxes yourself");
    expect(prompt).toContain("Put in keep the boxes on screen that the new parts build on");
  });

  it("brings an earlier box back with show_earlier_boxes instead of planning it again (owner's screencast, 2026-12-12)", () => {
    expect(prompt).toContain("call show_earlier_boxes with its id; it comes back exactly as it was");
    expect(prompt).toContain("never plan it again");
  });

  it("lets the learner set the pace: when asked to wait after each section, it hands over and ends the reply (owner's screencast, 2026-12-12)", () => {
    for (const p of [prompt, buildTeachingPrompt({ quizAfterTopic: false })]) {
      expect(p).toContain("when they ask you to wait after each slide or section");
      expect(p).toContain("call no keep_teaching, say one short line that hands over");
      expect(p).toContain("Only when the learner has asked you to wait for them after each part");
    }
  });

  it("has the voice explain a slide in two or three sentences before planning it, so its speech covers writing the plan", () => {
    expect(prompt).toContain("explain its idea in two or three sentences");
    expect(prompt).toContain("your voice plays them while you write the plan, so the learner never waits in silence; then plan its parts with build_parts");
    expect(prompt).not.toContain("say one sentence about its idea");
  });

  it("keeps every teaching rule the one-model tutor has", () => {
    const tutor = buildTeachingPrompt({ quizAfterTopic: false });
    for (const rule of ["HOW TO EXPLAIN.", "CONNECTED LEARNING.", "EXPLAIN BY SHOWING.", "SOLVING A PROBLEM WITH THE LEARNER."]) {
      const section = tutor.split("\n").find((line) => line.startsWith(rule))!;
      expect(prompt).toContain(section);
    }
  });

  it("has none of the box-writing rules and no tool it cannot call", () => {
    for (const writing of ["put_elements", "data-scene=", "QUALITY.", "THE SCREEN IS YOUR WHOLE SPACE", "arrange_elements"]) expect(prompt).not.toContain(writing);
  });

  it("offers a quiz as a part, only after a topic when the setting is on", () => {
    expect(buildVoicePrompt({ quizAfterTopic: true })).toContain("then a quiz part (a quiz box of 2 or 3 multiple-choice questions");
    expect(prompt).toContain("Quiz only when the learner asks to be tested: then a quiz part");
  });

  it("cues scenes with control_element after saying each one", () => {
    expect(prompt).toContain("Once it is shown, say one or two sentences about it, then call control_element with command \"scene\"");
  });
});

describe("buildBuilderPrompt (phase 8 decision 11)", () => {
  const prompt = buildBuilderPrompt();

  it("says it is never heard and builds each planned part as one box, in order, touching nothing else", () => {
    expect(prompt).toContain("You are never heard");
    expect(prompt).toContain("Build each planned part as one box whose id is the part's id");
    expect(prompt).toContain("one put_elements call per part");
    expect(prompt).toContain("never hide, move or change another box");
  });

  it("has the box rules: each medium, scenes, the screen and quality", () => {
    for (const rule of ["- Levels or a hierarchy", "- A quiz: a quiz box", "SCENES. A demonstration is one box", "THE SCREEN.", "QUALITY. Every box teaches one thing", "a shown NaN or undefined"]) expect(prompt).toContain(rule);
  });

  it("has no teaching voice, lesson tools or clean-screen rule, which belong to the voice", () => {
    for (const voiceRule of ["show_page", "keep_teaching", "build_parts", "HOW TO EXPLAIN", "TEACHING A DOCUMENT", "A new topic gets a clean screen"]) expect(prompt).not.toContain(voiceRule);
  });
});
