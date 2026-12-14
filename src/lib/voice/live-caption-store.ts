import { createValueStore, sameFields, type ValueStore } from "@/lib/state/create-value-store";

/** The caption values that change many times a second while a reply streams and is spoken. */
export interface LiveCaption {
  /** The reply as it streams, one update per token. */
  text: string;
  /** What the learner is saying, recognised while they still talk. */
  hearing: string;
  /** The word being said, or -1 before the first. Only moves forward within a reply. */
  spokenWord: number;
}

export interface LiveCaptionStore extends ValueStore<LiveCaption> {
  setText(text: string): void;
  setHearing(hearing: string): void;
  /** Moves the spoken word forward; an earlier index is ignored so the highlight never steps back. */
  raiseSpokenWord(index: number): void;
  resetSpokenWord(): void;
}

/**
 * Holds the fast-changing caption values outside Voice mode's state, so a new token or a new spoken word re-renders
 * only the caption that shows it, not the whole board with its widgets.
 */
export function createLiveCaptionStore(): LiveCaptionStore {
  const store = createValueStore<LiveCaption>({ text: "", hearing: "", spokenWord: -1 }, sameFields);
  return {
    ...store,
    setText: (text) => store.set((caption) => ({ ...caption, text })),
    setHearing: (hearing) => store.set((caption) => ({ ...caption, hearing })),
    raiseSpokenWord: (index) => store.set((caption) => ({ ...caption, spokenWord: Math.max(caption.spokenWord, index) })),
    resetSpokenWord: () => store.set((caption) => ({ ...caption, spokenWord: -1 })),
  };
}
