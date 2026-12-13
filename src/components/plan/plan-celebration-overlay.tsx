"use client";

import { useEffect, useRef } from "react";
import { Star } from "lucide-react";
import type { CelebrationAsset } from "@/lib/plan/celebration-catalog";
import { playCelebrationFanfare } from "@/lib/plan/plan-sounds";
import { cn } from "@/lib/utils";

const ACCENT_BADGE: Record<CelebrationAsset["accent"], string> = {
  emerald: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300",
  amber: "bg-amber-500/15 text-amber-700 dark:text-amber-300",
  violet: "bg-violet-500/15 text-violet-700 dark:text-violet-300",
  sky: "bg-sky-500/15 text-sky-700 dark:text-sky-300",
  rose: "bg-rose-500/15 text-rose-700 dark:text-rose-300",
  orange: "bg-orange-500/15 text-orange-700 dark:text-orange-300",
};

/**
 * Full-focus celebration screen driven by real studio-crafted Lottie JSON animations (`lottie-web`)
 * from `public/celebrations/` (56 distinct animations across lesson, activity, and milestone tiers).
 */
export function PlanCelebrationOverlay({
  asset,
  nodeTitle,
  stars,
  scorePercent,
  onContinue,
}: {
  asset: CelebrationAsset;
  nodeTitle: string;
  stars: 1 | 2 | 3;
  scorePercent?: number;
  onContinue: () => void;
}) {
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    playCelebrationFanfare(asset.tier);
  }, [asset.tier, asset.id]);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    let destroyed = false;
    let cleanup: (() => void) | undefined;

    const reducedMotion =
      typeof window !== "undefined" &&
      typeof window.matchMedia === "function" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    void import("lottie-web")
      .then((mod) => {
        if (destroyed || !containerRef.current) return;
        const lottie = mod.default;
        const anim = lottie.loadAnimation({
          container: containerRef.current,
          renderer: "svg",
          loop: !reducedMotion,
          autoplay: !reducedMotion,
          path: asset.file,
        });
        if (reducedMotion) {
          anim.addEventListener("DOMLoaded", () => anim.goToAndStop(Math.floor(anim.totalFrames / 2), true));
        }
        cleanup = () => anim.destroy();
      })
      .catch((err) => {
        console.warn("[PlanCelebration] could not load Lottie animation", {
          file: asset.file,
          error: err instanceof Error ? err.message : String(err),
        });
      });

    return () => {
      destroyed = true;
      cleanup?.();
    };
  }, [asset.file]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Enter" || event.key === "Escape") {
        event.preventDefault();
        onContinue();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onContinue]);

  const isMilestone = asset.tier === "milestone";

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`Celebration: ${asset.title}`}
      className="fixed inset-0 z-[95] flex flex-col items-center justify-center bg-background/95 p-6 text-center backdrop-blur-md"
    >
      <span className={cn("rounded-full px-3 py-1 text-[11px] font-bold tracking-wider", ACCENT_BADGE[asset.accent])}>
        {asset.badge}
      </span>

      {/* Studio Lottie Animation Stage */}
      <div
        ref={containerRef}
        data-testid="plan-celebration-lottie"
        data-lottie-file={asset.file}
        className={cn(
          "my-4 flex items-center justify-center",
          isMilestone ? "h-48 w-48" : "h-36 w-36",
        )}
      />

      <h3 className="text-2xl font-bold tracking-tight text-foreground">{asset.title}</h3>
      <p className="mt-1.5 max-w-md text-sm text-muted-foreground">{asset.caption}</p>
      <p className="mt-1 text-xs font-medium text-foreground/80">{nodeTitle}</p>

      {/* Stars + accuracy pills (no XP/streak clutter) */}
      <div className="mt-5 flex flex-wrap items-center justify-center gap-3">
        <div className="inline-flex items-center gap-1 rounded-full border border-border bg-background px-3.5 py-1.5">
          {[1, 2, 3].map((s) => (
            <Star
              key={s}
              className={cn(
                "h-4 w-4",
                s <= stars ? "fill-amber-400 text-amber-500" : "text-muted-foreground/30",
              )}
            />
          ))}
        </div>

        {scorePercent !== undefined && (
          <div className="inline-flex items-center rounded-full border border-border bg-background px-3.5 py-1.5 text-xs font-semibold text-foreground">
            {scorePercent}% accuracy
          </div>
        )}
      </div>

      <button
        type="button"
        autoFocus
        onClick={onContinue}
        className="mt-7 inline-flex w-full max-w-xs cursor-pointer items-center justify-center rounded-full bg-primary px-6 py-3 text-sm font-semibold text-primary-foreground shadow-sm transition-opacity hover:opacity-90"
      >
        Continue trail
      </button>
    </div>
  );
}
