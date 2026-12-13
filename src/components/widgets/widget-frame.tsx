"use client";

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { buildWidgetDocument, readWidgetMessage, WIDGET_THEME_VARS } from "@/lib/widgets/build-widget-document";
import { noteWidgetReady, registerLiveWidget, type LiveWidget } from "@/lib/widgets/live-widgets";
import { FIT_SCALE_LIMITS, type BoxNeed } from "@/lib/workspace/fit-canvas-to-screen";

const MAX_SHOWN_ERRORS = 3;

function readTheme() {
  const css = getComputedStyle(document.documentElement);
  const theme = Object.fromEntries(WIDGET_THEME_VARS.map((name) => [name, css.getPropertyValue(`--${name}`).trim()]).filter(([, value]) => value));
  return { theme, dark: document.documentElement.classList.contains("dark") };
}

/** Commands sent before the widget's page reports ready wait this long, then fail with an error in the box. */
export const WIDGET_READY_TIMEOUT_MS = 5_000;
const MAX_QUEUED_COMMANDS = 20;
/** A box's need is reported in steps this big, as FitContentToBox does. */
const NEED_STEP_PX = 16;

/**
 * The widget's box heights at full size and at its smallest scale, from the content height its page reports
 * (`natural`, in frame px), and never under the frame's own min height. The full size is rounded down, unlike other
 * boxes: a page that sizes its body to the frame reports the frame's own height, and rounding that up would grow the
 * row a step, then the page with it, then the need again. The smallest is rounded up, so the page is never under 0.7×.
 */
export function measureWidgetNeed(frame: HTMLElement, natural: number, viewHeight: number): BoxNeed | null {
  const box = frame.closest<HTMLElement>("[data-canvas-element]");
  // The title and padding are the box less its body: the frame itself can be taller than the body (its min height),
  // which made a 1440×700 heart widget's need 18 px short and the row too small (2026-12-09).
  const body = frame.closest<HTMLElement>("[data-canvas-body]") ?? frame;
  const boxRect = box?.getBoundingClientRect(), bodyRect = body.getBoundingClientRect(), frameRect = frame.getBoundingClientRect();
  if (!box || !boxRect?.height || !bodyRect.height || !frameRect.height || !(viewHeight > 0)) return null;
  // Rects include outer zooms and a box mid-animation; their ratio to the box's layout height gives board px.
  const toBoard = box.offsetHeight / boxRect.height;
  const chrome = (boxRect.height - bodyRect.height) * toBoard;
  const perFramePx = (frameRect.height * toBoard) / viewHeight;
  const minFrame = (parseFloat(getComputedStyle(frame.parentElement ?? frame).minHeight) || 0) * perFramePx;
  const shown = (scale: number) => chrome + Math.max(minFrame, natural * perFramePx * scale);
  const least = Math.ceil(shown(FIT_SCALE_LIMITS.min) / NEED_STEP_PX) * NEED_STEP_PX;
  return { full: Math.max(least, Math.floor(shown(1) / NEED_STEP_PX) * NEED_STEP_PX), least };
}

/**
 * A custom widget (decision 12): the model's HTML in a sandboxed iframe (scripts and forms only, opaque origin).
 * Messages are accepted only from this iframe's own window. Errors show under the widget with `data-widget-error`,
 * which the measurement passes to the model.
 *
 * The sandbox can't stop a frame navigating itself (`location = ...`), and a page it lands on has no CSP. So a widget
 * that leaves its page (its runtime says "leaving", or the frame loads a second time) is no longer trusted: its
 * messages are ignored and the frame is reset to the widget's own HTML. A second escape stops the widget for good.
 */
