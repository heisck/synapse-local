"use client";

import { useEffect } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { cn } from "@/lib/utils";

/** True when keyboard focus is inside an enabled text input/editable control where keys belong to typing. */
export function isEditableKeyboardTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement || target instanceof HTMLSelectElement) {
    return !target.disabled && !("readOnly" in target && target.readOnly);
  }
  return Boolean(target.closest('[contenteditable="true"]'));
}

/**
 * Minimal, faint dot stepper:
 * - On desktop/laptop (`md+`): sits vertically along the inside-right edge of the stage.
 * - On small screens (`< md`): collapses into a thin horizontal dot strip at the top.
 */
export function PlanStepDots({
  total,
  current,
  onSelect,
  label = "Progress",
}: {
  total: number;
  current: number;
  onSelect?: (index: number) => void;
  label?: string;
}) {
  if (total <= 1) return null;

  return (
    <nav
      aria-label={label}
      data-testid="plan-step-dots"
      className={cn(
        "z-20 flex items-center justify-center gap-1.5",
        // Small screens: slim horizontal strip at the top.
        "mx-auto pt-3 pb-1 md:mx-0 md:p-0",
        // Desktop/laptop: thin vertical rail tucked cleanly inside the right edge.
        "md:pointer-events-auto md:fixed md:right-4 md:top-1/2 md:-translate-y-1/2 md:flex-col md:gap-2",
      )}
    >
      {Array.from({ length: total }, (_, idx) => {
        const isCurrent = idx === current;
        const isDone = idx < current;
        const dotClass = cn(
          "rounded-full transition-all duration-200",
          isCurrent
            ? "h-1.5 w-5 bg-primary md:h-5 md:w-1.5"
            : isDone
              ? "h-1.5 w-1.5 bg-primary/40 hover:bg-primary/70"
              : "h-1.5 w-1.5 bg-foreground/15 hover:bg-foreground/35",
        );

        if (onSelect) {
          return (
            <button
              key={idx}
              type="button"
              onClick={() => onSelect(idx)}
              aria-label={`Step ${idx + 1} of ${total}`}
              aria-current={isCurrent ? "step" : undefined}
              className="flex cursor-pointer items-center justify-center p-0.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/50"
            >
              <span className={dotClass} />
            </button>
          );
        }

        return (
          <span
            key={idx}
            aria-current={isCurrent ? "step" : undefined}
            className={dotClass}
          />
        );
      })}
    </nav>
  );
}

/** Clean circular back-icon button (no "Trail" or "Back" text label). */
export function PlanBackButton({
  onClick,
  ariaLabel = "Back to trail",
}: {
  onClick: () => void;
  ariaLabel?: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={ariaLabel}
      title={ariaLabel}
      className="fixed left-4 top-4 z-[83] flex h-9 w-9 cursor-pointer items-center justify-center rounded-full border border-border/80 bg-card/90 text-muted-foreground shadow-xs backdrop-blur-md transition-colors hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/50"
    >
      <ChevronLeft className="h-4 w-4" />
    </button>
  );
}

/**
 * Joined split `< | >` navigation pill (matching the workspace split button).
 * Uses crisp `<` and `>` chevrons with no numbered play badges.
 */
export function PlanStepNavPill({
  canPrev,
  canNext = true,
  isLast = false,
  onPrev,
  onNext,
  prevLabel = "Previous",
  nextLabel = "Next",
  finishLabel = "Complete",
  nextActionLabel,
  keyboardEnabled = true,
}: {
  canPrev: boolean;
  canNext?: boolean;
  isLast?: boolean;
  onPrev: () => void;
  onNext: () => void;
  prevLabel?: string;
  nextLabel?: string;
  finishLabel?: string;
  /** Optional prominent label shown on the right button (e.g. "Next question" after a wrong answer). */
  nextActionLabel?: string;
  /** Enables Left/Right arrow keyboard shortcuts matching the Back and Next buttons. */
  keyboardEnabled?: boolean;
}) {
  const prominentLabel = nextActionLabel ?? (isLast ? finishLabel : null);

  useEffect(() => {
    if (!keyboardEnabled) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey) return;
      if (isEditableKeyboardTarget(event.target)) return;
      if (event.key === "ArrowLeft" && canPrev) {
        event.preventDefault();
        onPrev();
      } else if (event.key === "ArrowRight" && canNext) {
        event.preventDefault();
        onNext();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [keyboardEnabled, canPrev, canNext, onPrev, onNext]);

  return (
    <div className="inline-flex items-center overflow-hidden rounded-full border border-border bg-card shadow-xs">
      <button
        type="button"
        disabled={!canPrev}
        onClick={onPrev}
        aria-label={prevLabel}
        title={prevLabel}
        className="flex h-9 w-11 cursor-pointer items-center justify-center text-muted-foreground transition-colors hover:bg-accent hover:text-foreground disabled:cursor-not-allowed disabled:opacity-35"
      >
        <ChevronLeft className="h-4 w-4" />
      </button>
      <span aria-hidden className="h-5 w-px bg-border" />
      <button
        type="button"
        disabled={!canNext}
        onClick={onNext}
        aria-label={prominentLabel ?? nextLabel}
        title={prominentLabel ?? nextLabel}
        className={cn(
          "flex h-9 cursor-pointer items-center justify-center gap-1 transition-colors disabled:cursor-not-allowed disabled:opacity-35",
          prominentLabel
            ? "bg-primary px-4 text-xs font-semibold text-primary-foreground hover:opacity-90"
            : "w-11 text-foreground hover:bg-accent",
        )}
      >
        {prominentLabel ? (
          <>
            <span>{prominentLabel}</span>
            {!isLast && <ChevronRight className="h-3.5 w-3.5" />}
          </>
        ) : (
          <ChevronRight className="h-4 w-4" />
        )}
      </button>
    </div>
  );
}
