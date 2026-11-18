import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { splitForScreen } from "@/lib/speech/split-reply-into-speech-chunks";
import { TeachingBlocks } from "./teaching-blocks";

export interface LocalTurn { userText: string; assistantText: string }

export function readLocalTurns(key: string): LocalTurn[] {
  try {
    const items = JSON.parse(localStorage.getItem(key) ?? "[]");
    return Array.isArray(items) ? items.filter(t => t && typeof t.userText === "string" && typeof t.assistantText === "string") : [];
  } catch (error) {
    console.warn("[ConversationHistory] could not read history", error);
    return [];
  }
}

/** Earlier turns above the live reply. While following, keeps the word being spoken (or the end) in view. */
export function ConversationHistory({ history, children, live }: { history: LocalTurn[]; children: ReactNode; live: string }) {
  const box = useRef<HTMLDivElement>(null);
  const ownScroll = useRef(false);
  const [following, setFollowing] = useState(true);
  useLayoutEffect(() => {
    const el = box.current;
    if (!following || !el) return;
    const word = el.querySelector<HTMLElement>('[data-state="saying"]');
    const wanted = word
      ? el.scrollTop + word.getBoundingClientRect().top - el.getBoundingClientRect().top - el.clientHeight / 2
      : el.scrollHeight;
    const target = Math.max(0, Math.min(wanted, el.scrollHeight - el.clientHeight));
    if (Math.abs(el.scrollTop - target) < 1) return;
    ownScroll.current = true;
    el.scrollTop = target;
  }, [following, live, history]);
  return <div className="relative w-full">
    <div ref={box} role="region" aria-label="Conversation" tabIndex={0} className="max-h-[36dvh] overflow-auto overscroll-contain"
      onScroll={e => {
        if (ownScroll.current) { ownScroll.current = false; return; }
        const el = e.currentTarget;
        setFollowing(el.scrollHeight - el.scrollTop - el.clientHeight < 16);
      }}>
      {history.map((turn, i) => {
        const { spoken, shown } = splitForScreen(turn.assistantText);
        return <article key={i} className="mb-4 text-left text-sm">
          <p className="font-medium">{turn.userText}</p><p className="whitespace-pre-wrap">{spoken}</p>
          {shown && <TeachingBlocks text={shown} />}
        </article>;
      })}
      {children}
    </div>
    {!following && <button type="button" className="absolute bottom-1 right-2 rounded-full bg-card px-3 py-1 text-xs shadow" onClick={() => setFollowing(true)}>Back to live</button>}
  </div>;
}
