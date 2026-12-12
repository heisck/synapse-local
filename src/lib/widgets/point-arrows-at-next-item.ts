/** A box on the page, as getBoundingClientRect gives it. */
export interface ArrowRect { top: number; bottom: number; left: number; right: number }

/**
 * How far to turn an arrow-only element so it points at the item after it: 90 when that item starts below it (a row
 * that wrapped on a narrow box, or a stack), 180 when it sits to its left, 0 when the glyph already points the right
 * way. null when the text is not one arrow. Owner, 2026-12-12: on a small screen the next stage of a flow drops below,
 * so its arrow must point down; models draw the flow once, for whatever width they imagined.
 * Self-contained: widget pages run its source text (`pointArrowsAtNextItemScript`).
 */
export function arrowTurn(text: string, arrow: ArrowRect, next: ArrowRect): number | null {
  const POINTS: Record<string, number> = { "→": 0, "⟶": 0, "➜": 0, "➔": 0, "➝": 0, "⇒": 0, "->": 0, "=>": 0, "↓": 90, "⬇": 90, "⇓": 90 };
  const base = POINTS[text.trim()];
  if (base === undefined) return null;
  const below = next.top >= arrow.bottom - 1;
  const target = below ? 90 : (next.left + next.right) / 2 >= (arrow.left + arrow.right) / 2 ? 0 : 180;
  return (target - base + 360) % 360;
}

/**
 * An arrow's box before our turn: a bounding box includes rotation, so a stack-stretched arrow (210 px wide) turned
 * 90° measured 210 px tall, overlapped its next item, picked another and turned back, every half second (2026-12-12
 * replay). A quarter turn about the centre swaps width and height; a half turn keeps the box. Self-contained.
 */
export function unturnedRect(el: HTMLElement): ArrowRect {
  const r = el.getBoundingClientRect();
  if (!/^(90|270)$/.test(el.dataset.synapseArrowTurn || "")) return { top: r.top, bottom: r.bottom, left: r.left, right: r.right };
  const x = (r.left + r.right) / 2, y = (r.top + r.bottom) / 2;
  return { top: y - r.width / 2, bottom: y + r.width / 2, left: x - r.height / 2, right: x + r.height / 2 };
}

/**
 * The item an arrow points at: its next shown sibling that does not share its spot. The scene runtime stacks parts that
 * are never on together into one grid cell (`synapse-scene-stack`), so Luna's "arrow of scene 1" shared a cell with
 * "node of scene 2" and was turned to point back at it (2026-12-12); an arrow at the end of such a stack points at what
 * follows the stack. Self-contained: widget pages run its source text.
 */
export function nextItemAfter(el: Element, own: ArrowRect): Element | null {
  const overlaps = (r: DOMRect) => r.left < own.right - 1 && r.right > own.left + 1 && r.top < own.bottom - 1 && r.bottom > own.top + 1;
  for (let at: Element = el; at.parentElement; at = at.parentElement) {
    for (let next = at.nextElementSibling; next; next = next.nextElementSibling) {
      if (/^(SCRIPT|STYLE|TEMPLATE)$/.test(next.tagName)) continue;
      const r = next.getBoundingClientRect();
      if ((r.width > 0 || r.height > 0) && !overlaps(r)) return next;
    }
    if (!at.parentElement.classList.contains("synapse-scene-stack")) return null;
  }
  return null;
}

/**
 * Turns every arrow under `root` to point at its next item. Arrows are elements with no children whose whole text is
 * one arrow, laid out by a flex or grid parent. Writes only when a turn changes, so its own writes settle at once.
 * Self-contained, with its helpers passed in: widget pages run its source text, and ui-spec rows call it directly.
 */
export function pointArrowsIn(root: Element, turnFor: typeof arrowTurn, nextOf: typeof nextItemAfter, rectOf: typeof unturnedRect): void {
  const all = root.getElementsByTagName("*");
  if (all.length > 600) return;
  for (const el of Array.from(all) as HTMLElement[]) {
    if (el.childElementCount || (el.textContent || "").length > 4 || !el.parentElement || el.namespaceURI !== "http://www.w3.org/1999/xhtml") continue;
    const r = el.getBoundingClientRect();
    if ((!r.width && !r.height) || !/flex|grid/.test(getComputedStyle(el.parentElement).display)) continue;
    const own = rectOf(el);
    const next = nextOf(el, own);
    if (!next) continue;
    const turn = turnFor(el.textContent || "", own, next.getBoundingClientRect());
    if (turn === null || el.dataset.synapseArrowTurn === String(turn)) continue;
    el.dataset.synapseArrowTurn = String(turn);
    el.style.rotate = turn ? turn + "deg" : "";
  }
}

/**
 * The script a widget page runs to keep its arrows pointing at the next item as the layout changes: on load, when the
 * frame resizes or the fit zooms, and when scenes or the widget's own script change the page. It only turns the arrow
 * (CSS rotate, which composes with the widget's own transform and moves no other box), so it can't feed the zoom fit.
 */
export function pointArrowsAtNextItemScript(): string {
  return `(() => {
  const arrowTurn = ${arrowTurn.toString()};
  const nextItemAfter = ${nextItemAfter.toString()};
  const unturnedRect = ${unturnedRect.toString()};
  const pointArrowsIn = ${pointArrowsIn.toString()};
  const point = () => { if (document.body) pointArrowsIn(document.body, arrowTurn, nextItemAfter, unturnedRect); };
  let queued = false;
  const soon = () => { if (!queued) { queued = true; requestAnimationFrame(() => { queued = false; point(); }); } };
  addEventListener("load", () => {
    point();
    new ResizeObserver(soon).observe(document.body);
    addEventListener("resize", soon);
    new MutationObserver(soon).observe(document.body, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ["style", "class", "data-scene", "hidden"] });
  });
})();`;
}
