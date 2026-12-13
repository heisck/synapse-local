/**
 * Centres what a box draws (owner, 2026-12-11: "if the model has generated some interactive something and that thing's
 * more left aligned, the system should automatically centre align it"). In r11, Haiku's three code cards sat at the
 * left of a full-screen box with about 70% of it empty. The layout is never changed: the content is measured where it
 * is drawn and shifted sideways, so a model's own layout, clicks and scenes keep working.
 */

export interface DrawnExtent { left: number; top: number; right: number; bottom: number }

/**
 * Where `root`'s content is really drawn, in viewport px: the union of its text, its pictures and controls, and any
 * element with a visible box (a card's border or background). Wrappers that only lay out others are not counted, so
 * a full-width row of three small cards measures as the cards.
 *
 * When `ignoreHidden` is false (default, used for layout centering), content hidden or faded out by a scene still
 * counts so revealing a later scene never shifts earlier ones. When `ignoreHidden` is true (used for floating caption
 * placement), `.synapse-scene-off` / `visibility: hidden` / `opacity: 0` elements are skipped so captions can use the
 * genuinely empty space on screen.
 *
 * Self-contained (widget pages run its source text), DOM only, and capped at `limit` elements.
 */
export function measureDrawnExtent(root: Element, limit = 800, ignoreHidden = false): DrawnExtent | null {
  const DRAWN_WHOLE = /^(IMG|SVG|CANVAS|VIDEO|INPUT|BUTTON|SELECT|TEXTAREA|IFRAME|PROGRESS|METER|svg)$/;
  let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity, seen = 0;
  const add = (rect: { left: number; top: number; right: number; bottom: number; width: number; height: number }) => {
    if (rect.width < 1 && rect.height < 1) return;
    left = Math.min(left, rect.left); top = Math.min(top, rect.top); right = Math.max(right, rect.right); bottom = Math.max(bottom, rect.bottom);
  };
  const visibleBox = (look: CSSStyleDeclaration) => {
    const alpha = (colour: string) => colour !== "transparent" && !/rgba\([^)]*,\s*0\)$/.test(colour) && !/\/\s*0\)$/.test(colour);
    if (look.backgroundImage && look.backgroundImage !== "none") return true;
    if (alpha(look.backgroundColor)) return true;
    if (look.boxShadow && look.boxShadow !== "none") return true;
    return ["Top", "Right", "Bottom", "Left"].some((side) => (parseFloat(look.getPropertyValue(`border-${side.toLowerCase()}-width`)) || 0) > 0 && look.getPropertyValue(`border-${side.toLowerCase()}-style`) !== "none" && alpha(look.getPropertyValue(`border-${side.toLowerCase()}-color`)));
  };
  const walk = (node: Node) => {
    if (seen++ > limit) return;
    if (node.nodeType === 3) {
      if (!node.textContent?.trim()) return;
      const range = document.createRange();
      range.selectNodeContents(node);
      const rect = range.getBoundingClientRect?.();
      if (rect) add(rect);
      return;
    }
    if (node.nodeType !== 1) return;
    const el = node as Element;
    if (/^(SCRIPT|STYLE|TEMPLATE|NOSCRIPT)$/.test(el.tagName)) return;
    const look = getComputedStyle(el);
    if (look.display === "none") return;
    if (ignoreHidden && (el.classList.contains("synapse-scene-off") || look.visibility === "hidden" || parseFloat(look.opacity) < 0.05)) return;
    if (DRAWN_WHOLE.test(el.tagName)) { add(el.getBoundingClientRect()); return; }
    if (el !== root && visibleBox(look)) { add(el.getBoundingClientRect()); return; }
    for (const child of Array.from(el.childNodes)) walk(child);
  };
  walk(root);
  return right > left ? { left, top, right, bottom } : null;
}

/**
 * How far to move content sideways so it sits in the middle of `view`: 0 when it already does (within `tolerance`
 * px), when it fills the view, or when it does not fit across (moving it would push part of it out of sight).
 */
export function centringShiftX(view: { left: number; right: number }, drawn: { left: number; right: number }, tolerance = 12): number {
  const slackLeft = drawn.left - view.left, slackRight = view.right - drawn.right;
  if (slackLeft < -0.5 || slackRight < -0.5) return 0;
  const shift = (slackRight - slackLeft) / 2;
  return Math.abs(shift) <= tolerance ? 0 : Math.round(shift);
}
