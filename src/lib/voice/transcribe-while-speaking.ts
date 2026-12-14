/**
 * Shows the learner's words while they are still talking (owner, 2026-12-12: "let the transcript show in real time …
 * if I see it typed something wrong I can say it again"). Each time LIVE_STEP_MS more speech has come in and no
 * request is out, the speech so far goes to the local recogniser and the answer is shown. Only the newest session's
 * answers count. The transcript of the whole utterance, made when the learner stops, still decides what is sent:
 * these previews are only shown.
 *
 * Each preview reads only the open stretch of speech. Once that stretch passes LIVE_SEGMENT_SECONDS, it is closed at
 * the learner's latest pause, its words are kept, and later previews read only what came after. The recogniser runs
 * one request at a time and cannot stop one midway, so the final transcript waits for the preview already running:
 * reading the whole turn (up to 30 s) cost about 2.5 s there; a stretch of about LIVE_MAX_SECONDS at most costs under 1.3 s
 * (Parakeet, 2026-12-12: 716 ms for 7.3 s of speech, 1221 ms for 14.4 s).
 */

/** New speech between two previews. The recogniser takes a few hundred ms for a few seconds of speech on a CPU. */
const LIVE_STEP_MS = 700;
/** An open stretch longer than this is closed at the next pause. */
const LIVE_SEGMENT_SECONDS = 8;
/** An open stretch is closed here even with no pause, so no preview reads more. */
const LIVE_MAX_SECONDS = 12;
/** A stretch is closed at a pause only this far in, so a pause right after the last close does not make a sliver. */
const LIVE_MIN_SEGMENT_SECONDS = 2;

export interface SpeechSoFar {
  /** A new stretch of speech starts: earlier speech and answers are dropped. */
  start(): void;
  /** One more frame of 16 kHz speech; `quiet` when the detector heard no speech in it. Ignored unless started. */
  frame(frame: Float32Array, quiet?: boolean): void;
  /** The speech ended and will be transcribed whole: answers still on their way are dropped, the words stay. */
  stop(): void;
  /** The speech was dropped (echo, too short, muted): as stop, and the words shown are cleared. */
  discard(): void;
  readonly active: boolean;
}

const joinWords = (a: string, b: string) => (a && b ? `${a} ${b}` : a || b);

export function transcribeWhileSpeaking({
  transcribe,
  onText,
  stepMs = LIVE_STEP_MS,
  segmentSeconds = LIVE_SEGMENT_SECONDS,
  maxSeconds = LIVE_MAX_SECONDS,
  sampleRate = 16_000,
}: {
  transcribe: (audio: Float32Array, signal: AbortSignal) => Promise<string>;
  onText: (text: string) => void;
  stepMs?: number;
  segmentSeconds?: number;
  maxSeconds?: number;
  sampleRate?: number;
}): SpeechSoFar {
  const step = Math.max(1, Math.round((sampleRate * stepMs) / 1000));
  const segment = Math.max(1, Math.round(sampleRate * segmentSeconds));
  const most = Math.max(segment, Math.round(sampleRate * maxSeconds));
  const least = Math.min(segment, Math.round(sampleRate * LIVE_MIN_SEGMENT_SECONDS));
  // Frames of the open stretch, each with the sample count since start at which it ends.
  let frames: { data: Float32Array; end: number }[] = [];
  let opened = 0; // where the open stretch starts
  let heard = 0; // samples since start
  let pauseAt = 0; // the end of the latest quiet frame in the open stretch; 0 for none
  let sentAt = 0;
  let kept = ""; // words of the closed stretches
  let session = 0;
  let active = false;
  let failed = false;
  let out: AbortController | null = null;

  const send = () => {
    const mine = session;
    const controller = new AbortController();
    out = controller;
    const open = heard - opened;
    // Close the stretch at its latest pause once it is long, or where it is now once it is too long.
    const closeAt = open >= most ? heard : open >= segment && pauseAt - opened >= least ? pauseAt : 0;
    const end = closeAt || heard;
    sentAt = heard;
    const parts = frames.filter((frame) => frame.end <= end);
    const audio = new Float32Array(parts.reduce((sum, frame) => sum + frame.data.length, 0));
    let at = 0;
    for (const frame of parts) { audio.set(frame.data, at); at += frame.data.length; }
    transcribe(audio, controller.signal)
      .then((text) => {
        if (mine !== session) return;
        if (closeAt) {
          kept = joinWords(kept, text);
          frames = frames.filter((frame) => frame.end > closeAt);
          opened = closeAt;
          if (pauseAt <= closeAt) pauseAt = 0;
          // The words past the close still show from the last preview until the next one answers.
        } else if (text) {
          onText(joinWords(kept, text));
        }
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted || mine !== session) return;
        // One warning per stretch of speech: the helper may be down, and the final transcript reports that itself.
        failed = true;
        frames = []; // nothing will read them until the next stretch; long speech would otherwise pile up audio
        console.warn("[LiveTranscript] preview failed; the words show when you stop instead", error);
      })
      .finally(() => {
        if (out === controller) out = null;
        if (mine === session && active && !failed && (closeAt || heard - sentAt >= step)) send();
      });
  };

  const reset = () => {
    session += 1;
    out?.abort();
    out = null;
    frames = [];
    opened = heard = pauseAt = sentAt = 0;
    kept = "";
    failed = false;
  };

  return {
    get active() { return active; },
    start() { reset(); active = true; },
    frame(frame, quiet = false) {
      if (!active || failed || !frame.length) return;
      heard += frame.length;
      frames.push({ data: frame.slice(), end: heard });
      if (quiet) pauseAt = heard;
      if (!out && !failed && heard - sentAt >= step) send();
    },
    stop() {
      if (!active) return;
      active = false;
      reset();
    },
    discard() {
      active = false;
      reset();
      onText("");
    },
  };
}
