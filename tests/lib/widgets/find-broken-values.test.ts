// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { brokenValueWatchScript, findBrokenValues } from "@/lib/widgets/find-broken-values";

const scan = (html: string) => {
  document.body.innerHTML = html;
  return findBrokenValues(document.body);
};

describe("findBrokenValues", () => {
  it("finds NaN, Infinity and [object Object] in shown text, quoting where", () => {
    expect(scan("<p>Total: NaN</p><b>Speed -Infinity m/s</b><span>Item [object Object]</span>")).toEqual([
      'NaN in "Total: NaN"', '-Infinity in "Speed -Infinity m/s"', '[object Object] in "Item [object Object]"',
    ]);
  });

  it("counts undefined and null only where a value goes", () => {
    expect(scan("<p>Score: undefined</p><td>null</td><p>x = null</p>")).toEqual(['undefined in "Score: undefined"', 'null in "null"', 'null in "x = null"']);
    expect(scan("<p>In JavaScript a missing value is undefined, and null means empty on purpose.</p>")).toEqual([]);
  });

  it("skips code, maths, hidden text and words that merely contain the letters", () => {
    expect(scan("<pre>let x = NaN</pre><code>null</code><span class='katex'>NaN</span><p hidden>Total: NaN</p><p style='display:none'>NaN</p><p>NaNa and Infinityx</p><p>Number.NaN</p>")).toEqual([]);
    expect(scan("<p style='font-family: ui-monospace'>Total: NaN</p>")).toEqual([]);
  });

  it("stops at the limit, shortens a long line, and returns nothing for an empty page", () => {
    expect(scan("<p>NaN</p>".repeat(5))).toHaveLength(3);
    const [long] = scan(`<p>${"word ".repeat(30)}Total: NaN ${"tail ".repeat(30)}</p>`);
    expect(long).toMatch(/^NaN in "….{20,}…"$/);
    expect(scan("")).toEqual([]);
  });

  it("builds a watch script that compiles and carries the finder", () => {
    const script = brokenValueWatchScript();
    expect(() => new Function(script)).not.toThrow();
    expect(script).toContain('type: "broken"');
  });
});
