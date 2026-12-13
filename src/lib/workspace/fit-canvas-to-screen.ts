/**
 * The screen is the model's whole space (owner, 2026-12-08): boxes never run below it, and what is in a box grows or
 * shrinks to fill the box. Two pure steps, used by the canvas board:
 * - `packUsedRows` drops the grid rows that no shown box covers, so the boxes in use share the full screen height;
 * - `nextFitScale` finds the scale at which a box's content fills its box without being cut off.
 */
import { centringShiftX, measureDrawnExtent } from "./centre-drawn-content";
import type { GridCell } from "./place-elements-in-grid";

/**
 * Renumbers rows so only rows that hold a shown box remain, keeping order, and merges next rows the same boxes cover. A quiz left in rows 5–6 after the
 * boxes above it are hidden moves to rows 1–2 and gets the whole screen instead of sitting under four empty rows.
 */
export function packUsedRows(cells: ReadonlyMap<string, GridCell>): { cells: Map<string, GridCell>; rows: number } {
  const covering = new Map<number, string[]>();
  for (const [id, cell] of cells) for (let row = cell.row; row < cell.row + cell.rowSpan; row += 1) covering.set(row, [...(covering.get(row) ?? []), id]);
  const order = [...covering.keys()].sort((a, b) => a - b);
  // Next rows covered by the same boxes are one row: no box divides them, so the extra rows only stretched that box
  // (Hydrogen p3g, 2026-12-12: a box spanning 4 rows over the slide's 1 took 4/5 of the screen and left the slide a
  // 100 px strip). Row heights then follow what each box needs.
  const newRow = new Map<number, number>();
  let count = 0, last = "";
  for (const row of order) {
    const key = covering.get(row)!.sort().join("\n");
    if (key !== last || !newRow.has(row - 1)) count += 1;
    newRow.set(row, count);
    last = key;
  }
  const packed = new Map<string, GridCell>();
  for (const [id, cell] of cells) {
    const top = newRow.get(cell.row) ?? 1;
    packed.set(id, { ...cell, row: top, rowSpan: (newRow.get(cell.row + cell.rowSpan - 1) ?? top) - top + 1 });
  }
  return { cells: packed, rows: Math.max(1, count) };
}

/** Space between boxes on the board, in CSS pixels. */
export const CANVAS_GAP_PX = 12;
/** Narrower than this per column, the board drops columns and reflows (phones, narrow windows). */
export const MIN_COLUMN_PX = 180;
/**
 * A board narrower than this is a phone: one column. Two 180 px columns fit a 390 px phone, and a widget squeezed into
 * one was fit-scaled past reading (owner's p4g phone check, 2026-12-12). Not MIN_COLUMN_PX itself, which also decides
 * when the slide goes beside boxes on a wide screen.
 */
export const PHONE_BOARD_PX = 480;

/** How many columns fit side by side on a board `width` px wide; the board and the model's description both use it. */
export function columnsThatFit(width: number): number {
  if (width < PHONE_BOARD_PX) return 1;
  return Math.max(1, Math.floor((width + CANVAS_GAP_PX) / (MIN_COLUMN_PX + CANVAS_GAP_PX)));
}

const sharesRows = (a: GridCell, b: GridCell) => a.row < b.row + b.rowSpan && b.row < a.row + a.rowSpan;

/**
 * Boxes grow into screen space no other box uses (owner, 2026-12-09: "it should grow to fill the screen if it can").
 * 2026-12-08 eval: a padding demo in columns 1-6 of 12 left the right half blank.
 * - Boxes that sit side by side in the same rows share the full width in proportion to the widths the model gave.
 * - Any other box grows right, then left, then down, then up, while every cell it would take is free.
 * Order and neighbours are kept, so no box ever moves past another or overlaps it.
 */
