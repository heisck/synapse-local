"use client";

import { useEffect, useMemo } from "react";
import { createStateStore, type Spec } from "@json-render/core";
import { JSONUIProvider, Renderer } from "@json-render/react";
import { TellTutorContext } from "@/components/widgets/tell-tutor-context";
import { WidgetErrorBoundary } from "@/components/widgets/widget-error-boundary";
import { widgetRegistry } from "@/components/widgets/widget-registry";
import { createWidgetActionHandlers } from "@/lib/widgets/widget-actions";
import { WIDGET_FUNCTIONS } from "@/lib/widgets/widget-functions";
import { registerLiveWidget } from "@/lib/widgets/live-widgets";
import { describeSpecAsText } from "@/lib/workspace/describe-box-as-text";

const specKeys = new WeakMap<object, number>();
let lastSpecKey = 0;
/** A fresh key per spec object, so a corrected spec gets a fresh error boundary. */
const keyOf = (spec: object) => specKeys.get(spec) ?? (specKeys.set(spec, ++lastSpecKey), lastSpecKey);

/** A `ui` (or shorthand) box: the checked spec drawn from the catalogue, with its own state store. */
/** fill: the content takes the whole box (an image box scales its picture to fit); center: centred, scrolling if taller. */
export function CatalogueBox({ id, spec, onTellTutor, fill = false }: { id: string; spec: Spec; onTellTutor?: (id: string, message: string) => void; fill?: boolean }) {
  // A new spec (the model changed this box) starts from its own state again.
  const store = useMemo(() => createStateStore(structuredClone(spec.state ?? {})), [spec]);
  const tellTutor = useMemo(() => (message: string) => onTellTutor?.(id, message), [id, onTellTutor]);
  const handlers = useMemo(() => createWidgetActionHandlers(store, tellTutor), [store, tellTutor]);
  useEffect(() => registerLiveWidget(id, { store }), [id, store]);
  const fallbackText = useMemo(() => describeSpecAsText(spec, 600), [spec]);
  return (
    <WidgetErrorBoundary key={keyOf(spec)} label={`Widget ${id}`} fallbackText={fallbackText}>
      <TellTutorContext.Provider value={tellTutor}>
        <JSONUIProvider registry={widgetRegistry} store={store} handlers={handlers} functions={WIDGET_FUNCTIONS}>
          {/* Centred across, from the top down: a box taller than the screen must still show its content. */}
          {fill ? <div data-fill-box="" className="flex h-full min-h-0 flex-col"><Renderer spec={spec} registry={widgetRegistry} /></div>
            : <div className="mx-auto w-full max-w-3xl py-1"><Renderer spec={spec} registry={widgetRegistry} /></div>}
        </JSONUIProvider>
      </TellTutorContext.Provider>
    </WidgetErrorBoundary>
  );
}
