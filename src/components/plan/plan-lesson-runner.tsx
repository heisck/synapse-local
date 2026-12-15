"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  Award,
  CheckCircle2,
  RefreshCw,
  RotateCcw,
  XCircle,
} from "lucide-react";
import { CatalogueBox } from "@/components/widgets/catalogue-box";
import { WidgetFrame } from "@/components/widgets/widget-frame";
import { playStepTap } from "@/lib/plan/plan-sounds";
import { controlLiveWidget } from "@/lib/widgets/live-widgets";
import type {
  CompletionTier,
  GeneratedNodeContent,
  PlanActivityItem,
  PlanTrailNode,
} from "@/lib/plan/plan-types";
import { cn } from "@/lib/utils";
import {
  activityNeedsManualSubmit,
  PlanActivityCard,
  type ActivityEvaluation,
} from "./plan-activity-card";
import { PlanLessonControls } from "./plan-lesson-controls";
import { PlanInlineText } from "./plan-rich-text";
import { PlanBackButton, PlanStepDots, PlanStepNavPill } from "./plan-step-dots";
import { PlanWalkthroughView } from "./plan-walkthrough-view";

/** Brief pause after a correct answer so the learner sees the green confirmation before moving on. */
export const CORRECT_AUTO_ADVANCE_MS = 650;

export interface NodeCompletionPayload {
  nodeId: string;
  tier: CompletionTier;
  stars: 1 | 2 | 3;
  scorePercent?: number;
  /** Left out when the runner has no score; the server then gives the tier's standard XP. */
  xpEarned?: number;
  conceptResults: Array<{ concept: string; correct: boolean }>;
  missedConcepts: string[];
}

interface AnswerRecord {
  item: PlanActivityItem;
  evaluation: ActivityEvaluation;
}

/**
 * Runner for question levels (practice drills, section exams and the recap's final exam): one question at a time,
 * immediate feedback, a full breakdown, Retry Missed, and Review & Proceed. Teaching levels use PlanBoardRunner.
 */
