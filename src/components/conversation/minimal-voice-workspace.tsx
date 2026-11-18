"use client";

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { ChevronDown, Mic, RotateCcw, RotateCw } from "lucide-react";
import { SynapseLogo } from "@/components/brand/synapse-logo";
import { SynapseMascot } from "@/components/mascot/synapse-mascot";
import { VoiceMode } from "@/components/voice/voice-mode";
import type { DetectedProviderCli, ProviderId } from "@/lib/providers/detect-installed-provider-clis";
import type { ProviderModelList } from "@/lib/providers/list-provider-models";
import {
  DEFAULT_HELPER_VOICE,
  HELPER_VOICES,
  helperStartCommand,
  probeVoiceHelper,
  type HelperProbe,
} from "@/lib/speech/pocket-tts-client";
import { cn } from "@/lib/utils";

const subscribeNoop = () => () => {};
const getClientOrigin = () => window.location.origin;
const getServerOrigin = () => "http://127.0.0.1:3000";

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

export function MinimalVoiceWorkspace() {
  const [providers, setProviders] = useState<DetectedProviderCli[]>([]);
  const [providerId, setProviderId] = useState<ProviderId>("claude-code");
  const [modelList, setModelList] = useState<ProviderModelList | null>(null);
  const [model, setModel] = useState("haiku");
  const [commandDrafts, setCommandDrafts] = useState<Partial<Record<ProviderId, string>>>({});
  const [commandNotice, setCommandNotice] = useState<string | null>(null);
  const [savingCommand, setSavingCommand] = useState(false);
  const [commandOpen, setCommandOpen] = useState(false);

  const [helperProbe, setHelperProbe] = useState<HelperProbe>({ status: "unreachable" });
  const [checkingHelper, setCheckingHelper] = useState(true);
  const [voice, setVoice] = useState<string>(DEFAULT_HELPER_VOICE);
  const [sessionIds, setSessionIds] = useState<Partial<Record<ProviderId, string>>>({});
  const [voiceModeOpen, setVoiceModeOpen] = useState(false);

  const modelsRequestRef = useRef(0);
  const origin = useSyncExternalStore(subscribeNoop, getClientOrigin, getServerOrigin);

  const checkHelper = useCallback(async () => {
    setCheckingHelper(true);
    try {
      setHelperProbe(await probeVoiceHelper());
    } finally {
      setCheckingHelper(false);
    }
  }, []);

  const applyModels = useCallback((nextList: ProviderModelList | null) => {
    setModelList(nextList);
    if (nextList?.models.length) {
      setModel((current) =>
        nextList.models.some((item) => item.id === current) ? current : nextList.models[0].id,
      );
    } else {
      setModel("");
    }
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
      applyModels(data.modelList);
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
        setProviderId((current) => {
          const stillInstalled = data.providers.find((p) => p.id === current && p.installed);
          return stillInstalled ? current : (data.providers.find((p) => p.installed)?.id ?? current);
        });
      });
    void probeVoiceHelper().then((probe) => {
      if (cancelled) return;
      setHelperProbe(probe);
      setCheckingHelper(false);
    });
    const onFocus = () => {
      void probeVoiceHelper().then((probe) => {
        if (!cancelled) setHelperProbe(probe);
      });
    };
    window.addEventListener("focus", onFocus);
    return () => {
      cancelled = true;
      window.removeEventListener("focus", onFocus);
    };
  }, []);

  const activeProvider = providers.find((p) => p.id === providerId);
  const commandInput = commandDrafts[providerId] ?? activeProvider?.command ?? "";

  useEffect(() => {
    let cancelled = false;
    const requestId = ++modelsRequestRef.current;
    void fetch(`/api/providers/models?providerId=${encodeURIComponent(providerId)}`)
      .then((res) => (res.ok ? (res.json() as Promise<{ modelList: ProviderModelList | null }>) : null))
      .then((data) => {
        if (!cancelled && requestId === modelsRequestRef.current && data) applyModels(data.modelList);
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

  const activeSessionId = sessionIds[providerId];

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
            <label className="flex flex-col gap-1.5">
              <span className="text-xs font-medium text-muted-foreground">Provider</span>
              <select
                value={providerId}
                onChange={(e) => {
                  setProviderId(e.target.value as ProviderId);
                  setCommandNotice(null);
                }}
                disabled={savingCommand}
                className={FIELD_CLASS}
              >
                {providers.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.displayName} {p.installed ? `(${p.version ?? "installed"})` : "(not found)"}
                  </option>
                ))}
              </select>
            </label>

            <div className="flex flex-col gap-1.5">
              <div className="flex items-center justify-between text-xs font-medium text-muted-foreground">
                <label htmlFor="model-select">Model</label>
                <button
                  type="button"
                  onClick={() => void loadModels(providerId, true)}
                  disabled={savingCommand}
                  className="text-xs text-muted-foreground transition-colors hover:text-foreground disabled:opacity-50"
                >
                  Refresh
                </button>
              </div>
              {modelList?.models.length ? (
                <select
                  id="model-select"
                  value={model}
                  onChange={(e) => setModel(e.target.value)}
                  className={FIELD_CLASS}
                >
                  {modelList.models.map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.label} ({item.id})
                    </option>
                  ))}
                </select>
              ) : (
                <input
                  id="model-select"
                  value={model}
                  onChange={(e) => setModel(e.target.value)}
                  placeholder="Enter model id"
                  className={FIELD_CLASS}
                />
              )}
            </div>

            <label className="flex flex-col gap-1.5 sm:col-span-2">
              <span className="text-xs font-medium text-muted-foreground">Voice</span>
              <select
                value={voice}
                onChange={(e) => setVoice(e.target.value)}
                className={FIELD_CLASS}
              >
                {HELPER_VOICES.map((name) => (
                  <option key={name} value={name}>
                    {name}
                  </option>
                ))}
              </select>
            </label>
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

        <div className="flex flex-wrap items-center justify-center gap-3">
          <button
            type="button"
            onClick={() => {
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
                setSessionIds((prev) => ({ ...prev, [providerId]: undefined }))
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
              recognition and Pocket TTS:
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
          sessionId={activeSessionId}
          origin={origin}
          helperProbe={helperProbe}
          onSessionIdChange={(nextId) => {
            setSessionIds((prev) => ({ ...prev, [providerId]: nextId }));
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