export function growBoxesIntoEmptyCells(cells: ReadonlyMap<string, GridCell>, columns: number): Map<string, GridCell> {
  const out = new Map([...cells].map(([id, cell]) => [id, { ...cell }]));
  if (!out.size || columns < 1) return out;
  const rows = Math.max(...[...out.values()].map((cell) => cell.row + cell.rowSpan - 1));

  // 1. Row bands: boxes that share rows only with boxes in exactly the same rows. They split the width by ratio.
  const boxes = [...out.values()];
  const bandOf = (cell: GridCell) => boxes.filter((other) => sharesRows(cell, other));
  const done = new Set<GridCell>();
  for (const cell of boxes) {
    if (done.has(cell)) continue;
    const band = bandOf(cell);
    if (!band.every((other) => other.row === cell.row && other.rowSpan === cell.rowSpan)) continue;
    band.sort((a, b) => a.column - b.column).forEach((other) => done.add(other));
    const used = band.reduce((sum, other) => sum + other.columnSpan, 0);
    if (band.length > columns) continue;
    // Largest-remainder rounding, at least one column each, summing to exactly `columns`.
    const shares = band.map((other) => Math.max(1, (other.columnSpan * columns) / used));
    const spans = shares.map(Math.floor);
    let left = columns - spans.reduce((sum, span) => sum + span, 0);
    const byRemainder = shares.map((share, index) => ({ index, rest: share - Math.floor(share) })).sort((a, b) => b.rest - a.rest);
    for (let i = 0; left > 0; i = (i + 1) % byRemainder.length, left -= 1) spans[byRemainder[i].index] += 1;
    for (let i = 0; left < 0; i = (i + 1) % spans.length) if (spans[spans.length - 1 - i] > 1) { spans[spans.length - 1 - i] -= 1; left += 1; }
    let column = 1;
    band.forEach((other, index) => { other.column = column; other.columnSpan = spans[index]; column += spans[index]; });
  }

  // 2. Every box grows into free neighbouring cells, one column or row at a time.
  const taken = (column: number, row: number, self: GridCell) =>
    [...out.values()].some((other) => other !== self && column >= other.column && column < other.column + other.columnSpan && row >= other.row && row < other.row + other.rowSpan);
  const columnFree = (cell: GridCell, column: number) =>
    column >= 1 && column <= columns && Array.from({ length: cell.rowSpan }, (_, i) => cell.row + i).every((row) => !taken(column, row, cell));
  const rowFree = (cell: GridCell, row: number) =>
    row >= 1 && row <= rows && Array.from({ length: cell.columnSpan }, (_, i) => cell.column + i).every((column) => !taken(column, row, cell));
  const ordered = [...out.values()].sort((a, b) => a.row - b.row || a.column - b.column);
  for (const cell of ordered) while (columnFree(cell, cell.column + cell.columnSpan)) cell.columnSpan += 1;
  for (const cell of ordered) while (columnFree(cell, cell.column - 1)) { cell.column -= 1; cell.columnSpan += 1; }
  for (const cell of ordered) while (rowFree(cell, cell.row + cell.rowSpan)) cell.rowSpan += 1;
  for (const cell of ordered) while (rowFree(cell, cell.row - 1)) { cell.row -= 1; cell.rowSpan += 1; }
  return out;
}

/** A row of pictures (slide, image, video, chart, diagram) lends height down to this share of an equal row. */
export const PICTURE_ROW_MIN_SHARE = 0.5;

/** The whole box's height (px, with its title) that shows its content at full size, and at the smallest readable scale. */
export interface BoxNeed {
  full: number;
  least: number;
}

/** A row's need: the largest of its boxes'. `hold`: a box in it is not measured yet, so the row never lends below an equal share. */
export interface RowNeed extends BoxNeed {
  hold: boolean;
}

/**
 * Each screen row's need, or null for a row of pictures only. Kinds that scale to any height (`pictureKinds`) need
 * nothing; a box spanning several rows needs an equal part of its height in each.
 */
export function measureRowNeeds(
  cells: ReadonlyMap<string, GridCell>,
  rows: number,
  kindOf: (id: string) => string,
  needOf: (id: string) => BoxNeed | undefined,
  pictureKinds: ReadonlySet<string>,
): Array<RowNeed | null> {
  const needs: Array<RowNeed | null> = Array.from({ length: rows }, () => null);
  for (const [id, cell] of cells) {
    if (pictureKinds.has(kindOf(id))) continue;
    const need = needOf(id);
    for (let row = cell.row; row < cell.row + cell.rowSpan && row <= rows; row += 1) {
      const before = needs[row - 1] ?? { full: 0, least: 0, hold: false };
      needs[row - 1] = {
        full: Math.max(before.full, (need?.full ?? 0) / cell.rowSpan),
        least: Math.max(before.least, (need?.least ?? 0) / cell.rowSpan),
        hold: before.hold || !need,
      };
    }
  }
  return needs;
}

