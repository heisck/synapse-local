/**
 * Voice screen layout preferences, persisted per browser via localStorage and
 * observed through `useSyncExternalStore`. Ported from Synapse (`voiceScreen.ts`).
 */

import type { SpeechPace } from "@/lib/speech/pocket-tts-client";

export type VoiceLayout = "visual-top" | "text-top" | "visual-left" | "visual-right";
export type VisualSize = "balanced" | "large";
export type MascotCorner = "top-left" | "top-right" | "bottom-left" | "bottom-right";
/** Slide box width: a share of the screen in percent, "content" to wrap the page, or null for the layout's own. */
export type VisualWidth = number | "content" | null;

export const MASCOT_CORNERS: readonly MascotCorner[] = ["top-left", "top-right", "bottom-left", "bottom-right"];
export const VISUAL_WIDTH_RANGE = { min: 20, max: 90 } as const;

export interface VoiceScreenPrefs {
  pace: SpeechPace;
  layout: VoiceLayout;
  size: VisualSize;
  showText: boolean;
  followWords: boolean;
  showControls: boolean;
  visualWidth: VisualWidth;
  mascotCorner: MascotCorner;
  /**
   * The tutor offers a quick quiz aloud when a topic ends and builds it only on a yes (decision 40). Off by default; a
   * new name from "quizAfterTopic" so the old default-on value saved with every other setting does not carry over.
   */
  offerQuiz: boolean;
  /** Two models per turn (decision 16): a fast talker answers aloud while the chosen model builds. Off until evals pass. */
  fastReplies: boolean;
  /**
   * Phase 8 decision 11: the chosen model talks while a second session of it builds, and each part shows when the voice
   * reaches it. Off until the live check (P6) passes.
   */
  partsMode: boolean;
  /**
   * The learner hid the document's slides with the Slides option (phase 7). It sticks, per document: the tutor may
   * still turn the page, but only the learner shows the slides again (2026-12-10: the model kept bringing them back).
   */
  hideSlides: boolean;
}

const VOICE_LAYOUTS: readonly VoiceLayout[] = [
  "visual-top",
  "text-top",
  "visual-left",
  "visual-right",
];
const VISUAL_SIZES: readonly VisualSize[] = ["balanced", "large"];

export const DEFAULT_VOICE_SCREEN: VoiceScreenPrefs = {
  pace: "gentle",
  layout: "visual-top",
  size: "balanced",
  showText: true,
  followWords: true,
  showControls: true,
  visualWidth: null,
  mascotCorner: "bottom-left",
  offerQuiz: false,
  fastReplies: false,
  partsMode: false,
  hideSlides: false,
};

function parseVisualWidth(value: unknown): VisualWidth {
  if (value === "content") return "content";
  if (typeof value === "number" && Number.isFinite(value)) {
    return Math.round(Math.min(VISUAL_WIDTH_RANGE.max, Math.max(VISUAL_WIDTH_RANGE.min, value)));
  }
  return null;
}

const KEY = "synapse-local-voice-screen";
const listeners = new Set<() => void>();
let cached: { raw: string | null; prefs: VoiceScreenPrefs } | null = null;
let warnedBlocked = false;

