"use client";

/**
 * Synapse Voice Mode screen, ported from Synapse (`VoiceMode.tsx`) and wired
 * to the Phase 1 local CLI + Pocket TTS + Parakeet STT pipeline.
 */

import { describeMicError } from "@/lib/voice/describe-mic-error";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { AnimatePresence } from "framer-motion";
import { Check, MoreHorizontal, PanelLeftOpen } from "lucide-react";
import { SynapseLogo } from "@/components/brand/synapse-logo";
import { TeachingBlocks } from "@/components/workspace/teaching-blocks";
import { ConversationHistory, HISTORY_CLEARED_EVENT, historyKeyFor, readLocalTurns } from "@/components/workspace/conversation-history";
import { SlideViewer } from "@/components/workspace/slide-viewer";
import { CanvasBoard } from "@/components/workspace/canvas-board";
import { useBuildCurtain } from "@/components/workspace/use-build-curtain";
import { EMPTY_CANVAS, isCanvasActive, syncSlideElement, type CanvasState } from "@/lib/workspace/canvas-state";
import { POINT_GLOW_MS, findBoxesToPointAt } from "@/lib/workspace/find-boxes-to-point-at";
import type { NormalizedBox } from "@/lib/documents/document-types";
import { measureWorkspaceScene, waitForCanvasMedia } from "@/lib/tools/measure-workspace-scene";
import type { WorkspaceUiCommand } from "@/lib/tools/workspace-tools";
import { KEEP_TEACHING_PROMPT, STALLED_LESSON_PROMPT } from "@/lib/tools/lesson-pacing";
import type { WorkstationRecord } from "@/lib/workstations/workstation-store";
import { readServerSentEvents } from "@/lib/conversation/stream-conversation-turn";
import { describeBuilderTask, pickTalkerModel } from "@/lib/conversation/pick-talker-model";
import { briefKeepsBuild, describeAsideForTalker, describeAsidesForBuilder, type BuildAside } from "@/lib/conversation/talk-while-building";
import type { ProviderId } from "@/lib/providers/detect-installed-provider-clis";
import {
  DEFAULT_SPEECH_ENGINE,
  VOICE_HELPER_BASE,
  HELPER_MAX_SPEECH_CHARS,
  PcmQueue,
  VoiceHelperError,
  helperSpeechStream,
  helperStartCommand,
  type HelperProbe,
  type SpeechEngineId,
} from "@/lib/speech/pocket-tts-client";
import {
  MAX_SPEECH_CHUNK_CHARS,
  SpeechFeed,
  splitSpeechUnits,
} from "@/lib/speech/split-reply-into-speech-chunks";
import { BARGE_IN } from "@/lib/voice/barge-in";
import { controlLiveWidget, waitForLiveWidgetsReady } from "@/lib/widgets/live-widgets";
import { SpeechTimedControls } from "@/lib/widgets/schedule-with-speech";
import { WidgetEventGate, widgetEventPrompt } from "@/lib/widgets/widget-events";
import {
  SILERO_VAD_CONFIG,
  openNoiseSuppressedMic,
  startLocalMicVad,
  transcribeSpeechUtterance,
  type VadHandle,
} from "@/lib/voice/local-mic-vad";
import {
  DEFAULT_SECONDS_PER_CHAR,
  DEFAULT_VOICED_SECONDS_PER_CHAR,
  addVoicedSpans,
  readAlongOf,
  spokenWordIndex,
  voicedSecondsUntil,
  type ReadAlong,
  type VoicedSpans,
} from "@/lib/voice/read-along";
import {
  DEFAULT_VOICE_SCREEN,
  readVoiceScreen,
  saveVoiceScreen,
  subscribeVoiceScreen,
} from "@/lib/voice/voice-screen";
import { usePushToTalk } from "@/hooks/use-push-to-talk";
import {
  ReadAlongText,
  VoiceControls,
  VoiceMascot,
  VoiceShell,
  VoiceStage,
  useControlsAwake,
  type OrbState,
} from "./voice-stage";

// Silence allowed between stream events. Tool turns (a web search, a big table) can think for over a minute.
const TURN_DEADLINE_MS = 120_000;
/** A new widget's page usually loads well under this; the measurement waits for it so it can list its commands. */
const WIDGET_MEASURE_WAIT_MS = 1_500;
/** The talker's conversation id per workspace and provider (decision 16), so a page reload keeps its memory. */
const TALKER_SESSION_KEY_PREFIX = "synapse-local-talker-session:";
function readStoredTalkerSession(key: string): string | undefined {
  try {
    return window.localStorage.getItem(key) ?? undefined;
  } catch (error) {
    console.warn("[voice-mode] could not read the talker's conversation id", error);
    return undefined;
  }
}
function storeTalkerSession(key: string, id: string): void {
  try {
    window.localStorage.setItem(key, id);
  } catch (error) {
    console.warn("[voice-mode] could not save the talker's conversation id", error);
  }
}

const MAX_SAVED_TURNS = 50;
/** Decision 48: lesson turns started by keep_teaching in a row before voice mode waits for the learner. */
export const MAX_KEPT_GOING_TURNS = 12;
/** After a kept-going turn's speech ends, the learner has this long to speak before the next one starts. */
export const KEEP_TEACHING_PAUSE_MS = 800;
/**
 * True when the words after the last keep_teaching end on a question, so the lesson waits for the answer. Other words
 * there do not stop it: gpt-6-luna said "Next: the deck explains what languages compilers translate between." after a
 * waited keep_teaching and ended its reply, and the lesson sat silent for 15 minutes (phase 7 l1 eval). A tool call
 * after keep_teaching still stops it, as the model then went on with the lesson itself.
 */
