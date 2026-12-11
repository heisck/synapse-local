"use client";

import { useState } from "react";
import { History, X } from "lucide-react";
import { ConversationHistory, type LocalTurn } from "@/components/workspace/conversation-history";
import { TeachingBlocks } from "@/components/workspace/teaching-blocks";
import { captionWindow } from "@/lib/voice/caption-window";
import { cn } from "@/lib/utils";

const displayWord = (word: string) => word.replace(/[*_#`~]/g, "") || word;

/**
 * What is being said, shown like subtitles in a compact card (owner, 2026-12-11: the reply strip was "always stuck at
 * the bottom", left aligned with empty space to its right, and followed every word). It shows the sentence being said
 * and the one before it, centred, and moves a sentence at a time; what the learner said sits above it as a small
 * bubble. Earlier turns open on request, and never scroll by themselves.
 */
export function CaptionCard({
  text,
  words,
  current,
  userText,
  listening,
  history,
  shown,
}: {
  /** The reply as it streams. */
  text: string;
  /** The reply's spoken words, when read-along timing is known. */
  words: readonly string[];
  /** The word being said, or null when the words are not followed. */
  current: number | null;
  /** What the learner just said. */
  userText?: string;
  listening?: boolean;
  /** Earlier turns, shown when the learner opens the transcript. */
  history: LocalTurn[];
  /** Parts of the reply meant to be read, not heard (code, equations). */
  shown?: string;
}) {
  const [open, setOpen] = useState(false);
  const all = words.length ? words : text.split(/\s+/).filter(Boolean);
  const range = captionWindow(all, current);

  return (
    <div className="flex flex-col gap-2" data-caption-card="" data-open={open || undefined}>
      <div className="flex items-start justify-end gap-2">
        {userText ? (
          <p className="mr-auto line-clamp-2 max-w-[85%] rounded-2xl bg-muted px-3 py-1.5 text-sm text-muted-foreground" data-learner-words="">
            {userText}
          </p>
        ) : listening ? (
          <p className="mr-auto text-xs font-medium text-primary motion-safe:animate-pulse">Listening to you…</p>
        ) : null}
        {(history.length > 0 || open) && (
          <button
            type="button"
            onClick={() => setOpen((was) => !was)}
            aria-expanded={open}
            className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full px-2.5 text-xs font-medium text-muted-foreground hover:bg-muted hover:text-foreground pointer-coarse:h-11"
          >
            {open ? <X className="size-3.5" aria-hidden /> : <History className="size-3.5" aria-hidden />}
            {open ? "Close" : "Transcript"}
          </button>
        )}
      </div>
      {open ? (
        <ConversationHistory history={history}>
          {text && <p className="whitespace-pre-wrap text-sm">{text}</p>}
        </ConversationHistory>
      ) : (
        text && (
          <div data-testid="reply-words" data-following={current !== null} className="text-center">
            <p className="sr-only">{all.join(" ")}</p>
            <p aria-hidden className="text-balance text-base leading-relaxed sm:text-lg">
              {all.slice(range.start, range.end).map((word, offset) => {
                const index = range.start + offset;
                return (
                  <span key={index}>
                    <span
                      data-word={index}
                      data-state={current === null ? undefined : index < current ? "said" : index === current ? "saying" : "ahead"}
                      className={cn(
                        "rounded-md transition-colors duration-150 motion-reduce:transition-none",
                        index < range.sentenceStart && "text-muted-foreground",
                        index === current && "bg-primary/15 text-primary",
                      )}
                    >
                      {displayWord(word)}
                    </span>
                    {offset < range.end - range.start - 1 ? " " : null}
                  </span>
                );
              })}
            </p>
          </div>
        )
      )}
      {!open && shown && (
        <div className="max-h-[40dvh] overflow-auto">
          <TeachingBlocks text={shown} />
        </div>
      )}
    </div>
  );
}
