import { MAX_GRID_COLUMNS, placeElementsInGrid, swapElementCells, type GridCell, type GridSize } from "./place-elements-in-grid";

export const CANVAS_ELEMENT_KINDS = ["text", "equation", "code", "slide"] as const;
export type CanvasElementKind = (typeof CANVAS_ELEMENT_KINDS)[number];

export interface CanvasElement {
  id: string;
  kind: CanvasElementKind;
  title: string;
  /** text: prose with $$maths$$, Markdown tables and code fences. equation: LaTeX only. code: source. slide: unused. */
  content: string;
  cell: GridCell;
  hidden?: boolean;
}

export interface CanvasState {
  /** The grid the model asked for; rows grow on screen when elements need more (the canvas scrolls). */
  grid: GridSize;
  elements: CanvasElement[];
}

export const EMPTY_CANVAS: CanvasState = { grid: { columns: 2, rows: 2 }, elements: [] };
export const CANVAS_LIMITS = { elements: 24, contentChars: 8_000, titleChars: 80, rows: 12, cellIndex: 50 } as const;
const ID_PATTERN = /^[A-Za-z0-9_-]{1,40}$/;

export type CanvasChange = { ok: true; canvas: CanvasState } | { ok: false; error: string };

export function isCanvasActive(canvas: CanvasState | undefined): boolean {
  return Boolean(canvas?.elements.some((element) => !element.hidden));
}

/** Re-place every visible element; `priorityIds` keep their requested cell and push others aside. */
function settle(grid: GridSize, elements: CanvasElement[], priorityIds: string[] = []): CanvasState {
  const visible = elements.filter((element) => !element.hidden);
  const { cells } = placeElementsInGrid(grid, visible, priorityIds);
  return { grid, elements: elements.map((element) => (cells.has(element.id) ? { ...element, cell: cells.get(element.id)! } : element)) };
}

function readGrid(current: GridSize, columns: unknown, rows: unknown): GridSize | string {
  const bad = (value: unknown, max: number) => value !== undefined && (typeof value !== "number" || !Number.isInteger(value) || value < 1 || value > max);
  if (bad(columns, MAX_GRID_COLUMNS)) return `columns must be a whole number from 1 to ${MAX_GRID_COLUMNS}.`;
  if (bad(rows, CANVAS_LIMITS.rows)) return `rows must be a whole number from 1 to ${CANVAS_LIMITS.rows}.`;
  return { columns: (columns as number | undefined) ?? current.columns, rows: (rows as number | undefined) ?? current.rows };
}

const CELL_FIELDS = ["column", "row", "columnSpan", "rowSpan"] as const;

