"use client";

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import dynamic from "next/dynamic";
import { AudioLines, Bot, Check, ChevronDown, FileUp, FolderOpen, Mic, RotateCcw, RotateCw, Route, TerminalSquare, Volume2 } from "lucide-react";
import { ThemeSwitch } from "@/components/brand/theme-switch";
import { ControlLabel, ControlSection, SidePanel, SidePanelToggle, useSidePanel } from "@/components/workspace/side-controls-panel";
import { SynapseLogo } from "@/components/brand/synapse-logo";
import { SynapseMascot } from "@/components/mascot/synapse-mascot";
import { SPLIT_HALF_CLASS, SplitButton } from "@/components/ui/split-button";
import { WorkstationRail } from "@/components/workspace/workstation-rail";
import { FadeScrollArea } from "@/components/workspace/fade-scroll-area";
import { usePageHeartbeat } from "@/hooks/use-page-heartbeat";
import { clearLocalTurns, historyKeyFor } from "@/lib/conversation/local-turn-history";
import { keepVoiceScreenFor, readVoiceScreen, subscribeVoiceScreen } from "@/lib/voice/voice-screen";
import type { DetectedProviderCli, ProviderId } from "@/lib/providers/detect-installed-provider-clis";
import type { ProviderModelList } from "@/lib/providers/list-provider-models";
import type { WorkstationRecord } from "@/lib/workstations/workstation-store";
import {
  DEFAULT_SPEECH_ENGINE,
  PcmQueue,
  SPEECH_ENGINES,
  defaultVoiceForEngine,
  helperSpeechStream,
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
const readPartsMode = () => readVoiceScreen().partsMode;
const readNoPartsMode = () => false;
const getClientOrigin = () => window.location.origin;
const getServerOrigin = () => "http://127.0.0.1:3000";

const VOICE_PREVIEW_SAMPLE = "Hi, I am ready whenever you are.";

const FIELD_CLASS =
  "w-full rounded-xl border border-border bg-background/80 px-3 py-2 text-sm text-foreground outline-none transition-colors focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/25 disabled:opacity-50";

/**
 * Bare WiFi status indicator: solid (theme text colour) when connected, filling bottom-up and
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
      className={cn("h-5 w-5 shrink-0", ready ? "text-foreground" : "text-foreground/80")}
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
        <div className="absolute left-0 right-0 top-[calc(100%+0.375rem)] z-50 rounded-xl border border-border/80 bg-popover p-1.5 text-popover-foreground shadow-xl">
        {/* Rows sit apart so the hovered and the chosen one never touch (owner, 2026-12-12); a fade, not a scrollbar. */}
        <FadeScrollArea role="listbox" aria-label={label} className="flex max-h-60 flex-col gap-1">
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
        </FadeScrollArea>
        </div>
      )}
    </div>
  );
}

// Voice and Plan mode open only after a click and carry the board, its widgets and their chart, flow and code
// libraries: about 2 MB of the 2.5 MB the home page loaded first (2026-12-14). They load on demand instead, and once
// the page is idle, so a click rarely waits.
const loadVoiceMode = () => import("@/components/voice/voice-mode").then((mod) => mod.VoiceMode);
const loadPlanMode = () => import("@/components/plan/plan-mode").then((mod) => mod.PlanMode);
const VoiceMode = dynamic(() => import("@/components/voice/voice-mode").then((mod) => mod.VoiceMode), { ssr: false });
const PlanMode = dynamic(() => import("@/components/plan/plan-mode").then((mod) => mod.PlanMode), { ssr: false });

/** Loads both modes once the page has nothing else to do. */
function usePreloadModesWhenIdle() {
  useEffect(() => {
    const preload = () => {
      Promise.all([loadVoiceMode(), loadPlanMode()]).catch((error: unknown) => {
        console.warn("[Workspace] could not preload voice and plan mode; they load on first open", error);
      });
    };
    if (typeof window.requestIdleCallback !== "function") {
      const timer = window.setTimeout(preload, 1_500);
      return () => window.clearTimeout(timer);
    }
    const handle = window.requestIdleCallback(preload, { timeout: 4_000 });
    return () => window.cancelIdleCallback(handle);
  }, []);
}

