"use client";

import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { ArrowUp, Keyboard, Mic, Volume2, VolumeX, X } from "lucide-react";
import { helperSpeechStream, PcmQueue, type SpeechEngineId } from "@/lib/speech/pocket-tts-client";
import { toSpeakableText } from "@/lib/speech/split-reply-into-speech-chunks";
import { readVoiceScreen } from "@/lib/voice/voice-screen";
import { cn } from "@/lib/utils";

interface LessonControls {
  narrating: boolean;
  toggleNarration: () => void;
  speak: () => void;
  type: () => void;
  onError: (message: string) => void;
  engine?: SpeechEngineId;
  voice?: string;
}

export const PlanControlsContext = createContext<LessonControls | null>(null);
const circle = "inline-flex size-10 shrink-0 cursor-pointer items-center justify-center rounded-full border border-border bg-card text-foreground shadow-xs hover:bg-accent disabled:opacity-40 focus-visible:ring-2 focus-visible:ring-primary";

export function PlanLessonControls({ children, reading, active }: {
  children?: ReactNode;
  reading: string;
  active: boolean;
}) {
  const controls = useContext(PlanControlsContext);
  const { engine, voice, onError } = controls ?? {};
  const text = active && controls?.narrating ? toSpeakableText(reading.replaceAll("$$", "$")) : "";
  useEffect(() => {
    if (!text || !onError) return;
    const controller = new AbortController();
    const { signal } = controller;
    const queue = new PcmQueue();
    async function play() {
      if (!queue.available) throw new Error("Audio playback is unavailable in this browser.");
      const stream = await helperSpeechStream(text, { engine, voice, pace: readVoiceScreen().pace, origin: window.location.origin, signal });
      for await (const chunk of stream.chunks) {
        if (signal.aborted) return;
        queue.enqueue(chunk, stream.sampleRate);
      }
      await queue.drained(signal);
    }
    void play().catch((error: unknown) => {
      if (signal.aborted) return;
      console.error("[PlanNarration] playback failed", error);
      onError(error instanceof Error ? error.message : "Could not read this step aloud.");
    });
    return () => {
      controller.abort();
      queue.close();
    };
  }, [text, engine, voice, onError]);

  if (!controls || !active) return children;
  const label = controls.narrating ? "Stop narration" : "Read steps aloud";
  return (
    <div className="flex items-center justify-center gap-2">
      <button type="button" title={label} aria-label={label} aria-pressed={controls.narrating} onClick={controls.toggleNarration}
        className={cn(circle, controls.narrating && "bg-primary text-primary-foreground hover:bg-primary/90")}>
        {controls.narrating ? <Volume2 size={19} /> : <VolumeX size={19} />}
      </button>
      <button type="button" title="Ask a question (hold Space)" aria-label="Ask Synapse AI" onClick={controls.speak} className={circle}><Mic size={19} /></button>
      {children}
      <button type="button" title="Type a message" aria-label="Type a message" onClick={controls.type} className={circle}><Keyboard size={19} /></button>
    </div>
  );
}

export function PlanQuestionForm({ onSend, onCancel }: { onSend: (question: string) => void; onCancel: () => void }) {
  const [draft, setDraft] = useState("");
  return (
    <form className="flex w-full max-w-md items-center gap-2" onSubmit={(event) => {
      event.preventDefault();
      if (draft.trim()) onSend(draft.trim());
    }}>
      <button type="button" className={circle} aria-label="Cancel typing" onClick={onCancel}><X size={18} /></button>
      <input autoFocus className="h-10 min-w-0 flex-1 rounded-full border border-border bg-background px-4" maxLength={4000}
        aria-label="Message to tutor" placeholder="Ask about this step…" value={draft} onChange={event => setDraft(event.target.value)} />
      <button className={circle} aria-label="Send message" disabled={!draft.trim()}><ArrowUp size={20} /></button>
    </form>
  );
}
