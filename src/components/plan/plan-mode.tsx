"use client";

import { useCallback, useEffect, useEffectEvent, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ArrowLeftRight, PanelsTopLeft, FileUp, Loader2, RefreshCw } from "lucide-react";
import { PlanControlsContext, PlanQuestionForm } from "./plan-lesson-controls";
import type { SpeechEngineId } from "@/lib/speech/pocket-tts-client";
import { describeTrailProgress, type TrailProgress } from "@/lib/plan/describe-trail-progress";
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
import { PlanLessonRunner, type NodeCompletionPayload } from "./plan-lesson-runner";
import { PlanLoadingMascot } from "./plan-loading-mascot";
import { PlanProgressOverlay } from "./plan-progress-overlay";
import { isEditableKeyboardTarget } from "./plan-step-dots";
import { PlanTrailMap } from "./plan-trail-map";
import { readServerSentEvents } from "@/lib/conversation/read-server-sent-events";
import { PlanAiAnswerStage, PlanVoiceAskPill, usePlanVoiceAsk } from "./plan-voice-ask";

/** Teaching/illustration/recap levels use Voice Mode's live measured CanvasBoard loop. */
function usesLiveBoardRunner(kind: PlanTrailNode["kind"]): boolean {
  return kind === "lesson" || kind === "illustration" || kind === "recap";
}