/** Create or update elements by id. Fields left out keep their value; a new element without a cell takes the first free one. */
export function putCanvasElements(canvas: CanvasState, rawItems: unknown, columns?: unknown, rows?: unknown): CanvasChange {
  const grid = readGrid(canvas.grid, columns, rows);
  if (typeof grid === "string") return { ok: false, error: grid };
  if (!Array.isArray(rawItems) || rawItems.length === 0) return { ok: false, error: "elements must be a non-empty list of {id, kind, title, content, column, row, columnSpan, rowSpan, hidden}." };
  const elements = [...canvas.elements];
  const priority: string[] = [];
  for (const raw of rawItems) {
    const item = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
    if (typeof item.id !== "string" || !ID_PATTERN.test(item.id)) return { ok: false, error: `Each element needs an id of letters, digits, _ or - (max 40), e.g. "quadratic_formula". Got ${JSON.stringify(item.id ?? null)}.` };
    if (item.kind !== undefined && !CANVAS_ELEMENT_KINDS.includes(item.kind as CanvasElementKind)) return { ok: false, error: `kind must be one of ${CANVAS_ELEMENT_KINDS.join(", ")}.` };
    if (item.title !== undefined && typeof item.title !== "string") return { ok: false, error: `title of ${item.id} must be text.` };
    if (item.content !== undefined && typeof item.content !== "string") return { ok: false, error: `content of ${item.id} must be text.` };
    if (typeof item.content === "string" && item.content.length > CANVAS_LIMITS.contentChars) return { ok: false, error: `content of ${item.id} is over ${CANVAS_LIMITS.contentChars} characters; split it into more elements.` };
    if (item.hidden !== undefined && typeof item.hidden !== "boolean") return { ok: false, error: `hidden of ${item.id} must be true or false.` };
    for (const field of CELL_FIELDS) {
      const value = item[field];
      if (value !== undefined && (typeof value !== "number" || !Number.isInteger(value) || value < 1 || value > CANVAS_LIMITS.cellIndex)) return { ok: false, error: `${field} of ${item.id} must be a whole number from 1 to ${CANVAS_LIMITS.cellIndex} (cells count from the top left).` };
    }
    const index = elements.findIndex((element) => element.id === item.id);
    const existing = index >= 0 ? elements[index] : undefined;
    const kind = (item.kind as CanvasElementKind | undefined) ?? existing?.kind ?? "text";
    if (kind === "slide" && elements.some((element) => element.kind === "slide" && element.id !== item.id)) return { ok: false, error: `There is already a slide element (${elements.find((e) => e.kind === "slide")!.id}); move that one instead.` };
    const movesCell = CELL_FIELDS.some((field) => item[field] !== undefined);
    const cell = { ...(existing?.cell ?? { column: 0, row: 0, columnSpan: 1, rowSpan: 1 }) };
    for (const field of CELL_FIELDS) if (item[field] !== undefined) cell[field] = item[field] as number;
    // A new element given only a span still lands in the first free cell.
    if (!existing && (item.column === undefined || item.row === undefined)) { cell.column = 0; cell.row = 0; }
    const next: CanvasElement = {
      id: item.id, kind, cell,
      title: ((item.title as string | undefined) ?? existing?.title ?? "").slice(0, CANVAS_LIMITS.titleChars),
      content: (item.content as string | undefined) ?? existing?.content ?? "",
      ...((item.hidden ?? existing?.hidden) ? { hidden: true } : {}),
    };
    if (existing) elements[index] = next;
    else elements.push(next);
    if (movesCell || (existing?.hidden && !next.hidden)) priority.push(next.id);
  }
  if (elements.length > CANVAS_LIMITS.elements) return { ok: false, error: `The canvas holds at most ${CANVAS_LIMITS.elements} elements; remove some first.` };
  return { ok: true, canvas: settle(grid, elements, priority) };
}

/** Resize the grid and/or swap two elements' places. */
export function arrangeCanvas(canvas: CanvasState, args: { columns?: unknown; rows?: unknown; swap?: unknown }): CanvasChange {
  const grid = readGrid(canvas.grid, args.columns, args.rows);
  if (typeof grid === "string") return { ok: false, error: grid };
  let elements = canvas.elements;
  let priority: string[] = [];
  if (args.swap !== undefined) {
    if (!Array.isArray(args.swap) || args.swap.length !== 2 || args.swap.some((id) => typeof id !== "string") || args.swap[0] === args.swap[1]) {
      return { ok: false, error: "swap must be two different element ids, e.g. [\"formula\", \"roots\"]." };
    }
    const swapped = swapElementCells(elements, args.swap[0], args.swap[1]);
    if (!swapped) return { ok: false, error: `No element ${args.swap.filter((id) => !elements.some((e) => e.id === id)).join(" or ")}. Ids: ${elements.map((e) => e.id).join(", ") || "none"}.` };
    elements = swapped;
    priority = args.swap as string[];
  }
  return { ok: true, canvas: settle(grid, elements, priority) };
}

export function removeCanvasElements(canvas: CanvasState, ids: unknown): CanvasChange {
  if (!Array.isArray(ids) || ids.length === 0 || ids.some((id) => typeof id !== "string")) return { ok: false, error: "ids must be a non-empty list of element ids." };
  const missing = ids.filter((id) => !canvas.elements.some((element) => element.id === id));
  if (missing.length) return { ok: false, error: `No element ${missing.join(", ")}. Ids: ${canvas.elements.map((e) => e.id).join(", ") || "none"}.` };
  // Removing never moves the others: the model's references ("top right") stay true.
  return { ok: true, canvas: { grid: canvas.grid, elements: canvas.elements.filter((element) => !ids.includes(element.id)) } };
}

