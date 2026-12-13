// @vitest-environment jsdom
import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { PlanRichText } from "@/components/plan/plan-rich-text";
import { RichText } from "@/components/workspace/teaching-blocks";

describe("Rich text nested KaTeX inside bold", () => {
  afterEach(() => {
    cleanup();
  });

  it("renders inline KaTeX math inside bold labels in both PlanRichText and workspace RichText", () => {
    const sample = "- **Row $i$:** the row below it.\n- **$m$ (the multiplier):** the number that makes zero appear.";

    const planView = render(<PlanRichText text={sample} />);
    expect(planView.container.querySelectorAll("strong .katex").length).toBeGreaterThanOrEqual(2);
    expect(planView.container.textContent).not.toContain("$i$");
    expect(planView.container.textContent).not.toContain("$m$");
    cleanup();

    const wsView = render(<RichText text={sample} />);
    expect(wsView.container.querySelectorAll("strong .katex").length).toBeGreaterThanOrEqual(2);
    expect(wsView.container.textContent).not.toContain("$i$");
    expect(wsView.container.textContent).not.toContain("$m$");
  });
});
