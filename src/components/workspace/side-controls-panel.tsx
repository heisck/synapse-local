"use client";

import { useState, type ReactNode } from "react";
import { ChevronDown, PanelRightClose, PanelRightOpen, type LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils";

export const SIDE_PANEL_WIDTH = 256;
/** At this width and above the panel sits beside the page; below it floats over and fades the rest. */
const ROOMY_QUERY = "(min-width: 1024px)";

/**
 * Ported from the Synapse slide viewer's "Slide controls": a panel on the right opened from a sliders icon.
 * `open === null` means automatic: shown beside the page on wide screens, closed on narrow ones.
 */
export function useSidePanel() {
  const [choice, setChoice] = useState<boolean | null>(null);
  const toggle = () => {
    const shownNow = choice ?? (typeof window !== "undefined" && window.matchMedia?.(ROOMY_QUERY).matches);
    setChoice(!shownNow);
  };
  return { open: choice, toggle, close: () => setChoice(false) };
}

/** The same panel icon the navigation rail opens with, mirrored for the right side. */
export function SidePanelToggle({ open, onToggle, label }: { open: boolean | null; onToggle: () => void; label: string }) {
  const name = (shown: boolean) => `${shown ? "Close" : "Open"} ${label.toLowerCase()}`;
  return (
    <button
      type="button"
      onClick={onToggle}
      aria-label={open === null ? `Open or close ${label.toLowerCase()}` : name(open)}
      title={open === null ? label : name(open)}
      aria-expanded={open ?? undefined}
      className="flex h-10 w-10 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-accent/60 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/50"
    >
      {/* Automatic: open beside the page on wide screens, closed on narrow ones. */}
      {open === null ? (
        <>
          <PanelRightOpen className="h-5 w-5 lg:hidden" strokeWidth={1.75} />
          <PanelRightClose className="hidden h-5 w-5 lg:block" strokeWidth={1.75} />
        </>
      ) : open ? (
        <PanelRightClose className="h-5 w-5" strokeWidth={1.75} />
      ) : (
        <PanelRightOpen className="h-5 w-5" strokeWidth={1.75} />
      )}
    </button>
  );
}

export function SidePanel({ open, onClose, label, children }: { open: boolean | null; onClose: () => void; label: string; children: ReactNode }) {
  const shown = open === null ? "hidden lg:flex" : open ? "flex" : "hidden";
  return (
    <>
      {open && (
        <button
          type="button"
          aria-label={`Close ${label.toLowerCase()}`}
          onClick={onClose}
          className="fixed inset-0 z-30 cursor-e-resize bg-white/25 backdrop-blur-[1px] dark:bg-white/10 lg:hidden"
          style={{ right: SIDE_PANEL_WIDTH }}
        />
      )}
      {/* Two boxes, as in Synapse: the outer owns the ground and the outward curve (a scrolling box would clip it); the inner scrolls. */}
      <aside
        role="region"
        aria-label={label}
        data-testid="side-panel"
        className={cn("rail-surface curve-out-l fixed inset-y-0 right-0 z-40 flex-col", shown)}
        style={{ width: SIDE_PANEL_WIDTH }}
      >
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-3 pb-3 pt-16 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
          {children}
        </div>
      </aside>
    </>
  );
}

/** A collapsible group of controls, as in Synapse's slide controls. */
export function ControlSection({ title, icon: Icon, defaultOpen = true, children }: { title: string; icon?: LucideIcon; defaultOpen?: boolean; children: ReactNode }) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <section className="border-t border-border/70 first:border-t-0">
      <button
        type="button"
        aria-expanded={open}
        aria-label={`${title} settings`}
        onClick={() => setOpen((value) => !value)}
        className="flex w-full items-center justify-between py-2 text-xs font-semibold text-muted-foreground transition-colors hover:text-foreground"
      >
        <span className="flex items-center gap-1.5">
          {Icon && <Icon className="h-3.5 w-3.5" />}
          {title}
        </span>
        <ChevronDown className={cn("h-3.5 w-3.5 transition-transform", open && "rotate-180")} />
      </button>
      {open && <div className="space-y-4 pb-3">{children}</div>}
    </section>
  );
}

/** The small uppercase label above one control. */
export function ControlLabel({ htmlFor, children, trailing }: { htmlFor?: string; children: ReactNode; trailing?: ReactNode }) {
  return (
    <div className="mb-2 flex items-center justify-between">
      <label htmlFor={htmlFor} className="text-[10px] font-medium uppercase tracking-wide text-muted-foreground">{children}</label>
      {trailing}
    </div>
  );
}
