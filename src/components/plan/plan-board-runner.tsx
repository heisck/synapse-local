"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { CanvasBoard } from "@/components/workspace/canvas-board";
import { readServerSentEvents } from "@/lib/conversation/read-server-sent-events";
import { detectWidgetSceneNotes, resolveScreenWidgetScenes } from "@/lib/plan/plan-board-capture";
import { playStepTap } from "@/lib/plan/plan-sounds";
import type { GeneratedNodeContent, PlanBoardScreen, PlanTrailNode } from "@/lib/plan/plan-types";
import type { ProviderId } from "@/lib/providers/detect-installed-provider-clis";
import { measureWorkspaceScene, waitForNextPaint, waitForSceneToSettle } from "@/lib/tools/measure-workspace-scene";
import type { WorkspaceUiCommand } from "@/lib/tools/workspace-tools";
import { controlLiveWidget } from "@/lib/widgets/live-widgets";
import { EMPTY_CANVAS, type CanvasState } from "@/lib/workspace/canvas-state";
import type { NodeCompletionPayload } from "./plan-lesson-runner";
import { PlanLessonControls } from "./plan-lesson-controls";
import { PlanLoadingMascot } from "./plan-loading-mascot";
import { PlanReadingStrip } from "./plan-reading-strip";
import { PlanBackButton, PlanStepDots, PlanStepNavPill } from "./plan-step-dots";

/**
 * Reuses Voice Mode's EXACT `<CanvasBoard>` and live browser-measurement loop (`inspect_scene` ->
 * `measureWorkspaceScene` -> `POST /api/workspace/scene`) for Plan Mode lessons & worked illustrations.
 *
 * - First visit: streams live from `/api/plan/[wsId]/nodes/[nodeId]/stream` so the model sees its
 *   real fitted viewport rectangle, checks every box/widget/image, and repairs any overflow/error live.
 * - Replay / after build: plays back the saved measured steps one click at a time, with unified
 *   Back / Next buttons that step through both `data-scene` widget animations and progressive board reveals.
 */
