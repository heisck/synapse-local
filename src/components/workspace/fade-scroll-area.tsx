"use client";

import { useCallback, useEffect, useRef, useState, type HTMLAttributes } from "react";
import { cn } from "@/lib/utils";

export type ScrollFade = "none" | "top" | "bottom" | "both";

/** Which edges hide content: a fade shows there instead of a scrollbar. One pixel of slack for rounding. */
export function scrollFadeFor(scrollTop: number, clientHeight: number, scrollHeight: number): ScrollFade {
  const above = scrollTop > 1;
  const below = scrollTop + clientHeight < scrollHeight - 1;
  return above && below ? "both" : above ? "top" : below ? "bottom" : "none";
}

/**
 * A scrolling area with no scrollbar or arrow buttons: the edge that hides content fades out (`data-scroll-fade`,
 * styled in globals.css). It re-checks on scroll, on resize and when its content changes.
 */
export function FadeScrollArea({ className, children, as: Tag = "div", ...rest }: HTMLAttributes<HTMLElement> & { as?: "div" | "nav" }) {
  const ref = useRef<HTMLElement | null>(null);
  const [fade, setFade] = useState<ScrollFade>("none");
  const measure = useCallback(() => {
    const node = ref.current;
    if (node) setFade(scrollFadeFor(node.scrollTop, node.clientHeight, node.scrollHeight));
  }, []);
  useEffect(() => {
    const node = ref.current;
    if (!node) return;
    measure();
    const resize = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(measure);
    resize?.observe(node);
    const mutate = typeof MutationObserver === "undefined" ? null : new MutationObserver(measure);
    mutate?.observe(node, { childList: true, subtree: true });
    return () => {
      resize?.disconnect();
      mutate?.disconnect();
    };
  }, [measure]);
  return (
    <Tag
      {...rest}
      ref={(node: HTMLElement | null) => { ref.current = node; }}
      onScroll={measure}
      data-scroll-fade={fade === "none" ? undefined : fade}
      className={cn("overflow-y-auto overflow-x-hidden scrollbar-hidden", className)}
    >
      {children}
    </Tag>
  );
}
