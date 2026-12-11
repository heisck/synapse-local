import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { splitForScreen } from "@/lib/speech/split-reply-into-speech-chunks";
import { TeachingBlocks } from "./teaching-blocks";

export interface LocalTurn { userText: string; assistantText: string }

/** Where a workstation's spoken turns are kept in this browser. */
export const historyKeyFor = (workstationId: string | null | undefined) => `synapse-local:history:${workstationId ?? "voice"}`;

/** Deletes a workstation's local history. Its model context and layout are separate and stay. */
export const HISTORY_CLEARED_EVENT = "synapse-local:history-cleared";

export function clearLocalTurns(key: string): boolean {
  try {
    localStorage.removeItem(key);
    // An open voice screen showing this history empties at once.
    window.dispatchEvent(new CustomEvent(HISTORY_CLEARED_EVENT, { detail: key }));
    return true;
  } catch (error) {
    console.error("[ConversationHistory] could not clear history", error);
    return false;
  }
}

export function readLocalTurns(key: string): LocalTurn[] {
  try {
    const items = JSON.parse(localStorage.getItem(key) ?? "[]");
    return Array.isArray(items) ? items.filter(t => t && typeof t.userText === "string" && typeof t.assistantText === "string") : [];
  } catch (error) {
    console.warn("[ConversationHistory] could not read history", error);
    return [];
  }
}

/**
 * Earlier turns above the live reply, opened from the caption card. Opens at the end and never scrolls by itself
 * (owner, 2026-12-11: following every word was "not good"); when newer words arrive below while the learner reads
 * further up, a button offers them.
 */
export function ConversationHistory({ history, children }: { history: LocalTurn[]; children?: ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  const [below, setBelow] = useState(false);
  const measure = () => {
    const el = box.current;
    if (el) setBelow(el.scrollHeight - el.scrollTop - el.clientHeight > 16);
  };
  useLayoutEffect(() => {
    const el = box.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, []);
  useLayoutEffect(measure);
  return <div className="relative w-full">
    <div ref={box} role="region" aria-label="Conversation" tabIndex={0} onScroll={measure}
      className="max-h-[40dvh] overflow-y-auto overflow-x-hidden overscroll-contain text-left [overflow-wrap:anywhere]">
      {history.map((turn, i) => {
        const { spoken, shown } = splitForScreen(turn.assistantText);
        return <article key={i} className="mb-4 space-y-1 text-sm">
          <p className="ml-auto w-fit max-w-[85%] rounded-2xl bg-muted px-3 py-1.5 text-muted-foreground">{turn.userText}</p>
          <p className="whitespace-pre-wrap">{spoken}</p>
          {shown && <TeachingBlocks text={shown} />}
        </article>;
      })}
      {children}
    </div>
    {below && <button type="button" className="absolute bottom-1 left-1/2 h-8 -translate-x-1/2 rounded-full border border-border bg-card px-3 text-xs font-medium shadow-sm pointer-coarse:h-11"
      onClick={() => { if (box.current) box.current.scrollTop = box.current.scrollHeight; measure(); }}>Newer words below</button>}
  </div>;
}
