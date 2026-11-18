"use client";

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import { Check, ChevronDown, Mic, RotateCcw, RotateCw, Volume2 } from "lucide-react";
import { SynapseLogo } from "@/components/brand/synapse-logo";
import { SynapseMascot } from "@/components/mascot/synapse-mascot";
import { VoiceMode } from "@/components/voice/voice-mode";
import { WorkstationBar } from "@/components/workspace/workstation-bar";
import type { DetectedProviderCli, ProviderId } from "@/lib/providers/detect-installed-provider-clis";
import type { ProviderModelList } from "@/lib/providers/list-provider-models";
import type { WorkstationRecord } from "@/lib/workstations/workstation-store";
import {
  DEFAULT_SPEECH_ENGINE,
  PcmQueue,
  SPEECH_ENGINES,
  defaultVoiceForEngine,
  helperSpeechStream,
  helperStartCommand,
  probeVoiceHelper,
  voicesForEngine,
  type HelperProbe,
  type SpeechEngineId,
} from "@/lib/speech/pocket-tts-client";
import {
  DEFAULT_WORKSPACE_PREFS,
  readWorkspacePrefs,
  sessionKeyFor,
  subscribeWorkspacePrefs,
  updateWorkspacePrefs,
} from "@/lib/conversation/workspace-prefs";
import { cn } from "@/lib/utils";

const subscribeNoop = () => () => {};
const getClientOrigin = () => window.location.origin;
const getServerOrigin = () => "http://127.0.0.1:3000";

const VOICE_PREVIEW_SAMPLE = "Hi, I am ready whenever you are.";

const FIELD_CLASS =
  "w-full rounded-xl border border-border bg-background/80 px-3 py-2 text-sm text-foreground outline-none transition-colors focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/25 disabled:opacity-50";

/**
 * Bare WiFi status indicator: solid white when connected, filling bottom-up and
 * emptying top-down while connecting or disconnected.
 */
function VoiceHelperWifi({
  ready,
  checking,
}: {
  ready: boolean;
  checking: boolean;
}) {
  const label = ready
    ? "Voice helper ready"
    : checking
      ? "Checking voice helper"
      : "Voice helper offline";
  const animated = !ready;

  return (
    <svg
      viewBox="0 0 24 24"
      className={cn("h-5 w-5 shrink-0", ready ? "text-white" : "text-white/80")}
      role="status"
      aria-label={label}
      data-helper-state={ready ? "ready" : checking ? "checking" : "offline"}
    >
      <title>{label}</title>
      {animated && (
        <style>{`
          @keyframes helperWifiTier1 {
            0%, 10%   { opacity: 0.22; }
            22%, 82%  { opacity: 1; }
            94%, 100% { opacity: 0.22; }
          }
          @keyframes helperWifiTier2 {
            0%, 24%   { opacity: 0.22; }
            36%, 68%  { opacity: 1; }
            80%, 100% { opacity: 0.22; }
          }
          @keyframes helperWifiTier3 {
            0%, 38%   { opacity: 0.22; }
            50%, 54%  { opacity: 1; }
            66%, 100% { opacity: 0.22; }
          }
          .helper-wifi-tier-1 { animation: helperWifiTier1 1.6s ease-in-out infinite; }
          .helper-wifi-tier-2 { animation: helperWifiTier2 1.6s ease-in-out infinite; }
          .helper-wifi-tier-3 { animation: helperWifiTier3 1.6s ease-in-out infinite; }
          @media (prefers-reduced-motion: reduce) {
            .helper-wifi-tier-1, .helper-wifi-tier-2, .helper-wifi-tier-3 {
              animation: none;
              opacity: 0.4;
            }
          }
        `}</style>
      )}
      <circle
        cx={12}
        cy={18.5}
        r={1.9}
        fill="currentColor"
        className={animated ? "helper-wifi-tier-1" : undefined}
      />
      <path
        d="M8.1 14.9a5.5 5.5 0 0 1 7.8 0"
        fill="none"
        stroke="currentColor"
        strokeWidth={2.4}
        strokeLinecap="round"
        className={animated ? "helper-wifi-tier-2" : undefined}
      />
      <path
        d="M4.6 11.4a10.5 10.5 0 0 1 14.8 0"
        fill="none"
        stroke="currentColor"
        strokeWidth={2.4}
        strokeLinecap="round"
        className={animated ? "helper-wifi-tier-3" : undefined}
      />
    </svg>
  );
}