/** Asks the node route for a level's content; throws the route's own error, or `fallbackError` when it gave none. */
async function postNode(
  workstationId: string,
  nodeId: string,
  body: Record<string, unknown>,
  signal: AbortSignal,
  fallbackError: string,
): Promise<GeneratedNodeContent> {
  const res = await fetch(`/api/plan/${encodeURIComponent(workstationId)}/nodes/${encodeURIComponent(nodeId)}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    signal,
    body: JSON.stringify(body),
  });
  const data = (await res.json().catch(() => null)) as { content?: GeneratedNodeContent; error?: string } | null;
  if (!res.ok || !data?.content) throw new Error(data?.error || fallbackError);
  return data.content;
}

interface BuildStatus {
  stage: "extracting" | "mapping" | "patching" | "ready";
  message: string;
  extractedPages: number;
  mappedThroughPage: number;
  totalPages: number;
}

/** A just-finished level, shown with where it leaves the learner on the course. */
interface FinishedLevel {
  node: PlanTrailNode;
  payload: NodeCompletionPayload;
  trail: TrailProgress;
}

export function PlanMode({
  workstation,
  providerId,
  model,
  voice,
  speechEngine,
  navigationSlot,
  onOpenNavigation,
  onClose,
}: {
  title?: string;
  workstation?: WorkstationRecord | null;
  providerId?: ProviderId;
  model?: string;
  voice?: string;
  speechEngine?: SpeechEngineId;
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
  const [finishedLevel, setFinishedLevel] = useState<FinishedLevel | null>(null);

  const buildAbortRef = useRef<AbortController | null>(null);
  const nodeAbortRef = useRef<AbortController | null>(null);
  const completingRef = useRef(false);
  /** The level open now, read after a save returns so a late save never opens the screen for a level already left. */
  const openNodeId = useRef<string | null>(null);
  useEffect(() => {
    openNodeId.current = activeNode?.id ?? null;
  }, [activeNode]);
  // The build reads the provider and model through refs, so changing them never re-runs the load effect
  // (which would close the open level and start a second paid build).
  const providerIdRef = useRef(providerId);
  const modelRef = useRef(model);
  useEffect(() => {
    providerIdRef.current = providerId;
    modelRef.current = model;
  }, [providerId, model]);

  const [typing, setTyping] = useState(false);
  const [narrating, setNarrating] = useState(false);
  const spaceHeld = useRef(false);
  // Space on a control reached with Tab presses it; after a click it still asks, like everywhere else in the lesson.
  const focusFromKeyboard = useRef(false);
  const narrationError = useCallback((message: string) => {
    setNarrating(false);
    setError(message);
  }, []);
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
    spaceHeld.current = false;
    setTyping(false);
    resetVoiceAsk();
    setActiveNode(null);
    setActiveContent(null);
    setRecapExamActive(false);
  }, [resetVoiceAsk]);

  // One window listener for the whole session; useEffectEvent reads the latest render's state, so a key pressed the
  // moment the voice pill appears is never handled by a listener left over from before recording began.
  const handlePlanKey = useEffectEvent((event: KeyboardEvent) => {
    if (finishedLevel) return;
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    if (event.key === "Tab") focusFromKeyboard.current = true;
    // Held Space repeats keydown; without this the lesson behind the voice pill scrolls.
    if (event.code === "Space" && spaceHeld.current) {
      event.preventDefault();
      return;
    }

    if (typing) {
      if (event.key === "Escape") {
        event.preventDefault();
        setTyping(false);
      }
      return;
    }
    if (isEditableKeyboardTarget(event.target)) return;
    // A click uses explicit send/cancel. Holding Space sends on release.
    if (isVoiceRecording) {
      if (event.key === "Enter" && !event.repeat) {
        event.preventDefault();
        spaceHeld.current = false;
        void confirmVoiceSend();
        return;
      }
      if (event.key === "Escape") {
        event.preventDefault();
        spaceHeld.current = false;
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

    if (!activeNode || event.defaultPrevented) return;
    if (event.code === "Space") {
      if (focusFromKeyboard.current && event.target instanceof Element && event.target.closest('button, a, [role="slider"]')) return;
      if (!event.repeat && !spaceHeld.current && !isVoiceTranscribing && !isVoiceStreaming && workstation && providerId && model?.trim()) {
        event.preventDefault();
        spaceHeld.current = true;
        void startVoiceRecording();
      }
      return;
    }

    // Up/Down switches between the AI answer canvas and the normal lesson/quiz once an answer exists.
    if ((event.key === "ArrowUp" || event.key === "ArrowDown") && (hasVoiceAnswer || isVoiceStreaming) && !isVoiceTranscribing) {
      event.preventDefault();
      toggleVoiceView();
    }
  });

  const releaseSpace = useEffectEvent((send: boolean) => {
    if (!spaceHeld.current) return;
    spaceHeld.current = false;
    if (send && isVoiceRecording) void confirmVoiceSend();
    else cancelVoiceRecording();
  });
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => handlePlanKey(event);
    const onRelease = (event: KeyboardEvent) => {
      if (event.code !== "Space" || !spaceHeld.current) return;
      // A button clicked before holding Space keeps focus; its keyup must not press it.
      event.preventDefault();
      releaseSpace(true);
    };
    const onPointer = () => { focusFromKeyboard.current = false; };
    const onBlur = () => releaseSpace(false);
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("keyup", onRelease, true);
    window.addEventListener("pointerdown", onPointer, true);
    window.addEventListener("blur", onBlur);
    return () => {
      window.removeEventListener("keydown", onKey, true);
      window.removeEventListener("keyup", onRelease, true);
      window.removeEventListener("pointerdown", onPointer, true);
      window.removeEventListener("blur", onBlur);
    };
  }, []);

  useEffect(
    () => () => {
      buildAbortRef.current?.abort();
      nodeAbortRef.current?.abort();
    },
    [],
  );

  const startBuildStream = useCallback(
    async (ws: WorkstationRecord) => {
      const providerId = providerIdRef.current;
      const model = modelRef.current;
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

        let finished = false;
        for await (const { event, data } of readServerSentEvents(res.body)) {
          const payload = JSON.parse(data) as {
            stage?: BuildStatus["stage"];
            message?: string;
            extractedPages?: number;
            mappedThroughPage?: number;
            totalPages?: number;
            map?: CoursePlanMap;
          };
          if (event === "progress" && payload.stage) {
            setBuildStatus({
              stage: payload.stage,
              message: payload.message ?? "Building trail…",
              extractedPages: payload.extractedPages ?? 0,
              mappedThroughPage: payload.mappedThroughPage ?? 0,
              totalPages: payload.totalPages ?? ws.pageCount,
            });
          } else if ((event === "map" || event === "done") && payload.map) {
            setMap(payload.map);
            if (event === "done") {
              finished = true;
              setBuildStatus(null);
            }
          } else if (event === "error") {
            throw new Error(payload.message || "Failed while building the trail.");
          }
        }
        if (!finished) throw new Error("The trail build stopped before it finished. Open Plan again to carry on.");
      } catch (err) {
        if (!controller.signal.aborted) {
          setError(err instanceof Error ? err.message : "Failed to build the learning trail.");
          setBuildStatus(null);
        }
      }
    },
    [],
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
          // A build that stopped part-way (closed app, CLI error) carries on from its last mapped window.
          if (data.map.status !== "ready") void startBuildStream(workstation);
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
          const content = await postNode(workstation.id, node.id, { providerId, model: model.trim() }, controller.signal, "Could not open the saved level.");
          setActiveNode(node);
          setActiveContent(content);
          return;
        } catch (err) {
          if (controller.signal.aborted) return;
          console.warn("[PlanMode] the saved level would not open, so it is built live", { nodeId: node.id, err });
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
      const content = await postNode(workstation.id, node.id, { providerId, model: model.trim() }, controller.signal, "Could not prepare this level.");
      setActiveNode(node);
      setActiveContent(content);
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
    if (!workstation || !activeNode || completingRef.current || finishedLevel) return;
    completingRef.current = true;
    try {
      const res = await fetch(`/api/plan/${encodeURIComponent(workstation.id)}/progress`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      if (!res.ok) throw new Error("Could not save progress.");
      const data = (await res.json()) as { progress: PlanProgress };
      setProgress(data.progress);
      if (openNodeId.current !== activeNode.id) {
        console.info("[PlanMode] level saved after the learner left it", { nodeId: activeNode.id });
        return;
      }
      if (map) {
        setFinishedLevel({ node: activeNode, payload, trail: describeTrailProgress(map, data.progress, activeNode.id) });
      } else {
        leaveActiveNode();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save completion.");
      setActiveNode(null);
      setActiveContent(null);
    } finally {
      completingRef.current = false;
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
      const content = await postNode(
        workstation.id,
        node.id,
        { providerId, model: model.trim(), ensureActivities: true },
        controller.signal,
        "Could not prepare the final mastery exam.",
      );
      setActiveContent(content);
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
      const content = await postNode(
        workstation.id,
        activeNode.id,
        { providerId, model: model.trim(), force: true, ...(recapExamActive ? { ensureActivities: true } : {}) },
        controller.signal,
        "Could not regenerate questions.",
      );
      setActiveContent(content);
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
    if (!window.confirm("Rebuild the trail? This deletes your progress and every saved level for this file.")) return;
    const res = await fetch(`/api/plan/${encodeURIComponent(workstation.id)}`, { method: "DELETE" }).catch((err: unknown) => {
      console.error("[PlanMode] could not delete the old trail", { workstationId: workstation.id, error: err });
      return null;
    });
    if (!res?.ok) {
      setError("Could not delete the old trail, so it was kept. Try again.");
      return;
    }
    setMap(null);
    setProgress(createEmptyProgress(workstation.fingerprint));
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
        onCancel={() => { spaceHeld.current = false; voiceAsk.cancelRecording(); }}
        onSend={() => { spaceHeld.current = false; void voiceAsk.confirmAndSend(); }}
      />
    ) : typing ? (
      <PlanQuestionForm onCancel={() => setTyping(false)} onSend={(question) => {
        setTyping(false);
        void voiceAsk.askModel(question, "keyboard");
      }} />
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
      <PlanControlsContext value={{
        narrating, engine: speechEngine, voice, onError: narrationError,
        toggleNarration: () => setNarrating(value => !value),
        type: () => setTyping(true),
        speak: () => { void startVoiceRecording(); },
      }}>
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
        {showSwitchButton && !voicePill && (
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
            answer={voiceAsk.answer}
            streaming={voiceAsk.streaming}
            onBack={leaveActiveNode}
            bottomPillOverride={voicePill}
            keyboardNavEnabled={!finishedLevel && !voicePill && !voiceAsk.streaming}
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
              keyboardNavEnabled={!voiceAsk.viewingAiAnswer && !finishedLevel && !voicePill && !voiceAsk.streaming}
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
              bottomPillOverride={voicePill}
              hasSwitchButton={showSwitchButton}
              keyboardNavEnabled={!voiceAsk.viewingAiAnswer && !finishedLevel && !voicePill && !voiceAsk.streaming}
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
      </PlanControlsContext>

      {/* Keep navigation available on the trail. */}
      {!activeNode && onOpenNavigation && (
        <button
          type="button"
          onClick={onOpenNavigation}
          aria-label="Open workstations"
          title="Open workstations"
          className="fixed bottom-5 right-5 z-[85] flex h-14 w-14 items-center justify-center rounded-full border border-border/60 bg-card/90 shadow-lg backdrop-blur-md transition-transform hover:scale-105 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
        >
          <PanelsTopLeft size={21} />
        </button>
      )}

      {finishedLevel && (
        <PlanProgressOverlay
          nodeIndex={finishedLevel.node.index}
          nodeTitle={finishedLevel.node.title}
          tier={finishedLevel.payload.tier}
          stars={finishedLevel.payload.stars}
          scorePercent={finishedLevel.payload.scorePercent}
          missedConcepts={finishedLevel.payload.missedConcepts}
          trail={finishedLevel.trail}
          onNext={
            finishedLevel.trail.next
              ? () => {
                  const next = finishedLevel.trail.next;
                  setFinishedLevel(null);
                  leaveActiveNode();
                  if (next) void openTrailNode(next);
                }
              : undefined
          }
          onBackToTrail={() => {
            setFinishedLevel(null);
            leaveActiveNode();
          }}
        />
      )}
    </div>
  );
}
