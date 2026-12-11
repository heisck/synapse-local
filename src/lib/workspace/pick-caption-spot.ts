/**
 * Where the floating caption sits on the board (owner, 2026-12-11: "you can even isolate the message box and make it
 * overlap the div"). It floats over the boxes at the spot that hides the least of what they draw, preferring the
 * bottom middle, and only moves when another spot is clearly better, so it does not hop about as boxes change.
 */

export type CaptionSpot = "bottom-centre" | "bottom-left" | "bottom-right" | "top-centre" | "top-left" | "top-right";

export interface Rect { left: number; top: number; width: number; height: number }

/** A drawn rect and how much hiding it costs: the box being taught weighs FOCUS_WEIGHT, the rest 1. */
export interface DrawnRect extends Rect { weight?: number }

/**
 * Hiding the box being taught costs this many times hiding another (p5l, 2026-12-11: on a full board the card sat
 * over compiler_architecture's pipeline while Luna talked about it, because covering it cost the same as covering
 * the slide nobody was looking at).
 */
export const FOCUS_WEIGHT = 5;

/** Space between the card and the board's edge. */
export const CAPTION_INSET_PX = 12;
/** Another spot must hide this share of the card's area less than the current one before the card moves. */
const MOVE_GAIN = 0.15;

/** Most wanted first: under the eyes' rest point, then the bottom corners, then the top. */
const ORDER: CaptionSpot[] = ["bottom-centre", "bottom-right", "bottom-left", "top-centre", "top-right", "top-left"];

/** Top-left of the card at `spot` on a board of `board` size. */
export function captionSpotPosition(spot: CaptionSpot, board: { width: number; height: number }, card: { width: number; height: number }): { left: number; top: number } {
  const [row, column] = spot.split("-");
  const left = column === "left" ? CAPTION_INSET_PX : column === "right" ? board.width - card.width - CAPTION_INSET_PX : (board.width - card.width) / 2;
  const top = row === "top" ? CAPTION_INSET_PX : board.height - card.height - CAPTION_INSET_PX;
  return { left: Math.max(0, Math.round(left)), top: Math.max(0, Math.round(top)) };
}

function overlapArea(a: Rect, b: Rect): number {
  const width = Math.min(a.left + a.width, b.left + b.width) - Math.max(a.left, b.left);
  const height = Math.min(a.top + a.height, b.top + b.height) - Math.max(a.top, b.top);
  return width > 0 && height > 0 ? width * height : 0;
}

/** The card's spot, and how far it moves in from the board edge (up from the bottom, down from the top) to clear a floating thing. */
export interface CaptionPlace { spot: CaptionSpot; nudge: number }

/** Space kept between the card and a floating thing it steps around. */
const CLEAR_GAP_PX = 8;

/**
 * How far the card at `at` must move in from its edge so it touches no `blocked` rect; 0 when it already touches none.
 * Repeats because stepping clear of one rect can land on another.
 */
function nudgeClear(at: Rect, fromBottom: boolean, blocked: readonly Rect[]): number {
  let nudge = 0;
  for (let pass = 0; pass <= blocked.length; pass++) {
    const moved = { ...at, top: at.top + (fromBottom ? -nudge : nudge) };
    const hit = blocked.filter((rect) => overlapArea(moved, rect) > 0);
    if (!hit.length) return nudge;
    nudge = fromBottom
      ? Math.max(nudge, ...hit.map((rect) => at.top + at.height - rect.top + CLEAR_GAP_PX))
      : Math.max(nudge, ...hit.map((rect) => rect.top + rect.height - at.top + CLEAR_GAP_PX));
  }
  return nudge;
}

/**
 * Where the card goes. `drawn` are the rects of what the boxes draw, in board px. A card as wide as the board has only
 * a top and a bottom spot. A spot whose card would touch a `blocked` rect (the floating mascot, owner 2026-12-11) moves
 * in from its edge just far enough to clear it, and is dropped when that pushes the card off the board. Of the rest, the
 * one hiding the least drawing wins; ties go to the earlier spot in ORDER. Keeps `current` unless another spot hides at
 * least MOVE_GAIN of the card's area less.
 */
