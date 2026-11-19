// @vitest-environment jsdom
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { TeachingBlocks } from "@/components/workspace/teaching-blocks";

describe("TeachingBlocks", () => {
  it("renders a markdown table with a header row and escaped pipes", () => {
    render(<TeachingBlocks text={"| Term | Meaning |\n| --- | --- |\n| a \\| b | either |"} />);
    expect(screen.getAllByRole("columnheader").map((th) => th.textContent)).toEqual(["Term", "Meaning"]);
    expect(screen.getByRole("cell", { name: "a | b" })).toBeTruthy();
  });

  it("typesets display maths with KaTeX and keeps a broken formula on screen instead of throwing", () => {
    const { container } = render(<TeachingBlocks text={"$$x^2 + 1$$\n\n\\[\\frac{1}{\\]"} />);
    expect(container.querySelectorAll(".katex-display").length).toBe(1);
    expect(container.textContent).toContain("\\frac{1}{");
  });

  it("shows a code block without its fences, even while the closing fence is still streaming", () => {
    const { container } = render(<TeachingBlocks text={"```py\nprint(1)\n"} />);
    expect(container.querySelector("code")?.textContent).toBe("print(1)");
  });

  it("renders a one-line fenced block and does not let a closing fence mid-line swallow later blocks", () => {
    const { container } = render(<TeachingBlocks text={"```x = 1```\n```js\nlet a = 1; ```\n| A | B |\n| --- | --- |\n| 1 | 2 |"} />);
    expect([...container.querySelectorAll("code")].map((code) => code.textContent)).toEqual(["x = 1", "let a = 1; "]);
    expect(screen.getAllByRole("columnheader")).toHaveLength(2);
  });
});

describe("RichText", () => {
  it("keeps prose as paragraphs between blocks, with inline maths, bold and a table", async () => {
    const { RichText } = await import("@/components/workspace/teaching-blocks");
    const { container } = render(<RichText text={"Use **this** with \\(a\\) and $b$, costs $5 and $6.\n\n$$x=1$$\n\n| a | b |\n| --- | --- |\n| 1 | 2 |\n\nDone."} />);
    expect(Array.from(container.querySelectorAll("p")).map((p) => p.textContent?.slice(0, 8))).toEqual([expect.stringContaining("Use this"), "Done."]);
    expect(container.querySelector("strong")?.textContent).toBe("this");
    expect(container.querySelectorAll("p .katex").length).toBe(2);
    // A price is not maths.
    expect(container.querySelector("p")?.textContent).toContain("$5 and $6");
    expect(container.querySelector(".katex-display")).toBeTruthy();
    expect(screen.getAllByRole("cell").map((td) => td.textContent)).toEqual(["1", "2"]);
  });
});
