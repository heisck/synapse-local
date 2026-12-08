"use client";

import { useCallback, useEffect, useRef } from "react";
import { cleanPreviewCss, cleanPreviewHtml } from "@/lib/widgets/clean-preview-html";

const PREVIEW_CSP = "default-src 'none'; style-src 'unsafe-inline'; img-src https: data:; font-src data:";
const SHELL = `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${PREVIEW_CSP}"><style>html{color-scheme:light}body{margin:12px;font:16px/1.4 system-ui,sans-serif;color:#111;background:#fff}a{pointer-events:none}</style><style id="preview-css"></style></head><body></body></html>`;

/**
 * HTML and CSS drawn like a browser page (white page, the browser's own default styles), e.g. the result of the code
 * beside it. Scripts never run: the frame is sandboxed without allow-scripts. allow-same-origin lets this page write the
 * content in and read its height, so a slider changing the CSS updates the page in place, without a reload or flash.
 */
export function PagePreview({ html, css = "", height }: { html: string; css?: string; height?: number }) {
  const frameRef = useRef<HTMLIFrameElement>(null);
  const draw = useCallback(() => {
    const doc = frameRef.current?.contentDocument;
    if (!doc?.body || !doc.getElementById("preview-css")) return;
    doc.getElementById("preview-css")!.textContent = cleanPreviewCss(css);
    doc.body.innerHTML = cleanPreviewHtml(html);
    if (!height && frameRef.current) frameRef.current.style.height = `${Math.min(Math.max(doc.documentElement.scrollHeight, 40), 900)}px`;
  }, [html, css, height]);
  useEffect(draw, [draw]);
  return (
    <iframe
      ref={frameRef}
      title="Page preview"
      sandbox="allow-same-origin"
      srcDoc={SHELL}
      onLoad={draw}
      data-page-preview=""
      style={height ? { height } : undefined}
      className="block w-full rounded-lg border border-border bg-white"
    />
  );
}
