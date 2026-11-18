/**
 * Tracks which word is currently spoken for ReadAlongText.
 *
 * Ported from Synapse (`readAlong.ts`): uses voiced audio spans when available
 * so the highlight pauses naturally during inter-sentence silence.
 */

export interface ReadAlong {
  words: string[];
  pieceStart: number[];
}

export const DEFAULT_SECONDS_PER_CHAR = 0.068;
export const DEFAULT_VOICED_SECONDS_PER_CHAR = 0.038;

const splitWords = (text: string) => text.split(/\s+/).filter(Boolean);

export function readAlongOf(pieces: readonly string[]): ReadAlong {
  const words: string[] = [];
  const pieceStart: number[] = [];
  for (const piece of pieces) {
    pieceStart.push(words.length);
    words.push(...splitWords(piece));
  }
  return { words, pieceStart };
}

export function spokenWordIndex(
  along: ReadAlong,
  piece: number,
  elapsed: number,
  duration: number | null,
  secondsPerChar = DEFAULT_SECONDS_PER_CHAR,
  through = piece,
): number {
  if (along.words.length === 0 || piece < 0) return -1;
  const at = Math.min(piece, along.pieceStart.length - 1);
  const last = Math.min(Math.max(through, at), along.pieceStart.length - 1);
  const first = along.pieceStart[at];
  const end = last + 1 < along.pieceStart.length ? along.pieceStart[last + 1] : along.words.length;
  if (end <= first) return first - 1;

  const weights = along.words.slice(first, end).map((word) => word.length + 1);
  const total = weights.reduce((sum, weight) => sum + weight, 0);
  const length = duration && duration > 0 ? duration : total * secondsPerChar;
  const reached = (Math.max(0, elapsed) / length) * total;
  let passed = 0;
  for (let index = 0; index < weights.length; index++) {
    passed += weights[index];
    if (reached < passed) return first + index;
  }
  return end - 1;
}

export type VoicedSpans = Array<[number, number]>;

const FRAME_SECONDS = 0.02;
const VOICED_LEVEL = 0.02;

/** Records [start, end] speech spans on the audio clock for one PCM chunk. */
export function addVoicedSpans(
  spans: VoicedSpans,
  samples: Float32Array,
  sampleRate: number,
  startAt: number,
): void {
  const frame = Math.max(1, Math.round(sampleRate * FRAME_SECONDS));
  for (let offset = 0; offset < samples.length; offset += frame) {
    const end = Math.min(samples.length, offset + frame);
    let sum = 0;
    for (let i = offset; i < end; i++) sum += samples[i] * samples[i];
    if (Math.sqrt(sum / (end - offset)) <= VOICED_LEVEL) continue;
    const from = startAt + offset / sampleRate;
    const to = startAt + end / sampleRate;
    const last = spans[spans.length - 1];
    if (last && from - last[1] < 1e-6) last[1] = to;
    else spans.push([from, to]);
  }
}

export function voicedSecondsUntil(spans: VoicedSpans, until: number): number {
  let total = 0;
  for (const [from, to] of spans) {
    if (from >= until) break;
    total += Math.min(to, until) - from;
  }
  return total;
}
