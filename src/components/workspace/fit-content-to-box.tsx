"use client";

import { useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { centringShiftX, measureDrawnExtent } from "@/lib/workspace/centre-drawn-content";
import { FIT_SCALE_LIMITS, boxNeedAfterMeasure, nextFitScale, type BoxNeed, type SmallestMeasure } from "@/lib/workspace/fit-canvas-to-screen";
import { cn } from "@/lib/utils";

/** Re-measuring after each change settles in a few steps; this many in a row without a resize means something is off. */
const MAX_STEPS_PER_RESIZE = 8;
/** A box's need is reported in steps this big. */
const NEED_STEP_PX = 16;

/**
 * A box body whose content grows to fill the box or shrinks so it is not cut off (owner, 2026-12-08). Past the
 * smallest readable scale the content scrolls inside the box instead. The learner's textSize sets the smallest scale,
 * so "make it bigger" is never undone by fitting. Once the scale settles, content drawn to one side is moved to the
 * middle of the box (owner, 2026-12-11), as the widget page does for its own content.
 */
export function FitContentToBox({
  textZoom = 1,
  centred,
  onNeed,
  children,
}: {
  textZoom?: number;
  centred: boolean;
  /** Told the box heights (whole box with its title) that show the content at full size and at its smallest scale, so the board can lend it room. */
  onNeed?: (need: BoxNeed) => void;
  children: ReactNode;
}) {
  const onNeedRef = useRef(onNeed);
  useLayoutEffect(() => {
    onNeedRef.current = onNeed;
  });
  const needRef = useRef<BoxNeed>({ full: 0, least: 0 });
  const bodyRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(textZoom);
  const scaleRef = useRef(scale);
  const fitRef = useRef<(() => void) | null>(null);
  const stepsRef = useRef(0);
  const smallestRef = useRef<SmallestMeasure | null>(null);
  /** Sideways move that centres the drawn content, in the body's own px. */
  const [shiftX, setShiftX] = useState(0);
  const shiftRef = useRef(0);

  useLayoutEffect(() => {
    const body = bodyRef.current, content = contentRef.current;
    if (!body || !content || typeof ResizeObserver === "undefined") return;
    const limits = { min: textZoom > 1 ? textZoom : FIT_SCALE_LIMITS.min * textZoom, max: FIT_SCALE_LIMITS.max * textZoom };
    fitRef.current = () => {
      const bodyRect = body.getBoundingClientRect();
      if (!bodyRect.height) return;
      const current = scaleRef.current;
      // Rects include every outer zoom and transform (a box mid-animation); their ratio gives sizes in the body's own px.
      const shownHeight = (content.getBoundingClientRect().height / bodyRect.height) * body.clientHeight;
      const shownWidth = Math.max(body.scrollWidth, body.clientWidth);
      // The whole box at full size: its title and padding plus the content at scale textZoom. Steps of NEED_STEP_PX, so a
      // line re-wrapping at a new scale does not move the rows again.
      const chrome = (body.parentElement?.offsetHeight ?? body.clientHeight) - body.clientHeight;
      const step = (px: number) => Math.ceil(px / NEED_STEP_PX) * NEED_STEP_PX;
      const measured = boxNeedAfterMeasure(
        { chrome, contentHeight: shownHeight / current, width: body.clientWidth, scale: current, fullScale: textZoom, minScale: limits.min },
        smallestRef.current,
      );
      smallestRef.current = measured.smallest;
      const need = { full: step(measured.full), least: step(measured.least) };
      if (Math.abs(need.full - needRef.current.full) >= NEED_STEP_PX || Math.abs(need.least - needRef.current.least) >= NEED_STEP_PX) {
        needRef.current = need;
        onNeedRef.current?.(need);
      }
      // Past the step limit the scale stays, but the move is still measured: a box narrowed after its last fit (the
      // slide moving beside it, 2026-12-12) kept a 236 px move from its wide size and cut its text off on the right.
      const next = stepsRef.current >= MAX_STEPS_PER_RESIZE ? current : nextFitScale(
        { boxWidth: body.clientWidth, boxHeight: body.clientHeight, contentWidth: shownWidth / current, contentHeight: shownHeight / current, scale: current },
        limits,
      );
      if (next !== current) {
        stepsRef.current += 1;
        setScale(next);
        return;
      }
      // Rect px to the body's own px, as above. Measured where it is drawn now, less the move as it stands this frame
      // (computed style follows a running glide; the target move does not, and mid-glide content read as off the left).
      const ratio = body.clientHeight / bodyRect.height;
      const drawn = shownWidth > body.clientWidth + 1 ? null : measureDrawnExtent(content);
      const first = content.firstElementChild;
      const moved = ((first ? parseFloat(getComputedStyle(first).translate) || 0 : 0) * current) / ratio;
      const shift = drawn
        ? Math.round(centringShiftX({ left: bodyRect.left, right: bodyRect.left + body.clientWidth / ratio }, { left: drawn.left - moved, right: drawn.right - moved }) * ratio)
        : 0;
      if (shift !== shiftRef.current) {
        shiftRef.current = shift;
        setShiftX(shift);
      }
    };
    const refit = () => {
      stepsRef.current = 0;
      fitRef.current?.();
    };
    const observer = new ResizeObserver(refit);
    observer.observe(body);
    observer.observe(content);
    // New content that keeps the wrapper's size (a card added to a row) resizes nothing, so sizes alone missed it and
    // kept the old fit and move (browser test, 2026-12-11). Changes are measured once per frame.
    let frame = 0;
    const changes = new MutationObserver(() => {
      if (!frame) frame = requestAnimationFrame(() => { frame = 0; refit(); });
    });
    changes.observe(content, { childList: true, subtree: true, characterData: true });
    return () => {
      observer.disconnect();
      changes.disconnect();
      cancelAnimationFrame(frame);
      fitRef.current = null;
    };
  }, [textZoom]);
  // Each new scale lays the content out again; measure once more until it settles.
  useLayoutEffect(() => {
    scaleRef.current = scale;
    fitRef.current?.();
  }, [scale]);

  return (
    <div ref={bodyRef} data-canvas-body="" data-fit-scale={scale} data-centre-shift={shiftX || undefined} className="flex min-h-0 flex-1 flex-col overflow-auto">
      {/* Short content sits in the middle of its box; auto margins drop to 0 when it is taller, so it scrolls from its top.
          Centring moves the children, not this full-width wrapper, and clips the wrapper's empty side while they are
          moved: a moved wrapper widened the box's scroll area by the move (browser test, 2026-12-11). Moves are in the
          wrapper's zoomed px, hence / scale. */}
      <div
        ref={contentRef}
        data-canvas-content=""
        style={{ zoom: scale !== 1 ? scale : undefined, ...(shiftX ? { "--centre-x": `${shiftX / scale}px`, overflowX: "clip" } : {}) } as CSSProperties}
        className={cn("w-full", centred && "my-auto", shiftX && "[&>*]:translate-x-(--centre-x) [&>*]:transition-[translate] [&>*]:duration-200 motion-reduce:[&>*]:transition-none")}
      >
        {children}
      </div>
    </div>
  );
}
