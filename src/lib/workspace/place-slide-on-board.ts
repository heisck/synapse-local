/**
 * Where the document's page sits on a fitted board, and how big (owner, 2026-12-12: "the system always tries to put the
 * slides at the bottom … nobody can even read the slide as tiny as that"). The page keeps its own shape: its box wraps
 * the page with no empty band around it, and its row asks for the height that shows the page at the row's full width.
 * On a landscape board a page that has its rows to itself moves to a side column when that shows it bigger, and the
 * other boxes take the full height beside it.
 *
 * 2026-12-12 Hydrogen p3g: a box over a full-width 16:9 slide on a 1440×800 screen left the slide a 175 px strip,
 * 310 px wide in a 1400 px box.
 */
import {
  CANVAS_GAP_PX,
  MIN_COLUMN_PX,
  PICTURE_ROW_MIN_SHARE,
  growBoxesIntoEmptyCells,
  measureRowNeeds,
  packUsedRows,
  shareRowHeights,
  type BoxNeed,
} from "./fit-canvas-to-screen";
import type { GridCell } from "./place-elements-in-grid";
import { CAPTION_ROOM_PX } from "./pick-caption-spot";

/** The slide box's padding and border plus the viewer's border, on each axis (canvas-board's slide section, p-1.5). */
export const SLIDE_BOX_CHROME_PX = 16;
/**
 * A side column never takes more than this share of the board's width, and always leaves the boxes beside it
 * MIN_COLUMN_PX each. 0.7, as lecture recordings lay out a slide beside a narrow panel: a 16:9 page beside one short
 * box on a 1400×700 board is then as big as it would be stacked, with no band left and right of it.
 */
export const SLIDE_SIDE_MAX_SHARE = 0.7;
/**
 * A stacked page with its rows to itself gives up to this share of its width so the reply card has a free corner
 * beside it (owner, 2026-12-12: the card covered the box above a centred slide with ~100 px empty on each side; "move
 * the slide a bit to the right … place the transcript at the left bottom side … I could shrink this a bit").
 */
export const SLIDE_SHRINK_FOR_CAPTION = 0.8;

export interface BoxSize {
  width: number;
  height: number;
}

/** The slide box's height that shows a page of `aspect` (width / height) at the box's full `width`. */
export function slideBoxHeightAtWidth(width: number, aspect: number): number {
  return Math.max(0, width - SLIDE_BOX_CHROME_PX) / aspect + SLIDE_BOX_CHROME_PX;
}

/** The largest box of the page's shape that fits in `space`: it wraps the page with no empty band. */
export function hugSlideBox(space: BoxSize, aspect: number): BoxSize {
  const width = Math.max(0, Math.min(space.width, Math.max(0, space.height - SLIDE_BOX_CHROME_PX) * aspect + SLIDE_BOX_CHROME_PX));
  return { width, height: Math.min(space.height, slideBoxHeightAtWidth(width, aspect)) };
}

export interface FittedBoardInput {
  /** The shown boxes' cells, as the model placed them. */
  cells: ReadonlyMap<string, GridCell>;
  columns: number;
  board: BoxSize;
  kindOf: (id: string) => string;
  needOf: (id: string) => BoxNeed | undefined;
  /** Kinds that scale to any height (the slide among them): their rows lend height. */
  pictureKinds: ReadonlySet<string>;
  /** No row gets shorter than this. */
  minRow: number;
  /** The page's width / height, once known. Without it the slide is a picture like any other. */
  slideAspect?: number;
  /** False while no reply card shows (captions off, nothing said yet): the page keeps its full size then. */
  captionShown?: boolean;
}

export interface FittedBoard {
  cells: Map<string, GridCell>;
  rows: number;
  rowHeights: number[];
  /** CSS grid-template-columns. */
  columnsTemplate: string;
  /** The slide box's size and where it sits; absent when there is no slide or its shape is unknown. */
  slide?: { id: string; size: BoxSize; side?: "left" | "right"; justify?: "center" | "end" };
}

const sharesRows = (a: GridCell, b: GridCell) => a.row < b.row + b.rowSpan && b.row < a.row + a.rowSpan;
const spanSize = (sizes: readonly number[], from: number, span: number) =>
  sizes.slice(from - 1, from - 1 + span).reduce((sum, size) => sum + size, 0) + CANVAS_GAP_PX * (span - 1);