export function MinimalVoiceWorkspace() {
  usePageHeartbeat();
  usePreloadModesWhenIdle();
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
  const [modelListProvider, setModelListProvider] = useState<string | null>(null);
  const [commandDrafts, setCommandDrafts] = useState<Partial<Record<ProviderId, string>>>({});
  const [commandNotice, setCommandNotice] = useState<string | null>(null);
  const [savingCommand, setSavingCommand] = useState(false);

  const [helperProbe, setHelperProbe] = useState<HelperProbe>({ status: "unreachable" });
  const [checkingHelper, setCheckingHelper] = useState(true);
  const [previewingVoice, setPreviewingVoice] = useState<string | null>(null);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [voiceModeOpen, setVoiceModeOpen] = useState(false);
  // Clicking the mascot flips the main button between voice mode and plan mode (owner, 2026-12-12).
  const [heroMode, setHeroMode] = useState<"voice" | "plan">("voice");
  const [planModeOpen, setPlanModeOpen] = useState(false);
  const [workstations, setWorkstations] = useState<WorkstationRecord[]>([]);
  const [activeWorkstationId, setActiveWorkstationId] = useState<string | null>(null);
  // The workstation picked in the menu during this visit; until then, the one last active.
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [railOpen, setRailOpen] = useState(false);
  // While voice mode is open, the rail hosts its model label and options (portalled into this element).
  const [voiceNavigationSlot, setVoiceNavigationSlot] = useState<HTMLElement | null>(null);
  const [planNavigationSlot, setPlanNavigationSlot] = useState<HTMLElement | null>(null);
  const [workstationNotice, setWorkstationNotice] = useState<string | null>(null);
  const [switching, setSwitching] = useState(false);
  const panel = useSidePanel();
  // New workstation form on the main page: a name, then the local file.
  const [creating, setCreating] = useState(false);
  const [newName, setNewName] = useState("");
  const [newFile, setNewFile] = useState<File | null>(null);
  const [createBusy, setCreateBusy] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);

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
          pace: readVoiceScreen().pace,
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
    setModelListProvider(targetId);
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
      try {
        const response = await fetch(
          `/api/providers/models?providerId=${encodeURIComponent(targetId)}${refresh ? "&refresh=1" : ""}`,
        );
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const data = (await response.json()) as { modelList: ProviderModelList | null };
        if (requestId !== modelsRequestRef.current) return;
        applyModels(targetId, data.modelList);
      } catch (err) {
        console.warn("[Providers] could not load the model list", { provider: targetId, refresh, error: err instanceof Error ? err.message : String(err) });
      }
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
      })
      .catch((err: unknown) => {
        console.warn("[Providers] could not list the installed provider CLIs", { error: err instanceof Error ? err.message : String(err) });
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
        const active = data.workstations?.find((w) => w.id === data.activeId);
        if (active?.providerId && active.model) {
          const savedProvider = active.providerId as ProviderId;
          const savedModel = active.model;
          updateWorkspacePrefs((prev) => ({
            ...prev,
            providerId: savedProvider,
            modelsByProvider: { ...prev.modelsByProvider, [savedProvider]: savedModel },
          }));
        }
      })
      .catch((error) => console.warn("[Workstations] could not load the workstation list", error));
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


  async function refreshWorkstations() {
    const res = await fetch("/api/workstations").catch(() => null);
    if (!res?.ok) return;
    const data = (await res.json()) as { workstations: WorkstationRecord[]; activeId: string | null };
    setWorkstations(data.workstations ?? []);
    setActiveWorkstationId(data.activeId ?? null);
  }

  /** The Upload button: the picked file goes to this machine's own server, which keeps a copy and opens it. */
  async function addWorkstation(file: File, name?: string) {
    const query = new URLSearchParams({ fileName: file.name, ...(name ? { name } : {}) });
    const res = await fetch(`/api/workstations/upload?${query}`, {
      method: "POST",
      headers: { "Content-Type": file.type || "application/octet-stream" },
      body: file,
    });
    const data = (await res.json().catch(() => ({}))) as { workstation?: WorkstationRecord; error?: string };
    if (!res.ok) throw new Error(data.error ?? "Failed to open local file.");
    await refreshWorkstations();
    if (data.workstation) await openWorkstation(data.workstation);
  }

  /** Opens a workstation on this screen and switches to the provider and model it last used. */
  /** Makes a workstation the open one: the server's active document first, then this screen. */
  async function openWorkstation(workstation: WorkstationRecord): Promise<boolean> {
    setSwitching(true);
    const activated = await activateWorkstation(workstation.id).finally(() => setSwitching(false));
    if (!activated) {
      setWorkstationNotice(`Could not open ${workstation.name}. It is still on its old document; try again.`);
      return false;
    }
    setSelectedId(workstation.id);
    setCreating(false);
    setWorkstationNotice(null);
    if (workstation.providerId && workstation.model) {
      const savedProvider = workstation.providerId as ProviderId;
      const savedModel = workstation.model;
      updateWorkspacePrefs((prev) => ({
        ...prev,
        providerId: savedProvider,
        modelsByProvider: { ...prev.modelsByProvider, [savedProvider]: savedModel },
      }));
    }
    return true;
  }

  async function updateWorkstation(id: string, settings: Partial<Pick<WorkstationRecord, "pinned" | "group" | "providerId" | "model" | "name">>) {
    const res = await fetch(`/api/workstations/${encodeURIComponent(id)}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(settings),
    }).catch((error) => {
      console.error("[Workstations] could not save settings", { id, error });
      return null;
    });
    if (!res?.ok) {
      setWorkstationNotice("Could not save that change.");
      return;
    }
    const data = (await res.json()) as { workstation: WorkstationRecord };
    setWorkstations((prev) => prev.map((w) => (w.id === id ? data.workstation : w)));
  }

  async function activateWorkstation(id: string): Promise<boolean> {
    const res = await fetch(`/api/workstations/${encodeURIComponent(id)}/activate`, { method: "POST" }).catch((error) => {
      console.error("[Workstations] could not activate", { id, error });
      return null;
    });
    if (!res?.ok) return false;
    await refreshWorkstations();
    return true;
  }

  async function removeWorkstation(id: string) {
    const res = await fetch(`/api/workstations/${encodeURIComponent(id)}`, { method: "DELETE" });
    if (res.ok) {
      if (selectedId === id) setSelectedId(null);
      await refreshWorkstations();
    }
  }

  const selectedWorkstation = workstations.find((w) => w.id === (selectedId ?? activeWorkstationId)) ?? null;
  // Voice mode, history and the model session all follow the workstation on screen.
  const activeWorkstation = selectedWorkstation;

  // Each workstation keeps its own layout in this browser.
  const currentWorkstationId = selectedWorkstation?.id ?? null;
  useEffect(() => (currentWorkstationId ? keepVoiceScreenFor(currentWorkstationId) : undefined), [currentWorkstationId]);

  // The provider and model are saved on the workstation only when the user picks them. On load the defaults and
  // the model list arrive in any order, and saving then would overwrite the workstation's own choice.
  const saveSeqRef = useRef(0);
  const rememberModel = useCallback((workstation: WorkstationRecord | null, nextProvider: string, nextModel: string) => {
    if (!workstation || !nextModel.trim()) return;
    if (workstation.providerId === nextProvider && workstation.model === nextModel) return;
    const seq = ++saveSeqRef.current;
    const id = workstation.id;
    void fetch(`/api/workstations/${encodeURIComponent(id)}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ providerId: nextProvider, model: nextModel }),
    })
      .then(async (res) => {
        if (!res.ok) throw new Error(`status ${res.status}`);
        const data = (await res.json()) as { workstation: WorkstationRecord };
        // An older save that answers late must not replace a newer one on screen.
        if (seq === saveSeqRef.current) setWorkstations((prev) => prev.map((w) => (w.id === id ? data.workstation : w)));
      })
      .catch((error) => console.error("[Workstations] could not remember the model for this workstation", { id, error }));
  }, []);
  // After a provider pick, wait for that provider's model list to settle the model, then save both.
  const pendingProviderRef = useRef<string | null>(null);
  useEffect(() => {
    if (pendingProviderRef.current !== providerId || modelListProvider !== providerId || !model.trim()) return;
    pendingProviderRef.current = null;
    rememberModel(selectedWorkstation, providerId, model);
  }, [providerId, model, modelListProvider, selectedWorkstation, rememberModel]);

  const activeProvider = providers.find((p) => p.id === providerId);
  const commandInput = commandDrafts[providerId] ?? activeProvider?.command ?? "";

  useEffect(() => {
    let cancelled = false;
    const requestId = ++modelsRequestRef.current;
    void fetch(`/api/providers/models?providerId=${encodeURIComponent(providerId)}`)
      .then((res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return res.json() as Promise<{ modelList: ProviderModelList | null }>;
      })
      .then((data) => {
        if (!cancelled && requestId === modelsRequestRef.current) applyModels(providerId, data.modelList);
      })
      .catch((err: unknown) => {
        console.warn("[Providers] could not load the model list", { provider: providerId, error: err instanceof Error ? err.message : String(err) });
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

  // Talk & build gives the voice other tools, and a Codex thread keeps the tools it started with, so each reply style
  // keeps its own session (phase 8 review). Parts mode needs a workstation, like the voice's turn.
  const partsReplies = useSyncExternalStore(subscribeVoiceScreen, readPartsMode, readNoPartsMode);
  const sessionKeyForStyle = (style: { partsMode: boolean }) =>
    `${sessionKeyFor(providerId, model, { partsMode: style.partsMode && Boolean(activeWorkstation) })}${activeWorkstation ? `:${activeWorkstation.id}` : ""}`;
  const activeSessionKey = sessionKeyForStyle({ partsMode: partsReplies });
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
    <main className={cn("flex min-h-screen flex-col bg-background text-foreground sm:pl-[72px]", panel.open !== false && "lg:pr-64")}>
      <WorkstationRail
        workstations={workstations}
        selectedId={selectedId}
        expanded={railOpen}
        hideWhenCollapsed={voiceModeOpen || planModeOpen}
        onExpandedChange={setRailOpen}
        onSelect={(id) => {
          const target = workstations.find((w) => w.id === id);
          if (planModeOpen) {
            setPlanModeOpen(false);
            setRailOpen(false);
            if (target && target.id !== activeWorkstationId) void openWorkstation(target);
            return;
          }
          if (target) void openWorkstation(target);
        }}
        onCreate={() => {
          setVoiceModeOpen(false);
          setPlanModeOpen(false);
          setCreating(true);
          setCreateError(null);
        }}
        footer={(expanded) => <ThemeSwitch vertical={!expanded} />}
        extra={
          voiceModeOpen ? (
            <div ref={setVoiceNavigationSlot} />
          ) : planModeOpen ? (
            <div ref={setPlanNavigationSlot} />
          ) : undefined
        }
        onTogglePin={(w) => void updateWorkstation(w.id, { pinned: !w.pinned })}
        onRename={(w, name) => void updateWorkstation(w.id, { name })}
        onClearHistory={(w) => {
          const cleared = clearLocalTurns(historyKeyFor(w.id));
          setWorkstationNotice(cleared ? `History of ${w.name} cleared. The model's context and your layout are kept.` : "Could not clear history.");
        }}
        onForgetContext={(w) => {
          // Sessions are kept per model; forget this workstation's under every model it has used.
          updateWorkspacePrefs((prev) => ({
            ...prev,
            sessionIdsByKey: Object.fromEntries(Object.entries(prev.sessionIdsByKey).filter(([key]) => !key.endsWith(`:${w.id}`))),
          }));
          setWorkstationNotice(`${w.name} will start a fresh model conversation. Its history and layout are kept.`);
        }}
        onRemove={(w) => void removeWorkstation(w.id)}
      />
      <SidePanel open={panel.open} onClose={panel.close} label="Model and voice">
          <ControlSection title="Model" icon={Bot}>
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
                  pendingProviderRef.current = next;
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
                  onSelect={(next) => {
                    rememberModel(selectedWorkstation, providerId, next);
                    updateWorkspacePrefs((prev) => ({
                      ...prev,
                      modelsByProvider: { ...prev.modelsByProvider, [providerId]: next },
                    }));
                  }}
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
                  // Saved once, when the user leaves the box, not on every keystroke.
                  onBlur={() => rememberModel(selectedWorkstation, providerId, model)}
                  placeholder="Enter model id"
                  className={FIELD_CLASS}
                />
              )}
            </div>

          </ControlSection>
          <ControlSection title="Voice" icon={AudioLines}>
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
                <p className="text-xs text-amber-700 dark:text-amber-300">{previewError}</p>
              )}
            </div>
          </ControlSection>
          {selectedWorkstation && (
            <ControlSection title="Workstation" icon={FolderOpen}>
              <div>
                <ControlLabel htmlFor="workstation-group">Group</ControlLabel>
                <input
                  id="workstation-group"
                  key={selectedWorkstation.id}
                  defaultValue={selectedWorkstation.group ?? ""}
                  maxLength={80}
                  placeholder="e.g. Physiology"
                  onBlur={(e) => {
                    const group = e.target.value.trim();
                    if (group !== (selectedWorkstation.group ?? "")) void updateWorkstation(selectedWorkstation.id, { group });
                  }}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") e.currentTarget.blur();
                  }}
                  className={cn(FIELD_CLASS, "text-xs")}
                />
              </div>
            </ControlSection>
          )}
          <ControlSection title="CLI command" icon={TerminalSquare}>
            {(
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
                  <SplitButton label="CLI command actions">
                    <button
                      type="button"
                      onClick={() => void saveCommand(commandInput)}
                      disabled={savingCommand}
                      className={cn(SPLIT_HALF_CLASS, "px-3 text-xs text-secondary-foreground")}
                    >
                      Save
                    </button>
                    <button
                      type="button"
                      onClick={() => void saveCommand(null)}
                      disabled={savingCommand}
                      className={cn(SPLIT_HALF_CLASS, "px-3 text-xs text-muted-foreground hover:text-foreground")}
                    >
                      Reset
                    </button>
                  </SplitButton>
                </div>
                {commandNotice && (
                  <p className="text-xs text-muted-foreground">{commandNotice}</p>
                )}
              </div>
            )}
          </ControlSection>
      </SidePanel>
      <header className="mx-auto flex w-full max-w-4xl items-center justify-between gap-4 px-5 py-4 sm:px-8">
        <div className="flex items-center gap-2.5">
          <button
            type="button"
            onClick={() => setRailOpen(true)}
            aria-label="Open workstations"
            className="rounded-full sm:hidden focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/50"
          >
            <SynapseLogo className="h-7 w-7" title="" />
          </button>
        </div>

        {/* Pinned to the top-right corner, over the side panel, with the panel toggle rightmost. */}
        <div className="fixed right-3 top-3 z-50 flex items-center gap-3" data-testid="corner-controls">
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
          <SidePanelToggle open={panel.open} onToggle={panel.toggle} label="Model and voice" />
        </div>
      </header>

      <div className="mx-auto flex w-full max-w-xl flex-1 flex-col items-center justify-center gap-6 px-5 pb-10 pt-2">
        <section aria-label="Workstation" className="flex w-full flex-col items-center gap-4 text-center">
          <div className="min-w-0 max-w-full">
            <h2 className="truncate text-[1.9rem] font-normal tracking-[-0.02em] text-foreground/95 sm:text-[2.3rem]">
              {creating ? "New workstation" : selectedWorkstation?.name ?? "Choose your model and talk"}
            </h2>
            <p className="text-xs text-muted-foreground">
              {creating
                ? "Pick a document. Synapse keeps a copy on this computer; nothing leaves it."
                : selectedWorkstation
                  ? `Page ${selectedWorkstation.currentPage} of ${selectedWorkstation.pageCount}`
                  : "Add a document from the menu to study it together."}
            </p>
          </div>
          <div
            data-testid="hero-mascot"
            data-shrunk={creating}
            className={cn("transition-[transform,margin] duration-300 ease-out motion-reduce:transition-none", creating && "-my-11 scale-[0.7]")}
          >
            <button
              type="button"
              onClick={() => setHeroMode((mode) => (mode === "voice" ? "plan" : "voice"))}
              disabled={creating}
              aria-label={heroMode === "voice" ? "Switch to plan mode" : "Switch to voice mode"}
              title={creating ? undefined : heroMode === "voice" ? "Switch to plan mode" : "Switch to voice mode"}
              className="block rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/50 enabled:cursor-pointer"
            >
              {/* Voice and Plan mode cover the page with an opaque screen; the hero holds still under them. */}
              <SynapseMascot pose="idle" size={300} label="Synapse mascot" paused={voiceModeOpen || planModeOpen} />
            </button>
          </div>
          {creating && (
            <form
              aria-label="New workstation"
              className="w-full max-w-sm space-y-3 text-left"
              onSubmit={(event) => {
                event.preventDefault();
                if (!newFile || createBusy) return;
                setCreateBusy(true);
                setCreateError(null);
                void addWorkstation(newFile, newName.trim() || undefined)
                  .then(() => {
                    setCreating(false);
                    setNewName("");
                    setNewFile(null);
                  })
                  .catch((error) => setCreateError(error instanceof Error ? error.message : "Could not open that file."))
                  .finally(() => setCreateBusy(false));
              }}
            >
              <div>
                <label htmlFor="new-workstation-name" className="mb-1.5 block text-xs font-medium text-muted-foreground">Workstation name</label>
                <input id="new-workstation-name" autoFocus value={newName} maxLength={80} onChange={(e) => setNewName(e.target.value)}
                  placeholder="e.g. Cardiac physiology" disabled={createBusy} className={FIELD_CLASS} />
              </div>
              <DocumentPicker file={newFile} disabled={createBusy} onPick={(file) => {
                setNewFile(file);
                setCreateError(null);
                if (!newName.trim()) setNewName(file.name.replace(/\.[^.]+$/, "").slice(0, 80));
              }} />
              {createError && <p role="alert" className="text-xs text-amber-600 dark:text-amber-300">{createError}</p>}
              <div className="flex justify-center pt-1">
                <SplitButton label="New workstation actions">
                  <button type="submit" disabled={createBusy || !newFile}
                    className={cn(SPLIT_HALF_CLASS, "px-5 py-2.5 text-sm text-secondary-foreground")}>
                    {createBusy ? "Saving…" : "Create"}
                  </button>
                  <button type="button" onClick={() => setCreating(false)} disabled={createBusy}
                    className={cn(SPLIT_HALF_CLASS, "px-5 py-2.5 text-sm text-muted-foreground hover:text-foreground")}>
                    Cancel
                  </button>
                </SplitButton>
              </div>
            </form>
          )}
        </section>

        {!creating && (
        <div className="flex flex-wrap items-center justify-center gap-3">
          {heroMode === "plan" ? (
            <button
              type="button"
              onClick={async () => {
                stopPreview();
                if (selectedWorkstation && selectedWorkstation.id !== activeWorkstationId && !(await openWorkstation(selectedWorkstation))) return;
                setPlanModeOpen(true);
              }}
              className="inline-flex min-h-[3.25rem] items-center gap-2.5 rounded-full bg-primary px-7 text-sm font-semibold text-primary-foreground shadow-sm transition-all hover:opacity-90 active:scale-[0.985]"
            >
              <Route className="h-4 w-4" />
              Plan mode
            </button>
          ) : (
          <button
            type="button"
            onClick={async () => {
              stopPreview();
              void checkHelper();
              // Another tab may have opened a different document since; bring this one back first.
              if (selectedWorkstation && selectedWorkstation.id !== activeWorkstationId && !(await openWorkstation(selectedWorkstation))) return;
              setVoiceModeOpen(true);
            }}
            disabled={!model.trim() || switching}
            className="inline-flex min-h-[3.25rem] items-center gap-2.5 rounded-full bg-primary px-7 text-sm font-semibold text-primary-foreground shadow-sm transition-all hover:opacity-90 active:scale-[0.985] disabled:opacity-50"
          >
            <Mic className="h-4 w-4" />
            {selectedWorkstation && activeSessionId ? "Resume voice" : "Voice mode"}
          </button>
          )}

          {heroMode === "voice" && activeSessionId && !selectedWorkstation && (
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
        )}
        {workstationNotice && <p className="text-center text-xs text-muted-foreground" role="status">{workstationNotice}</p>}

      </div>

      {voiceModeOpen && (
        <VoiceMode
          key={activeWorkstation?.id ?? "no-document"}
          onOpenNavigation={() => setRailOpen(true)}
          controlsInNavigation
          navigationSlot={voiceNavigationSlot}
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
            })
              .then((res) => {
                if (!res.ok) throw new Error(`HTTP ${res.status}`);
              })
              .catch((err: unknown) => {
                console.warn("[Workstations] could not save the open page", { page: nextPage, error: err instanceof Error ? err.message : String(err) });
              });
          }}
          origin={origin}
          helperProbe={helperProbe}
          onSessionIdChange={(nextId, style) => {
            updateWorkspacePrefs((prev) => ({
              ...prev,
              sessionIdsByKey: { ...prev.sessionIdsByKey, [sessionKeyForStyle(style)]: nextId },
            }));
          }}
          onClose={() => {
            setVoiceModeOpen(false);
            void checkHelper();
          }}
        />
      )}
      {planModeOpen && (
        <PlanMode
          key={(activeWorkstation ?? selectedWorkstation)?.id ?? "no-document"}
          title={selectedWorkstation?.name}
          workstation={activeWorkstation ?? selectedWorkstation ?? null}
          providerId={providerId}
          model={model.trim()}
          navigationSlot={planNavigationSlot}
          onOpenNavigation={() => setRailOpen(true)}
          onSwitchToVoice={() => {
            setPlanModeOpen(false);
            setVoiceModeOpen(true);
          }}
          onClose={() => setPlanModeOpen(false)}
        />
      )}
    </main>
  );
}

