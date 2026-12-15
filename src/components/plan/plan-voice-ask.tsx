"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from "react";
import { ArrowUp, Loader2, X } from "lucide-react";
import { CanvasBoard } from "@/components/workspace/canvas-board";
import { readServerSentEvents } from "@/lib/conversation/read-server-sent-events";
import { detectWidgetSceneCounts, detectWidgetSceneNotes } from "@/lib/plan/plan-board-capture";
import { playStepTap } from "@/lib/plan/plan-sounds";
import type { ProviderId } from "@/lib/providers/detect-installed-provider-clis";
import { HELPER_STT_SAMPLE_RATE } from "@/lib/speech/pocket-tts-client";
import { measureWorkspaceScene, waitForNextPaint, waitForSceneToSettle } from "@/lib/tools/measure-workspace-scene";
import type { WorkspaceUiCommand } from "@/lib/tools/workspace-tools";
import { describeMicError } from "@/lib/voice/describe-mic-error";
import { openNoiseSuppressedMic, transcribeSpeechUtterance } from "@/lib/voice/local-mic-vad";
import type { LearnerInputVia } from "@/lib/conversation/note-how-learner-answered";
import { controlLiveWidget } from "@/lib/widgets/live-widgets";
import { EMPTY_CANVAS, type CanvasState } from "@/lib/workspace/canvas-state";
import { createValueStore, sameFields, useStoreValue, type ValueStore } from "@/lib/state/create-value-store";
import { PlanLessonControls } from "./plan-lesson-controls";
import { PlanLoadingMascot } from "./plan-loading-mascot";
import { PlanReadingStrip } from "./plan-reading-strip";
import { PlanRichText } from "./plan-rich-text";
import { PlanBackButton, PlanStepNavPill } from "./plan-step-dots";

const WAVE_BAR_COUNT = 11;

/** Downsamples arbitrary browser mic sample rate to 16 kHz mono Float32Array for local Parakeet STT. */
function resampleTo16k(chunks: Float32Array[], sourceRate: number): Float32Array {
  const total = chunks.reduce((sum, c) => sum + c.length, 0);
  const merged = new Float32Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.length;
  }
  if (!sourceRate || sourceRate === HELPER_STT_SAMPLE_RATE) return merged;
  const ratio = sourceRate / HELPER_STT_SAMPLE_RATE;
  const outLength = Math.max(1, Math.round(merged.length / ratio));
  const out = new Float32Array(outLength);
  for (let i = 0; i < outLength; i++) {
    const pos = i * ratio;
    const idx = Math.floor(pos);
    const frac = pos - idx;
    const a = merged[idx] ?? 0;
    const b = merged[Math.min(merged.length - 1, idx + 1)] ?? a;
    out[i] = a + (b - a) * frac;
  }
  return out;
}

/**
 * Silky 60fps voice-reactive waveform driven directly via `requestAnimationFrame` + Web Audio `AnalyserNode`
 * (updates GPU `scaleY` transforms on DOM refs with zero React re-renders per frame).
 */
