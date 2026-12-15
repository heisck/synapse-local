import type { WorkspaceUiCommand, WorkspaceUiState } from "./workspace-tools";
import { CanvasFileStore } from "../workspace/canvas-file-store";
import { EMPTY_CANVAS, isCanvasActive, syncSlideElement } from "../workspace/canvas-state";

const DEFAULT_UI_STATE: WorkspaceUiState = {
  workstationId: null,
  viewerVisible: false,
  page: 1,
  layout: "visual-left",
  size: "balanced",
  showText: true,
  zoom: 1,
  panX: 0,
  panY: 0,
  focusElementId: null,
  focusBox: null,
  screenSharingEnabled: false,
};

type CommandListener = (command: WorkspaceUiCommand) => void;
interface Listener { fn: CommandListener }

export const MEASUREMENT_TIMEOUT_MS = 6000;
/**
 * The longest keep_teaching waits for the voice (decision 48): under the page's 120 s turn deadline, which a silent
 * wait would otherwise trip, and Node fetch's 300 s limit on the tool bridge.
 */
export const VOICE_WAIT_TIMEOUT_MS = 100_000;

export class WorkspaceSessionStore {
  private loadedCanvases = new Map<string, Promise<void>>();

  /** `canvasFiles` persists each session's canvas; without it (tests) the canvas lives in memory only. */
  constructor(private readonly canvasFiles?: CanvasFileStore) {}

  /** Reads the saved canvas once per session, before the first turn or tool call needs it. */
  ensureCanvasLoaded(sessionKey: string): Promise<void> {
    if (!this.canvasFiles) return Promise.resolve();
    let loading = this.loadedCanvases.get(sessionKey);
    if (!loading) {
      const files = this.canvasFiles;
      loading = files.load(sessionKey).then((canvas) => {
        // A canvas set while the file was loading is newer than the file.
        if (!this.getState(sessionKey).canvas) this.syncContext(sessionKey, { canvas });
      });
      this.loadedCanvases.set(sessionKey, loading);
    }
    return loading;
  }

  private measurements = new Map<string, (scene: Record<string, unknown>) => void>();
  /** Per session: each widget box's code when last measured and the commands that code registered. */
  private widgetCommands = new Map<string, Map<string, { content: string; commands: string[] }>>();

  /**
   * Keeps the commands each widget registered, from a measurement of the board the server holds. A board held for the
   * voice is the one before the change, so it is not kept: its commands could belong to the widget's old code.
   */
  private noteWidgetCommands(sessionKey: string, scene: Record<string, unknown>) {
    const measured = (scene.canvas as { elements?: unknown } | undefined)?.elements;
    if (scene.heldForVoice || !Array.isArray(measured)) return;
    const elements = this.getState(sessionKey).canvas?.elements ?? [];
    const known = new Map<string, { content: string; commands: string[] }>();
    for (const box of measured as Array<{ id?: unknown; widget?: { commands?: unknown } }>) {
      const commands = box?.widget?.commands;
      const element = elements.find((item) => item.id === box?.id && item.kind === "widget");
      if (element && Array.isArray(commands) && commands.length && commands.every((name) => typeof name === "string")) {
        known.set(element.id, { content: element.content, commands: commands as string[] });
      }
    }
    this.widgetCommands.set(sessionKey, known);
  }

  /** The commands a widget's current code registered; undefined when it was not measured since its code changed. */
  widgetCommandsFor(sessionKey: string, id: string): string[] | undefined {
    const entry = this.widgetCommands.get(sessionKey)?.get(id);
    const element = this.getState(sessionKey).canvas?.elements.find((item) => item.id === id);
    return entry && element?.content === entry.content ? entry.commands : undefined;
  }

  inspectScene(sessionKey: string, targetId?: string): Promise<Record<string, unknown>> {
    if (!this.listeners.get(sessionKey)?.size) return Promise.resolve({ status: "workspace_disconnected" });
    const requestId = crypto.randomUUID();
    return new Promise((resolve) => {
      const finish = (scene: Record<string, unknown>) => {
        clearTimeout(timer);
        this.measurements.delete(requestId);
        this.noteWidgetCommands(sessionKey, scene);
        resolve(scene);
      };
      // A busy page (KaTeX in many boxes, speech starting) can take a few seconds to paint and measure.
      const timer = setTimeout(() => finish({ status: "measurement_timeout" }), MEASUREMENT_TIMEOUT_MS);
      this.measurements.set(requestId, finish);
      this.deliver(sessionKey, { type: "inspect_scene", requestId, targetId });
    });
  }

