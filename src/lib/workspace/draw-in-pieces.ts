/**
 * Phase 8 decision 11: a part the voice has just reached draws in. Its pieces appear one after another in reading
 * order over about 0.6 s, so the eye follows the build instead of meeting a finished box.
 *
 * Self-contained on purpose: build-widget-document puts `drawInPieces.toString()` into each widget's frame, where no
 * imports exist. Plain JavaScript only inside the function body.
 */
export function drawInPieces(root: Element, delayMs = 0): number {
  const win = root.ownerDocument.defaultView;
  if (!win || win.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return 0;
  // Step down through wrappers with one child: the pieces are the first level with several.
  let container: Element = root;
  for (let depth = 0; depth < 8 && container.children.length === 1; depth += 1) container = container.children[0];
  const skip = new Set(["SCRIPT", "STYLE", "TEMPLATE", "LINK", "META"]);
  const pieces = Array.from(container.children).filter((el) => {
    if (skip.has(el.tagName)) return false;
    const rect = el.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
  });
  if (!pieces.length) pieces.push(container);
  // Reading order: rows from the top, then left to right within a row (8 px tolerance for baseline differences).
  const at = new Map(pieces.map((el) => [el, el.getBoundingClientRect()] as const));
  pieces.sort((a, b) => {
    const ra = at.get(a)!, rb = at.get(b)!;
    return Math.abs(ra.top - rb.top) > 8 ? ra.top - rb.top : ra.left - rb.left;
  });
  const step = Math.min(120, 480 / pieces.length);
  let started = 0;
  pieces.forEach((el, index) => {
    if (typeof (el as HTMLElement).animate !== "function") return;
    (el as HTMLElement).animate(
      [{ opacity: 0, transform: "translateY(6px)" }, { opacity: 1, transform: "none" }],
      { duration: 240, delay: delayMs + index * step, easing: "cubic-bezier(0.2, 0, 0, 1)", fill: "backwards" },
    );
    started += 1;
  });
  return started;
}
