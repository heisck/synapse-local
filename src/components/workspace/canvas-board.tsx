"use client";

import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { motion } from "framer-motion";
import type { Spec } from "@json-render/core";
import { CatalogueBox } from "@/components/widgets/catalogue-box";
import { WidgetFrame } from "@/components/widgets/widget-frame";
import { CodeBlock, EquationBlock, RichText } from "@/components/workspace/teaching-blocks";
import { DATA_KINDS, type CanvasElement, type CanvasState, type TextSize } from "@/lib/workspace/canvas-state";
import { placeElementsInGrid } from "@/lib/workspace/place-elements-in-grid";
import { CANVAS_GAP_PX, MIN_COLUMN_PX, growBoxesIntoEmptyCells, measureRowNeeds, packUsedRows, shareRowHeights, type BoxNeed } from "@/lib/workspace/fit-canvas-to-screen";
import { FitContentToBox } from "@/components/workspace/fit-content-to-box";
import { cn } from "@/lib/utils";

/** On a narrow screen (columns reflowed), a row never gets shorter than this and the board scrolls instead. */
const MIN_ROW_PX = 220;
/** On a full-width screen every row fits; this only stops a row collapsing to nothing on a tiny window. */
const MIN_FITTED_ROW_PX = 60;
/** textSize scales the whole box body (text, widgets, charts) with CSS zoom. */
const TEXT_ZOOM: Record<TextSize, number> = { small: 0.85, normal: 1, large: 1.25, xlarge: 1.6 };

/** A learner's action in a widget, passed to the voice screen, which may start a turn with it. */
export type WidgetEventHandler = (elementId: string, message: string) => void;

/**
 * The model's named boxes on a grid. On a full-width screen the boxes always fit one screen and the board never
 * scrolls (owner, 2026-12-08): rows with no box take no space, and each box's content is scaled to fill its box,
 * scrolling inside the box only past the smallest readable size. A narrow screen reflows into fewer columns and scrolls.
 */