export function PlanLessonRunner({
  node,
  content,
  onBack,
  onComplete,
  onBeatContextChange,
  onRegenerate,
  regenerating = false,
  bottomPillOverride,
  hasSwitchButton = false,
  keyboardNavEnabled = true,
}: {
  node: PlanTrailNode;
  content: GeneratedNodeContent;
  onBack: () => void;
  onComplete: (payload: NodeCompletionPayload) => void;
  onBeatContextChange?: (contextText: string) => void;
  /** Optional per-node regeneration handler (forces fresh AI questions without wiping the trail). */
  onRegenerate?: () => void;
  regenerating?: boolean;
  /** Optional inline voice pill replacing `< | >` in the exact same spot while asking the mascot. */
  bottomPillOverride?: ReactNode;
  /** Offsets the top-right regenerate icon when the top-right Switch button is visible. */
  hasSwitchButton?: boolean;
  keyboardNavEnabled?: boolean;
}) {
  const [phase, setPhase] = useState<"activities" | "summary">(content.activities.length > 0 ? "activities" : "summary");

  const [activityQueue, setActivityQueue] = useState<PlanActivityItem[]>(content.activities);
  const [actIdx, setActIdx] = useState(0);
  const [activitySceneStep, setActivitySceneStep] = useState(1);
  const [answers, setAnswers] = useState<Record<string, AnswerRecord>>({});
  const [attemptVersion, setAttemptVersion] = useState(1);
  const [canSubmitPending, setCanSubmitPending] = useState(false);
  const pendingSubmitRef = useRef<(() => void) | null>(null);
  const autoAdvanceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const clearAutoAdvance = useCallback(() => {
    if (autoAdvanceTimerRef.current !== null) {
      clearTimeout(autoAdvanceTimerRef.current);
      autoAdvanceTimerRef.current = null;
    }
  }, []);

  useEffect(() => clearAutoAdvance, [clearAutoAdvance]);

  const currentActivity = activityQueue[actIdx];
  const activityVisualWidgetId = currentActivity ? `plan-act-vis-${node.id}-${currentActivity.id}` : "";

  // Drive side-panel WidgetFrame's data-scene animation step when an activity carries a multi-scene widget visual.
  useEffect(() => {
    if (
      phase !== "activities" ||
      !currentActivity?.visual ||
      currentActivity.visual.kind !== "widget" ||
      currentActivity.visual.sceneCount <= 1
    ) {
      return;
    }
    controlLiveWidget(activityVisualWidgetId, { command: { name: "scene", args: { n: activitySceneStep } } });
  }, [phase, currentActivity, activityVisualWidgetId, activitySceneStep]);

  // Report current visible lesson context to the Mascot "Ask AI" drawer.
  useEffect(() => {
    if (!onBeatContextChange) return;
    if (phase === "activities" && currentActivity) {
      const promptText = currentActivity.type === "true-false" ? currentActivity.statement : currentActivity.prompt;
      onBeatContextChange(`Level: ${content.title}\nQuestion (${currentActivity.concept}): ${promptText}`);
    } else {
      onBeatContextChange(`Level: ${content.title}\nConcepts: ${node.concepts.join(", ")}`);
    }
  }, [phase, currentActivity, content.title, node.concepts, onBeatContextChange]);

  const summaryStats = useMemo(() => {
    const records = Object.values(answers);
    const total = records.length;
    const correctCount = records.filter((r) => r.evaluation.correct).length;
    const scorePercent = total > 0 ? Math.round((correctCount / total) * 100) : 100;
    const stars: 1 | 2 | 3 = scorePercent >= 85 ? 3 : scorePercent >= 60 ? 2 : 1;
    const understood = Array.from(
      new Set(records.filter((r) => r.evaluation.correct).map((r) => r.item.concept)),
    );
    const missedRecords = records.filter((r) => !r.evaluation.correct);
    const needRevision = Array.from(new Set(missedRecords.map((r) => r.item.concept)));
    const understoodOnly = understood.filter((c) => !needRevision.includes(c));
    const baseXp = node.milestone ? 140 : node.kind === "activity" ? 50 : 35;
    const xpEarned = baseXp + correctCount * 10;
    return { total, correctCount, scorePercent, stars, understoodOnly, needRevision, missedRecords, xpEarned };
  }, [answers, node.milestone, node.kind]);

  const tier: CompletionTier = node.milestone ? "milestone" : node.kind === "activity" ? "activity" : "lesson";

  const finishNode = () => {
    const records = Object.values(answers);
    onComplete({
      nodeId: node.id,
      tier,
      stars: summaryStats.stars,
      scorePercent: summaryStats.total > 0 ? summaryStats.scorePercent : undefined,
      xpEarned: summaryStats.xpEarned,
      conceptResults: records.map((r) => ({ concept: r.item.concept, correct: r.evaluation.correct })),
      missedConcepts: summaryStats.needRevision,
    });
  };

  const handleNextActivity = () => {
    clearAutoAdvance();
    playStepTap();
    if (actIdx < activityQueue.length - 1) {
      setActIdx((i) => i + 1);
      setActivitySceneStep(1);
    } else if (node.kind === "exam" || node.kind === "recap" || node.kind === "activity" || summaryStats.missedRecords.length > 0) {
      setPhase("summary");
    } else {
      finishNode();
    }
  };

  const advanceActivityRef = useRef(handleNextActivity);
  useEffect(() => {
    advanceActivityRef.current = handleNextActivity;
  });

  const handlePrevActivity = () => {
    if (actIdx <= 0) return;
    clearAutoAdvance();
    playStepTap();
    setActIdx((i) => i - 1);
    setActivitySceneStep(1);
  };

  const handleActivityResult = (item: PlanActivityItem, evaluation: ActivityEvaluation) => {
    clearAutoAdvance();
    setAnswers((prev) => ({
      ...prev,
      [item.id]: { item, evaluation },
    }));
    if (evaluation.correct) {
      autoAdvanceTimerRef.current = setTimeout(() => {
        autoAdvanceTimerRef.current = null;
        advanceActivityRef.current();
      }, CORRECT_AUTO_ADVANCE_MS);
    }
  };

  const handleRetryMissed = () => {
    clearAutoAdvance();
    const missedItems = summaryStats.missedRecords.map((r) => r.item);
    if (!missedItems.length) return;
    setActivityQueue(missedItems);
    setAnswers((prev) => {
      const next = { ...prev };
      for (const item of missedItems) delete next[item.id];
      return next;
    });
    setAttemptVersion((v) => v + 1);
    setActIdx(0);
    setPhase("activities");
  };

  const handleRetakeAll = () => {
    clearAutoAdvance();
    setActivityQueue(content.activities);
    setAnswers({});
    setAttemptVersion((v) => v + 1);
    setActIdx(0);
    setPhase("activities");
  };

  const currentAnswer = currentActivity ? answers[currentActivity.id] : undefined;
  const isLastActivity = actIdx >= activityQueue.length - 1;
  const finishActivityLabel =
    node.kind === "exam" || node.kind === "recap"
      ? "View results"
      : node.kind === "activity" || summaryStats.missedRecords.length > 0
        ? "See summary"
        : "Complete";
  const needsManualSubmit = currentActivity ? activityNeedsManualSubmit(currentActivity.type) : false;
  const isWrongAnswered = Boolean(currentAnswer && !currentAnswer.evaluation.correct);
  const canNextActivity = currentAnswer ? true : needsManualSubmit ? canSubmitPending : false;
  const currentActivityVisual =
    phase === "activities" && currentActivity?.visual && currentActivity.visual.kind !== "none"
      ? currentActivity.visual
      : null;
  const stageMaxWidthClass =
    phase === "activities" && currentActivityVisual
      ? "max-w-7xl"
      : phase === "activities" && currentActivity?.type === "interactive-widget"
        ? "max-w-6xl"
        : phase === "activities" && currentActivity?.type === "table-fill"
          ? "max-w-5xl"
          : "max-w-3xl";

  return (
    <div className="relative flex h-full min-h-0 flex-col bg-background">
      {/* Clean circular back button (no top header/progress banner) */}
      <PlanBackButton onClick={onBack} ariaLabel="Back to trail" />

      {/* Quiet circular regenerate button on quiz/exam screens (regenerates only this level) */}
      {onRegenerate && (phase === "activities" || phase === "summary") && (
        <button
          type="button"
          disabled={regenerating}
          onClick={onRegenerate}
          aria-label="Regenerate quiz"
          title="Generate fresh questions for this level"
          className={cn(
            "fixed top-4 z-[83] flex h-9 w-9 cursor-pointer items-center justify-center rounded-full border border-border/80 bg-card/90 text-muted-foreground shadow-xs backdrop-blur-md transition-colors hover:bg-accent hover:text-foreground disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/50",
            hasSwitchButton ? "right-32" : "right-4",
          )}
        >
          <RefreshCw className={cn("h-4 w-4", regenerating && "animate-spin")} />
        </button>
      )}

      {/* Thin vertical right-side dot stepper (collapses to top strip on small screens) */}
      {phase === "activities" && activityQueue.length > 1 && (
        <PlanStepDots
          total={activityQueue.length}
          current={actIdx}
          label="Practice progress"
        />
      )}

      {/* Scrollable uncluttered content stage — widens automatically for split-screen visuals & interactive challenges */}
      <div className="flex-1 overflow-y-auto px-4 pt-14 pb-8 sm:px-8 md:pr-12">
        <div className={cn("mx-auto w-full space-y-6 pb-20 transition-[max-width] duration-200", stageMaxWidthClass)}>
          {phase === "activities" && currentActivity && (
            <>
              <div className="flex items-center justify-between text-xs text-muted-foreground">
                <span>
                  Question {actIdx + 1} of {activityQueue.length}
                </span>
                <span>
                  Score: {summaryStats.correctCount} / {summaryStats.total}
                </span>
              </div>

              <div
                className={cn(
                  currentActivityVisual
                    ? "grid gap-5 lg:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)] lg:items-start lg:gap-6"
                    : "block",
                )}
              >
                {currentActivityVisual && (
                  <div data-testid="activity-visual-pane" className="min-w-0">
                    {currentActivityVisual.kind === "ui" && (
                      <div className="rounded-2xl border border-border bg-card p-4 shadow-xs">
                        <CatalogueBox id={activityVisualWidgetId} spec={currentActivityVisual.spec} />
                      </div>
                    )}

                    {currentActivityVisual.kind === "widget" && (
                      <div className="overflow-hidden rounded-2xl border border-border bg-card shadow-xs">
                        <div className="h-[360px] w-full lg:h-[min(66vh,560px)]">
                          <WidgetFrame id={activityVisualWidgetId} html={currentActivityVisual.html} />
                        </div>
                        {currentActivityVisual.sceneCount > 1 && (
                          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border/70 bg-muted/30 px-4 py-2 text-xs text-muted-foreground">
                            <span className="min-w-0 flex-1">
                              {currentActivityVisual.sceneCaptions?.[activitySceneStep - 1] ? (
                                <PlanInlineText text={currentActivityVisual.sceneCaptions[activitySceneStep - 1]} />
                              ) : (
                                `Scene ${activitySceneStep} of ${currentActivityVisual.sceneCount}`
                              )}
                            </span>
                            <div className="flex items-center gap-1.5">
                              <button
                                type="button"
                                disabled={activitySceneStep <= 1}
                                onClick={() => setActivitySceneStep((s) => Math.max(1, s - 1))}
                                className="cursor-pointer rounded-full border border-border bg-background px-2.5 py-0.5 text-[11px] font-medium text-foreground hover:bg-accent disabled:cursor-not-allowed disabled:opacity-40"
                              >
                                Prev
                              </button>
                              <button
                                type="button"
                                disabled={activitySceneStep >= currentActivityVisual.sceneCount}
                                onClick={() =>
                                  setActivitySceneStep((s) => Math.min(currentActivityVisual.sceneCount, s + 1))
                                }
                                className="cursor-pointer rounded-full border border-border bg-background px-2.5 py-0.5 text-[11px] font-medium text-foreground hover:bg-accent disabled:cursor-not-allowed disabled:opacity-40"
                              >
                                Next
                              </button>
                            </div>
                          </div>
                        )}
                      </div>
                    )}

                    {currentActivityVisual.kind === "walkthrough" && (
                      <PlanWalkthroughView
                        title={currentActivityVisual.title}
                        steps={currentActivityVisual.steps}
                      />
                    )}
                  </div>
                )}

                <div className="min-w-0">
                  <PlanActivityCard
                    key={`${currentActivity.id}-v${attemptVersion}`}
                    item={currentActivity}
                    initialEvaluation={currentAnswer?.evaluation ?? null}
                    submitRef={pendingSubmitRef}
                    onCanSubmitChange={setCanSubmitPending}
                    onResult={(evaluation) => handleActivityResult(currentActivity, evaluation)}
                  />
                </div>
              </div>

              <div className="flex items-center justify-center pt-1">
                {bottomPillOverride ?? (
                  <PlanStepNavPill
                    reading={[currentActivity.type === "true-false" ? currentActivity.statement : currentActivity.prompt,
                      currentActivityVisual?.kind === "widget" ? currentActivityVisual.sceneCaptions?.[activitySceneStep - 1] : ""].filter(Boolean).join(" ")}
                    canPrev={actIdx > 0}
                    canNext={canNextActivity}
                    isLast={isLastActivity && Boolean(currentAnswer)}
                    onPrev={handlePrevActivity}
                    onNext={() => {
                      if (!currentAnswer) {
                        if (needsManualSubmit) pendingSubmitRef.current?.();
                        return;
                      }
                      handleNextActivity();
                    }}
                    prevLabel="Previous question"
                    nextLabel="Next"
                    finishLabel={finishActivityLabel}
                    nextActionLabel={isWrongAnswered ? (isLastActivity ? finishActivityLabel : "Next question") : undefined}
                    keyboardEnabled={keyboardNavEnabled}
                  />
                )}
              </div>
            </>
          )}

          {phase === "summary" && (
            <div className="space-y-5 rounded-2xl border border-border bg-card p-6 shadow-xs">
              <div className="flex flex-wrap items-center justify-between gap-4 border-b border-border/70 pb-5">
                <div>
                  <p className="text-xs font-semibold uppercase tracking-wide text-primary">
                    {node.kind === "exam"
                      ? "Section Examination Complete"
                      : node.kind === "recap"
                        ? "Course Mastery Complete"
                        : "Practice Summary"}
                  </p>
                  <h3 className="mt-1 text-2xl font-bold text-foreground">
                    {summaryStats.correctCount} / {summaryStats.total} ({summaryStats.scorePercent}%)
                  </h3>
                </div>
                <div className="flex items-center gap-3">
                  <div className="rounded-xl bg-amber-500/15 px-3.5 py-2 text-center">
                    <div className="flex items-center justify-center gap-1 text-amber-500">
                      {[1, 2, 3].map((s) => (
                        <Award
                          key={s}
                          className={cn("h-5 w-5", s <= summaryStats.stars ? "fill-amber-400 text-amber-500" : "opacity-25")}
                        />
                      ))}
                    </div>
                  </div>
                </div>
              </div>

              {/* Concepts understood vs requiring revision — consistent slightly-rounded rectangular cards for clean wrapping */}
              <div className="grid gap-4 sm:grid-cols-2">
                <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/5 p-4">
                  <p className="mb-2.5 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-emerald-700 dark:text-emerald-300">
                    <CheckCircle2 className="h-3.5 w-3.5" /> Concepts Understood
                  </p>
                  {summaryStats.understoodOnly.length > 0 ? (
                    <div className="flex flex-wrap gap-1.5">
                      {summaryStats.understoodOnly.map((c) => (
                        <span
                          key={c}
                          className="rounded-lg bg-emerald-500/15 px-2.5 py-1 text-xs leading-snug text-foreground"
                        >
                          <PlanInlineText text={c} />
                        </span>
                      ))}
                    </div>
                  ) : (
                    <p className="text-xs text-muted-foreground">Complete a few more items to lock in concepts.</p>
                  )}
                </div>

                <div className="rounded-xl border border-amber-500/30 bg-amber-500/5 p-4">
                  <p className="mb-2.5 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-amber-700 dark:text-amber-300">
                    <XCircle className="h-3.5 w-3.5" /> Requiring Revision
                  </p>
                  {summaryStats.needRevision.length > 0 ? (
                    <div className="flex flex-wrap gap-1.5">
                      {summaryStats.needRevision.map((c) => (
                        <span
                          key={c}
                          className="rounded-lg bg-amber-500/15 px-2.5 py-1 text-xs leading-snug text-foreground"
                        >
                          <PlanInlineText text={c} />
                        </span>
                      ))}
                    </div>
                  ) : (
                    <p className="text-xs text-muted-foreground">None. Clean sweep across every concept!</p>
                  )}
                </div>
              </div>

              {/* Action buttons */}
              <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
                <div className="flex flex-wrap items-center gap-2">
                  {summaryStats.missedRecords.length > 0 && (
                    <button
                      type="button"
                      onClick={handleRetryMissed}
                      className="inline-flex cursor-pointer items-center gap-1.5 rounded-full border border-border px-4 py-2 text-xs font-semibold text-foreground transition-colors hover:bg-accent"
                    >
                      <RotateCcw className="h-3.5 w-3.5" /> Retry missed ({summaryStats.missedRecords.length})
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={handleRetakeAll}
                    className="inline-flex cursor-pointer items-center gap-1.5 rounded-full border border-border px-4 py-2 text-xs font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
                  >
                    Retake assessment
                  </button>
                  {onRegenerate && (
                    <button
                      type="button"
                      disabled={regenerating}
                      onClick={onRegenerate}
                      className="inline-flex cursor-pointer items-center gap-1.5 rounded-full border border-border px-4 py-2 text-xs font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-foreground disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      <RefreshCw className={cn("h-3.5 w-3.5", regenerating && "animate-spin")} /> New questions
                    </button>
                  )}
                </div>

                <button
                  type="button"
                  onClick={finishNode}
                  className="inline-flex cursor-pointer items-center justify-center rounded-full bg-primary px-6 py-2.5 text-sm font-semibold text-primary-foreground shadow-xs transition-opacity hover:opacity-90"
                >
                  Proceed
                </button>
              </div>
            </div>
          )}

          {phase === "summary" && (
            <div className="flex items-center justify-center pt-1">
              {bottomPillOverride ?? (
                <PlanLessonControls
                  active={keyboardNavEnabled}
                  reading={summaryStats.total > 0 ? `You got ${summaryStats.correctCount} of ${summaryStats.total} right.` : ""}
                />
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
