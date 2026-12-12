"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Maximize2 } from "lucide-react";
import type { NormalizedBox, PageAnalysis } from "@/lib/documents/document-types";
import type { WorkstationRecord } from "@/lib/workstations/workstation-store";
import { cn } from "@/lib/utils";

export interface SlideViewerProps {
  workstation: WorkstationRecord;
  page: number;
  scrollRequest?: { edge: "top" | "bottom" };
  /** Wrap the box around the page: as wide as the whole page is at the viewer's height. */
  fitToContent?: boolean;
  /** Fill the parent's height (a canvas box) instead of the plain screen's fixed slide height. */
  fillHeight?: boolean;
  mode?: "fit" | "fill" | "cover";
  zoom: number;
  panX: number;
  panY: number;
  focusElementId?: string | null;
  focusBox?: NormalizedBox | null;
  screenSharingEnabled?: boolean;
  onPageChange?: (nextPage: number) => void;
  /** The open page's shape (width / height), once known: the board gives the page's box that shape. */
  onPageAspect?: (aspect: number) => void;
  onViewportChange?: (patch: { mode?: "fit" | "fill" | "cover"; zoom?: number; panX?: number; panY?: number; reset?: boolean }) => void;
  fetchImpl?: typeof fetch;
}

export function SlideViewer({
  workstation,
  page,
  scrollRequest,
  fitToContent = false,
  fillHeight = false,
  mode = "fit",
  zoom,
  panX,
  panY,
  focusElementId,
  focusBox,
  screenSharingEnabled = false,
  onPageChange,
  onViewportChange,
  onPageAspect,
  fetchImpl = fetch,
}: SlideViewerProps) {
  const pageKey = `${workstation.id}:${page}`;
  const [pageResult, setPageResult] = useState<{
    key: string;
    status: "ready" | "error";
    analysis: PageAnalysis | null;
  } | null>(null);

  useEffect(() => {
    const ac = new AbortController();

    void fetchImpl(`/api/workstations/${encodeURIComponent(workstation.id)}/pages/${page}`, {
      signal: ac.signal,
    })
      .then(async (res) => {
        if (!res || !res.ok) throw new Error("Could not read page");
        const data = (await res.json()) as { analysis?: PageAnalysis };
        if (!ac.signal.aborted && data.analysis) {
          setPageResult({ key: pageKey, status: "ready", analysis: data.analysis });
        }
      })
      .catch((err) => {
        if (ac.signal.aborted) return;
        console.warn("[SlideViewer] page analysis failed", { page, error: err });
        setPageResult({ key: pageKey, status: "error", analysis: null });
      });

    return () => ac.abort();
  }, [workstation.id, page, pageKey, fetchImpl]);

  const status = pageResult?.key === pageKey ? pageResult.status : "loading";
  const analysis = pageResult?.key === pageKey ? pageResult.analysis : null;

  const imageUrl = `/api/workstations/${encodeURIComponent(workstation.id)}/pages/${page}/image`;
  const clampedZoom = Math.max(1, Math.min(4, zoom));
  const viewport = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ width: 0, height: 0, chrome: 0 });
  const [loaded, setLoaded] = useState({ key: "", width: 0, height: 0 });
  useLayoutEffect(() => {
    const el = viewport.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    // chrome: border plus scrollbar gutter, which a set width must include.
    const measure = () => setSize({ width: el.clientWidth, height: el.clientHeight, chrome: Math.max(0, el.offsetWidth - el.clientWidth) });
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    measure();
    return () => observer.disconnect();
  }, []);
  const source = analysis?.size ?? (loaded.key === pageKey ? loaded : null);
  const aspect = source && source.width > 0 && source.height > 0 ? source.width / source.height : undefined;
  useEffect(() => {
    if (aspect) onPageAspect?.(aspect);
  }, [aspect, onPageAspect]);
  // Fitting the box to the page sets the viewer's width from its height; the page then fills it exactly in Fit.
  const contentWidth = fitToContent && source && size.height ? Math.ceil((source.width / source.height) * size.height) : undefined;
  const fitWidth = source && size.width && size.height ? size.width / source.width : 0;
  const fitHeight = source && size.height ? size.height / source.height : 0;
  const scale = mode === "fill" ? fitWidth : mode === "cover" ? Math.max(fitWidth, fitHeight) : Math.min(fitWidth, fitHeight);
  const width = source && scale ? source.width * scale * clampedZoom : undefined;
  const height = source && scale ? source.height * scale * clampedZoom : undefined;

  // Only a new page, sizing, pan, focus or scroll request moves the scroll; a resize keeps the user's position.
  const zoomAnchor = useRef<{ x: number; y: number; left: number; top: number } | null>(null);
  const applied = useRef<{ key: string; request?: { edge: "top" | "bottom" } }>({ key: "" });
  const placementKey = JSON.stringify([pageKey, mode, clampedZoom, panX, panY, focusBox]);
  useLayoutEffect(() => {
    const el = viewport.current;
    if (!el || !width || !height) return;
    if (applied.current.key === placementKey && applied.current.request === scrollRequest) return;
    applied.current = { key: placementKey, request: scrollRequest };
    // Native scroll bounds keep the page reachable even when a focus box is near an edge.
    const anchor = zoomAnchor.current;
    zoomAnchor.current = null;
    if (anchor) {
      // A wheel zoom keeps the point under the pointer where it was.
      el.scrollLeft = width * anchor.x - anchor.left;
      el.scrollTop = height * anchor.y - anchor.top;
      return;
    }
    const centerX = focusBox ? focusBox.x + focusBox.width / 2 : (1 - panX) / 2;
    const centerY = focusBox ? focusBox.y + focusBox.height / 2 : (1 - panY) / 2;
    el.scrollLeft = width * centerX - el.clientWidth / 2;
    el.scrollTop = mode === "fill" && !focusBox && panY === 0 ? 0 : height * centerY - el.clientHeight / 2;
    if (scrollRequest) el.scrollTop = scrollRequest.edge === "bottom" ? el.scrollHeight : 0;
  }, [width, height, panX, panY, focusBox, mode, pageKey, scrollRequest, placementKey]);

  // No buttons: the teacher turns and zooms the pages. The learner zooms with a pinch (a touchpad pinch is a wheel
  // with Ctrl) or Ctrl and the wheel. The plain wheel and two fingers always scroll: the page once zoomed, else the
  // board around it. Dragging looks around too; a double-click resets and the arrow keys turn pages.
  // Owner, 2026-12-12: after a pinch, two fingers zoomed again instead of moving the page.
  const latest = useRef({ zoom: clampedZoom, width, height, onViewportChange });
  useLayoutEffect(() => {
    latest.current = { zoom: clampedZoom, width, height, onViewportChange };
  });
  useEffect(() => {
    const el = viewport.current;
    if (!el) return;
    const onWheel = (event: WheelEvent) => {
      const now = latest.current;
      if (!now.width || !now.height || !now.onViewportChange) return;
      const pinch = event.ctrlKey || event.metaKey;
      // A plain wheel or two-finger swipe is the browser's: it scrolls the page, or the board around a fitted page
      // (review, 2026-12-12: zooming there took the board's scrolling and cancelled sideways swipes).
      if (!pinch) return;
      event.preventDefault();
      const next = Math.max(1, Math.min(4, Number((now.zoom * Math.exp(-event.deltaY * 0.002)).toFixed(2))));
      if (next === now.zoom) return;
      const rect = el.getBoundingClientRect();
      const left = event.clientX - rect.left;
      const top = event.clientY - rect.top;
      const offsetTop = Math.max(0, (el.clientHeight - now.height) / 2);
      const offsetLeft = Math.max(0, (el.clientWidth - now.width) / 2);
      zoomAnchor.current = {
        x: Math.max(0, Math.min(1, (el.scrollLeft + left - offsetLeft) / now.width)),
        y: Math.max(0, Math.min(1, (el.scrollTop + top - offsetTop) / now.height)),
        left,
        top,
      };
      now.onViewportChange({ zoom: next });
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, []);
  const drag = useRef<{ x: number; y: number; left: number; top: number } | null>(null);

  return (
    <div
      className={cn("flex h-full min-h-0 flex-col", contentWidth ? "max-w-full" : "w-full")}
      style={contentWidth ? { width: contentWidth + size.chrome } : undefined}
      data-testid="slide-viewer"
      data-page={page}
      data-status={status}
      data-parts={analysis?.elements.length}
      data-screen-shared={screenSharingEnabled || undefined}
    >
      <div ref={viewport} data-page-viewport data-scene-panel="viewer" tabIndex={0}
        aria-label={`${workstation.name}, page ${page} of ${workstation.pageCount}. Pinch or Ctrl and scroll to zoom, scroll or drag to look around, arrow keys turn pages.`}
        onPointerDown={(event) => {
          const el = event.currentTarget;
          if (event.pointerType !== "mouse" || event.button !== 0) return;
          if (el.scrollWidth <= el.clientWidth && el.scrollHeight <= el.clientHeight) return;
          // Holding the button down otherwise starts the browser's own picture drag or a text selection.
          event.preventDefault();
          // That also stops the click focusing the page, which the arrow keys need.
          el.focus({ preventScroll: true });
          drag.current = { x: event.clientX, y: event.clientY, left: el.scrollLeft, top: el.scrollTop };
          el.setPointerCapture?.(event.pointerId);
        }}
        onPointerMove={(event) => {
          const start = drag.current;
          if (!start) return;
          event.currentTarget.scrollLeft = start.left - (event.clientX - start.x);
          event.currentTarget.scrollTop = start.top - (event.clientY - start.y);
        }}
        onPointerUp={() => { drag.current = null; }}
        onPointerCancel={() => { drag.current = null; }}
        onDoubleClick={() => onViewportChange?.({ reset: true })}
        onKeyDown={(event) => {
          const el = event.currentTarget;
          // Arrows scroll a zoomed page first; at a fitted page they turn it.
          if (el.scrollWidth > el.clientWidth + 1) return;
          if (event.key === "ArrowRight" && page < workstation.pageCount) onPageChange?.(page + 1);
          else if (event.key === "ArrowLeft" && page > 1) onPageChange?.(page - 1);
          else return;
          event.preventDefault();
        }}
        style={contentWidth ? { width: contentWidth + size.chrome, maxWidth: "100%" } : undefined}
        className={cn("relative select-none overflow-auto overscroll-contain rounded-xl border border-border/60 bg-background/95", clampedZoom > 1 && "cursor-grab active:cursor-grabbing",
          // A fitted page never scrolls, so it keeps no scrollbar gutter: the page fills its box edge to edge.
          (clampedZoom > 1 || mode !== "fit") && "[scrollbar-gutter:stable]", fillHeight ? "min-h-0 flex-1" : "h-[52dvh] min-h-32")}>
        <div className="relative mx-auto" style={{ width, height, marginTop: height ? Math.max(0, (size.height - height) / 2) : 0 }}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img key={pageKey} src={imageUrl} alt={`${workstation.name} page ${page}`}
            data-scene-page={page} data-workstation={workstation.id} data-zoom={clampedZoom} data-mode={mode}
            data-doc-width={analysis?.size?.width} data-doc-height={analysis?.size?.height}
            data-elements={JSON.stringify(analysis?.elements.map(({ id, box }) => ({ id, box })) ?? [])}
            draggable={false}
            onLoad={(event) => setLoaded({ key: pageKey, width: event.currentTarget.naturalWidth, height: event.currentTarget.naturalHeight })}
            className="block w-full max-w-none select-none" />
          {focusBox && (
            <div
              data-testid="focused-element-box"
              className={cn(
                "pointer-events-none absolute rounded-md border-2 border-primary bg-primary/10 shadow-[0_0_0_9999px_rgba(0,0,0,0.22)] transition-all duration-300",
              )}
              style={{
                left: `${(focusBox.x * 100).toFixed(3)}%`,
                top: `${(focusBox.y * 100).toFixed(3)}%`,
                width: `${(focusBox.width * 100).toFixed(3)}%`,
                height: `${(focusBox.height * 100).toFixed(3)}%`,
              }}
            >
              {focusElementId && (
                <span className="absolute -top-5 left-0 inline-flex items-center gap-1 rounded bg-primary px-1.5 py-0.5 text-[10px] font-semibold text-primary-foreground">
                  <Maximize2 className="h-2.5 w-2.5" />
                  {focusElementId}
                </span>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
