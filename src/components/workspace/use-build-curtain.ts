"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { onWidgetReady } from "@/lib/widgets/live-widgets";
import { isCanvasActive, type CanvasState } from "@/lib/workspace/canvas-state";

/** A put_elements call still being written after this long raises the curtain; a quick small change just lands. */
export const CURTAIN_DELAY_MS = 400;
/** After the call lands, the curtain waits for its new widgets to report ready, at most this long. */
export const CURTAIN_SETTLE_MAX_MS = 2_500;
/**
 * A call that ends without landing (refused) is usually sent again within two seconds (2026-12-10: three chart tries,
 * two seconds apart), so the curtain stays up this long first instead of dropping and rising again in between.
 */
export const CURTAIN_RETRY_LINGER_MS = 2_000;

/** The visible custom widgets that `after` (re)loads: new, changed, or shown again. Their frames start blank. */
export function widgetsToWaitFor(before: CanvasState, after: CanvasState): string[] {
  const old = new Map(before.elements.map((element) => [element.id, element]));
  return after.elements
    .filter((element) => element.kind === "widget" && !element.hidden)
    .filter((element) => {
      const was = old.get(element.id);
      return !was || was.hidden || was.content !== element.content;
    })
    .map((element) => element.id);
}

/**
 * Decision 45: the next part is built out of sight. While a call is written, the board keeps what it showed under a
 * curtain with the big mascot. When the call lands, the new boxes render under the curtain and it lifts once their
 * widgets report ready (or after CURTAIN_SETTLE_MAX_MS), so the learner never sees a half-built or blank box.
 */
export function useBuildCurtain() {
  const [up, setUp] = useState(false);
  const live = useRef({
    up: false,
    drafting: false,
    settling: false,
    pending: new Set<string>(),
    raiseTimer: undefined as ReturnType<typeof setTimeout> | undefined,
    lowerTimer: undefined as ReturnType<typeof setTimeout> | undefined,
    settleTimer: undefined as ReturnType<typeof setTimeout> | undefined,
    stopListening: undefined as (() => void) | undefined,
  });

  const show = useCallback((next: boolean) => {
    if (live.current.up === next) return;
    live.current.up = next;
    setUp(next);
  }, []);

  const endSettle = useCallback((why: "ready" | "timeout", waited?: string[]) => {
    const now = live.current;
    clearTimeout(now.settleTimer);
    now.stopListening?.();
    Object.assign(now, { settling: false, settleTimer: undefined, stopListening: undefined });
    now.pending.clear();
    if (why === "timeout") console.warn("[BuildCurtain] widgets not ready in time; showing the board anyway", { widgets: waited, waitedMs: CURTAIN_SETTLE_MAX_MS });
    else console.info("[BuildCurtain] widgets ready; showing the board");
    if (!now.drafting) show(false);
  }, [show]);

  /** A call is being written (`true`), or it ended without landing on the board: refused, or the reply stopped. */
  const composing = useCallback((drafting: boolean) => {
    const now = live.current;
    now.drafting = drafting;
    clearTimeout(now.lowerTimer);
    now.lowerTimer = undefined;
    if (drafting) {
      if (!now.up && !now.raiseTimer) {
        now.raiseTimer = setTimeout(() => {
          now.raiseTimer = undefined;
          if (now.drafting) show(true);
        }, CURTAIN_DELAY_MS);
      }
      return;
    }
    clearTimeout(now.raiseTimer);
    now.raiseTimer = undefined;
    if (now.settling || !now.up) return;
    now.lowerTimer = setTimeout(() => {
      now.lowerTimer = undefined;
      if (!now.drafting && !now.settling) show(false);
    }, CURTAIN_RETRY_LINGER_MS);
  }, [show]);

  /** The call landed: `after` is drawn under the curtain, which lifts when its new widgets are ready. */
  const landed = useCallback((before: CanvasState, after: CanvasState) => {
    const now = live.current;
    now.drafting = false;
    clearTimeout(now.raiseTimer);
    clearTimeout(now.lowerTimer);
    now.raiseTimer = undefined;
    now.lowerTimer = undefined;
    const waitFor = widgetsToWaitFor(before, after);
    // The first board of a lesson appears under the curtain too: its widgets would otherwise load in view.
    const firstBoard = !isCanvasActive(before) && isCanvasActive(after);
    if (!now.up && !(firstBoard && waitFor.length)) return;
    if (!waitFor.length) {
      if (!now.settling) show(false);
      return;
    }
    show(true);
    now.settling = true;
    waitFor.forEach((id) => now.pending.add(id));
    now.stopListening ??= onWidgetReady((id) => {
      if (!now.pending.delete(id) || now.pending.size) return;
      endSettle("ready");
    });
    clearTimeout(now.settleTimer);
    now.settleTimer = setTimeout(() => endSettle("timeout", [...now.pending]), CURTAIN_SETTLE_MAX_MS);
    console.info("[BuildCurtain] waiting for widgets", { widgets: waitFor });
  }, [show, endSettle]);

  useEffect(() => () => {
    const now = live.current;
    clearTimeout(now.raiseTimer);
    clearTimeout(now.lowerTimer);
    clearTimeout(now.settleTimer);
    now.stopListening?.();
  }, []);

  return { up, composing, landed };
}