function parse(raw: string | null): VoiceScreenPrefs {
  if (!raw) return DEFAULT_VOICE_SCREEN;
  try {
    const saved = JSON.parse(raw) as Partial<Record<keyof VoiceScreenPrefs, unknown>>;
    return {
      pace: saved.pace === "slow" || saved.pace === "original" ? saved.pace : DEFAULT_VOICE_SCREEN.pace,
      layout: VOICE_LAYOUTS.includes(saved.layout as VoiceLayout)
        ? (saved.layout as VoiceLayout)
        : DEFAULT_VOICE_SCREEN.layout,
      size: VISUAL_SIZES.includes(saved.size as VisualSize)
        ? (saved.size as VisualSize)
        : DEFAULT_VOICE_SCREEN.size,
      showText: typeof saved.showText === "boolean" ? saved.showText : DEFAULT_VOICE_SCREEN.showText,
      followWords:
        typeof saved.followWords === "boolean" ? saved.followWords : DEFAULT_VOICE_SCREEN.followWords,
      showControls:
        typeof saved.showControls === "boolean" ? saved.showControls : DEFAULT_VOICE_SCREEN.showControls,
      visualWidth: parseVisualWidth(saved.visualWidth),
      mascotCorner: MASCOT_CORNERS.includes(saved.mascotCorner as MascotCorner)
        ? (saved.mascotCorner as MascotCorner)
        : DEFAULT_VOICE_SCREEN.mascotCorner,
      offerQuiz: typeof saved.offerQuiz === "boolean" ? saved.offerQuiz : DEFAULT_VOICE_SCREEN.offerQuiz,
      fastReplies: typeof saved.fastReplies === "boolean" ? saved.fastReplies : DEFAULT_VOICE_SCREEN.fastReplies,
      partsMode: typeof saved.partsMode === "boolean" ? saved.partsMode : DEFAULT_VOICE_SCREEN.partsMode,
      hideSlides: typeof saved.hideSlides === "boolean" ? saved.hideSlides : DEFAULT_VOICE_SCREEN.hideSlides,
    };
  } catch (error) {
    console.warn("[VoiceScreen] the stored layout could not be read; using the default.", error);
    return DEFAULT_VOICE_SCREEN;
  }
}

export function readVoiceScreen(): VoiceScreenPrefs {
  if (typeof window === "undefined") return DEFAULT_VOICE_SCREEN;
  let raw: string | null = null;
  try {
    raw = window.localStorage.getItem(KEY);
  } catch (error) {
    if (!warnedBlocked) {
      warnedBlocked = true;
      console.warn("[VoiceScreen] storage is blocked; using the default layout", error);
    }
  }
  if (cached?.raw !== raw) cached = { raw, prefs: parse(raw) };
  return cached.prefs;
}

export function saveVoiceScreen(change: Partial<VoiceScreenPrefs>): void {
  const next = { ...readVoiceScreen(), ...change };
  if (typeof window !== "undefined") {
    try {
      const raw = JSON.stringify(next);
      window.localStorage.setItem(KEY, raw);
      cached = { raw, prefs: next };
    } catch (error) {
      console.warn("[VoiceScreen] could not save the layout; it will not persist.", error);
      cached = { raw: cached?.raw ?? null, prefs: next };
    }
  }
  listeners.forEach((listener) => listener());
}

export function subscribeVoiceScreen(listener: () => void): () => void {
  if (typeof window === "undefined") return () => undefined;
  listeners.add(listener);
  const onStorage = (event: StorageEvent) => {
    if (event.key === KEY) listener();
  };
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", onStorage);
  };
}

/**
 * Gives one workstation its own layout: loads the layout saved for it (if any) now, then saves every later
 * change under its id. Returns the unsubscribe function.
 */
export function keepVoiceScreenFor(workstationId: string): () => void {
  const key = `${KEY}:${workstationId}`;
  try {
    const saved = window.localStorage.getItem(key);
    if (saved) saveVoiceScreen(parse(saved));
    // A new document keeps the current layout but shows its own slides: hiding them is a per-document choice
    // (decision 6), and the last document's hidden slides were carried into the next one (phase 7 review).
    else if (readVoiceScreen().hideSlides) saveVoiceScreen({ hideSlides: false });
  } catch (error) {
    console.warn("[VoiceScreen] could not read this workstation's layout; keeping the current one.", error);
  }
  return subscribeVoiceScreen(() => {
    try {
      window.localStorage.setItem(key, JSON.stringify(readVoiceScreen()));
    } catch (error) {
      console.warn("[VoiceScreen] could not save this workstation's layout.", error);
    }
  });
}
