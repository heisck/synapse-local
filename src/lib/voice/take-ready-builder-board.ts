import type { CanvasState } from "@/lib/workspace/canvas-state";

export interface BuilderBoard {
  canvas: CanvasState;
  version: number;
}

/**
 * The newest waiting builder board that no held voice change comes before, and the boards still waiting after it.
 *
 * A builder board waits behind an earlier voice change held for speech (decision 11), so that change does not show
 * early. Keeping only the newest board starved the screen (Hydrogen p2g eval, 2026-12-12): the voice wrote about 25 s
 * ahead of its speech, so by the time one held change fired, a newer one was held before the newest builder board, and
 * none of the eight parts showed until the turn ended. Each board waits for its own earlier changes only.
 */
export function takeReadyBuilderBoard(waiting: readonly BuilderBoard[], heldVoiceVersions: Iterable<number>): { ready: BuilderBoard | null; waiting: BuilderBoard[] } {
  const held = [...heldVoiceVersions];
  const sorted = [...waiting].sort((a, b) => a.version - b.version);
  const ready = sorted.filter((board) => !held.some((version) => version < board.version)).at(-1) ?? null;
  return { ready, waiting: ready ? sorted.filter((board) => board.version > ready.version) : sorted };
}
