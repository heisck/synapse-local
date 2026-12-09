"use client";

import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { FIT_SCALE_LIMITS, boxNeedAfterMeasure, nextFitScale, type BoxNeed, type SmallestMeasure } from "@/lib/workspace/fit-canvas-to-screen";
import { cn } from "@/lib/utils";

/** Re-measuring after each change settles in a few steps; this many in a row without a resize means something is off. */
const MAX_STEPS_PER_RESIZE = 8;
/** A box's need is reported in steps this big. */
const NEED_STEP_PX = 16;

/**
 * A box body whose content grows to fill the box or shrinks so it is not cut off (owner, 2026-12-08). Past the
 * smallest readable scale the content scrolls inside the box instead. The learner's textSize sets the smallest scale,
 * so "make it bigger" is never undone by fitting.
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
      if (stepsRef.current >= MAX_STEPS_PER_RESIZE) return;
      const next = nextFitScale(
        { boxWidth: body.clientWidth, boxHeight: body.clientHeight, contentWidth: shownWidth / current, contentHeight: shownHeight / current, scale: current },
        limits,
      );
      if (next !== current) {
        stepsRef.current += 1;
        setScale(next);
      }
    };
    const observer = new ResizeObserver(() => {
      stepsRef.current = 0;
      fitRef.current?.();
    });
    observer.observe(body);
    observer.observe(content);
    return () => {
      observer.disconnect();
      fitRef.current = null;
    };
  }, [textZoom]);
  // Each new scale lays the content out again; measure once more until it settles.
  useLayoutEffect(() => {
    scaleRef.current = scale;
    fitRef.current?.();
  }, [scale]);

  return (
    <div ref={bodyRef} data-canvas-body="" data-fit-scale={scale} className="flex min-h-0 flex-1 flex-col overflow-auto">
      {/* Short content sits in the middle of its box; auto margins drop to 0 when it is taller, so it scrolls from its top. */}
      <div ref={contentRef} data-canvas-content="" style={scale !== 1 ? { zoom: scale } : undefined} className={cn("w-full", centred && "my-auto")}>
        {children}
      </div>
    </div>
  );
}
