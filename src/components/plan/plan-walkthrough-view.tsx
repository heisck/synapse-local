"use client";

import { useState } from "react";
import { CheckCircle2, ChevronLeft, ChevronRight, Presentation, XCircle } from "lucide-react";
import { playAnswerCorrect, playAnswerWrong, playStepTap } from "@/lib/plan/plan-sounds";
import type { WalkthroughStep } from "@/lib/plan/plan-types";
import { cn } from "@/lib/utils";

/**
 * Interactive worked-example / step-by-step illustration viewer.
 * Learners click through each concrete step, inspect changing state values,
 * and optionally predict what happens before revealing the answer.
 */
export function PlanWalkthroughView({ title, steps }: { title: string; steps: WalkthroughStep[] }) {
  const [stepIdx, setStepIdx] = useState(0);
  const [predictions, setPredictions] = useState<Record<number, number>>({});

  const current = steps[stepIdx] ?? steps[0];
  if (!current) return null;

  const picked = predictions[stepIdx];
  const needsPrediction = Boolean(current.predict) && picked === undefined;
  const predictionCorrect = current.predict && picked === current.predict.correctIndex;

  return (
    <div className="rounded-2xl border border-border bg-card p-5 shadow-xs">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Presentation className="h-4 w-4 text-primary" />
          <h4 className="text-sm font-semibold text-foreground">{title}</h4>
        </div>
        <span className="rounded-full bg-secondary px-2.5 py-0.5 text-xs font-medium text-secondary-foreground">
          Step {stepIdx + 1} of {steps.length}
        </span>
      </div>

      {/* Step pills */}
      <div className="mb-4 flex flex-wrap gap-1.5">
        {steps.map((s, idx) => (
          <button
            key={idx}
            type="button"
            onClick={() => {
              playStepTap();
              setStepIdx(idx);
            }}
            className={cn(
              "rounded-full px-3 py-1 text-xs font-medium transition-colors",
              idx === stepIdx
                ? "bg-primary text-primary-foreground"
                : idx < stepIdx
                  ? "bg-primary/15 text-primary hover:bg-primary/25"
                  : "bg-muted text-muted-foreground hover:text-foreground",
            )}
          >
            {idx + 1}. {s.label}
          </button>
        ))}
      </div>

      {/* Main focal area */}
      <div className="space-y-3 rounded-xl border border-border/80 bg-background p-4">
        {current.highlight && (
          <pre className="overflow-x-auto rounded-lg bg-muted/60 px-3.5 py-2.5 font-mono text-sm font-medium text-foreground">
            {current.highlight}
          </pre>
        )}

        {current.state && Object.keys(current.state).length > 0 && (
          <div className="flex flex-wrap gap-2">
            {Object.entries(current.state).map(([k, v]) => (
              <div key={k} className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-card px-2.5 py-1 text-xs">
                <span className="font-mono text-muted-foreground">{k}</span>
                <span className="text-muted-foreground">=</span>
                <span className="font-mono font-semibold text-primary">{String(v)}</span>
              </div>
            ))}
          </div>
        )}

        <p className="text-sm leading-relaxed text-foreground">{current.note}</p>

        {current.predict && (
          <div className="mt-3 space-y-2.5 rounded-xl border border-primary/30 bg-primary/5 p-3.5">
            <p className="text-xs font-semibold uppercase tracking-wide text-primary">Predict before continuing</p>
            <p className="text-sm font-medium text-foreground">{current.predict.question}</p>
            <div className="grid gap-2 sm:grid-cols-2">
              {current.predict.options.map((opt, idx) => {
                const isRight = idx === current.predict!.correctIndex;
                const isPicked = picked === idx;
                return (
                  <button
                    key={idx}
                    type="button"
                    disabled={picked !== undefined}
                    onClick={() => {
                      if (idx === current.predict!.correctIndex) playAnswerCorrect();
                      else playAnswerWrong();
                      setPredictions((prev) => ({ ...prev, [stepIdx]: idx }));
                    }}
                    className={cn(
                      "rounded-lg border px-3 py-2 text-left text-xs font-medium transition-colors",
                      picked === undefined && "border-border bg-card hover:border-primary/60",
                      picked !== undefined && isRight && "border-emerald-500/60 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300",
                      picked !== undefined && isPicked && !isRight && "border-rose-500/60 bg-rose-500/10 text-rose-700 dark:text-rose-300",
                      picked !== undefined && !isPicked && !isRight && "border-border/50 opacity-60",
                    )}
                  >
                    {opt}
                  </button>
                );
              })}
            </div>
            {picked !== undefined && (
              <div className="flex items-start gap-2 pt-1 text-xs text-muted-foreground">
                {predictionCorrect ? (
                  <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
                ) : (
                  <XCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600 dark:text-rose-400" />
                )}
                <span>{current.predict.explanation}</span>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Stepper controls */}
      <div className="mt-4 flex items-center justify-between gap-2">
        <button
          type="button"
          disabled={stepIdx === 0}
          onClick={() => {
            playStepTap();
            setStepIdx((i) => Math.max(0, i - 1));
          }}
          className="inline-flex items-center gap-1 rounded-xl border border-border px-3 py-2 text-xs font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-foreground disabled:opacity-40"
        >
          <ChevronLeft className="h-3.5 w-3.5" /> Previous step
        </button>
        <button
          type="button"
          disabled={stepIdx >= steps.length - 1 || needsPrediction}
          onClick={() => {
            playStepTap();
            setStepIdx((i) => Math.min(steps.length - 1, i + 1));
          }}
          className="inline-flex items-center gap-1 rounded-xl bg-primary px-4 py-2 text-xs font-semibold text-primary-foreground transition-opacity hover:opacity-90 disabled:opacity-40"
        >
          Next step <ChevronRight className="h-3.5 w-3.5" />
        </button>
      </div>
    </div>
  );
}
