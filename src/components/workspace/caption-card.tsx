"use client";

import { useState } from "react";
import { History, X } from "lucide-react";
import { ConversationHistory } from "@/components/workspace/conversation-history";
import type { LocalTurn } from "@/lib/conversation/local-turn-history";
import { TeachingBlocks } from "@/components/workspace/teaching-blocks";
import { captionWindow } from "@/lib/voice/caption-window";
import { cn } from "@/lib/utils";

const displayWord = (word: string) => word.replace(/[*_#`~]/g, "") || word;

/**
 * What is being said, shown like subtitles in a compact card (owner, 2026-12-11: the reply strip was "always stuck at
 * the bottom", left aligned with empty space to its right, and followed every word). It shows the sentence being said
 * and the one before it, centred, and moves a sentence at a time. Order, top to bottom (owner, 2026-12-12): the
 * Transcript button; what the learner is saying, live, while they talk (it folds away once the reply starts, and the
 * Transcript button shows it again); then the reply. Earlier turns never scroll by themselves.
 */
export function CaptionCard({
  text,
  words,
  current,
  userText,
  hearing,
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
  /** What the learner is saying, recognised while they still talk. */
  hearing?: string;
  listening?: boolean;
  /** Earlier turns, shown when the learner opens the transcript. */
  history: LocalTurn[];
  /** Parts of the reply meant to be read, not heard (code, equations). */
  shown?: string;
}) {
  const [open, setOpen] = useState(false);
  const all = words.length ? words : text.split(/\s+/).filter(Boolean);
  const range = captionWindow(all, current);
  // The learner's words show while they talk and until the reply starts; then they fold into the transcript.
  const learner = hearing || (!text ? userText : undefined);

  return (
    <div className="flex flex-col gap-2" data-caption-card="" data-open={open || undefined}>
      {(history.length > 0 || open || learner || userText || listening) && (
        <button
          type="button"
          onClick={() => setOpen((was) => !was)}
          aria-expanded={open}
          className="-ml-1 inline-flex h-8 w-fit shrink-0 items-center gap-1.5 rounded-full px-2.5 text-xs font-medium text-muted-foreground hover:bg-muted hover:text-foreground pointer-coarse:h-11"
        >
          {open ? <X className="size-3.5" aria-hidden /> : <History className="size-3.5" aria-hidden />}
          {open ? "Close" : "Transcript"}
        </button>
      )}
      {!open && (learner ? (
        <p
          className="w-fit max-w-full rounded-2xl bg-muted px-3 py-1.5 text-sm text-muted-foreground"
          data-learner-words=""
          data-live={hearing ? "" : undefined}
          data-caption-words={text ? undefined : ""}
          // Read out the settled words once, not every guess made while the learner still talks.
          aria-live={hearing ? "off" : "polite"}
        >
          {learner}
        </p>
      ) : listening && !text ? (
        <p className="text-xs font-medium text-primary motion-safe:animate-pulse">Listening to you…</p>
      ) : null)}
      {open ? (
        <ConversationHistory history={history}>
          {userText && <p className="ml-auto w-fit max-w-[85%] rounded-2xl bg-muted px-3 py-1.5 text-sm text-muted-foreground">{userText}</p>}
          {text && <p className="whitespace-pre-wrap text-sm">{text}</p>}
        </ConversationHistory>
      ) : (
        text && (
          <div data-testid="reply-words" data-caption-words="" data-following={current !== null} className="text-center">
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
        <div className="max-h-[40dvh] overflow-auto" data-caption-shown="">
          <TeachingBlocks text={shown} />
        </div>
      )}
    </div>
  );
}
