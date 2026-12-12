import { describe, expect, it } from "vitest";
import { describeBoxAsText, describeHtmlAsText, describeSpecAsText, describeWidgetScene } from "@/lib/workspace/describe-box-as-text";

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

describe("describeWidgetScene", () => {
  // p4g's compiler_stages, cut down: four scenes, nested parts, a void tag and a self-closed SVG shape inside a scene.
  const stages = `<style>.chip{border-radius:999px}</style><div class="stage-wrap">
    <h3>Compiler stages</h3>
    <div data-scene="1"><div class="badge">1. Scanner</div><p>Breaks <code>total = 2 + 3</code><br> into tokens</p></div>
    <div data-scene="2"><div class="badge">2. Parser</div><svg><circle r="4"/><text>=</text></svg><p>Builds a tree</p></div>
    <div data-scene='3+'><div><div>3. Semantic analysis</div></div><img src="x.png"><p>Checks types</p></div>
    <div data-scene=4>4. Code generation</div>
    <p>Always shown</p>
  </div><script>synapse.on("highlight", () => {}); synapse.on('reset', () => {});</script>`;

  it("reads only scene 1's words, not the later scenes', p4g 2026-12-12", () => {
    const { text, scenes } = describeWidgetScene(stages);
    expect(text).toContain("1. Scanner");
    expect(text).toContain("Always shown");
    expect(text).not.toMatch(/Parser|Semantic|Code generation/);
    expect(scenes).toBe(4);
  });

  it("reads a later scene, keeping parts marked to stay on from an earlier one", () => {
    const { text } = describeWidgetScene(stages, 4);
    expect(text).toContain("3. Semantic analysis");
    expect(text).toContain("4. Code generation");
    expect(text).not.toMatch(/Scanner|Parser/);
  });

  it("lists the scene command and the widget's own commands", () => {
    expect(describeWidgetScene(stages).commands).toEqual(["scene", "highlight", "reset"]);
    expect(describeWidgetScene("<p>No scenes</p>")).toEqual({ text: "No scenes", scenes: 0, commands: [] });
  });

  it("tells the reader a widget has more scenes than the one described", () => {
    expect(describeBoxAsText(box("widget", stages))).toMatch(/^scene 1 of 4: Compiler stages · 1\. Scanner/);
  });

  it("keeps reading after an unclosed scene part instead of dropping the rest of the page", () => {
    expect(describeWidgetScene('<div data-scene="2"><p>later').text).toBe("");
    expect(describeWidgetScene('<p>first</p><div data-scene="2">later</div><p>after</p>').text).toBe("first · after");
  });
});
