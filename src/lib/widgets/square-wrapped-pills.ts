/**
 * Models draw labels as pills (`border-radius: 999px`) sized for the width they imagined. On a narrower box the words
 * wrap and the pill becomes a lumpy rounded blob (owner, p4g "1. SCANNER (LEXICAL ANALYSIS)", 2026-12-12). This turns
 * any pill whose text runs to more than one line into a rounded rectangle, and gives it its own radius back once the
 * words fit on one line again. Circles (about as wide as tall) are left round.
 * Self-contained: widget pages run its source text (`squareWrappedPillsScript`).
 */
export function squareWrappedPills(root: Element): void {
  const all = root.getElementsByTagName("*");
  if (all.length > 600) return;
  for (const el of Array.from(all) as HTMLElement[]) {
    if (el.namespaceURI !== "http://www.w3.org/1999/xhtml") continue;
    const width = el.offsetWidth, height = el.offsetHeight;
    if (!width || !height) continue;
    const squared = el.dataset.synapsePillRadius !== undefined;
    const style = getComputedStyle(el);
    if (!squared) {
      const given = style.borderTopLeftRadius;
      const radius = given.endsWith("%") ? (parseFloat(given) / 100) * height : parseFloat(given);
      if (!(radius >= height / 2 - 1) || width < 1.5 * height) continue;
    }
    const fontSize = parseFloat(style.fontSize) || 16;
    const line = style.lineHeight === "normal" ? fontSize * 1.2 : parseFloat(style.lineHeight) || fontSize * 1.2;
    const inner = el.clientHeight - parseFloat(style.paddingTop) - parseFloat(style.paddingBottom);
    const wrapped = inner > line * 1.5;
    if (wrapped && !squared) {
      el.dataset.synapsePillRadius = el.style.borderRadius;
      el.style.borderRadius = "12px";
    } else if (!wrapped && squared) {
      el.style.borderRadius = el.dataset.synapsePillRadius ?? "";
      delete el.dataset.synapsePillRadius;
    }
  }
}

/**
 * The script a widget page runs to keep wrapped pills square-cornered as the layout changes: on load, when the frame
 * resizes or the fit zooms, and when scenes or the widget's own script change the page. Only the radius changes, which
 * moves no box, so it can't feed the zoom fit.
 */
export function squareWrappedPillsScript(): string {
  return `(() => {
  const squareWrappedPills = ${squareWrappedPills.toString()};
  const check = () => { if (document.body) squareWrappedPills(document.body); };
  let queued = false;
  const soon = () => { if (!queued) { queued = true; requestAnimationFrame(() => { queued = false; check(); }); } };
  addEventListener("load", () => {
    check();
    new ResizeObserver(soon).observe(document.body);
    addEventListener("resize", soon);
    new MutationObserver(soon).observe(document.body, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ["class", "data-scene", "hidden"] });
  });
})();`;
}