  /**
   * Decision 48: sends keep_teaching to the page and waits until its voice has said everything written before the call,
   * so the next part of the lesson is built and shown only when the voice gets there. The page answers through
   * receiveScene with status "voice_caught_up", or "interrupted" when the learner stopped the turn first.
   */
  waitForVoice(sessionKey: string, signal?: AbortSignal): Promise<"voice_caught_up" | "still_speaking" | "workspace_disconnected" | "cancelled"> {
    if (!this.listeners.get(sessionKey)?.size) return Promise.resolve("workspace_disconnected");
    if (signal?.aborted) return Promise.resolve("cancelled");
    const requestId = crypto.randomUUID();
    return new Promise((resolve) => {
      const finish = (status: "voice_caught_up" | "still_speaking" | "cancelled") => {
        clearTimeout(timer);
        signal?.removeEventListener("abort", onAbort);
        this.measurements.delete(requestId);
        resolve(status);
      };
      const onAbort = () => finish("cancelled");
      const timer = setTimeout(() => finish("still_speaking"), VOICE_WAIT_TIMEOUT_MS);
      signal?.addEventListener("abort", onAbort, { once: true });
      this.measurements.set(requestId, (scene) => finish(scene.status === "interrupted" ? "cancelled" : "voice_caught_up"));
      this.deliver(sessionKey, { type: "keep_teaching", requestId });
    });
  }

  receiveScene(requestId: string, scene: Record<string, unknown>) {
    const finish = this.measurements.get(requestId);
    finish?.(scene);
    return Boolean(finish);
  }

  private states = new Map<string, WorkspaceUiState>();
  /** Counts board changes across all sessions; only the order matters. */
  private canvasVersion = 0;
  private listeners = new Map<string, Set<Listener>>();

  private deliver(sessionKey: string, command: WorkspaceUiCommand): void {
    for (const listener of this.listeners.get(sessionKey) ?? []) listener.fn(command);
  }

  getState(sessionKey = "default"): WorkspaceUiState {
    return this.states.get(sessionKey) ?? { ...DEFAULT_UI_STATE };
  }

  hasSession(sessionKey: string): boolean {
    return this.states.has(sessionKey);
  }

  syncContext(sessionKey: string, patch: Partial<WorkspaceUiState>): WorkspaceUiState {
    const next = { ...this.getState(sessionKey), ...patch };
    this.states.set(sessionKey, next);
    return next;
  }

  deleteSession(sessionKey: string): void {
    this.states.delete(sessionKey);
    this.changeCounts.delete(sessionKey);
    this.spokenChars.delete(sessionKey);
    this.spokenAtScreenChange.delete(sessionKey);
    this.screenChangeSerials.delete(sessionKey);
    this.answeredUnspokenChange.delete(sessionKey);
    this.answeredAtOnceSincePart.delete(sessionKey);
    this.partsInReply.delete(sessionKey);
    this.endedReplies.delete(sessionKey);
    this.lastCues.delete(sessionKey);
    this.refusedCues.delete(sessionKey);
    this.loadedCanvases.delete(sessionKey);
    void this.canvasFiles?.save(sessionKey, null);
    this.listeners.delete(sessionKey);
  }

  private changeCounts = new Map<string, number>();
  /** Spoken reply characters so far in each session, and that count at the last cue to each box (decision 43). */
  private spokenChars = new Map<string, number>();
  private lastCues = new Map<string, Map<string, number>>();

  /** The conversation route counts the reply text it streams, so a cue can tell whether any words came before it. */
  noteSpokenText(sessionKey: string, chars: number): void {
    this.spokenChars.set(sessionKey, (this.spokenChars.get(sessionKey) ?? 0) + Math.max(0, chars));
  }

  private refusedCues = new Map<string, Map<string, number>>();

