"use client";

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { Mic } from "lucide-react";
import { VoiceMode } from "@/components/voice/voice-mode";
import {
  runConversationTurn,
  type TurnTimings,
} from "@/lib/conversation/stream-conversation-turn";
import type { DetectedProviderCli, ProviderId } from "@/lib/providers/detect-installed-provider-clis";
import type { ProviderModelList } from "@/lib/providers/list-provider-models";
import {
  DEFAULT_HELPER_VOICE,
  HELPER_VOICES,
  PcmQueue,
  helperStartCommand,
  probeVoiceHelper,
  type HelperProbe,
} from "@/lib/speech/pocket-tts-client";

interface MessageItem {
  id: string;
  role: "user" | "assistant";
  text: string;
  shown?: string;
}

const subscribeNoop = () => () => {};
const getClientOrigin = () => window.location.origin;
const getServerOrigin = () => "http://localhost:3000";

export function MinimalVoiceWorkspace() {
  const [providers, setProviders] = useState<DetectedProviderCli[]>([]);
  const [providerId, setProviderId] = useState<ProviderId>("claude-code");
  const [modelList, setModelList] = useState<ProviderModelList | null>(null);
  const [model, setModel] = useState("haiku");
  const [commandDrafts, setCommandDrafts] = useState<Partial<Record<ProviderId, string>>>({});
  const [commandNotice, setCommandNotice] = useState<string | null>(null);
  const [savingCommand, setSavingCommand] = useState(false);

  const [helperProbe, setHelperProbe] = useState<HelperProbe>({ status: "unreachable" });
  const [voice, setVoice] = useState<string>(DEFAULT_HELPER_VOICE);
  const [speakReplies, setSpeakReplies] = useState(true);
  const [voiceModeOpen, setVoiceModeOpen] = useState(false);

  const [prompt, setPrompt] = useState("");
  const [messages, setMessages] = useState<MessageItem[]>([]);
  const [sessionIds, setSessionIds] = useState<Partial<Record<ProviderId, string>>>({});
  const [busy, setBusy] = useState(false);
  const [timings, setTimings] = useState<TurnTimings | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [speechWarning, setSpeechWarning] = useState<string | null>(null);

  const abortRef = useRef<AbortController | null>(null);
  const queueRef = useRef<PcmQueue | null>(null);
  const modelsRequestRef = useRef(0);
  const origin = useSyncExternalStore(subscribeNoop, getClientOrigin, getServerOrigin);

  const checkHelper = useCallback(async () => {
    setHelperProbe(await probeVoiceHelper());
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
      if (!cancelled) setHelperProbe(probe);
    });
    return () => {
      cancelled = true;
      abortRef.current?.abort();
      queueRef.current?.close();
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

  function stopTurn() {
    abortRef.current?.abort();
    abortRef.current = null;
    queueRef.current?.stop();
  }

  async function handleSend(event: React.FormEvent) {
    event.preventDefault();
    const trimmed = prompt.trim();
    if (!trimmed || busy || !model.trim()) return;

    setError(null);
    setSpeechWarning(null);
    setTimings(null);
    setPrompt("");
    setBusy(true);

    const queue = (queueRef.current ??= new PcmQueue());
    // Unlock the browser's AudioContext synchronously inside the submit gesture.
    if (speakReplies) void queue.available;

    const controller = new AbortController();
    abortRef.current = controller;

    const userId = `${Date.now()}-u`;
    const assistantId = `${Date.now()}-a`;
    setMessages((prev) => [...prev, { id: userId, role: "user", text: trimmed }, { id: assistantId, role: "assistant", text: "" }]);

    try {
      const result = await runConversationTurn({
        providerId,
        model: model.trim(),
        prompt: trimmed,
        sessionId: sessionIds[providerId],
        voice,
        speak: speakReplies,
        signal: controller.signal,
        origin,
        queue,
        onText: (text) => {
          setMessages((prev) => prev.map((m) => (m.id === assistantId ? { ...m, text } : m)));
        },
        onShown: (shown) => {
          setMessages((prev) => prev.map((m) => (m.id === assistantId ? { ...m, shown } : m)));
        },
        onTimings: (next) => setTimings(next),
        onSpeechWarning: (warning) => setSpeechWarning(warning),
      });
      if (result.sessionId) {
        setSessionIds((prev) => ({ ...prev, [providerId]: result.sessionId! }));
      }
    } catch (caught) {
      if (!controller.signal.aborted) {
        setError(caught instanceof Error ? caught.message : "Something went wrong.");
      }
    } finally {
      if (abortRef.current === controller) abortRef.current = null;
      setBusy(false);
    }
  }

  return (
    <main className="mx-auto flex min-h-screen max-w-3xl flex-col gap-4 px-4 py-6">
      <header className="flex flex-wrap items-center justify-between gap-2 border-b border-neutral-800 pb-3">
        <div>
          <h1 className="text-xl font-semibold">Synapse Local</h1>
          <p className="text-xs text-neutral-400">Voice-driven local workspace</p>
        </div>
        <div className="flex items-center gap-3 text-xs">
          <button
            type="button"
            onClick={() => {
              void checkHelper();
              setVoiceModeOpen(true);
            }}
            disabled={busy || !model.trim()}
            className="inline-flex items-center gap-1.5 rounded-full bg-primary px-3 py-1.5 font-semibold text-primary-foreground transition-opacity hover:opacity-90 disabled:opacity-50"
          >
            <Mic className="h-3.5 w-3.5" />
            Voice mode
          </button>
          <span
            className={`rounded-full px-2.5 py-1 font-medium ${
              helperProbe.status === "ready"
                ? "bg-emerald-950 text-emerald-300 border border-emerald-800"
                : "bg-amber-950 text-amber-300 border border-amber-800"
            }`}
          >
            {helperProbe.status === "ready" ? "Pocket TTS ready" : "Voice helper offline"}
          </span>
          <button
            type="button"
            onClick={() => void checkHelper()}
            className="rounded border border-neutral-700 px-2 py-1 text-neutral-300 hover:bg-neutral-800"
          >
            Recheck
          </button>
          <label className="flex items-center gap-1.5 text-neutral-300">
            <input
              type="checkbox"
              checked={speakReplies}
              onChange={(e) => setSpeakReplies(e.target.checked)}
            />
            Speak
          </label>
        </div>
      </header>

      {helperProbe.status === "unreachable" && speakReplies && (
        <div className="rounded border border-amber-800/70 bg-amber-950/40 p-3 text-xs text-amber-200">
          <p className="font-medium">Start the local Pocket TTS helper to hear replies:</p>
          <code className="mt-1 block select-all rounded bg-neutral-900 px-2 py-1 text-amber-100">
            {helperStartCommand(origin)}
          </code>
        </div>
      )}

      <section className="grid gap-3 rounded border border-neutral-800 bg-neutral-900/50 p-3 text-sm sm:grid-cols-2">
        <label className="flex flex-col gap-1">
          <span className="text-xs text-neutral-400">Provider</span>
          <select
            value={providerId}
            onChange={(e) => {
              setProviderId(e.target.value as ProviderId);
              setCommandNotice(null);
            }}
            disabled={busy || savingCommand}
            className="rounded border border-neutral-700 bg-neutral-950 px-2.5 py-1.5"
          >
            {providers.map((p) => (
              <option key={p.id} value={p.id}>
                {p.displayName} {p.installed ? `(${p.version ?? "installed"})` : "(not found)"}
              </option>
            ))}
          </select>
        </label>

        <div className="flex flex-col gap-1">
          <div className="flex items-center justify-between text-xs text-neutral-400">
            <span>Model</span>
            <button
              type="button"
              onClick={() => void loadModels(providerId, true)}
              disabled={busy || savingCommand}
              className="text-neutral-400 hover:text-neutral-200"
            >
              Refresh
            </button>
          </div>
          {modelList?.models.length ? (
            <select
              value={model}
              onChange={(e) => setModel(e.target.value)}
              disabled={busy}
              className="rounded border border-neutral-700 bg-neutral-950 px-2.5 py-1.5"
            >
              {modelList.models.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.label} ({item.id})
                </option>
              ))}
            </select>
          ) : (
            <input
              value={model}
              onChange={(e) => setModel(e.target.value)}
              placeholder="Enter model id"
              disabled={busy}
              className="rounded border border-neutral-700 bg-neutral-950 px-2.5 py-1.5"
            />
          )}
        </div>

        <div className="flex flex-col gap-1 sm:col-span-2">
          <span className="text-xs text-neutral-400">CLI command (paste path from `type &lt;alias&gt;` if needed)</span>
          <div className="flex gap-2">
            <input
              value={commandInput}
              onChange={(e) => setCommandDrafts((prev) => ({ ...prev, [providerId]: e.target.value }))}
              disabled={savingCommand || busy}
              className="flex-1 rounded border border-neutral-700 bg-neutral-950 px-2.5 py-1.5 font-mono text-xs"
            />
            <button
              type="button"
              onClick={() => void saveCommand(commandInput)}
              disabled={savingCommand || busy}
              className="rounded border border-neutral-700 px-3 py-1 text-xs hover:bg-neutral-800 disabled:opacity-50"
            >
              Save
            </button>
            <button
              type="button"
              onClick={() => void saveCommand(null)}
              disabled={savingCommand || busy}
              className="rounded border border-neutral-800 px-3 py-1 text-xs text-neutral-400 hover:bg-neutral-800 disabled:opacity-50"
            >
              Reset
            </button>
          </div>
          {commandNotice && <p className="text-xs text-neutral-300">{commandNotice}</p>}
        </div>

        <label className="flex flex-col gap-1 sm:col-span-2">
          <span className="text-xs text-neutral-400">Voice</span>
          <select
            value={voice}
            onChange={(e) => setVoice(e.target.value)}
            disabled={busy}
            className="rounded border border-neutral-700 bg-neutral-950 px-2.5 py-1.5"
          >
            {HELPER_VOICES.map((name) => (
              <option key={name} value={name}>
                {name}
              </option>
            ))}
          </select>
        </label>
      </section>

      <section className="flex flex-1 flex-col gap-3 rounded border border-neutral-800 bg-neutral-900/30 p-3">
        {messages.length === 0 ? (
          <p className="text-sm text-neutral-500">Type a question below to stream and hear a reply.</p>
        ) : (
          messages.map((item) => (
            <div
              key={item.id}
              className={`rounded p-3 text-sm ${
                item.role === "user" ? "self-end bg-neutral-800 text-neutral-100" : "bg-neutral-900 text-neutral-200"
              }`}
            >
              <p className="whitespace-pre-wrap">{item.text || (busy ? "…" : "")}</p>
              {item.shown && (
                <pre className="mt-2 overflow-x-auto rounded bg-neutral-950 p-2 text-xs text-neutral-300">
                  {item.shown}
                </pre>
              )}
            </div>
          ))
        )}
      </section>

      {timings && (
        <p className="text-xs text-neutral-400">
          First text: {timings.timeToFirstTextMs ?? "—"} ms · First audio: {timings.timeToFirstAudioMs ?? "—"} ms · Total:{" "}
          {timings.totalMs ? `${timings.totalMs} ms` : "streaming…"}
        </p>
      )}
      {speechWarning && <p className="rounded border border-amber-800 bg-amber-950/50 p-2 text-xs text-amber-200">{speechWarning}</p>}
      {error && <p className="rounded border border-red-800 bg-red-950/50 p-2 text-xs text-red-200">{error}</p>}

      <form onSubmit={(e) => void handleSend(e)} className="flex gap-2">
        <input
          value={prompt}
          onChange={(e) => setPrompt(e.target.value)}
          placeholder="Ask a question…"
          disabled={busy}
          className="flex-1 rounded border border-neutral-700 bg-neutral-950 px-3 py-2 text-sm"
        />
        {busy ? (
          <button
            type="button"
            onClick={stopTurn}
            className="rounded bg-red-600 px-4 py-2 text-sm font-medium text-white hover:bg-red-500"
          >
            Stop
          </button>
        ) : (
          <button
            type="submit"
            disabled={!prompt.trim() || !model.trim()}
            className="rounded bg-neutral-100 px-4 py-2 text-sm font-medium text-neutral-950 hover:bg-white disabled:opacity-50"
          >
            Send
          </button>
        )}
        <button
          type="button"
          onClick={() => {
            setMessages([]);
            setSessionIds((prev) => ({ ...prev, [providerId]: undefined }));
            setTimings(null);
            setError(null);
          }}
          disabled={busy}
          className="rounded border border-neutral-700 px-3 py-2 text-sm text-neutral-300 hover:bg-neutral-800 disabled:opacity-50"
        >
          New
        </button>
      </form>

      {voiceModeOpen && (
        <VoiceMode
          providerId={providerId}
          model={model.trim()}
          voice={voice}
          sessionId={sessionIds[providerId]}
          origin={origin}
          helperProbe={helperProbe}
          onSessionIdChange={(nextId) => {
            setSessionIds((prev) => ({ ...prev, [providerId]: nextId }));
          }}
          onTurnComplete={({ userText, assistantText, shown }) => {
            const stamp = `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
            setMessages((prev) => [
              ...prev,
              { id: `${stamp}-u`, role: "user", text: userText },
              { id: `${stamp}-a`, role: "assistant", text: assistantText, ...(shown ? { shown } : {}) },
            ]);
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
