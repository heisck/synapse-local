import type { CanvasState } from "../workspace/canvas-state";
import type { PlanBoardScreen } from "./plan-types";

/**
 * Inspects every visible `widget` box on a CanvasState and detects the highest `data-scene="N"`
 * step number so the Plan Mode reader UI can offer Next/Prev animation step buttons.
 */
export function detectWidgetSceneCounts(canvas: CanvasState): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const el of canvas.elements) {
    if (el.hidden || el.kind !== "widget" || !el.content) continue;
    let maxScene = 0;
    for (const match of el.content.matchAll(/data-scene\s*=\s*["']?\s*(\d+)/gi)) {
      const n = Number(match[1]);
      if (Number.isInteger(n) && n > maxScene) maxScene = n;
    }
    if (maxScene > 1) {
      counts[el.id] = maxScene;
    }
  }
  return counts;
}

/** Extracts optional `data-scene-note="..."` or `data-scene-title="..."` per scene from widget HTML. */
export function detectWidgetSceneNotes(canvas: CanvasState, widgetIds?: ReadonlySet<string>): Record<number, string> {
  const notes: Record<number, string> = {};
  for (const el of canvas.elements) {
    if (el.hidden || el.kind !== "widget" || !el.content) continue;
    if (widgetIds && !widgetIds.has(el.id)) continue;
    // A note may contain apostrophes or an inequality. Only the opening quote ends the value.
    for (const [tag] of el.content.matchAll(/<[a-z][^<>"']*(?:(?:"[^"]*"|'[^']*')[^<>"']*)*>/gi)) {
      const scene = tag.match(/\sdata-scene\s*=\s*["']?\s*(\d+)/i);
      if (!scene) continue;
      const n = Number(scene[1]);
      const note = tag.match(/\sdata-scene-(?:note|title|caption)\s*=\s*(["'])([\s\S]*?)\1/i)?.[2].trim();
      if (n > 0 && note && !notes[n]) {
        notes[n] = note.replace(/&(?:lt|gt|quot|apos|#39|amp);/g, entity =>
          ({ "&lt;": "<", "&gt;": ">", "&quot;": '"', "&apos;": "'", "&#39;": "'", "&amp;": "&" })[entity] ?? entity);
      }
    }
  }
  return notes;
}

interface ResolvedScreenWidgetScenes {
  /** Multi-scene widgets that are new or updated on this screen and should step through 1..N here. */
  active: Record<string, number>;
  /** Unchanged multi-scene widgets carried over from an earlier screen; park on their final scene N without replaying. */
  settled: Record<string, number>;
}

/**
 * Splits each screen's multi-scene widgets into `active` (first appearance or updated content) and `settled`
 * (identical widget carried over from an earlier screen). Prevents a carried-over multi-scene widget from
 * replaying all its scenes on every later screen of a progressive lesson, including lessons already saved on disk.
 */
export function resolveScreenWidgetScenes(screens: readonly PlanBoardScreen[]): ResolvedScreenWidgetScenes[] {
  const seenContent = new Map<string, string>();
  return screens.map((screen) => {
    const detected = detectWidgetSceneCounts(screen.canvas);
    const active: Record<string, number> = {};
    const settled: Record<string, number> = {};
    for (const el of screen.canvas.elements) {
      if (el.hidden || el.kind !== "widget") continue;
      const count = Math.max(detected[el.id] ?? 0, screen.widgetScenes?.[el.id] ?? 0);
      if (count <= 1) continue;
      const content = el.content ?? "";
      if (seenContent.get(el.id) === content) {
        settled[el.id] = count;
      } else {
        active[el.id] = count;
        seenContent.set(el.id, content);
      }
    }
    return { active, settled };
  });
}

function visibleIds(canvas: CanvasState): Set<string> {
  return new Set(canvas.elements.filter((el) => !el.hidden && el.kind !== "slide").map((el) => el.id));
}

function stripSlideBoxes(canvas: CanvasState): CanvasState {
  const withoutSlides = canvas.elements.filter((el) => el.kind !== "slide");
  return {
    grid: { ...canvas.grid },
    elements: withoutSlides.map((el) => structuredClone(el)),
  };
}

function deriveScreenTitle(canvas: CanvasState, index: number): string {
  const visible = canvas.elements.filter((el) => !el.hidden && el.title.trim());
  const latest = visible[visible.length - 1];
  return latest?.title.trim() || `Step ${index}`;
}

/**
 * Captures verified, browser-measured `CanvasState` steps + matched reading explanations during a live
 * Plan Mode authoring turn (using the exact same `put_elements` / `inspect_scene` loop as Voice Mode):
 * - Immediate repair calls (updating the board with NO new explanation text written since the last
 *   board change, e.g. fixing a `verdict: "fix"` overflow or error) replace the current step cleanly
 *   so the reader never sees a broken draft.
 * - Progressive reveals (after writing the explanation for Step 1, adding Box 2 beside Box 1 OR
 *   hiding Step 1's boxes to draw Step 2) append a new clickable step so the reader clicks Next to
 *   reveal each component and its paired explanation one at a time.
 */
export class PlanScreenCapturer {
  private screens: PlanBoardScreen[] = [];
  private pendingIntro = "";
  private textSinceLastCanvas = "";

  noteCanvas(rawCanvas: CanvasState): void {
    const canvas = stripSlideBoxes(rawCanvas);
    const nextIds = visibleIds(canvas);
    if (nextIds.size === 0) return;

    const current = this.screens[this.screens.length - 1];
    if (!current) {
      this.screens.push({
        id: "screen-1",
        title: deriveScreenTitle(canvas, 1),
        canvas,
        explanation: this.pendingIntro.trim(),
        widgetScenes: detectWidgetSceneCounts(canvas),
      });
      this.pendingIntro = "";
      this.textSinceLastCanvas = "";
      return;
    }

    const currentIds = visibleIds(current.canvas);
    const hasOverlap = [...nextIds].some((id) => currentIds.has(id));
    const hadExplanationSinceLastBoard = this.textSinceLastCanvas.trim().length > 0;

    // Repairing an unexplained draft or assembling one screen across several put_elements calls replaces in place;
    // a new topic (no overlapping boxes) or a progressive add after explaining the previous step creates the next step.
    const isRepairOrAssemblyInPlace = hasOverlap && !hadExplanationSinceLastBoard;

    if (isRepairOrAssemblyInPlace) {
      current.canvas = canvas;
      current.title = deriveScreenTitle(canvas, this.screens.length);
      current.widgetScenes = detectWidgetSceneCounts(canvas);
    } else {
      const nextIndex = this.screens.length + 1;
      this.screens.push({
        id: `screen-${nextIndex}`,
        title: deriveScreenTitle(canvas, nextIndex),
        canvas,
        explanation: "",
        widgetScenes: detectWidgetSceneCounts(canvas),
      });
    }
    this.textSinceLastCanvas = "";
  }

  noteText(delta: string): void {
    if (!delta) return;
    this.textSinceLastCanvas += delta;
    const current = this.screens[this.screens.length - 1];
    if (!current) {
      this.pendingIntro += delta;
    } else {
      current.explanation += delta;
    }
  }

  finalize(fallbackTitle: string): PlanBoardScreen[] {
    const raw = this.screens.map((s, idx) => ({
      ...s,
      id: `screen-${idx + 1}`,
      title: s.title.trim() || `${fallbackTitle} (${idx + 1})`,
      explanation: s.explanation.replace(/\s+\n/g, "\n").trim(),
    }));
    const resolved = resolveScreenWidgetScenes(raw);
    const cleaned = raw.map((s, idx) => ({
      ...s,
      widgetScenes: resolved[idx]?.active ?? {},
    }));

    if (cleaned.length === 0 && this.pendingIntro.trim()) {
      const text = this.pendingIntro.trim();
      cleaned.push({
        id: "screen-1",
        title: fallbackTitle,
        canvas: {
          grid: { columns: 1, rows: 1 },
          elements: [
            {
              id: "overview",
              kind: "text",
              title: fallbackTitle,
              content: text,
              cell: { column: 1, row: 1, columnSpan: 1, rowSpan: 1 },
            },
          ],
        },
        explanation: "",
        widgetScenes: {},
      });
    }

    return cleaned;
  }
}
