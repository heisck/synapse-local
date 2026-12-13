"use client";

import { useEffect, useMemo, useRef, useState, type MutableRefObject } from "react";
import { motion, useReducedMotion } from "framer-motion";
import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp, Check, CheckCircle2, HelpCircle, XCircle } from "lucide-react";
import { WidgetFrame } from "@/components/widgets/widget-frame";
import { playAnswerCorrect, playAnswerWrong } from "@/lib/plan/plan-sounds";
import {
  safeNumericFormatExample,
  type ClassifyActivity,
  type InteractiveWidgetActivity,
  type MatchingActivity,
  type McqActivity,
  type NumericFillActivity,
  type OrderingActivity,
  type PlanActivityItem,
  type SpotErrorActivity,
  type TableFillActivity,
  type TableFillBlankCell,
  type TrueFalseActivity,
  type WordClozeActivity,
} from "@/lib/plan/plan-types";
import { cn } from "@/lib/utils";
import { PlanInlineText, PlanRichText } from "./plan-rich-text";

export interface AnswerDetailRow {
  label: string;
  userValue?: string;
  correctValue: string;
  wrong?: boolean;
}

export interface ActivityEvaluation {
  correct: boolean;
  userSummary: string;
  correctSummary: string;
  /** Optional structured breakdown for multi-item questions (classify, matching, ordering). */
  details?: AnswerDetailRow[];
}

/** Activity types that wait for Next/Enter confirmation instead of auto-submitting on the last tap/letter. */
export function activityNeedsManualSubmit(type: PlanActivityItem["type"]): boolean {
  return type === "numeric-fill" || type === "ordering";
}

/** Deterministic answer check for numeric fill-in (rejects non-numeric strings; supports tolerance). */
export function evaluateNumericAnswer(rawInput: string, item: NumericFillActivity): boolean {
  const cleaned = rawInput.trim();
  if (!cleaned || /[^0-9eE.+\-]/.test(cleaned)) return false;
  const parsed = Number(cleaned);
  if (!Number.isFinite(parsed)) return false;
  const tol = Math.max(0, item.tolerance ?? 0);
  return Math.abs(parsed - item.answer) <= tol + 1e-9;
}

/** Deterministic case-insensitive check for word-part cloze (accepts either missing chunk or full word). */
export function evaluateWordClozeAnswer(rawInput: string, item: WordClozeActivity): boolean {
  const cleaned = rawInput.trim().toLowerCase();
  if (!cleaned) return false;
  return cleaned === item.missingPart.trim().toLowerCase() || cleaned === item.fullWord.trim().toLowerCase();
}

export type ClozeSlot =
  | { kind: "fixed"; char: string }
  | { kind: "blank"; blankIndex: number; expected: string };

/**
 * Splits a word-cloze item into inline fixed letters + editable blank slots
 * (e.g. `fullWord: "capital"`, `missingPart: "pi"` -> `c`, `a`, `[blank]`, `[blank]`, `t`, `a`, `l`).
 */
export function buildWordClozeSlots(item: WordClozeActivity): ClozeSlot[] {
  const word = item.fullWord.trim();
  const missing = item.missingPart.trim();
  const slots: ClozeSlot[] = [];

  if (word && missing) {
    const pos = word.toLowerCase().indexOf(missing.toLowerCase());
    if (pos >= 0) {
      for (let i = 0; i < pos; i++) slots.push({ kind: "fixed", char: word[i] });
      for (let i = 0; i < missing.length; i++) {
        slots.push({ kind: "blank", blankIndex: i, expected: missing[i] });
      }
      for (let i = pos + missing.length; i < word.length; i++) slots.push({ kind: "fixed", char: word[i] });
      return slots;
    }
  }

  // Fallback: map underscores in maskedDisplay to the letters of missingPart.
  const compact = item.maskedDisplay.replace(/\s+/g, "");
  let blankIdx = 0;
  for (const ch of compact) {
    if (ch === "_") {
      slots.push({ kind: "blank", blankIndex: blankIdx, expected: missing[blankIdx] ?? "" });
      blankIdx++;
    } else if (ch !== "[" && ch !== "]") {
      slots.push({ kind: "fixed", char: ch });
    }
  }
  if (blankIdx > 0) return slots;

  // Ultimate fallback: one blank per character of missingPart.
  return Array.from(missing, (ch, i) => ({ kind: "blank" as const, blankIndex: i, expected: ch }));
}