  /**
   * Weighs a cue to a box before it plays. "spoke": its first cue, or at least minChars said since the previous cue to
   * it. "refuse": not, and only once per previous cue. "silent": the retry after that refusal, still short of minChars,
   * so a model that cannot speak, or whose words reach us late, is refused once and never loops. Every cue that is not
   * refused is recorded.
   */
  weighCue(sessionKey: string, boxId: string, minChars: number): "spoke" | "refuse" | "silent" {
    const spoken = this.spokenChars.get(sessionKey) ?? 0;
    const cues = this.lastCues.get(sessionKey) ?? new Map<string, number>();
    const refused = this.refusedCues.get(sessionKey) ?? new Map<string, number>();
    const last = cues.get(boxId);
    const quiet = last !== undefined && spoken - last < minChars;
    if (quiet && refused.get(boxId) !== last) {
      refused.set(boxId, last);
      this.refusedCues.set(sessionKey, refused);
      return "refuse";
    }
    refused.delete(boxId);
    cues.set(boxId, spoken);
    this.lastCues.set(sessionKey, cues);
    return quiet ? "silent" : "spoke";
  }

  /**
   * Spoken characters since the board, a slide or a scene last changed in this session. Sonnet wrote its narration in
   * thinking, which is never heard, so boxes and scenes changed in silence (2026-12-10); keep_teaching tells it so.
   */
  charsSpokenSinceScreenChange(sessionKey: string): number {
    const at = this.spokenAtScreenChange.get(sessionKey);
    return at === undefined ? Infinity : (this.spokenChars.get(sessionKey) ?? 0) - at;
  }

  private spokenAtScreenChange = new Map<string, number>();
  private screenChangeSerials = new Map<string, number>();
  private answeredUnspokenChange = new Map<string, number>();

  /**
   * True the first time it is asked about the latest screen change, false after. Haiku sent a scene cue and
   * keep_teaching in one message six times in the r5 eval; keep_teaching answers such a call at once, but only once per
   * change, so a model that never speaks cannot loop on it.
   *
   * Never twice without a waited keep_teaching (a counted part) between: an answer at once neither waits for the voice
   * nor counts a part. Haiku sent a cue with keep_teaching for every part of a 53-slide deck and moved to the next slide
   * each time; every new cue earned a new answer at once, so the reply never waited, never reached the part cap, and ran
   * 10.7 minutes ahead of its voice (p3h eval, phase 8).
   */
  claimUnspokenChangeAnswer(sessionKey: string): boolean {
    const serial = this.screenChangeSerials.get(sessionKey);
    if (serial === undefined || this.answeredUnspokenChange.get(sessionKey) === serial) return false;
    if (this.answeredAtOnceSincePart.has(sessionKey)) return false;
    this.answeredUnspokenChange.set(sessionKey, serial);
    this.answeredAtOnceSincePart.add(sessionKey);
    return true;
  }

  private answeredAtOnceSincePart = new Set<string>();

  startReply(sessionKey: string): void {
    this.answeredAtOnceSincePart.delete(sessionKey);
    this.partsInReply.delete(sessionKey);
    this.endedReplies.delete(sessionKey);
  }

  /** keep_teaching ended this reply at the part cap: later calls in it are refused (phase 7, r4 eval). */
  endReply(sessionKey: string): void {
    this.endedReplies.add(sessionKey);
  }

  hasReplyEnded(sessionKey: string): boolean {
    return this.endedReplies.has(sessionKey);
  }

  /** Counts one more lesson part (a keep_teaching call) in this reply and returns the count. */
  countPartInReply(sessionKey: string): number {
    const parts = (this.partsInReply.get(sessionKey) ?? 0) + 1;
    this.partsInReply.set(sessionKey, parts);
    this.answeredAtOnceSincePart.delete(sessionKey);
    return parts;
  }

  private partsInReply = new Map<string, number>();
  private endedReplies = new Set<string>();

  /** How many screen changes this session has had, so a turn can tell whether its tools changed anything. */
  countScreenChanges(sessionKey: string): number {
    return this.changeCounts.get(sessionKey) ?? 0;
  }

  /**
   * The learner switched Slides off or on. The slide box leaves or comes back with the switch, kept on disk too, so a
   * board with boxes on it does not keep a hidden slide after the learner turns Slides back on (review). The model did
   * nothing, so no screen change is counted and the browser is not sent a command.
   */
  setSlidesShownByLearner(sessionKey: string, shown: boolean): WorkspaceUiState {
    const cur = this.getState(sessionKey);
    const canvas = cur.canvas && isCanvasActive(cur.canvas) ? syncSlideElement(cur.canvas, shown) : cur.canvas;
    const next = { ...cur, slidesHiddenByLearner: !shown, viewerVisible: shown, canvas };
    this.states.set(sessionKey, next);
    if (canvas && canvas !== cur.canvas) void this.canvasFiles?.save(sessionKey, canvas);
    return next;
  }