export function askedTheLearner(text: string): boolean {
  return /\?["'”’)\]]*$/.test(text.trim());
}
/**
 * True when the reply's last sentence promises to go on ("I'll start at the beginning.", "Let's look at the first
 * slide."). gpt-6-luna answered "teach me these slides" with one sentence about the deck and "I'll start at the
 * beginning.", called no tool, and the lesson never started (phase 7 l7 eval).
 */
export function promisedToGoOn(text: string): boolean {
  const sentences = text.trim().split(/(?<=[.!?])\s+/);
  const last = sentences[sentences.length - 1] ?? "";
  return !askedTheLearner(last) && /^(?:(?:now|next|so|okay|ok|alright|first),?\s+)?(?:I['’]ll|I will|I['’]m going to|let['’]s|let me|we['’]ll|we will|we['’]re going to)\s+(?:now\s+|first\s+)?(?:start|begin|go|walk|take|look|show|turn|move|continue|cover|explain|teach|open|read)\b/i.test(last);
}
/** Development only: the teaching eval sets `window.synapseTestKeptGoingLimit` to stop a lesson after a few turns. */
function keptGoingLimit(): number {
  if (process.env.NODE_ENV === "production") return MAX_KEPT_GOING_TURNS;
  const limit = (window as typeof window & { synapseTestKeptGoingLimit?: unknown }).synapseTestKeptGoingLimit;
  return typeof limit === "number" ? Math.min(limit, MAX_KEPT_GOING_TURNS) : MAX_KEPT_GOING_TURNS;
}
/** What the learner sees as their line for a lesson turn the page started (the model gets KEEP_TEACHING_PROMPT). */
const KEPT_GOING_SHOWN = "(going on with the lesson)";
/**
 * A waiting keep_teaching call is answered this long before the voice has said the words before it (chunk 33): about
 * a model's first words after a tool result plus their first audio, so the next part starts as the last one ends.
 */
export const KEEP_TEACHING_LEAD_S = 4;
const CONTROL_TICK_MS = 50;
/** How long the build's words wait for the learner who talked over the voice to finish speaking (chunk 34). */
const LEARNER_FLOOR_MS = 12_000;
/** States where the tutor is waiting for the learner, so a click in a box can start a turn. */
const TUTOR_IDLE_STATES: ReadonlySet<OrbState> = new Set(["listening", "error"]);

const STATE_LABEL: Record<OrbState, string> = {
  connecting: "Getting ready…",
  listening: "Listening, just talk",
  transcribing: "Heard you…",
  thinking: "Thinking…",
  speaking: "Speaking, interrupt any time",
  error: "Voice mode unavailable",
};

function latestTranscript(text: string, max = 140): string {
  const trimmed = text.trim();
  if (trimmed.length <= max) return trimmed;
  const tail = trimmed.slice(trimmed.length - max);
  const space = tail.indexOf(" ");
  return "…" + (space > 0 ? tail.slice(space + 1) : tail);
}

interface ReadTiming {
  pieces: string[];
  marks: Array<{ start: number; end: number | null; through?: number } | undefined>;
  voiced: Array<VoicedSpans | undefined>;
}

const subscribeNoop = () => () => {};

export interface VoiceModeProps {
  providerId: ProviderId;
  model: string;
  voice: string;
  speechEngine?: SpeechEngineId;
  sessionId?: string;
  workspaceSessionKey?: string;
  activeWorkstation?: WorkstationRecord | null;
  onWorkstationPageChange?: (page: number) => void;
  origin: string;
  helperProbe: HelperProbe;
  onSessionIdChange?: (sessionId: string) => void;
  onTurnComplete?: (turn: { userText: string; assistantText: string; shown: string }) => void;
  onClose: () => void;
  /** Opens the workstation navigation, which stays hidden during voice until asked for. Clicking the mascot calls it. */
  onOpenNavigation?: () => void;
  /**
   * Set when the workstation rail hosts the voice options and model label (the app). The voice screen then has no
   * header; the options render into `navigationSlot` while the rail is open.
   */
  controlsInNavigation?: boolean;
  navigationSlot?: HTMLElement | null;
  openMic?: () => Promise<MediaStream>;
  startVad?: typeof startLocalMicVad;
  fetchImpl?: typeof fetch;
}

export function VoiceMode({
  providerId,
  model,
  voice,
  speechEngine = DEFAULT_SPEECH_ENGINE,
  sessionId,
  workspaceSessionKey,
  activeWorkstation = null,
  onWorkstationPageChange,
  origin,
  helperProbe,
  onSessionIdChange,
  onTurnComplete,
  onClose,
  onOpenNavigation,
  controlsInNavigation = false,
  navigationSlot = null,
  openMic = openNoiseSuppressedMic,
  startVad = startLocalMicVad,
  fetchImpl = fetch,
}: VoiceModeProps) {
  const [state, setState] = useState<OrbState>("connecting");
  const [userCaption, setUserCaption] = useState("");
  const [aiCaption, setAiCaption] = useState("");
  const [shown, setShown] = useState("");
  /** Fast replies: the learner's model is building the screen after the talker answered. */
  const [building, setBuilding] = useState(false);
  const historyKey = historyKeyFor(activeWorkstation?.id);
  // liveSaved: the latest turn is already in `turns` while its caption is still on screen.
  const [saved, setSaved] = useState(() => ({ key: historyKey, turns: readLocalTurns(historyKey), liveSaved: false }));
  if (saved.key !== historyKey) setSaved({ key: historyKey, turns: readLocalTurns(historyKey), liveSaved: false });
  useEffect(() => {
    const onCleared = (event: Event) => {
      if ((event as CustomEvent<string>).detail === historyKey) setSaved({ key: historyKey, turns: [], liveSaved: false });
    };
    window.addEventListener(HISTORY_CLEARED_EVENT, onCleared);
    return () => window.removeEventListener(HISTORY_CLEARED_EVENT, onCleared);
  }, [historyKey]);
  const [muted, setMuted] = useState(false);
  const [handsFree, setHandsFree] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [errorMsg, setErrorMsg] = useState("");
  const [speechWarning, setSpeechWarning] = useState<string | null>(null);
  const [isVoiceActive, setIsVoiceActive] = useState(false);
  const [along, setAlong] = useState<ReadAlong | null>(null);
  const [spokenWord, setSpokenWord] = useState(-1);
  const [viewerVisible, setViewerVisible] = useState(Boolean(activeWorkstation));
  const [viewerPage, setViewerPage] = useState(activeWorkstation?.currentPage ?? 1);
  /** The lesson's page for a finished turn's go-on check, which runs outside render. */
  const viewerPageRef = useRef(viewerPage);
  useEffect(() => { viewerPageRef.current = viewerPage; }, [viewerPage]);
  const [scrollRequest, setScrollRequest] = useState<{ edge: "top" | "bottom" }>();
  const [mode, setMode] = useState<"fit" | "fill" | "cover">("fit");
  const [zoom, setZoom] = useState(1);
  const [panX, setPanX] = useState(0);
  const [panY, setPanY] = useState(0);
  const [focusElementId, setFocusElementId] = useState<string | null>(null);
  const [focusBox, setFocusBox] = useState<NormalizedBox | null>(null);
  const [screenSharingEnabled, setScreenSharingEnabled] = useState(false);
  const [canvas, setCanvas] = useState<CanvasState>(EMPTY_CANVAS);
  // The canvas as last set, read inside a turn; and a board the model emptied mid-turn, shown only once the turn ends.
  const canvasNowRef = useRef(canvas);
  useLayoutEffect(() => { canvasNowRef.current = canvas; }, [canvas]);
  const heldEmptyRef = useRef<{ canvas: CanvasState; over: CanvasState } | null>(null);
  // Decision 45 (replaces drawing decision 20's previews): a call being written raises a curtain over the board.
  const { up: curtainUp, composing: curtainComposing, landed: curtainLanded } = useBuildCurtain();
  const [canvasScroll, setCanvasScroll] = useState<{ id: string }>();
  // The boxes the voice has just reached glow once (phase 7 chunk 6).
  const [pointAt, setPointAt] = useState<{ ids: string[]; key: number }>();
  const pointTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const pointAtBoxes = useCallback((ids: string[], why: "landed" | "control" | "point") => {
    if (!ids.length) return;
    console.info("[voice-mode] pointing at", { ids, why });
    clearTimeout(pointTimerRef.current);
    setPointAt({ ids, key: Date.now() });
    pointTimerRef.current = setTimeout(() => setPointAt(undefined), POINT_GLOW_MS);
  }, []);
  useEffect(() => () => clearTimeout(pointTimerRef.current), []);
  const canvasActive = isCanvasActive(canvas);
  // The curtain covers only a board with boxes; over an empty one the pill still says a build is on its way (review).
  const floatingActivity = curtainUp && canvasActive ? null : building
    ? "Putting it on screen…"
    : canvasActive && (state === "transcribing" || state === "thinking") ? STATE_LABEL[state] : null;

  const mounted = useSyncExternalStore(subscribeNoop, () => true, () => false);
  const screen = useSyncExternalStore(
    subscribeVoiceScreen,
    readVoiceScreen,
    () => DEFAULT_VOICE_SCREEN,
  );
  // Slides the learner turned off leave the board, and the boxes take their room (phase 7).
  const boardCanvas = useMemo(() => (screen.hideSlides ? syncSlideElement(canvas, false) : canvas), [canvas, screen.hideSlides]);
  // With boxes on screen the controls always auto-hide, so they never sit over content until reached for.
  const controlsAwake = useControlsAwake(screen.showControls && !canvasActive, canvasActive);

  // The canvas lives on the server (it survives reloads and restarts); read it when the session opens.
  // The app remounts voice mode per workstation, so a session change never shows the old canvas.
  useEffect(() => {
    if (!workspaceSessionKey) return;
    const abort = new AbortController();
    void fetchImpl(`/api/workspace/canvas?session=${encodeURIComponent(workspaceSessionKey)}`, { signal: abort.signal })
      .then(async (res) => {
        if (!res?.ok) throw new Error(`status ${res?.status}`);
        const body = (await res.json()) as { canvas?: CanvasState };
        if (!abort.signal.aborted && body.canvas && Array.isArray(body.canvas.elements)) setCanvas(body.canvas);
      })
      .catch((error) => {
        if (!abort.signal.aborted) console.warn("[WorkspaceCanvas] could not load the saved canvas", { workspaceSessionKey, error });
      });
    return () => abort.abort();
  }, [workspaceSessionKey, fetchImpl]);

  const prepareVoice = helperProbe.status === "ready" && helperProbe.prepare && speechEngine !== "pocket-tts";
  useEffect(() => {
    if (!prepareVoice) return;
    const abort = new AbortController();
    void fetchImpl(`${VOICE_HELPER_BASE}/v1/audio/prepare`, {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ voice }), signal: abort.signal,
    }).then(res => {
      if (!res.ok) console.warn("[VoiceHelper] voice preparation failed", { status: res.status });
    }).catch(error => { if (!abort.signal.aborted) console.warn("[VoiceHelper] voice preparation unavailable", error); });
    return () => abort.abort();
  }, [prepareVoice, voice, fetchImpl]);

  const canCapture = useSyncExternalStore(
    subscribeNoop,
    () => Boolean(openMic !== openNoiseSuppressedMic || navigator.mediaDevices?.getUserMedia),
    () => true,
  );

  const menuRef = useRef<HTMLDivElement>(null);
  const turnRef = useRef(0);
  const abortRef = useRef<AbortController | null>(null);
  /**
   * Chunk 34: the running turn while it builds out of sight. `quiet`: building with the voice silent, so the learner's
   * words go to the talker and the build goes on. `answering`: the talker is answering them; `hush` stops only that.
   */
  const asideRef = useRef<{
    quiet: () => boolean; answering: () => boolean; hush: () => void; cut: () => boolean; settle: () => void; ask: (words: string) => void;
  } | null>(null);
  /** What the learner said during builds and what the voice answered, told to the learner's model on its next turn. */
  const asidesRef = useRef<BuildAside[]>([]);
  const queueRef = useRef<PcmQueue | null>(null);
  /** Speech chunks taken from a feed whose audio is still being made (not yet in the queue). */
  const speechInFlightRef = useRef(0);
  const vadRef = useRef<VadHandle | null>(null);
  const micRef = useRef<Promise<MediaStream> | null>(null);
  const vadLevelRef = useRef(0);
  const stateRef = useRef<OrbState>("connecting");
  const mutedRef = useRef(false);
  const handsFreeRef = useRef(false);
  const holdingRef = useRef(false);
  const heldAudioRef = useRef<Float32Array[]>([]);
  const tutorStoppedAtRef = useRef(0);
  const timingRef = useRef<ReadTiming | null>(null);
  const sessionIdRef = useRef<string | undefined>(sessionId);
  /** The talker's own conversation (decision 16), separate from the builder's; kept while voice mode is open. */
  const talkerSessionRef = useRef<string | undefined>(undefined);

  const keptGoingRef = useRef(0);
  /** Lesson turns in a row that only talked, before the deck's end; one more turn is tried, then the lesson waits. */
  const stalledTurnsRef = useRef(0);
  const onCloseRef = useRef(onClose);
  useLayoutEffect(() => { onCloseRef.current = onClose; }, [onClose]);
  const configRef = useRef({
    providerId,
    model,
    voice,
    speechEngine,
    workspaceSessionKey,
    activeWorkstation,
    onWorkstationPageChange,
    origin,
    fetchImpl,
    onSessionIdChange,
    onTurnComplete,
  });
  useLayoutEffect(() => {
    configRef.current = {
      providerId,
      model,
      voice,
      speechEngine,
      workspaceSessionKey,
      activeWorkstation,
      onWorkstationPageChange,
      origin,
      fetchImpl,
      onSessionIdChange,
      onTurnComplete,
    };
  }, [
    providerId,
    model,
    voice,
    speechEngine,
    workspaceSessionKey,
    activeWorkstation,
    onWorkstationPageChange,
    origin,
    fetchImpl,
    onSessionIdChange,
    onTurnComplete,
  ]);

  useLayoutEffect(() => {
    sessionIdRef.current = sessionId;
  }, [sessionId]);

  useLayoutEffect(() => {
    handsFreeRef.current = handsFree;
  }, [handsFree]);

  const setVoiceState = useCallback((next: OrbState) => {
    if (stateRef.current === "speaking" && next !== "speaking") {
      tutorStoppedAtRef.current = performance.now();
    }
    stateRef.current = next;
    setState(next);
  }, []);

  const sharedMic = useCallback((): Promise<MediaStream> => {
    micRef.current ??= openMic().catch((error: unknown) => {
      micRef.current = null;
      throw error;
    });
    return micRef.current;
  }, [openMic]);

  useEffect(() => {
    return () => {
      const pending = micRef.current;
      micRef.current = null;
      void pending
        ?.then((stream) => stream.getTracks?.().forEach((track) => track.stop()))
        .catch(() => undefined);
    };
  }, []);

  const interrupt = useCallback(() => {
    turnRef.current++;
    abortRef.current?.abort();
    abortRef.current = null;
    queueRef.current?.stop();
  }, []);

  useEffect(() => () => interrupt(), [interrupt]);
  useEffect(
    () => () => {
      queueRef.current?.close();
      queueRef.current = null;
    },
    [],
  );

  const speakFeed = useCallback(
    async (
      feed: SpeechFeed,
      token: number,
      controller: AbortController,
      onFirstAudio: () => void,
      onChunkScheduled?: (upTo: number, endsAt: number) => void,
    ): Promise<void> => {
      const queue = (queueRef.current ??= new PcmQueue());
      const timing = timingRef.current;
      let started = false;

      for (;;) {
        if (token !== turnRef.current || controller.signal.aborted) return;
        const {
          speechEngine: activeEngine,
          voice: activeVoice,
          origin: activeOrigin,
          fetchImpl: activeFetch,
        } = configRef.current;
        const unchunked = activeEngine === "kokoro-unchunked";
        const text = feed.take();
        if (!text) {
          if (feed.done) break;
          await feed.next(controller.signal);
          continue;
        }
        // Words taken but not yet playing: the voice is not idle (chunk 34 lets the learner talk only when it is).
        speechInFlightRef.current += 1;
        try {
          const upTo = feed.takenUpTo;
          const units = unchunked ? [] : splitSpeechUnits(text);
          const pieces = unchunked ? [text] : units;
          if (!timing || pieces.length === 0) {
            onChunkScheduled?.(upTo, queue.scheduledEnd);
            continue;
          }

          const first = timing.pieces.length;
          timing.pieces.push(...pieces);
          setAlong(readAlongOf(timing.pieces));

          const marked = { next: -1 };
          let current = first;
          const skips = feed.skips;
          const stream = await helperSpeechStream(text, {
            engine: activeEngine,
            voice: activeVoice,
            origin: activeOrigin,
            fetchImpl: activeFetch,
            signal: controller.signal,
            ...(unchunked
              ? {}
              : {
                  units,
                  onUnit: (unit) => {
                    if (unit < units.length) marked.next = first + unit;
                  },
                }),
          });

          for await (const chunk of stream.chunks) {
            if (token !== turnRef.current || controller.signal.aborted) return;
            // The learner talked over these words during a build: they are dropped, the rest of the reply goes on.
            if (feed.skips !== skips) break;
            queue.enqueue(chunk, stream.sampleRate);
            const at = queue.scheduledEnd - chunk.length / stream.sampleRate;
            if (marked.next >= 0) {
              const previous = timing.marks[current];
              if (previous && current !== marked.next) previous.end = at;
              current = marked.next;
              marked.next = -1;
              timing.marks[current] = { start: at, end: null };
            } else if (!timing.marks[current]) {
              timing.marks[current] = {
                start: at,
                end: null,
                through: first + pieces.length - 1,
              };
            }
            addVoicedSpans((timing.voiced[current] ??= []), chunk, stream.sampleRate, at);
            if (!started) {
              started = true;
              onFirstAudio();
            }
            if (stateRef.current !== "speaking") setVoiceState("speaking");
          }
          const mark = timing.marks[current];
          if (mark) mark.end = queue.scheduledEnd;
          onChunkScheduled?.(upTo, queue.scheduledEnd);
        } finally {
          speechInFlightRef.current -= 1;
        }
      }

      await queue.drained(controller.signal);
    },
    [setVoiceState],
  );

  const runTurn = useCallback(
    /** shownAs: what the learner sees for this turn, when the model gets more (a box event's "Not spoken" note). */
    /** builderTask: the prompt for the learner's model when the talker already answered (chunk 34). */
    async (userText: string, shownAs: string = userText, keptGoing = false, builderTask?: string) => {
      const {
        providerId: activeProvider,
        model: activeModel,
        fetchImpl: activeFetch,
        onSessionIdChange: notifySession,
        onTurnComplete: notifyTurn,
      } = configRef.current;
      if (!activeModel.trim()) {
        setErrorMsg("Select a model before speaking.");
        setVoiceState("error");
        return;
      }

      const token = ++turnRef.current;
      // The learner spoke or acted: keep_teaching's count starts again.
      if (!keptGoing) {
        keptGoingRef.current = 0;
        stalledTurnsRef.current = 0;
      }
      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;

      setSaved((current) => ({ ...current, liveSaved: false }));
      setUserCaption(shownAs);
      setAiCaption("");
      setShown("");
      setErrorMsg("");
      setSpeechWarning(null);
      setAlong(null);
      setSpokenWord(-1);
      timingRef.current = null;
      setVoiceState("thinking");

      let fullText = "";
      let endRequested = false;
      // Words said before end_session were the goodbye: anything after it is a second one (Sonnet eval-deck8).
      let saidBeforeEnd = false;
      let keepGoing = false;
      // Words after the last keep_teaching: a question there waits for the learner (see askedTheLearner).
      let textAfterKeepTeaching = "";
      // The page this turn turned to, even while the turn is still held behind the voice.
      let lastShownPage: number | null = null;
      // A turn that turned a page, changed the board or played a box's scene is teaching (r6: Haiku's lesson turn only
      // played the next scenes of its pipeline box).
      let taughtTheDocument = false;
      // keep_teaching ended the reply at the part cap: words after it are a recap, and the next turn still starts (r4 eval).
      let replyEnded = false;
      let timedOut = false;
      let turnFailed = false;
      let deadline: ReturnType<typeof setTimeout> | undefined;
      const armDeadline = () => {
        clearTimeout(deadline);
        deadline = setTimeout(() => {
          timedOut = true;
          controller.abort();
        }, TURN_DEADLINE_MS);
      };
      armDeadline();

      const unchunked = configRef.current.speechEngine === "kokoro-unchunked";
      const feed = new SpeechFeed(unchunked ? HELPER_MAX_SPEECH_CHARS : MAX_SPEECH_CHUNK_CHARS);
      // control_element calls wait for the voice to reach the words said just before them (decision 14).
      const audioNow = () => queueRef.current?.currentTime ?? 0;
      const controls = new SpeechTimedControls();
      // Slide changes and zooms the voice has not reached yet: a measurement taken meanwhile shows the old view.
      let viewerHeld = 0;
      // Board changes wait for the voice too while a slide change or a box control is held, or the voice is ending the
      // last part (review: the next part's boxes landed while the voice still described the old slide; a scene cue held
      // for speech found its box already replaced and was dropped). They then share one queue, in the order called.
      let canvasHeld = 0;
      let aheadUntil = -Infinity;
      // Chunk 34: a put_elements call being written (or the fast builder running) is a build the learner may talk over.
      let drafting = false;
      let inBuilder = false;
      // One model speaks and builds: once it has spoken and its voice ran out while the reply goes on, it is building
      // (a put_elements call arrives whole, only after it is written; Haiku live check).
      let inReply = false;
      // The talker's brief asked for something new: the rest of this reply is dropped while the new turn starts.
      let superseded = false;
      let asideBusy: Promise<void> | null = null;
      // The builder's words that arrive while the talker answers; spoken after it.
      let heldText = "";
      // Open from the moment the learner talks over the voice during a build until their words are answered.
      let floor: { closed: Promise<void>; close: () => void } | null = null;
      const spokenAt = () => feed.caption.spoken.trimEnd().length + heldText.length;
      // Phase 7 chunk 1: a held change also cuts the speech there, so it fires as the voice reaches it, not when a long
      // speech chunk that ran on past it ends.
      const holdForVoice = (at: number, run: () => void, box?: string, lead?: number) => {
        feed.cueAt(at);
        controls.hold(at, run, audioNow(), box, lead);
      };
      feed.onSilentReach = (upTo) => controls.chunkScheduled(upTo, queueRef.current?.scheduledEnd ?? 0, audioNow());
      const controlClock = setInterval(() => controls.pending && controls.tick(audioNow()), CONTROL_TICK_MS);
      let speaking: Promise<void> | undefined;
      const startSpeaking = () => {
        speaking ??= (async () => {
          timingRef.current = { pieces: [], marks: [], voiced: [] };
          await speakFeed(feed, token, controller, () => {
            console.info("[voice-mode] first audio", { providerId: activeProvider, model: activeModel });
          }, (upTo, endsAt) => controls.chunkScheduled(upTo, endsAt, audioNow()));
        })().catch((error: unknown) => {
          if (controller.signal.aborted || token !== turnRef.current) return;
          const message =
            error instanceof VoiceHelperError ? error.message : "Could not speak the reply.";
          console.warn("[voice-mode] speech stopped, keeping text reply", { error: message });
          setSpeechWarning(message);
          controls.voiceLost();
        });
      };

      try {
        const activeWs = configRef.current.activeWorkstation;
        const scene = activeWs ? measureWorkspaceScene("") : null;
        const geometry = scene?.status === "measured" && scene.documentSize ? {
          page: scene.page, size: scene.documentSize, mode: scene.mode, zoom: scene.zoom,
          viewport: scene.viewport, pageBounds: scene.pageBounds, visiblePageBounds: scene.visiblePageBounds,
          clippedEdges: scene.clippedEdges, scroll: scene.scroll,
        } : null;
        const measured = geometry ? `\n\n[Current browser measurement] ${JSON.stringify(geometry)}` : "";
        const quizAfterTopic = readVoiceScreen().offerQuiz;
        // The space the boxes get: the board when boxes are showing, else the whole voice surface they would fill.
        const boardNode = document.querySelector<HTMLElement>("[data-canvas-board]") ?? document.querySelector<HTMLElement>("[data-voice-surface]");
        const board = boardNode && boardNode.clientWidth >= 1 && boardNode.clientHeight >= 1 ? { width: boardNode.clientWidth, height: boardNode.clientHeight } : null;
        const workspaceSessionKey = activeWs ? configRef.current.workspaceSessionKey || activeWs.id : "";
        // Read when each request is sent: the learner may switch Slides off while the talker answers (review).
        const workspaceFieldsNow = () => activeWs
          ? {
              workspaceTools: true,
              workspaceSessionKey,
              workspaceView: { workstationId: activeWs.id, page: geometry?.page ?? activeWs.currentPage,
                viewerVisible: Boolean(document.querySelector("[data-page-viewport]")),
                ...(readVoiceScreen().hideSlides ? { slidesHiddenByLearner: true } : {}),
                mode: geometry?.mode ?? "fit", zoom: geometry?.zoom ?? 1, ...(board ? { board } : {}) },
            }
          : {};
        // An aside runs while the builder's reply changes the screen, so it sends no view: the turn-start page and
        // Slides switch would overwrite the live session and undo a mid-reply change (review).
        const asideWorkspaceFields = activeWs ? { workspaceTools: true, workspaceSessionKey } : {};
        const builderSession = (id: string) => {
          sessionIdRef.current = id;
          notifySession?.(id);
        };
        /** Streams one provider reply into this turn's speech and screen; returns a talker's brief, if it sent one. */
        const streamReply = async (body: Record<string, unknown>, onSession: (id: string) => void): Promise<string | null> => {
          const response = await activeFetch("/api/conversation/stream", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(body),
            signal: controller.signal,
          });

          if (!response.ok || !response.body) {
            const payload = (await response.json().catch(() => ({}))) as { error?: unknown };
            const message =
              typeof payload.error === "string"
                ? payload.error
                : `Request failed (${response.status}).`;
            throw new Error(message);
          }

          let streamError: string | null = null;
          let brief: string | null = null;
          for await (const sse of readServerSentEvents(response.body)) {
            if (controller.signal.aborted || token !== turnRef.current) break;
            if (superseded) continue;
            const payload = JSON.parse(sse.data) as {
              text?: unknown;
              sessionId?: unknown;
              message?: unknown;
              type?: unknown;
              brief?: unknown;
            };
            if (sse.event === "tool" && typeof payload.type === "string") {
              armDeadline();
              const cmd = payload as unknown as WorkspaceUiCommand;
              if (replyEnded) {
                // The server refuses tool calls after keep_teaching ended the reply, but the board previews of a refused
                // put_elements still stream; they must neither stop the lesson going on nor raise the curtain (review).
                console.info("[voice-mode] keep_teaching ended the reply: dropped a tool event after it", { type: cmd.type });
                continue;
              }
              // Only a reply that ends at keep_teaching goes on by itself: after a waited call the model may close the
              // lesson or ask a question (review: Haiku closed after slide 53 and a kept turn still started).
              if (cmd.type !== "keep_teaching") keepGoing = false;
              if (cmd.type === "show_page" || cmd.type === "set_canvas" || cmd.type === "control_element") taughtTheDocument = true;
              if (cmd.type === "inspect_scene") {
                // Wait for the browser to paint the last command; hidden tabs pause frames, so fall back after 100 ms.
                await new Promise<void>((resolve) => {
                  const timer = setTimeout(resolve, 100);
                  requestAnimationFrame(() => requestAnimationFrame(() => { clearTimeout(timer); resolve(); }));
                });
                // Side by side, so both fit in the server's measurement timeout.
                await Promise.all([waitForCanvasMedia(), waitForLiveWidgetsReady(WIDGET_MEASURE_WAIT_MS)]);
                const result = await activeFetch("/api/workspace/scene", {
                  method: "POST", headers: { "Content-Type": "application/json" }, signal: controller.signal,
                  body: JSON.stringify({ requestId: cmd.requestId, scene: { ...measureWorkspaceScene(cmd.targetId), ...(viewerHeld > 0 || canvasHeld > 0 ? { heldForVoice: true } : {}) } }),
                });
                if (!result.ok) console.warn("[WorkspaceScene] measurement expired", { status: result.status });
              } else if (cmd.type === "show_page" || cmd.type === "hide_page" || cmd.type === "set_viewport") {
                if (cmd.type === "show_page") lastShownPage = cmd.page;
                // Slide changes and zooms wait for the voice like box controls (chunk 33): the model writes the next part
                // while the voice ends the last one, so the slide must not turn before the voice gets there. They share one
                // queue, so a zoom is never undone by the slide change called before it.
                const at = spokenAt();
                if (at > 0) console.info("[voice-mode] slide change held for speech", { type: cmd.type, at });
                viewerHeld += 1;
                holdForVoice(at, () => {
                  viewerHeld -= 1;
                  if (cmd.type === "show_page") {
                    setScrollRequest(undefined);
                    setMode("fit");
                    setViewerVisible(true);
                    setViewerPage(cmd.page);
                    setZoom(1);
                    setPanX(0);
                    setPanY(0);
                    setFocusElementId(null);
                    setFocusBox(null);
                    configRef.current.onWorkstationPageChange?.(cmd.page);
                  } else if (cmd.type === "hide_page") {
                    setViewerVisible(false);
                    setFocusElementId(null);
                    setFocusBox(null);
                  } else if (cmd.type === "set_viewport") {
                    setScrollRequest(cmd.scroll ? { edge: cmd.scroll } : undefined);
                    setMode(cmd.mode ?? "fit");
                    setZoom(cmd.zoom);
                    setPanX(cmd.panX);
                    setPanY(cmd.panY);
                    setFocusElementId(cmd.focusElementId);
                    setFocusBox(cmd.focusBox);
                  }
                });
              } else if (cmd.type === "set_layout") {
                saveVoiceScreen({
                  layout: cmd.layout,
                  size: cmd.size,
                  showText: cmd.showText,
                  ...(cmd.visualWidth !== undefined ? { visualWidth: cmd.visualWidth === "auto" ? null : cmd.visualWidth } : {}),
                  ...(cmd.mascotCorner ? { mascotCorner: cmd.mascotCorner } : {}),
                });
              } else if (cmd.type === "set_screen_sharing") {
                setScreenSharingEnabled(cmd.enabled);
              } else if (cmd.type === "preview_canvas" || cmd.type === "set_canvas") {
                drafting = cmd.type === "preview_canvas" && Boolean(cmd.canvas);
                const applyCanvas = () => {
                  // A stopped turn's held previews are flushed: a call cut off after its start must not raise the curtain (review).
                  if (cmd.type === "preview_canvas") return controller.signal.aborted || token !== turnRef.current ? undefined : curtainComposing(Boolean(cmd.canvas));
                  const before = canvasNowRef.current;
                  if (!isCanvasActive(cmd.canvas) && isCanvasActive(before)) {
                    // Hiding everything before the next part is built: the last boxes stay until new ones come or the turn ends.
                    heldEmptyRef.current = { canvas: cmd.canvas, over: before };
                    curtainComposing(false);
                    console.info("[WorkspaceCanvas] board emptied mid-turn; keeping the last boxes until the turn ends");
                  } else {
                    heldEmptyRef.current = null;
                    canvasNowRef.current = cmd.canvas;
                    curtainLanded(before, cmd.canvas);
                    const paintStarted = performance.now();
                    setCanvas(cmd.canvas);
                    setCanvasScroll(cmd.scrollToId ? { id: cmd.scrollToId } : undefined);
                    pointAtBoxes(findBoxesToPointAt(before, cmd.canvas), "landed");
                    // Board update to painted frame, for the layer 5 target (under 50 ms); a hidden tab paints nothing and logs nothing.
                    requestAnimationFrame(() => requestAnimationFrame(() => console.info("[WorkspaceCanvas] painted", {
                      boxes: cmd.canvas?.elements.length ?? 0, ms: Number((performance.now() - paintStarted).toFixed(1)),
                    })));
                  }
                };
                // A board change lands when the voice reaches the words said before it, like a presenter's next slide
                // (phase 7 chunk 1); with the voice already there or silent, that is now.
                const at = spokenAt();
                if (cmd.type === "set_canvas" && (controls.pending > 0 || at > feed.takenUpTo || audioNow() < aheadUntil)) console.info("[WorkspaceCanvas] board change held for speech", { at });
                canvasHeld += 1;
                holdForVoice(at, () => { canvasHeld -= 1; applyCanvas(); });
              } else if (cmd.type === "end_session") {
                endRequested = true;
                saidBeforeEnd = fullText.trim().length > 0;
              } else if (cmd.type === "keep_teaching") {
                keepGoing = true;
                textAfterKeepTeaching = "";
                if (cmd.endsReply) replyEnded = true;
                const requestId = cmd.requestId;
                if (requestId) {
                  // The tool waits for the voice (decision 48), answering KEEP_TEACHING_LEAD_S before it ends so the model's
                  // next words are written while the last ones play, not after a silence (chunk 33: 4-18 s gaps in the
                  // Sonnet deck eval). Slide changes wait for the voice, so the screen still turns when the voice gets there.
                  // The words before the call may end a sentence with no space
                  // after it, which the feed holds back for more text; a line break lets it be spoken now.
                  feed.push("\n");
                  startSpeaking();
                  const at = spokenAt();
                  holdForVoice(at, () => {
                    // Held controls flush when the learner stops the turn: then the tool is told to stop, not to go on.
                    const interrupted = controller.signal.aborted || token !== turnRef.current;
                    if (interrupted) console.info("[voice-mode] keep_teaching: the turn was interrupted while it waited", { at });
                    else {
                      console.info("[voice-mode] keep_teaching: the voice caught up", { at, audioTime: Number(audioNow().toFixed(2)) });
                      aheadUntil = audioNow() + KEEP_TEACHING_LEAD_S;
                      armDeadline();
                    }
                    void activeFetch("/api/workspace/scene", {
                      method: "POST", headers: { "Content-Type": "application/json" },
                      body: JSON.stringify({ requestId, scene: { status: interrupted ? "interrupted" : "voice_caught_up" } }),
                    }).then((answer) => {
                      if (!answer.ok) console.warn("[voice-mode] keep_teaching: the tool had stopped waiting", { status: answer.status });
                    }).catch((error: unknown) => console.warn("[voice-mode] keep_teaching: could not tell the tool the voice caught up", error));
                  }, undefined, KEEP_TEACHING_LEAD_S);
                }
              } else if (cmd.type === "control_element") {
                const at = spokenAt();
                console.info("[WidgetControl] held for speech", { id: cmd.id, at });
                holdForVoice(at, () => {
                  console.info("[WidgetControl] ran", { id: cmd.id, at, audioTime: Number(audioNow().toFixed(2)) });
                  if (!cmd.point) controlLiveWidget(cmd.id, cmd);
                  pointAtBoxes([cmd.id], cmd.point ? "point" : "control");
                }, cmd.id);
              }
            } else if (sse.event === "text" && typeof payload.text === "string") {
              armDeadline();
              if (replyEnded) {
                if (payload.text.trim()) console.info("[voice-mode] keep_teaching ended the reply: dropped words after it", { chars: payload.text.length });
                continue;
              }
              if (keepGoing) textAfterKeepTeaching += payload.text;
              if (endRequested && saidBeforeEnd) {
                if (payload.text.trim()) console.info("[voice-mode] end_session: dropped words after the goodbye", { chars: payload.text.length });
                continue;
              }
              fullText += payload.text;
              if (asideBusy || floor) {
                heldText += payload.text;
                continue;
              }
              feed.push(payload.text);
              setAiCaption(feed.caption.spoken);
              setShown(feed.caption.shown);
              if (!unchunked) startSpeaking();
            } else if (sse.event === "brief") {
              brief = typeof payload.brief === "string" ? payload.brief : null;
            } else if (sse.event === "done" && typeof payload.sessionId === "string") {
              onSession(payload.sessionId);
            } else if (sse.event === "error") {
              streamError = typeof payload.message === "string" ? payload.message : "Provider failed.";
            }
          }
          if (streamError) throw new Error(streamError);
          return brief;
        };

        // Fast replies (decision 16): the small talker answers aloud at once; the learner's model builds from its brief
        // and then speaks about what it built. Both feed the same speech queue, so the builder follows the talker.
        const talkerModel = activeWs && readVoiceScreen().fastReplies ? pickTalkerModel(activeProvider) : null;
        const talkerKey = `${TALKER_SESSION_KEY_PREFIX}${configRef.current.workspaceSessionKey || activeWs?.id || "default"}:${activeProvider}`;
        // Chunk 34: the learner speaks while the next part is built. The talker answers at once and the build goes on,
        // unless its brief asks for something new: then this reply stops and the learner's model gets the brief.
        // Idle: everything written so far was said (none left to take, none being made, none still playing).
        const voiceIdle = () => (queueRef.current?.remainingSeconds ?? 0) <= 0.05 && speechInFlightRef.current === 0
          && !feed.caption.spoken.slice(feed.takenUpTo).trim();
        const flushHeld = () => {
          if (!heldText || superseded || floor) return;
          feed.push(heldText);
          heldText = "";
          setAiCaption(feed.caption.spoken);
          setShown(feed.caption.shown);
          if (!unchunked) startSpeaking();
        };
        const closeFloor = () => {
          const open = floor;
          if (!open) return;
          floor = null;
          open.close();
          if (!asideBusy) flushHeld();
        };
        const openFloor = () => {
          if (floor) return;
          let close!: () => void;
          const closed = new Promise<void>((resolve) => { close = resolve; });
          // Barge-in needs 300 ms of speech, so the words normally arrive; this only covers words that never do.
          const timer = setTimeout(() => {
            console.info("[voice-mode] no words came after the learner talked over the build; it goes on");
            closeFloor();
          }, LEARNER_FLOOR_MS);
          floor = { closed, close: () => { clearTimeout(timer); close(); } };
        };
        controller.signal.addEventListener("abort", closeFloor, { once: true });
        const stillAnswering = () => asideBusy ?? floor?.closed;
        const buildGoing = () => drafting || inBuilder || (inReply && fullText.trim().length > 0);
        let asideController: AbortController | null = null;
        const askTalker = async (words: string) => {
          if (superseded || controller.signal.aborted || token !== turnRef.current) return;
          const asideModel = pickTalkerModel(activeProvider);
          const startedAt = performance.now();
          const escalate = (task: string | undefined, why: string) => {
            superseded = true;
            heldText = "";
            console.info("[voice-mode] stopping the build for what the learner said", { why });
            void runTurnRef.current(words, words, false, task);
          };
          if (!asideModel) return escalate(undefined, "no talker for this provider");
          console.info("[voice-mode] the learner spoke during a build; the talker answers", { providerId: activeProvider, model: asideModel });
          const ownController = new AbortController();
          asideController = ownController;
          const stopAside = () => ownController.abort();
          controller.signal.addEventListener("abort", stopAside, { once: true });
          const asideFeed = new SpeechFeed(unchunked ? HELPER_MAX_SPEECH_CHARS : MAX_SPEECH_CHUNK_CHARS);
          timingRef.current ??= { pieces: [], marks: [], voiced: [] };
          setUserCaption(words);
          const speakingAside = speakFeed(asideFeed, token, ownController, () => {
            console.info("[voice-mode] the talker's first audio during the build", { ms: Math.round(performance.now() - startedAt) });
          }).catch((error: unknown) => console.warn("[voice-mode] could not speak the talker's answer", error));
          let said = "";
          let brief: string | null = null;
          let failed = false;
          try {
            const talkerSession = talkerSessionRef.current ?? readStoredTalkerSession(talkerKey);
            const response = await activeFetch("/api/conversation/stream", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              signal: ownController.signal,
              body: JSON.stringify({
                providerId: activeProvider, model: asideModel, prompt: describeAsideForTalker(words), role: "talker", quizAfterTopic,
                ...(talkerSession ? { sessionId: talkerSession } : {}), ...asideWorkspaceFields,
              }),
            });
            if (!response.ok || !response.body) throw new Error(`Request failed (${response.status}).`);
            for await (const sse of readServerSentEvents(response.body)) {
              if (ownController.signal.aborted) break;
              const payload = JSON.parse(sse.data) as { text?: unknown; brief?: unknown; sessionId?: unknown; message?: unknown };
              // The talker's stream also carries the builder's screen commands (same session); this turn's own stream applies them.
              if (sse.event === "text" && typeof payload.text === "string") {
                said += payload.text;
                asideFeed.push(payload.text);
                setAiCaption(asideFeed.caption.spoken);
              } else if (sse.event === "brief") {
                brief = typeof payload.brief === "string" ? payload.brief : null;
              } else if (sse.event === "done" && typeof payload.sessionId === "string") {
                talkerSessionRef.current = payload.sessionId;
                storeTalkerSession(talkerKey, payload.sessionId);
              } else if (sse.event === "error") {
                throw new Error(typeof payload.message === "string" ? payload.message : "Provider failed.");
              }
            }
          } catch (error) {
            if (!ownController.signal.aborted) {
              failed = true;
              console.error("[voice-mode] the talker could not answer during the build", { providerId: activeProvider, model: asideModel, error });
            }
          } finally {
            asideFeed.finish();
            await speakingAside;
            controller.signal.removeEventListener("abort", stopAside);
            if (asideController === ownController) asideController = null;
          }
          if (superseded || controller.signal.aborted || token !== turnRef.current) return;
          if (ownController.signal.aborted) {
            console.info("[voice-mode] the learner cut the talker short; the build goes on");
            return;
          }
          if (failed || !said.trim()) return escalate(undefined, "the talker gave no answer");
          if (!briefKeepsBuild(brief)) return escalate(describeBuilderTask(words, said, brief ?? ""), "the brief asks for something new");
          asidesRef.current.push({ words, said });
          console.info("[voice-mode] the talker answered; the build goes on", { ms: Math.round(performance.now() - startedAt) });
        };
        const aside = {
          quiet: () => !superseded && !asideBusy && (floor !== null || (buildGoing() && voiceIdle()))
            && token === turnRef.current && !controller.signal.aborted,
          answering: () => asideBusy !== null,
          hush: () => {
            asideController?.abort();
            queueRef.current?.stop();
            openFloor();
          },
          // The learner talked over the voice during a build: only the voice stops, and the build goes on.
          cut: () => {
            if (superseded || asideBusy || !buildGoing() || token !== turnRef.current || controller.signal.aborted) return false;
            feed.skip();
            // What was dropped will not be heard: the controls timed to it run now.
            controls.chunkScheduled(feed.caption.spoken.length, audioNow(), audioNow());
            queueRef.current?.stop();
            openFloor();
            return true;
          },
          // The learner's words came to nothing (silence or noise): the build's words are spoken again.
          settle: closeFloor,
          ask: (words: string) => {
            const run: Promise<void> = (asideBusy ?? Promise.resolve()).then(() => askTalker(words)).finally(() => {
              if (asideBusy !== run) return;
              asideBusy = null;
              flushHeld();
            });
            asideBusy = run;
            closeFloor();
          },
        };
        if (activeWs) asideRef.current = aside;
        // Told once to the learner's model: what was said during its last build.
        const heardMeanwhile = () => describeAsidesForBuilder(asidesRef.current.splice(0));
        try {
          if (talkerModel && !builderTask) {
            const talkerSession = talkerSessionRef.current ?? readStoredTalkerSession(talkerKey);
            const brief = await streamReply({
              providerId: activeProvider, model: talkerModel, prompt: userText, role: "talker", quizAfterTopic,
              ...(talkerSession ? { sessionId: talkerSession } : {}), ...workspaceFieldsNow(),
            }, (id) => {
              talkerSessionRef.current = id;
              storeTalkerSession(talkerKey, id);
            });
            console.info("[voice-mode] talker answered", { providerId: activeProvider, talkerModel, briefChars: brief?.length ?? 0 });
            if (brief && token === turnRef.current && !controller.signal.aborted) {
              setBuilding(true);
              inBuilder = true;
              try {
                await streamReply({
                  providerId: activeProvider, model: activeModel.trim(), prompt: describeBuilderTask(userText, fullText, brief) + heardMeanwhile() + measured,
                  quizAfterTopic, ...(sessionIdRef.current ? { sessionId: sessionIdRef.current } : {}), ...workspaceFieldsNow(),
                }, builderSession);
              } catch (error) {
                if (controller.signal.aborted || token !== turnRef.current) throw error;
                // The learner already heard the answer: say the screen part failed instead of replacing it with an error.
                console.error("[voice-mode] builder failed after the talker answered", { providerId: activeProvider, model: activeModel, error });
                const note = " I couldn't put that on the screen just now; ask me again to try.";
                fullText += note;
                feed.push(note);
                setAiCaption(feed.caption.spoken);
                setShown(feed.caption.shown);
                if (!unchunked) startSpeaking();
              } finally {
                setBuilding(false);
                inBuilder = false;
              }
            }
          } else {
            inReply = true;
            try {
              await streamReply({
                providerId: activeProvider, model: activeModel.trim(), prompt: (builderTask ?? userText) + heardMeanwhile() + measured, quizAfterTopic,
                ...(sessionIdRef.current ? { sessionId: sessionIdRef.current } : {}), ...workspaceFieldsNow(),
              }, builderSession);
            } finally {
              inReply = false;
            }
          }
        } finally {
          clearTimeout(deadline);
          drafting = false;
          // The talker may still be answering what the learner said during the build: its words come before the end.
          // ...or still talking after talking over the voice: their words get answered before the turn ends.
          for (let waiting = stillAnswering(); waiting; waiting = stillAnswering()) await waiting;
          if (asideRef.current === aside) asideRef.current = null;
          feed.finish();
          // A reply that ended (or broke) mid-call leaves no curtain behind.
          curtainComposing(false);
        }
        if (unchunked && feed.caption.spoken.trim() && token === turnRef.current && !controller.signal.aborted) {
          startSpeaking();
        }
        if (speaking) await speaking;

        if (token === turnRef.current && !controller.signal.aborted) {
          setSpokenWord(Number.MAX_SAFE_INTEGER);
        }
      } catch (error) {
        if ((timedOut || !controller.signal.aborted) && token === turnRef.current) {
          turnFailed = true;
          queueRef.current?.stop();
          controller.abort();
          console.error("[voice-mode] turn failed", error);
          setErrorMsg(
            timedOut
              ? "The assistant went quiet for two minutes, so that turn was stopped. Ask again."
              : error instanceof Error
                ? error.message
                : "Voice reply failed. Please try again.",
          );
          setVoiceState("error");
        }
      } finally {
        clearTimeout(deadline);
        await speaking?.catch(() => undefined);
        clearInterval(controlClock);
        if (controller.signal.aborted || token !== turnRef.current) controls.flush();
        else await controls.drain(audioNow, undefined, undefined, () => controller.signal.aborted || token !== turnRef.current);
        // Held previews ran just now: one from a call the reply never finished would leave the curtain up (review).
        if (token === turnRef.current) curtainComposing(false);
        if (abortRef.current === controller) abortRef.current = null;
        const held = heldEmptyRef.current;
        if (held && canvasNowRef.current === held.over) {
          heldEmptyRef.current = null;
          canvasNowRef.current = held.canvas;
          setCanvas(held.canvas);
        }
      }

      if (fullText.trim() && token === turnRef.current && !controller.signal.aborted) {
        const turns = [...readLocalTurns(historyKey), { userText: shownAs, assistantText: fullText.trim() }].slice(-MAX_SAVED_TURNS);
        try { localStorage.setItem(historyKey, JSON.stringify(turns)); }
        catch (error) { console.warn("[ConversationHistory] could not persist turn", error); }
        setSaved({ key: historyKey, turns, liveSaved: true });
        notifyTurn?.({
          userText: shownAs,
          assistantText: fullText.trim(),
          shown: feed.caption.shown,
        });
      }
      const finished = token === turnRef.current && !turnFailed && !controller.signal.aborted;
      if (finished) setVoiceState("listening");
      // Decision 47: "close the chat" closes voice mode once the goodbye has been said.
      if (finished && endRequested) {
        console.info("[voice-mode] the tutor ended the session after its goodbye");
        onCloseRef.current();
        return;
      }
      // Decision 48: the lesson goes on by itself unless the learner speaks (a new turn) or stops it (interrupt).
      // A lesson turn that ends on a statement without keep_teaching, before the last page, goes on too. gpt-6-luna ended
      // a kept turn on "The deck continues with the next slide." (l2 eval) and the learner's "teach me these slides" turn
      // on "Next, we'll see what the deck says about compilers." (l3 eval); each time the lesson sat silent. A learner's
      // turn counts only when it taught the open document: a reply that only talks never starts a lesson, but one that
      // answers with a box or a point does, because gpt-6-luna began real lessons with boxes and no page turn (l3, l8
      // evals), and requiring a page turn would leave those silent (review). A lesson turn counts only when it taught, so
      // turns that only say "nothing is left" do not loop.
      const lessonWs = configRef.current.activeWorkstation;
      const deckDone = Boolean(lessonWs) && (lastShownPage ?? viewerPageRef.current) >= (lessonWs?.pageCount ?? Infinity);
      const lessonTurn = taughtTheDocument && (keptGoing || Boolean(lessonWs));
      const lessonTurnEndedOnStatement = finished && lessonTurn && !keepGoing && !endRequested && !replyEnded
        && fullText.trim().length > 0 && !askedTheLearner(fullText) && !deckDone;
      // A lesson turn that only talked, mid-deck, gets one more turn told to move on. gpt-6-luna's lesson turn re-said
      // the slide it had just taught in one sentence, and the lesson stopped on slide two of the deck (l6 eval). A
      // second such turn in a row waits for the learner, so a model with nothing left to say cannot loop.
      if (taughtTheDocument) stalledTurnsRef.current = 0;
      // The learner's turn counts too when it ended on a promise to go on and taught nothing (l7 eval).
      const lessonTurnStalled = finished && (keptGoing || promisedToGoOn(fullText)) && Boolean(lessonWs) && !taughtTheDocument
        && !keepGoing && !endRequested && !replyEnded && fullText.trim().length > 0 && !askedTheLearner(fullText) && !deckDone
        && stalledTurnsRef.current < 1;
      if (lessonTurnStalled) console.info("[voice-mode] keep_teaching: a lesson turn only talked, so the next one is told to move on", { page: viewerPageRef.current });
      if (lessonTurnEndedOnStatement) console.info("[voice-mode] keep_teaching: a lesson turn ended without keep_teaching, so the lesson goes on", { page: lastShownPage ?? viewerPageRef.current });
      if (finished && keepGoing && askedTheLearner(textAfterKeepTeaching)) {
        console.info("[voice-mode] keep_teaching: the reply ended on a question, so the lesson waits for the learner", { chars: textAfterKeepTeaching.length });
      } else if (finished && (keepGoing || lessonTurnEndedOnStatement || lessonTurnStalled)) {
        if (keptGoingRef.current >= keptGoingLimit()) {
          console.info("[voice-mode] keep_teaching: waiting for the learner after the limit", { turns: keptGoingRef.current });
        } else {
          setTimeout(() => {
            if (token !== turnRef.current || !TUTOR_IDLE_STATES.has(stateRef.current)) return;
            keptGoingRef.current += 1;
            if (lessonTurnStalled) stalledTurnsRef.current += 1;
            console.info("[voice-mode] keep_teaching: next lesson turn", { turn: keptGoingRef.current, stalled: lessonTurnStalled });
            void runTurnRef.current(lessonTurnStalled ? STALLED_LESSON_PROMPT : KEEP_TEACHING_PROMPT, KEPT_GOING_SHOWN, true);
          }, KEEP_TEACHING_PAUSE_MS);
        }
      }
    },
    [setVoiceState, speakFeed, historyKey, curtainComposing, curtainLanded, pointAtBoxes],
  );

  const runTurnRef = useRef(runTurn);
  useLayoutEffect(() => {
    runTurnRef.current = runTurn;
  }, [runTurn]);

  // Development only: lets the teaching eval (model-tests/e2e/spoken-teaching-sequence.mjs) start a turn with the
  // learner's sentence, skipping the fake microphone. Production builds never define it.
  useEffect(() => {
    if (process.env.NODE_ENV === "production") return;
    const testWindow = window as typeof window & {
      synapseTestTurn?: (text: string) => Promise<void>;
      synapseTestAside?: (text: string) => "quiet" | "over-voice" | "";
    };
    // Resolves when the turn is over: the reply streamed, its tools ran and its speech finished.
    testWindow.synapseTestTurn = (text) => runTurnRef.current(text);
    // Chunk 34: says something while a box is built, in a quiet moment or over the voice (as a barge-in would);
    // "" when nothing is being built now.
    testWindow.synapseTestAside = (text) => {
      const building = asideRef.current;
      if (!building) return "";
      const how = building.quiet() ? "quiet" : building.cut() ? "over-voice" : "";
      if (how) building.ask(text);
      return how;
    };
    return () => {
      delete testWindow.synapseTestTurn;
      delete testWindow.synapseTestAside;
    };
  }, []);

  // What the learner does in a box becomes a turn (decision 13); during a turn the latest one waits.
  const [widgetGate] = useState(() => new WidgetEventGate());
  const onWidgetEvent = useCallback((id: string, text: string) => {
    const outcome = widgetGate.offer(id, text, !TUTOR_IDLE_STATES.has(stateRef.current));
    if ("send" in outcome) void runTurnRef.current(widgetEventPrompt(outcome.send), outcome.send.text);
  }, [widgetGate]);
  useEffect(() => {
    if (!TUTOR_IDLE_STATES.has(state)) return;
    const waiting = widgetGate.release();
    if (waiting) void runTurnRef.current(widgetEventPrompt(waiting), waiting.text);
  }, [state, widgetGate]);

  const transcribeAndRun = useCallback(
    async (audio: Float32Array) => {
      // Chunk 34: words heard while the next part is built go to the talker; the build is not stopped.
      const building = asideRef.current;
      if (building?.quiet()) {
        try {
          const text = await transcribeSpeechUtterance(audio, {
            origin: configRef.current.origin,
            fetchImpl: configRef.current.fetchImpl,
          });
          if (!text) {
            building.settle();
            return;
          }
          if (asideRef.current === building) building.ask(text);
          else void runTurnRef.current(text);
        } catch (error) {
          console.warn("[voice-mode] could not hear what was said during the build; the build goes on", error);
          building.settle();
        }
        return;
      }
      interrupt();
      const controller = new AbortController();
      abortRef.current = controller;
      setUserCaption("");
      setAiCaption("");
      setErrorMsg("");
      setVoiceState("transcribing");
      const activeToken = turnRef.current;
      try {
        const text = await transcribeSpeechUtterance(audio, {
          origin: configRef.current.origin,
          fetchImpl: configRef.current.fetchImpl,
          signal: controller.signal,
        });
        if (activeToken !== turnRef.current || controller.signal.aborted) return;
        if (text) void runTurnRef.current(text);
        else setVoiceState("listening");
      } catch (error) {
        if (controller.signal.aborted || activeToken !== turnRef.current) return;
        setErrorMsg(
          error instanceof Error ? error.message : "Speech recognition is unavailable.",
        );
        setVoiceState("error");
      } finally {
        if (abortRef.current === controller) abortRef.current = null;
      }
    },
    [interrupt, setVoiceState],
  );

  // Local Silero VAD over the shared WebRTC noise-suppressed microphone stream.
  useEffect(() => {
    const initController = new AbortController();
    let disposed = false;
    if (!canCapture) return;

    void (async () => {
      try {
        const stream = await sharedMic();
        if (disposed) return;
        const vad = await startVad({
          stream,
          signal: initController.signal,
          isMuted: () => mutedRef.current,
          isHolding: () => holdingRef.current,
          // A quiet build is not the tutor holding the floor: the learner can talk to the talker meanwhile (chunk 34).
          isTutorSpeaking: () => handsFreeRef.current && stateRef.current === "speaking" && !asideRef.current?.quiet(),
          isTutorThinking: () => handsFreeRef.current && stateRef.current === "thinking" && !asideRef.current?.quiet(),
          tutorStoppedAt: () => tutorStoppedAtRef.current,
          canAcceptUtterance: () => {
            if (!handsFreeRef.current) return false;
            const current = stateRef.current;
            return current === "listening" || current === "thinking" || current === "error" || Boolean(asideRef.current?.quiet());
          },
          onVadLevel: (level) => {
            if (disposed) return;
            vadLevelRef.current = level;
          },
          onBargeIn: () => {
            if (asideRef.current?.answering()) {
              // Talking over the talker's answer during a build stops that answer only; the build goes on.
              console.info("[voice-mode] barge-in during a build: the talker stops, the build goes on");
              asideRef.current.hush();
              return;
            }
            if (asideRef.current?.cut()) {
              console.info("[voice-mode] barge-in during a build: the voice stops, the build goes on");
              return;
            }
            console.info("[voice-mode] barge-in: user talked over the assistant", {
              holdMs: BARGE_IN.holdMs,
              redemptionMs: SILERO_VAD_CONFIG.redemptionMs,
            });
            interrupt();
            setVoiceState("listening");
          },
          onHeldAudio: (audio) => {
            heldAudioRef.current.push(audio);
          },
          onUtterance: (audio) => {
            void transcribeAndRun(audio);
          },
        });
        if (disposed) {
          await vad.destroy();
          return;
        }
        vadRef.current = vad;
        if (mutedRef.current) await vad.pause();
        setVoiceState("listening");
      } catch (error) {
        if (disposed) return;
        console.warn("[voice-mode] Silero VAD failed to start:", error);
        setErrorMsg(describeMicError(error));
        setVoiceState("error");
      }
    })();

    return () => {
      disposed = true;
      initController.abort();
      interrupt();
      const handle = vadRef.current;
      vadRef.current = null;
      void handle?.destroy();
    };
  }, [canCapture, interrupt, setVoiceState, sharedMic, startVad, transcribeAndRun]);

  // Real-time microphone level meter driving "Listening to you…".
  useEffect(() => {
    let animFrame: number | null = null;
    let analyserCtx: AudioContext | null = null;
    let disposed = false;

    if (!canCapture || typeof window === "undefined") return;

    void sharedMic()
      .then((stream) => {
        if (disposed) return;
        const w = window as unknown as {
          AudioContext?: typeof AudioContext;
          webkitAudioContext?: typeof AudioContext;
        };
        const Ctor = w.AudioContext ?? w.webkitAudioContext;
        if (!Ctor) return;
        analyserCtx = new Ctor();
        if (typeof analyserCtx.createMediaStreamSource !== "function") return;
        const source = analyserCtx.createMediaStreamSource(stream);
        const analyser = analyserCtx.createAnalyser();
        analyser.fftSize = 256;
        analyser.smoothingTimeConstant = 0.25;
        source.connect(analyser);

        const bufferLength = analyser.frequencyBinCount;
        const dataArray = new Uint8Array(bufferLength);

        const sample = () => {
          if (disposed) return;
          if (mutedRef.current) {
            setIsVoiceActive(false);
            animFrame = requestAnimationFrame(sample);
            return;
          }
          analyser.getByteFrequencyData(dataArray);
          let sum = 0;
          const relevantBins = Math.min(bufferLength, 32);
          for (let i = 2; i < relevantBins; i++) sum += dataArray[i];
          const avg = sum / Math.max(1, relevantBins - 2);
          const normalized = Math.max(0, Math.min(1, (avg - 10) / 70));
          setIsVoiceActive(normalized > 0.08 || vadLevelRef.current > 0.3);
          animFrame = requestAnimationFrame(sample);
        };
        sample();
      })
      .catch((error: unknown) => {
        console.warn("[voice-mode] level meter could not open the microphone:", error);
      });

    return () => {
      disposed = true;
      if (animFrame) cancelAnimationFrame(animFrame);
      if (analyserCtx) {
        try {
          void analyserCtx.close();
        } catch {
          /* ignore */
        }
      }
    };
  }, [canCapture, sharedMic]);

  // Read-along word highlight loop while speaking.
  const following = screen.followWords && screen.showText && state === "speaking" && along !== null;
  useEffect(() => {
    if (!following || !along) return;
    let frame = 0;
    const tick = () => {
      frame = requestAnimationFrame(tick);
      const timing = timingRef.current;
      if (!timing) return;
      const now = queueRef.current?.currentTime ?? 0;
      const bySpeech = (index: number) => (timing.voiced[index]?.length ?? 0) > 0;
      const spoken = (index: number, until: number) =>
        voicedSecondsUntil(timing.voiced[index] ?? [], until);
      let piece = -1;
      let seconds = 0;
      let chars = 0;
      timing.marks.forEach((mark, index) => {
        if (!mark) return;
        if (mark.start <= now) piece = index;
        if (mark.end !== null) {
          seconds += bySpeech(index) ? spoken(index, Infinity) : mark.end - mark.start;
          for (let unit = index; unit <= (mark.through ?? index); unit++) {
            chars += (timing.pieces[unit]?.length ?? 0) + 1;
          }
        }
      });
      if (piece < 0) return;
      const mark = timing.marks[piece]!;
      const measured = bySpeech(piece);
      const perChar =
        chars > 0
          ? seconds / chars
          : measured
            ? DEFAULT_VOICED_SECONDS_PER_CHAR
            : DEFAULT_SECONDS_PER_CHAR;
      const elapsed = measured ? spoken(piece, now) : now - mark.start;
      const duration =
        mark.end === null ? null : measured ? spoken(piece, Infinity) : mark.end - mark.start;
      const word = spokenWordIndex(along, piece, elapsed, duration, perChar, mark.through ?? piece);
      setSpokenWord((previous) => (word > previous ? word : previous));
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [following, along]);

  useEffect(() => {
    if (!menuOpen) return;
    const onPointerDown = (event: PointerEvent) => {
      if (menuRef.current && !menuRef.current.contains(event.target as Node)) setMenuOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.stopPropagation();
        setMenuOpen(false);
      }
    };
    window.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("keydown", onKeyDown, true);
    return () => {
      window.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown, true);
    };
  }, [menuOpen]);

  const talk = usePushToTalk({
    enabled: !handsFree && !muted && canCapture && state !== "connecting",
    onStart: () => {
      if (stateRef.current !== "listening") interrupt();
      heldAudioRef.current = [];
      holdingRef.current = true;
      setAiCaption("");
      setUserCaption("");
      setErrorMsg("");
      setVoiceState("listening");
    },
    onEnd: () => {
      holdingRef.current = false;
      const chunks = heldAudioRef.current;
      heldAudioRef.current = [];
      const total = chunks.reduce((sum, chunk) => sum + chunk.length, 0);
      if (total === 0) {
        setUserCaption("");
        setVoiceState("listening");
        return;
      }
      const combined = new Float32Array(total);
      let offset = 0;
      for (const chunk of chunks) {
        combined.set(chunk, offset);
        offset += chunk.length;
      }
      void transcribeAndRun(combined);
    },
    onCancel: () => {
      holdingRef.current = false;
      heldAudioRef.current = [];
      setUserCaption("");
      if (stateRef.current === "transcribing") setVoiceState("listening");
    },
  });

  const toggleMute = () => {
    const next = !mutedRef.current;
    mutedRef.current = next;
    setMuted(next);
    if (next) {
      void vadRef.current?.pause();
      setIsVoiceActive(false);
    } else {
      void vadRef.current?.start();
    }
  };

  const slideViewer = useMemo(() => {
    if (!viewerVisible || screen.hideSlides || !activeWorkstation) return null;
    return (
          <SlideViewer
            fitToContent={!canvasActive && screen.visualWidth === "content"}
            fillHeight={canvasActive}
            workstation={activeWorkstation}
            page={viewerPage}
            scrollRequest={scrollRequest}
            mode={mode}
            zoom={zoom}
            panX={panX}
            panY={panY}
            focusElementId={focusElementId}
            focusBox={focusBox}
            screenSharingEnabled={screenSharingEnabled}
            fetchImpl={fetchImpl}
            onPageChange={(nextPage) => {
              setScrollRequest(undefined);
              setViewerPage(nextPage);
              setMode("fit");
              setZoom(1);
              setPanX(0);
              setPanY(0);
              setFocusElementId(null);
              setFocusBox(null);
              onWorkstationPageChange?.(nextPage);
            }}
            onViewportChange={(patch) => {
              setScrollRequest(undefined);
              if (patch.reset) {
                setMode(patch.mode ?? "fit");
                setZoom(1);
                setPanX(0);
                setPanY(0);
                setFocusElementId(null);
                setFocusBox(null);
                return;
              }
              if (patch.zoom !== undefined) setZoom(patch.zoom);
              if (patch.panX !== undefined) setPanX(patch.panX);
              if (patch.panY !== undefined) setPanY(patch.panY);
            }}
          />
    );
  }, [
    viewerVisible,
    screen.hideSlides,
    activeWorkstation,
    canvasActive,
    screen.visualWidth,
    viewerPage,
    scrollRequest,
    mode,
    zoom,
    panX,
    panY,
    focusElementId,
    focusBox,
    screenSharingEnabled,
    fetchImpl,
    onWorkstationPageChange,
  ]);

  const toggleSlides = () => {
    const hide = !screen.hideSlides;
    console.info("[voice-mode] the learner turned the slides", { shown: !hide });
    saveVoiceScreen({ hideSlides: hide });
    if (!hide) {
      setViewerVisible(true);
      // The board may hold the slide box hidden from when Slides were off: bring it back with the switch (review).
      setCanvas((current) => (isCanvasActive(current) ? syncSlideElement(current, true) : current));
    }
    setMenuOpen(false);
    // A lesson reply runs for minutes: the tools hear of it now, not at the next request (r4 eval).
    if (activeWorkstation) {
      const session = workspaceSessionKey || activeWorkstation.id;
      void fetchImpl(`/api/workspace/slides?session=${encodeURIComponent(session)}`, {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ hidden: hide }),
      }).then((answer) => {
        if (!answer.ok) console.warn("[voice-mode] could not tell the tools the slides changed", { status: answer.status });
      }).catch((error: unknown) => console.warn("[voice-mode] could not tell the tools the slides changed", error));
    }
  };

  const voiceOptionItems = (
    <>
              {activeWorkstation && (
              <button
                type="button"
                role="menuitemcheckbox"
                aria-checked={!screen.hideSlides}
                onClick={toggleSlides}
                data-testid="slides-toggle"
                className="flex w-full items-start gap-2.5 rounded-lg px-2.5 py-2 text-left text-sm transition-colors hover:bg-accent hover:text-accent-foreground"
              >
                <span className="mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center" aria-hidden>
                  {!screen.hideSlides ? <Check className="h-3.5 w-3.5 text-primary" /> : null}
                </span>
                <span className="flex min-w-0 flex-col">
                  <span className="font-medium leading-tight">Slides</span>
                  <span className="text-xs leading-tight text-muted-foreground">
                    Show the document beside the boxes
                  </span>
                </span>
              </button>
              )}
              <button
                type="button"
                role="menuitemcheckbox"
                aria-checked={handsFree}
                onClick={() => {
                  setHandsFree((prev) => !prev);
                  setMenuOpen(false);
                }}
                className="flex w-full items-start gap-2.5 rounded-lg px-2.5 py-2 text-left text-sm transition-colors hover:bg-accent hover:text-accent-foreground"
              >
                <span className="mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center" aria-hidden>
                  {handsFree ? <Check className="h-3.5 w-3.5 text-primary" /> : null}
                </span>
                <span className="flex min-w-0 flex-col">
                  <span className="font-medium leading-tight">Hands-free</span>
                  <span className="text-xs leading-tight text-muted-foreground">
                    Automatic turn-taking
                  </span>
                </span>
              </button>
              <button
                type="button"
                role="menuitemcheckbox"
                aria-checked={screen.showText}
                onClick={() => {
                  saveVoiceScreen({ showText: !screen.showText });
                  setMenuOpen(false);
                }}
                className="flex w-full items-start gap-2.5 rounded-lg px-2.5 py-2 text-left text-sm transition-colors hover:bg-accent hover:text-accent-foreground"
              >
                <span className="mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center" aria-hidden>
                  {screen.showText ? <Check className="h-3.5 w-3.5 text-primary" /> : null}
                </span>
                <span className="flex min-w-0 flex-col">
                  <span className="font-medium leading-tight">Show reply text</span>
                  <span className="text-xs leading-tight text-muted-foreground">
                    Live spoken caption
                  </span>
                </span>
              </button>
              <button
                type="button"
                role="menuitemcheckbox"
                aria-checked={screen.followWords}
                onClick={() => {
                  saveVoiceScreen({ followWords: !screen.followWords });
                  setMenuOpen(false);
                }}
                className="flex w-full items-start gap-2.5 rounded-lg px-2.5 py-2 text-left text-sm transition-colors hover:bg-accent hover:text-accent-foreground"
              >
                <span className="mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center" aria-hidden>
                  {screen.followWords ? <Check className="h-3.5 w-3.5 text-primary" /> : null}
                </span>
                <span className="flex min-w-0 flex-col">
                  <span className="font-medium leading-tight">Follow spoken words</span>
                  <span className="text-xs leading-tight text-muted-foreground">
                    Highlight as it speaks
                  </span>
                </span>
              </button>
              <button
                type="button"
                role="menuitemcheckbox"
                aria-checked={screen.offerQuiz}
                onClick={() => {
                  saveVoiceScreen({ offerQuiz: !screen.offerQuiz });
                  setMenuOpen(false);
                }}
                className="flex w-full items-start gap-2.5 rounded-lg px-2.5 py-2 text-left text-sm transition-colors hover:bg-accent hover:text-accent-foreground"
              >
                <span className="mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center" aria-hidden>
                  {screen.offerQuiz ? <Check className="h-3.5 w-3.5 text-primary" /> : null}
                </span>
                <span className="flex min-w-0 flex-col">
                  <span className="font-medium leading-tight">Offer a quiz after each topic</span>
                  <span className="text-xs leading-tight text-muted-foreground">
                    Luna asks first; the quiz plays itself
                  </span>
                </span>
              </button>
              <button
                type="button"
                role="menuitemcheckbox"
                aria-checked={screen.fastReplies}
                onClick={() => {
                  saveVoiceScreen({ fastReplies: !screen.fastReplies });
                  setMenuOpen(false);
                }}
                className="flex w-full items-start gap-2.5 rounded-lg px-2.5 py-2 text-left text-sm transition-colors hover:bg-accent hover:text-accent-foreground"
              >
                <span className="mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center" aria-hidden>
                  {screen.fastReplies ? <Check className="h-3.5 w-3.5 text-primary" /> : null}
                </span>
                <span className="flex min-w-0 flex-col">
                  <span className="font-medium leading-tight">Fast replies (two models)</span>
                  <span className="text-xs leading-tight text-muted-foreground">
                    A quick voice answers while the screen is built
                  </span>
                </span>
              </button>
              <button
                type="button"
                role="menuitemcheckbox"
                aria-checked={!screen.showControls}
                onClick={() => {
                  saveVoiceScreen({ showControls: !screen.showControls });
                  setMenuOpen(false);
                }}
                className="flex w-full items-start gap-2.5 rounded-lg px-2.5 py-2 text-left text-sm transition-colors hover:bg-accent hover:text-accent-foreground"
              >
                <span className="mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center" aria-hidden>
                  {!screen.showControls ? <Check className="h-3.5 w-3.5 text-primary" /> : null}
                </span>
                <span className="flex min-w-0 flex-col">
                  <span className="font-medium leading-tight">Auto-hide controls</span>
                  <span className="text-xs leading-tight text-muted-foreground">
                    Fade buttons when idle
                  </span>
                </span>
              </button>
    </>
  );

  const words = (
          <ConversationHistory history={saved.liveSaved ? saved.turns.slice(0, -1) : saved.turns} live={`${aiCaption.length}:${spokenWord}`}>
          <div className={canvasActive ? "flex w-full flex-col items-start space-y-2 text-left" : "flex min-h-24 w-full max-w-xl flex-col items-center space-y-3 text-center"}>
            {userCaption && (
              <p className="text-sm text-muted-foreground">{latestTranscript(userCaption)}</p>
            )}
            {!userCaption &&
              state === "listening" &&
              isVoiceActive &&
              (handsFree || talk.holding) && (
                <p className="text-xs font-medium tracking-wide text-sky-400 animate-pulse">
                  Listening to you…
                </p>
              )}
            {aiCaption && (
              <ReadAlongText
                text={aiCaption}
                words={along?.words ?? []}
                current={screen.followWords && screen.showText && along ? spokenWord : null}
              />
            )}
          </div>
          </ConversationHistory>
  );

  const visual = canvasActive ? (
    <CanvasBoard
      canvas={boardCanvas}
      curtain={curtainUp ? (
        <>
          <VoiceMascot state={state} small={false} />
          <p aria-live="polite" className="text-sm text-muted-foreground">Putting the next part on screen…</p>
        </>
      ) : undefined}
      onWidgetEvent={onWidgetEvent}
      slide={slideViewer}
      scrollRequest={canvasScroll}
      pointAt={pointAt}
      replyClearOf={screen.mascotCorner === "bottom-left" ? "left" : screen.mascotCorner === "bottom-right" ? "right" : undefined}
      reply={screen.showText && (aiCaption || userCaption || shown || saved.turns.length) ? (
        <div className="flex flex-col gap-3">
          {words}
          {shown && <TeachingBlocks text={shown} />}
        </div>
      ) : undefined}
    />
  ) : !slideViewer && !shown ? null : (
    <div className="flex h-full min-h-0 flex-col gap-3">
      {slideViewer}
      {shown && <TeachingBlocks text={shown} />}
    </div>
  );

  const portal = (node: ReactNode) =>
    !mounted || typeof document === "undefined" ? null : createPortal(node, document.body);

  if (!canCapture) {
    return portal(
      <VoiceShell
        label="Voice mode unavailable"
        closeLabel="Close voice mode"
        onClose={onClose}
      >
        <div className="flex flex-1 flex-col items-center justify-center p-6 text-center">
          <div className="max-w-md space-y-4">
            <p className="text-lg font-semibold">Voice mode isn&apos;t available in this browser.</p>
            <p className="text-sm text-muted-foreground">
              This browser cannot capture microphone audio. Chrome, Edge, or Safari on desktop or
              mobile all work.
            </p>
            <button
              type="button"
              onClick={onClose}
              className="rounded-full bg-primary px-6 py-3 text-sm font-semibold text-primary-foreground"
            >
              Close
            </button>
          </div>
        </div>
      </VoiceShell>,
    );
  }

  return portal(
    <VoiceShell
      label="Voice conversation mode"
      title={controlsInNavigation ? undefined : `${providerId} · ${model || "no model"}`}
      closeLabel="Close voice mode"
      onClose={onClose}
      showClose={!controlsInNavigation}
      leading={controlsInNavigation ? undefined : 
        <div className="flex items-center gap-1">
        {onOpenNavigation && (
          <button
            type="button"
            onClick={onOpenNavigation}
            aria-label="Open workstations"
            title="Open workstations"
            className="group relative flex h-10 w-10 pointer-coarse:h-11 pointer-coarse:w-11 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-muted/50 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/50"
          >
            <SynapseLogo className="h-6 w-6 transition-all duration-200 group-hover:scale-0 group-hover:opacity-0 group-focus-visible:scale-0 group-focus-visible:opacity-0" title="" />
            <PanelLeftOpen className="absolute h-5 w-5 scale-0 opacity-0 transition-all duration-200 group-hover:scale-100 group-hover:opacity-100 group-focus-visible:scale-100 group-focus-visible:opacity-100" strokeWidth={1.75} />
          </button>
        )}
        <div ref={menuRef} className="relative">
          <button
            type="button"
            onClick={() => setMenuOpen((open) => !open)}
            aria-label="Voice options"
            aria-haspopup="menu"
            aria-expanded={menuOpen}
            data-testid="voice-menu-button"
            className="flex h-10 w-10 pointer-coarse:h-11 pointer-coarse:w-11 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-muted/50 hover:text-foreground"
          >
            <MoreHorizontal className="h-5 w-5" />
          </button>
          {menuOpen && (
            <div
              role="menu"
              aria-label="Voice options"
              className="absolute left-0 top-12 z-50 min-w-56 rounded-xl border border-border/70 bg-popover p-1.5 text-popover-foreground shadow-lg"
            >
              {voiceOptionItems}
            </div>
          )}
        </div>
        </div>
      }
    >
      <VoiceStage
        prefs={screen}
        visual={visual}
        canvas={canvasActive}
        onMascotClick={onOpenNavigation}
        onMascotCornerChange={(mascotCorner) => saveVoiceScreen({ mascotCorner })}
        notices={
          <>
            {helperProbe.status === "unreachable" && (
              <div className="max-w-md rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-center text-xs text-amber-800 dark:text-amber-300">
                <p>Voice helper offline. Start it for Parakeet STT and Pocket TTS:</p>
                <code className="mt-1 block select-all font-mono text-[11px] text-amber-950 dark:text-amber-100">
                  {helperStartCommand(origin)}
                </code>
              </div>
            )}
            {helperProbe.status === "ready" && !helperProbe.stt && (
              <p className="max-w-md text-center text-xs text-amber-700 dark:text-amber-300">
                Voice helper started without speech recognition (<code>--stt-model none</code>).
                Restart without that flag to transcribe voice.
              </p>
            )}
            {speechWarning && (
              <p className="max-w-sm text-center text-xs text-amber-700 dark:text-amber-300">{speechWarning}</p>
            )}
            {state === "error" && (
              <p className="max-w-sm text-center text-xs text-red-500">{errorMsg}</p>
            )}
            {!floatingActivity && (state === "transcribing" || state === "thinking") && (
              <p
                className="text-center text-xs text-muted-foreground"
                aria-live="polite"
                data-testid="voice-activity"
              >
                {STATE_LABEL[state]}
              </p>
            )}
          </>
        }
        words={words}
        orb={
          <>
            {/* While the curtain is up the one mascot is in it, big; it moves back to its corner when the board shows. */}
            {!(canvasActive && curtainUp) && <VoiceMascot state={state} small={Boolean(shown || canvasActive || (viewerVisible && activeWorkstation))} />}
            <p className="sr-only" aria-live="polite">
              {STATE_LABEL[state]}
            </p>
          </>
        }
        controlsVisible={controlsAwake || muted || talk.holding}
        controls={
          <VoiceControls
            muted={muted}
            handsFree={handsFree}
            holding={talk.holding}
            talkHandlers={talk.handlers}
            onToggleMute={toggleMute}
            onEnd={onClose}
          />
        }
      />
      {controlsInNavigation && navigationSlot && createPortal(
        <div role="group" aria-label="Voice options" className="flex flex-col gap-0.5" data-testid="voice-options-in-navigation">
          <p className="truncate px-2.5 pb-1 text-xs font-semibold text-muted-foreground" data-testid="voice-model-label">
            {providerId} · {model || "no model"}
          </p>
          {voiceOptionItems}
        </div>,
        navigationSlot,
      )}
      {/* Over the boxes, what's happening floats at the top: a line above the board would shrink and rescale every box
          each turn. Fast replies: after the quick spoken answer, it says the screen part is coming. */}
      {floatingActivity && createPortal(
        <p
          aria-live="polite"
          data-testid="voice-activity"
          data-building={building || undefined}
          className="pointer-events-none fixed left-1/2 top-3 z-[90] flex -translate-x-1/2 items-center gap-2 rounded-full border border-border/70 bg-background/90 px-3 py-1.5 text-xs text-muted-foreground shadow-sm backdrop-blur"
        >
          <span className="h-2 w-2 animate-pulse rounded-full bg-primary motion-reduce:animate-none" aria-hidden />
          {floatingActivity}
        </p>,
        document.body,
      )}
      <AnimatePresence />
    </VoiceShell>
  );
}
