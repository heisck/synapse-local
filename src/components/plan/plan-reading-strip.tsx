"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { scrollFadeFor } from "@/components/workspace/fade-scroll-area";
import { PlanRichText } from "./plan-rich-text";

/**
 * Bottom explanation strip shared by Plan Mode lessons and full-screen AI answers.
 * Shows a feathered bottom blur/fade whenever more text lies below the fold, and clears it
 * once the learner scrolls to the end.
 */
export function PlanReadingStrip({ text }: { text: string }) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const [hasMoreBelow, setHasMoreBelow] = useState(false);

  const measure = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    const fade = scrollFadeFor(el.scrollTop, el.clientHeight, el.scrollHeight);
    setHasMoreBelow(fade === "bottom" || fade === "both");
  }, []);

  // Reset scroll to the top whenever the explanation switches to a new slide/answer.
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    el.scrollTop = 0;
    const rafId = requestAnimationFrame(measure);
    return () => cancelAnimationFrame(rafId);
  }, [text, measure]);

  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const rafId = requestAnimationFrame(measure);
    const resize = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(measure);
    resize?.observe(el);
    const mutate = typeof MutationObserver === "undefined" ? null : new MutationObserver(measure);
    mutate?.observe(el, { childList: true, subtree: true, characterData: true });
    return () => {
      cancelAnimationFrame(rafId);
      resize?.disconnect();
      mutate?.disconnect();
    };
  }, [measure]);

  return (
    <div
      data-testid="plan-reading-strip"
      className="mx-auto w-full max-w-3xl shrink-0 px-4 pt-2.5 sm:px-8"
    >
      <div className="relative overflow-hidden rounded-2xl border border-border/80 bg-card/95 shadow-xs">
        <div
          ref={scrollRef}
          onScroll={measure}
          className="max-h-[26vh] overflow-y-auto px-4 py-3 scrollbar-hidden"
        >
          <PlanRichText text={text} className="text-sm leading-relaxed text-foreground" />
        </div>

        {hasMoreBelow && (
          <div
            aria-hidden
            data-testid="plan-reading-bottom-blur"
            className="pointer-events-none absolute inset-x-0 bottom-0 h-10 bg-gradient-to-t from-card via-card/80 to-transparent backdrop-blur-[2px]"
            style={{
              maskImage: "linear-gradient(to top, black 55%, transparent 100%)",
              WebkitMaskImage: "linear-gradient(to top, black 55%, transparent 100%)",
            }}
          />
        )}
      </div>
    </div>
  );
}