  applyCommand(sessionKey: string, command: WorkspaceUiCommand): WorkspaceUiState {
    const cur = this.getState(sessionKey);
    let next: WorkspaceUiState;
    if (command.type !== "inspect_scene") this.changeCounts.set(sessionKey, this.countScreenChanges(sessionKey) + 1);
    // A point (control_element with only an id) shows nothing new: it is said first, then called, so no words follow it.
    // A page turned out of sight (keepHidden) shows nothing new either (review).
    if ((command.type === "set_canvas" || (command.type === "show_page" && !command.keepHidden) || (command.type === "control_element" && !command.point))) {
      this.spokenAtScreenChange.set(sessionKey, this.spokenChars.get(sessionKey) ?? 0);
      this.screenChangeSerials.set(sessionKey, (this.screenChangeSerials.get(sessionKey) ?? 0) + 1);
    }
    switch (command.type) {
      case "inspect_scene": return cur;
      case "show_page":
        next = {
          ...cur,
          workstationId: command.workstationId,
          viewerVisible: command.keepHidden ? cur.viewerVisible : true,
          page: command.page,
          mode: "fit",
          zoom: 1,
          panX: 0,
          panY: 0,
          focusElementId: null,
          focusBox: null,
        };
        break;
      case "hide_page":
        next = { ...cur, viewerVisible: false, focusElementId: null, focusBox: null };
        break;
      case "set_layout":
        next = { ...cur, layout: command.layout, size: command.size, showText: command.showText };
        break;
      case "set_viewport":
        next = {
          ...cur,
          mode: command.mode ?? cur.mode,
          zoom: command.zoom,
          panX: command.panX,
          panY: command.panY,
          focusElementId: command.focusElementId,
          focusBox: command.focusBox,
        };
        break;
      case "set_screen_sharing":
        next = { ...cur, screenSharingEnabled: command.enabled };
        break;
      case "set_canvas":
        next = {
          ...cur,
          canvas: command.canvas,
          canvasBefore: command.history === "clear" ? undefined : command.history === "keep" ? cur.canvasBefore : cur.canvas ?? EMPTY_CANVAS,
        };
        void this.canvasFiles?.save(sessionKey, command.canvas);
        break;
      case "control_element":
      case "preview_canvas":
      case "end_session":
      case "keep_teaching":
      case "open_typing_box":
        // Live only in the browser (a widget's state, boxes still streaming in); nothing to keep here.
        next = cur;
        break;
    }
    this.states.set(sessionKey, next);
    this.deliver(sessionKey, command.type === "set_canvas" ? { ...command, version: ++this.canvasVersion } : command);
    return next;
  }

  subscribe(sessionKey: string, listener: CommandListener): () => void {
    let set = this.listeners.get(sessionKey);
    if (!set) {
      set = new Set();
      this.listeners.set(sessionKey, set);
    }
    const entry: Listener = { fn: listener };
    set.add(entry);
    return () => {
      set?.delete(entry);
      if (set?.size === 0) this.listeners.delete(sessionKey);
    };
  }
}

const GLOBAL_WS_SESSION_KEY = "__synapseLocalWorkspaceSessionStore__";

export function getSharedWorkspaceSessionStore(): WorkspaceSessionStore {
  const g = globalThis as Record<string, unknown>;
  let store = g[GLOBAL_WS_SESSION_KEY] as WorkspaceSessionStore | undefined;
  if (!store) {
    store = new WorkspaceSessionStore(new CanvasFileStore());
    g[GLOBAL_WS_SESSION_KEY] = store;
  } else if (!(store instanceof WorkspaceSessionStore)) {
    // `next dev` re-ran this module after an edit, but the store kept on globalThis came from the old class and lacks
    // every method added since ("countScreenChanges is not a function" failed every turn). A new instance takes over
    // the old one's maps (sessions, canvases, open browser streams, pending measurements), so nothing is lost.
    console.info("[WorkspaceSessionStore] moved the shared store to the reloaded class");
    store = Object.assign(new WorkspaceSessionStore(new CanvasFileStore()), store);
    g[GLOBAL_WS_SESSION_KEY] = store;
  }
  return store;
}
