import type { StateStore } from "@json-render/core";

/**
 * A widget on screen: its state (catalogue boxes) or command channel (custom widgets). Errors are not kept here: they
 * are drawn into the box as `[data-widget-error]`, which the page measurement reads like everything else.
 */
export interface LiveWidget {
  store?: StateStore;
  /** Custom widgets: posts a command to the iframe's `synapse.on` handler. */
  send?: (command: string, args: unknown) => void;
  /** Custom widgets: the commands its code registered. */
  commands?: string[];
  /** Custom widgets: its page has loaded, so its commands and start-up errors are known. */
  ready?: boolean;
}

const live = new Map<string, LiveWidget>();

type Control = { set?: Record<string, unknown>; command?: { name: string; args?: unknown } };
/** A box drawn in the same turn as its control may not have registered yet: its controls wait this long. */
export const CONTROL_WAIT_FOR_BOX_MS = 3_000;
const waiting = new Map<string, { controls: Control[]; timer: ReturnType<typeof setTimeout> }>();

/** Registers a box's widget while it is on screen; the returned function removes it. Waiting controls run now. */
export function registerLiveWidget(id: string, widget: LiveWidget): () => void {
  live.set(id, widget);
  const held = waiting.get(id);
  if (held) {
    waiting.delete(id);
    clearTimeout(held.timer);
    held.controls.forEach((control) => applyControl(id, widget, control));
  }
  return () => { if (live.get(id) === widget) live.delete(id); };
}

export const getLiveWidget = (id: string) => live.get(id);

const readyListeners = new Set<(id: string) => void>();
/** A custom widget's page finished loading (its "ready" message): tells whoever waits, such as the build curtain. */
export function noteWidgetReady(id: string) {
  readyListeners.forEach((listener) => listener(id));
}
/** Calls `listener` with each widget id that reports ready from now on; the returned function stops it. */
export function onWidgetReady(listener: (id: string) => void): () => void {
  readyListeners.add(listener);
  return () => { readyListeners.delete(listener); };
}

/**
 * Waits until every custom widget on screen has loaded, or `timeoutMs` passes. A measurement taken two frames after a
 * new widget is drawn came back without its commands, so the model guessed one ("top" for a widget that only had
 * "scene", haiku eval 2026-12-10) and the learner saw nothing happen at that cue.
 */
export function waitForLiveWidgetsReady(timeoutMs: number, signal?: AbortSignal): Promise<void> {
  const loading = () => [...live.values()].some((entry) => entry.send && !entry.ready);
  if (signal?.aborted || !loading()) return Promise.resolve();
  return new Promise((resolve) => {
    const finish = () => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", finish);
      stop();
      resolve();
    };
    const timer = setTimeout(() => {
      console.warn("[Widget] measured before every widget loaded", { loading: [...live].filter(([, e]) => e.send && !e.ready).map(([id]) => id), timeoutMs });
      finish();
    }, timeoutMs);
    const stop = onWidgetReady(() => { if (!loading()) finish(); });
    signal?.addEventListener("abort", finish, { once: true });
  });
}

/** What the measurement tells the model about a widget: the commands it accepts and its (shortened) state. */
export function describeLiveWidget(id: string, maxStateChars = 1500) {
  const entry = live.get(id);
  if (!entry) return undefined;
  const state = entry.store ? JSON.stringify(entry.store.getSnapshot()) : undefined;
  return {
    ...(entry.commands?.length ? { commands: entry.commands } : {}),
    ...(state && state !== "{}" ? { state: state.length > maxStateChars ? `${state.slice(0, maxStateChars)}…` : state } : {}),
  };
}

function applyControl(id: string, entry: LiveWidget, control: Control): boolean {
  if (control.set && entry.store) entry.store.update(control.set);
  else if (control.command && entry.send) entry.send(control.command.name, control.command.args);
  else {
    console.warn("[WidgetControl] box has no live widget for this control", { id, set: Boolean(control.set), command: control.command?.name });
    return false;
  }
  return true;
}

/**
 * Applies a control_element command to the box's live widget. A box not drawn yet (put in the same turn) gets
 * CONTROL_WAIT_FOR_BOX_MS to appear; returns false (with a warning) when the control can't apply.
 */
export function controlLiveWidget(id: string, control: Control): boolean {
  const entry = live.get(id);
  if (entry) return applyControl(id, entry, control);
  const held = waiting.get(id);
  if (held) held.controls.push(control);
  else waiting.set(id, { controls: [control], timer: setTimeout(() => {
    waiting.delete(id);
    console.warn("[WidgetControl] box never appeared; control dropped", { id, set: Boolean(control.set), command: control.command?.name });
  }, CONTROL_WAIT_FOR_BOX_MS) });
  return true;
}
