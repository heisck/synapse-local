"use client";

/**
 * Voice screen layout preferences, persisted per browser via localStorage and
 * observed through `useSyncExternalStore`. Ported from Synapse (`voiceScreen.ts`).
 */

export type VoiceLayout = "visual-top" | "text-top" | "visual-left" | "visual-right";
export type VisualSize = "balanced" | "large";

export interface VoiceScreenPrefs {
  layout: VoiceLayout;
  size: VisualSize;
  showText: boolean;
  followWords: boolean;
  showControls: boolean;
}

export const VOICE_LAYOUTS: readonly VoiceLayout[] = [
  "visual-top",
  "text-top",
  "visual-left",
  "visual-right",
];
export const VISUAL_SIZES: readonly VisualSize[] = ["balanced", "large"];

export const DEFAULT_VOICE_SCREEN: VoiceScreenPrefs = {
  layout: "visual-top",
  size: "balanced",
  showText: true,
  followWords: true,
  showControls: true,
};

const KEY = "synapse-local-voice-screen";
const listeners = new Set<() => void>();
let cached: { raw: string | null; prefs: VoiceScreenPrefs } | null = null;
let warnedBlocked = false;

function parse(raw: string | null): VoiceScreenPrefs {
  if (!raw) return DEFAULT_VOICE_SCREEN;
  try {
    const saved = JSON.parse(raw) as Partial<Record<keyof VoiceScreenPrefs, unknown>>;
    return {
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