const DOCUMENT_ACCEPT = ".pdf,.pptx,.png,.jpg,.jpeg,.webp";

/** One button (or a drop) picks the document; its name and size show once chosen. */
function DocumentPicker({ file, disabled, onPick }: { file: File | null; disabled: boolean; onPick: (file: File) => void }) {
  const [dragging, setDragging] = useState(false);
  return (
    <label
      htmlFor="new-workstation-file"
      onDragOver={(event) => { event.preventDefault(); setDragging(true); }}
      onDragLeave={() => setDragging(false)}
      onDrop={(event) => {
        event.preventDefault();
        setDragging(false);
        const dropped = event.dataTransfer.files[0];
        if (dropped && !disabled) onPick(dropped);
      }}
      className={cn(
        "flex cursor-pointer items-center gap-3 rounded-xl border border-border bg-background px-3 py-3 transition-colors hover:bg-accent/50 has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring",
        dragging && "border-primary bg-primary/5",
        disabled && "pointer-events-none opacity-60",
      )}
    >
      <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary"><FileUp className="h-5 w-5" /></span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-medium">{file ? file.name : "Choose a document"}</span>
        <span className="block text-xs text-muted-foreground">{file ? formatFileSize(file.size) : "PDF, PPTX or an image, up to 512 MB. Or drop it here."}</span>
      </span>
      <input id="new-workstation-file" type="file" accept={DOCUMENT_ACCEPT} disabled={disabled} aria-label="Document" className="sr-only"
        onChange={(event) => { const picked = event.currentTarget.files?.[0]; if (picked) onPick(picked); }} />
    </label>
  );
}

function formatFileSize(bytes: number): string {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}
