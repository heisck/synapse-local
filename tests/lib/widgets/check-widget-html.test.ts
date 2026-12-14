import { describe, expect, it } from "vitest";
import { checkWidgetHtml } from "@/lib/widgets/check-widget-html";

const refusal = (html: string) => {
  const result = checkWidgetHtml(html);
  if (result.ok) throw new Error("expected the widget to be refused");
  return result.error;
};
const notes = (html: string) => {
  const result = checkWidgetHtml(html);
  if (!result.ok) throw new Error(result.error);
  return result.notes;
};

describe("checkWidgetHtml", () => {
  it("accepts a working drawn widget with no notes", () => {
    expect(notes('<svg viewBox="0 0 10 10"><circle r="4"/></svg><button id=b>Step</button><script>let n = 0; b.onclick = () => { n += 1; };</script>')).toEqual([]);
  });

  it("refuses a script that does not compile, naming the script and its line", () => {
    expect(refusal("<script>ok()</script><script>\nconst a = 1;\nif (a { go(); }\n</script>"))
      .toMatch(/^The widget was not drawn: script 2, line 3 does not compile: .+\. Fix it and call put_elements again\.$/);
  });

  it("compiles without running: a script that would loop forever or throw is accepted", () => {
    expect(checkWidgetHtml("<canvas></canvas><script>while (true) {}</script><script>throw new Error('x')</script>").ok).toBe(true);
  });

  it("refuses a page longer than a widget may be, before any pattern runs over it", () => {
    const check = checkWidgetHtml(`<svg></svg>${"<input>".repeat(30_000)}`);
    expect(check.ok).toBe(false);
    expect(!check.ok && check.error).toMatch(/210011 characters; keep it under 30000/);
  });

  it("refuses a script loaded from a file, which the sandbox blocks", () => {
    expect(refusal('<script src="https://cdn.example/lib.js"></script>')).toMatch(/script 1 loads a file \(src=…\), which the widget sandbox blocks/);
  });

  it("skips modules, JSON and template blocks, and handles a page with no script", () => {
    expect(checkWidgetHtml('<script type="module">import x from "./x.js"</script><script type="application/json">{"a":</script><svg></svg>').ok).toBe(true);
    expect(notes("<p>Hello</p>")).toEqual([]);
    expect(notes("")).toEqual([]);
  });

  it("notes network use, viewport units and a typing-only page with nothing drawn", () => {
    expect(notes("<div style='height:100vh'></div><script>fetch('/x')</script>")).toEqual([
      expect.stringMatching(/reach the network/),
      expect.stringMatching(/100vh\/100vw/),
    ]);
    expect(notes("<label>Your answer <input type=text></label><button>Check</button>")).toEqual([expect.stringMatching(/has to type into it, and nothing is drawn/)]);
    expect(notes("<input type=range><svg></svg>")).toEqual([]);
    expect(notes("<textarea></textarea><canvas></canvas>")).toEqual([]);
  });
});
