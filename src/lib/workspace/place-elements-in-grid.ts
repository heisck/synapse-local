/** 1-based grid cell. Spans count cells, so a 2-column-wide element at column 1 covers columns 1 and 2. */
export interface GridCell {
  column: number;
  row: number;
  columnSpan: number;
  rowSpan: number;
}

export interface GridSize {
  columns: number;
  rows: number;
}

export const MAX_GRID_COLUMNS = 6;

/** What a caller may ask for: any part of the cell may be missing or malformed (it comes from a model). */
export type RequestedCell = Partial<Record<keyof GridCell, unknown>>;

export interface GridPlacement {
  /** Rows may exceed the requested grid when elements need more room; the canvas then scrolls. */
  grid: GridSize;
  cells: Map<string, GridCell>;
}

function positiveInt(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) && value >= 1 ? Math.floor(value) : null;
}

function clampGrid(grid: Partial<Record<keyof GridSize, unknown>>): GridSize {
  return {
    columns: Math.min(MAX_GRID_COLUMNS, positiveInt(grid.columns) ?? 1),
    rows: Math.min(100, positiveInt(grid.rows) ?? 1),
  };
}

/**
 * Give every element a cell so no two overlap and all fit inside the columns.
 * `priorityIds` are placed first (in that order) and so keep their requested cell; the rest are placed in array
 * order and bumped row-major to the next free spot after the one they asked for. Elements without a valid cell
 * fill the first free spot from the top left.
 */
export function placeElementsInGrid(
  gridRequest: Partial<Record<keyof GridSize, unknown>>,
  elements: readonly { id: string; cell?: RequestedCell }[],
  priorityIds: readonly string[] = [],
): GridPlacement {
  const grid = clampGrid(gridRequest);
  const taken = new Set<string>();
  const cells = new Map<string, GridCell>();
  const fits = (column: number, row: number, columnSpan: number, rowSpan: number) => {
    for (let r = row; r < row + rowSpan; r++) {
      for (let c = column; c < column + columnSpan; c++) if (taken.has(`${c},${r}`)) return false;
    }
    return true;
  };

  const rank = new Map(priorityIds.map((id, index) => [id, index]));
  const ordered = elements
    .map((element, index) => ({ element, index }))
    .sort((a, b) => (rank.get(a.element.id) ?? Infinity) - (rank.get(b.element.id) ?? Infinity) || a.index - b.index);

  for (const { element } of ordered) {
    if (cells.has(element.id)) continue;
    const requested = element.cell ?? {};
    const columnSpan = Math.min(grid.columns, positiveInt(requested.columnSpan) ?? 1);
    const rowSpan = Math.min(20, positiveInt(requested.rowSpan) ?? 1);
    const wantColumn = positiveInt(requested.column);
    const wantRow = positiveInt(requested.row);
    let column = Math.min(wantColumn ?? 1, grid.columns - columnSpan + 1);
    let row = wantRow ?? 1;
    if (wantColumn === null || wantRow === null) {
      column = 1;
      row = 1;
    }
    // Row-major scan from the requested spot; always ends because rows are unbounded.
    while (!fits(column, row, columnSpan, rowSpan)) {
      column += 1;
      if (column + columnSpan - 1 > grid.columns) {
        column = 1;
        row += 1;
      }
    }
    for (let r = row; r < row + rowSpan; r++) for (let c = column; c < column + columnSpan; c++) taken.add(`${c},${r}`);
    cells.set(element.id, { column, row, columnSpan, rowSpan });
  }

  const usedRows = Math.max(0, ...[...cells.values()].map((cell) => cell.row + cell.rowSpan - 1));
  return { grid: { columns: grid.columns, rows: Math.max(grid.rows, usedRows) }, cells };
}

/** Swap two elements' cells (spans travel with the element); re-run placeElementsInGrid with both ids as priority to settle spans. Null when either id is missing. */
export function swapElementCells<T extends { id: string; cell: GridCell }>(elements: readonly T[], idA: string, idB: string): T[] | null {
  const a = elements.find((element) => element.id === idA);
  const b = elements.find((element) => element.id === idB);
  if (!a || !b) return null;
  return elements.map((element) =>
    element.id === idA ? { ...element, cell: { ...element.cell, column: b.cell.column, row: b.cell.row } }
      : element.id === idB ? { ...element, cell: { ...element.cell, column: a.cell.column, row: a.cell.row } }
        : element,
  );
}
