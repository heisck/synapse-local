"use client";

import { useEffect, useState } from "react";
import { ChevronLeft, ChevronRight, Eye, Maximize2, RotateCcw, ZoomIn, ZoomOut } from "lucide-react";
import type { NormalizedBox, PageAnalysis } from "@/lib/documents/document-types";
import type { WorkstationRecord } from "@/lib/workstations/workstation-store";
import { cn } from "@/lib/utils";

export interface SlideViewerProps {
  workstation: WorkstationRecord;
  page: number;
  zoom: number;
  panX: number;
  panY: number;
  focusElementId?: string | null;
  focusBox?: NormalizedBox | null;
  screenSharingEnabled?: boolean;
  onPageChange?: (nextPage: number) => void;
  onViewportChange?: (patch: { zoom?: number; panX?: number; panY?: number; reset?: boolean }) => void;
  fetchImpl?: typeof fetch;
}

export function SlideViewer({
  workstation,
  page,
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
  const translateX = `${(panX * 45).toFixed(2)}%`;
  const translateY = `${(panY * 45).toFixed(2)}%`;

  return (
    <div className="flex h-full min-h-0 w-full flex-col gap-2" data-testid="slide-viewer" data-page={page}>
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
        <div className="flex min-w-0 items-center gap-2">
          <span className="truncate font-medium text-foreground">{workstation.name}</span>
          <span className="rounded-md bg-muted px-1.5 py-0.5 font-mono text-[11px]">
            {page} / {workstation.pageCount}
          </span>
          {status === "loading" && <span className="text-[11px] text-amber-300">Reading slide…</span>}
          {status === "ready" && analysis && (
            <span className="rounded-md bg-emerald-500/15 px-1.5 py-0.5 text-[11px] text-emerald-300">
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

      <div className="relative flex min-h-48 flex-1 items-center justify-center overflow-hidden rounded-xl border border-border/60 bg-background/95">
        <div
          className="relative max-h-full max-w-full transition-transform duration-300 ease-out"
          style={{
            transform: `translate(${translateX}, ${translateY}) scale(${clampedZoom})`,
            transformOrigin: "center center",
          }}
          data-zoom={clampedZoom}
        >
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={imageUrl}
            alt={`${workstation.name} page ${page}`}
            className="max-h-[68vh] w-auto select-none object-contain"
          />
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
