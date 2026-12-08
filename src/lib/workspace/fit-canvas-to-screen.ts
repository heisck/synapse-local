/**
 * The screen is the model's whole space (owner, 2026-12-08): boxes never run below it, and what is in a box grows or
 * shrinks to fill the box. Two pure steps, used by the canvas board:
 * - `packUsedRows` drops the grid rows that no shown box covers, so the boxes in use share the full screen height;
 * - `nextFitScale` finds the scale at which a box's content fills its box without being cut off.
 */
import type { GridCell } from "./place-elements-in-grid";

/**
 * Renumbers rows so only rows that hold a shown box remain, keeping order and spans. A quiz left in rows 5–6 after the
 * boxes above it are hidden moves to rows 1–2 and gets the whole screen instead of sitting under four empty rows.
 */
export function packUsedRows(cells: ReadonlyMap<string, GridCell>): { cells: Map<string, GridCell>; rows: number } {
  const used = new Set<number>();
  for (const cell of cells.values()) for (let row = cell.row; row < cell.row + cell.rowSpan; row += 1) used.add(row);
  const order = [...used].sort((a, b) => a - b);
  const newRow = new Map(order.map((row, index) => [row, index + 1]));
  const packed = new Map<string, GridCell>();
  for (const [id, cell] of cells) packed.set(id, { ...cell, row: newRow.get(cell.row) ?? 1 });
  return { cells: packed, rows: Math.max(1, order.length) };
}

/**
 * A box that shares none of its rows with another box spans every column, so a lone box fills the screen's width
 * instead of leaving half of it empty (2026-12-08 eval: a padding demo placed in columns 1-6 of 12, right half blank).
 */
export function widenBoxesAloneInTheirRows(cells: ReadonlyMap<string, GridCell>, columns: number): Map<string, GridCell> {
  const entries = [...cells];
  const sharesRows = (id: string, cell: GridCell) =>
    entries.some(([otherId, other]) => otherId !== id && other.row < cell.row + cell.rowSpan && cell.row < other.row + other.rowSpan);
  return new Map(entries.map(([id, cell]) => [id, sharesRows(id, cell) ? cell : { ...cell, column: 1, columnSpan: columns }]));
}

/** Content never shrinks below this (it then scrolls inside its box) and never grows past this. */
export const FIT_SCALE_LIMITS = { min: 0.7, max: 1.5 } as const;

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
 * The script a widget page runs to fill its frame the way other boxes do: the body is zoomed so its content fits the
 * frame's height (0.7× to 1.5×). A widget lays itself out in its own frame, so the board's scaling can't reach it
 * (2026-12-08 eval: a blood-flow widget used the top half of its box). Content that doesn't narrow with the frame
 * (a canvas drawn at a fixed width) overflows sideways when grown; the scale where it did is remembered and never
 * reached again until the frame changes size, so growing and shrinking can't take turns forever.
 */
export function widgetFitScript(limits: { min: number; max: number } = FIT_SCALE_LIMITS): string {
  return `(() => {
  const nextFitScale = ${nextFitScale.toString()};
  const limits = ${JSON.stringify(limits)};
  let scale = 1, ceiling = Infinity, frame = "";
  const fit = () => {
    const body = document.body;
    if (!body) return;
    const size = innerWidth + "x" + innerHeight;
    if (size !== frame) { frame = size; ceiling = Infinity; }
    for (let step = 0; step < 8; step += 1) {
      const wide = body.scrollWidth > body.clientWidth + 1;
      if (wide) ceiling = Math.min(ceiling, scale);
      let next = nextFitScale({ boxWidth: innerWidth, boxHeight: innerHeight, contentWidth: body.scrollWidth, contentHeight: body.getBoundingClientRect().height / scale, scale }, limits);
      if (next > scale && next >= ceiling) next = scale;
      if (next === scale) return;
      scale = next;
      body.style.zoom = String(scale);
      body.dataset.fitScale = String(scale);
    }
  };
  addEventListener("load", () => { fit(); new ResizeObserver(fit).observe(document.body); addEventListener("resize", fit); });
})();`;
}