/** Stable deterministic shuffle seeded from the item id so server/client hydration never diverges. */
function stableShuffle<T>(items: readonly T[], seed: string): T[] {
  const out = [...items];
  let h = 2166136261;
  for (let i = 0; i < seed.length; i++) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  for (let i = out.length - 1; i > 0; i--) {
    h ^= h << 13;
    h ^= h >>> 17;
    h ^= h << 5;
    const j = Math.abs(h) % (i + 1);
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

const PAIR_COLORS = [
  "border-emerald-500/60 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300",
  "border-sky-500/60 bg-sky-500/10 text-sky-700 dark:text-sky-300",
  "border-violet-500/60 bg-violet-500/10 text-violet-700 dark:text-violet-300",
  "border-amber-500/60 bg-amber-500/10 text-amber-700 dark:text-amber-300",
  "border-rose-500/60 bg-rose-500/10 text-rose-700 dark:text-rose-300",
  "border-teal-500/60 bg-teal-500/10 text-teal-700 dark:text-teal-300",
] as const;

export function PlanActivityCard({
  item,
  onResult,
  initialEvaluation = null,
  submitRef,
  onCanSubmitChange,
}: {
  item: PlanActivityItem;
  onResult: (evaluation: ActivityEvaluation) => void;
  /** Pre-existing evaluation when revisiting an already-answered question via Previous. */
  initialEvaluation?: ActivityEvaluation | null;
  /** Populated for manual-confirm activities (numeric-fill, ordering) so the Next button grades them. */
  submitRef?: MutableRefObject<(() => void) | null>;
  /** Reports whether the Next button can trigger grading for manual-confirm activities. */
  onCanSubmitChange?: (canSubmit: boolean) => void;
}) {
  const [evaluation, setEvaluation] = useState<ActivityEvaluation | null>(initialEvaluation);
  const [showingExplanation, setShowingExplanation] = useState<boolean>(
    initialEvaluation !== null && !initialEvaluation.correct,
  );
  const reduceMotion = useReducedMotion();

  const locked = Boolean(evaluation);
  const isCorrect = evaluation?.correct === true;
  const isWrong = evaluation !== null && !evaluation.correct;
  const isFlipped = isWrong && showingExplanation;
  const initialFlipped = initialEvaluation !== null && !initialEvaluation.correct;

  useEffect(() => {
    if (!activityNeedsManualSubmit(item.type) || locked) {
      if (submitRef) submitRef.current = null;
      onCanSubmitChange?.(false);
    }
  }, [item.type, locked, submitRef, onCanSubmitChange]);

  const submit = (res: ActivityEvaluation) => {
    if (evaluation) return;
    if (res.correct) playAnswerCorrect();
    else playAnswerWrong();
    setEvaluation(res);
    setShowingExplanation(!res.correct);
    onResult(res);
  };

  const questionPrompt = item.type === "true-false" ? item.statement : item.prompt;
  const wrongRows = useMemo(() => {
    if (!evaluation?.details?.length) return [];
    const missed = evaluation.details.filter((r) => r.wrong);
    return missed.length > 0 ? missed : evaluation.details;
  }, [evaluation]);

  return (
    <div className="[perspective:1200px]" data-activity-card="" data-flipped={isFlipped ? "true" : "false"}>
      <motion.div
        initial={{ rotateY: initialFlipped && !reduceMotion ? 180 : 0 }}
        animate={{ rotateY: isFlipped && !reduceMotion ? 180 : 0 }}
        transition={reduceMotion ? { duration: 0.01 } : { duration: 0.45, ease: [0.22, 1, 0.36, 1] }}
        style={reduceMotion ? undefined : { transformStyle: "preserve-3d" }}
        className="grid grid-cols-1"
      >
        {/* Front face: question + verdict highlight (with forward arrow back to explanation when wrong) */}
        <div
          data-card-face="front"
          aria-hidden={isFlipped}
          style={reduceMotion ? undefined : { backfaceVisibility: "hidden" }}
          className={cn(
            "col-start-1 row-start-1 rounded-2xl border bg-card p-5 shadow-xs transition-colors sm:p-6",
            isCorrect
              ? "border-emerald-500/60 bg-emerald-500/[0.04]"
              : isWrong
                ? "border-rose-500/50 bg-rose-500/[0.04]"
                : "border-border",
            isFlipped && "pointer-events-none select-none",
            reduceMotion && isFlipped && "hidden",
          )}
        >
          {(item.isRevision || isCorrect || isWrong) && (
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              {item.isRevision ? (
                <span className="rounded-md bg-amber-500/15 px-2.5 py-0.5 text-[11px] font-medium text-amber-700 dark:text-amber-300">
                  Cumulative revision
                </span>
              ) : (
                <span />
              )}
              {isCorrect && (
                <div
                  role="status"
                  className="inline-flex items-center gap-1.5 rounded-full border border-emerald-500/40 bg-emerald-500/12 px-3 py-1 text-xs font-semibold text-emerald-700 dark:text-emerald-300"
                >
                  <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                  <span>Correct</span>
                </div>
              )}
              {isWrong && (
                <div className="flex items-center gap-2">
                  <div
                    role={!isFlipped ? "status" : undefined}
                    className="inline-flex items-center gap-1.5 rounded-full border border-rose-500/40 bg-rose-500/12 px-3 py-1 text-xs font-semibold text-rose-700 dark:text-rose-300"
                  >
                    <XCircle className="h-3.5 w-3.5 shrink-0" />
                    <span>Not quite</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setShowingExplanation(true)}
                    aria-label="View explanation"
                    title="View explanation"
                    className="inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-full border border-border bg-background text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/50"
                  >
                    <ArrowRight className="h-4 w-4" />
                  </button>
                </div>
              )}
            </div>
          )}

          {item.type === "mcq" && (
            <McqBody item={item} locked={locked} initialEvaluation={initialEvaluation} onSubmit={submit} />
          )}
          {item.type === "true-false" && (
            <TrueFalseBody item={item} locked={locked} initialEvaluation={initialEvaluation} onSubmit={submit} />
          )}
          {item.type === "numeric-fill" && (
            <NumericFillBody
              item={item}
              locked={locked}
              isCorrect={isCorrect}
              initialEvaluation={initialEvaluation}
              submitRef={submitRef}
              onCanSubmitChange={onCanSubmitChange}
              onSubmit={submit}
            />
          )}
          {item.type === "word-cloze" && (
            <WordClozeBody item={item} locked={locked} initialEvaluation={initialEvaluation} onSubmit={submit} />
          )}
          {item.type === "matching" && (
            <MatchingBody item={item} locked={locked} isCorrect={isCorrect} initialEvaluation={initialEvaluation} onSubmit={submit} />
          )}
          {item.type === "ordering" && (
            <OrderingBody
              item={item}
              locked={locked}
              initialEvaluation={initialEvaluation}
              submitRef={submitRef}
              onCanSubmitChange={onCanSubmitChange}
              onSubmit={submit}
            />
          )}
          {item.type === "classify" && (
            <ClassifyBody item={item} locked={locked} initialEvaluation={initialEvaluation} onSubmit={submit} />
          )}
          {item.type === "spot-error" && (
            <SpotErrorBody item={item} locked={locked} initialEvaluation={initialEvaluation} onSubmit={submit} />
          )}
          {item.type === "table-fill" && (
            <TableFillBody item={item} locked={locked} initialEvaluation={initialEvaluation} onSubmit={submit} />
          )}
          {item.type === "interactive-widget" && (
            <InteractiveWidgetBody item={item} locked={locked} onSubmit={submit} />
          )}
        </div>

        {/* Back face: flipped card on wrong answer — includes back arrow to flip over and re-read the question */}
        {isWrong && evaluation && (
          <div
            role={isFlipped ? "status" : undefined}
            aria-hidden={!isFlipped}
            data-card-face="back"
            style={reduceMotion ? undefined : { transform: "rotateY(180deg)", backfaceVisibility: "hidden" }}
            className={cn(
              "col-start-1 row-start-1 flex flex-col justify-between gap-4 rounded-2xl border border-rose-500/45 bg-card p-5 shadow-xs sm:p-6",
              !isFlipped && "pointer-events-none select-none",
              reduceMotion && !isFlipped && "hidden",
            )}
          >
            <div className="space-y-4">
              {/* Verdict header + back-to-question flip button + concise question recap */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-sm font-semibold text-rose-600 dark:text-rose-400">
                    <XCircle className="h-4 w-4 shrink-0" />
                    <span>Not quite</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setShowingExplanation(false)}
                    aria-label="Back to question"
                    title="Back to question"
                    className="inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-full border border-border bg-background text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/50"
                  >
                    <ArrowLeft className="h-4 w-4" />
                  </button>
                </div>
                <PlanRichText text={questionPrompt} className="text-sm font-medium leading-snug text-foreground/90" />
              </div>

              {/* Wrong-answer comparison: side-by-side boxes for single answers, missed rows for multi-item */}
              {wrongRows.length > 0 ? (
                <ul className="space-y-2">
                  {wrongRows.map((row, idx) => (
                    <li
                      key={idx}
                      className="rounded-xl border border-border/70 bg-muted/25 px-3.5 py-2.5 text-xs"
                    >
                      <p className="mb-1.5 font-semibold text-foreground">
                        <PlanInlineText text={row.label} />
                      </p>
                      <div className="grid gap-2 sm:grid-cols-2">
                        {row.userValue && (
                          <div className="rounded-lg border border-rose-500/35 bg-rose-500/8 px-2.5 py-1.5">
                            <span className="block text-[10px] font-semibold uppercase tracking-wide text-rose-600 dark:text-rose-400">
                              Your answer
                            </span>
                            <span className="font-medium text-foreground">
                              <PlanInlineText text={row.userValue} />
                            </span>
                          </div>
                        )}
                        <div className="rounded-lg border border-emerald-500/35 bg-emerald-500/8 px-2.5 py-1.5">
                          <span className="block text-[10px] font-semibold uppercase tracking-wide text-emerald-700 dark:text-emerald-300">
                            Correct answer
                          </span>
                          <span className="font-medium text-foreground">
                            <PlanInlineText text={row.correctValue} />
                          </span>
                        </div>
                      </div>
                    </li>
                  ))}
                </ul>
              ) : (
                <div className="grid gap-3 sm:grid-cols-2">
                  <div className="rounded-xl border border-rose-500/35 bg-rose-500/8 p-3.5">
                    <p className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-rose-600 dark:text-rose-400">
                      Your answer
                    </p>
                    <p className="text-sm font-medium text-foreground">
                      <PlanInlineText text={evaluation.userSummary} />
                    </p>
                  </div>
                  <div className="rounded-xl border border-emerald-500/35 bg-emerald-500/8 p-3.5">
                    <p className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-emerald-700 dark:text-emerald-300">
                      Correct answer
                    </p>
                    <p className="text-sm font-medium text-foreground">
                      <PlanInlineText text={evaluation.correctSummary} />
                    </p>
                  </div>
                </div>
              )}

              {/* Explanation below inside the same card */}
              {item.explanation.trim() && (
                <div className="rounded-xl border border-border/70 bg-muted/35 p-3.5">
                  <p className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                    Explanation
                  </p>
                  <PlanRichText text={item.explanation} className="text-xs leading-relaxed text-foreground/90" />
                </div>
              )}
            </div>
          </div>
        )}
      </motion.div>
    </div>
  );
}

function McqBody({
  item,
  locked,
  initialEvaluation,
  onSubmit,
}: {
  item: McqActivity;
  locked: boolean;
  initialEvaluation: ActivityEvaluation | null;
  onSubmit: (r: ActivityEvaluation) => void;
}) {
  const [selected, setSelected] = useState<number | null>(() => {
    if (!initialEvaluation) return null;
    if (initialEvaluation.correct) return item.correctIndex;
    const idx = item.options.indexOf(initialEvaluation.userSummary);
    return idx >= 0 ? idx : null;
  });
  return (
    <div className="space-y-4">
      <PlanRichText text={item.prompt} className="text-base font-medium leading-snug text-foreground" />
      <div className="grid gap-2.5">
        {item.options.map((opt, idx) => {
          const isPicked = selected === idx;
          const isRight = idx === item.correctIndex;
          return (
            <button
              key={idx}
              type="button"
              disabled={locked}
              onClick={() => {
                setSelected(idx);
                onSubmit({
                  correct: isRight,
                  userSummary: opt,
                  correctSummary: item.options[item.correctIndex],
                });
              }}
              className={cn(
                "flex cursor-pointer items-center gap-3 rounded-xl border px-4 py-3 text-left text-sm transition-colors disabled:cursor-default",
                !locked && "border-border bg-background hover:border-primary/50 hover:bg-accent/50",
                locked && isRight && "border-emerald-500/60 bg-emerald-500/12 font-medium text-emerald-800 dark:text-emerald-200",
                locked && isPicked && !isRight && "border-rose-500/60 bg-rose-500/10",
                locked && !isPicked && !isRight && "border-border/60 opacity-60",
              )}
            >
              <span
                className={cn(
                  "flex h-6 w-6 shrink-0 items-center justify-center rounded-full border text-xs font-semibold",
                  locked && isRight
                    ? "border-emerald-500 bg-emerald-500 text-white"
                    : "border-border",
                )}
              >
                {locked && isRight ? <Check className="h-3.5 w-3.5" /> : String.fromCharCode(65 + idx)}
              </span>
              <span className="flex-1">
                <PlanInlineText text={opt} />
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

function TrueFalseBody({
  item,
  locked,
  initialEvaluation,
  onSubmit,
}: {
  item: TrueFalseActivity;
  locked: boolean;
  initialEvaluation: ActivityEvaluation | null;
  onSubmit: (r: ActivityEvaluation) => void;
}) {
  const [picked, setPicked] = useState<boolean | null>(() => {
    if (!initialEvaluation) return null;
    if (initialEvaluation.correct) return item.answer;
    if (initialEvaluation.userSummary === "True") return true;
    if (initialEvaluation.userSummary === "False") return false;
    return null;
  });
  return (
    <div className="space-y-4">
      <PlanRichText text={item.statement} className="text-base font-medium leading-snug text-foreground" />
      <div className="grid grid-cols-2 gap-3">
        {([true, false] as const).map((val) => {
          const isRight = val === item.answer;
          const isPicked = picked === val;
          return (
            <button
              key={String(val)}
              type="button"
              disabled={locked}
              onClick={() => {
                setPicked(val);
                onSubmit({
                  correct: isRight,
                  userSummary: val ? "True" : "False",
                  correctSummary: item.answer ? "True" : "False",
                });
              }}
              className={cn(
                "cursor-pointer rounded-xl border px-4 py-4 text-center text-sm font-semibold transition-colors disabled:cursor-default",
                !locked && "border-border bg-background hover:border-primary/50 hover:bg-accent/50",
                locked && isRight && "border-emerald-500/60 bg-emerald-500/12 text-emerald-700 dark:text-emerald-300",
                locked && isPicked && !isRight && "border-rose-500/60 bg-rose-500/10 text-rose-700 dark:text-rose-300",
                locked && !isPicked && !isRight && "border-border/60 opacity-55",
              )}
            >
              {val ? "True" : "False"}
            </button>
          );
        })}
      </div>
    </div>
  );
}

function NumericFillBody({
  item,
  locked,
  isCorrect,
  initialEvaluation,
  submitRef,
  onCanSubmitChange,
  onSubmit,
}: {
  item: NumericFillActivity;
  locked: boolean;
  isCorrect: boolean;
  initialEvaluation: ActivityEvaluation | null;
  submitRef?: MutableRefObject<(() => void) | null>;
  onCanSubmitChange?: (canSubmit: boolean) => void;
  onSubmit: (r: ActivityEvaluation) => void;
}) {
  const displayExample = useMemo(
    () => safeNumericFormatExample(item.answer, item.formatExample, item.tolerance),
    [item.answer, item.formatExample, item.tolerance],
  );
  const [value, setValue] = useState(() => {
    if (!initialEvaluation) return "";
    if (initialEvaluation.correct) return String(item.answer);
    const suffix = item.unit ? ` ${item.unit}` : "";
    return suffix && initialEvaluation.userSummary.endsWith(suffix)
      ? initialEvaluation.userSummary.slice(0, -suffix.length)
      : initialEvaluation.userSummary;
  });
  const [formatWarning, setFormatWarning] = useState<string | null>(null);

  const handleCheck = () => {
    if (locked) return;
    const cleaned = value.trim();
    if (!cleaned) return;
    if (/[^0-9eE.+\-]/.test(cleaned) || !Number.isFinite(Number(cleaned))) {
      setFormatWarning(`Numbers only, no commas or words. Example: ${displayExample}`);
      return;
    }
    setFormatWarning(null);
    const correct = evaluateNumericAnswer(cleaned, item);
    onSubmit({
      correct,
      userSummary: item.unit ? `${cleaned} ${item.unit}` : cleaned,
      correctSummary: item.unit ? `${item.answer} ${item.unit}` : String(item.answer),
    });
  };

  const checkRef = useRef(handleCheck);
  useEffect(() => {
    checkRef.current = handleCheck;
  });

  useEffect(() => {
    if (submitRef) {
      submitRef.current = locked ? null : () => checkRef.current();
    }
    onCanSubmitChange?.(!locked && value.trim().length > 0);
  }, [locked, value, submitRef, onCanSubmitChange]);

  return (
    <div className="space-y-4">
      <PlanRichText text={item.prompt} className="text-base font-medium leading-snug text-foreground" />
      <div className="flex flex-wrap items-center gap-2 rounded-xl border border-border/80 bg-muted/40 px-3 py-2 text-xs text-muted-foreground">
        <HelpCircle className="h-3.5 w-3.5 shrink-0 text-primary" />
        <span>
          <strong>Format:</strong> <PlanInlineText text={item.formatHint} /> · Example:{" "}
          <code className="rounded bg-background px-1.5 py-0.5 font-mono text-foreground">{displayExample}</code>
        </span>
      </div>
      <div className="flex flex-wrap items-center gap-2.5">
        <input
          type="text"
          inputMode="decimal"
          disabled={locked}
          value={value}
          onChange={(e) => {
            setValue(e.target.value);
            if (formatWarning) setFormatWarning(null);
          }}
          onKeyDown={(e) => { if (e.key === "Enter") handleCheck(); }}
          placeholder={`e.g. ${displayExample}`}
          aria-label="Numeric answer"
          className={cn(
            "h-11 w-48 rounded-xl border bg-background px-3.5 font-mono text-base text-foreground focus:border-primary focus:outline-none focus:ring-2 focus:ring-ring/30 disabled:opacity-75",
            locked
              ? isCorrect
                ? "border-emerald-500/60 bg-emerald-500/10"
                : "border-rose-500/60 bg-rose-500/10"
              : "border-input",
          )}
        />
        {item.unit && <span className="text-sm font-medium text-muted-foreground">{item.unit}</span>}
      </div>
      {formatWarning && <p role="alert" className="text-xs text-amber-600 dark:text-amber-400">{formatWarning}</p>}
    </div>
  );
}

/**
 * Inline letter-slot Word Cloze:
 * Renders the word directly with interactive single-character input boxes in place of missing letters
 * (e.g. `c` `a` `[ ]` `[ ]` `t` `a` `l`) — typing auto-advances and auto-submits on the last letter.
 */
function WordClozeBody({
  item,
  locked,
  initialEvaluation,
  onSubmit,
}: {
  item: WordClozeActivity;
  locked: boolean;
  initialEvaluation: ActivityEvaluation | null;
  onSubmit: (r: ActivityEvaluation) => void;
}) {
  const slots = useMemo(() => buildWordClozeSlots(item), [item]);
  const blankCount = useMemo(() => slots.filter((s) => s.kind === "blank").length, [slots]);
  const [chars, setChars] = useState<string[]>(() => {
    const blanks = slots.filter((s): s is Extract<ClozeSlot, { kind: "blank" }> => s.kind === "blank");
    if (!initialEvaluation) return blanks.map(() => "");
    if (initialEvaluation.correct) return blanks.map((s) => s.expected);
    const summary = initialEvaluation.userSummary;
    if (summary.length === slots.length) {
      return slots
        .map((slot, slotIdx) => (slot.kind === "blank" ? summary[slotIdx] ?? "" : null))
        .filter((v): v is string => v !== null);
    }
    return blanks.map(() => "");
  });
  const inputRefs = useRef<Array<HTMLInputElement | null>>([]);

  const submitFilled = (nextChars: string[]) => {
    if (locked || blankCount === 0) return;
    if (!nextChars.every((c) => c.trim().length === 1)) return;
    const filledString = nextChars.join("");
    const correct = evaluateWordClozeAnswer(filledString, item);
    const completedWord = slots
      .map((s) => (s.kind === "fixed" ? s.char : nextChars[s.blankIndex] || "_"))
      .join("");
    onSubmit({
      correct,
      userSummary: completedWord,
      correctSummary: item.fullWord,
    });
  };

  const setCharAt = (blankIndex: number, raw: string) => {
    if (locked) return;
    const letters = raw.replace(/\s+/g, "");
    if (!letters) {
      setChars((prev) => {
        const next = [...prev];
        next[blankIndex] = "";
        return next;
      });
      return;
    }

    const next = [...chars];
    for (let i = 0; i < letters.length && blankIndex + i < blankCount; i++) {
      next[blankIndex + i] = letters[i];
    }
    setChars(next);

    if (blankCount > 0 && next.every((c) => c.trim().length === 1)) {
      submitFilled(next);
      return;
    }

    const nextFocus = Math.min(blankCount - 1, blankIndex + letters.length);
    if (blankIndex + letters.length < blankCount) {
      inputRefs.current[nextFocus]?.focus();
    }
  };

  return (
    <div className="space-y-4">
      <PlanRichText text={item.prompt} className="text-base font-medium leading-snug text-foreground" />

      <div className="flex flex-col items-start gap-3 rounded-xl border border-border bg-muted/35 p-4">
        {/* Inline letter tiles & editable missing-letter boxes */}
        <div
          className="flex flex-wrap items-center gap-1.5"
          role="group"
          aria-label="Fill in the missing letters"
        >
          {slots.map((slot, idx) =>
            slot.kind === "fixed" ? (
              <span
                key={`fixed-${idx}`}
                className="flex h-11 w-9 items-center justify-center rounded-lg border border-transparent bg-background/80 font-mono text-lg font-bold text-foreground"
              >
                {slot.char}
              </span>
            ) : (
              <input
                key={`blank-${slot.blankIndex}`}
                ref={(el) => {
                  inputRefs.current[slot.blankIndex] = el;
                }}
                type="text"
                inputMode="text"
                autoComplete="off"
                autoCapitalize="none"
                spellCheck={false}
                disabled={locked}
                value={chars[slot.blankIndex] ?? ""}
                aria-label={`Missing letter ${slot.blankIndex + 1} of ${blankCount}`}
                onChange={(e) => setCharAt(slot.blankIndex, e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Backspace" && !chars[slot.blankIndex] && slot.blankIndex > 0) {
                    e.preventDefault();
                    inputRefs.current[slot.blankIndex - 1]?.focus();
                  } else if (e.key === "ArrowLeft" && slot.blankIndex > 0) {
                    e.preventDefault();
                    inputRefs.current[slot.blankIndex - 1]?.focus();
                  } else if (e.key === "ArrowRight" && slot.blankIndex < blankCount - 1) {
                    e.preventDefault();
                    inputRefs.current[slot.blankIndex + 1]?.focus();
                  } else if (e.key === "Enter") {
                    e.preventDefault();
                    submitFilled(chars);
                  }
                }}
                className={cn(
                  "h-11 w-10 rounded-lg border-2 bg-card text-center font-mono text-lg font-bold text-foreground transition-colors focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/25 disabled:opacity-80",
                  locked
                    ? chars[slot.blankIndex]?.toLowerCase() === slot.expected.toLowerCase()
                      ? "border-emerald-500/70 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                      : "border-rose-500/70 bg-rose-500/10 text-rose-700 dark:text-rose-300"
                    : "border-primary/45",
                )}
              />
            ),
          )}
        </div>

        {item.hint && (
          <p className="text-xs text-muted-foreground">
            Hint: <PlanInlineText text={item.hint} />
          </p>
        )}
      </div>
    </div>
  );
}

function MatchingBody({
  item,
  locked,
  isCorrect,
  initialEvaluation,
  onSubmit,
}: {
  item: MatchingActivity;
  locked: boolean;
  isCorrect: boolean;
  initialEvaluation: ActivityEvaluation | null;
  onSubmit: (r: ActivityEvaluation) => void;
}) {
  const rightChoices = useMemo(() => stableShuffle(item.pairs.map((p) => p.right), `${item.id}-right`), [item.id, item.pairs]);
  const [activeLeft, setActiveLeft] = useState<number | null>(
    initialEvaluation || item.pairs.length === 0 ? null : 0,
  );
  const [matches, setMatches] = useState<Record<number, string>>(() => {
    if (!initialEvaluation) return {};
    if (initialEvaluation.correct) {
      return Object.fromEntries(item.pairs.map((p, idx) => [idx, p.right]));
    }
    if (initialEvaluation.details?.length === item.pairs.length) {
      return Object.fromEntries(
        initialEvaluation.details
          .map((d, idx) => (d.userValue ? [idx, d.userValue] : null))
          .filter((entry): entry is [number, string] => entry !== null),
      );
    }
    return {};
  });

  const pairRight = (rightText: string) => {
    if (locked || activeLeft === null) return;
    const next: Record<number, string> = {};
    for (const [k, v] of Object.entries(matches)) {
      if (v !== rightText) next[Number(k)] = v;
    }
    next[activeLeft] = rightText;
    setMatches(next);

    if (item.pairs.length > 0 && Object.keys(next).length === item.pairs.length) {
      setActiveLeft(null);
      const correct = item.pairs.every((p, idx) => next[idx] === p.right);
      const details: AnswerDetailRow[] = item.pairs.map((p, idx) => ({
        label: p.left,
        userValue: next[idx],
        correctValue: p.right,
        wrong: next[idx] !== p.right,
      }));
      onSubmit({
        correct,
        userSummary: item.pairs.map((p, idx) => `${p.left}: ${next[idx]}`).join("; "),
        correctSummary: item.pairs.map((p) => `${p.left}: ${p.right}`).join("; "),
        details,
      });
      return;
    }

    const nextUnmatched = item.pairs.findIndex((_, idx) => !next[idx]);
    setActiveLeft(nextUnmatched >= 0 ? nextUnmatched : null);
  };

  return (
    <div className="space-y-4">
      <PlanRichText text={item.prompt} className="text-base font-medium leading-snug text-foreground" />
      <p className="text-xs text-muted-foreground">Select an item on the left, then click its match on the right.</p>
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="space-y-2">
          {item.pairs.map((pair, idx) => {
            const paired = matches[idx];
            const color = locked && isCorrect
              ? "border-emerald-500/60 bg-emerald-500/12 text-emerald-700 dark:text-emerald-300"
              : paired
                ? PAIR_COLORS[idx % PAIR_COLORS.length]
                : "";
            return (
              <button
                key={pair.left}
                type="button"
                disabled={locked}
                onClick={() => setActiveLeft(idx)}
                className={cn(
                  "flex w-full cursor-pointer items-center justify-between gap-2 rounded-xl border px-3.5 py-2.5 text-left text-sm transition-colors disabled:cursor-default",
                  activeLeft === idx && !locked && "border-primary ring-2 ring-primary/50",
                  color || "border-border bg-background hover:bg-accent/50",
                )}
              >
                <span className="font-medium">
                  <PlanInlineText text={pair.left} />
                </span>
                {paired && <span className="text-[11px] font-semibold">#{idx + 1}</span>}
              </button>
            );
          })}
        </div>
        <div className="space-y-2">
          {rightChoices.map((rightText) => {
            const matchedLeftEntry = Object.entries(matches).find(([, v]) => v === rightText);
            const leftIdx = matchedLeftEntry ? Number(matchedLeftEntry[0]) : -1;
            const color = locked && isCorrect
              ? "border-emerald-500/60 bg-emerald-500/12 text-emerald-700 dark:text-emerald-300"
              : leftIdx >= 0
                ? PAIR_COLORS[leftIdx % PAIR_COLORS.length]
                : "";
            return (
              <button
                key={rightText}
                type="button"
                disabled={locked}
                onClick={() => pairRight(rightText)}
                className={cn(
                  "flex w-full cursor-pointer items-center justify-between gap-2 rounded-xl border px-3.5 py-2.5 text-left text-sm transition-colors disabled:cursor-default",
                  color || "border-border bg-background hover:border-primary/50 hover:bg-accent/50",
                )}
              >
                <span>
                  <PlanInlineText text={rightText} />
                </span>
                {leftIdx >= 0 && <span className="text-[11px] font-semibold">#{leftIdx + 1}</span>}
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}

function OrderingBody({
  item,
  locked,
  initialEvaluation,
  submitRef,
  onCanSubmitChange,
  onSubmit,
}: {
  item: OrderingActivity;
  locked: boolean;
  initialEvaluation: ActivityEvaluation | null;
  submitRef?: MutableRefObject<(() => void) | null>;
  onCanSubmitChange?: (canSubmit: boolean) => void;
  onSubmit: (r: ActivityEvaluation) => void;
}) {
  const initialOrder = useMemo(() => {
    if (initialEvaluation?.correct) return [...item.correctOrder];
    if (initialEvaluation?.details?.length === item.correctOrder.length) {
      const restored = initialEvaluation.details.map((d) => d.userValue).filter((v): v is string => Boolean(v));
      if (restored.length === item.correctOrder.length) return restored;
    }
    const shuffled = stableShuffle(item.items, `${item.id}-order`);
    if (shuffled.length > 1 && shuffled.every((v, i) => v === item.correctOrder[i])) {
      return [shuffled[1], shuffled[0], ...shuffled.slice(2)];
    }
    return shuffled;
  }, [initialEvaluation, item.id, item.items, item.correctOrder]);
  const [order, setOrder] = useState<string[]>(initialOrder);

  const move = (idx: number, delta: -1 | 1) => {
    if (locked) return;
    const nextIdx = idx + delta;
    if (nextIdx < 0 || nextIdx >= order.length) return;
    const copy = [...order];
    [copy[idx], copy[nextIdx]] = [copy[nextIdx], copy[idx]];
    setOrder(copy);
  };

  const handleCheck = () => {
    if (locked) return;
    const correct = order.every((v, i) => v === item.correctOrder[i]);
    const details: AnswerDetailRow[] = item.correctOrder.map((step, i) => ({
      label: `Step ${i + 1}`,
      userValue: order[i],
      correctValue: step,
      wrong: order[i] !== step,
    }));
    onSubmit({
      correct,
      userSummary: order.join(" → "),
      correctSummary: item.correctOrder.join(" → "),
      details,
    });
  };

  const checkRef = useRef(handleCheck);
  useEffect(() => {
    checkRef.current = handleCheck;
  });

  useEffect(() => {
    if (submitRef) {
      submitRef.current = locked ? null : () => checkRef.current();
    }
    onCanSubmitChange?.(!locked);
  }, [locked, submitRef, onCanSubmitChange]);

  return (
    <div className="space-y-4">
      <PlanRichText text={item.prompt} className="text-base font-medium leading-snug text-foreground" />
      <div className="space-y-2">
        {order.map((step, idx) => {
          const isRightPos = locked && step === item.correctOrder[idx];
          return (
            <div
              key={step}
              className={cn(
                "flex items-center gap-3 rounded-xl border px-3.5 py-2.5 text-sm",
                !locked && "border-border bg-background",
                locked && isRightPos && "border-emerald-500/60 bg-emerald-500/10",
                locked && !isRightPos && "border-rose-500/60 bg-rose-500/10",
              )}
            >
              <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-secondary text-xs font-semibold text-secondary-foreground">
                {idx + 1}
              </span>
              <span className="flex-1">
                <PlanInlineText text={step} />
              </span>
              {!locked && (
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    disabled={idx === 0}
                    onClick={() => move(idx, -1)}
                    aria-label={`Move "${step}" up`}
                    className="cursor-pointer rounded-lg border border-border p-1 text-muted-foreground hover:bg-accent hover:text-foreground disabled:cursor-not-allowed disabled:opacity-35"
                  >
                    <ArrowUp className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    disabled={idx === order.length - 1}
                    onClick={() => move(idx, 1)}
                    aria-label={`Move "${step}" down`}
                    className="cursor-pointer rounded-lg border border-border p-1 text-muted-foreground hover:bg-accent hover:text-foreground disabled:cursor-not-allowed disabled:opacity-35"
                  >
                    <ArrowDown className="h-3.5 w-3.5" />
                  </button>
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

function ClassifyBody({
  item,
  locked,
  initialEvaluation,
  onSubmit,
}: {
  item: ClassifyActivity;
  locked: boolean;
  initialEvaluation: ActivityEvaluation | null;
  onSubmit: (r: ActivityEvaluation) => void;
}) {
  const [assignments, setAssignments] = useState<Record<number, number>>(() => {
    if (!initialEvaluation) return {};
    if (initialEvaluation.correct) {
      return Object.fromEntries(item.items.map((entry, idx) => [idx, entry.categoryIndex]));
    }
    if (initialEvaluation.details?.length === item.items.length) {
      const restored: Record<number, number> = {};
      initialEvaluation.details.forEach((d, idx) => {
        if (!d.userValue) return;
        const catIdx = item.categories.indexOf(d.userValue);
        if (catIdx >= 0) restored[idx] = catIdx;
      });
      return restored;
    }
    return {};
  });

  const pickCategory = (idx: number, catIdx: number) => {
    if (locked) return;
    const next = { ...assignments, [idx]: catIdx };
    setAssignments(next);
    if (item.items.length > 0 && Object.keys(next).length === item.items.length) {
      const correct = item.items.every((entry, i) => next[i] === entry.categoryIndex);
      const details: AnswerDetailRow[] = item.items.map((entry, i) => ({
        label: entry.label,
        userValue: item.categories[next[i]],
        correctValue: item.categories[entry.categoryIndex],
        wrong: next[i] !== entry.categoryIndex,
      }));
      onSubmit({
        correct,
        userSummary: item.items.map((e, i) => `${e.label}: ${item.categories[next[i]]}`).join("; "),
        correctSummary: item.items.map((e) => `${e.label}: ${item.categories[e.categoryIndex]}`).join("; "),
        details,
      });
    }
  };

  return (
    <div className="space-y-4">
      <PlanRichText text={item.prompt} className="text-base font-medium leading-snug text-foreground" />
      <div className="space-y-2.5">
        {item.items.map((entry, idx) => {
          const pickedCat = assignments[idx];
          const isRight = locked && pickedCat === entry.categoryIndex;
          return (
            <div
              key={entry.label}
              className={cn(
                "flex flex-wrap items-center justify-between gap-3 rounded-xl border px-4 py-3 text-sm",
                !locked && "border-border bg-background",
                locked && isRight && "border-emerald-500/60 bg-emerald-500/10",
                locked && !isRight && "border-rose-500/60 bg-rose-500/10",
              )}
            >
              <span className="font-medium text-foreground">
                <PlanInlineText text={entry.label} />
              </span>
              <div className="flex flex-wrap gap-1.5">
                {item.categories.map((cat, catIdx) => {
                  const active = pickedCat === catIdx;
                  return (
                    <button
                      key={cat}
                      type="button"
                      disabled={locked}
                      onClick={() => pickCategory(idx, catIdx)}
                      className={cn(
                        "inline-flex cursor-pointer items-center gap-1 rounded-full border px-3 py-1 text-xs font-medium transition-colors disabled:cursor-default",
                        active
                          ? "border-primary bg-primary text-primary-foreground"
                          : "border-border bg-card text-muted-foreground hover:border-primary/50 hover:text-foreground",
                      )}
                    >
                      {active && <Check className="h-3 w-3" />}
                      <PlanInlineText text={cat} />
                    </button>
                  );
                })}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

function SpotErrorBody({
  item,
  locked,
  initialEvaluation,
  onSubmit,
}: {
  item: SpotErrorActivity;
  locked: boolean;
  initialEvaluation: ActivityEvaluation | null;
  onSubmit: (r: ActivityEvaluation) => void;
}) {
  const hasReasons = Boolean(item.reasons && item.reasons.length >= 2 && item.correctReasonIndex !== undefined);
  const [selectedStep, setSelectedStep] = useState<number | null>(() => {
    if (!initialEvaluation) return null;
    if (initialEvaluation.correct) return item.errorIndex;
    const stepDetail = initialEvaluation.details?.[0]?.userValue;
    if (stepDetail) {
      const match = stepDetail.match(/^Step (\d+):/);
      if (match) {
        const idx = Number(match[1]) - 1;
        if (idx >= 0 && idx < item.steps.length) return idx;
      }
    }
    return null;
  });
  const [selectedReason, setSelectedReason] = useState<number | null>(() => {
    if (!initialEvaluation || !hasReasons || !item.reasons) return null;
    if (initialEvaluation.correct && item.correctReasonIndex !== undefined) return item.correctReasonIndex;
    const reasonDetail = initialEvaluation.details?.[1]?.userValue;
    if (reasonDetail) {
      const idx = item.reasons.indexOf(reasonDetail);
      if (idx >= 0) return idx;
    }
    return null;
  });

  const grade = (stepIdx: number, reasonIdx: number | null) => {
    if (locked) return;
    const stepRight = stepIdx === item.errorIndex;
    const expectedStepText = `Step ${item.errorIndex + 1}: ${item.steps[item.errorIndex]}`;
    const userStepText = `Step ${stepIdx + 1}: ${item.steps[stepIdx]}`;

    if (!hasReasons || !item.reasons || item.correctReasonIndex === undefined) {
      onSubmit({
        correct: stepRight,
        userSummary: userStepText,
        correctSummary: expectedStepText,
      });
      return;
    }

    const rIdx = reasonIdx ?? -1;
    const reasonRight = rIdx === item.correctReasonIndex;
    const correctReason = item.reasons[item.correctReasonIndex];
    const userReason = item.reasons[rIdx] ?? "";
    const details: AnswerDetailRow[] = [
      {
        label: "Flawed step",
        userValue: userStepText,
        correctValue: expectedStepText,
        wrong: !stepRight,
      },
      {
        label: "Why it fails",
        userValue: userReason,
        correctValue: correctReason,
        wrong: !reasonRight,
      },
    ];
    onSubmit({
      correct: stepRight && reasonRight,
      userSummary: `${userStepText} (${userReason})`,
      correctSummary: `${expectedStepText} (${correctReason})`,
      details,
    });
  };

  return (
    <div className="space-y-4">
      <PlanRichText text={item.prompt} className="text-base font-medium leading-snug text-foreground" />
      <p className="text-xs text-muted-foreground">
        {hasReasons
          ? "Click the flawed step, then choose why it fails."
          : "Click the single step that contains the error."}
      </p>
      <div className="space-y-2">
        {item.steps.map((step, idx) => {
          const isPicked = selectedStep === idx;
          const isFlawed = idx === item.errorIndex;
          return (
            <button
              key={idx}
              type="button"
              disabled={locked}
              onClick={() => {
                if (locked) return;
                setSelectedStep(idx);
                if (!hasReasons) {
                  grade(idx, null);
                }
              }}
              className={cn(
                "flex w-full cursor-pointer items-start gap-3 rounded-xl border px-4 py-3 text-left text-sm transition-colors disabled:cursor-default",
                !locked && !isPicked && "border-border bg-background hover:border-primary/50 hover:bg-accent/50",
                !locked && isPicked && "border-primary bg-primary/8 ring-2 ring-primary/30",
                locked && isFlawed && "border-emerald-500/60 bg-emerald-500/12 font-medium text-emerald-800 dark:text-emerald-200",
                locked && isPicked && !isFlawed && "border-rose-500/60 bg-rose-500/10",
                locked && !isPicked && !isFlawed && "border-border/60 opacity-60",
              )}
            >
              <span
                className={cn(
                  "mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full border text-xs font-semibold",
                  locked && isFlawed
                    ? "border-emerald-500 bg-emerald-500 text-white"
                    : !locked && isPicked
                      ? "border-primary bg-primary text-primary-foreground"
                      : "border-border",
                )}
              >
                {idx + 1}
              </span>
              <span className="flex-1 leading-snug">
                <PlanInlineText text={step} />
              </span>
            </button>
          );
        })}
      </div>

      {hasReasons && item.reasons && selectedStep !== null && (
        <div className="space-y-2 border-t border-border/70 pt-3">
          <p className="text-xs font-semibold text-foreground">
            Why is Step {selectedStep + 1} flawed?
          </p>
          <div className="grid gap-2">
            {item.reasons.map((reason, rIdx) => {
              const isPickedReason = selectedReason === rIdx;
              const isRightReason = rIdx === item.correctReasonIndex;
              return (
                <button
                  key={rIdx}
                  type="button"
                  disabled={locked}
                  onClick={() => {
                    if (locked) return;
                    setSelectedReason(rIdx);
                    grade(selectedStep, rIdx);
                  }}
                  className={cn(
                    "flex cursor-pointer items-center gap-2.5 rounded-xl border px-3.5 py-2.5 text-left text-xs transition-colors disabled:cursor-default",
                    !locked && "border-border bg-background hover:border-primary/50 hover:bg-accent/50",
                    locked && isRightReason && "border-emerald-500/60 bg-emerald-500/12 font-medium text-emerald-800 dark:text-emerald-200",
                    locked && isPickedReason && !isRightReason && "border-rose-500/60 bg-rose-500/10",
                    locked && !isPickedReason && !isRightReason && "border-border/60 opacity-60",
                  )}
                >
                  <span className="flex-1">
                    <PlanInlineText text={reason} />
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}

function isBlankTableCell(cell: string | TableFillBlankCell): cell is TableFillBlankCell {
  return typeof cell !== "string";
}

function TableFillBody({
  item,
  locked,
  initialEvaluation,
  onSubmit,
}: {
  item: TableFillActivity;
  locked: boolean;
  initialEvaluation: ActivityEvaluation | null;
  onSubmit: (r: ActivityEvaluation) => void;
}) {
  const blanks = useMemo(() => {
    const out: Array<{ key: string; rowIdx: number; colIdx: number; cell: TableFillBlankCell; label: string }> = [];
    item.rows.forEach((row, rowIdx) => {
      const rowName = typeof row[0] === "string" && row[0].trim() ? row[0].trim() : `Row ${rowIdx + 1}`;
      row.forEach((cell, colIdx) => {
        if (isBlankTableCell(cell)) {
          const colName = item.headers[colIdx] ?? `Column ${colIdx + 1}`;
          out.push({ key: `${rowIdx}-${colIdx}`, rowIdx, colIdx, cell, label: `${rowName} · ${colName}` });
        }
      });
    });
    return out;
  }, [item.headers, item.rows]);

  const [picks, setPicks] = useState<Record<string, number>>(() => {
    if (!initialEvaluation) return {};
    if (initialEvaluation.correct) {
      return Object.fromEntries(blanks.map((b) => [b.key, b.cell.correctIndex]));
    }
    if (initialEvaluation.details?.length === blanks.length) {
      const restored: Record<string, number> = {};
      blanks.forEach((b, idx) => {
        const val = initialEvaluation.details?.[idx]?.userValue;
        if (!val) return;
        const optIdx = b.cell.options.indexOf(val);
        if (optIdx >= 0) restored[b.key] = optIdx;
      });
      return restored;
    }
    return {};
  });

  const pickCell = (key: string, optIdx: number) => {
    if (locked) return;
    const next = { ...picks, [key]: optIdx };
    setPicks(next);
    if (blanks.length > 0 && blanks.every((b) => next[b.key] !== undefined)) {
      const details: AnswerDetailRow[] = blanks.map((b) => {
        const userChoice = b.cell.options[next[b.key]] ?? "";
        const correctChoice = b.cell.options[b.cell.correctIndex] ?? "";
        return {
          label: b.label,
          userValue: userChoice,
          correctValue: correctChoice,
          wrong: next[b.key] !== b.cell.correctIndex,
        };
      });
      const correct = details.every((d) => !d.wrong);
      onSubmit({
        correct,
        userSummary: details.map((d) => `${d.label}: ${d.userValue}`).join("; "),
        correctSummary: details.map((d) => `${d.label}: ${d.correctValue}`).join("; "),
        details,
      });
    }
  };

  return (
    <div className="space-y-4">
      <PlanRichText text={item.prompt} className="text-base font-medium leading-snug text-foreground" />
      <div className="overflow-x-auto rounded-xl border border-border">
        <table className="w-full border-collapse text-left text-xs">
          <thead>
            <tr className="border-b border-border bg-muted/45">
              {item.headers.map((header, idx) => (
                <th key={idx} className="px-3 py-2.5 font-semibold text-foreground">
                  <PlanInlineText text={header} />
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-border/70">
            {item.rows.map((row, rowIdx) => (
              <tr key={rowIdx} className="bg-background/60">
                {row.map((cell, colIdx) => {
                  if (!isBlankTableCell(cell)) {
                    return (
                      <td key={colIdx} className="px-3 py-2.5 align-top font-medium text-foreground">
                        <PlanInlineText text={cell} />
                      </td>
                    );
                  }
                  const key = `${rowIdx}-${colIdx}`;
                  const chosen = picks[key];
                  const isRightCell = locked && chosen === cell.correctIndex;
                  return (
                    <td
                      key={colIdx}
                      className={cn(
                        "px-3 py-2 align-top",
                        locked && isRightCell && "bg-emerald-500/10",
                        locked && !isRightCell && "bg-rose-500/10",
                      )}
                    >
                      <div className="flex flex-wrap gap-1.5">
                        {cell.options.map((opt, optIdx) => {
                          const active = chosen === optIdx;
                          const isRightOpt = locked && optIdx === cell.correctIndex;
                          return (
                            <button
                              key={optIdx}
                              type="button"
                              disabled={locked}
                              onClick={() => pickCell(key, optIdx)}
                              className={cn(
                                "inline-flex cursor-pointer items-center gap-1 rounded-lg border px-2.5 py-1 text-xs font-medium transition-colors disabled:cursor-default",
                                !locked && active && "border-primary bg-primary text-primary-foreground",
                                !locked && !active && "border-border bg-card text-foreground hover:border-primary/50 hover:bg-accent/50",
                                locked && isRightOpt && "border-emerald-500/60 bg-emerald-500/15 text-emerald-800 dark:text-emerald-200",
                                locked && active && !isRightOpt && "border-rose-500/60 bg-rose-500/15 text-rose-800 dark:text-rose-200",
                                locked && !active && !isRightOpt && "border-border/50 opacity-50",
                              )}
                            >
                              {active && <Check className="h-3 w-3 shrink-0" />}
                              <PlanInlineText text={opt} />
                            </button>
                          );
                        })}
                      </div>
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

/** Model-authored custom interactive quiz widget inside a sandboxed WidgetFrame, with runtime error escape. */
function InteractiveWidgetBody({
  item,
  locked,
  onSubmit,
}: {
  item: InteractiveWidgetActivity;
  locked: boolean;
  onSubmit: (r: ActivityEvaluation) => void;
}) {
  const [widgetError, setWidgetError] = useState<string | null>(null);

  const revealSolution = () => {
    if (locked) return;
    onSubmit({
      correct: false,
      userSummary: widgetError ? "Widget encountered a runtime error" : "Revealed solution",
      correctSummary: item.expectedSummary,
    });
  };

  return (
    <div className="space-y-3">
      <PlanRichText text={item.prompt} className="text-base font-medium leading-snug text-foreground" />
      <div className="h-[min(60vh,520px)] min-h-[360px] w-full overflow-hidden rounded-xl border border-border bg-background">
        <WidgetFrame
          id={`plan-quiz-widget-${item.id}`}
          html={item.html}
          onError={(_id, message) => setWidgetError(message)}
          onSend={(_id, rawText) => {
            if (locked) return;
            const trimmed = rawText.trim();
            if (!trimmed) return;
            let parsed: Record<string, unknown> | null = null;
            try {
              const maybe = JSON.parse(trimmed) as unknown;
              if (maybe && typeof maybe === "object") parsed = maybe as Record<string, unknown>;
            } catch {
              // Allow plain-text fallback like "correct: ..." or "wrong: ...".
            }
            const correct = parsed
              ? Boolean(parsed.correct)
              : /^correct\b/i.test(trimmed);
            const userSummary =
              parsed && typeof parsed.userSummary === "string" && parsed.userSummary.trim()
                ? parsed.userSummary.trim()
                : parsed && typeof parsed.summary === "string" && parsed.summary.trim()
                  ? parsed.summary.trim()
                  : trimmed.slice(0, 240);
            const correctSummary =
              parsed && typeof parsed.expectedSummary === "string" && parsed.expectedSummary.trim()
                ? parsed.expectedSummary.trim()
                : item.expectedSummary;
            onSubmit({ correct, userSummary, correctSummary });
          }}
        />
      </div>
      {!locked && (
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
          {widgetError ? (
            <span role="alert" className="text-amber-600 dark:text-amber-400">
              Interactive challenge hit a display issue.
            </span>
          ) : (
            <span className="text-muted-foreground">Complete the interactive challenge above to submit.</span>
          )}
          <button
            type="button"
            onClick={revealSolution}
            className="cursor-pointer rounded-full border border-border px-3 py-1 text-xs font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
          >
            {widgetError ? "Reveal solution & continue" : "Skip / reveal solution"}
          </button>
        </div>
      )}
    </div>
  );
}
