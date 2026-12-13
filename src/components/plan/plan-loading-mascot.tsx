"use client";

import { SynapseMascot } from "@/components/mascot/synapse-mascot";

/**
 * Clean, single-pose thinking Synapse Mascot loader with a gentle flashing status caption.
 */
export function PlanLoadingMascot({
  caption = "Preparing…",
  progressPercent,
}: {
  caption?: string;
  progressPercent?: number;
}) {
  return (
    <div className="flex h-full flex-col items-center justify-center gap-3.5 px-6 text-center">
      <div className="relative flex items-center justify-center">
        <div
          aria-hidden
          className="pointer-events-none absolute h-28 w-28 animate-pulse rounded-full bg-primary/15 blur-2xl"
        />
        <SynapseMascot pose="think" size={128} label="" />
      </div>

      <p className="animate-pulse text-sm font-medium tracking-wide text-foreground/85">{caption}</p>

      {progressPercent !== undefined && (
        <div className="h-1.5 w-44 overflow-hidden rounded-full bg-secondary">
          <div
            className="h-full rounded-full bg-primary transition-[width] duration-300"
            style={{ width: `${Math.max(8, Math.min(100, progressPercent))}%` }}
          />
        </div>
      )}
    </div>
  );
}
