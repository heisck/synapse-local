"use client";

import { useEffect } from "react";

/** Once a minute is enough: hidden tabs run timers at most that often, and the launcher waits 15 minutes. */
export const PAGE_HEARTBEAT_MS = 60_000;

/** Tells the local server this page is still open, so a launcher with no window of its own knows when to stop. */
export function usePageHeartbeat() {
  useEffect(() => {
    const checkIn = () => {
      fetch("/api/app/heartbeat", { method: "POST" }).catch((error: unknown) => {
        console.warn("[Heartbeat] could not reach the local server", { error: error instanceof Error ? error.message : String(error) });
      });
    };
    checkIn();
    const timer = setInterval(checkIn, PAGE_HEARTBEAT_MS);
    return () => clearInterval(timer);
  }, []);
}
