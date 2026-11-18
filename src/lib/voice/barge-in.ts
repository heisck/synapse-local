/**
 * When talking over the assistant counts as interrupting it (barge-in).
 *
 * Ported from Synapse (`bargeIn.ts`): echo cancellation leaves small blips of
 * the assistant's own voice, so a barge-in requires confident speech held across
 * `holdMs` instead of firing on a single VAD frame.
 */

export interface BargeInOptions {
  /** Speech probability that counts as someone talking over the assistant. */
  threshold: number;
  /** Below this, the run of speech is over and has to start again. */
  releaseBelow: number;
  /** How long confident speech must be held, in milliseconds. */
  holdMs: number;
}

export const BARGE_IN: BargeInOptions = { threshold: 0.7, releaseBelow: 0.3, holdMs: 300 };

export interface BargeInDetector {
  /** Returns true once per held speech run while `listening` is true. */
  frame(probability: number, now: number, listening: boolean): boolean;
}

export function createBargeInDetector(options: BargeInOptions = BARGE_IN): BargeInDetector {
  let since: number | null = null;
  let fired = false;
  const reset = () => {
    since = null;
    fired = false;
  };
  return {
    frame(probability, now, listening) {
      if (!listening) {
        reset();
        return false;
      }
      if (probability < options.releaseBelow) {
        reset();
        return false;
      }
      if (probability < options.threshold) return false;
      since ??= now;
      if (!fired && now - since >= options.holdMs) {
        fired = true;
        return true;
      }
      return false;
    },
  };
}
