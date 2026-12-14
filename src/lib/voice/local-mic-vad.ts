"use client";

/**
 * Local microphone capture + Silero VAD + WebRTC noise-suppression layer,
 * ported from Synapse (`VoiceMode.tsx` + `audioLive.ts`) for local Parakeet STT.
 */

import { BARGE_IN, createBargeInDetector } from "./barge-in";
import { helperTranscribe, HELPER_STT_SAMPLE_RATE } from "../speech/pocket-tts-client";
import type { SpeechSoFar } from "./transcribe-while-speaking";

export const VOICE_MIC_CONSTRAINTS: MediaStreamConstraints = {
  audio: {
    echoCancellation: true,
    noiseSuppression: true,
    autoGainControl: true,
  },
};

export const SILERO_VAD_CONFIG = {
  baseAssetPath: "/vad/",
  onnxWASMBasePath: "/vad/",
  positiveSpeechThreshold: 0.5,
  negativeSpeechThreshold: 0.3,
  minSpeechMs: 140,
  redemptionMs: 320,
} as const;

/** Minimum samples (0.1 s at 16 kHz) required to count as speech rather than a click. */
export const MIN_SPEECH_SAMPLES = Math.round(HELPER_STT_SAMPLE_RATE * 0.1);

export interface VadHandle {
  start: () => void | Promise<void>;
  pause: () => void | Promise<void>;
  destroy: () => void | Promise<void>;
}

export interface VadFactoryCallbacks {
  onSpeechStart: () => void;
  onFrameProcessed: (probs: { isSpeech: number }, frame?: Float32Array) => void;
  onSpeechEnd: (audio: Float32Array) => void;
  /** Speech too short to count ended: no onSpeechEnd follows. */
  onVADMisfire: () => void;
}

export type CreateLocalVad = (
  callbacks: VadFactoryCallbacks,
  stream: MediaStream,
) => Promise<VadHandle>;

const defaultCreateVad: CreateLocalVad = async (callbacks, stream) => {
  const { MicVAD } = await import("@ricky0123/vad-web");
  return MicVAD.new({
    ...SILERO_VAD_CONFIG,
    ...callbacks,
    // Reuse the single WebRTC noise-suppressed capture shared with the level meter.
    getStream: async () => stream,
    pauseStream: async () => undefined,
    resumeStream: async () => stream,
  });
};

/** Opens one shared noise-suppressed, echo-cancelled microphone stream. */
export async function openNoiseSuppressedMic(
  mediaDevices: Pick<MediaDevices, "getUserMedia"> | undefined =
    typeof navigator !== "undefined" ? navigator.mediaDevices : undefined,
): Promise<MediaStream> {
  if (!mediaDevices?.getUserMedia) {
    throw new Error("Microphone capture is not available in this browser.");
  }
  return mediaDevices.getUserMedia(VOICE_MIC_CONSTRAINTS);
}

/** Transcribes one 16 kHz speech segment via the local Parakeet helper, dropping clicks and punctuation noise. */
export async function transcribeSpeechUtterance(
  audio: Float32Array,
  options: {
    signal?: AbortSignal;
    fetchImpl?: typeof fetch;
    baseUrl?: string;
    origin?: string;
  } = {},
): Promise<string> {
  if (audio.length < MIN_SPEECH_SAMPLES) return "";
  const text = await helperTranscribe(audio, options);
  return /^[\s.!?,-]*$/.test(text) ? "" : text;
}

export interface StartLocalMicVadOptions {
  stream: MediaStream;
  signal?: AbortSignal;
  isMuted: () => boolean;
  isHolding: () => boolean;
  isTutorSpeaking: () => boolean;
  isTutorThinking: () => boolean;
  tutorStoppedAt: () => number;
  canAcceptUtterance: () => boolean;
  onVadLevel: (level: number) => void;
  onBargeIn: () => void;
  onHeldAudio: (audio: Float32Array) => void;
  onUtterance: (audio: Float32Array) => void;
  /** Gets the learner's speech frame by frame while they talk, to show their words live. */
  speechSoFar?: SpeechSoFar;
  now?: () => number;
  createVad?: CreateLocalVad;
}

/**
 * Starts Silero VAD over `stream` with barge-in detection and tutor-echo tail filtering.
 * Returned handle always cleans up the underlying VAD instance even if destroyed mid-init.
 */
