// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { render } from "@testing-library/react";
import { PagePreview } from "@/components/widgets/page-preview";

describe("PagePreview", () => {
  it("draws in a frame where scripts can never run, with a CSP that blocks loading anything but https pictures", () => {
    const { container } = render(<PagePreview html="<p>hi</p>" css="p{color:red}" />);
    const frame = container.querySelector("iframe")!;
    expect(frame.getAttribute("sandbox")).toBe("allow-same-origin");
    expect(frame.getAttribute("srcdoc")).toContain("default-src 'none'; style-src 'unsafe-inline'; img-src https: data:");
  });

  it("writes cleaned content and the CSS into the frame, and updates it in place", () => {
    const { container, rerender } = render(<PagePreview html="<p>one</p><script>x()</script>" css="p{padding:4px}" />);
    const frame = container.querySelector("iframe")!;
    const doc = frame.contentDocument!;
    doc.open(); doc.write('<html><head><style id="preview-css"></style></head><body></body></html>'); doc.close();
    frame.dispatchEvent(new Event("load"));
    rerender(<PagePreview html="<p>two</p><script>x()</script>" css="p{padding:9px}" />);
    expect(doc.body.innerHTML).toBe("<p>two</p>");
    expect(doc.getElementById("preview-css")!.textContent).toBe("p{padding:9px}");
  });
});
