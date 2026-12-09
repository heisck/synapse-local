import { describe, expect, it } from "vitest";
import { describeBoxAsText, describeHtmlAsText, describeSpecAsText } from "@/lib/workspace/describe-box-as-text";

const box = (kind: string, content = "", data?: unknown) => ({ kind, title: "", content, data }) as Parameters<typeof describeBoxAsText>[0];

describe("describeBoxAsText", () => {
  it("reads prose without Markdown marks or table rules", () => {
    expect(describeBoxAsText(box("text", "## Stacks\n- **Last** in, first out\n\n| op | cost |\n|---|---|\n| push | O(1) |"))).toBe("Stacks / Last in, first out / op | cost / push | O(1)");
  });

  it("gives maths as LaTeX, the first lines of code, and names the slide", () => {
    expect(describeBoxAsText(box("equation", " x^2-5x+6=0 "))).toBe("x^2-5x+6=0");
    expect(describeBoxAsText(box("code", "def f(x):\n  return x\n\nprint(f(2))\nmore()"))).toBe("code: def f(x): /   return x / ");
    expect(describeBoxAsText(box("slide"))).toBe("the open document page");
  });

  it("reads a ui spec from the root down, with state values filled in and urls, colours and page HTML left out", () => {
    const spec = {
      root: "main", state: { stack: [3, 7], pad: 8 },
      elements: {
        main: { type: "Stack", props: { gap: "md" }, children: ["h", "view", "code", "page", "push", "orphan_missing"] },
        h: { type: "Heading", props: { text: "Push and pop", level: 2 } },
        view: { type: "ArrayView", props: { items: { $state: "/stack" }, label: "Stack", layout: "stack" } },
        code: { type: "Code", props: { code: { $template: "td { padding: ${/pad}px; }" } } },
        page: { type: "Preview", props: { html: "<p>page words</p>" } },
        push: { type: "Button", props: { label: "Push", variant: "primary" } },
        unused: { type: "Text", props: { text: "Not reachable" } },
      },
    };
    expect(describeSpecAsText(spec)).toBe("Push and pop · 3 · 7 · Stack · td { padding: 8px; } · Push");
  });

  it("reads shorthand boxes: a picture's alt and caption, a quiz's questions, a diagram's labels", () => {
    expect(describeBoxAsText(box("image", "", { root: "main", elements: { main: { type: "Image", props: { url: "https://upload.wikimedia.org/x.jpg", alt: "A heart", caption: "Four chambers", credit: "CC" } } } }))).toBe("A heart · Four chambers");
    expect(describeBoxAsText(box("quiz", "", { root: "q", elements: { q: { type: "Quiz", props: { questions: [{ question: "2+2?", options: ["3", "4"], answer: 1, explanation: "Count" }] } } } }))).toBe("2+2? · 3 · 4");
    expect(describeBoxAsText(box("diagram", "", { root: "d", elements: { d: { type: "Diagram", props: { nodes: [{ id: "a", label: "Root" }, { id: "b" }], edges: [{ from: "a", to: "b" }] } } } }))).toBe("Root");
  });

  it("reads a widget's visible words, not its scripts or styles", () => {
    expect(describeHtmlAsText("<style>p{color:red}</style><h2>Binary search</h2><p>Low&nbsp;=&nbsp;0 &amp; high = 9</p><button>Step</button><script>let secret = 1;</script><!-- note -->")).toBe("Binary search · Low = 0 & high = 9 · Step");
  });

  it("cuts long text, and copes with an empty or malformed spec", () => {
    expect(describeBoxAsText(box("text", "word ".repeat(100)), 30)).toMatch(/^.{29}…$/);
    expect(describeSpecAsText({})).toBe("");
    expect(describeSpecAsText({ root: "a", elements: { a: { children: ["a"], props: { text: "loop" } } } })).toBe("loop");
    expect(describeSpecAsText(null)).toBe("");
    expect(describeBoxAsText(box("widget", ""))).toBe("");
  });
});
