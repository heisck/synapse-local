/**
 * Holds box controls until the voice reaches them (decision 14). A control remembers how much of the reply was
 * written when the model called it; it runs once the audio for that much of the reply has played. Times are the
 * audio queue's clock. Controls run in the order they were called.
 */
export class SpeechTimedControls {
  private held: Array<{ at: number; run: () => void }> = [];
  private spoken: Array<{ upTo: number; endsAt: number }> = [];
  private silent = false;

  /** `at` is the reply length (spoken characters) when the control was called; 0 runs it at once, as does any control once the voice is lost. */
  hold(at: number, run: () => void, now: number): void {
    if (this.silent) return runSafely(run);
    this.held.push({ at, run });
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
      if (!reaching || reaching.endsAt > now) return;
      this.held.shift();
      runSafely(next.run);
    }
  }

  /** The voice failed mid-turn: what is held runs now, and so does every later control, since no audio will reach it. */
  voiceLost(): void {
    this.silent = true;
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
