"use client";

import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { motion } from "framer-motion";
import { CodeBlock, EquationBlock, RichText } from "@/components/workspace/teaching-blocks";
import type { CanvasElement, CanvasState } from "@/lib/workspace/canvas-state";
import { placeElementsInGrid } from "@/lib/workspace/place-elements-in-grid";
import { cn } from "@/lib/utils";

export const CANVAS_GAP_PX = 12;
/** Narrower than this per column, the board drops columns and reflows (phones, narrow windows). */
export const MIN_COLUMN_PX = 180;
const MIN_ROW_PX = 140;

/**
 * The model's named boxes on a grid. The requested rows always fit one screen; extra rows scroll.
 * Each box scrolls its own content, so nothing is ever cut off without a scrollbar.
 */
export function CanvasBoard({
  canvas,
  slide,
  reply,
  scrollRequest,
}: {
  canvas: CanvasState;
  slide: ReactNode;
  /** The spoken reply, shown in its own full-width box under the grid. */
  reply?: ReactNode;
  scrollRequest?: { id: string };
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
  // The model's rows fill one screen even before every box exists, so boxes don't jump as they arrive.
  // Reflowed onto a narrow screen, about three boxes fit per screen instead of the model's rows.
  const screenRows = columns < canvas.grid.columns ? Math.min(3, Math.ceil((canvas.grid.rows * canvas.grid.columns) / columns)) : canvas.grid.rows;
  const rowHeight = size.height ? Math.max(MIN_ROW_PX, (size.height - CANVAS_GAP_PX * (screenRows - 1)) / screenRows) : MIN_ROW_PX;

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
      <div ref={boardRef} data-canvas-board="" data-scene-panel="canvas" onWheel={() => setUserScrolled(scrollRequest)} onTouchMove={() => setUserScrolled(scrollRequest)} className="relative min-h-0 flex-1 overflow-y-auto overflow-x-hidden [scrollbar-gutter:stable]">
        <div
          className="grid"
          style={{ gap: CANVAS_GAP_PX, gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))`, gridAutoRows: `${rowHeight}px` }}
          data-columns={columns}
        >
          {visible.map((element) => {
            const cell = cells.get(element.id) ?? element.cell;
            return (
              <motion.section
                key={element.id}
                layout
                transition={{ type: "spring", stiffness: 260, damping: 30 }}
                data-canvas-element={element.id}
                data-kind={element.kind}
                aria-label={element.title || element.id.replaceAll("_", " ")}
                style={{ gridColumn: `${cell.column} / span ${cell.columnSpan}`, gridRow: `${cell.row} / span ${cell.rowSpan}` }}
                className="flex min-h-0 min-w-0 flex-col overflow-hidden rounded-2xl border border-border bg-card/80 p-3 text-left"
              >
                {element.title && element.kind !== "slide" && (
                  <h3 className="mb-2 shrink-0 truncate text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">{element.title}</h3>
                )}
                <div data-canvas-body="" className={cn("min-h-0 flex-1", element.kind === "slide" ? "flex flex-col" : "overflow-auto")}>
                  <CanvasElementBody element={element} slide={slide} />
                </div>
              </motion.section>
            );
          })}
        </div>
      </div>
      {reply && (
        <section data-scene-panel="response" aria-label="Reply" className="max-h-[24%] min-h-0 shrink-0 overflow-auto rounded-2xl border border-border bg-card/80 px-4 py-3">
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
const CanvasElementBody = memo(function CanvasElementBody({ element, slide }: { element: CanvasElement; slide: ReactNode }) {
  switch (element.kind) {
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