function SmoothVoiceWaveform({ analyserRef }: { analyserRef: RefObject<AnalyserNode | null> }) {
  const barRefs = useRef<Array<HTMLSpanElement | null>>([]);

  useEffect(() => {
    let rafId = 0;
    const smoothed = new Float32Array(WAVE_BAR_COUNT).fill(0.2);
    let smoothEnergy = 0;
    const startTime = performance.now();
    let timeData: Uint8Array<ArrayBuffer> | null = null;
    let freqData: Uint8Array<ArrayBuffer> | null = null;

    const tick = (now: number) => {
      const elapsed = (now - startTime) / 1000;
      const analyser = analyserRef.current;

      let instantEnergy = 0;
      if (analyser) {
        if (!timeData || timeData.length !== analyser.fftSize) {
          timeData = new Uint8Array(new ArrayBuffer(analyser.fftSize));
        }
        if (!freqData || freqData.length !== analyser.frequencyBinCount) {
          freqData = new Uint8Array(new ArrayBuffer(analyser.frequencyBinCount));
        }
        analyser.getByteTimeDomainData(timeData);
        analyser.getByteFrequencyData(freqData);

        let sumSq = 0;
        for (let i = 0; i < timeData.length; i++) {
          const centered = (timeData[i] - 128) / 128;
          sumSq += centered * centered;
        }
        const rms = Math.sqrt(sumSq / timeData.length);
        // Responsive curve: gentle boost for conversational voice, clamped cleanly at 1.
        instantEnergy = Math.min(1, Math.pow(rms * 5.2, 0.82));
      }

      // Fast attack when speaking starts, smooth organic release when pausing.
      const envLerp = instantEnergy > smoothEnergy ? 0.36 : 0.14;
      smoothEnergy += (instantEnergy - smoothEnergy) * envLerp;

      const center = (WAVE_BAR_COUNT - 1) / 2;
      for (let i = 0; i < WAVE_BAR_COUNT; i++) {
        const dist = Math.abs(i - center) / Math.max(1, center);
        const envelope = 0.42 + 0.58 * Math.exp(-(dist * dist) * 2.1);

        let binBoost = 0;
        if (freqData && freqData.length > 0) {
          // Sample voice-band bins (skip DC bin 0, span low-to-mid voice frequencies symmetrically).
          const binIdx = Math.min(freqData.length - 1, 2 + Math.round((1 - dist) * 14) + (i % 3));
          binBoost = (freqData[binIdx] ?? 0) / 255;
        }

        // Subtle continuous breathing wave when quiet, fluid organic dance when speaking.
        const idleRipple = 0.16 + 0.09 * Math.sin(elapsed * 3.4 + i * 0.65);
        const speechMotion =
          (smoothEnergy * 0.72 + binBoost * 0.28) *
          envelope *
          (0.82 + 0.18 * Math.sin(elapsed * 8.5 + i * 0.9));

        const target = Math.min(1, Math.max(0.14, idleRipple + speechMotion * 0.92));
        const barLerp = target > smoothed[i] ? 0.32 : 0.18;
        smoothed[i] += (target - smoothed[i]) * barLerp;

        const el = barRefs.current[i];
        if (el) {
          el.style.transform = `scaleY(${smoothed[i].toFixed(3)})`;
        }
      }

      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [analyserRef]);

  return (
    <div
      aria-hidden
      data-testid="plan-voice-waveform"
      className="flex h-5 items-center justify-center gap-[3px] px-2.5"
    >
      {Array.from({ length: WAVE_BAR_COUNT }, (_, idx) => (
        <span
          key={idx}
          ref={(el) => {
            barRefs.current[idx] = el;
          }}
          style={{ transform: "scaleY(0.2)" }}
          className="h-full w-[2.5px] origin-center rounded-full bg-primary/85 will-change-transform"
        />
      ))}
    </div>
  );
}

/**
 * Compact inline voice pill that replaces `< | >` in the exact same spot & height when the mascot head
 * is clicked: `[ X | smooth 60fps voice-reactive waveform | Send ]`.
 */
export function PlanVoiceAskPill({
  mode,
  analyserRef,
  onCancel,
  onSend,
}: {
  mode: "recording" | "transcribing";
  analyserRef: RefObject<AnalyserNode | null>;
  onCancel: () => void;
  onSend: () => void;
}) {
  if (mode === "transcribing") {
    return (
      <div
        data-testid="plan-voice-ask-pill"
        className="inline-flex h-9 items-center gap-2 overflow-hidden rounded-full border border-border bg-card px-3.5 text-xs text-muted-foreground shadow-xs"
      >
        <Loader2 className="h-3.5 w-3.5 animate-spin text-primary" />
        <span>Listening…</span>
      </div>
    );
  }

  return (
    <div
      data-testid="plan-voice-ask-pill"
      className="inline-flex h-9 items-center overflow-hidden rounded-full border border-border bg-card pl-1 pr-1 shadow-xs"
    >
      <button
        type="button"
        onClick={onCancel}
        aria-label="Cancel voice question"
        title="Cancel"
        className="flex h-7 w-7 cursor-pointer items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/50"
      >
        <X className="h-4 w-4" />
      </button>

      <SmoothVoiceWaveform analyserRef={analyserRef} />

      <button
        type="button"
        onClick={onSend}
        aria-label="Send voice question"
        title="Send question"
        className="flex h-7 w-7 cursor-pointer items-center justify-center rounded-full bg-primary text-primary-foreground shadow-xs transition-opacity hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/50"
      >
        <ArrowUp className="h-4 w-4" />
      </button>
    </div>
  );
}

interface PlanAnswer {
  text: string;
  canvas: CanvasState;
}

interface TurnEntry {
  role: "user" | "assistant";
  content: string;
}

interface PlanVoiceAskController {
  recording: boolean;
  transcribing: boolean;
  streaming: boolean;
  viewingAiAnswer: boolean;
  hasAiAnswer: boolean;
  /** The streamed answer: read it with useStoreValue in the component that shows it. */
  answer: ValueStore<PlanAnswer>;
  aiError: string | null;
  analyserRef: RefObject<AnalyserNode | null>;
  stageRef: RefObject<HTMLDivElement | null>;
  /** via says how the question arrived, so the tutor reads it as typed or as speech recognition's guess (decision 14). */
  askModel: (question: string, via: LearnerInputVia) => Promise<void>;
  startRecording: () => Promise<void>;
  cancelRecording: () => void;
  confirmAndSend: () => Promise<void>;
  toggleView: () => void;
  clearError: () => void;
  reset: () => void;
}

/**
 * Manages inline mascot voice asking, smooth AnalyserNode audio capture, local Parakeet STT,
 * and full-screen CanvasBoard + bottom explanation streaming for the active Plan Mode level.
 */
export function usePlanVoiceAsk({
  workstationId,
  providerId,
  model,
  lessonContext,
  pages,
}: {
  workstationId?: string;
  providerId?: ProviderId;
  model?: string;
  lessonContext: string;
  pages: number[];
}): PlanVoiceAskController {
  const [recording, setRecording] = useState(false);
  const [transcribing, setTranscribing] = useState(false);
  const [streaming, setStreaming] = useState(false);
  const [viewingAiAnswer, setViewingAiAnswer] = useState(false);
  const [hasAiAnswer, setHasAiAnswer] = useState(false);
  // The streamed answer changes per token; only the answer stage reads it, so Plan mode does not re-render each time.
  const [answer] = useState(() => createValueStore<PlanAnswer>({ text: "", canvas: EMPTY_CANVAS }, sameFields));
  const [aiError, setAiError] = useState<string | null>(null);

  const historyRef = useRef<TurnEntry[]>([]);
  const abortRef = useRef<AbortController | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const recorderRef = useRef<{
    stream: MediaStream;
    ctx: AudioContext;
    processor: ScriptProcessorNode;
    source: MediaStreamAudioSourceNode;
    analyser: AnalyserNode | null;
    chunks: Float32Array[];
  } | null>(null);

  // Permission and transcription can resolve after release, cancel, unmount or a level change.
  const recordingId = useRef(0);
  const transcription = useRef<AbortController | null>(null);
  const stopMicResources = useCallback(() => {
    recordingId.current++;
    transcription.current?.abort();
    transcription.current = null;
    const rec = recorderRef.current;
    recorderRef.current = null;
    analyserRef.current = null;
    if (!rec) return null;
    try { rec.processor.disconnect(); } catch { /* ignore */ }
    try { rec.analyser?.disconnect(); } catch { /* ignore */ }
    try { rec.source.disconnect(); } catch { /* ignore */ }
    rec.stream.getTracks().forEach((t) => t.stop());
    const sampleRate = rec.ctx.sampleRate;
    void rec.ctx.close().catch((err: unknown) => console.warn("[PlanVoiceAsk] could not close the recording audio context", { error: err instanceof Error ? err.message : String(err) }));
    return { chunks: rec.chunks, sampleRate };
  }, []);

  const reset = useCallback(() => {
    abortRef.current?.abort();
    abortRef.current = null;
    stopMicResources();
    historyRef.current = [];
    setRecording(false);
    setTranscribing(false);
    setStreaming(false);
    setViewingAiAnswer(false);
    setHasAiAnswer(false);
    answer.set({ text: "", canvas: EMPTY_CANVAS });
    setAiError(null);
  }, [answer, stopMicResources]);

  useEffect(() => () => {
    abortRef.current?.abort();
    stopMicResources();
  }, [stopMicResources]);

  const askModel = useCallback(
    async (question: string, via: LearnerInputVia) => {
      if (!workstationId || !providerId || !model?.trim()) {
        setAiError("Pick a provider and model first.");
        return;
      }
      const trimmed = question.trim();
      if (!trimmed) return;

      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;

      setAiError(null);
      answer.set({ text: "", canvas: EMPTY_CANVAS });
      setHasAiAnswer(true);
      setViewingAiAnswer(true);
      setStreaming(true);

      // Let the full-screen answer stage mount & paint so we measure the exact canvas rectangle.
      await waitForNextPaint();
      if (controller.signal.aborted) return;
      const boardEl = stageRef.current?.querySelector<HTMLElement>("[data-canvas-board]");
      const rect = boardEl?.getBoundingClientRect();
      const board =
        rect && rect.width > 0 && rect.height > 0
          ? { width: Math.round(rect.width), height: Math.round(rect.height) }
          : { width: Math.round(window.innerWidth), height: Math.round(window.innerHeight - 120) };

      let fullReply = "";
      try {
        const response = await fetch(`/api/plan/${encodeURIComponent(workstationId)}/ask`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          signal: controller.signal,
          body: JSON.stringify({
            providerId,
            model: model.trim(),
            question: trimmed,
            via,
            lessonContext,
            pages,
            board,
            history: historyRef.current.slice(-8),
          }),
        });
        if (!response.ok || !response.body) {
          const data = (await response.json().catch(() => null)) as { error?: string } | null;
          throw new Error(data?.error || "Could not reach the tutor right now.");
        }

        for await (const sse of readServerSentEvents(response.body)) {
          if (controller.signal.aborted) break;
          const payload = JSON.parse(sse.data) as Record<string, unknown>;

          if (sse.event === "text" && typeof payload.text === "string") {
            fullReply += payload.text;
            answer.set((was) => ({ ...was, text: fullReply }));
          } else if (sse.event === "tool" && typeof payload.type === "string") {
            const cmd = payload as unknown as WorkspaceUiCommand;
            if (cmd.type === "set_canvas" && cmd.canvas) {
              const cleaned: CanvasState = {
                ...cmd.canvas,
                elements: cmd.canvas.elements.filter((el) => el.kind !== "slide"),
              };
              answer.set((was) => ({ ...was, canvas: cleaned }));
            } else if (cmd.type === "control_element") {
              controlLiveWidget(cmd.id, {
                ...(cmd.set ? { set: cmd.set } : {}),
                ...(cmd.command ? { command: cmd.command } : {}),
              });
            } else if (cmd.type === "inspect_scene") {
              await waitForSceneToSettle(controller.signal, stageRef.current ?? document);
              if (controller.signal.aborted) break;
              const scene = measureWorkspaceScene(cmd.targetId, stageRef.current);
              await fetch("/api/workspace/scene", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                signal: controller.signal,
                body: JSON.stringify({ requestId: cmd.requestId, scene }),
              }).catch((err: unknown) => {
                if (!controller.signal.aborted) console.warn("[PlanVoiceAsk] could not send the board measurement", { error: err });
              });
            }
          } else if (sse.event === "error" && typeof payload.message === "string") {
            throw new Error(payload.message);
          }
        }

        if (!controller.signal.aborted) {
          historyRef.current = [
            ...historyRef.current.slice(-6),
            { role: "user", content: trimmed },
            { role: "assistant", content: fullReply || "(visual explanation shown)" },
          ];
        }
      } catch (err) {
        if (!controller.signal.aborted) {
          setAiError(err instanceof Error ? err.message : "Failed to answer question.");
        }
      } finally {
        if (!controller.signal.aborted) {
          setStreaming(false);
        }
      }
    },
    [answer, workstationId, providerId, model, lessonContext, pages],
  );

  const startRecording = useCallback(async () => {
    if (recording || transcribing || streaming) return;
    setAiError(null);
    const id = ++recordingId.current;
    setRecording(true);
    let stream: MediaStream | undefined;
    let context: AudioContext | undefined;
    try {
      stream = await openNoiseSuppressedMic();
      if (id !== recordingId.current) {
        stream.getTracks().forEach(track => track.stop());
        return;
      }
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      const ctx = new AudioCtx({ sampleRate: HELPER_STT_SAMPLE_RATE });
      context = ctx;
      const source = ctx.createMediaStreamSource(stream);

      let analyser: AnalyserNode | null = null;
      if (typeof ctx.createAnalyser === "function") {
        analyser = ctx.createAnalyser();
        analyser.fftSize = 256;
        analyser.smoothingTimeConstant = 0.72;
        source.connect(analyser);
      }
      analyserRef.current = analyser;

      const processor = ctx.createScriptProcessor(4096, 1, 1);
      const chunks: Float32Array[] = [];
      processor.onaudioprocess = (event) => {
        chunks.push(new Float32Array(event.inputBuffer.getChannelData(0)));
      };
      source.connect(processor);
      processor.connect(ctx.destination);

      recorderRef.current = { stream, ctx, processor, source, analyser, chunks };
    } catch (err) {
      stream?.getTracks().forEach(track => track.stop());
      void context?.close().catch(error => console.warn("[PlanVoiceAsk] could not close microphone", error));
      if (id === recordingId.current) {
        setRecording(false);
        setAiError(describeMicError(err));
      }
    }
  }, [recording, transcribing, streaming]);

  const cancelRecording = useCallback(() => {
    // Also drops a transcription in flight: its result is ignored, so nothing else would clear the flag.
    stopMicResources();
    setRecording(false);
    setTranscribing(false);
  }, [stopMicResources]);

  const confirmAndSend = useCallback(async () => {
    if (!recording || transcribing) return;
    setRecording(false);
    const captured = stopMicResources();
    if (!captured || captured.chunks.length === 0) return;

    // Transcribing ends when the words are back, not when the answer finishes streaming: while it is on,
    // Up/Down cannot switch between the answer and the lesson.
    const id = recordingId.current;
    const controller = new AbortController();
    transcription.current = controller;
    setTranscribing(true);
    let transcript: string;
    try {
      const pcm16k = resampleTo16k(captured.chunks, captured.sampleRate);
      transcript = await transcribeSpeechUtterance(pcm16k, { signal: controller.signal });
    } catch (err) {
      if (id !== recordingId.current) return;
      console.error("[PlanVoiceAsk] transcription failed", err);
      setAiError(err instanceof Error ? err.message : "Local Parakeet STT failed. Is the voice helper running?");
      return;
    } finally {
      if (id === recordingId.current) {
        transcription.current = null;
        setTranscribing(false);
      }
    }
    if (id !== recordingId.current) return;
    if (!transcript.trim()) {
      setAiError("Didn't catch any speech. Try speaking a bit closer to the mic.");
      return;
    }
    try {
      await askModel(transcript, "speech");
    } catch (err) {
      console.error("[PlanVoiceAsk] answer failed", err);
      setAiError(err instanceof Error ? err.message : "Failed to answer question.");
    }
  }, [recording, transcribing, stopMicResources, askModel]);

  const toggleView = useCallback(() => {
    setViewingAiAnswer((prev) => !prev);
  }, []);

  const clearError = useCallback(() => setAiError(null), []);

  return {
    recording,
    transcribing,
    streaming,
    viewingAiAnswer,
    hasAiAnswer,
    answer,
    aiError,
    analyserRef,
    stageRef,
    askModel,
    startRecording,
    cancelRecording,
    confirmAndSend,
    toggleView,
    clearError,
    reset,
  };
}

