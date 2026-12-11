import { describeBoxAsText } from "./describe-box-as-text";
import { packUsedRows } from "./fit-canvas-to-screen";
import { WIDGET_HTML_MAX_CHARS } from "../widgets/build-widget-document";
import { checkWidgetSpec, shorthandSpec } from "../widgets/check-widget-spec";
import { MAX_GRID_COLUMNS, placeElementsInGrid, swapElementCells, type GridCell, type GridSize } from "./place-elements-in-grid";

export const CANVAS_ELEMENT_KINDS = ["text", "equation", "code", "slide", "ui", "image", "video", "chart", "diagram", "quiz", "widget"] as const;
export type CanvasElementKind = (typeof CANVAS_ELEMENT_KINDS)[number];
/** Kinds drawn from `data` through the widget catalogue: `ui` is a whole spec, the rest one component's props. */
export const SHORTHAND_WIDGET_TYPES: Partial<Record<CanvasElementKind, string>> = { image: "Image", video: "Video", chart: "Chart", diagram: "Diagram", quiz: "Quiz" };
export const DATA_KINDS = new Set<CanvasElementKind>(["ui", ...(Object.keys(SHORTHAND_WIDGET_TYPES) as CanvasElementKind[])]);
export const TEXT_SIZES = ["small", "normal", "large", "xlarge"] as const;
export type TextSize = (typeof TEXT_SIZES)[number];

export interface CanvasElement {
  id: string;
  kind: CanvasElementKind;
  title: string;
  /** text: prose with $$maths$$, Markdown tables and code fences. equation: LaTeX only. code: source. widget: HTML. slide: unused. */
  content: string;
  /** ui: a checked json-render spec. Shorthand kinds: the spec of their one component. */
  data?: unknown;
  textSize?: TextSize;
  cell: GridCell;
  hidden?: boolean;
}

export interface CanvasState {
  /** The grid the model asked for. On a full-width screen all used rows share the screen (it never scrolls); empty rows are dropped. */
  grid: GridSize;
  elements: CanvasElement[];
}

export const EMPTY_CANVAS: CanvasState = { grid: { columns: 2, rows: 2 }, elements: [] };
export const CANVAS_LIMITS = { elements: 24, contentChars: 8_000, widgetChars: WIDGET_HTML_MAX_CHARS, titleChars: 80, rows: 12, cellIndex: 50 } as const;
const ID_PATTERN = /^[A-Za-z0-9_-]{1,40}$/;

export type CanvasChange = { ok: true; canvas: CanvasState; notes?: string[] } | { ok: false; error: string };

/** A shorthand box as it is stored: already the one-component spec (a saved canvas read back, or GET then PUT). */
function isStoredShorthand(kind: CanvasElementKind, data: unknown) {
  const spec = data as { root?: unknown; elements?: Record<string, { type?: unknown }> } | null;
  return Boolean(spec && typeof spec === "object" && typeof spec.root === "string" && spec.elements && typeof spec.elements === "object"
    && spec.elements[spec.root]?.type === SHORTHAND_WIDGET_TYPES[kind]);
}

/** Checks a data kind's `data` and returns the spec to store. */
function checkElementData(id: string, kind: CanvasElementKind, data: unknown) {
  const asSpec = kind === "ui" || isStoredShorthand(kind, data);
  const check = checkWidgetSpec(asSpec ? data : shorthandSpec(SHORTHAND_WIDGET_TYPES[kind]!, data));
  return check.ok ? check : { ok: false as const, error: `${id}: ${check.error}` };
}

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
const BOX_FIELDS = new Set<string>(["id", "kind", "title", "content", "hidden", "data", "textSize", ...CELL_FIELDS]);
/** More prose lines than this in a text box earns a note (the teaching rule is three short lines; tables don't count). */
const TEXT_BOX_LINES = 4;

/** A refused value as the model sent it, short: the model and the log both need to see what was wrong. */
const sent = (value: unknown) => (JSON.stringify(value) ?? String(value)).slice(0, 40);

/** Create or update elements by id. Fields left out keep their value; a new element without a cell takes the first free one. */
const rewrites = (item: Record<string, unknown>) => ["kind", "title", "content", "data"].some((key) => item[key] !== undefined);

