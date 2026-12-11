/**
 * How long before the voice ends a waiting keep_teaching (or show_part) call is answered, learnt from the model.
 *
 * The answer lets the model write its next words while the last ones still play. A fixed 4 s lead was shorter than
 * Haiku's reply time: in the p12h eval its first words came 4.9 s, 7.8 s, 8.6 s and 30.1 s after the answer, leaving
 * silences of 0.9 s, 3.9 s, 4.6 s and 26.2 s. So the lead follows the model's recent reply times: their median plus a
 * margin, never below the old 4 s and never above 15 s. Answering early is safe: board changes made meanwhile still
 * wait for the voice to reach them, and the new words queue behind the speech.
 */
export const MIN_KEEP_TEACHING_LEAD_S = 4;
export const MAX_KEEP_TEACHING_LEAD_S = 15;
/** Enough reply times to follow a model that slows down, few enough that one stall is outvoted by the median. */
const KEPT_REPLY_TIMES = 5;
/** Covers the first words' speech synthesis (1 to 3.6 s per chunk in the p8l eval) on top of the model's time. */
const MARGIN_S = 1;

/** The latest reply times in seconds, with this one added; a time that is not a finite, non-negative number is ignored. */
export function addReplyTime(recent: readonly number[], seconds: number): number[] {
  if (!Number.isFinite(seconds) || seconds < 0) return [...recent];
  return [...recent, seconds].slice(-KEPT_REPLY_TIMES);
}

/** The lead in seconds for the next answer, from the model's recent reply times (none yet: the minimum). */
export function pickKeepTeachingLead(recent: readonly number[]): number {
  if (!recent.length) return MIN_KEEP_TEACHING_LEAD_S;
  const sorted = [...recent].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  const median = sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
  return Math.min(MAX_KEEP_TEACHING_LEAD_S, Math.max(MIN_KEEP_TEACHING_LEAD_S, median + MARGIN_S));
}
