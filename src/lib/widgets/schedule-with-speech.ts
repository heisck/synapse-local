/**
 * Holds box controls until the voice reaches them (decision 14). A control remembers how much of the reply was
 * written when the model called it; it runs once the audio for that much of the reply has played. Times are the
 * audio queue's clock. Controls run in the order they were called.
 */
/**
 * Cues to one box held at the same point of the speech run at least this far apart, so a scene cued with no words
 * before it is still seen (2026-12-09: Sonnet cued four compiler stages back to back and they flashed by as one).
 */
export const SAME_POINT_CUE_GAP_S = 2.5;

export class SpeechTimedControls {
  private held: Array<{ at: number; run: () => void; box?: string; lead?: number }> = [];
  private lastRun = new Map<string, { at: number; ranAt: number }>();
  private spoken: Array<{ upTo: number; endsAt: number }> = [];
  private silent = false;

  /** `at` is the reply length (spoken characters) when the control was called; 0 runs it at once, as does any control once the voice is lost. */
  /** `box` names the box the control drives, so cues to it at one speech point are spread out. */
  /** `lead` runs it that many seconds before its chunk has played, so the model writes on while the voice ends (chunk 33). */
  hold(at: number, run: () => void, now: number, box?: string, lead?: number): void {
    if (this.silent) return runSafely(run);
    this.held.push({ at, run, ...(box ? { box } : {}), ...(lead ? { lead } : {}) });
    this.tick(now);
  }

  /** A speech chunk reaching `upTo` characters into the reply will have finished playing at `endsAt`. */
  chunkScheduled(upTo: number, endsAt: number, now: number): void {
    this.spoken.push({ upTo, endsAt });
    this.tick(now);
  }

  tick(now: number): void {
    while (this.held.length) {
      const next = this.held[0]!;
      const reaching = next.at <= 0 ? { endsAt: -Infinity } : this.spoken.find((chunk) => chunk.upTo >= next.at);
      if (!reaching || reaching.endsAt - (next.lead ?? 0) > now) return;
      const last = next.box ? this.lastRun.get(next.box) : undefined;
      if (last && last.at === next.at && now < last.ranAt + SAME_POINT_CUE_GAP_S) return;
      this.held.shift();
      if (next.box) this.lastRun.set(next.box, { at: next.at, ranAt: now });
      runSafely(next.run);
    }
  }

  /** The voice failed mid-turn: what is held runs now, and so does every later control, since no audio will reach it. */
  voiceLost(): void {
    this.silent = true;
    this.flush();
  }

  /**
   * The voice finished: the cues it reached still run spaced out (a turn that ends on three silent scene cues shows
   * each), for at most `maxWaitMs`; then the rest flush. It flushes at once when `stale` says the turn was stopped or
   * replaced (its cues must not land in the next turn), or when no spoken chunk reaches the next cue (nothing will).
   */
  async drain(now: () => number, maxWaitMs = 15_000, stepMs = 200, stale?: () => boolean): Promise<void> {
    const until = Date.now() + maxWaitMs;
    this.tick(now());
    const reachable = () => {
      const at = this.held[0]!.at;
      return at <= 0 || this.spoken.some((chunk) => chunk.upTo >= at);
    };
    while (this.held.length && !this.silent && Date.now() < until && !stale?.() && reachable()) {
      await new Promise((resolve) => setTimeout(resolve, stepMs));
      this.tick(now());
    }
    this.flush();
  }

  /** The turn ended, stopped or lost its voice: everything still held runs now, so the screen matches what the model did. */
  flush(): void {
    const held = this.held;
    this.held = [];
    held.forEach((control) => runSafely(control.run));
  }

  get pending(): number {
    return this.held.length;
  }
}

function runSafely(run: () => void) {
  try {
    run();
  } catch (error) {
    console.error("[WidgetControl] control failed", error);
  }
}
