"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { ChevronLeft, ChevronRight, Eye, Maximize2, RotateCcw, ZoomIn, ZoomOut } from "lucide-react";
import type { NormalizedBox, PageAnalysis } from "@/lib/documents/document-types";
import type { WorkstationRecord } from "@/lib/workstations/workstation-store";
import { cn } from "@/lib/utils";

export interface SlideViewerProps {
  workstation: WorkstationRecord;
  page: number;
  scrollRequest?: { edge: "top" | "bottom" };
  /** Wrap the box around the page: as wide as the whole page is at the viewer's height. */
  fitToContent?: boolean;
  mode?: "fit" | "fill" | "cover";
  zoom: number;
  panX: number;
  panY: number;
  focusElementId?: string | null;
  focusBox?: NormalizedBox | null;
  screenSharingEnabled?: boolean;
  onPageChange?: (nextPage: number) => void;
  onViewportChange?: (patch: { mode?: "fit" | "fill" | "cover"; zoom?: number; panX?: number; panY?: number; reset?: boolean }) => void;
  fetchImpl?: typeof fetch;
}

export function SlideViewer({
  workstation,
  page,
  scrollRequest,
  fitToContent = false,
  mode = "fit",
  zoom,
  panX,
  panY,
  focusElementId,
  focusBox,
  screenSharingEnabled = false,
  onPageChange,
  onViewportChange,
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
  // Fitting the box to the page sets the viewer's width from its height; the page then fills it exactly in Fit.
  const contentWidth = fitToContent && source && size.height ? Math.ceil((source.width / source.height) * size.height) : undefined;
  const fitWidth = source && size.width && size.height ? size.width / source.width : 0;
  const fitHeight = source && size.height ? size.height / source.height : 0;
  const scale = mode === "fill" ? fitWidth : mode === "cover" ? Math.max(fitWidth, fitHeight) : Math.min(fitWidth, fitHeight);
  const width = source && scale ? source.width * scale * clampedZoom : undefined;
  const height = source && scale ? source.height * scale * clampedZoom : undefined;

  // Only a new page, sizing, pan, focus or scroll request moves the scroll; a resize keeps the user's position.
  const applied = useRef<{ key: string; request?: { edge: "top" | "bottom" } }>({ key: "" });
  const placementKey = JSON.stringify([pageKey, mode, clampedZoom, panX, panY, focusBox]);
  useLayoutEffect(() => {
    const el = viewport.current;
    if (!el || !width || !height) return;
    if (applied.current.key === placementKey && applied.current.request === scrollRequest) return;
    applied.current = { key: placementKey, request: scrollRequest };
    // Native scroll bounds keep the page reachable even when a focus box is near an edge.
    const centerX = focusBox ? focusBox.x + focusBox.width / 2 : (1 - panX) / 2;
    const centerY = focusBox ? focusBox.y + focusBox.height / 2 : (1 - panY) / 2;
    el.scrollLeft = width * centerX - el.clientWidth / 2;
    el.scrollTop = mode === "fill" && !focusBox && panY === 0 ? 0 : height * centerY - el.clientHeight / 2;
    if (scrollRequest) el.scrollTop = scrollRequest.edge === "bottom" ? el.scrollHeight : 0;
  }, [width, height, panX, panY, focusBox, mode, pageKey, scrollRequest, placementKey]);

  return (
    <div
      className={cn("flex h-full min-h-0 flex-col gap-2", contentWidth ? "max-w-full" : "w-full")}
      // Fitted to the page: the toolbar wraps to the page's width instead of widening the box.
      style={contentWidth ? { width: contentWidth + size.chrome } : undefined}
      data-testid="slide-viewer"
      data-page={page}
    >
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
        <div className="flex min-w-0 items-center gap-2">
          <span className="truncate font-medium text-foreground">{workstation.name}</span>
          <span className="shrink-0 whitespace-nowrap rounded-md bg-muted px-1.5 py-0.5 font-mono text-[11px]">
            {page} / {workstation.pageCount}
          </span>
          {status === "loading" && <span className="text-[11px] text-amber-700 dark:text-amber-300">Reading slide…</span>}
          {status === "ready" && analysis && (
            <span className="shrink-0 whitespace-nowrap rounded-md bg-emerald-500/15 px-1.5 py-0.5 text-[11px] text-emerald-700 dark:text-emerald-300">
              {analysis.mode} · {analysis.elements.length} parts
            </span>
          )}
          {screenSharingEnabled && (
            <span className="inline-flex items-center gap-1 rounded-md bg-sky-500/15 px-1.5 py-0.5 text-[11px] text-sky-300">
              <Eye className="h-3 w-3" /> Screen shared
            </span>
          )}
        </div>

        <div className="flex items-center gap-1">
          <button
            type="button"
            aria-label="Previous page"
            disabled={page <= 1}
            onClick={() => onPageChange?.(Math.max(1, page - 1))}
            className="rounded-lg p-1.5 transition-colors hover:bg-muted disabled:opacity-40"
          >
            <ChevronLeft className="h-4 w-4" />
          </button>
          <button
            type="button"
            aria-label="Next page"
            disabled={page >= workstation.pageCount}
            onClick={() => onPageChange?.(Math.min(workstation.pageCount, page + 1))}
            className="rounded-lg p-1.5 transition-colors hover:bg-muted disabled:opacity-40"
          >
            <ChevronRight className="h-4 w-4" />
          </button>
          {(["fit", "fill"] as const).map((sizing) => (
            <button key={sizing} type="button" aria-pressed={mode === sizing && zoom === 1}
              className="rounded-lg px-2 py-1 hover:bg-muted" onClick={() => onViewportChange?.({ mode: sizing, reset: true })}>
              {sizing === "fit" ? "Fit" : "Fill"}
            </button>
          ))}
          <button
            type="button"
            aria-label="Zoom out"
            disabled={clampedZoom <= 1}
            onClick={() => onViewportChange?.({ zoom: Math.max(1, Number((clampedZoom - 0.5).toFixed(2))) })}
            className="rounded-lg p-1.5 transition-colors hover:bg-muted disabled:opacity-40"
          >
            <ZoomOut className="h-4 w-4" />
          </button>
          <button
            type="button"
            aria-label="Zoom in"
            disabled={clampedZoom >= 4}
            onClick={() => onViewportChange?.({ zoom: Math.min(4, Number((clampedZoom + 0.5).toFixed(2))) })}
            className="rounded-lg p-1.5 transition-colors hover:bg-muted disabled:opacity-40"
          >
            <ZoomIn className="h-4 w-4" />
          </button>
          {(clampedZoom !== 1 || focusElementId) && (
            <button
              type="button"
              aria-label="Reset zoom"
              onClick={() => onViewportChange?.({ reset: true })}
              className="rounded-lg p-1.5 transition-colors hover:bg-muted"
            >
              <RotateCcw className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
      </div>

      <div ref={viewport} data-page-viewport data-scene-panel="viewer" tabIndex={0} aria-label="Scrollable document"
        style={contentWidth ? { width: contentWidth + size.chrome, maxWidth: "100%" } : undefined}
        className="relative h-[52dvh] min-h-32 overflow-auto [scrollbar-gutter:stable] rounded-xl border border-border/60 bg-background/95">
        <div className="relative mx-auto" style={{ width, height, marginTop: height ? Math.max(0, (size.height - height) / 2) : 0 }}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img key={pageKey} src={imageUrl} alt={`${workstation.name} page ${page}`}
            data-scene-page={page} data-workstation={workstation.id} data-zoom={clampedZoom} data-mode={mode}
            data-doc-width={analysis?.size?.width} data-doc-height={analysis?.size?.height}
            data-elements={JSON.stringify(analysis?.elements.map(({ id, box }) => ({ id, box })) ?? [])}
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
