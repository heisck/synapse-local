import { describe, expect, it } from "vitest";
import { formatPlanText } from "@/lib/plan/format-plan-text";

describe("formatPlanText", () => {
  it("removes em-dashes, clause en-dashes, double-hyphens, and decorative horizontal rules", () => {
    const input = [
      "Assets — resources owned by the business — always balance liabilities.",
      "---",
      "Debit increases assets – credit increases equity -- never skip a side.",
    ].join("\n");
    const output = formatPlanText(input);
    expect(output).not.toContain("—");
    expect(output).not.toContain("–");
    expect(output).not.toContain("---");
    expect(output).not.toContain("--");
    expect(output).toContain("Assets, resources owned by the business, always balance liabilities.");
  });

  it("preserves normal hyphenated words, KaTeX math minus signs, and code spans untouched", () => {
    const input = "Double-entry bookkeeping obeys $A - L = E$ and `a -- b` in code.";
    const output = formatPlanText(input);
    expect(output).toContain("Double-entry");
    expect(output).toContain("$A - L = E$");
    expect(output).toContain("`a -- b`");
  });
});
