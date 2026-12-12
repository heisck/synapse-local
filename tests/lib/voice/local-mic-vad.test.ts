import { describe, expect, it, vi } from "vitest";
import {
  MIN_SPEECH_SAMPLES,
  SILERO_VAD_CONFIG,
  VOICE_MIC_CONSTRAINTS,
  openNoiseSuppressedMic,
  startLocalMicVad,
  transcribeSpeechUtterance,
  type VadFactoryCallbacks,
} from "@/lib/voice/local-mic-vad";
import type { SpeechSoFar } from "@/lib/voice/transcribe-while-speaking";

describe("local-mic-vad", () => {
  it("opens the microphone with WebRTC noise suppression, echo cancellation, and AGC", async () => {
    const fakeStream = {} as MediaStream;
    const getUserMedia = vi.fn(async () => fakeStream);

    const stream = await openNoiseSuppressedMic({ getUserMedia });
    expect(stream).toBe(fakeStream);
    expect(getUserMedia).toHaveBeenCalledWith(VOICE_MIC_CONSTRAINTS);
    expect(VOICE_MIC_CONSTRAINTS).toEqual({
      audio: {
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
      },
    });

    await expect(openNoiseSuppressedMic(undefined)).rejects.toThrow("Microphone capture is not available");
  });

  it("skips sub-100ms clicks and punctuation-only transcripts in transcribeSpeechUtterance", async () => {
    const fetchImpl = vi.fn() as unknown as typeof fetch;
    expect(await transcribeSpeechUtterance(new Float32Array(MIN_SPEECH_SAMPLES - 1), { fetchImpl })).toBe("");
    expect(fetchImpl).not.toHaveBeenCalled();

    const okFetch = vi.fn(async () => new Response(JSON.stringify({ text: " ... " }), { status: 200 }));
    expect(
      await transcribeSpeechUtterance(new Float32Array(MIN_SPEECH_SAMPLES), {
        fetchImpl: okFetch as unknown as typeof fetch,
      }),
    ).toBe("");
    expect(okFetch).toHaveBeenCalledTimes(1);

    const speechFetch = vi.fn(async () => new Response(JSON.stringify({ text: " Explain osmosis " }), { status: 200 }));
    expect(
      await transcribeSpeechUtterance(new Float32Array(MIN_SPEECH_SAMPLES), {
        fetchImpl: speechFetch as unknown as typeof fetch,
      }),
    ).toBe("Explain osmosis");
  });

  it("handles barge-in, echo-tail filtering, hold-to-talk capture, and mute", async () => {
    let capturedCallbacks: VadFactoryCallbacks | undefined;
    const start = vi.fn();
    const pause = vi.fn();
    const destroy = vi.fn();
    let nowMs = 1_000;
    let muted = false;
    let holding = false;
    let speaking = false;
    let thinking = false;
    let stoppedAt = 0;
    let accept = true;

    const onVadLevel = vi.fn();
    const onBargeIn = vi.fn();
    const onHeldAudio = vi.fn();
    const onUtterance = vi.fn();

    const handle = await startLocalMicVad({
      stream: {} as MediaStream,
      isMuted: () => muted,
      isHolding: () => holding,
      isTutorSpeaking: () => speaking,
      isTutorThinking: () => thinking,
      tutorStoppedAt: () => stoppedAt,
      canAcceptUtterance: () => accept,
      onVadLevel,
      onBargeIn,
      onHeldAudio,
      onUtterance,
      now: () => nowMs,
      createVad: async (callbacks) => {
        capturedCallbacks = callbacks;
        return { start, pause, destroy };
      },
    });

    expect(start).toHaveBeenCalledTimes(1);
    const audio = new Float32Array(3200);

    // 1. Speech while tutor speaks without hitting barge-in holdMs is dropped as echo.
    speaking = true;
    capturedCallbacks!.onSpeechStart();
    capturedCallbacks!.onFrameProcessed({ isSpeech: 0.9 });
    expect(onVadLevel).toHaveBeenLastCalledWith(0.9);
    expect(onBargeIn).not.toHaveBeenCalled();
    capturedCallbacks!.onSpeechEnd(audio);
    expect(onUtterance).not.toHaveBeenCalled();

    // 2. Echo tail that started while tutor spoke and ended just after tutor stops is also dropped.
    speaking = true;
    capturedCallbacks!.onSpeechStart();
    speaking = false;
    stoppedAt = nowMs;
    nowMs += SILERO_VAD_CONFIG.redemptionMs + 100;
    capturedCallbacks!.onSpeechEnd(audio);
    expect(onUtterance).not.toHaveBeenCalled();

    // 3. Sustained speech over tutor triggers barge-in once, then delivers utterance.
    speaking = true;
    nowMs = 5_000;
    capturedCallbacks!.onSpeechStart();
    capturedCallbacks!.onFrameProcessed({ isSpeech: 0.85 });
    nowMs = 5_350;
    capturedCallbacks!.onFrameProcessed({ isSpeech: 0.85 });
    expect(onBargeIn).toHaveBeenCalledTimes(1);
    speaking = false;
    capturedCallbacks!.onSpeechEnd(audio);
    expect(onUtterance).toHaveBeenCalledTimes(1);

    // 4. Silence resets the barge-in latch; hold-to-talk routes audio to onHeldAudio instead of onUtterance.
    capturedCallbacks!.onFrameProcessed({ isSpeech: 0.1 });
    holding = true;
    capturedCallbacks!.onSpeechEnd(audio);
    expect(onHeldAudio).toHaveBeenCalledTimes(1);
    expect(onUtterance).toHaveBeenCalledTimes(1);
    holding = false;

    // 5. Muted or disallowed state ignores audio; thinking allows barge-in.
    muted = true;
    capturedCallbacks!.onSpeechEnd(audio);
    expect(onUtterance).toHaveBeenCalledTimes(1);
    muted = false;
    accept = false;
    capturedCallbacks!.onSpeechEnd(audio);
    expect(onUtterance).toHaveBeenCalledTimes(1);
    thinking = true;
    nowMs = 6_000;
    capturedCallbacks!.onFrameProcessed({ isSpeech: 0.85 });
    nowMs = 6_350;
    capturedCallbacks!.onFrameProcessed({ isSpeech: 0.85 });
    expect(onBargeIn).toHaveBeenCalledTimes(2);

    await handle.pause();
    await handle.destroy();
    expect(pause).toHaveBeenCalledTimes(1);
    expect(destroy).toHaveBeenCalledTimes(1);
  });

  it("feeds the live transcript: starts with speech, marks pauses, keeps the words on end, clears them on misfire or mute, waits out the tutor's voice", async () => {
    let callbacks: VadFactoryCallbacks | undefined;
    let muted = false, tutorSpeaking = false;
    const calls: string[] = [];
    let active = false;
    const speechSoFar: SpeechSoFar = {
      start: () => { active = true; calls.push("start"); },
      frame: (frame, quiet) => { if (active) calls.push(`frame${frame.length}${quiet ? " quiet" : ""}`); },
      stop: () => { active = false; calls.push("stop"); },
      discard: () => { active = false; calls.push("discard"); },
      get active() { return active; },
    };
    await startLocalMicVad({
      stream: {} as MediaStream,
      isMuted: () => muted,
      isHolding: () => false,
      isTutorSpeaking: () => tutorSpeaking,
      isTutorThinking: () => false,
      tutorStoppedAt: () => 0,
      canAcceptUtterance: () => true,
      onVadLevel: vi.fn(),
      onBargeIn: vi.fn(),
      onHeldAudio: vi.fn(),
      onUtterance: vi.fn(),
      speechSoFar,
      createVad: async (cb) => {
        callbacks = cb;
        return { start: vi.fn(), pause: vi.fn(), destroy: vi.fn() };
      },
    });

    callbacks!.onSpeechStart();
    callbacks!.onFrameProcessed({ isSpeech: 0.9 }, new Float32Array(512));
    callbacks!.onFrameProcessed({ isSpeech: 0.1 }, new Float32Array(512));
    callbacks!.onVADMisfire();
    expect(calls).toEqual(["start", "frame512", "frame512 quiet", "discard"]);

    calls.length = 0;
    callbacks!.onSpeechStart();
    callbacks!.onSpeechEnd(new Float32Array(3200));
    expect(calls).toEqual(["start", "stop"]);

    calls.length = 0;
    callbacks!.onSpeechStart();
    muted = true;
    callbacks!.onFrameProcessed({ isSpeech: 0.9 }, new Float32Array(512));
    callbacks!.onFrameProcessed({ isSpeech: 0.9 }, new Float32Array(512));
    expect(calls).toEqual(["start", "discard"]);

    // Over the tutor's voice it is most likely echo: nothing shows until a barge-in.
    calls.length = 0;
    muted = false;
    tutorSpeaking = true;
    callbacks!.onSpeechStart();
    callbacks!.onFrameProcessed({ isSpeech: 0.9 }, new Float32Array(512));
    expect(calls).toEqual([]);
  });

  it("shows no live words for speech that cannot become a turn, and clears words of speech dropped at its end", async () => {
    let callbacks: VadFactoryCallbacks | undefined;
    let canAccept = false;
    const calls: string[] = [];
    let active = false;
    const onUtterance = vi.fn();
    const speechSoFar: SpeechSoFar = {
      start: () => { active = true; calls.push("start"); },
      frame: () => undefined,
      stop: () => { active = false; calls.push("stop"); },
      discard: () => { active = false; calls.push("discard"); },
      get active() { return active; },
    };
    await startLocalMicVad({
      stream: {} as MediaStream,
      isMuted: () => false,
      isHolding: () => false,
      isTutorSpeaking: () => false,
      isTutorThinking: () => false,
      tutorStoppedAt: () => 0,
      canAcceptUtterance: () => canAccept,
      onVadLevel: vi.fn(),
      onBargeIn: vi.fn(),
      onHeldAudio: vi.fn(),
      onUtterance,
      speechSoFar,
      createVad: async (cb) => {
        callbacks = cb;
        return { start: vi.fn(), pause: vi.fn(), destroy: vi.fn() };
      },
    });

    // Push-to-talk mode: open-mic speech is never sent, so it never shows (review, 2026-12-12).
    callbacks!.onSpeechStart();
    callbacks!.onSpeechEnd(new Float32Array(3200));
    expect(calls).toEqual([]);

    // Room for a turn at the start but not at the end: the words go with the speech.
    canAccept = true;
    callbacks!.onSpeechStart();
    canAccept = false;
    callbacks!.onSpeechEnd(new Float32Array(3200));
    expect(calls).toEqual(["start", "discard"]);
    expect(onUtterance).not.toHaveBeenCalled();
  });

  it("keeps held speech's live words through a pause instead of starting over", async () => {
    let callbacks: VadFactoryCallbacks | undefined;
    const calls: string[] = [];
    let active = false;
    const speechSoFar: SpeechSoFar = {
      start: () => { active = true; calls.push("start"); },
      frame: () => { calls.push("frame"); },
      stop: () => { active = false; calls.push("stop"); },
      discard: () => { active = false; calls.push("discard"); },
      get active() { return active; },
    };
    await startLocalMicVad({
      stream: {} as MediaStream,
      isMuted: () => false,
      isHolding: () => true,
      isTutorSpeaking: () => false,
      isTutorThinking: () => false,
      tutorStoppedAt: () => 0,
      canAcceptUtterance: () => true,
      onVadLevel: vi.fn(),
      onBargeIn: vi.fn(),
      onHeldAudio: vi.fn(),
      onUtterance: vi.fn(),
      speechSoFar,
      createVad: async (cb) => {
        callbacks = cb;
        return { start: vi.fn(), pause: vi.fn(), destroy: vi.fn() };
      },
    });

    callbacks!.onFrameProcessed({ isSpeech: 0.9 }, new Float32Array(512));
    callbacks!.onSpeechEnd(new Float32Array(3200));
    // The learner pauses while still holding, then talks again.
    callbacks!.onSpeechStart();
    callbacks!.onFrameProcessed({ isSpeech: 0.9 }, new Float32Array(512));
    expect(calls).toEqual(["start", "frame", "frame"]);
  });

  it("captures held frames immediately, skips duplicate onSpeechEnd after release, and cleans up on abort or start error", async () => {
    let callbacks: VadFactoryCallbacks | undefined;
    let holding = true;
    const onHeldAudio = vi.fn();
    const onUtterance = vi.fn();
    const destroy = vi.fn();

    await startLocalMicVad({
      stream: {} as MediaStream,
      isMuted: () => false,
      isHolding: () => holding,
      isTutorSpeaking: () => false,
      isTutorThinking: () => false,
      tutorStoppedAt: () => 0,
      canAcceptUtterance: () => true,
      onVadLevel: vi.fn(),
      onBargeIn: vi.fn(),
      onHeldAudio,
      onUtterance,
      createVad: async (cb) => {
        callbacks = cb;
        return { start: vi.fn(), pause: vi.fn(), destroy };
      },
    });

    const frame = new Float32Array([0.1, 0.2]);
    callbacks!.onFrameProcessed({ isSpeech: 0.9 }, frame);
    frame[0] = 0; // Mutate source buffer to verify frame.slice() copied it.
    expect(onHeldAudio).toHaveBeenCalledWith(new Float32Array([0.1, 0.2]));

    // Releasing hold before onSpeechEnd must not replay the utterance as hands-free.
    holding = false;
    callbacks!.onSpeechEnd(new Float32Array(3200));
    expect(onUtterance).not.toHaveBeenCalled();

    // Aborting during createVad destroys the VAD without starting it.
    const abortController = new AbortController();
    const abortedStart = vi.fn();
    const abortedDestroy = vi.fn();
    await startLocalMicVad({
      stream: {} as MediaStream,
      signal: abortController.signal,
      isMuted: () => false,
      isHolding: () => false,
      isTutorSpeaking: () => false,
      isTutorThinking: () => false,
      tutorStoppedAt: () => 0,
      canAcceptUtterance: () => true,
      onVadLevel: vi.fn(),
      onBargeIn: vi.fn(),
      onHeldAudio: vi.fn(),
      onUtterance: vi.fn(),
      createVad: async () => {
        abortController.abort();
        return { start: abortedStart, pause: vi.fn(), destroy: abortedDestroy };
      },
    });
    expect(abortedStart).not.toHaveBeenCalled();
    expect(abortedDestroy).toHaveBeenCalledTimes(1);

    // If vad.start() rejects, vad.destroy() still runs.
    const failedDestroy = vi.fn();
    await expect(
      startLocalMicVad({
        stream: {} as MediaStream,
        isMuted: () => false,
        isHolding: () => false,
        isTutorSpeaking: () => false,
        isTutorThinking: () => false,
        tutorStoppedAt: () => 0,
        canAcceptUtterance: () => true,
        onVadLevel: vi.fn(),
        onBargeIn: vi.fn(),
        onHeldAudio: vi.fn(),
        onUtterance: vi.fn(),
        createVad: async () => ({
          start: async () => {
            throw new Error("AudioWorklet failed");
          },
          pause: vi.fn(),
          destroy: failedDestroy,
        }),
      }),
    ).rejects.toThrow("AudioWorklet failed");
    expect(failedDestroy).toHaveBeenCalledTimes(1);
  });
});
