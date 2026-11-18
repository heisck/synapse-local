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