function withoutHidden(element: CanvasElement): CanvasElement {
  const shown = { ...element };
  delete shown.hidden;
  return shown;
}

/** The slide box follows show_page/hide_page while the canvas is in use, so it never silently vanishes. */
export function syncSlideElement(canvas: CanvasState, viewerVisible: boolean): CanvasState {
  const slide = canvas.elements.find((element) => element.kind === "slide");
  if (viewerVisible && !slide) {
    // A text box may already be called "slide" (or "slide_page"...).
    const taken = new Set(canvas.elements.map((element) => element.id));
    let id = "slide";
    for (let n = 2; taken.has(id); n++) id = n === 2 ? "slide_page" : `slide_page_${n - 1}`;
    return settle(canvas.grid, [...canvas.elements, { id, kind: "slide", title: "", content: "", cell: { column: 0, row: 0, columnSpan: 1, rowSpan: 1 } }]);
  }
  if (slide && Boolean(slide.hidden) === viewerVisible) {
    const elements = canvas.elements.map((element) => (element !== slide ? element : viewerVisible ? withoutHidden(element) : { ...element, hidden: true }));
    return settle(canvas.grid, elements, viewerVisible ? [slide.id] : []);
  }
  return canvas;
}

/** One line per element for the system prompt and tool results; content is read back with get_workspace_state(targetId). */
export function describeCanvas(canvas: CanvasState): string {
  if (!canvas.elements.length) return "Canvas: empty.";
  const rows = Math.max(canvas.grid.rows, ...canvas.elements.filter((e) => !e.hidden).map((e) => e.cell.row + e.cell.rowSpan - 1));
  const lines = canvas.elements.map(({ id, kind, title, cell, hidden }) => {
    const span = cell.columnSpan > 1 || cell.rowSpan > 1 ? ` spanning ${cell.columnSpan}x${cell.rowSpan}` : "";
    return `${id} [${kind}]${title ? ` "${title}"` : ""} ${hidden ? "hidden" : `column ${cell.column}, row ${cell.row}${span}`}`;
  });
  return `Canvas ${canvas.grid.columns} columns x ${rows} rows: ${lines.join("; ")}.`;
}

/** Restores a saved canvas, dropping anything malformed (the file may be old or hand-edited). */
export function readSavedCanvas(raw: unknown): CanvasState {
  const value = (raw && typeof raw === "object" ? raw : {}) as Partial<CanvasState>;
  const grid = readGrid(EMPTY_CANVAS.grid, value.grid?.columns, value.grid?.rows);
  if (typeof grid === "string" || !Array.isArray(value.elements)) return EMPTY_CANVAS;
  const items = value.elements.slice(0, CANVAS_LIMITS.elements).map((saved) => {
    const { cell, ...rest } = (saved && typeof saved === "object" ? saved : {}) as Partial<CanvasElement>;
    // Hidden elements never placed carry a 0 cell, and placement may have pushed a box past the cell limit: drop
    // just that cell field, so the box is placed again instead of the whole canvas being lost.
    const placed = Object.fromEntries(Object.entries(cell ?? {}).filter(([, value]) => typeof value === "number" && value >= 1 && value <= CANVAS_LIMITS.cellIndex));
    return { ...rest, ...placed };
  });
  if (!items.length) return { grid, elements: [] };
  // One malformed box (an old or hand-edited file) costs only that box.
  const kept = items.filter((item) => putCanvasElements({ grid, elements: [] }, [item]).ok);
  if (kept.length < items.length) console.warn("[CanvasStore] dropped malformed boxes from a saved canvas", { dropped: items.length - kept.length });
  const result = kept.length ? putCanvasElements({ grid, elements: [] }, kept) : { ok: true as const, canvas: { grid, elements: [] } };
  if (!result.ok) console.warn("[CanvasStore] saved canvas unreadable, starting empty", { error: result.error });
  return result.ok ? result.canvas : EMPTY_CANVAS;
}