export function PlanBoardRunner({
  workstationId,
  node,
  providerId,
  model,
  initialContent,
  onBack,
  onSaved,
  onComplete,
  onBeatContextChange,
  finishLabel = "Complete",
  bottomPillOverride,
  keyboardNavEnabled = true,
}: {
  workstationId: string;
  node: PlanTrailNode;
  providerId: ProviderId;
  model: string;
  initialContent?: GeneratedNodeContent | null;
  onBack: () => void;
  onSaved: (content: GeneratedNodeContent) => void;
  onComplete: (payload: NodeCompletionPayload) => void;
  onBeatContextChange?: (contextText: string) => void;
  finishLabel?: string;
  /** Optional inline voice pill replacing `< | >` in the exact same spot while asking the mascot. */
  bottomPillOverride?: ReactNode;
  keyboardNavEnabled?: boolean;
}) {
  const hasSavedScreens = Boolean(initialContent?.screens && initialContent.screens.length > 0);
  const [screens, setScreens] = useState<PlanBoardScreen[]>(initialContent?.screens ?? []);
  const [building, setBuilding] = useState(!hasSavedScreens);
  const [liveCanvas, setLiveCanvas] = useState<CanvasState>(EMPTY_CANVAS);
  const [liveText, setLiveText] = useState("");
  const [error, setError] = useState<string | null>(null);

  const [screenIdx, setScreenIdx] = useState(0);
  const [sceneStep, setSceneStep] = useState(1);

  const abortRef = useRef<AbortController | null>(null);
  const onSavedRef = useRef(onSaved);
  useEffect(() => { onSavedRef.current = onSaved; }, [onSaved]);

  const startLiveBuild = useCallback(
    async (force = false) => {
      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;

      setBuilding(true);
      setError(null);
      setLiveCanvas(EMPTY_CANVAS);
      setLiveText("");
      setScreenIdx(0);
      setSceneStep(1);

      // Give the browser one paint so the CanvasBoard container has its exact pixel dimensions.
      await waitForNextPaint();
      if (controller.signal.aborted) return;
      const boardEl = document.querySelector<HTMLElement>("[data-canvas-board]");
      const rect = boardEl?.getBoundingClientRect();
      const board = rect && rect.width > 0 && rect.height > 0
        ? { width: Math.round(rect.width), height: Math.round(rect.height) }
        : { width: Math.round(window.innerWidth), height: Math.round(window.innerHeight - 120) };

      try {
        const res = await fetch(
          `/api/plan/${encodeURIComponent(workstationId)}/nodes/${encodeURIComponent(node.id)}/stream`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            signal: controller.signal,
            body: JSON.stringify({ providerId, model, board, force }),
          },
        );
        if (!res.ok || !res.body) {
          const payload = (await res.json().catch(() => null)) as { error?: string } | null;
          throw new Error(payload?.error || `Could not build level (${res.status}).`);
        }

        let saved = false;
        for await (const sse of readServerSentEvents(res.body)) {
          if (controller.signal.aborted) break;
          const payload = JSON.parse(sse.data) as Record<string, unknown>;

          if (sse.event === "tool" && typeof payload.type === "string") {
            const cmd = payload as unknown as WorkspaceUiCommand;
            if (cmd.type === "set_canvas" && cmd.canvas) {
              setLiveCanvas(cmd.canvas);
            } else if (cmd.type === "control_element") {
              controlLiveWidget(cmd.id, {
                ...(cmd.set ? { set: cmd.set } : {}),
                ...(cmd.command ? { command: cmd.command } : {}),
              });
            } else if (cmd.type === "inspect_scene") {
              await waitForSceneToSettle(controller.signal);
              if (controller.signal.aborted) break;
              const scene = measureWorkspaceScene(cmd.targetId);
              const replyRes = await fetch("/api/workspace/scene", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                signal: controller.signal,
                body: JSON.stringify({ requestId: cmd.requestId, scene }),
              });
              if (!replyRes.ok) {
                console.warn("[PlanBoardRunner] measurement reply rejected", { status: replyRes.status });
              }
            }
          } else if (sse.event === "text" && typeof payload.text === "string") {
            setLiveText((prev) => prev + payload.text);
          } else if (sse.event === "saved" && payload.content) {
            saved = true;
            const content = payload.content as GeneratedNodeContent;
            setScreens(content.screens ?? []);
            setScreenIdx(0);
            setSceneStep(1);
            setBuilding(false);
            onSavedRef.current(content);
          } else if (sse.event === "error" && typeof payload.message === "string") {
            throw new Error(payload.message);
          }
        }
        if (!saved && !controller.signal.aborted) throw new Error("The level stopped building before it finished. Try again.");
      } catch (err) {
        if (!controller.signal.aborted) {
          setError(err instanceof Error ? err.message : "Could not build this level.");
          setBuilding(false);
        }
      }
    },
    [workstationId, node.id, providerId, model],
  );

  // Trigger live build automatically on first open when no cached screens exist yet.
  useEffect(() => {
    if (hasSavedScreens) return;
    let cancelled = false;
    void waitForNextPaint().then(() => {
      if (!cancelled) void startLiveBuild(false);
    });
    return () => {
      cancelled = true;
      abortRef.current?.abort();
    };
  }, [hasSavedScreens, startLiveBuild]);

  const activeScreen = !building ? screens[screenIdx] ?? screens[0] ?? null : null;
  const displayedCanvas = building ? liveCanvas : activeScreen?.canvas ?? EMPTY_CANVAS;

  // Separate new/updated multi-scene widgets from unchanged carry-overs so an illustration never replays on later screens.
  const screenScenes = useMemo(() => resolveScreenWidgetScenes(screens), [screens]);
  const activeScreenScenes = useMemo(
    () => screenScenes[screenIdx] ?? { active: {}, settled: {} },
    [screenScenes, screenIdx],
  );
  const sceneWidgetIds = useMemo(
    () => Object.keys(activeScreenScenes.active),
    [activeScreenScenes],
  );
  const maxSceneCount = useMemo(() => {
    const counts = Object.values(activeScreenScenes.active);
    return counts.length ? Math.max(...counts) : 1;
  }, [activeScreenScenes]);
  const sceneNotes = useMemo(
    () => (activeScreen && sceneWidgetIds.length > 0 ? detectWidgetSceneNotes(activeScreen.canvas, new Set(sceneWidgetIds)) : {}),
    [activeScreen, sceneWidgetIds],
  );

  // Drive every multi-scene widget on the current board: active widgets follow sceneStep, carried-over widgets stay on their final scene.
  useEffect(() => {
    if (building || !activeScreen) return;
    for (const [widgetId, cap] of Object.entries(activeScreenScenes.active)) {
      const targetScene = Math.min(sceneStep, cap);
      controlLiveWidget(widgetId, { command: { name: "scene", args: { n: targetScene } } });
    }
    for (const [widgetId, finalScene] of Object.entries(activeScreenScenes.settled)) {
      controlLiveWidget(widgetId, { command: { name: "scene", args: { n: finalScene } } });
    }
  }, [building, activeScreen, activeScreenScenes, sceneStep]);

  const currentReadingText = building
    ? liveText.trim()
    : sceneNotes[sceneStep] || activeScreen?.explanation || "";

  // Share active screen context with the Mascot Ask AI drawer.
  useEffect(() => {
    if (!onBeatContextChange) return;
    onBeatContextChange(
      [
        `Level: ${node.title}`,
        activeScreen ? `Step ${screenIdx + 1}/${screens.length}: ${activeScreen.title}` : "",
        currentReadingText,
      ]
        .filter(Boolean)
        .join("\n"),
    );
  }, [onBeatContextChange, node.title, activeScreen, screenIdx, screens.length, currentReadingText]);

  const isFirstStep = screenIdx === 0 && sceneStep === 1;
  const isLastStep = !building && screenIdx >= Math.max(0, screens.length - 1) && sceneStep >= maxSceneCount;

  const handleBack = () => {
    playStepTap();
    if (sceneStep > 1) {
      setSceneStep((s) => s - 1);
      return;
    }
    if (screenIdx > 0) {
      const prevIdx = screenIdx - 1;
      const prevCounts = Object.values(screenScenes[prevIdx]?.active ?? {});
      const prevMaxScene = prevCounts.length ? Math.max(...prevCounts) : 1;
      setScreenIdx(prevIdx);
      setSceneStep(prevMaxScene);
    }
  };

  const handleNext = () => {
    playStepTap();
    if (sceneStep < maxSceneCount) {
      setSceneStep((s) => s + 1);
      return;
    }
    if (screenIdx < screens.length - 1) {
      setScreenIdx((i) => i + 1);
      setSceneStep(1);
      return;
    }
    onComplete({
      nodeId: node.id,
      tier: node.milestone ? "milestone" : "lesson",
      stars: 3,
      conceptResults: node.concepts.map((concept) => ({ concept, correct: true })),
      missedConcepts: [],
    });
  };

  // Flatten every screen + its active animation scenes into one continuous dot timeline for the right stepper.
  const flatSteps = useMemo(() => {
    const out: Array<{ screenIdx: number; sceneStep: number }> = [];
    screens.forEach((_, idx) => {
      const counts = Object.values(screenScenes[idx]?.active ?? {});
      const scenes = counts.length ? Math.max(...counts) : 1;
      for (let n = 1; n <= scenes; n++) {
        out.push({ screenIdx: idx, sceneStep: n });
      }
    });
    return out;
  }, [screens, screenScenes]);

  const currentFlatIdx = useMemo(() => {
    const found = flatSteps.findIndex((s) => s.screenIdx === screenIdx && s.sceneStep === sceneStep);
    return found >= 0 ? found : 0;
  }, [flatSteps, screenIdx, sceneStep]);

  return (
    <div className="relative flex h-full min-h-0 flex-col bg-background">
      {/* Minimal floating circular back button (no top header banner) */}
      <PlanBackButton onClick={onBack} ariaLabel="Back to trail" />

      {/* Thin vertical right-side dot stepper (collapses to top strip on small screens) */}
      {!building && flatSteps.length > 1 && (
        <PlanStepDots
          total={flatSteps.length}
          current={currentFlatIdx}
          label="Lesson progress"
          onSelect={(flatIdx) => {
            const target = flatSteps[flatIdx];
            if (!target) return;
            playStepTap();
            setScreenIdx(target.screenIdx);
            setSceneStep(target.sceneStep);
          }}
        />
      )}

      {error && (
        <div
          role="alert"
          className="fixed left-1/2 top-4 z-[85] flex w-[min(520px,calc(100vw-2rem))] -translate-x-1/2 items-center justify-between gap-3 rounded-xl border border-rose-500/40 bg-card/95 px-4 py-2.5 text-xs text-foreground shadow-lg backdrop-blur-md"
        >
          <span>{error}</span>
          <button
            type="button"
            onClick={() => void startLiveBuild(true)}
            className="cursor-pointer rounded-full bg-primary px-3 py-1 font-semibold text-primary-foreground"
          >
            Retry
          </button>
        </div>
      )}

      {/* Full-viewport Voice Mode CanvasBoard — zero slides, fitted non-scrolling grid, real browser measurements! */}
      <div className="relative min-h-0 flex-1 overflow-hidden px-3 pt-14 sm:px-14 sm:pt-4">
        <CanvasBoard
          canvas={displayedCanvas}
          slide={null}
          mascotCorner="bottom-right"
          curtain={
            building && displayedCanvas.elements.length === 0 ? (
              <PlanLoadingMascot caption="Creating…" />
            ) : undefined
          }
        />
      </div>

      {/* Dedicated non-overlapping reading explanation strip directly beneath the visual (with bottom scroll blur when overflowing) */}
      {currentReadingText && !building && <PlanReadingStrip text={currentReadingText} />}

      {/* Clean joined split < | > navigation pill (or inline mascot voice pill in the exact same spot) */}
      {(bottomPillOverride || building || screens.length > 0) && (
        <div className="flex shrink-0 items-center justify-center px-4 py-3">
          {/* While the lesson builds there is nothing to step through yet, but asking and typing still work. */}
          {bottomPillOverride ?? (building ? <PlanLessonControls active={keyboardNavEnabled} reading="" /> : (
            <PlanStepNavPill
              reading={currentReadingText || activeScreen?.title || ""}
              canPrev={!isFirstStep}
              isLast={isLastStep}
              onPrev={handleBack}
              onNext={handleNext}
              prevLabel="Previous"
              nextLabel="Next"
              finishLabel={finishLabel}
              keyboardEnabled={keyboardNavEnabled}
            />
          ))}
        </div>
      )}
    </div>
  );
}
