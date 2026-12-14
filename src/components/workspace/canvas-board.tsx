"use client";

import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { motion } from "framer-motion";
import type { Spec } from "@json-render/core";
import { CatalogueBox } from "@/components/widgets/catalogue-box";
import { WidgetFrame } from "@/components/widgets/widget-frame";
import { CodeBlock, EquationBlock, RichText } from "@/components/workspace/teaching-blocks";
import { DATA_KINDS, type CanvasElement, type CanvasState, type TextSize } from "@/lib/workspace/canvas-state";
import { placeElementsInGrid } from "@/lib/workspace/place-elements-in-grid";
import { CANVAS_GAP_PX, columnsThatFit, growBoxesIntoEmptyCells, packUsedRows, type BoxNeed } from "@/lib/workspace/fit-canvas-to-screen";
import { hugSlideBox, layoutFittedBoard, reflowedRowHeights } from "@/lib/workspace/place-slide-on-board";
import { FitContentToBox } from "@/components/workspace/fit-content-to-box";
import { measureDrawnExtent } from "@/lib/workspace/centre-drawn-content";
import { CAPTION_INSET_PX, placeCaptionOnBoard, type CaptionPlace, type CaptionSpot } from "@/lib/workspace/pick-caption-spot";
import { cn } from "@/lib/utils";
import { drawInPieces } from "@/lib/workspace/draw-in-pieces";
import { getLiveWidget } from "@/lib/widgets/live-widgets";

/** On a narrow screen (columns reflowed), a row never gets shorter than this and the board scrolls instead. */
const MIN_ROW_PX = 220;
/** On a full-width screen every row fits; this only stops a row collapsing to nothing on a tiny window. */
const MIN_FITTED_ROW_PX = 60;
/** textSize scales the whole box body (text, widgets, charts) with CSS zoom. */
const TEXT_ZOOM: Record<TextSize, number> = { small: 0.85, normal: 1, large: 1.25, xlarge: 1.6 };