/** Moves height from rows above their floor (and target) to rows below their target, in proportion to each. */
function lendHeight(heights: number[], target: ReadonlyArray<number>, floor: ReadonlyArray<number>) {
  const wanted = heights.map((height, i) => Math.max(0, target[i] - height));
  const spare = heights.map((height, i) => Math.max(0, height - Math.max(floor[i], target[i])));
  const totalWanted = wanted.reduce((sum, value) => sum + value, 0);
  const totalSpare = spare.reduce((sum, value) => sum + value, 0);
  const given = Math.min(totalWanted, totalSpare);
  if (!given) return;
  heights.forEach((_, i) => { heights[i] += (given * wanted[i]) / totalWanted - (given * spare[i]) / totalSpare; });
}

/**
 * Splits the board's height between its rows (owner, 2026-12-09: "it should grow to fill the screen if it can"). Rows
 * start equal; then
 * 1. rows short of their full-size need take what other rows don't need at full size (pictures, which scale to any
 *    height, give down to PICTURE_ROW_MIN_SHARE of an equal row; a held row gives nothing);
 * 2. rows still short of their smallest readable size take from rows above theirs;
 * 3. a row still short keeps its smallest readable size, and the board scrolls: every box stays whole, instead of a
 *    lab's slider hiding inside its own scrollbar (2026-12-09: a cell-padding lab over the heart widget at 1440×700
 *    needed 347 + 243 px of a 532 px board).
 * 2026-12-09 eval: a lab (page preview, slider, code) over the slide got half of a 540 px board and scrolled at 0.7×.
 * `available` excludes the gaps; heights sum to it unless step 3 makes the board scroll.
 */
export function shareRowHeights(available: number, needs: ReadonlyArray<RowNeed | null>): number[] {
  const rows = needs.length;
  if (!rows) return [];
  const equal = available / rows;
  const heights = needs.map(() => equal);
  const floorFor = (size: "full" | "least") => needs.map((need) => (need === null ? equal * PICTURE_ROW_MIN_SHARE : need.hold ? Math.max(equal, need.full) : need[size]));
  const targetFor = (size: "full" | "least") => needs.map((need) => need?.[size] ?? 0);
  lendHeight(heights, targetFor("full"), floorFor("full"));
  lendHeight(heights, targetFor("least"), floorFor("least"));
  return heights.map((height, i) => Math.max(height, needs[i]?.least ?? 0));
}

/** A box's whole height as measured at its smallest scale, with the body width and smallest scale it was measured at. */
export interface SmallestMeasure {
  width: number;
  minScale: number;
  height: number;
}

/**
 * A box's need from one measurement: `chrome` (title and padding) plus the content, whose height at `scale` is
 * `contentHeight` unscaled. The smallest-scale height is projected from the current scale, but text wraps differently
 * at each scale, so once the box is measured at its smallest scale that height is a floor until the body's width
 * or the smallest scale (the learner's text size) changes. 2026-12-09 replay: a fractions quiz needed 143 px at 0.7× but projected 141 px from 0.76×, so its row grew,
 * the quiz grew into it, the row shrank back, and the step limit stopped it overflowing.
 */
export function boxNeedAfterMeasure(
  { chrome, contentHeight, width, scale, fullScale, minScale }: { chrome: number; contentHeight: number; width: number; scale: number; fullScale: number; minScale: number },
  smallest: SmallestMeasure | null,
): BoxNeed & { smallest: SmallestMeasure | null } {
  const kept = smallest?.width === width && smallest.minScale === minScale ? smallest : null;
  const now = Math.abs(scale - minScale) < 0.001 ? { width, minScale, height: chrome + contentHeight * minScale } : kept;
  return {
    full: chrome + contentHeight * fullScale,
    least: Math.max(chrome + contentHeight * minScale, now?.height ?? 0),
    smallest: now,
  };
}

/** Content never shrinks below this (it then scrolls inside its box) and never grows past this. */
export const FIT_SCALE_LIMITS = { min: 0.7, max: 2 } as const;

export interface FitMeasurement {
  /** The box body's inner size, in screen pixels. */
  boxWidth: number;
  boxHeight: number;
  /** The content's laid-out size before scaling (it is laid out boxWidth / scale wide). */
  contentWidth: number;
  contentHeight: number;
  /** The scale in use when measured. */
  scale: number;
}

