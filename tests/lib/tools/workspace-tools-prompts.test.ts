import { MEDIUM_BY_CONTENT } from "@/lib/tools/teaching-prompt";
import { describe, expect, it } from "vitest";
import { WORKSPACE_TOOLS, buildTalkerSystemPrompt, buildWorkspaceSystemPrompt } from "@/lib/tools/workspace-tools";

describe("teaching prompt", () => {
  it("shows a working lab in the put_elements description", async () => {
    const put = WORKSPACE_TOOLS.find((tool) => tool.name === "put_elements")!;
    const lab = JSON.parse(put.description.split("A lab (slider, live page and live code): ")[1].split(".\n")[0]);
    const { checkWidgetSpec } = await import("@/lib/widgets/check-widget-spec");
    expect(checkWidgetSpec(lab)).toMatchObject({ ok: true });
  });

  it("ends both ui spec examples with state, so a copied call closes shallow (2026-12-09: haiku broke the deep close after a last Code $template in 5 of 8 runs)", () => {
    const put = WORKSPACE_TOOLS.find((tool) => tool.name === "put_elements")!;
    const lab = JSON.parse(put.description.split("A lab (slider, live page and live code): ")[1].split(".\n")[0]);
    const stack = JSON.parse(put.description.split("ui spec (a stack the learner pushes and pops): ")[1].split(".\n")[0]);
    for (const spec of [lab, stack]) expect(Object.keys(spec).at(-1)).toBe("state");
  });
});

describe("teaching prompt: quizzes and guided solving", () => {
  it("holds the owner's teaching rules once each: running story, analogy table, letter anchors, medium by content, brevity", () => {
    const prompt = buildWorkspaceSystemPrompt();
    for (const rule of ["CONNECTED LEARNING", "not a table matching story to parts", "memory anchor made from letters already in the term", "Be brief: one clear sentence", "a code trace", "a worked example with the learner's numbers", "a tree or ladder Diagram", "When a brief names a medium, build that one"])
      expect(prompt.split(rule)).toHaveLength(2);
    for (const [content, medium] of MEDIUM_BY_CONTENT) expect(prompt).toContain(`${content}: ${medium}`);
  });


  it("changes only with the quiz setting, and never quizzes after each part either way (decision 40)", () => {
    const off = buildWorkspaceSystemPrompt();
    const on = buildWorkspaceSystemPrompt({ quizAfterTopic: true });
    expect(on).not.toBe(off);
    for (const prompt of [on, off]) expect(prompt).not.toMatch(/After each part|quiz after each part/);
  });

  it("keeps out the rules taken out after evals: the analogy table, step buttons, landing checks", () => {
    const prompt = buildWorkspaceSystemPrompt();
    expect(prompt).not.toContain("two-column table");
    expect(prompt).not.toMatch(/Step button|buttons that do the steps/);
    expect(prompt).not.toContain("Check that it landed");
  });
});

describe("talker prompt", () => {
  // pick-talker-model reads the brief: "nothing to build" and "end the session" are words it looks for.
  it("answers with no tools and ends with a brief in the words the app reads", () => {
    const prompt = buildTalkerSystemPrompt();
    expect(prompt).not.toContain("put_elements");
    for (const contract of ["<brief>medium: the medium. What to show and why</brief>", "<brief>nothing to build</brief>", "<brief>end the session</brief>"]) expect(prompt).toContain(contract);
  });

  it("changes only with the quiz setting", () => {
    expect(buildTalkerSystemPrompt({ quizAfterTopic: true })).not.toBe(buildTalkerSystemPrompt());
  });
});