interface PickerItem {
  value: string;
  label: string;
  detail?: string;
  badge?: string;
  action?: ReactNode;
}

/** Button-triggered mini popover window replacing native browser <select> dropdowns. */
function OptionPopover({
  id,
  label,
  triggerText,
  triggerBadge,
  items,
  selectedValue,
  disabled,
  onSelect,
}: {
  id: string;
  label: string;
  triggerText: string;
  triggerBadge?: string;
  items: readonly PickerItem[];
  selectedValue: string;
  disabled?: boolean;
  onSelect: (value: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) setOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.stopPropagation();
        setOpen(false);
      }
    };
    window.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("keydown", onKeyDown, true);
    return () => {
      window.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown, true);
    };
  }, [open]);

  return (
    <div ref={rootRef} className="relative flex-1 min-w-0">
      <button
        id={id}
        type="button"
        aria-label={label}
        aria-haspopup="listbox"
        aria-expanded={open}
        disabled={disabled}
        onClick={() => setOpen((prev) => !prev)}
        className={cn(
          FIELD_CLASS,
          "flex items-center justify-between gap-2 text-left hover:border-primary/40",
        )}
      >
        <span className="flex min-w-0 items-center gap-2">
          <span className="truncate">{triggerText}</span>
          {triggerBadge && (
            <span className="shrink-0 rounded-full bg-primary/15 px-2 py-0.5 text-[10px] font-medium text-primary">
              {triggerBadge}
            </span>
          )}
        </span>
        <ChevronDown
          className={cn("h-4 w-4 shrink-0 text-muted-foreground transition-transform", open && "rotate-180")}
        />
      </button>

      {open && (
        <div
          role="listbox"
          aria-label={label}
          className="absolute left-0 right-0 top-[calc(100%+0.375rem)] z-50 max-h-60 overflow-y-auto rounded-xl border border-border/80 bg-popover p-1.5 text-popover-foreground shadow-xl"
        >
          {items.map((item) => {
            const selected = item.value === selectedValue;
            return (
              <div
                key={item.value}
                className={cn(
                  "flex items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-sm transition-colors hover:bg-accent hover:text-accent-foreground",
                  selected && "bg-accent/70",
                )}
              >
                <button
                  type="button"
                  role="option"
                  aria-selected={selected}
                  onClick={() => {
                    onSelect(item.value);
                    setOpen(false);
                  }}
                  className="flex min-w-0 flex-1 items-center gap-2 text-left"
                >
                  <span className="flex h-4 w-4 shrink-0 items-center justify-center" aria-hidden>
                    {selected ? <Check className="h-3.5 w-3.5 text-primary" /> : null}
                  </span>
                  <span className="flex min-w-0 flex-col">
                    <span className="flex items-center gap-2 truncate font-medium leading-tight">
                      <span className="truncate">{item.label}</span>
                      {item.badge && (
                        <span className="shrink-0 rounded-full bg-primary/15 px-2 py-0.5 text-[10px] font-medium text-primary">
                          {item.badge}
                        </span>
                      )}
                    </span>
                    {item.detail && (
                      <span className="truncate text-xs leading-tight text-muted-foreground">
                        {item.detail}
                      </span>
                    )}
                  </span>
                </button>
                {item.action}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

export function MinimalVoiceWorkspace() {
  const prefs = useSyncExternalStore(
    subscribeWorkspacePrefs,
    readWorkspacePrefs,
    () => DEFAULT_WORKSPACE_PREFS,
  );
  const providerId = prefs.providerId;
  const model = prefs.modelsByProvider[providerId] ?? "";
  const speechEngine = prefs.speechEngine;
  const voice = prefs.voice;

  const [providers, setProviders] = useState<DetectedProviderCli[]>([]);
  const [modelList, setModelList] = useState<ProviderModelList | null>(null);
  const [commandDrafts, setCommandDrafts] = useState<Partial<Record<ProviderId, string>>>({});
  const [commandNotice, setCommandNotice] = useState<string | null>(null);
  const [savingCommand, setSavingCommand] = useState(false);
  const [commandOpen, setCommandOpen] = useState(false);

  const [helperProbe, setHelperProbe] = useState<HelperProbe>({ status: "unreachable" });
  const [checkingHelper, setCheckingHelper] = useState(true);
  const [previewingVoice, setPreviewingVoice] = useState<string | null>(null);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [voiceModeOpen, setVoiceModeOpen] = useState(false);
  const [workstations, setWorkstations] = useState<WorkstationRecord[]>([]);
  const [activeWorkstationId, setActiveWorkstationId] = useState<string | null>(null);

  const modelsRequestRef = useRef(0);
  const previewAbortRef = useRef<AbortController | null>(null);
  const previewQueueRef = useRef<PcmQueue | null>(null);
  const origin = useSyncExternalStore(subscribeNoop, getClientOrigin, getServerOrigin);

  const stopPreview = useCallback(() => {
    previewAbortRef.current?.abort();
    previewAbortRef.current = null;
    previewQueueRef.current?.stop();
  }, []);

  const previewVoice = useCallback(
    async (targetVoice: string) => {
      stopPreview();
      setPreviewError(null);
      setPreviewingVoice(targetVoice);
      const controller = new AbortController();
      previewAbortRef.current = controller;
      const queue = (previewQueueRef.current ??= new PcmQueue());
      if (!queue.available) {
        setPreviewingVoice(null);
        setPreviewError("Audio playback is not available in this browser.");
        return;
      }

      try {
        const stream = await helperSpeechStream(VOICE_PREVIEW_SAMPLE, {
          engine: speechEngine,
          voice: targetVoice,
          origin,
          signal: controller.signal,
        });
        for await (const samples of stream.chunks) {
          if (controller.signal.aborted) break;
          queue.enqueue(samples, stream.sampleRate);
        }
        await queue.drained(controller.signal);
      } catch (error) {
        if (!controller.signal.aborted) {
          setPreviewError(
            error instanceof Error ? error.message : "Could not preview voice.",
          );
        }
      } finally {
        if (previewAbortRef.current === controller) previewAbortRef.current = null;
        setPreviewingVoice((current) => (current === targetVoice ? null : current));
      }
    },
    [origin, speechEngine, stopPreview],
  );

  const checkHelper = useCallback(async () => {
    setCheckingHelper(true);
    try {
      setHelperProbe(await probeVoiceHelper());
    } finally {
      setCheckingHelper(false);
    }
  }, []);

  const applyModels = useCallback((targetId: ProviderId, nextList: ProviderModelList | null) => {
    setModelList(nextList);
    updateWorkspacePrefs((prev) => {
      const current = prev.modelsByProvider[targetId] ?? "";
      const nextModel = nextList?.models.length
        ? (nextList.models.some((item) => item.id === current) ? current : nextList.models[0].id)
        : "";
      if (current === nextModel) return prev;
      const nextModels = { ...prev.modelsByProvider };
      if (nextModel) nextModels[targetId] = nextModel;
      else delete nextModels[targetId];
      return { ...prev, modelsByProvider: nextModels };
    });
  }, []);

  const loadModels = useCallback(
    async (targetId: ProviderId, refresh = false) => {
      const requestId = ++modelsRequestRef.current;
      const response = await fetch(
        `/api/providers/models?providerId=${encodeURIComponent(targetId)}${refresh ? "&refresh=1" : ""}`,
      );
      if (!response.ok || requestId !== modelsRequestRef.current) return;
      const data = (await response.json()) as { modelList: ProviderModelList | null };
      if (requestId !== modelsRequestRef.current) return;
      applyModels(targetId, data.modelList);
    },
    [applyModels],
  );

  useEffect(() => {
    let cancelled = false;
    void fetch("/api/providers")
      .then((res) => (res.ok ? (res.json() as Promise<{ providers: DetectedProviderCli[] }>) : null))
      .then((data) => {
        if (cancelled || !data) return;
        setProviders(data.providers);
        updateWorkspacePrefs((prev) => {
          const stillInstalled = data.providers.find((p) => p.id === prev.providerId && p.installed);
          const nextId = stillInstalled ? prev.providerId : (data.providers.find((p) => p.installed)?.id ?? prev.providerId);
          return nextId === prev.providerId ? prev : { ...prev, providerId: nextId };
        });
      });
    void probeVoiceHelper().then((probe) => {
      if (cancelled) return;
      setHelperProbe(probe);
      setCheckingHelper(false);
    });
    void fetch("/api/workstations")
      .then((res) => (res?.ok ? (res.json() as Promise<{ workstations: WorkstationRecord[]; activeId: string | null }>) : null))
      .then((data) => {
        if (cancelled || !data) return;
        setWorkstations(data.workstations ?? []);
        setActiveWorkstationId(data.activeId ?? null);
      })
      .catch(() => undefined);
    const onFocus = () => {
      void probeVoiceHelper().then((probe) => {
        if (!cancelled) setHelperProbe(probe);
      });
      void loadModels(readWorkspacePrefs().providerId);
    };
    window.addEventListener("focus", onFocus);
    return () => {
      cancelled = true;
      window.removeEventListener("focus", onFocus);
      stopPreview();
      previewQueueRef.current?.close();
      previewQueueRef.current = null;
    };
  }, [loadModels, stopPreview]);

  const activeWorkstation = workstations.find((w) => w.id === activeWorkstationId) ?? null;

  async function refreshWorkstations() {
    const res = await fetch("/api/workstations").catch(() => null);
    if (!res?.ok) return;
    const data = (await res.json()) as { workstations: WorkstationRecord[]; activeId: string | null };
    setWorkstations(data.workstations ?? []);
    setActiveWorkstationId(data.activeId ?? null);
  }

  async function addWorkstation(filePath: string) {
    const res = await fetch("/api/workstations", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ filePath, activate: true }),
    });
    const data = (await res.json().catch(() => ({}))) as { workstation?: WorkstationRecord; error?: string };
    if (!res.ok) throw new Error(data.error ?? "Failed to open local file.");
    await refreshWorkstations();
  }

  async function activateWorkstation(id: string) {
    const res = await fetch(`/api/workstations/${encodeURIComponent(id)}/activate`, { method: "POST" });
    if (res.ok) await refreshWorkstations();
  }

  async function removeWorkstation(id: string) {
    const res = await fetch(`/api/workstations/${encodeURIComponent(id)}`, { method: "DELETE" });
    if (res.ok) await refreshWorkstations();
  }

  const activeProvider = providers.find((p) => p.id === providerId);
  const commandInput = commandDrafts[providerId] ?? activeProvider?.command ?? "";

  useEffect(() => {
    let cancelled = false;
    const requestId = ++modelsRequestRef.current;
    void fetch(`/api/providers/models?providerId=${encodeURIComponent(providerId)}`)
      .then((res) => (res.ok ? (res.json() as Promise<{ modelList: ProviderModelList | null }>) : null))
      .then((data) => {
        if (!cancelled && requestId === modelsRequestRef.current && data) applyModels(providerId, data.modelList);
      });
    return () => {
      cancelled = true;
    };
  }, [providerId, applyModels]);

  async function saveCommand(nextCommand: string | null) {
    setSavingCommand(true);
    setCommandNotice(null);
    try {
      const response = await fetch("/api/providers/command", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ providerId, command: nextCommand }),
      });
      const data = (await response.json()) as { error?: string; provider?: DetectedProviderCli };
      if (!response.ok) {
        setCommandNotice(data.error ?? "Could not save command.");
        return;
      }
      if (data.provider) {
        setProviders((prev) => prev.map((p) => (p.id === providerId ? data.provider! : p)));
        setCommandDrafts((prev) => ({ ...prev, [providerId]: data.provider!.command }));
        setCommandNotice(
          data.provider.installed
            ? `Saved (${data.provider.version ?? "ready"}).`
            : "Reset to default (not installed).",
        );
      }
      await loadModels(providerId, true);
    } finally {
      setSavingCommand(false);
    }
  }

  const activeSessionKey = `${sessionKeyFor(providerId, model)}${activeWorkstation ? `:${activeWorkstation.id}` : ""}`;
  const activeSessionId = model.trim() ? prefs.sessionIdsByKey[activeSessionKey] : undefined;
  const providerItems: PickerItem[] = providers.map((p) => ({
    value: p.id,
    label: p.displayName,
    detail: p.installed ? (p.version ?? "installed") : "not found",
  }));
  const activeProviderLabel = activeProvider
    ? `${activeProvider.displayName} (${activeProvider.installed ? (activeProvider.version ?? "installed") : "not found"})`
    : providerId;

  const modelItems: PickerItem[] = (modelList?.models ?? []).map((item) => ({
    value: item.id,
    label: item.label,
    detail: item.id,
  }));
  const activeModelObj = modelList?.models.find((item) => item.id === model);
  const activeModelLabel = activeModelObj ? `${activeModelObj.label} (${activeModelObj.id})` : model || "Select model";

  const activeSpeechEngine = SPEECH_ENGINES.find((item) => item.id === speechEngine) ?? SPEECH_ENGINES[0];
  const speechItems: PickerItem[] = SPEECH_ENGINES.map((item) => ({
    value: item.id,
    label: item.label,
    detail: item.detail,
    badge: item.id === DEFAULT_SPEECH_ENGINE ? "Default" : undefined,
  }));

  const availableVoices = voicesForEngine(speechEngine);
  const defaultVoice = defaultVoiceForEngine(speechEngine);
  const voiceItems: PickerItem[] = availableVoices.map((name) => ({
    value: name,
    label: name,
    badge: name === defaultVoice ? "Default" : undefined,
    action: (
      <button
        type="button"
        onClick={(event) => {
          event.stopPropagation();
          void previewVoice(name);
        }}
        aria-label={`Preview ${name} voice`}
        title={`Preview ${name}`}
        className={cn(
          "shrink-0 p-1 text-muted-foreground transition-colors hover:text-foreground",
          previewingVoice === name && "text-primary",
        )}
      >
        <Volume2 className="h-4 w-4" />
      </button>
    ),
  }));

  return (
    <main className="flex min-h-screen flex-col bg-background text-foreground">
      <header className="mx-auto flex w-full max-w-4xl items-center justify-between gap-4 px-5 py-4 sm:px-8">
        <div className="flex items-center gap-2.5">
          <SynapseLogo className="h-7 w-7" title="" />
          <span className="text-[1.1rem] font-semibold tracking-[-0.02em] text-foreground">
            Synapse
          </span>
        </div>

        <div className="flex items-center gap-3">
          <VoiceHelperWifi ready={helperProbe.status === "ready"} checking={checkingHelper} />
          <button
            type="button"
            onClick={() => void checkHelper()}
            aria-label="Recheck voice helper"
            title="Recheck voice helper"
            className="text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <RotateCw className={cn("h-4 w-4", checkingHelper && "animate-spin")} />
          </button>
        </div>
      </header>

      <div className="mx-auto flex w-full max-w-xl flex-1 flex-col items-center justify-center gap-6 px-5 pb-10 pt-2">
        <div className="flex flex-col items-center gap-3 text-center">
          <SynapseMascot pose="idle" size={148} label="Synapse mascot" />
          <h2 className="text-[1.75rem] font-normal tracking-[-0.02em] text-foreground/95 sm:text-[2.15rem]">
            Choose your model and talk
          </h2>
        </div>

        <section
          aria-label="Model and voice setup"
          className="w-full space-y-4 rounded-2xl border border-border/80 bg-card/80 p-5 shadow-sm"
        >
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="flex flex-col gap-1.5">
              <label htmlFor="provider-picker" className="text-xs font-medium text-muted-foreground">
                Provider
              </label>
              <OptionPopover
                id="provider-picker"
                label="Provider"
                triggerText={activeProviderLabel}
                items={providerItems}
                selectedValue={providerId}
                disabled={savingCommand}
                onSelect={(next) => {
                  updateWorkspacePrefs((prev) => ({ ...prev, providerId: next as ProviderId }));
                  setCommandNotice(null);
                }}
              />
            </div>

            <div className="flex flex-col gap-1.5">
              <div className="flex items-center justify-between text-xs font-medium text-muted-foreground">
                <label htmlFor="model-picker">Model</label>
                <button
                  type="button"
                  onClick={() => void loadModels(providerId, true)}
                  disabled={savingCommand}
                  className="text-xs text-muted-foreground transition-colors hover:text-foreground disabled:opacity-50"
                >
                  Refresh
                </button>
              </div>
              {modelItems.length > 0 ? (
                <OptionPopover
                  id="model-picker"
                  label="Model"
                  triggerText={activeModelLabel}
                  items={modelItems}
                  selectedValue={model}
                  onSelect={(next) =>
                    updateWorkspacePrefs((prev) => ({
                      ...prev,
                      modelsByProvider: { ...prev.modelsByProvider, [providerId]: next },
                    }))
                  }
                />
              ) : (
                <input
                  id="model-picker"
                  value={model}
                  onChange={(e) =>
                    updateWorkspacePrefs((prev) => ({
                      ...prev,
                      modelsByProvider: { ...prev.modelsByProvider, [providerId]: e.target.value },
                    }))
                  }
                  placeholder="Enter model id"
                  className={FIELD_CLASS}
                />
              )}
            </div>

            <div className="flex flex-col gap-1.5">
              <label htmlFor="speech-engine-picker" className="text-xs font-medium text-muted-foreground">
                Speech
              </label>
              <OptionPopover
                id="speech-engine-picker"
                label="Speech"
                triggerText={activeSpeechEngine.label}
                triggerBadge={activeSpeechEngine.id === DEFAULT_SPEECH_ENGINE ? "Default" : undefined}
                items={speechItems}
                selectedValue={speechEngine}
                onSelect={(next) => {
                  const nextEngine = next as SpeechEngineId;
                  stopPreview();
                  updateWorkspacePrefs((prev) => ({
                    ...prev,
                    speechEngine: nextEngine,
                    voice: voicesForEngine(nextEngine).includes(prev.voice)
                      ? prev.voice
                      : defaultVoiceForEngine(nextEngine),
                  }));
                }}
              />
            </div>

            <div className="flex flex-col gap-1.5">
              <label htmlFor="voice-picker" className="text-xs font-medium text-muted-foreground">
                Voice
              </label>
              <div className="flex items-center gap-2.5">
                <OptionPopover
                  id="voice-picker"
                  label="Voice"
                  triggerText={voice}
                  triggerBadge={voice === defaultVoice ? "Default" : undefined}
                  items={voiceItems}
                  selectedValue={voice}
                  onSelect={(next) => updateWorkspacePrefs((prev) => ({ ...prev, voice: next }))}
                />
                <button
                  type="button"
                  onClick={() => void previewVoice(voice)}
                  aria-label="Preview voice"
                  title={`Preview ${voice}`}
                  className={cn(
                    "shrink-0 p-1.5 text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                    previewingVoice === voice && "text-primary",
                  )}
                >
                  <Volume2 className="h-4 w-4" />
                </button>
              </div>
              {previewError && (
                <p className="text-xs text-amber-300">{previewError}</p>
              )}
            </div>
          </div>

          <div className="border-t border-border/60 pt-3">
            <button
              type="button"
              onClick={() => setCommandOpen((open) => !open)}
              aria-expanded={commandOpen}
              className="flex w-full items-center justify-between text-xs font-medium text-muted-foreground transition-colors hover:text-foreground"
            >
              <span>CLI command override</span>
              <ChevronDown
                className={cn("h-4 w-4 transition-transform", commandOpen && "rotate-180")}
              />
            </button>
            {commandOpen && (
              <div className="mt-3 space-y-2">
                <div className="flex gap-2">
                  <input
                    value={commandInput}
                    onChange={(e) =>
                      setCommandDrafts((prev) => ({ ...prev, [providerId]: e.target.value }))
                    }
                    disabled={savingCommand}
                    aria-label="CLI command"
                    className={cn(FIELD_CLASS, "font-mono text-xs")}
                  />
                  <button
                    type="button"
                    onClick={() => void saveCommand(commandInput)}
                    disabled={savingCommand}
                    className="rounded-xl border border-border bg-secondary px-3 py-1.5 text-xs font-medium text-secondary-foreground transition-colors hover:bg-accent disabled:opacity-50"
                  >
                    Save
                  </button>
                  <button
                    type="button"
                    onClick={() => void saveCommand(null)}
                    disabled={savingCommand}
                    className="rounded-xl border border-border/70 px-3 py-1.5 text-xs font-medium text-muted-foreground transition-colors hover:bg-muted disabled:opacity-50"
                  >
                    Reset
                  </button>
                </div>
                {commandNotice && (
                  <p className="text-xs text-muted-foreground">{commandNotice}</p>
                )}
              </div>
            )}
          </div>
        </section>

        <WorkstationBar
          workstations={workstations}
          activeId={activeWorkstationId}
          onAdd={addWorkstation}
          onActivate={activateWorkstation}
          onRemove={removeWorkstation}
        />

        <div className="flex flex-wrap items-center justify-center gap-3">
          <button
            type="button"
            onClick={() => {
              stopPreview();
              void checkHelper();
              setVoiceModeOpen(true);
            }}
            disabled={!model.trim()}
            className="inline-flex min-h-[3.25rem] items-center gap-2.5 rounded-full bg-primary px-7 text-sm font-semibold text-primary-foreground shadow-sm transition-all hover:opacity-90 active:scale-[0.985] disabled:opacity-50"
          >
            <Mic className="h-4 w-4" />
            Voice mode
          </button>

          {activeSessionId && (
            <button
              type="button"
              onClick={() =>
                updateWorkspacePrefs((prev) => {
                  const nextSessions = { ...prev.sessionIdsByKey };
                  delete nextSessions[activeSessionKey];
                  return { ...prev, sessionIdsByKey: nextSessions };
                })
              }
              className="inline-flex min-h-[3.25rem] items-center gap-2 rounded-full border border-border/80 bg-card/70 px-5 text-sm font-medium text-muted-foreground transition-colors hover:border-primary/40 hover:text-foreground"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              New session
            </button>
          )}
        </div>

        {helperProbe.status === "unreachable" && (
          <div className="w-full rounded-2xl border border-amber-500/35 bg-amber-500/10 p-4 text-xs text-amber-200">
            <p className="font-medium text-amber-100">
              Start the local voice helper inside your <code>synapse-local</code> folder for speech
              recognition and local TTS:
            </p>
            <code className="mt-2 block select-all rounded-xl border border-amber-500/20 bg-background/70 px-3 py-2 font-mono text-[11px] text-amber-100">
              {helperStartCommand(origin)}
            </code>
          </div>
        )}
      </div>

      {voiceModeOpen && (
        <VoiceMode
          providerId={providerId}
          model={model.trim()}
          voice={voice}
          speechEngine={speechEngine}
          sessionId={activeSessionId}
          workspaceSessionKey={activeWorkstation?.id ?? activeSessionKey}
          activeWorkstation={activeWorkstation}
          onWorkstationPageChange={(nextPage) => {
            if (!activeWorkstation) return;
            setWorkstations((prev) =>
              prev.map((w) => (w.id === activeWorkstation.id ? { ...w, currentPage: nextPage } : w)),
            );
            void fetch(`/api/workstations/${encodeURIComponent(activeWorkstation.id)}`, {
              method: "PATCH",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ page: nextPage }),
            }).catch(() => undefined);
          }}
          origin={origin}
          helperProbe={helperProbe}
          onSessionIdChange={(nextId) => {
            updateWorkspacePrefs((prev) => ({
              ...prev,
              sessionIdsByKey: { ...prev.sessionIdsByKey, [activeSessionKey]: nextId },
            }));
          }}
          onClose={() => {
            setVoiceModeOpen(false);
            void checkHelper();
          }}
        />
      )}
    </main>
  );
}
