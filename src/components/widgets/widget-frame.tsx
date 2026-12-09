"use client";

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { buildWidgetDocument, readWidgetMessage, WIDGET_THEME_VARS } from "@/lib/widgets/build-widget-document";
import { registerLiveWidget, type LiveWidget } from "@/lib/widgets/live-widgets";

const MAX_SHOWN_ERRORS = 3;

function readTheme() {
  const css = getComputedStyle(document.documentElement);
  const theme = Object.fromEntries(WIDGET_THEME_VARS.map((name) => [name, css.getPropertyValue(`--${name}`).trim()]).filter(([, value]) => value));
  return { theme, dark: document.documentElement.classList.contains("dark") };
}

/** Commands sent before the widget's page reports ready wait this long, then fail with an error in the box. */
export const WIDGET_READY_TIMEOUT_MS = 5_000;
const MAX_QUEUED_COMMANDS = 20;

/**
 * A custom widget (decision 12): the model's HTML in a sandboxed iframe (scripts and forms only, opaque origin).
 * Messages are accepted only from this iframe's own window. Errors show under the widget with `data-widget-error`,
 * which the measurement passes to the model.
 *
 * The sandbox can't stop a frame navigating itself (`location = ...`), and a page it lands on has no CSP. So a widget
 * that leaves its page (its runtime says "leaving", or the frame loads a second time) is no longer trusted: its
 * messages are ignored and the frame is reset to the widget's own HTML. A second escape stops the widget for good.
 */
export function WidgetFrame({ id, html, onSend }: { id: string; html: string; onSend?: (id: string, text: string) => void }) {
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

  // A layout effect: attached before the frame's first load can fire, so the load count is right.
  useLayoutEffect(() => {
    const frame = frameRef.current;
    if (!frame) return;
    let ready = false, left = false, loads = 0;
    const queued: Array<{ name: string; args: unknown }> = [];
    const post = (name: string, args: unknown) => frame.contentWindow?.postMessage({ synapseWidget: 1, type: "command", name, args }, "*");
    const addError = (message: string) => setErrorLog((prev) => ({ doc: srcDoc, list: [...(prev.doc === srcDoc ? prev.list : []), message].slice(-MAX_SHOWN_ERRORS) }));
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
        clearTimeout(readyTimer);
        queued.splice(0).forEach(({ name, args }) => post(name, args));
      } else if (message.type === "error") {
        console.warn("[Widget] custom widget error", { id, message: message.message });
        addError(message.message);
      } else if (message.type === "commands") live.commands = message.names;
      else if (message.type === "broken") setBroken({ doc: srcDoc, values: message.values });
      else if (message.type === "size") setOverflow(message.height > (frame.clientHeight || Infinity) + 1);
      else if (message.type === "send") sendRef.current?.(id, message.text);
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
