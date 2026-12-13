import { Children, type ReactNode } from "react";
import { cn } from "@/lib/utils";

/** Each half of a split button: no border or radius of its own; the group draws them (owner, 2026-12-12). */
export const SPLIT_HALF_CLASS =
  "font-medium transition-colors hover:bg-accent disabled:opacity-50 disabled:hover:bg-transparent focus-visible:outline-none focus-visible:bg-accent";

/**
 * One button cut in two: its halves sit side by side inside one border, with a full-height line between them.
 * Used for Save | Reset, Create | Cancel and Accept | Cancel.
 */
export function SplitButton({ label, className, children }: { label: string; className?: string; children: ReactNode }) {
  const halves = Children.toArray(children);
  return (
    <div role="group" aria-label={label} className={cn("flex shrink-0 items-stretch overflow-hidden rounded-xl border border-border bg-secondary", className)}>
      {halves.flatMap((half, index) =>
        index > 0 ? [<span key={`line-${index}`} aria-hidden className="w-px self-stretch bg-border" />, half] : [half],
      )}
    </div>
  );
}