/**
 * Full-screen AI Answer stage using the exact same `CanvasBoard` + bottom explanation strip as Plan Mode lessons.
 * Switches cleanly with the top-right Switch button so the learner jumps back to their lesson at any time.
 */
export function PlanAiAnswerStage({
  stageRef,
  answer,
  streaming,
  onBack,
  bottomPillOverride,
  keyboardNavEnabled = true,
}: {
  stageRef: RefObject<HTMLDivElement | null>;
  answer: ValueStore<PlanAnswer>;
  streaming: boolean;
  onBack: () => void;
  bottomPillOverride?: ReactNode;
  keyboardNavEnabled?: boolean;
}) {
  const { text, canvas } = useStoreValue(answer, (value) => value);
  const visibleElements = useMemo(() => canvas.elements.filter((el) => !el.hidden), [canvas]);
  const widgetSceneCounts = useMemo(() => detectWidgetSceneCounts(canvas), [canvas]);
  const widgetSceneNotes = useMemo(() => detectWidgetSceneNotes(canvas), [canvas]);
  const maxSceneCount = useMemo(() => {
    const counts = Object.values(widgetSceneCounts);
    return counts.length ? Math.max(...counts) : 1;
  }, [widgetSceneCounts]);

  const canvasKey = visibleElements.map((e) => e.id).join(",");
  const [sceneState, setSceneState] = useState<{ key: string; step: number }>({ key: canvasKey, step: 1 });
  const sceneStep = sceneState.key === canvasKey ? sceneState.step : 1;

  useEffect(() => {
    if (maxSceneCount <= 1) return;
    for (const [id, count] of Object.entries(widgetSceneCounts)) {
      if (count > 1) {
        controlLiveWidget(id, { command: { name: "scene", args: { n: Math.min(sceneStep, count) } } });
      }
    }
  }, [maxSceneCount, widgetSceneCounts, sceneStep]);

  // A note replaces the answer text only while the learner steps through scenes.
  const readingText = (maxSceneCount > 1 && widgetSceneNotes[sceneStep]) || text.trim();
  const hasVisualBoxes = visibleElements.length > 0;
  const showTextOnlyCenter = !streaming && !hasVisualBoxes && Boolean(readingText);

  return (
    <div
      ref={stageRef}
      data-testid="plan-ai-answer-stage"
      className="relative flex h-full min-h-0 flex-col bg-background"
    >
      <PlanBackButton onClick={onBack} ariaLabel="Back to trail" />

      {showTextOnlyCenter ? (
        <div className="flex flex-1 items-center justify-center overflow-y-auto px-4 pt-16 pb-8 sm:px-8">
          <div
            data-testid="plan-reading-strip"
            className="w-full max-w-3xl rounded-2xl border border-border/80 bg-card/95 px-6 py-5 shadow-xs"
          >
            <PlanRichText text={readingText} className="text-[15px] leading-relaxed text-foreground" />
          </div>
        </div>
      ) : (
        <>
          {/* Full-viewport CanvasBoard — exact same visual engine & measurements as PlanBoardRunner */}
          <div className="relative min-h-0 flex-1 overflow-hidden px-3 pt-14 sm:px-14 sm:pt-4">
            <CanvasBoard
              canvas={canvas}
              slide={null}
              mascotCorner="bottom-right"
              curtain={
                streaming && !hasVisualBoxes && !readingText ? (
                  <PlanLoadingMascot caption="Thinking…" />
                ) : undefined
              }
            />
          </div>

          {/* Dedicated bottom explanation strip matching PlanBoardRunner (with bottom scroll blur when overflowing) */}
          {readingText && <PlanReadingStrip text={readingText} />}
        </>
      )}

      {/* Bottom pill slot: inline voice pill while asking follow-up, or scene navigation if animated widget */}
      {!streaming && (
        <div className="flex shrink-0 items-center justify-center px-4 py-3">
          {bottomPillOverride ?? (maxSceneCount <= 1 ? (
            <PlanLessonControls active={keyboardNavEnabled} reading={readingText} />
          ) : (
            <PlanStepNavPill
              reading={readingText}
              canPrev={sceneStep > 1}
              canNext={sceneStep < maxSceneCount}
              onPrev={() => {
                playStepTap();
                setSceneState({ key: canvasKey, step: Math.max(1, sceneStep - 1) });
              }}
              onNext={() => {
                playStepTap();
                setSceneState({ key: canvasKey, step: Math.min(maxSceneCount, sceneStep + 1) });
              }}
              prevLabel="Previous scene"
              nextLabel="Next scene"
              keyboardEnabled={keyboardNavEnabled}
            />
          ))}
        </div>
      )}
    </div>
  );
}
