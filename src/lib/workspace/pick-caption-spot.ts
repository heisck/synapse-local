/**
 * Where the floating caption sits on the board (owner, 2026-12-11: "you can even isolate the message box and make it
 * overlap the div"). It floats over the boxes at the spot that hides the least of what they draw, preferring the
 * bottom middle, and only moves when another spot is clearly better, so it does not hop about as boxes change.
 */

export type CaptionSpot = "bottom-centre" | "bottom-left" | "bottom-right" | "top-centre" | "top-left" | "top-right";

export interface Rect { left: number; top: number; width: number; height: number }

/**
 * A drawn rect, its box, and how much hiding it costs: the box being taught weighs FOCUS_WEIGHT, the rest 1. `page`
 * marks the document's own page picture, which the card may cover before anything the model drew. `frame` marks a
 * box's whole frame, drawn or not: a clear spot outside every frame beats a clear spot over a box's empty part (p4g,
 * 2026-12-12: the card sat bottom-centre across the widget's frame while the space under the slide was empty).
 */
export interface DrawnRect extends Rect { weight?: number; id?: string; page?: boolean; frame?: boolean }

/**
 * Hiding the box being taught costs this many times hiding another (p5l, 2026-12-11: on a full board the card sat
 * over compiler_architecture's pipeline while Luna talked about it, because covering it cost the same as covering
 * the slide nobody was looking at).
 */
export const FOCUS_WEIGHT = 5;

/** Space between the card and the board's edge. */
export const CAPTION_INSET_PX = 12;
/** The card's widest (44rem) and narrowest: it narrows to fit a free corner (owner, 2026-12-12: "control how wide"). */
export const CAPTION_MAX_WIDTH_PX = 704;
export const CAPTION_MIN_WIDTH_PX = 280;
/** Free width beside a box that holds the narrowest card with its inset on both sides. */
export const CAPTION_ROOM_PX = CAPTION_MIN_WIDTH_PX + 2 * CAPTION_INSET_PX;
/** The card's widths are tried this far apart. */
const WIDTH_STEP_PX = 48;
/** A narrower card must hide this share of its own area less than a wider one to win: wide reads better. */
const NARROW_GAIN = 0.05;
/** The card never grows taller than this share of the board (its CSS max-height). */
const CAPTION_MAX_HEIGHT_SHARE = 0.45;
/** Another spot must hide this share of the card's area less than the current one before the card moves. */
const MOVE_GAIN = 0.15;

/**
 * Covering the page picture costs this share of covering the model's drawing, among spots that both cover some of
 * the model's drawing. Owner, 2026-12-12: with no free space the card sat over the model's widget, not the slide; "it
 * has to overlap ... at least overlap on the slides, the original slides, not the renders the AI has generated".
 */
const PAGE_COST = 0.1;

/** Most wanted first: under the eyes' rest point, then the bottom corners, then the top. */
const ORDER: CaptionSpot[] = ["bottom-centre", "bottom-right", "bottom-left", "top-centre", "top-right", "top-left"];

/** Top-left of the card at `spot` on a board of `board` size. */
export function captionSpotPosition(spot: CaptionSpot, board: { width: number; height: number }, card: { width: number; height: number }): { left: number; top: number } {
  const [row, column] = spot.split("-");
  const left = column === "left" ? CAPTION_INSET_PX : column === "right" ? board.width - card.width - CAPTION_INSET_PX : (board.width - card.width) / 2;
  const top = row === "top" ? CAPTION_INSET_PX : board.height - card.height - CAPTION_INSET_PX;
  return { left: Math.max(0, Math.round(left)), top: Math.max(0, Math.round(top)) };
}

export function overlapArea(a: Rect, b: Rect): number {
  const width = Math.min(a.left + a.width, b.left + b.width) - Math.max(a.left, b.left);
  const height = Math.min(a.top + a.height, b.top + b.height) - Math.max(a.top, b.top);
  return width > 0 && height > 0 ? width * height : 0;
}

/**
 * The card's spot, how far it moves in from the board edge (up from the bottom, down from the top) to clear a floating
 * thing, its width when it narrowed to fit a free corner, and `shift`, how far right (negative: left) of the spot it
 * slides to sit in the middle of the free space it is in.
 */
export interface CaptionPlace { spot: CaptionSpot; nudge: number; width?: number; shift?: number }

/**
 * How far the clear card at `at` slides sideways to sit in the middle of the free span it is in: between the board's
 * insets and the nearest drawn rect (a box frame, the page or the model's drawing) beside it at its height (owner, 2026-12-12: under a slide with the widget on the
 * right, the card should use the whole space below the slide, not hug the board's corner). 0 when sliding would touch
 * a `blocked` rect or anything drawn.
 */