export async function startLocalMicVad(options: StartLocalMicVadOptions): Promise<VadHandle> {
  const now = options.now ?? (() => performance.now());
  const createVad = options.createVad ?? defaultCreateVad;
  const bargeIn = createBargeInDetector(BARGE_IN);
  let overTutor = false;
  let sawHeldFrame = false;
  let startedWhileHolding = false;
  let disposed = false;
  // Speech that will not be sent (echo, too short, muted, no room for a turn) takes its live words with it.
  const dropLiveWords = () => {
    if (options.speechSoFar?.active) options.speechSoFar.discard();
  };

  const vad = await createVad(
    {
      onSpeechStart: () => {
        overTutor = !options.isMuted() && options.isTutorSpeaking();
        startedWhileHolding = !options.isMuted() && options.isHolding();
        // Over the tutor's voice it is most likely echo: the live words wait for a barge-in. Held speech is already
        // showing, and starting again would wipe it; speech with no room for a turn is never sent, so never shown.
        if (!options.isMuted() && !overTutor && !options.isHolding() && options.canAcceptUtterance()) {
          options.speechSoFar?.start();
        }
      },
      onFrameProcessed: ({ isSpeech }, frame) => {
        if (disposed) return;
        options.onVadLevel(isSpeech);
        if (options.isMuted()) {
          dropLiveWords();
        } else if (options.isHolding() && frame?.length) {
          sawHeldFrame = true;
          startedWhileHolding = true;
          options.onHeldAudio(frame.slice());
          // Held speech shows live too; the page stops it when the learner lets go.
          if (!options.speechSoFar?.active) options.speechSoFar?.start();
          options.speechSoFar?.frame(frame, isSpeech < SILERO_VAD_CONFIG.negativeSpeechThreshold);
          return;
        }
        const tutorHasFloor =
          !options.isMuted() && (options.isTutorSpeaking() || options.isTutorThinking());
        if (bargeIn.frame(isSpeech, now(), tutorHasFloor)) {
          overTutor = false;
          options.onBargeIn();
          if (!options.speechSoFar?.active) options.speechSoFar?.start();
        }
        if (frame?.length) options.speechSoFar?.frame(frame, isSpeech < SILERO_VAD_CONFIG.negativeSpeechThreshold);
      },
      onVADMisfire: () => {
        if (!options.isHolding()) dropLiveWords();
      },
      onSpeechEnd: (audio) => {
        if (disposed || options.isMuted()) {
          dropLiveWords();
          return;
        }
        if (options.isHolding() || startedWhileHolding) {
          // Still held: the page stops the live words on release. Let go already: the page sends what was held.
          if (!options.isHolding()) options.speechSoFar?.stop();
          if (options.isHolding() && !sawHeldFrame) options.onHeldAudio(audio);
          sawHeldFrame = false;
          startedWhileHolding = false;
          return;
        }
        sawHeldFrame = false;
        if (options.isTutorSpeaking()) {
          console.info("[LocalMicVad] ignored sound heard while assistant was speaking", {
            ms: Math.round(audio.length / 16),
          });
          overTutor = false;
          dropLiveWords();
          return;
        }
        if (
          overTutor &&
          now() - options.tutorStoppedAt() < SILERO_VAD_CONFIG.redemptionMs + BARGE_IN.holdMs
        ) {
          console.info("[LocalMicVad] ignored tail of assistant voice", {
            ms: Math.round(audio.length / 16),
          });
          overTutor = false;
          dropLiveWords();
          return;
        }
        overTutor = false;
        if (!options.canAcceptUtterance()) {
          dropLiveWords();
          return;
        }
        // The words stay shown until the whole utterance's transcript replaces them.
        options.speechSoFar?.stop();
        options.onUtterance(audio);
      },
    },
    options.stream,
  );

  if (disposed || options.signal?.aborted) {
    disposed = true;
    await vad.destroy();
    return {
      start: () => undefined,
      pause: () => undefined,
      destroy: () => undefined,
    };
  }

  try {
    await vad.start();
  } catch (error) {
    disposed = true;
    await Promise.resolve(vad.destroy()).catch((err: unknown) => console.warn("[LocalMicVad] could not tidy up after a failed start", { error: err instanceof Error ? err.message : String(err) }));
    throw error;
  }
  return {
    start: () => vad.start(),
    pause: () => vad.pause(),
    destroy: async () => {
      disposed = true;
      await vad.destroy();
    },
  };
}