export function putCanvasElements(canvas: CanvasState, rawItems: unknown, columns?: unknown, rows?: unknown): CanvasChange {
  const grid = readGrid(canvas.grid, columns, rows);
  if (typeof grid === "string") return { ok: false, error: grid };
  // An empty list is what Antigravity's call_mcp_tool makes of boxes it can't carry (antigravity-cli#1529).
  if (!Array.isArray(rawItems) || rawItems.length === 0) return { ok: false, error: "elements must be a non-empty list of {id, kind, title, content, column, row, columnSpan, rowSpan, hidden}. If you did write boxes, they were lost on the way: send elements as one JSON string instead." };
  const elements = [...canvas.elements];
  const priority: string[] = [];
  const notes: string[] = [];
  for (const [n, raw] of rawItems.entries()) {
    // "Got null" for the id made hydrogen-low resend the same empty box four times (2026-12-09): name the real fault.
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return { ok: false, error: `Box ${n + 1} in elements arrived empty (${raw === null ? "null" : Array.isArray(raw) ? "a list" : typeof raw}), not a box: if you wrote it in full, it was lost on the way, so send elements as one JSON string; e.g. {"id":"stack_demo","kind":"ui","title":"Stack","data":{"root":"main","elements":{…}}}.` };
    const item = raw as Record<string, unknown>;
    if (typeof item.id !== "string" || !ID_PATTERN.test(item.id)) return { ok: false, error: `Each element needs an id of letters, digits, _ or - (max 40), e.g. "quadratic_formula". Got ${JSON.stringify(item.id ?? null)}.` };
    if (item.kind !== undefined && !CANVAS_ELEMENT_KINDS.includes(item.kind as CanvasElementKind)) return { ok: false, error: `kind must be one of ${CANVAS_ELEMENT_KINDS.join(", ")} (${item.id} got ${sent(item.kind)}).` };
    if (item.title !== undefined && typeof item.title !== "string") return { ok: false, error: `title of ${item.id} must be text.` };
    if (item.content !== undefined && typeof item.content !== "string") return { ok: false, error: `content of ${item.id} must be text.` };
    if (item.hidden !== undefined && typeof item.hidden !== "boolean") return { ok: false, error: `hidden of ${item.id} must be true or false.` };
    if (item.textSize !== undefined && !TEXT_SIZES.includes(item.textSize as TextSize)) return { ok: false, error: `textSize of ${item.id} must be one of ${TEXT_SIZES.join(", ")} (got ${sent(item.textSize)}).` };
    for (const field of CELL_FIELDS) {
      const value = item[field];
      if (value !== undefined && (typeof value !== "number" || !Number.isInteger(value) || value < 1 || value > CANVAS_LIMITS.cellIndex)) return { ok: false, error: `${field} of ${item.id} must be a whole number from 1 to ${CANVAS_LIMITS.cellIndex} (cells count from the top left).` };
    }
    const index = elements.findIndex((element) => element.id === item.id);
    const existing = index >= 0 ? elements[index] : undefined;
    const kind = (item.kind as CanvasElementKind | undefined) ?? existing?.kind ?? "text";
    const maxChars = kind === "widget" ? CANVAS_LIMITS.widgetChars : CANVAS_LIMITS.contentChars;
    // The limit applies to the content the box ends up with: a widget turned into text keeps its HTML.
    const resultingContent = (item.content as string | undefined) ?? existing?.content ?? "";
    if (resultingContent.length > maxChars) return { ok: false, error: `content of ${item.id} is over ${maxChars} characters; ${kind === "widget" ? "make the widget smaller" : "split it into more elements"}.` };
    if (kind === "widget" && !(item.content ?? existing?.content ?? "").trim()) return { ok: false, error: `${item.id} is a widget box, so its content must be the widget's HTML (with <style> and <script> inline).` };
    if (kind === "slide" && elements.some((element) => element.kind === "slide" && element.id !== item.id)) return { ok: false, error: `There is already a slide element (${elements.find((e) => e.kind === "slide")!.id}); move that one instead.` };
    let data = existing?.kind === kind ? existing.data : undefined;
    if (DATA_KINDS.has(kind) && (item.data !== undefined || data === undefined)) {
      if (item.data === undefined) return { ok: false, error: `${item.id} is a ${kind} box, so it needs data. ${kind === "ui" ? "data is a ui spec" : `data is the ${SHORTHAND_WIDGET_TYPES[kind]} props`}.` };
      const checked = checkElementData(item.id, kind, item.data);
      if (!checked.ok) return checked;
      data = checked.spec;
      notes.push(...checked.notes.map((note) => `${item.id}: ${note}`));
    } else if (!DATA_KINDS.has(kind) && item.data !== undefined) return { ok: false, error: `${item.id} is a ${kind} box; data is only for ${[...DATA_KINDS].join(", ")}. Put text in content.` };
    const movesCell = CELL_FIELDS.some((field) => item[field] !== undefined);
    const cell = { ...(existing?.cell ?? { column: 0, row: 0, columnSpan: 1, rowSpan: 1 }) };
    for (const field of CELL_FIELDS) if (item[field] !== undefined) cell[field] = item[field] as number;
    // A new element given only a span still lands in the first free cell.
    if (!existing && (item.column === undefined || item.row === undefined)) { cell.column = 0; cell.row = 0; }
    const next: CanvasElement = {
      id: item.id, kind, cell,
      title: ((item.title as string | undefined) ?? existing?.title ?? "").slice(0, CANVAS_LIMITS.titleChars),
      content: (item.content as string | undefined) ?? existing?.content ?? "",
      ...(data !== undefined ? { data } : {}),
      ...((item.textSize ?? existing?.textSize) && (item.textSize ?? existing?.textSize) !== "normal" ? { textSize: (item.textSize ?? existing?.textSize) as TextSize } : {}),
      // Rewriting a hidden box means showing it (2026-12-09 round 4: luna turned the hidden stack box into a quiz and hid
      // the chart, leaving a blank screen while it said "I've set up a check"). Moving it alone keeps it hidden.
      ...((item.hidden ?? (existing?.hidden && !rewrites(item))) ? { hidden: true } : {}),
    };
    // A field the box doesn't have was dropped without a word, so the model thought its change happened (2026-12-10).
    const unknownFields = Object.keys(item).filter((key) => !BOX_FIELDS.has(key));
    if (unknownFields.length) notes.push(`${item.id}: ${unknownFields.map((key) => key.slice(0, 30)).join(", ")} ${unknownFields.length === 1 ? "is not a box field and was" : "are not box fields and were"} ignored. A box has ${[...BOX_FIELDS].join(", ")}.`);
    const proseLines = kind === "text" && typeof item.content === "string" ? item.content.split("\n").filter((line) => line.trim() && !line.trim().startsWith("|")).length : 0;
    if (proseLines > TEXT_BOX_LINES) notes.push(`${item.id}: ${proseLines} lines of text is a wall to read. Keep a text box to ${TEXT_BOX_LINES - 1} short lines and show the rest (a Diagram, Steps or a step-through).`);
    if (existing) elements[index] = next;
    else elements.push(next);
    if (movesCell || (existing?.hidden && !next.hidden)) priority.push(next.id);
  }
  // Hidden boxes piled up over a lesson until put_elements refused (2026-12-09, Sonnet's compiler lesson): the oldest
  // hidden boxes this call did not touch make room, and the note names them.
  if (elements.length > CANVAS_LIMITS.elements) {
    const touched = new Set(rawItems.map((raw) => (raw as Record<string, unknown>).id));
    const spare = elements.filter((element) => element.hidden && !touched.has(element.id)).slice(0, elements.length - CANVAS_LIMITS.elements).map((element) => element.id);
    if (elements.length - spare.length > CANVAS_LIMITS.elements) return { ok: false, error: `The canvas holds at most ${CANVAS_LIMITS.elements} elements; remove some first.` };
    const dropped = new Set(spare);
    elements.splice(0, elements.length, ...elements.filter((element) => !dropped.has(element.id)));
    notes.push(`The canvas holds at most ${CANVAS_LIMITS.elements} boxes, so the oldest hidden ones were removed: ${spare.join(", ")}.`);
    console.info("[CanvasState] removed old hidden boxes to make room", { removed: spare });
  }
  return { ok: true, canvas: settle(grid, elements, priority), ...(notes.length ? { notes } : {}) };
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

/** Rows of boxes the screen holds before each gets too short to read (the teaching prompt asks for one to three). */
export const SCREEN_ROWS = 3;

/**
 * Hides the oldest shown boxes, never the ones just put or the document's slide, until the rest fit in SCREEN_ROWS rows
 * (2026-12-09 round 4: luna stacked five full-width boxes, and every one shrank to its smallest and was still cut off).
 * Hidden boxes keep their content; the note names them so the model can show one again.
 */
const BIG_TEXT: ReadonlySet<TextSize | undefined> = new Set(["large", "xlarge"]);

/**
 * When a put makes a box's words large or xlarge, the other boxes are hidden so that box can fill the screen: bigger
 * words in the same box only fit if the box grows (2026-12-09 round 4: luna made the stack lesson large beside a quiz,
 * and its buttons were cut off). Boxes from the same put and the slide stay.
 */
export function clearScreenForBiggerText(before: CanvasState, after: CanvasState, justPut: ReadonlySet<string>): { canvas: CanvasState; hidden: string[]; enlarged: string[] } {
  const was = new Map(before.elements.map((e) => [e.id, e.textSize]));
  const enlarged = after.elements.filter((e) => justPut.has(e.id) && !e.hidden && BIG_TEXT.has(e.textSize) && was.get(e.id) !== e.textSize).map((e) => e.id);
  if (!enlarged.length) return { canvas: after, hidden: [], enlarged };
  const hidden = after.elements.filter((e) => !e.hidden && !justPut.has(e.id) && e.kind !== "slide").map((e) => e.id);
  if (!hidden.length) return { canvas: after, hidden, enlarged };
  return { canvas: { ...after, elements: after.elements.map((e) => (hidden.includes(e.id) ? { ...e, hidden: true } : e)) }, hidden, enlarged };
}

/**
 * A new plan of parts clears the screen (decision 11): every shown box but the slide and the ones the voice keeps is
 * hidden, so the builder lays its parts out on a clean grid. Hidden boxes can be shown again later.
 */
export function hideBoxesExcept(canvas: CanvasState, keep: ReadonlySet<string>): { canvas: CanvasState; hidden: string[] } {
  const hidden = canvas.elements.filter((e) => !e.hidden && e.kind !== "slide" && !keep.has(e.id)).map((e) => e.id);
  if (!hidden.length) return { canvas, hidden };
  return { canvas: settle(canvas.grid, canvas.elements.map((e) => (hidden.includes(e.id) ? { ...e, hidden: true } : e))), hidden };
}

export function makeRoomOnScreen(canvas: CanvasState, justPut: ReadonlySet<string>): { canvas: CanvasState; hidden: string[] } {
  const hidden: string[] = [];
  const rowsUsed = () => packUsedRows(new Map(canvas.elements.filter((e) => !e.hidden && !hidden.includes(e.id)).map((e) => [e.id, e.cell]))).rows;
  // Oldest first: an updated box keeps its place in the list and a new one goes at the end.
  for (const element of canvas.elements) {
    if (rowsUsed() <= SCREEN_ROWS) break;
    if (!element.hidden && !justPut.has(element.id) && element.kind !== "slide") hidden.push(element.id);
  }
  if (!hidden.length) return { canvas, hidden };
  return { canvas: { ...canvas, elements: canvas.elements.map((e) => (hidden.includes(e.id) ? { ...e, hidden: true } : e)) }, hidden };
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
/** `textChars`: also quote what each shown box says, cut to that many characters (`describeBoxAsText`). */
export function describeCanvas(canvas: CanvasState, textChars?: number): string {
  if (!canvas.elements.length) return "Canvas: empty.";
  const rows = Math.max(canvas.grid.rows, ...canvas.elements.filter((e) => !e.hidden).map((e) => e.cell.row + e.cell.rowSpan - 1));
  const lines = canvas.elements.map((element) => {
    const { id, kind, title, cell, hidden, textSize } = element;
    const span = cell.columnSpan > 1 || cell.rowSpan > 1 ? ` spanning ${cell.columnSpan}x${cell.rowSpan}` : "";
    const says = textChars && !hidden ? describeBoxAsText(element, textChars) : "";
    return `${id} [${kind}]${title ? ` "${title}"` : ""} ${hidden ? "hidden" : `column ${cell.column}, row ${cell.row}${span}`}${textSize ? ` text ${textSize}` : ""}${says ? ` says "${says}"` : ""}`;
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