/** Packs and grows the model's cells, then splits the board's height; the page's row asks for its own height. */
export function layoutFittedBoard(input: FittedBoardInput): FittedBoard {
  const { columns, board, kindOf, pictureKinds, minRow, slideAspect } = input;
  const fractions = `repeat(${columns}, minmax(0, 1fr))`;
  const slideId = [...input.cells.keys()].find((id) => kindOf(id) === "slide");
  const shaped = slideId !== undefined && slideAspect !== undefined && slideAspect > 0 && Number.isFinite(slideAspect);

  const stack = (cells: ReadonlyMap<string, GridCell>, width: number) => {
    const packed = packUsedRows(cells);
    const grown = growBoxesIntoEmptyCells(packed.cells, columns);
    const columnWidth = (width - CANVAS_GAP_PX * (columns - 1)) / columns;
    const available = board.height - CANVAS_GAP_PX * (packed.rows - 1);
    const equal = available / packed.rows;
    // The page's row wants the page at full width, and gives down to a picture's share.
    const needOf = (id: string): BoxNeed | undefined => {
      if (!(shaped && id === slideId)) return input.needOf(id);
      const full = slideBoxHeightAtWidth(columnWidth * grown.get(id)!.columnSpan + CANVAS_GAP_PX * (grown.get(id)!.columnSpan - 1), slideAspect);
      return { full, least: Math.min(full, equal * PICTURE_ROW_MIN_SHARE) };
    };
    const pictures = shaped ? new Set([...pictureKinds].filter((kind) => kind !== "slide")) : pictureKinds;
    const rowHeights = shareRowHeights(available, measureRowNeeds(grown, packed.rows, kindOf, needOf, pictures)).map((height) => Math.max(minRow, height));
    return { cells: grown, rows: packed.rows, rowHeights, columnWidth };
  };

  const stacked = stack(input.cells, board.width);
  if (!shaped) return { cells: stacked.cells, rows: stacked.rows, rowHeights: stacked.rowHeights, columnsTemplate: fractions };
  const slideCell = stacked.cells.get(slideId)!;
  const stackedSlide = hugSlideBox({
    width: stacked.columnWidth * slideCell.columnSpan + CANVAS_GAP_PX * (slideCell.columnSpan - 1),
    height: spanSize(stacked.rowHeights, slideCell.row, slideCell.rowSpan),
  }, slideAspect);
  const others = new Map([...input.cells].filter(([id]) => id !== slideId));
  const alone = [...stacked.cells].every(([id, cell]) => id === slideId || !sharesRows(cell, slideCell));
  // The card sits at the board's top or bottom: room beside a page in the middle rows would only be lost.
  const atEdge = slideCell.row === 1 || slideCell.row + slideCell.rowSpan - 1 === stacked.rows;
  const stackedResult: FittedBoard = {
    cells: stacked.cells, rows: stacked.rows, rowHeights: stacked.rowHeights, columnsTemplate: fractions,
    slide: { id: slideId, ...(alone && atEdge && input.captionShown !== false ? roomForCaption(stackedSlide, slideCell, stacked, slideAspect) : { size: stackedSlide }) },
  };
  const stackedSize = stackedResult.slide!.size;

  // A side column: only on a landscape board, for a page with its rows to itself, beside at least one other box.
  if (!others.size || !alone || board.width <= board.height) return stackedResult;
  const packedOthers = packUsedRows(others);
  const mostSideBySide = Math.max(...Array.from({ length: packedOthers.rows }, (_, i) =>
    [...packedOthers.cells.values()].filter((cell) => cell.row <= i + 1 && i + 1 < cell.row + cell.rowSpan).length));
  const othersLeast = mostSideBySide * MIN_COLUMN_PX + CANVAS_GAP_PX * (mostSideBySide - 1);
  const sideWidth = Math.min(
    hugSlideBox({ width: Infinity, height: board.height }, slideAspect).width,
    (board.width - CANVAS_GAP_PX) * SLIDE_SIDE_MAX_SHARE,
    board.width - CANVAS_GAP_PX - othersLeast,
  );
  if (sideWidth < MIN_COLUMN_PX) return stackedResult;
  const sideSlide = hugSlideBox({ width: sideWidth, height: board.height }, slideAspect);
  // Whichever shows the page bigger (owner: "don't force yourself on one particular path"), the stacked page as it
  // ends up after making room for the reply card (Astra review, 2026-12-12: it was compared before that shrink).
  if (sideSlide.width * sideSlide.height <= stackedSize.width * stackedSize.height) return stackedResult;

  const beside = stack(others, board.width - sideWidth - CANVAS_GAP_PX);
  const side = slideCell.row === 1 ? "left" : "right";
  const cells = new Map([...beside.cells].map(([id, cell]) => [id, side === "left" ? { ...cell, column: cell.column + 1 } : cell]));
  cells.set(slideId, { column: side === "left" ? 1 : columns + 1, columnSpan: 1, row: 1, rowSpan: beside.rows });
  const width = `${Math.round(sideWidth)}px`;
  return {
    cells,
    rows: beside.rows,
    rowHeights: beside.rowHeights,
    columnsTemplate: side === "left" ? `${width} ${fractions}` : `${fractions} ${width}`,
    slide: { id: slideId, size: sideSlide, side },
  };
}

/**
 * A page alone in its rows, at the board's top or bottom, sits at the right of its row with CAPTION_ROOM_PX free on its left for the reply card,
 * shrinking to SLIDE_SHRINK_FOR_CAPTION of its width at most. Too narrow a row for that keeps it whole and centred.
 */
function roomForCaption(
  slide: BoxSize,
  cell: GridCell,
  stacked: { rowHeights: number[]; columnWidth: number },
  aspect: number,
): { size: BoxSize; justify: "center" | "end" } {
  const rowWidth = stacked.columnWidth * cell.columnSpan + CANVAS_GAP_PX * (cell.columnSpan - 1);
  if (rowWidth - slide.width >= CAPTION_ROOM_PX) return { size: slide, justify: "end" };
  const narrower = rowWidth - CAPTION_ROOM_PX;
  if (narrower < slide.width * SLIDE_SHRINK_FOR_CAPTION) return { size: slide, justify: "center" };
  return { size: hugSlideBox({ width: narrower, height: spanSize(stacked.rowHeights, cell.row, cell.rowSpan) }, aspect), justify: "end" };
}

/**
 * On a narrow (reflowed) board each row is `rowHeight`; a row the page has to itself takes the page's height at the
 * row's width instead, so the page fills its box.
 */
export function reflowedRowHeights(
  cells: ReadonlyMap<string, GridCell>,
  rows: number,
  rowHeight: number,
  slide: { id: string; width: number; aspect: number } | undefined,
): number[] {
  const heights = Array.from({ length: rows }, () => rowHeight);
  const cell = slide && cells.get(slide.id);
  if (!slide || !cell || cell.rowSpan !== 1 || cell.row > rows) return heights;
  const alone = [...cells].every(([id, other]) => id === slide.id || !sharesRows(other, cell));
  if (alone) heights[cell.row - 1] = slideBoxHeightAtWidth(slide.width, slide.aspect);
  return heights;
}