export function CanvasBoard({
  canvas,
  slide,
  reply,
  scrollRequest,
  onWidgetEvent,
  replyClearOf,
  curtain,
  pointAt,
}: {
  onWidgetEvent?: WidgetEventHandler;
  /** Boxes the voice has just reached glow once (phase 7 chunk 6); a new key glows them again. */
  pointAt?: { ids: readonly string[]; key: number };
  /** While the next part is built (decision 45): covers the grid, which keeps rendering underneath, but not the reply. */
  curtain?: ReactNode;
  canvas: CanvasState;
  slide: ReactNode;
  /** The spoken reply, shown in its own full-width box under the grid. */
  reply?: ReactNode;
  scrollRequest?: { id: string };
  /** The bottom corner the floating mascot sits in: kept clear in the reply box, or under the board when there is none. */
  replyClearOf?: "left" | "right";
}) {
  const boardRef = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  useLayoutEffect(() => {
    const el = boardRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const measure = () => setSize({ width: el.clientWidth, height: el.clientHeight });
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    measure();
    return () => observer.disconnect();
  }, []);

  const visible = useMemo(() => canvas.elements.filter((element) => !element.hidden), [canvas.elements]);
  // Too narrow for the model's columns: reflow into fewer, keeping reading order (row by row).
  const fitColumns = size.width ? Math.max(1, Math.floor((size.width + CANVAS_GAP_PX) / (MIN_COLUMN_PX + CANVAS_GAP_PX))) : canvas.grid.columns;
  const columns = Math.min(canvas.grid.columns, fitColumns);
  const cells = useMemo(() => {
    if (columns === canvas.grid.columns) return new Map(visible.map((element) => [element.id, element.cell]));
    const ordered = [...visible].sort((a, b) => a.cell.row - b.cell.row || a.cell.column - b.cell.column);
    return placeElementsInGrid({ columns, rows: canvas.grid.rows }, ordered.map(({ id, cell }) => ({ id, cell: { columnSpan: cell.columnSpan, rowSpan: cell.rowSpan } }))).cells;
  }, [visible, columns, canvas.grid]);
  // Full width: rows that hold no shown box are dropped and the rest share the screen, so a quiz left in rows 5-6 after
  // the boxes above are hidden fills the screen, and a box alone in its rows spans the full width. Boxes animate when rows change. Reflowed onto a narrow screen, about
  // three boxes fit per screen and the board scrolls.
  const reflowed = columns < canvas.grid.columns;
  const placed = useMemo(() => {
    if (!reflowed) { const packed = packUsedRows(cells); return { cells: growBoxesIntoEmptyCells(packed.cells, columns), rows: packed.rows }; }
    const usedRows = Math.max(1, ...[...cells.values()].map((cell) => cell.row + cell.rowSpan - 1));
    return { cells, rows: Math.min(3, usedRows) };
  }, [cells, reflowed, columns]);
  const screenRows = placed.rows;
  const fittedRow = (size.height - CANVAS_GAP_PX * (screenRows - 1)) / screenRows;
  const rowHeight = !size.height ? MIN_ROW_PX : reflowed ? Math.max(MIN_ROW_PX, fittedRow) : Math.max(MIN_FITTED_ROW_PX, fittedRow);
  // Each fitted box reports the height that shows its content at full size; rows of pictures lend it room.
  const [needs, setNeeds] = useState<ReadonlyMap<string, BoxNeed>>(() => new Map());
  const noteNeed = useCallback((id: string, need: BoxNeed) => setNeeds((prev) => (prev.get(id)?.full === need.full && prev.get(id)?.least === need.least ? prev : new Map(prev).set(id, need))), []);
  const rowHeights = useMemo(() => {
    if (!size.height || reflowed) return undefined;
    const kinds = new Map(visible.map((element) => [element.id, element.kind]));
    const rowNeeds = measureRowNeeds(placed.cells, screenRows, (id) => kinds.get(id) ?? "text", (id) => needs.get(id), PICTURE_KINDS);
    return shareRowHeights(size.height - CANVAS_GAP_PX * (screenRows - 1), rowNeeds).map((height) => Math.max(MIN_FITTED_ROW_PX, height));
  }, [size.height, reflowed, visible, placed.cells, screenRows, needs]);

  useEffect(() => {
    if (scrollRequest && boardRef.current) scrollBoxIntoBoard(boardRef.current, scrollRequest.id, "smooth");
  }, [scrollRequest]);
  // The reply box grows as the answer streams and shrinks the board: keep the requested box in view until the user
  // scrolls or the model asks for another.
  const [userScrolled, setUserScrolled] = useState<{ id: string } | undefined>();
  useEffect(() => {
    if (!scrollRequest || userScrolled === scrollRequest || !boardRef.current) return;
    scrollBoxIntoBoard(boardRef.current, scrollRequest.id, "instant");
  }, [size.height, scrollRequest, userScrolled]);

  return (
    <div className="flex h-full min-h-0 w-full flex-col gap-3" data-testid="canvas">
      {/* With no reply box under the board, the mascot in a bottom corner would sit on the boxes: keep a strip clear. */}
      <div className={cn("relative flex min-h-0 flex-1 flex-col", !reply && replyClearOf && "mb-16")}>
      <div ref={boardRef} data-canvas-board="" data-scene-panel="canvas" inert={Boolean(curtain)} onWheel={() => setUserScrolled(scrollRequest)} onTouchMove={() => setUserScrolled(scrollRequest)} className="relative min-h-0 flex-1 overflow-y-auto overflow-x-hidden [scrollbar-gutter:stable]">
        <div
          className="grid"
          style={{ gap: CANVAS_GAP_PX, gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))`, gridAutoRows: `${rowHeight}px`, gridTemplateRows: rowHeights?.map((height) => `${height}px`).join(" ") }}
          data-columns={columns}
        >
          {visible.map((element) => {
            const cell = placed.cells.get(element.id) ?? element.cell;
            return (
              <motion.section
                key={element.id}
                layout
                transition={{ type: "spring", stiffness: 260, damping: 30 }}
                data-canvas-element={element.id}
                data-kind={element.kind}
                aria-label={element.title || element.id.replaceAll("_", " ")}
                style={{ gridColumn: `${cell.column} / span ${cell.columnSpan}`, gridRow: `${cell.row} / span ${cell.rowSpan}` }}
                data-pointed={pointAt?.ids.includes(element.id) ? "" : undefined}
                className="relative flex min-h-0 min-w-0 flex-col overflow-hidden rounded-2xl border border-border bg-card/80 p-3 text-left"
              >
                {pointAt?.ids.includes(element.id) && (
                  <span key={pointAt.key} data-point-ring="" aria-hidden className="pointer-events-none absolute inset-0 z-10 rounded-2xl" />
                )}
                {element.title && element.kind !== "slide" && (
                  <h3 className="mb-2 shrink-0 truncate text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">{element.title}</h3>
                )}
                {fills(element.kind) ? (
                  <div data-canvas-body="" style={element.textSize ? { zoom: TEXT_ZOOM[element.textSize] } : undefined} className="flex min-h-0 flex-1 flex-col">
                    <CanvasElementBody element={element} slide={slide} onWidgetEvent={onWidgetEvent} onNeed={noteNeed} />
                  </div>
                ) : (
                  // Centred only in a box that fits on one screen: in a taller one (narrow screens scroll), the content
                  // could sit below the fold.
                  <FitContentToBox textZoom={element.textSize ? TEXT_ZOOM[element.textSize] : 1} centred={cell.rowSpan <= screenRows} onNeed={(need) => noteNeed(element.id, need)}>
                    <CanvasElementBody element={element} slide={slide} onWidgetEvent={onWidgetEvent} />
                  </FitContentToBox>
                )}
              </motion.section>
            );
          })}
        </div>
      </div>
      {curtain && (
        <div data-board-curtain="" className="absolute inset-0 z-20 flex flex-col items-center justify-center gap-3 rounded-2xl bg-background">
          {curtain}
        </div>
      )}
      </div>
      {reply && (
        <section data-scene-panel="response" aria-label="Reply" className={cn("max-h-[24%] min-h-0 shrink-0 overflow-auto rounded-2xl border border-border bg-card/80 px-4 py-3", replyClearOf === "left" && "pl-16", replyClearOf === "right" && "pr-16")}
          data-reply-clear-of={replyClearOf}>
          {reply}
        </section>
      )}
    </div>
  );
}

/**
 * Scrolls the board just enough to show the whole box (its top, if it is taller than the board). Uses the box's layout
 * position: scrollIntoView reads the moving rectangle while the boxes animate to new row heights and stops a few px short.
 */
export function scrollBoxIntoBoard(board: HTMLElement, id: string, behavior: ScrollBehavior) {
  const box = board.querySelector<HTMLElement>(`[data-canvas-element="${CSS.escape(id)}"]`);
  if (!box) return;
  const top = box.offsetTop;
  const bottom = top + box.offsetHeight;
  let target = board.scrollTop;
  if (bottom > target + board.clientHeight) target = bottom - board.clientHeight;
  if (top < target) target = top;
  if (target !== board.scrollTop) board.scrollTo({ top: target, behavior });
}

/** Memoised on the element object, which only changes when the model changes that box. */
/** Boxes whose one picture, video, chart or diagram grows to fill the box instead of sitting small in it. */
const FILL_KINDS: ReadonlySet<string> = new Set(["image", "video", "chart", "diagram"]);
/** Bodies that size themselves to the box (the slide, a widget's frame, a picture or chart filling it). */
const fills = (kind: string) => kind === "slide" || kind === "widget" || FILL_KINDS.has(kind);
/** Boxes that scale to any height, so their rows can lend height to a box whose content needs more. */
const PICTURE_KINDS: ReadonlySet<string> = new Set(["slide", ...FILL_KINDS]);

const CanvasElementBody = memo(function CanvasElementBody({ element, slide, onWidgetEvent, onNeed }: { element: CanvasElement; slide: ReactNode; onWidgetEvent?: WidgetEventHandler; onNeed?: (id: string, need: BoxNeed) => void }) {
  if (DATA_KINDS.has(element.kind) && element.data) return <CatalogueBox id={element.id} spec={element.data as Spec} onTellTutor={onWidgetEvent} fill={FILL_KINDS.has(element.kind)} />;
  switch (element.kind) {
    case "widget":
      return <WidgetFrame id={element.id} html={element.content} onSend={onWidgetEvent} onNeed={onNeed} />;
    case "slide":
      return slide ?? <p className="m-auto text-sm text-muted-foreground">No document open.</p>;
    case "equation":
      return <EquationBlock formula={element.content.replace(/^\s*(?:\$\$|\\\[)|(?:\$\$|\\\])\s*$/g, "")} />;
    case "code":
      return <CodeBlock code={element.content} />;
    default:
      return <RichText text={element.content} />;
  }
});
