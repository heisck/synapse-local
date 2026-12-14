// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { cleanPreviewCss, cleanPreviewHtml } from "@/lib/widgets/clean-preview-html";

describe("cleanPreviewHtml", () => {
  it("keeps ordinary page markup as it is", () => {
    const html = '<table><tr><th>Name</th></tr><tr><td style="color:red">Kofi</td></tr></table><img src="https://upload.wikimedia.org/a.png" alt="a">';
    expect(cleanPreviewHtml(html)).toBe(html.replace("<table>", "<table><tbody>").replace("</table>", "</tbody></table>"));
  });

  it("removes what could act without a script: refresh, base, links, frames, plugins and scripts", () => {
    const hostile = '<meta http-equiv="refresh" content="0;url=https://evil.example"><base href="https://evil.example/"><link rel="stylesheet" href="https://evil.example/x.css"><iframe src="https://evil.example"></iframe><object data="x"></object><embed src="x"><script>alert(1)</script><p>kept</p>';
    expect(cleanPreviewHtml(hostile)).toBe("<p>kept</p>");
  });

  it("drops event handlers, javascript and http links, and link targets", () => {
    const out = cleanPreviewHtml('<a href="javascript:alert(1)" target="_top" onclick="x()">a</a><img src="http://tracker.example/p.gif" onerror="x()"><a href="https://example.com">ok</a><img src="data:image/png;base64,AA">');
    expect(out).toBe('<a>a</a><img><a href="https://example.com">ok</a><img src="data:image/png;base64,AA">');
  });

  it("checks every address attribute: SVG xlink:href, video poster and table background, and drops srcset lists", () => {
    const out = cleanPreviewHtml('<svg><a xlink:href="javascript:alert(1)"><text>t</text></a></svg><video poster="http://tracker.example/p.jpg"></video><table background="http://tracker.example/b.png"></table><img src="https://a.example/x.png" srcset="http://tracker.example/1x.png 1x">');
    expect(out).not.toMatch(/javascript|tracker\.example|srcset/);
    expect(out).toContain('<img src="https://a.example/x.png">');
  });
});

describe("cleanPreviewCss", () => {
  it("can't close its style element or import other files", () => {
    expect(cleanPreviewCss('@import url("https://evil.example/a.css"); td{padding:4px}</style><script>')).toBe(" td{padding:4px}><script>");
  });
});
