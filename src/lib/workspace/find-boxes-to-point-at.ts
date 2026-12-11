import type { CanvasElement, CanvasState } from "@/lib/workspace/canvas-state";

/** How long a box glows after the voice reaches it (phase 7 chunk 6). */
export const POINT_GLOW_MS = 2_400;

const shown = (canvas: CanvasState | null | undefined) =>
  new Map((canvas?.elements ?? []).filter((element) => !element.hidden && element.kind !== "slide").map((element) => [element.id, element]));
/** The same box apart from where it sits. */
const sameBox = (a: CanvasElement, b: CanvasElement) =>
  JSON.stringify({ ...a, cell: null }) === JSON.stringify({ ...b, cell: null });

/**
 * The boxes a board change adds or changes while other boxes stay as they were: the voice is talking about those, so
 * they glow and the learner's eye goes to them (owner, 2026-12-11: "circle or highlight the part being discussed").
 * A whole new board points at nothing, because every box on it is new and the voice walks through them in order.
 * A box that only moved to another cell is not pointed at.
 */
export function findBoxesToPointAt(before: CanvasState | null | undefined, after: CanvasState | null | undefined): string[] {
  const was = shown(before);
  const now = shown(after);
  const changed: string[] = [];
  let kept = 0;
  for (const [id, element] of now) {
    const old = was.get(id);
    if (old && sameBox(old, element)) kept += 1;
    else changed.push(id);
  }
  return kept > 0 ? changed : [];
}
