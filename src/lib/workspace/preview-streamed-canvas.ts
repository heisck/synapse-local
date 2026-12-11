import type { ProviderReplyEvent } from "@/lib/providers/provider-reply-stream-types";
import { readFinishedJsonParts } from "@/lib/tools/read-finished-json-parts";
import { clearScreenForBiggerText, makeRoomOnScreen, putCanvasElements, type CanvasState } from "./canvas-state";

export type StreamedToolEvent = Extract<ProviderReplyEvent, { type: "tool-input" | "tool-finished" }>;
export type CanvasPreviewCommand = { type: "preview_canvas"; canvas: CanvasState | null };

function isPutElements(tool: string): boolean {
  return tool === "put_elements" || tool.endsWith("__put_elements");
}

/**
 * Decision 20: while a put_elements call streams in, each box whose spec has ended is shown at once as a preview on
 * top of the canvas the learner sees. The real call then replaces the previews (set_canvas), or, refused, drops them
 * (`canvas: null` when its result goes back). Videos wait for the real call, which checks each one first.
 * The call's start is a preview of the board as it is, so the browser knows a build is under way (phase 7).
 * Returns a command only when there is something new to show.
 */
export function createStreamedCanvasPreviewer(getCanvas: () => CanvasState, logContext: Record<string, unknown> = {}) {
  let shownCount = 0;
  let previewing = false;
  let previews = 0;
  let startedAt = 0;

  return (event: StreamedToolEvent): CanvasPreviewCommand | null => {
    if (event.type === "tool-finished") {
      shownCount = 0;
      if (!previewing) return null;
      console.info("[CanvasPreview] call finished, previews cleared", { ...logContext, previews, durationMs: Date.now() - startedAt });
      previewing = false;
      previews = 0;
      return { type: "preview_canvas", canvas: null };
    }
    if (!isPutElements(event.tool)) return null;
    if (event.partialJson === "") {
      // The call has started: the board is being built from now, so the curtain can rise while it is written. A one-box
      // call (`element`) has no box that ends before the call does, so it raised nothing and its widget loaded in view.
      shownCount = 0;
      startedAt = Date.now();
      previewing = true;
      return { type: "preview_canvas", canvas: getCanvas() };
    }
    const parts = readFinishedJsonParts(event.partialJson);
    const finished = Array.isArray(parts.elements) ? parts.elements : [];
    if (finished.length <= shownCount) return null;
    shownCount = finished.length;
    const elements = finished.filter((item) => (item as { kind?: unknown } | null)?.kind !== "video");
    if (!elements.length) return null;
    const before = getCanvas();
    const change = putCanvasElements(before, elements, parts.columns, parts.rows);
    if (!change.ok) {
      // Expected now and then (a box placed past a grid size that comes later in the call); the real call decides.
      console.info("[CanvasPreview] preview skipped", { ...logContext, elements: elements.length, error: change.error });
      return null;
    }
    previewing = true;
    previews += 1;
    if (previews === 1) console.info("[CanvasPreview] first box shown", { ...logContext, msAfterCallStart: Date.now() - startedAt });
    // The same room-making as the real call, so boxes don't jump when it lands.
    const justPut = new Set(elements.map((item) => String((item as { id?: unknown } | null)?.id)));
    return { type: "preview_canvas", canvas: makeRoomOnScreen(clearScreenForBiggerText(before, change.canvas, justPut).canvas, justPut).canvas };
  };
}