/**
 * The next scale to try. Shown height is contentHeight × scale.
 * - Content that overflows shrinks by the whole gap at once, so it fits (a stack that grows as the learner pushes
 *   would otherwise settle a few pixels too tall and scroll after every push).
 * - Content with room grows cautiously by the square root of the gap: text laid out narrower gets taller, and the
 *   square root lands at once for wrapping text. Growth under 3% is skipped, so measuring settles.
 * - Content wider than its box (a wide table) is shrunk until it fits across.
 */
export function nextFitScale(
  { boxWidth, boxHeight, contentWidth, contentHeight, scale }: FitMeasurement,
  limits: { min: number; max: number } = FIT_SCALE_LIMITS,
): number {
  // Uses nothing from outside the function: widget pages run its source text (`widgetFitScript`).
  // Changes smaller than this are ignored, so measuring after a change settles instead of nudging forever.
  const SETTLED = 0.03;
  if (!(boxWidth > 0 && boxHeight > 0 && contentWidth > 0 && contentHeight > 0 && scale > 0)) return scale > 0 ? scale : 1;
  const shownHeight = contentHeight * scale;
  const overflows = shownHeight > boxHeight + 0.5 || contentWidth > boxWidth / scale + 1;
  let next = overflows ? scale * (boxHeight / shownHeight) : scale * Math.sqrt(boxHeight / shownHeight);
  if (contentWidth > boxWidth / scale + 1) next = Math.min(next, boxWidth / contentWidth);
  next = Math.min(limits.max, Math.max(limits.min, next));
  // Rounded down when shrinking, so rounding never leaves it a fraction of a pixel too tall.
  const rounded = overflows ? Math.floor(next * 1000) / 1000 : Math.round(next * 1000) / 1000;
  if (overflows) return rounded < scale ? rounded : scale;
  return (rounded - scale) / scale < SETTLED ? scale : rounded;
}

/**
 * Measures a widget page at zoom 1: `box`, the body's own height; `span`, its children's extent plus its padding;
 * `margins`, the body's top and bottom margins. The box alone is not enough: a body fixed to the frame
 * (`height:100vh`) with its content centred measures exactly the frame however much spills out of it (2026-12-10
 * replay: a compiler widget cut off top and bottom in a 300 px box). Runs in the widget page, so it is self-contained
 * and uses only the DOM.
 */
export function measureWidgetContent(body: HTMLElement, scale: number): { box: number; span: number; margins: number } {
  const style = getComputedStyle(body);
  let top = Infinity, bottom = -Infinity;
  for (const kid of Array.from(body.children)) {
    if (/^(SCRIPT|STYLE)$/.test(kid.tagName)) continue;
    const rect = kid.getBoundingClientRect();
    if (!rect.width && !rect.height) continue;
    const look = getComputedStyle(kid);
    top = Math.min(top, rect.top - (parseFloat(look.marginTop) || 0) * scale);
    bottom = Math.max(bottom, rect.bottom + (parseFloat(look.marginBottom) || 0) * scale);
  }
  const padding = (parseFloat(style.paddingTop) || 0) + (parseFloat(style.paddingBottom) || 0) + (parseFloat(style.borderTopWidth) || 0) + (parseFloat(style.borderBottomWidth) || 0);
  return {
    box: body.getBoundingClientRect().height / scale,
    span: bottom > top ? (bottom - top) / scale + padding : 0,
    margins: (parseFloat(style.marginTop) || 0) + (parseFloat(style.marginBottom) || 0),
  };
}

/** A widget page's content height at zoom 1 plus the body's margins, as the fit and the board's room-lending read it. */
export function widgetContentHeight(measured: { box: number; span: number; margins: number }): number {
  return Math.max(measured.box, measured.span) + measured.margins;
}

/**
 * The script a widget page runs to fill its frame the way other boxes do: the body is zoomed so its content fits the
 * frame's height (0.7× to 2×). A widget lays itself out in its own frame, so the board's scaling can't reach it
 * (2026-12-08 eval: a blood-flow widget used the top half of its box). Growing only magnifies: a scale where the content
 * spills sideways or re-flows (its unzoomed height rises, e.g. a wrapping flex row puts a list's last cell on a second
 * line, 2026-12-09 eval) becomes a ceiling, and growth after that goes halfway to it at most, so it settles on the
 * largest scale that keeps the layout as drawn. The ceiling is forgotten when the frame changes size.
 */
