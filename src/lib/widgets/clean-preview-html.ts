/**
 * The Preview component shows the model's HTML and CSS as a page. Its iframe is sandboxed without scripts, so nothing in
 * it can run; this also removes what could still act without a script (a meta refresh moving the frame, a base or link
 * pulling in other files, nested frames and plugins) and inline event handlers, so the preview is only what it shows.
 */
const REMOVED = "script, meta, base, link, iframe, frame, frameset, object, embed, portal, noscript, template";

export function cleanPreviewHtml(html: string): string {
  const doc = new DOMParser().parseFromString(`<body>${html}</body>`, "text/html");
  doc.querySelectorAll(REMOVED).forEach((node) => node.remove());
  doc.body.querySelectorAll("*").forEach((element) => {
    for (const attribute of [...element.attributes]) {
      const name = attribute.name.toLowerCase();
      if (name.startsWith("on") || ((name === "href" || name === "src" || name === "action" || name === "formaction") && !/^\s*(https:|#|data:image\/)/i.test(attribute.value))) {
        element.removeAttribute(attribute.name);
      }
    }
    if (element instanceof HTMLAnchorElement) element.removeAttribute("target");
  });
  return doc.body.innerHTML;
}

/** CSS can't leave its style element through `</style`; @import is dropped (it would fetch another file). */
export const cleanPreviewCss = (css: string) => css.replace(/<\/style/gi, "").replace(/@import[^;]*;?/gi, "");