export function pickCaptionSpot(board: { width: number; height: number }, card: { width: number; height: number }, drawn: readonly DrawnRect[], current?: CaptionSpot, blocked: readonly Rect[] = []): CaptionPlace {
  const spread = board.width - card.width - 2 * CAPTION_INSET_PX > 1;
  const places: (CaptionPlace & { hidden: number })[] = [];
  for (const spot of ORDER.filter((each) => spread || each.endsWith("centre"))) {
    const at = { ...captionSpotPosition(spot, board, card), width: card.width, height: card.height };
    const fromBottom = spot.startsWith("bottom");
    const nudge = nudgeClear(at, fromBottom, blocked);
    const top = at.top + (fromBottom ? -nudge : nudge);
    if (nudge > 0 && (top < CAPTION_INSET_PX || top + card.height > board.height - CAPTION_INSET_PX)) continue;
    const moved = { ...at, top };
    places.push({ spot, nudge, hidden: drawn.reduce((sum, rect) => sum + overlapArea(moved, rect) * (rect.weight ?? 1), 0) });
  }
  // Every spot pushed off the board (a tiny board under a big mascot): sit at the bottom middle, over the mascot.
  if (!places.length) return { spot: "bottom-centre", nudge: 0 };
  let best = places[0];
  for (const place of places.slice(1)) if (place.hidden < best.hidden - 1) best = place;
  const kept = places.find((place) => place.spot === current);
  const chosen = kept && kept !== best && kept.hidden - best.hidden < MOVE_GAIN * card.width * card.height ? kept : best;
  return { spot: chosen.spot, nudge: chosen.nudge };
}

type Edges = { left: number; top: number; right: number; bottom: number };

/** The smallest rect holding every non-empty one of `rects`; null when all are empty. */
function unionOf(rects: readonly Edges[]): Edges | null {
  const seen = rects.filter((rect) => rect.right - rect.left >= 1 && rect.bottom - rect.top >= 1);
  if (!seen.length) return null;
  return { left: Math.min(...seen.map((r) => r.left)), top: Math.min(...seen.map((r) => r.top)), right: Math.max(...seen.map((r) => r.right)), bottom: Math.max(...seen.map((r) => r.bottom)) };
}

/**
 * What one box really draws, in viewport px. Widget frames report their own drawing (the "drawn" message, kept as
 * `data-drawn` in frame px). A diagram is its nodes and arrows: its pane and the library's corner credit span the
 * whole box (p5l: an empty diagram corner counted as drawing). The slide is its page picture, not the panel round a
 * letterboxed page. Our other boxes are measured; a frame not yet reported, or a page not yet loaded, counts whole.
 */
function measureBoxDrawing(box: HTMLElement, measure: (root: Element) => Edges | null): Edges | null {
  const whole = box.getBoundingClientRect();
  const frame = box.querySelector<HTMLIFrameElement>("iframe[data-drawn]");
  if (frame) {
    const at = frame.getBoundingClientRect();
    const scale = frame.clientWidth ? at.width / frame.clientWidth : 1;
    const [left, top, right, bottom] = (frame.dataset.drawn ?? "").split(" ").map(Number);
    return { left: at.left + left * scale, top: at.top + top * scale, right: at.left + right * scale, bottom: at.top + bottom * scale };
  }
  if (box.querySelector("iframe")) return whole;
  const diagram = box.querySelector("[data-diagram]");
  if (diagram) return unionOf(Array.from(diagram.querySelectorAll(".react-flow__node, .react-flow__edge"), (part) => part.getBoundingClientRect())) ?? whole;
  if (box.dataset.kind === "slide") return unionOf(Array.from(box.querySelectorAll("img"), (page) => page.getBoundingClientRect())) ?? whole;
  const content = box.querySelector("[data-canvas-content]");
  return content ? measure(content) : whole;
}

/**
 * What the boxes on `board` really draw, in px from `origin`'s top-left, clipped to the box and to what the board
 * shows. Boxes named in `focus` (the one being taught) weigh FOCUS_WEIGHT. A box still waiting for the voice is
 * invisible and draws nothing.
 */
export function measureBoardDrawing(board: HTMLElement, origin: { left: number; top: number }, measure: (root: Element) => Edges | null, focus: readonly string[] = []): DrawnRect[] {
  const view = board.getBoundingClientRect();
  const rects: DrawnRect[] = [];
  for (const box of Array.from(board.querySelectorAll<HTMLElement>("[data-canvas-element]:not([data-waiting])"))) {
    const drawn = measureBoxDrawing(box, measure);
    if (!drawn) continue;
    const whole = box.getBoundingClientRect();
    const left = Math.max(drawn.left, view.left, whole.left), top = Math.max(drawn.top, view.top, whole.top);
    const right = Math.min(drawn.right, view.right, whole.right), bottom = Math.min(drawn.bottom, view.bottom, whole.bottom);
    if (right <= left || bottom <= top) continue;
    const rect: DrawnRect = { left: left - origin.left, top: top - origin.top, width: right - left, height: bottom - top };
    if (focus.includes(box.dataset.canvasElement ?? "")) rect.weight = FOCUS_WEIGHT;
    rects.push(rect);
  }
  return rects;
}
