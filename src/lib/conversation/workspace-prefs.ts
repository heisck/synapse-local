"use client";

import type { ProviderId } from "@/lib/providers/detect-installed-provider-clis";

const VALID_PROVIDER_IDS: readonly ProviderId[] = ["claude-code", "codex", "antigravity", "gemini-cli"];
import {
  DEFAULT_HELPER_VOICE,
  DEFAULT_SPEECH_ENGINE,
  SPEECH_ENGINES,
  defaultVoiceForEngine,
  voicesForEngine,
  type SpeechEngineId,
} from "@/lib/speech/pocket-tts-client";

export interface WorkspacePrefs {
  providerId: ProviderId;
  modelsByProvider: Partial<Record<ProviderId, string>>;
  sessionIdsByKey: Record<string, string>;
  speechEngine: SpeechEngineId;
  voice: string;
}

export const DEFAULT_WORKSPACE_PREFS: WorkspacePrefs = {
  providerId: "claude-code",
  modelsByProvider: { "claude-code": "haiku" },
  sessionIdsByKey: {},
  speechEngine: DEFAULT_SPEECH_ENGINE,
  voice: DEFAULT_HELPER_VOICE,
};

const STORAGE_KEY = "synapse-local:workspace";
const MAX_SAVED_SESSIONS = 8;
const listeners = new Set<() => void>();
let cached: { raw: string | null; prefs: WorkspacePrefs } | null = null;

/** One saved conversation per provider, model and reply style: Talk & build's voice has other tools (phase 8 review). */
export function sessionKeyFor(providerId: ProviderId, model: string, style: { partsMode?: boolean } = {}): string {
  return `${providerId}:${model.trim()}${style.partsMode ? ":parts" : ""}`;
}

function clampSessions(raw: unknown): Record<string, string> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const entries = Object.entries(raw).filter(
    (entry): entry is [string, string] =>
      typeof entry[0] === "string" && typeof entry[1] === "string" && entry[1].length > 0,
  );
  return Object.fromEntries(entries.slice(-MAX_SAVED_SESSIONS));
}

function parsePrefs(raw: string | null): WorkspacePrefs {
  if (!raw) return DEFAULT_WORKSPACE_PREFS;
  try {
    const saved = JSON.parse(raw) as Partial<Record<keyof WorkspacePrefs, unknown>>;
    const providerId = VALID_PROVIDER_IDS.includes(saved.providerId as ProviderId)
      ? (saved.providerId as ProviderId)
      : DEFAULT_WORKSPACE_PREFS.providerId;
    const speechEngine = SPEECH_ENGINES.some((e) => e.id === saved.speechEngine)
      ? (saved.speechEngine as SpeechEngineId)
      : DEFAULT_SPEECH_ENGINE;
    const validVoices = voicesForEngine(speechEngine);
    const voice =
      typeof saved.voice === "string" && validVoices.includes(saved.voice)
        ? saved.voice
        : defaultVoiceForEngine(speechEngine);

    const modelsByProvider: Partial<Record<ProviderId, string>> = { ...DEFAULT_WORKSPACE_PREFS.modelsByProvider };
    if (saved.modelsByProvider && typeof saved.modelsByProvider === "object" && !Array.isArray(saved.modelsByProvider)) {
      for (const [key, value] of Object.entries(saved.modelsByProvider)) {
        if (VALID_PROVIDER_IDS.includes(key as ProviderId) && typeof value === "string" && value.trim()) {
          modelsByProvider[key as ProviderId] = value.trim();
        }
      }
    }

    return {
      providerId,
      modelsByProvider,
      sessionIdsByKey: clampSessions(saved.sessionIdsByKey),
      speechEngine,
      voice,
    };
  } catch {
    return DEFAULT_WORKSPACE_PREFS;
  }
}

export function readWorkspacePrefs(): WorkspacePrefs {
  if (typeof window === "undefined") return DEFAULT_WORKSPACE_PREFS;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (cached && cached.raw === raw) return cached.prefs;
    const prefs = parsePrefs(raw);
    cached = { raw, prefs };
    return prefs;
  } catch {
    return DEFAULT_WORKSPACE_PREFS;
  }
}

export function updateWorkspacePrefs(updater: (prev: WorkspacePrefs) => WorkspacePrefs): void {
  const prev = readWorkspacePrefs();
  const nextRaw = updater(prev);
  const next: WorkspacePrefs = {
    ...nextRaw,
    sessionIdsByKey: clampSessions(nextRaw.sessionIdsByKey),
  };
  const serialized = JSON.stringify(next);
  cached = { raw: serialized, prefs: next };
  if (typeof window !== "undefined") {
    try {
      window.localStorage.setItem(STORAGE_KEY, serialized);
    } catch {
      /* ignore quota/private-mode storage failure */
    }
  }
  for (const listener of listeners) listener();
}

export function subscribeWorkspacePrefs(listener: () => void): () => void {
  listeners.add(listener);
  if (typeof window === "undefined") return () => listeners.delete(listener);
  const onStorage = (event: StorageEvent) => {
    if (event.key === STORAGE_KEY) {
      cached = null;
      listener();
    }
  };
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", onStorage);
  };
}
