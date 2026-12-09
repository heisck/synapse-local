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

  inspectScene(sessionKey: string, targetId?: string): Promise<Record<string, unknown>> {
    const listeners = this.listeners.get(sessionKey);
    if (!listeners?.size) return Promise.resolve({ status: "workspace_disconnected" });
    const requestId = crypto.randomUUID();
    return new Promise((resolve) => {
      const finish = (scene: Record<string, unknown>) => {
        clearTimeout(timer);
        this.measurements.delete(requestId);
        resolve(scene);
      };
      // A busy page (KaTeX in many boxes, speech starting) can take a few seconds to paint and measure.
      const timer = setTimeout(() => finish({ status: "measurement_timeout" }), MEASUREMENT_TIMEOUT_MS);
      this.measurements.set(requestId, finish);
      listeners.forEach((fn) => fn({ type: "inspect_scene", requestId, targetId }));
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
    this.loadedCanvases.delete(sessionKey);
    void this.canvasFiles?.save(sessionKey, null);
    this.listeners.delete(sessionKey);
  }

  private changeCounts = new Map<string, number>();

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
