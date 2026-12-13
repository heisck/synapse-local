"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ArrowLeftRight, FileUp, Loader2, RefreshCw } from "lucide-react";
import { SynapseMascot } from "@/components/mascot/synapse-mascot";
import type { CelebrationAsset } from "@/lib/plan/celebration-catalog";
import {
  createEmptyProgress,
  type CoursePlanMap,
  type GeneratedNodeContent,
  type PlanProgress,
  type PlanTrailNode,
} from "@/lib/plan/plan-types";
import type { ProviderId } from "@/lib/providers/detect-installed-provider-clis";
import { cn } from "@/lib/utils";
import type { WorkstationRecord } from "@/lib/workstations/workstation-store";
import { PlanBoardRunner } from "./plan-board-runner";
import { PlanCelebrationOverlay } from "./plan-celebration-overlay";
import { PlanLessonRunner, type NodeCompletionPayload } from "./plan-lesson-runner";
import { PlanLoadingMascot } from "./plan-loading-mascot";
import { isEditableKeyboardTarget } from "./plan-step-dots";
import { PlanTrailMap } from "./plan-trail-map";
import { PlanAiAnswerStage, PlanVoiceAskPill, usePlanVoiceAsk } from "./plan-voice-ask";

/** Teaching/illustration/recap levels use Voice Mode's live measured CanvasBoard loop. */
function usesLiveBoardRunner(kind: PlanTrailNode["kind"]): boolean {
  return kind === "lesson" || kind === "illustration" || kind === "recap";
}

interface BuildStatus {
  stage: "extracting" | "mapping" | "patching" | "ready";
  message: string;
  extractedPages: number;
  mappedThroughPage: number;
  totalPages: number;
}

interface PendingCelebration {
  asset: CelebrationAsset;
  nodeTitle: string;
  stars: 1 | 2 | 3;
  scorePercent?: number;
}

/**
 * Uncluttered, full-bleed Plan Mode inspired by Voice Mode:
 * - No top header, no divider lines, no XP/streak bars, no bottom dock.
 * - On the trail, only the Synapse mascot head floats in the corner — tapping it opens the
 *   Workstations navigation rail (clicking a workstation returns to the landing screen).
 * - Inside a lesson/activity, tapping the mascot head opens the grounded Ask AI context drawer.
 */