export function widgetFitScript(limits: { min: number; max: number } = FIT_SCALE_LIMITS): string {
  return `(() => {
  const nextFitScale = ${nextFitScale.toString()};
  const limits = ${JSON.stringify(limits)};
  const measureWidgetContent = ${measureWidgetContent.toString()};
  const widgetContentHeight = ${widgetContentHeight.toString()};
  const measureDrawnExtent = ${measureDrawnExtent.toString()};
  const centringShiftX = ${centringShiftX.toString()};
  let scale = 1, ceiling = Infinity, frame = "", before = null, drawnAt = null, unpinned = null, grown = [];
  // A body fixed to the frame (100vh) is zoomed with its content, so content spilling out of it stayed cut off at any
  // zoom, and a flex column body squeezed its children to fit instead (2026-12-10 replay). Such a body is let grow
  // with its content, never shorter than the frame at the current zoom, and the fit shrinks the whole to fit. The same
  // goes for a wrapper inside the body fixed to the frame (a .w{height:100vh}, 2026-12-10 Sonnet replay).
  const grow = (el, less) => {
    el.style.setProperty("height", "auto", "important");
    el.style.setProperty("max-height", "none", "important");
    el.style.setProperty("min-height", "calc(" + 100 / scale + "vh - " + less + "px)", "important");
  };
  const unpin = () => {
    if (unpinned) grow(document.body, measureWidgetContent(document.body, scale).margins);
    for (const [el, less] of grown) grow(el, less);
  };
  // Frame-high, or as high as the body's inside: our own body{padding:2px} leaves a height:100% wrapper 4 px short of
  // the frame, which the 1 px test missed, so a centred 8-step flow stayed cut off top and bottom (phase 7 r9 eval).
  const fillsFrame = (height) => {
    const px = (v) => parseFloat(v) || 0, look = getComputedStyle(document.body);
    const inside = innerHeight - px(look.paddingTop) - px(look.paddingBottom) - px(look.borderTopWidth) - px(look.borderBottomWidth);
    return Math.abs(height - innerHeight) <= 1 || Math.abs(height - inside) <= 1;
  };
  const fixedToFrame = (el) => {
    const look = getComputedStyle(el);
    if (look.overflowY !== "visible" || !fillsFrame(el.getBoundingClientRect().height)) return null;
    if (el.scrollHeight <= el.clientHeight + 1) return null;
    // Grown, it stays at least a frame high less what sits outside it (the body's padding, a title above) and its own
    // padding, so the whole widget is one frame high when the content fits.
    const px = (v) => parseFloat(v) || 0, body = measureWidgetContent(document.body, 1);
    const outside = Math.max(0, body.box + body.margins - el.getBoundingClientRect().height);
    return outside + (look.boxSizing === "border-box" ? 0
      : px(look.paddingTop) + px(look.paddingBottom) + px(look.borderTopWidth) + px(look.borderBottomWidth));
  };
  const apply = (next) => { scale = next; document.body.style.zoom = String(next); document.body.dataset.fitScale = String(next); unpin(); };
  const fit = () => {
    const body = document.body;
    if (!body) return;
    if (unpinned === null) {
      const first = measureWidgetContent(body, scale);
      unpinned = scale === 1 && Math.abs(first.box + first.margins - innerHeight) <= 1 && first.span > first.box + 1;
      if (scale === 1 && !unpinned) {
        for (const el of Array.from(body.querySelectorAll("*")).slice(0, 400)) {
          if (el.namespaceURI !== "http://www.w3.org/1999/xhtml") continue;
          const less = fixedToFrame(el);
          if (less !== null) grown.push([el, less]);
        }
      }
      if (unpinned || grown.length) { body.dataset.fitUnpinned = "1"; unpin(); }
    }
    const size = innerWidth + "x" + innerHeight;
    if (size !== frame) { frame = size; ceiling = Infinity; before = null; drawnAt = null; }
    for (let step = 0; step < 12; step += 1) {
      // The body's own margins are zoomed with it but sit outside its box (2026-12-09 replay: \`body{margin:8px}\` left a
      // widget 8 px too tall for a 300 px frame at 1.527x).
      const height = widgetContentHeight(measureWidgetContent(body, scale));
      const wide = body.scrollWidth > body.clientWidth + 1;
      // Against the step before and against where growing began: steps of under 2% each added up to 2.4% (a Luna
      // pipeline grew from 1 to 1.3x, 2026-12-12 replay), so the layout drifted from the one drawn.
      const reflowed = before !== null && (height > before.height * 1.02 + 1 || height > drawnAt.height * 1.02 + 1);
      if ((wide || reflowed) && before !== null) { ceiling = Math.min(ceiling, scale); const back = before.scale; before = null; apply(back); continue; }
      if (wide) ceiling = Math.min(ceiling, scale);
      before = null;
      let next = nextFitScale({ boxWidth: innerWidth, boxHeight: innerHeight, contentWidth: body.scrollWidth, contentHeight: height, scale }, limits);
      if (next > scale && next >= ceiling) {
        next = Math.round(((scale + ceiling) / 2) * 1000) / 1000;
        if ((next - scale) / scale < 0.03) next = scale;
      }
      if (next === scale) return;
      if (next > scale) { before = { scale, height }; if (drawnAt === null || scale < drawnAt.scale) drawnAt = before; }
      apply(next);
    }
  };
  // Content drawn to one side (three small cards at the left of a wide box) is moved to the middle (owner, 2026-12-11).
  // The page itself moves, not the layout, so the model's own coordinates and clicks still line up. Content that does
  // not fit across is never moved, and the page clips sideways only while it is moved.
  // Content drawn only across the top of a tall box (the fit is held by the width) is moved down to the middle too
  // (Neon and Astra reviews, 2026-12-12).
  let shiftX = 0, shiftY = 0, centred = false, lastExtent = "";
  const centre = () => {
    const body = document.body, html = document.documentElement;
    const drawn = body.scrollWidth > body.clientWidth + 1 ? null : measureDrawnExtent(body);
    // Less the move as it stands this frame: computed style follows a running glide, the target does not.
    const [movedX = 0, movedY = 0] = (getComputedStyle(html).translate || "").split(" ").map((part) => parseFloat(part) || 0);
    const next = drawn ? centringShiftX({ left: 0, right: innerWidth }, { left: drawn.left - movedX, right: drawn.right - movedX }) : 0;
    // Content past the bottom (a page that scrolls) gives no slack, so it is not moved.
    const nextY = drawn ? centringShiftX({ left: 0, right: innerHeight }, { left: drawn.top - movedY, right: drawn.bottom - movedY }) : 0;
    // Where *visible* content draws once moved (ignoring hidden .synapse-scene-off future scenes), so the board can
    // float Voice Mode's caption in the genuinely empty space instead of covering the active scene.
    const visible = measureDrawnExtent(body, 800, true) || drawn;
    const extent = visible ? [visible.left - movedX + next, visible.top - movedY + nextY, visible.right - movedX + next, visible.bottom - movedY + nextY].map(Math.round) : null;
    if (extent && extent.join() !== lastExtent) { lastExtent = extent.join(); parent.postMessage({ synapseWidget: 1, type: "drawn", left: extent[0], top: extent[1], right: extent[2], bottom: extent[3] }, "*"); }
    if (next === shiftX && nextY === shiftY) return;
    shiftX = next;
    shiftY = nextY;
    // The first placement jumps; later moves (the model adds a card) glide, unless the learner asked for less motion.
    if (centred && !matchMedia("(prefers-reduced-motion: reduce)").matches) html.style.transition = "translate .2s ease";
    centred = true;
    html.style.translate = next || nextY ? next + "px " + nextY + "px" : "";
    html.style.overflowX = next ? "hidden" : "";
    html.style.overflowY = nextY ? "hidden" : "";
    body.dataset.centreShift = String(next);
    body.dataset.centreShiftY = String(nextY);
  };
  const settle = () => { fit(); centre(); };
  // A widget's own script can add parts without resizing the page (a card into a row); such changes are measured at
  // most every 150 ms, so a widget that updates every frame does not measure every frame.
  let queued = 0;
  const settleSoon = () => { if (!queued) queued = setTimeout(() => { queued = 0; settle(); }, 150); };
  addEventListener("load", () => {
    settle();
    new ResizeObserver(settle).observe(document.body);
    new MutationObserver(settleSoon).observe(document.body, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ["class", "style"] });
    addEventListener("resize", settle);
  });
})();`;
}

