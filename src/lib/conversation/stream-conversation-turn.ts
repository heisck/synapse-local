"use client";

/**
 * Runs one conversation turn from `/api/conversation/stream` SSE events into `SpeechFeed`
 * and Pocket TTS playback, measuring `timeToFirstTextMs` and `timeToFirstAudioMs`.
 */

import type { WorkspaceUiCommand } from "../tools/workspace-tools";
import {
  DEFAULT_HELPER_VOICE,
  PcmQueue,
  VoiceHelperError,
  speakSpeechFeedWithPocketTts,
} from "../speech/pocket-tts-client";
import { SpeechFeed } from "../speech/split-reply-into-speech-chunks";

export interface TurnTimings {
  timeToFirstTextMs: number | null;
  timeToFirstAudioMs: number | null;
  totalMs: number;
}

export interface ConversationTurnOptions {
  providerId: string;
  model: string;
  prompt: string;
  sessionId?: string;
  workspaceTools?: boolean;
  workspaceSessionKey?: string;
  voice?: string;
  speak?: boolean;
  signal?: AbortSignal;
  fetchImpl?: typeof fetch;
  helperBaseUrl?: string;
  origin?: string;
  queue?: PcmQueue;
  onText?: (text: string) => void;
  onShown?: (shown: string) => void;
  onToolCommand?: (command: WorkspaceUiCommand) => void;
  onTimings?: (timings: TurnTimings) => void;
  onSpeechWarning?: (message: string) => void;
}

export interface ConversationTurnResult {
  text: string;
  shown: string;
  sessionId: string | null;
  timings: TurnTimings;
  stopped: boolean;
}

export interface SseEvent {
  event: string;
  data: string;
}

/** Parses complete Server-Sent Event blocks from a chunked UTF-8 byte stream. */
export async function* readServerSentEvents(body: ReadableStream<Uint8Array>): AsyncGenerator<SseEvent> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";

  const parseBlock = (block: string): SseEvent | null => {
    let event = "message";
    const dataLines: string[] = [];
    for (const rawLine of block.split(/\r?\n/)) {
      if (!rawLine || rawLine.startsWith(":")) continue;
      if (rawLine.startsWith("event:")) event = rawLine.slice(6).trim();
      else if (rawLine.startsWith("data:")) dataLines.push(rawLine.slice(5).trimStart());
    }
    return dataLines.length ? { event, data: dataLines.join("\n") } : null;
  };

  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const parts = buffer.split(/\r?\n\r?\n/);
      buffer = parts.pop() ?? "";
      for (const part of parts) {
        const parsed = parseBlock(part);
        if (parsed) yield parsed;
      }
    }
    buffer += decoder.decode();
    if (buffer.trim()) {
      const parsed = parseBlock(buffer);
      if (parsed) yield parsed;
    }
  } finally {
    reader.releaseLock();
  }
}

export async function runConversationTurn(options: ConversationTurnOptions): Promise<ConversationTurnResult> {
  const {
    providerId,
    model,
    prompt,
    sessionId,
    voice = DEFAULT_HELPER_VOICE,
    speak = true,
    signal,
    fetchImpl = fetch,
    helperBaseUrl,
    origin,
  } = options;

  const startedAt = performance.now();
  const timings: TurnTimings = { timeToFirstTextMs: null, timeToFirstAudioMs: null, totalMs: 0 };

  const response = await fetchImpl("/api/conversation/stream", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      providerId,
      model,
      prompt,
      ...(sessionId ? { sessionId } : {}),
      ...(options.workspaceTools ? { workspaceTools: true } : {}),
      ...(options.workspaceSessionKey ? { workspaceSessionKey: options.workspaceSessionKey } : {}),
    }),
    signal,
  });

  if (!response.ok || !response.body) {
    const payload = (await response.json().catch(() => ({}))) as { error?: unknown };
    const message = typeof payload.error === "string" ? payload.error : `Request failed (${response.status}).`;
    throw new Error(message);
  }

  const feed = new SpeechFeed();
  let fullText = "";
  let nextSessionId: string | null = sessionId ?? null;
  let streamError: string | null = null;

  const speechPromise = speak
    ? speakSpeechFeedWithPocketTts(feed, {
        voice,
        signal,
        queue: options.queue,
        fetchImpl,
        baseUrl: helperBaseUrl,
        origin,
        onFirstAudio: () => {
          timings.timeToFirstAudioMs = Math.round(performance.now() - startedAt);
          console.info("[VoiceTurn] first audio", { providerId, model, timeToFirstAudioMs: timings.timeToFirstAudioMs });
          options.onTimings?.({ ...timings });
        },
      }).catch((error: unknown) => {
        if (signal?.aborted) return { chunksSpoken: 0, stopped: true };
        const message = error instanceof VoiceHelperError ? error.message : "Could not speak the reply.";
        console.warn("[VoiceTurn] speech stopped, keeping text stream", { providerId, error: message });
        options.onSpeechWarning?.(message);
        return { chunksSpoken: 0, stopped: true };
      })
    : Promise.resolve({ chunksSpoken: 0, stopped: false });

  let readError: unknown = null;
  try {
    for await (const sse of readServerSentEvents(response.body)) {
      if (signal?.aborted) break;
      const payload = JSON.parse(sse.data) as { text?: unknown; sessionId?: unknown; message?: unknown; type?: unknown };
      if (sse.event === "tool" && typeof payload.type === "string") {
        options.onToolCommand?.(payload as unknown as WorkspaceUiCommand);
      } else if (sse.event === "text" && typeof payload.text === "string") {
        if (timings.timeToFirstTextMs === null) {
          timings.timeToFirstTextMs = Math.round(performance.now() - startedAt);
          console.info("[VoiceTurn] first text", { providerId, model, timeToFirstTextMs: timings.timeToFirstTextMs });
          options.onTimings?.({ ...timings });
        }
        fullText += payload.text;
        feed.push(payload.text);
        options.onText?.(fullText);
        options.onShown?.(feed.caption.shown);
      } else if (sse.event === "done") {
        nextSessionId = typeof payload.sessionId === "string" ? payload.sessionId : nextSessionId;
      } else if (sse.event === "error") {
        streamError = typeof payload.message === "string" ? payload.message : "Provider failed.";
      }
    }
  } catch (caught) {
    if (!signal?.aborted) readError = caught;
  } finally {
    feed.finish();
  }

  await speechPromise;
  if (readError) throw readError;
  timings.totalMs = Math.round(performance.now() - startedAt);
  options.onTimings?.({ ...timings });
  console.info("[VoiceTurn] done", { providerId, model, ...timings, replyChars: fullText.length });

  if (streamError) throw new Error(streamError);

  return {
    text: fullText,
    shown: feed.caption.shown,
    sessionId: nextSessionId,
    timings,
    stopped: Boolean(signal?.aborted),
  };
}
