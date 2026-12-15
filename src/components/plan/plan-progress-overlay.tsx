"use client";

import { useEffect, useRef } from "react";
import { Star } from "lucide-react";
import type { TrailProgress } from "@/lib/plan/describe-trail-progress";
import type { CompletionTier } from "@/lib/plan/plan-types";
import { playCompletionChime } from "@/lib/plan/plan-sounds";
import { cn } from "@/lib/utils";

/** One control height for both actions; a long next-level title wraps instead of being cut off. */
const BUTTON =
  "inline-flex min-h-11 cursor-pointer items-center justify-center rounded-full px-5 py-2.5 text-center text-sm leading-snug font-semibold transition-[opacity,background-color] duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 focus-visible:ring-offset-background";

/** Tab cycles through the screen's buttons only; the level behind it cannot take focus. */
function keepFocusInside(container: HTMLElement | null, event: KeyboardEvent): void {
  if (!container) return;
  const buttons = [...container.querySelectorAll<HTMLButtonElement>("button:not([disabled])")];
  if (buttons.length === 0) return;
  const first = buttons[0];
  const last = buttons[buttons.length - 1];
  const active = document.activeElement;
  const inside = active instanceof Node && container.contains(active);
  if (!inside || (event.shiftKey ? active === first : active === last)) {
    event.preventDefault();
    (event.shiftKey ? last : first).focus();
  }
}

/**
 * The screen after a level: what was finished and how well, where that leaves the learner on the
 * course (one bar, one segment per section), what is worth another look, and the next level to open.
 */
export function PlanProgressOverlay({
  nodeIndex,
  nodeTitle,
  tier,
  stars,
  scorePercent,
  missedConcepts,
  trail,
  onNext,
  onBackToTrail,
}: {
  nodeIndex: number;
  nodeTitle: string;
  tier: CompletionTier;
  stars: 1 | 2 | 3;
  scorePercent?: number;
  missedConcepts: readonly string[];
  trail: TrailProgress;
  onNext?: () => void;
  onBackToTrail: () => void;
}) {
  const dialog = useRef<HTMLDivElement>(null);
  useEffect(() => {
    playCompletionChime(trail.courseFinished ? "milestone" : tier);
  }, [tier, trail.courseFinished]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Tab") {
        keepFocusInside(dialog.current, event);
        return;
      }
      if (event.key !== "Enter" && event.key !== "Escape") return;
      // A key still held from the level's last answer must not skip this screen.
      if (event.repeat) {
        event.preventDefault();
        return;
      }
      if (event.key === "Escape") {
        event.preventDefault();
        onBackToTrail();
        return;
      }
      // Enter on a focused button presses that button, so Tab to "Back to trail" then Enter goes back.
      if (event.target instanceof Element && event.target.closest("button")) return;
      event.preventDefault();
      (onNext ?? onBackToTrail)();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onNext, onBackToTrail]);

  const { section } = trail;
  const sectionFinished = Boolean(section && section.total > 0 && section.done === section.total);
  const heading = trail.courseFinished ? "Course complete" : sectionFinished ? "Section complete" : `Level ${nodeIndex} done`;
  const review = missedConcepts.slice(0, 4);

  return (
    <div
      ref={dialog}
      role="dialog"
      aria-modal="true"
      aria-label={heading}
      className="fixed inset-0 z-[95] flex overflow-y-auto bg-background p-6"
    >
      <div className="m-auto w-full min-w-0 max-w-md wrap-anywhere">
        <h3 className="text-4xl font-bold tracking-tight text-foreground">{heading}</h3>
        <p className="mt-2 text-sm text-muted-foreground">{nodeTitle}</p>

        <div className="mt-4 flex items-center gap-3 text-sm text-foreground" aria-label={`${stars} of 3 stars`}>
          <span className="inline-flex items-center gap-0.5" aria-hidden="true">
            {[1, 2, 3].map((s) => (
              <Star
                key={s}
                className={cn("h-5 w-5", s <= stars ? "fill-amber-400 text-amber-500" : "text-muted-foreground/30")}
              />
            ))}
          </span>
          {scorePercent !== undefined && <span className="font-medium">{scorePercent}% correct</span>}
        </div>

        <section className="mt-8" aria-label="Course progress">
          <div className="flex items-baseline justify-between gap-3 text-xs text-muted-foreground">
            <span>{trail.sections.length === 1 && section ? section.title : "Course"}</span>
            <span className="shrink-0 font-medium text-foreground">
              {trail.levelsDone} of {trail.levelsTotal} levels
            </span>
          </div>
          <div className="mt-2 flex h-2.5 gap-1" data-testid="plan-progress-sections">
            {trail.sections.map((s) => (
              <div
                key={s.id}
                title={`${s.title}: ${s.done} of ${s.total}`}
                style={{ flexGrow: Math.max(1, s.total) }}
                className={cn(
                  "relative basis-0 overflow-hidden rounded-full bg-muted",
                  section?.id === s.id && "ring-2 ring-primary/40 ring-offset-1 ring-offset-background",
                )}
              >
                <div
                  className="absolute inset-y-0 left-0 rounded-full bg-primary motion-safe:transition-[width] motion-safe:duration-500"
                  style={{ width: `${s.total ? (s.done / s.total) * 100 : 0}%` }}
                />
              </div>
            ))}
          </div>
          {section && trail.sections.length > 1 && (
            <p className="mt-2 text-xs text-muted-foreground">
              Section {section.position} of {trail.sections.length}: {section.title}, {section.done} of {section.total} levels
            </p>
          )}
        </section>

        {review.length > 0 && (
          <p className="mt-6 text-sm text-foreground">
            <span className="text-muted-foreground">Worth another look: </span>
            {review.join(", ")}
          </p>
        )}

        <div className="mt-8 flex flex-col gap-2">
          {onNext && trail.next && (
            <button
              type="button"
              autoFocus
              onClick={onNext}
              className={cn(BUTTON, "bg-primary text-primary-foreground hover:opacity-90")}
            >
              Next: {trail.next.title}
            </button>
          )}
          <button
            type="button"
            autoFocus={!onNext || !trail.next}
            onClick={onBackToTrail}
            className={cn(
              BUTTON,
              onNext && trail.next
                ? "border border-border text-foreground hover:bg-muted"
                : "bg-primary text-primary-foreground hover:opacity-90",
            )}
          >
            Back to trail
          </button>
        </div>
      </div>
    </div>
  );
}