/** A learner's action in a widget, passed to the voice screen, which may start a turn with it. */
type WidgetEventHandler = (elementId: string, message: string) => void;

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
  mascotCorner,
  curtain,
  pointAt,
  waiting,
  slideAspect,
}: {
  /** The open page's width / height: its box takes that shape (decision 17). */
  slideAspect?: number;
  /** Parts built but not yet reached by the voice (phase 8 decision 11): each keeps its cell, unseen and unread. */
  waiting?: ReadonlySet<string>;
  onWidgetEvent?: WidgetEventHandler;
  /** Boxes the voice has just reached glow once (phase 7 chunk 6); a new key glows them again. */
  pointAt?: { ids: readonly string[]; key: number };
  /** While the next part is built (decision 45): covers the grid, which keeps rendering underneath, but not the reply. */
  curtain?: ReactNode;
  canvas: CanvasState;
  slide: ReactNode;
  /** The spoken reply: a caption card floating over the boxes where it hides least of what they draw. */
  reply?: ReactNode;
  scrollRequest?: { id: string };
  /** The corner the floating mascot sits in, over the board (owner, 2026-12-11): the reply card keeps clear of it. */
  mascotCorner?: string;
}) {
  const boardRef = useRef<HTMLDivElement>(null);
  // A part leaving `waiting` draws in (decision 11): the frame fades in, then its pieces in reading order. Before paint,
  // so the box never shows whole first.
  const wasWaiting = useRef<ReadonlySet<string>>(new Set());
  /** Boxes on screen at the last paint; null before the first, so a board opened with boxes does not animate them all. */
  const wasShown = useRef<ReadonlySet<string> | null>(null);
  const visibleKey = canvas.elements.filter((element) => !element.hidden).map((element) => element.id).join("\n");
  useLayoutEffect(() => {
    const before = wasWaiting.current;
    wasWaiting.current = waiting ?? new Set();
    const shownBefore = wasShown.current;
    const shownNow = new Set(visibleKey ? visibleKey.split("\n") : []);
    wasShown.current = shownNow;
    const board = boardRef.current;
    if (!board) return;
    const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    const drawIn = (id: string, why: "part" | "arrived") => {
      const box = board.querySelector<HTMLElement>(`[data-canvas-element="${CSS.escape(id)}"]`);
      if (!box) return;
      if (!reduced && typeof box.animate === "function") box.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 180, easing: "ease-out", fill: "backwards" });
      const body = box.querySelector("[data-canvas-body]") ?? box;
      const pieces = drawInPieces(body, 120);
      // A custom widget draws in inside its own frame; a widget just mounted runs its own first paint.
      if (why === "part") getLiveWidget(id)?.send?.("synapse:reveal", {});
      console.info("[Parts] drew in", { id, why, pieces, reduced: Boolean(reduced) });
    };
    before.forEach((id) => { if (!waiting?.has(id) && shownNow.has(id)) drawIn(id, "part"); });
    // Any other box that comes on screen draws in the same way (owner, 2026-12-12: nothing should just appear); a
    // waiting part draws in when it is released, above.
    if (shownBefore) shownNow.forEach((id) => { if (!shownBefore.has(id) && !before.has(id) && !waiting?.has(id)) drawIn(id, "arrived"); });
  }, [waiting, visibleKey]);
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
  const fitColumns = size.width ? columnsThatFit(size.width) : canvas.grid.columns;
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
  // Each fitted box reports the height that shows its content at full size; rows of pictures lend it room.
  const [needs, setNeeds] = useState<ReadonlyMap<string, BoxNeed>>(() => new Map());
  const noteNeed = useCallback((id: string, need: BoxNeed) => setNeeds((prev) => (prev.get(id)?.full === need.full && prev.get(id)?.least === need.least ? prev : new Map(prev).set(id, need))), []);
  const captionShown = Boolean(reply);
  const fitted = useMemo(() => {
    if (reflowed || !size.height) return undefined;
    const kinds = new Map(visible.map((element) => [element.id, element.kind]));
    return layoutFittedBoard({ cells, columns, board: size, kindOf: (id) => kinds.get(id) ?? "text", needOf: (id) => needs.get(id), pictureKinds: PICTURE_KINDS, minRow: MIN_FITTED_ROW_PX, slideAspect, captionShown });
  }, [reflowed, size, visible, cells, columns, needs, slideAspect, captionShown]);
  const placed = useMemo(() => {
    if (fitted) return { cells: fitted.cells, rows: fitted.rows };
    if (!reflowed) { const packed = packUsedRows(cells); return { cells: growBoxesIntoEmptyCells(packed.cells, columns), rows: packed.rows }; }
    const usedRows = Math.max(1, ...[...cells.values()].map((cell) => cell.row + cell.rowSpan - 1));
    return { cells, rows: Math.min(3, usedRows) };
  }, [fitted, cells, reflowed, columns]);
  const screenRows = placed.rows;
  const fittedRow = (size.height - CANVAS_GAP_PX * (screenRows - 1)) / screenRows;
  const rowHeight = !size.height ? MIN_ROW_PX : reflowed ? Math.max(MIN_ROW_PX, fittedRow) : Math.max(MIN_FITTED_ROW_PX, fittedRow);
  // Narrow screens: rows of `rowHeight`, but a row the page has to itself takes the page's own height.
  const reflowedSlide = useMemo(() => {
    const slideElement = visible.find((element) => element.kind === "slide");
    const cell = slideElement && placed.cells.get(slideElement.id);
    if (!reflowed || !size.width || !slideAspect || !slideElement || !cell) return undefined;
    const width = ((size.width - CANVAS_GAP_PX * (columns - 1)) / columns) * cell.columnSpan + CANVAS_GAP_PX * (cell.columnSpan - 1);
    const usedRows = Math.max(1, ...[...placed.cells.values()].map((other) => other.row + other.rowSpan - 1));
    const rows = reflowedRowHeights(placed.cells, usedRows, rowHeight, { id: slideElement.id, width, aspect: slideAspect });
    const height = rows.slice(cell.row - 1, cell.row - 1 + cell.rowSpan).reduce((sum, row) => sum + row, 0) + CANVAS_GAP_PX * (cell.rowSpan - 1);
    return { rows, slide: { id: slideElement.id, size: hugSlideBox({ width, height }, slideAspect) } };
  }, [reflowed, size.width, slideAspect, visible, placed.cells, columns, rowHeight]);
  const rowHeights = fitted?.rowHeights ?? reflowedSlide?.rows;
  const slideBox = fitted?.slide ?? reflowedSlide?.slide;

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

  const replyRef = useRef<HTMLElement>(null);
  const [replyPlace, setReplyPlace] = useState<CaptionPlace>({ spot: "bottom-centre", nudge: 0 });
  const replySpot = replyPlace.spot;
  const hasReply = captionShown;
  // The box being taught: the last one pointed at or landed. It stays the focus after its glow fades, because the talk
  // stays on it, and the card keeps off it (FOCUS_WEIGHT).
  const focusRef = useRef<readonly string[]>([]);
  const placeRef = useRef<(() => void) | undefined>(undefined);
  const lastSpotRef = useRef<CaptionSpot | undefined>(undefined);
  useEffect(() => {
    if (!pointAt?.ids.length) return;
    focusRef.current = pointAt.ids;
    // The screen report places the card as the board does, so it needs the same focus (Astra review, 2026-12-12).
    if (boardRef.current) boardRef.current.dataset.captionFocus = pointAt.ids.join(" ");
    placeRef.current?.();
  }, [pointAt]);
  useLayoutEffect(() => {
    const board = boardRef.current, card = replyRef.current, area = board?.parentElement;
    if (!hasReply || !board || !card || !area || typeof ResizeObserver === "undefined") return;
    // The spot carries over from the last reply's card: each reply starting afresh moved the card for every new
    // reply (owner's screencast, 2026-12-12).
    let spot: CaptionSpot | undefined = lastSpotRef.current;
    // Boxes land, fit, centre and scroll over many frames: look again a moment after things settle.
    let queued = 0;
    const soon = () => { if (!queued) queued = window.setTimeout(() => { queued = 0; place(); }, 250); };
    const sizes = new ResizeObserver(soon);
    const place = () => {
      // A box that resizes (a slide moving to its side column narrows the boxes beside it) re-places the card: it was
      // left where an earlier layout had room (browser test, 2026-12-12). Observing a box twice is a no-op.
      board.querySelectorAll("[data-canvas-element]").forEach((box) => sizes.observe(box));
      const placed = placeCaptionOnBoard(area, board, card, measureDrawnExtent, focusRef.current, spot);
      if (!placed) return;
      const next: CaptionPlace = { spot: placed.spot, nudge: placed.nudge, ...(placed.width ? { width: placed.width } : {}), ...(placed.shift ? { shift: placed.shift } : {}) };
      spot = next.spot;
      lastSpotRef.current = next.spot;
      card.dataset.captionBoard = placed.boardKey;
      setReplyPlace((was) => (was.spot === next.spot && was.nudge === next.nudge && was.width === next.width && was.shift === next.shift ? was : next));
    };
    place();
    placeRef.current = place;
    sizes.observe(area);
    sizes.observe(card);
    const changes = new MutationObserver(soon);
    changes.observe(board, { childList: true, subtree: true, attributes: true, attributeFilter: ["data-drawn", "data-centre-shift", "data-fit-scale", "data-waiting"] });
    board.addEventListener("scroll", soon, { passive: true });
    return () => {
      placeRef.current = undefined;
      sizes.disconnect();
      changes.disconnect();
      board.removeEventListener("scroll", soon);
      clearTimeout(queued);
    };
  }, [hasReply, mascotCorner]);

  const gridTracks = `${fitted?.columnsTemplate ?? columns}|${rowHeights?.join(",") ?? rowHeight}`;

  return (
    <div className="flex h-full min-h-0 w-full flex-col gap-3" data-testid="canvas">
      {/* The mascot floats over the board (owner, 2026-12-11: "put the mascot on top of the canvas so the canvas is taller"). */}
      <div className="relative flex min-h-0 flex-1 flex-col">
      <div ref={boardRef} data-canvas-board="" data-scene-panel="canvas" inert={Boolean(curtain)} onWheel={() => setUserScrolled(scrollRequest)} onTouchMove={() => setUserScrolled(scrollRequest)} className="relative min-h-0 flex-1 overflow-y-auto overflow-x-hidden [scrollbar-gutter:stable]">
        <div
          className="grid"
          style={{ gap: CANVAS_GAP_PX, gridTemplateColumns: fitted?.columnsTemplate ?? `repeat(${columns}, minmax(0, 1fr))`, gridAutoRows: `${rowHeight}px`, gridTemplateRows: rowHeights?.map((height) => `${height}px`).join(" ") }}
          data-columns={columns}
        >
          {visible.map((element) => {
            const cell = placed.cells.get(element.id) ?? element.cell;
            const slideSize = slideBox?.id === element.id ? `${slideBox.size.width}x${slideBox.size.height}` : "";
            return (
              <motion.section
                key={element.id}
                layout
                // Measure for a glide only when the box can have moved: its cell, the grid's tracks or the page's size.
                // Without this every board render (a widget event, a pointed box) measured every box.
                layoutDependency={`${gridTracks}|${cell.column},${cell.columnSpan},${cell.row},${cell.rowSpan}|${slideSize}`}
                transition={{ type: "spring", stiffness: 260, damping: 30 }}
                // A layout glide moves the box by transform, which no observer sees: the card placed mid-glide read
                // the old frames and stayed off-centre (browser test, 2026-12-12). Place it again once the box rests.
                onLayoutAnimationComplete={() => placeRef.current?.()}
                data-canvas-element={element.id}
                data-kind={element.kind}
                aria-label={element.title || element.id.replaceAll("_", " ")}
                // The page's box wraps the page (its own shape), centred in its cell or at the top of a side column.
                style={{
                  gridColumn: `${cell.column} / span ${cell.columnSpan}`,
                  gridRow: `${cell.row} / span ${cell.rowSpan}`,
                  ...(slideBox?.id === element.id ? { width: slideBox.size.width, height: slideBox.size.height, justifySelf: fitted?.slide?.justify ?? "center", alignSelf: fitted?.slide?.side ? "start" : "center" } : {}),
                }}
                data-slide-side={slideBox?.id === element.id ? fitted?.slide?.side ?? "stacked" : undefined}
                data-pointed={pointAt?.ids.includes(element.id) ? "" : undefined}
                data-waiting={waiting?.has(element.id) ? "" : undefined}
                aria-hidden={waiting?.has(element.id) || undefined}
                // A class, not an inline style: the layout animation owns the box's inline visibility and clears it.
                className={cn("relative flex min-h-0 min-w-0 flex-col overflow-hidden rounded-2xl border border-border bg-card/80 text-left", element.kind === "slide" ? "p-1.5" : "p-3", waiting?.has(element.id) && "invisible")}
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
      {reply && (
        // Floats over the boxes (owner, 2026-12-11: "isolate the message box and make it overlap the div"); a solid card
        // with the one shadow on the board, since it is the one thing that floats. It glides between spots.
        <motion.section
          ref={replyRef}
          layout="position"
          // It glides only when it is placed somewhere new.
          layoutDependency={replyPlace}
          transition={{ duration: 0.25, ease: "easeOut" }}
          data-scene-panel="response"
          data-caption-spot={replySpot}
          aria-label="Reply"
          // Stepped in from its edge to clear the floating mascot (pickCaptionSpot's nudge).
          // Narrowed to fit a free corner when one exists (owner, 2026-12-12), else the class's full width.
          style={{
            ...(replyPlace.nudge ? { [replySpot.startsWith("top") ? "top" : "bottom"]: CAPTION_INSET_PX + replyPlace.nudge } : {}),
            ...(replyPlace.width ? { width: replyPlace.width } : {}),
            // Slid sideways into the middle of the free space it sits in (pickCaptionSpot's shift).
            ...(replyPlace.shift
              ? replySpot.endsWith("left") ? { left: CAPTION_INSET_PX + replyPlace.shift }
                : replySpot.endsWith("right") ? { right: CAPTION_INSET_PX - replyPlace.shift }
                : { left: `calc(50% + ${replyPlace.shift}px)` }
              : {}),
          }}
          data-caption-shift={replyPlace.shift ?? 0}
          data-caption-width={replyPlace.width ?? "full"}
          className={cn(
            "absolute z-30 max-h-[45%] w-[min(44rem,calc(100%-1.5rem))] overflow-auto rounded-2xl border border-border bg-card px-4 py-3 shadow-lg",
            replySpot.startsWith("top") ? "top-3" : "bottom-3",
            replySpot.endsWith("left") ? "left-3" : replySpot.endsWith("right") ? "right-3" : "left-1/2 -translate-x-1/2",
          )}
        >
          {reply}
        </motion.section>
      )}
      </div>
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
