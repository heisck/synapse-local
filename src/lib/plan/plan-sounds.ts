import type { CelebrationTier } from "./plan-types";

let sharedAudioCtx: AudioContext | null = null;

function getAudioContext(): AudioContext | null {
  if (typeof window === "undefined") return null;
  const Ctor =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctor) return null;
  try {
    if (!sharedAudioCtx) {
      sharedAudioCtx = new Ctor();
    }
    if (sharedAudioCtx.state === "suspended") {
      void sharedAudioCtx.resume().catch(() => undefined);
    }
    return sharedAudioCtx;
  } catch {
    return null;
  }
}

function playTone(
  ctx: AudioContext,
  opts: { freq: number; endFreq?: number; startOffset: number; duration: number; gain: number; type?: OscillatorType },
): void {
  const now = ctx.currentTime + opts.startOffset;
  const osc = ctx.createOscillator();
  const amp = ctx.createGain();
  osc.type = opts.type ?? "sine";
  osc.frequency.setValueAtTime(opts.freq, now);
  if (opts.endFreq) {
    osc.frequency.exponentialRampToValueAtTime(opts.endFreq, now + opts.duration);
  }
  amp.gain.setValueAtTime(0.0001, now);
  amp.gain.linearRampToValueAtTime(opts.gain, now + 0.012);
  amp.gain.exponentialRampToValueAtTime(0.0001, now + opts.duration);

  osc.connect(amp);
  amp.connect(ctx.destination);
  osc.start(now);
  osc.stop(now + opts.duration + 0.02);
}

/** Soft, warm tactile click when advancing through tutorial steps, illustrations, or animation scenes. */
export function playStepTap(): void {
  const ctx = getAudioContext();
  if (!ctx) return;
  playTone(ctx, { freq: 520, endFreq: 660, startOffset: 0, duration: 0.075, gain: 0.08, type: "triangle" });
}

/** Bright, uplifting two-note marimba chime when the learner answers a practice or exam question right. */
export function playAnswerCorrect(): void {
  const ctx = getAudioContext();
  if (!ctx) return;
  playTone(ctx, { freq: 587.33, startOffset: 0, duration: 0.16, gain: 0.11, type: "triangle" }); // D5
  playTone(ctx, { freq: 880.0, startOffset: 0.08, duration: 0.28, gain: 0.13, type: "sine" }); // A5
  playTone(ctx, { freq: 1174.66, startOffset: 0.15, duration: 0.26, gain: 0.07, type: "sine" }); // D6 shimmer
}

/** Gentle, muted low cadence when an answer is wrong — informative without ever feeling harsh. */
export function playAnswerWrong(): void {
  const ctx = getAudioContext();
  if (!ctx) return;
  playTone(ctx, { freq: 246.94, endFreq: 220, startOffset: 0, duration: 0.16, gain: 0.09, type: "triangle" }); // B3 -> A3
  playTone(ctx, { freq: 196.0, endFreq: 174.61, startOffset: 0.11, duration: 0.22, gain: 0.08, type: "sine" }); // G3 -> F3
}

/** Joyful harmonic arpeggio when a studio Lottie celebration screen opens. */
export function playCelebrationFanfare(tier: CelebrationTier): void {
  const ctx = getAudioContext();
  if (!ctx) return;
  const notes =
    tier === "milestone"
      ? [523.25, 659.25, 783.99, 1046.5, 1318.51] // C5 E5 G5 C6 E6
      : tier === "activity"
        ? [523.25, 659.25, 783.99, 1046.5] // C5 E5 G5 C6
        : [523.25, 659.25, 783.99]; // C5 E5 G5
  notes.forEach((freq, idx) => {
    playTone(ctx, {
      freq,
      startOffset: idx * 0.085,
      duration: idx === notes.length - 1 ? 0.55 : 0.24,
      gain: idx === notes.length - 1 ? 0.12 : 0.09,
      type: idx % 2 === 0 ? "triangle" : "sine",
    });
  });
}