function shiftToFreeSpan(at: Rect, board: { width: number }, drawn: readonly Rect[], blocked: readonly Rect[]): number {
  let from = CAPTION_INSET_PX, to = board.width - CAPTION_INSET_PX;
  for (const rect of drawn) {
    if (rect.top >= at.top + at.height || rect.top + rect.height <= at.top) continue;
    if (rect.left + rect.width <= at.left) from = Math.max(from, rect.left + rect.width + CLEAR_GAP_PX);
    else if (rect.left >= at.left + at.width) to = Math.min(to, rect.left - CLEAR_GAP_PX);
    else return 0;
  }
  if (to - from < at.width) return 0;
  const shift = Math.round(from + (to - from - at.width) / 2 - at.left);
  const moved = { ...at, left: at.left + shift };
  return Math.abs(shift) >= 1 && !blocked.some((rect) => overlapArea(moved, rect) > 0) ? shift : 0;
}

/**
 * The card's sizes to try, widest first: from CAPTION_MAX_WIDTH_PX (or the board less its insets) down to
 * CAPTION_MIN_WIDTH_PX. The words re-wrap, so their height grows as the card narrows (`textHeight` of `card.height` is
 * the words, the rest stays). A size taller than the card may grow is left out.
 */
export function captionSizes(board: { width: number; height: number }, card: { width: number; height: number; textHeight: number }): { width: number; height: number }[] {
  const widest = Math.max(1, Math.min(CAPTION_MAX_WIDTH_PX, board.width - 2 * CAPTION_INSET_PX));
  const heightAt = (width: number) => Math.ceil(card.height - card.textHeight + (card.textHeight * card.width) / width);
  const widths = [widest];
  for (let width = widest - WIDTH_STEP_PX; width > CAPTION_MIN_WIDTH_PX; width -= WIDTH_STEP_PX) widths.push(width);
  // The narrowest always, as it is what CAPTION_ROOM_PX leaves room for beside the page.
  if (widest > CAPTION_MIN_WIDTH_PX) widths.push(CAPTION_MIN_WIDTH_PX);
  if (card.width > CAPTION_MIN_WIDTH_PX && card.width < widest && !widths.includes(card.width)) widths.push(card.width);
  widths.sort((a, b) => b - a);
  return widths
    .map((width) => ({ width, height: heightAt(width) }))
    .filter((size, index) => index === 0 || size.height <= board.height * CAPTION_MAX_HEIGHT_SHARE);
}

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
 * Where the card goes. `drawn` are the rects of what the boxes draw, in board px. Each of `sizes` (widest first; the
 * card's own size when none are given) is tried at each spot. A card as wide as the board has only a top and a bottom
 * spot. A spot whose card would touch a `blocked` rect (the floating mascot, owner 2026-12-11) moves in from its edge
 * just far enough to clear it, and is dropped when that pushes the card off the board. Of the rest, the one hiding the
 * least drawing wins, and covering only the page picture beats covering anything the model drew. Among spots that hide
 * nothing, one outside every box frame beats one over a box's empty part; ties go to the wider card, then the earlier spot in ORDER, and a narrower card must hide
 * NARROW_GAIN of its area less. Keeps `current` at the card's present width unless another place hides at least
 * MOVE_GAIN of the card's area less. `width` is returned only for a size narrower than the widest. `hold` (the board did
 * not change, only the card's words did) keeps `current` unless the card there now covers the model's drawing and
 * another spot does not.
 */
export function pickCaptionSpot(
  board: { width: number; height: number },
  card: { width: number; height: number },
  drawn: readonly DrawnRect[],
  current?: CaptionSpot,
  blocked: readonly Rect[] = [],
  sizes: readonly { width: number; height: number }[] = [card],
  hold = false,
): CaptionPlace {
  const places: (CaptionPlace & { hidden: number; tier: number; height: number; width: number })[] = [];
  for (const size of sizes) {
    const spread = board.width - size.width - 2 * CAPTION_INSET_PX > 1;
    for (const spot of ORDER.filter((each) => spread || each.endsWith("centre"))) {
      const at = { ...captionSpotPosition(spot, board, size), width: size.width, height: size.height };
      const fromBottom = spot.startsWith("bottom");
      const nudge = nudgeClear(at, fromBottom, blocked);
      const top = at.top + (fromBottom ? -nudge : nudge);
      if (nudge > 0 && (top < CAPTION_INSET_PX || top + size.height > board.height - CAPTION_INSET_PX)) continue;
      const moved = { ...at, top };
      let model = 0, page = 0, framed = 0;
      for (const rect of drawn) {
        const hid = overlapArea(moved, rect) * (rect.weight ?? 1);
        if (rect.frame) framed += hid; else if (rect.page) page += hid; else model += hid;
      }
      // Outside every box, then over a box's empty part, then only the page, then the model's drawing (tier 0 to 3).
      const tier = model > 1 ? 3 : page > 1 ? 2 : framed > 1 ? 1 : 0;
      // Over a box's empty part the card hides nothing drawn, so what counts is the share of the card over frames, not
      // its area: by area a narrower card always won, and the card's width and spot followed each caption's length
      // (owner's screencast, 2026-12-12: "the transcript box was hopping around").
      const hidden = tier === 3 ? model + PAGE_COST * page : tier === 2 ? page : (framed / (size.width * size.height)) * card.width * card.height;
      const shift = tier === 0 ? shiftToFreeSpan(moved, board, drawn, blocked) : 0;
      places.push({ spot, nudge, width: size.width, height: size.height, tier, hidden, ...(shift ? { shift } : {}) });
    }
  }
  // Every spot pushed off the board (a tiny board under a big mascot): sit at the bottom middle, over the mascot.
  if (!places.length) return { spot: "bottom-centre", nudge: 0 };
  // A spot hiding nothing always beats one hiding something, and one hiding only the page beats one hiding the model's
  // drawing; among clear spots, one off every box frame wins. The narrowing and staying-put margins below only weigh spots in the same tier (Astra review,
  // 2026-12-12; browser test: a 512 px card over 28 px of words beat a clear 464).
  let best = places[0];
  for (const place of places.slice(1)) {
    const narrowerBy = place.width < best.width ? NARROW_GAIN * place.width * place.height : 0;
    if (place.tier !== best.tier ? place.tier < best.tier : place.hidden < best.hidden - 1 - narrowerBy) best = place;
  }
  const kept = places.find((place) => place.spot === current && Math.abs(place.width - card.width) < 1);
  const keepable = kept && kept !== best && kept.tier === best.tier;
  // Holding (only the card's words changed): it stays unless its words now cover the model's drawing and some spot does not.
  const held = hold && kept && (kept.tier < 3 || best.tier === 3);
  const chosen = held || (keepable && kept.hidden - best.hidden < MOVE_GAIN * card.width * card.height) ? kept! : best;
  const widest = sizes[0]?.width ?? card.width;
  return { spot: chosen.spot, nudge: chosen.nudge, ...(sizes.length > 1 && chosen.width < widest ? { width: chosen.width } : {}), ...(chosen.shift ? { shift: chosen.shift } : {}) };
}

/**
 * Where the reply `card` goes over `board`, in px from `area`'s top-left. Shared by the board, which moves the card,
 * and the screen measurement, which tells the model where the card will sit and what it hides. The card narrows only
 * while it shows the spoken words: the open transcript and shown code keep its full width.
 */
export function placeCaptionOnBoard(
  area: HTMLElement,
  board: HTMLElement,
  card: HTMLElement,
  measure: (root: Element) => Edges | null,
  focus: readonly string[] = [],
  current?: CaptionSpot,
): (CaptionPlace & { drawn: DrawnRect[]; rect: Rect; boardKey: string }) | null {
  const space = area.getBoundingClientRect();
  if (!space.width || !space.height) return null;
  const mascot = document.querySelector("[data-testid=corner-mascot]")?.getBoundingClientRect();
  const blocked = mascot && mascot.width ? [{ left: mascot.left - space.left, top: mascot.top - space.top, width: mascot.width, height: mascot.height }] : [];
  const words = card.querySelector<HTMLElement>("[data-caption-words]");
  const lineHeight = words ? parseFloat(getComputedStyle(words.querySelector("p:not(.sr-only)") ?? words).lineHeight) : NaN;
  const own = planCaptionSize({ width: card.offsetWidth, height: card.offsetHeight }, words?.offsetHeight ?? 0, lineHeight);
  const fixed = Boolean(card.querySelector("[data-caption-card][data-open], [data-caption-shown]"));
  const drawn = measureBoardDrawing(board, space, measure, focus);
  const boardKey = describeBoardForCaption(space, drawn, blocked);
  // The board is as it was when the card was last placed, so only the card's own words changed: it keeps its spot and
  // width (owner's screencast, 2026-12-12: each new caption moved and resized the card). The board stores the key.
  const hold = current !== undefined && card.dataset.captionBoard === boardKey;
  const sizes = hold || fixed || !words ? [own] : captionSizes(space, own);
  const place = pickCaptionSpot(space, own, drawn, current, blocked, sizes, hold);
  const size = sizes.find((each) => each.width === (place.width ?? sizes[0].width)) ?? own;
  const at = captionSpotPosition(place.spot, space, size);
  const top = at.top + (place.spot.startsWith("bottom") ? -place.nudge : place.nudge);
  // Held at the narrowed width it already has: keep saying that width, or the card would spring back to full width.
  const width = hold && card.dataset.captionWidth && card.dataset.captionWidth !== "full" ? Number(card.dataset.captionWidth) : place.width;
  return { ...place, ...(width ? { width } : {}), drawn, boardKey, rect: { left: at.left + (place.shift ?? 0), top, width: size.width, height: size.height } };
}

/** Lines of words the card is placed for: a caption shows up to about three (CAPTION_MAX_WORDS). */
export const CAPTION_PLANNED_LINES = 3;

/**
 * The card's size to place: as tall as it is with CAPTION_PLANNED_LINES of words, or taller when it already is. Placed
 * at its present height, a one-line caption sat where a three-line one then covered the drawing, and the card jumped
 * as each sentence grew (owner's screencast, 2026-12-12). `textHeight` is the words' share of `card.height`.
 */
export function planCaptionSize(card: { width: number; height: number }, textHeight: number, lineHeight: number): { width: number; height: number; textHeight: number } {
  const planned = Number.isFinite(lineHeight) && lineHeight > 0 ? Math.max(textHeight, Math.ceil(lineHeight * CAPTION_PLANNED_LINES)) : textHeight;
  return { width: card.width, height: card.height - textHeight + planned, textHeight: planned };
}

/**
 * What the card is placed against, as text: the board's size, each drawn rect and the mascot, to the pixel. The same
 * text means the board has not changed since the card was last placed.
 */
export function describeBoardForCaption(space: { width: number; height: number }, drawn: readonly DrawnRect[], blocked: readonly Rect[]): string {
  const rect = (r: Rect) => [r.left, r.top, r.width, r.height].map(Math.round).join(",");
  return [`${Math.round(space.width)}x${Math.round(space.height)}`, ...drawn.map((r) => `${r.id ?? ""}${r.frame ? "f" : r.page ? "p" : ""}${r.weight ?? ""}:${rect(r)}`), ...blocked.map((r) => `m:${rect(r)}`)].join(" ");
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
 * letterboxed page. Our other boxes are measured; a frame not yet reported counts whole, a page not yet loaded counts as its frame.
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
  if (box.dataset.kind === "slide") {
    // A page picture still loading (or failed) is only its alt text: count the frame sized to the page instead.
    const loaded = Array.from(box.querySelectorAll("img")).filter((page) => page.complete && page.naturalWidth > 0);
    const frame = box.querySelector("[data-page-viewport]")?.firstElementChild;
    return unionOf(loaded.map((page) => page.getBoundingClientRect())) ?? (frame ? frame.getBoundingClientRect() : whole);
  }
  const content = box.querySelector("[data-canvas-content]");
  return content ? measure(content) : whole;
}

/**
 * What the boxes on `board` really draw, in px from `origin`'s top-left, clipped to the box and to what the board
 * shows. Boxes named in `focus` (the one being taught) weigh FOCUS_WEIGHT. A box still waiting for the voice is
 * invisible and draws nothing. Each box's whole frame follows as a `frame` rect, a waiting box's too: it holds its
 * place and draws in there soon.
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
    if (box.dataset.canvasElement) rect.id = box.dataset.canvasElement;
    // The page being taught counts as the model's drawing: the card covers it last.
    if (focus.includes(box.dataset.canvasElement ?? "")) rect.weight = FOCUS_WEIGHT;
    else if (box.dataset.kind === "slide") rect.page = true;
    rects.push(rect);
  }
  for (const box of Array.from(board.querySelectorAll<HTMLElement>("[data-canvas-element]"))) {
    const whole = box.getBoundingClientRect();
    const left = Math.max(whole.left, view.left), top = Math.max(whole.top, view.top);
    const right = Math.min(whole.right, view.right), bottom = Math.min(whole.bottom, view.bottom);
    if (right > left && bottom > top) rects.push({ left: left - origin.left, top: top - origin.top, width: right - left, height: bottom - top, frame: true });
  }
  return rects;
}
