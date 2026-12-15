import { describe, expect, it } from "vitest";
import { WORKSPACE_TOOLS, buildWorkspaceSystemPrompt } from "@/lib/tools/workspace-tools";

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
