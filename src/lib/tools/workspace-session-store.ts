import type { WorkspaceUiCommand, WorkspaceUiState } from "./workspace-tools";
import { CanvasFileStore } from "../workspace/canvas-file-store";
import { EMPTY_CANVAS } from "../workspace/canvas-state";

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
    const listeners = this.listeners.get(sessionKey);
    if (!listeners?.size) return Promise.resolve({ status: "workspace_disconnected" });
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
      listeners.forEach((fn) => fn({ type: "inspect_scene", requestId, targetId }));
    });
  }

  /**
   * Decision 48: sends keep_teaching to the page and waits until its voice has said everything written before the call,
   * so the next part of the lesson is built and shown only when the voice gets there. The page answers through
   * receiveScene with status "voice_caught_up", or "interrupted" when the learner stopped the turn first.
   */
  waitForVoice(sessionKey: string, signal?: AbortSignal): Promise<"voice_caught_up" | "still_speaking" | "workspace_disconnected" | "cancelled"> {
    const listeners = this.listeners.get(sessionKey);
    if (!listeners?.size) return Promise.resolve("workspace_disconnected");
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
      listeners.forEach((fn) => fn({ type: "keep_teaching", requestId }));
    });
  }

  receiveScene(requestId: string, scene: Record<string, unknown>) {
    const finish = this.measurements.get(requestId);
    finish?.(scene);
    return Boolean(finish);
  }

  private states = new Map<string, WorkspaceUiState>();
  private listeners = new Map<string, Set<CommandListener>>();

  getState(sessionKey = "default"): WorkspaceUiState {
    return this.states.get(sessionKey) ?? { ...DEFAULT_UI_STATE };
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
    this.lastCues.delete(sessionKey);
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

  /** Records a cue to a box; true when the session said nothing since the previous cue to that same box. */
  recordCue(sessionKey: string, boxId: string): boolean {
    const spoken = this.spokenChars.get(sessionKey) ?? 0;
    const cues = this.lastCues.get(sessionKey) ?? new Map<string, number>();
    const silent = cues.has(boxId) && cues.get(boxId) === spoken;
    cues.set(boxId, spoken);
    this.lastCues.set(sessionKey, cues);
    return silent;
  }

  /** How many screen changes this session has had, so a turn can tell whether its tools changed anything. */
  countScreenChanges(sessionKey: string): number {
    return this.changeCounts.get(sessionKey) ?? 0;
  }

  applyCommand(sessionKey: string, command: WorkspaceUiCommand): WorkspaceUiState {
    const cur = this.getState(sessionKey);
    let next: WorkspaceUiState;
    if (command.type !== "inspect_scene") this.changeCounts.set(sessionKey, this.countScreenChanges(sessionKey) + 1);
    switch (command.type) {
      case "inspect_scene": return cur;
      case "show_page":
        next = {
          ...cur,
          workstationId: command.workstationId,
          viewerVisible: true,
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
        // Live only in the browser (a widget's state, boxes still streaming in); nothing to keep here.
        next = cur;
        break;
    }
    this.states.set(sessionKey, next);
    this.listeners.get(sessionKey)?.forEach((fn) => fn(command));
    return next;
  }

  subscribe(sessionKey: string, listener: CommandListener): () => void {
    let set = this.listeners.get(sessionKey);
    if (!set) {
      set = new Set();
      this.listeners.set(sessionKey, set);
    }
    set.add(listener);
    return () => {
      set?.delete(listener);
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