export function PlanMode({
  workstation,
  providerId,
  model,
  navigationSlot,
  onOpenNavigation,
  onClose,
}: {
  title?: string;
  workstation?: WorkstationRecord | null;
  providerId?: ProviderId;
  model?: string;
  navigationSlot?: HTMLElement | null;
  onOpenNavigation?: () => void;
  onSwitchToVoice?: () => void;
  onClose: () => void;
}) {
  const [map, setMap] = useState<CoursePlanMap | null>(null);
  const [progress, setProgress] = useState<PlanProgress | null>(null);
  const [cachedNodeIds, setCachedNodeIds] = useState<string[]>([]);
  const [initialLoading, setInitialLoading] = useState(Boolean(workstation));
  const [buildStatus, setBuildStatus] = useState<BuildStatus | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [activeNode, setActiveNode] = useState<PlanTrailNode | null>(null);
  const [activeContent, setActiveContent] = useState<GeneratedNodeContent | null>(null);
  const [loadingNodeId, setLoadingNodeId] = useState<string | null>(null);
  const [regeneratingNode, setRegeneratingNode] = useState(false);
  const [recapExamActive, setRecapExamActive] = useState(false);
  const [runnerVersion, setRunnerVersion] = useState(0);
  const [beatContext, setBeatContext] = useState("");
  const [celebration, setCelebration] = useState<PendingCelebration | null>(null);

  const buildAbortRef = useRef<AbortController | null>(null);
  const nodeAbortRef = useRef<AbortController | null>(null);

  const voiceAsk = usePlanVoiceAsk({
    workstationId: workstation?.id,
    providerId,
    model,
    lessonContext: activeNode
      ? beatContext || `Level: ${activeNode.title} (${activeNode.goal})`
      : "",
    pages: activeNode?.pages ?? [],
  });
  const resetVoiceAsk = voiceAsk.reset;
  const isVoiceRecording = voiceAsk.recording;
  const isVoiceTranscribing = voiceAsk.transcribing;
  const isVoiceStreaming = voiceAsk.streaming;
  const hasVoiceAnswer = voiceAsk.hasAiAnswer;
  const startVoiceRecording = voiceAsk.startRecording;
  const cancelVoiceRecording = voiceAsk.cancelRecording;
  const confirmVoiceSend = voiceAsk.confirmAndSend;
  const toggleVoiceView = voiceAsk.toggleView;

  const leaveActiveNode = useCallback(() => {
    resetVoiceAsk();
    setActiveNode(null);
    setActiveContent(null);
    setRecapExamActive(false);
  }, [resetVoiceAsk]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (celebration) return;
      if (event.altKey || event.ctrlKey || event.metaKey) return;

      // While voice recording is open: Enter sends, Escape/Space cancels.
      if (isVoiceRecording) {
        if (event.key === "Enter" && !event.repeat) {
          event.preventDefault();
          void confirmVoiceSend();
          return;
        }
        if (event.key === "Escape" || (event.code === "Space" && !event.repeat)) {
          event.preventDefault();
          cancelVoiceRecording();
          return;
        }
        return;
      }

      if (event.key === "Escape") {
        if (activeNode) {
          leaveActiveNode();
        } else {
          onClose();
        }
        return;
      }

      if (!activeNode || isEditableKeyboardTarget(event.target)) return;

      // Space toggles the mascot voice input (opens the inline voice pill without leaving the screen).
      if (event.code === "Space" && !event.repeat) {
        if (!isVoiceTranscribing && !isVoiceStreaming && workstation && providerId && model?.trim()) {
          event.preventDefault();
          void startVoiceRecording();
        }
        return;
      }

      // Up/Down switches between the AI answer canvas and the normal lesson/quiz once an answer exists.
      if ((event.key === "ArrowUp" || event.key === "ArrowDown") && (hasVoiceAnswer || isVoiceStreaming) && !isVoiceTranscribing) {
        event.preventDefault();
        toggleVoiceView();
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [
    onClose,
    activeNode,
    celebration,
    workstation,
    providerId,
    model,
    isVoiceRecording,
    isVoiceTranscribing,
    isVoiceStreaming,
    hasVoiceAnswer,
    startVoiceRecording,
    cancelVoiceRecording,
    confirmVoiceSend,
    toggleVoiceView,
    leaveActiveNode,
  ]);

  useEffect(
    () => () => {
      buildAbortRef.current?.abort();
      nodeAbortRef.current?.abort();
    },
    [],
  );

  const startBuildStream = useCallback(
    async (ws: WorkstationRecord) => {
      if (!providerId || !model?.trim()) {
        setError("Pick a provider and model in the workspace settings first.");
        return;
      }
      buildAbortRef.current?.abort();
      const controller = new AbortController();
      buildAbortRef.current = controller;

      setError(null);
      setBuildStatus({
        stage: "extracting",
        message: `Scanning ${ws.pageCount} slide${ws.pageCount === 1 ? "" : "s"} locally…`,
        extractedPages: 0,
        mappedThroughPage: 0,
        totalPages: ws.pageCount,
      });

      try {
        const res = await fetch(`/api/plan/${encodeURIComponent(ws.id)}/build`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          signal: controller.signal,
          body: JSON.stringify({ providerId, model: model.trim() }),
        });
        if (!res.ok || !res.body) {
          const data = (await res.json().catch(() => null)) as { error?: string } | null;
          throw new Error(data?.error || "Failed to build learning trail.");
        }

        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buffer = "";
        let currentEvent = "";

        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const lines = buffer.split("\n");
          buffer = lines.pop() ?? "";

          for (const line of lines) {
            if (line.startsWith("event:")) {
              currentEvent = line.slice(6).trim();
            } else if (line.startsWith("data:")) {
              const payload = JSON.parse(line.slice(5).trim()) as {
                stage?: BuildStatus["stage"];
                message?: string;
                extractedPages?: number;
                mappedThroughPage?: number;
                totalPages?: number;
                map?: CoursePlanMap;
              };
              if (currentEvent === "progress" && payload.stage) {
                setBuildStatus({
                  stage: payload.stage,
                  message: payload.message ?? "Building trail…",
                  extractedPages: payload.extractedPages ?? 0,
                  mappedThroughPage: payload.mappedThroughPage ?? 0,
                  totalPages: payload.totalPages ?? ws.pageCount,
                });
              } else if ((currentEvent === "map" || currentEvent === "done") && payload.map) {
                setMap(payload.map);
                if (currentEvent === "done") setBuildStatus(null);
              } else if (currentEvent === "error") {
                throw new Error(payload.message || "Failed while building the trail.");
              }
            }
          }
        }
      } catch (err) {
        if (!controller.signal.aborted) {
          setError(err instanceof Error ? err.message : "Failed to build the learning trail.");
          setBuildStatus(null);
        }
      }
    },
    [providerId, model],
  );

  // Load any saved plan from disk on mount; build automatically if none exists yet.
  useEffect(() => {
    if (!workstation) return;

    let cancelled = false;
    void fetch(`/api/plan/${encodeURIComponent(workstation.id)}`)
      .then(async (res) => {
        if (!res.ok) throw new Error("Could not load saved plan.");
        return (await res.json()) as {
          map: CoursePlanMap | null;
          progress: PlanProgress;
          cachedNodeIds: string[];
        };
      })
      .then((data) => {
        if (cancelled) return;
        setError(null);
        setActiveNode(null);
        setActiveContent(null);
        setRecapExamActive(false);
        setProgress(data.progress ?? createEmptyProgress(workstation.fingerprint));
        setCachedNodeIds(data.cachedNodeIds ?? []);
        if (data.map && data.map.sections.length > 0) {
          setMap(data.map);
          setInitialLoading(false);
        } else {
          setMap(null);
          setInitialLoading(false);
          void startBuildStream(workstation);
        }
      })
      .catch((err) => {
        if (cancelled) return;
        setInitialLoading(false);
        setError(err instanceof Error ? err.message : "Could not open Plan mode.");
      });

    return () => {
      cancelled = true;
    };
  }, [workstation, startBuildStream]);

  // Strictly one level at a time (no automatic prefetching of the next level).
  const openTrailNode = async (node: PlanTrailNode) => {
    if (!workstation) return;
    if (!providerId || !model?.trim()) {
      setError("Pick a provider and model first.");
      return;
    }

    nodeAbortRef.current?.abort();
    const controller = new AbortController();
    nodeAbortRef.current = controller;
    resetVoiceAsk();
    setRecapExamActive(false);

    // For lesson / illustration / recap: check if cached with live boards or open PlanBoardRunner directly
    // so the model measures the real live CanvasBoard viewport in this browser!
    if (usesLiveBoardRunner(node.kind)) {
      if (cachedNodeIds.includes(node.id)) {
        setLoadingNodeId(node.id);
        setError(null);
        try {
          const res = await fetch(
            `/api/plan/${encodeURIComponent(workstation.id)}/nodes/${encodeURIComponent(node.id)}`,
            {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              signal: controller.signal,
              body: JSON.stringify({ providerId, model: model.trim() }),
            },
          );
          if (res.ok) {
            const data = (await res.json()) as { content: GeneratedNodeContent };
            setActiveNode(node);
            setActiveContent(data.content);
            return;
          }
        } catch (err) {
          if (controller.signal.aborted) return;
          setError(err instanceof Error ? err.message : "Could not open cached level.");
          return;
        } finally {
          setLoadingNodeId(null);
        }
      }
      // Not yet cached on disk -> mount PlanBoardRunner immediately so CanvasBoard streams & measures live!
      setError(null);
      setActiveNode(node);
      setActiveContent(null);
      return;
    }

    // Practice drills & end-of-section exams use the deterministic interactive activity engine.
    setLoadingNodeId(node.id);
    setError(null);

    try {
      const res = await fetch(
        `/api/plan/${encodeURIComponent(workstation.id)}/nodes/${encodeURIComponent(node.id)}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          signal: controller.signal,
          body: JSON.stringify({ providerId, model: model.trim() }),
        },
      );
      if (!res.ok) {
        const data = (await res.json().catch(() => null)) as { error?: string } | null;
        throw new Error(data?.error || "Could not prepare this level.");
      }
      const data = (await res.json()) as { content: GeneratedNodeContent };
      setActiveNode(node);
      setActiveContent(data.content);
      setCachedNodeIds((prev) => (prev.includes(node.id) ? prev : [...prev, node.id]));
    } catch (err) {
      if (!controller.signal.aborted) {
        setError(err instanceof Error ? err.message : "Could not open level.");
      }
    } finally {
      setLoadingNodeId(null);
    }
  };

  const handleCompleteNode = async (payload: NodeCompletionPayload) => {
    if (!workstation || !activeNode) return;
    try {
      const res = await fetch(`/api/plan/${encodeURIComponent(workstation.id)}/progress`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      if (!res.ok) throw new Error("Could not save progress.");
      const data = (await res.json()) as { progress: PlanProgress; celebration: CelebrationAsset };
      setProgress(data.progress);
      setCelebration({
        asset: data.celebration,
        nodeTitle: activeNode.title,
        stars: payload.stars,
        scorePercent: payload.scorePercent,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save completion.");
      setActiveNode(null);
      setActiveContent(null);
    }
  };

  const handleStartRecapExam = async (node: PlanTrailNode) => {
    if (!workstation) return;
    if (activeContent && activeContent.activities.length > 0) {
      setRecapExamActive(true);
      setRunnerVersion((v) => v + 1);
      return;
    }
    if (!providerId || !model?.trim()) {
      setError("Pick a provider and model first.");
      return;
    }

    nodeAbortRef.current?.abort();
    const controller = new AbortController();
    nodeAbortRef.current = controller;
    setLoadingNodeId(node.id);
    setRecapExamActive(true);
    setError(null);

    try {
      const res = await fetch(
        `/api/plan/${encodeURIComponent(workstation.id)}/nodes/${encodeURIComponent(node.id)}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          signal: controller.signal,
          body: JSON.stringify({ providerId, model: model.trim(), ensureActivities: true }),
        },
      );
      if (!res.ok) {
        const data = (await res.json().catch(() => null)) as { error?: string } | null;
        throw new Error(data?.error || "Could not prepare the final mastery exam.");
      }
      const data = (await res.json()) as { content: GeneratedNodeContent };
      setActiveContent(data.content);
      setRunnerVersion((v) => v + 1);
    } catch (err) {
      if (!controller.signal.aborted) {
        setRecapExamActive(false);
        setError(err instanceof Error ? err.message : "Could not prepare the final mastery exam.");
      }
    } finally {
      setLoadingNodeId(null);
    }
  };

  const handleRegenerateActiveNode = async () => {
    if (!workstation || !activeNode) return;
    if (!providerId || !model?.trim()) {
      setError("Pick a provider and model first.");
      return;
    }

    nodeAbortRef.current?.abort();
    const controller = new AbortController();
    nodeAbortRef.current = controller;
    setRegeneratingNode(true);
    setError(null);

    try {
      const res = await fetch(
        `/api/plan/${encodeURIComponent(workstation.id)}/nodes/${encodeURIComponent(activeNode.id)}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          signal: controller.signal,
          body: JSON.stringify({
            providerId,
            model: model.trim(),
            force: true,
            ...(recapExamActive ? { ensureActivities: true } : {}),
          }),
        },
      );
      if (!res.ok) {
        const data = (await res.json().catch(() => null)) as { error?: string } | null;
        throw new Error(data?.error || "Could not regenerate questions.");
      }
      const data = (await res.json()) as { content: GeneratedNodeContent };
      setActiveContent(data.content);
      setRunnerVersion((v) => v + 1);
    } catch (err) {
      if (!controller.signal.aborted) {
        setError(err instanceof Error ? err.message : "Could not regenerate questions.");
      }
    } finally {
      setRegeneratingNode(false);
    }
  };

  const handleRebuild = async () => {
    if (!workstation) return;
    await fetch(`/api/plan/${encodeURIComponent(workstation.id)}`, { method: "DELETE" }).catch(() => undefined);
    setMap(null);
    setCachedNodeIds([]);
    setActiveNode(null);
    setActiveContent(null);
    setRecapExamActive(false);
    void startBuildStream(workstation);
  };

  const navControls =
    workstation && map && !buildStatus ? (
      <div className="space-y-1 px-1">
        <p className="px-2 pb-1 text-xs font-medium uppercase tracking-wide text-muted-foreground">Plan</p>
        <button
          type="button"
          onClick={() => void handleRebuild()}
          className="flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-left text-xs font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
        >
          <RefreshCw className="h-3.5 w-3.5 shrink-0" />
          Rebuild trail
        </button>
      </div>
    ) : null;

  const displayedError = error || voiceAsk.aiError;
  const voicePill =
    voiceAsk.recording || voiceAsk.transcribing ? (
      <PlanVoiceAskPill
        mode={voiceAsk.transcribing ? "transcribing" : "recording"}
        analyserRef={voiceAsk.analyserRef}
        onCancel={voiceAsk.cancelRecording}
        onSend={() => void voiceAsk.confirmAndSend()}
      />
    ) : undefined;
  const showSwitchButton = Boolean(activeNode && (voiceAsk.hasAiAnswer || voiceAsk.streaming));

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Plan mode"
      className="fixed inset-0 z-[80] flex flex-col bg-background"
    >
      {/* Optional subtle Plan controls portaled inside the Workstations nav rail when open */}
      {navigationSlot && navControls && createPortal(navControls, navigationSlot)}

      {/* Main full-bleed Plan Canvas */}
      <section aria-label="Plan" data-testid="plan-canvas" className="relative flex min-h-0 flex-1 flex-col">
        {/* Quiet floating status pill only while background windows continue mapping */}
        {buildStatus && map && !activeNode && (
          <div className="pointer-events-none fixed left-1/2 top-4 z-[84] -translate-x-1/2">
            <span className="inline-flex items-center gap-1.5 rounded-full border border-border/70 bg-card/90 px-3.5 py-1.5 text-xs font-medium text-muted-foreground shadow-sm backdrop-blur-md">
              <Loader2 className="h-3.5 w-3.5 animate-spin text-primary" />
              {buildStatus.message}
            </span>
          </div>
        )}

        {displayedError && (
          <div
            role="alert"
            className="fixed left-1/2 top-5 z-[86] flex w-[min(460px,calc(100vw-2rem))] -translate-x-1/2 items-center justify-between gap-3 rounded-2xl border border-rose-500/40 bg-card/95 px-4 py-3 text-xs text-foreground shadow-lg backdrop-blur-md"
          >
            <span>{displayedError}</span>
            <button
              type="button"
              onClick={() => {
                setError(null);
                voiceAsk.clearError();
              }}
              className="rounded-md px-2 py-1 text-muted-foreground hover:bg-accent"
            >
              Dismiss
            </button>
          </div>
        )}

        {/* Top-right Switch button: flips seamlessly between AI Answer canvas and the normal Lesson/Quiz */}
        {showSwitchButton && (
          <button
            type="button"
            onClick={voiceAsk.toggleView}
            aria-label={voiceAsk.viewingAiAnswer ? "Switch to lesson" : "Switch to AI answer"}
            title={voiceAsk.viewingAiAnswer ? "Switch back to lesson" : "Switch to AI answer"}
            className="fixed right-4 top-4 z-[85] inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-full border border-border/80 bg-card/95 px-3.5 text-xs font-semibold text-foreground shadow-xs backdrop-blur-md transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/50"
          >
            <ArrowLeftRight className="h-3.5 w-3.5 text-primary" />
            <span>{voiceAsk.viewingAiAnswer ? "Lesson" : "Answer"}</span>
          </button>
        )}

        {/* Full-screen AI Answer stage (mounted while viewing the model's answer so the lesson underneath stays paused at its exact step) */}
        {activeNode && voiceAsk.viewingAiAnswer && (
          <PlanAiAnswerStage
            stageRef={voiceAsk.stageRef}
            canvas={voiceAsk.aiCanvas}
            text={voiceAsk.aiText}
            streaming={voiceAsk.streaming}
            onBack={leaveActiveNode}
            bottomPillOverride={voicePill}
            keyboardNavEnabled={!celebration && !voiceAsk.recording && !voiceAsk.transcribing}
          />
        )}

        {/* No slides uploaded/selected yet */}
        {!workstation ? (
          <div className="flex flex-1 flex-col items-center justify-center px-6 text-center">
            <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-primary/10 text-primary">
              <FileUp className="h-7 w-7" />
            </div>
            <h3 className="mt-4 text-lg font-semibold text-foreground">Select or upload slides to build a trail</h3>
            <p className="mt-1.5 max-w-md text-sm text-muted-foreground">
              Open a PDF, PowerPoint (.pptx), or image workstation and Plan Mode will turn it into an interactive learning trail.
            </p>
            <div className="mt-5 flex flex-wrap justify-center gap-2.5">
              {onOpenNavigation && (
                <button
                  type="button"
                  onClick={onOpenNavigation}
                  className="rounded-full bg-primary px-5 py-2.5 text-sm font-semibold text-primary-foreground shadow-xs hover:opacity-90"
                >
                  Open workstations
                </button>
              )}
              <button
                type="button"
                onClick={onClose}
                className="rounded-full border border-border px-5 py-2.5 text-sm font-medium text-muted-foreground hover:bg-accent hover:text-foreground"
              >
                Back to workspace
              </button>
            </div>
          </div>
        ) : activeNode && regeneratingNode ? (
          <PlanLoadingMascot caption="Generating fresh questions…" />
        ) : activeNode && recapExamActive && loadingNodeId === activeNode.id ? (
          <PlanLoadingMascot caption="Preparing final mastery exam…" />
        ) : activeNode && usesLiveBoardRunner(activeNode.kind) && !recapExamActive && (!activeContent || (activeContent.screens && activeContent.screens.length > 0)) && providerId && model?.trim() ? (
          /* Live browser-measured CanvasBoard Runner (kept mounted while viewing AI Answer so step state persists) */
          <div className={cn("min-h-0 flex-1 flex-col", voiceAsk.viewingAiAnswer ? "hidden" : "flex")}>
            <PlanBoardRunner
              key={activeNode.id}
              workstationId={workstation.id}
              node={activeNode}
              providerId={providerId}
              model={model.trim()}
              initialContent={activeContent}
              finishLabel={activeNode.kind === "recap" ? "Start Final Exam" : "Complete"}
              bottomPillOverride={voicePill}
              keyboardNavEnabled={!voiceAsk.viewingAiAnswer && !celebration && !voiceAsk.recording && !voiceAsk.transcribing}
              onBack={leaveActiveNode}
              onSaved={(saved) => {
                setActiveContent(saved);
                setCachedNodeIds((prev) => (prev.includes(saved.nodeId) ? prev : [...prev, saved.nodeId]));
              }}
              onComplete={(payload) => {
                if (activeNode.kind === "recap") {
                  void handleStartRecapExam(activeNode);
                  return;
                }
                void handleCompleteNode(payload);
              }}
              onBeatContextChange={setBeatContext}
            />
          </div>
        ) : activeNode && activeContent ? (
          /* Practice Drill / Exam / Recap Mastery Runner (kept mounted while viewing AI Answer so quiz state persists) */
          <div className={cn("min-h-0 flex-1 flex-col", voiceAsk.viewingAiAnswer ? "hidden" : "flex")}>
            <PlanLessonRunner
              key={`${activeNode.id}-r${runnerVersion}`}
              node={activeNode}
              content={activeContent}
              initialPhase={recapExamActive ? "activities" : undefined}
              bottomPillOverride={voicePill}
              hasSwitchButton={showSwitchButton}
              keyboardNavEnabled={!voiceAsk.viewingAiAnswer && !celebration && !voiceAsk.recording && !voiceAsk.transcribing}
              onBack={leaveActiveNode}
              onRegenerate={
                activeNode.kind === "activity" || activeNode.kind === "exam" || recapExamActive
                  ? () => void handleRegenerateActiveNode()
                  : undefined
              }
              regenerating={regeneratingNode}
              onComplete={(payload) => void handleCompleteNode(payload)}
              onBeatContextChange={setBeatContext}
            />
          </div>
        ) : initialLoading || (!map && buildStatus) ? (
          /* Expressive Synapse Mascot loading view (no technical jargon) */
          <PlanLoadingMascot
            caption={buildStatus ? "Building your trail…" : "Opening trail…"}
            progressPercent={
              buildStatus && buildStatus.totalPages > 0
                ? Math.round(
                    ((buildStatus.extractedPages + buildStatus.mappedThroughPage) /
                      (buildStatus.totalPages * 2)) *
                      100,
                  )
                : undefined
            }
          />
        ) : loadingNodeId && !activeNode ? (
          <PlanLoadingMascot caption="Preparing practice…" />
        ) : map && progress ? (
          /* Full-bleed Winding Scenic Trail Map */
          <PlanTrailMap
            map={map}
            progress={progress}
            cachedNodeIds={cachedNodeIds}
            loadingNodeId={loadingNodeId}
            onSelectNode={(node) => void openTrailNode(node)}
          />
        ) : (
          <div className="flex flex-1 flex-col items-center justify-center px-6 text-center">
            <p className="text-sm text-muted-foreground">Ready to build your learning trail from {workstation.name}.</p>
            <button
              type="button"
              onClick={() => void startBuildStream(workstation)}
              className="mt-4 rounded-full bg-primary px-6 py-2.5 text-sm font-semibold text-primary-foreground shadow-xs hover:opacity-90"
            >
              Build learning trail
            </button>
          </div>
        )}
      </section>

      {/* Trail view: ONLY the Synapse mascot head floats in the corner — tapping opens the nav rail (like Voice Mode!) */}
      {!activeNode && onOpenNavigation && (
        <button
          type="button"
          onClick={onOpenNavigation}
          aria-label="Open workstations"
          title="Open workstations"
          className="fixed bottom-5 right-5 z-[85] flex h-14 w-14 items-center justify-center rounded-full border border-border/60 bg-card/90 shadow-lg backdrop-blur-md transition-transform hover:scale-105 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
        >
          <SynapseMascot pose="idle" size={44} headOnly label="" />
        </button>
      )}

      {/* Inside a lesson/activity: tapping the mascot head turns the bottom < | > pill into live voice asking (no dialog!) */}
      {activeNode && workstation && providerId && model?.trim() && (
        <button
          type="button"
          onClick={() => {
            if (voiceAsk.recording) {
              voiceAsk.cancelRecording();
            } else {
              void voiceAsk.startRecording();
            }
          }}
          aria-label={voiceAsk.recording ? "Stop asking Synapse AI" : "Ask Synapse AI"}
          title={voiceAsk.recording ? "Cancel voice question" : "Speak a question"}
          className={cn(
            "fixed bottom-5 right-5 z-[85] flex h-14 w-14 cursor-pointer items-center justify-center rounded-full border bg-card/90 shadow-lg backdrop-blur-md transition-all hover:scale-105 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary",
            voiceAsk.recording
              ? "border-primary/70 ring-4 ring-primary/20"
              : "border-border/70",
          )}
        >
          <SynapseMascot
            pose={voiceAsk.recording ? "raise-eyebrows" : voiceAsk.transcribing || voiceAsk.streaming ? "think" : "idle"}
            size={44}
            headOnly
            label=""
          />
        </button>
      )}

      {/* Real Studio Lottie Celebration Overlay (56 distinct animations!) */}
      {celebration && (
        <PlanCelebrationOverlay
          asset={celebration.asset}
          nodeTitle={celebration.nodeTitle}
          stars={celebration.stars}
          scorePercent={celebration.scorePercent}
          onContinue={() => {
            setCelebration(null);
            leaveActiveNode();
          }}
        />
      )}
    </div>
  );
}
