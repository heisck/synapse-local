import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { splitForScreen } from "@/lib/speech/split-reply-into-speech-chunks";
import { TeachingBlocks } from "./teaching-blocks";
import type { LocalTurn } from "@/lib/conversation/local-turn-history";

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