export function WidgetFrame({ id, html, onSend, onNeed, onError }: { id: string; html: string; onSend?: (id: string, text: string) => void; onNeed?: (id: string, need: BoxNeed) => void; onError?: (id: string, message: string) => void }) {
  const frameRef = useRef<HTMLIFrameElement>(null);
  // Errors belong to one document: a corrected widget starts clean.
  const [errorLog, setErrorLog] = useState<{ doc: string; list: string[] }>({ doc: "", list: [] });
  const [overflow, setOverflow] = useState(false);
  // Shown values a bug wrote (NaN, [object Object]): the latest list from the page, for the measurement only.
  const [broken, setBroken] = useState<{ doc: string; values: string[] }>({ doc: "", values: [] });
  // Built once per html: a new theme or an unrelated re-render must not restart the widget.
  const srcDoc = useMemo(() => { const { theme, dark } = readTheme(); return buildWidgetDocument(html, theme, dark); }, [html]);
  // Resets after an escape, per document: 0 first run, 1 reset once, 2 stopped.
  const [resets, setResets] = useState({ doc: srcDoc, count: 0 });
  const resetCount = resets.doc === srcDoc ? resets.count : 0;
  const sendRef = useRef(onSend);
  useEffect(() => { sendRef.current = onSend; }, [onSend]);
  const needRef = useRef(onNeed);
  useEffect(() => { needRef.current = onNeed; }, [onNeed]);
  const errorRef = useRef(onError);
  useEffect(() => { errorRef.current = onError; }, [onError]);

  // A layout effect: attached before the frame's first load can fire, so the load count is right.
  useLayoutEffect(() => {
    const frame = frameRef.current;
    if (!frame) return;
    let ready = false, left = false, loads = 0;
    const queued: Array<{ name: string; args: unknown }> = [];
    const post = (name: string, args: unknown) => frame.contentWindow?.postMessage({ synapseWidget: 1, type: "command", name, args }, "*");
    const addError = (message: string) => {
      setErrorLog((prev) => ({ doc: srcDoc, list: [...(prev.doc === srcDoc ? prev.list : []), message].slice(-MAX_SHOWN_ERRORS) }));
      errorRef.current?.(id, message);
    };
    let readyTimer: ReturnType<typeof setTimeout> | undefined;
    const live: LiveWidget = {
      commands: [],
      // Before the page is ready its handlers don't exist yet: hold commands until it is.
      send: (command, args) => {
        if (left) return console.warn("[Widget] command for a widget that left its page", { id, command });
        if (ready) return post(command, args);
        if (queued.length < MAX_QUEUED_COMMANDS) queued.push({ name: command, args });
        readyTimer ??= setTimeout(() => {
          if (ready || !queued.length) return;
          console.error("[Widget] widget never became ready; commands dropped", { id, commands: queued.map((q) => q.name) });
          addError(`the widget did not finish loading, so ${queued.length} command(s) were not run`);
          queued.length = 0;
        }, WIDGET_READY_TIMEOUT_MS);
      },
    };
    const unregister = registerLiveWidget(id, live);
    const leave = (how: string) => {
      if (left) return;
      left = true;
      console.warn("[Widget] custom widget tried to leave its page", { id, how, resets: resetCount });
      addError(resetCount ? "the widget kept trying to open another page, so it was stopped" : "the widget tried to open another page, so it was reset");
      setResets({ doc: srcDoc, count: resetCount + 1 });
    };
    const onLoad = () => { if (++loads > 1) leave("second load"); };
    frame.addEventListener("load", onLoad);
    const onMessage = (event: MessageEvent) => {
      if (left || event.source !== frame.contentWindow) return;
      const message = readWidgetMessage(event.data);
      if (!message) return;
      if (message.type === "leaving") return leave("pagehide");
      if (message.type === "ready") {
        ready = true;
        live.ready = true;
        clearTimeout(readyTimer);
        queued.splice(0).forEach(({ name, args }) => post(name, args));
        noteWidgetReady(id);
      } else if (message.type === "error") {
        console.warn("[Widget] custom widget error", { id, message: message.message });
        addError(message.message);
      } else if (message.type === "commands") live.commands = message.names;
      else if (message.type === "broken") setBroken({ doc: srcDoc, values: message.values });
      else if (message.type === "size") {
        setOverflow(message.height > message.viewHeight + 1);
        const need = message.natural === undefined ? null : measureWidgetNeed(frame, message.natural, message.viewHeight);
        if (need) needRef.current?.(id, need);
      }
      else if (message.type === "send") sendRef.current?.(id, message.text);
      // Read by the board when it floats the caption (pick-caption-spot); kept on the element, so no re-render.
      else if (message.type === "drawn") frame.dataset.drawn = [message.left, message.top, message.right, message.bottom].join(" ");
    };
    window.addEventListener("message", onMessage);
    return () => { clearTimeout(readyTimer); frame.removeEventListener("load", onLoad); window.removeEventListener("message", onMessage); unregister(); };
  }, [id, srcDoc, resetCount]);

  const errors = errorLog.doc === srcDoc ? errorLog.list : [];
  const brokenValues = broken.doc === srcDoc ? broken.values : [];
  return (
    <div className="flex h-full min-h-48 flex-col gap-1" data-widget-frame={id} data-widget-overflow={overflow || undefined} data-widget-broken={brokenValues.length ? JSON.stringify(brokenValues) : undefined}>
      {resetCount < 2 && (
        // A new key per reset: a fresh iframe (and window), so the page it escaped to is gone.
        <iframe key={resetCount} ref={frameRef} title={`Widget ${id.replaceAll("_", " ")}`} sandbox="allow-scripts allow-forms" srcDoc={srcDoc} className="min-h-0 w-full flex-1 rounded-lg border-0 bg-transparent" />
      )}
      {errors.map((error, i) => <p key={i} role="alert" data-widget-error={`script error: ${error}`} className="shrink-0 truncate text-xs text-destructive">Widget error: {error}</p>)}
    </div>
  );
}
