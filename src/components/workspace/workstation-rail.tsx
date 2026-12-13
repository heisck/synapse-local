"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { Eraser, FileText, MoreHorizontal, PanelLeftClose, PanelLeftOpen, Pencil, Pin, PinOff, Plus, RotateCcw, Trash2 } from "lucide-react";
import { SynapseLogo } from "@/components/brand/synapse-logo";
import type { WorkstationRecord } from "@/lib/workstations/workstation-store";
import { cn } from "@/lib/utils";
import { FadeScrollArea } from "@/components/workspace/fade-scroll-area";
import { SPLIT_HALF_CLASS, SplitButton } from "@/components/ui/split-button";

/**
 * A menu row asking once more, at the row's own height so the menu does not grow: a short question and
 * Accept | Cancel as one split button. Focus lands on Cancel, so a second Enter is safe.
 */
function ConfirmRow({ label, destructive = false, onAccept, onCancel }: { label: string; destructive?: boolean; onAccept: () => void; onCancel: () => void }) {
  return (
    <div className="flex min-h-9 w-full items-center justify-between gap-2 rounded-lg py-1 pl-2.5 pr-1">
      <span className="whitespace-nowrap text-xs text-muted-foreground">You sure?</span>
      <SplitButton label={label} className="rounded-lg">
        <button type="button" role="menuitem" onClick={onAccept}
          className={cn(SPLIT_HALF_CLASS, "px-2.5 py-1 text-xs", destructive ? "text-destructive hover:bg-destructive/10" : "text-secondary-foreground")}>
          Accept
        </button>
        <button type="button" role="menuitem" autoFocus onClick={onCancel}
          className={cn(SPLIT_HALF_CLASS, "px-2.5 py-1 text-xs text-muted-foreground hover:text-foreground")}>
          Cancel
        </button>
      </SplitButton>
    </div>
  );
}

export const RAIL_COLLAPSED_PX = 72;
export const RAIL_EXPANDED_PX = 300;

export interface WorkstationSection {
  label: string;
  items: WorkstationRecord[];
}

/** Pinned first, then each group by name, then the rest. Most recently opened first inside a section. */
export function groupWorkstations(workstations: readonly WorkstationRecord[]): WorkstationSection[] {
  const recent = [...workstations].sort((a, b) => b.lastOpenedAt.localeCompare(a.lastOpenedAt));
  const pinned = recent.filter((w) => w.pinned);
  const groups = new Map<string, WorkstationRecord[]>();
  const other: WorkstationRecord[] = [];
  for (const w of recent) {
    if (w.pinned) continue;
    const group = w.group?.trim();
    if (group) groups.set(group, [...(groups.get(group) ?? []), w]);
    else other.push(w);
  }
  return [
    ...(pinned.length ? [{ label: "Pinned", items: pinned }] : []),
    ...[...groups.keys()].sort((a, b) => a.localeCompare(b)).map((label) => ({ label, items: groups.get(label)! })),
    ...(other.length ? [{ label: groups.size || pinned.length ? "Other" : "Workstations", items: other }] : []),
  ];
}

/**
 * The Synapse navigation rail, listing workstations only. Collapsed it is a 72px icon rail; the logo turns into
 * an "open" control on hover. `hideWhenCollapsed` keeps it out of sight during voice mode until opened.
 */
export function WorkstationRail({
  workstations,
  selectedId,
  expanded,
  hideWhenCollapsed = false,
  onExpandedChange,
  onSelect,
  onCreate,
  onTogglePin,
  onRename,
  footer,
  extra,
  onClearHistory,
  onForgetContext,
  onRemove,
}: {
  workstations: readonly WorkstationRecord[];
  selectedId: string | null;
  expanded: boolean;
  hideWhenCollapsed?: boolean;
  onExpandedChange: (expanded: boolean) => void;
  onSelect: (id: string) => void;
  /** Starts a new workstation on the main page. */
  onCreate: () => void;
  /** Shown at the bottom of the rail, e.g. the theme switch. */
  footer?: (expanded: boolean) => ReactNode;
  /** Shown under "New workstation" while expanded, e.g. voice mode's model label and options. */
  extra?: ReactNode;
  onTogglePin: (workstation: WorkstationRecord) => void;
  onRename: (workstation: WorkstationRecord, name: string) => void;
  onClearHistory: (workstation: WorkstationRecord) => void;
  onForgetContext: (workstation: WorkstationRecord) => void;
  onRemove: (workstation: WorkstationRecord) => void;
}) {
  const [menuFor, setMenuFor] = useState<string | null>(null);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [confirming, setConfirming] = useState<"clear" | "remove" | null>(null);
  // A row low in the list opens its menu upward, so the list's own edge does not cut it off.
  const [menuUp, setMenuUp] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  const collapseRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (expanded) collapseRef.current?.focus();
  }, [expanded]);
  const closeMenu = () => {
    setMenuFor(null);
    setConfirming(null);
  };

  useEffect(() => {
    if (!menuFor) return;
    const onDown = (event: PointerEvent) => {
      if (!menuRef.current?.contains(event.target as Node)) {
        setMenuFor(null);
        setConfirming(null);
      }
    };
    document.addEventListener("pointerdown", onDown);
    return () => document.removeEventListener("pointerdown", onDown);
  }, [menuFor]);

  useEffect(() => {
    if (!expanded) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      // Escape closes an open row menu first, then the rail.
      if (menuFor) {
        setMenuFor(null);
        setConfirming(null);
      } else onExpandedChange(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [expanded, onExpandedChange, menuFor]);

  const sections = groupWorkstations(workstations);
  const row = "flex h-11 w-full items-center gap-3 rounded-full px-0 text-left text-[0.95rem] transition-colors";

  return (
    <>
      {expanded && (
        <div aria-hidden className="fixed inset-0 z-[89] bg-background/40" onClick={() => onExpandedChange(false)} />
      )}
      <aside
        aria-label="Workstations"
        data-testid="workstation-rail"
        data-over-voice=""
        data-expanded={expanded}
        className={cn(
          "curve-out-r rail-surface fixed inset-y-0 left-0 z-[90] flex flex-col px-3.5 transition-[width,transform] duration-200 ease-out will-change-[width]",
          !expanded && (hideWhenCollapsed ? "-translate-x-[calc(100%+24px)]" : "max-sm:-translate-x-[calc(100%+24px)]"),
        )}
        style={{ width: expanded ? RAIL_EXPANDED_PX : RAIL_COLLAPSED_PX }}
        inert={!expanded && hideWhenCollapsed}
      >
        <div className="flex h-16 shrink-0 items-center justify-between">
          <div className="flex min-w-0 items-center gap-2.5">
            <button
              type="button"
              onClick={() => onExpandedChange(!expanded)}
              aria-label={expanded ? "Close workstations" : "Open workstations"}
              aria-expanded={expanded}
              title={expanded ? undefined : "Open workstations"}
              className="group relative flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-muted-foreground outline-none transition-colors duration-150 hover:bg-accent/60 hover:text-foreground focus-visible:ring-2 focus-visible:ring-primary/50"
            >
              <SynapseLogo
                className={cn("h-7 w-7 transition-all duration-200", !expanded && "group-hover:scale-0 group-hover:opacity-0 group-focus-visible:scale-0 group-focus-visible:opacity-0")}
                title=""
              />
              {!expanded && (
                <PanelLeftOpen
                  className="absolute h-[1.375rem] w-[1.375rem] scale-0 text-foreground opacity-0 transition-all duration-200 group-hover:scale-100 group-hover:opacity-100 group-focus-visible:scale-100 group-focus-visible:opacity-100"
                  strokeWidth={1.75}
                />
              )}
            </button>
            {expanded && <span className="truncate text-[1.05rem] font-semibold tracking-tight">Synapse</span>}
          </div>
          {expanded && (
            <button
              type="button"
              ref={collapseRef}
              onClick={() => onExpandedChange(false)}
              aria-label="Collapse workstations"
              className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-accent/60 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/50"
            >
              <PanelLeftClose className="h-5 w-5" strokeWidth={1.75} />
            </button>
          )}
        </div>

        <button
          type="button"
          onClick={() => {
            onCreate();
            onExpandedChange(false);
          }}
          title={expanded ? undefined : "New workstation"}
          className={cn(row, "text-muted-foreground hover:bg-accent/60 hover:text-foreground")}
        >
          <span className="flex h-11 w-11 shrink-0 items-center justify-center"><Plus className="h-5 w-5" /></span>
          {expanded && <span className="truncate">New workstation</span>}
        </button>

        {/* With voice options open the rail splits in two equal halves, each scrolling on its own (owner, 2026-12-11). */}
        {expanded && extra && (
          <FadeScrollArea className="mt-2 min-h-0 flex-1 basis-0 pb-3" data-testid="rail-extra">{extra}</FadeScrollArea>
        )}
        {expanded && extra && <div aria-hidden className="mx-2.5 h-px shrink-0 bg-border/60" />}

        <FadeScrollArea as="nav" aria-label="Workstation list" className="mt-2 min-h-0 flex-1 basis-0 space-y-3 pb-3">
          {sections.map((section) => (
            <div key={section.label}>
              {expanded && (
                <p className="px-3 pb-1 text-xs font-medium uppercase tracking-wide text-muted-foreground">{section.label}</p>
              )}
              <ul className="space-y-1">
                {section.items.map((w) => {
                  const active = w.id === selectedId;
                  return (
                    <li key={w.id} className="group/row relative">
                      {renaming === w.id ? (
                        <form
                          className={cn(row, "bg-accent/60")}
                          onSubmit={(event) => {
                            event.preventDefault();
                            const name = new FormData(event.currentTarget).get("name")?.toString().trim();
                            if (name && name !== w.name) onRename(w, name);
                            setRenaming(null);
                          }}
                        >
                          <span className="flex h-11 w-11 shrink-0 items-center justify-center"><FileText className="h-5 w-5" /></span>
                          <input
                            name="name"
                            defaultValue={w.name}
                            maxLength={120}
                            autoFocus
                            aria-label={`New name for ${w.name}`}
                            onFocus={(event) => event.currentTarget.select()}
                            onBlur={(event) => event.currentTarget.form?.requestSubmit()}
                            onKeyDown={(event) => {
                              if (event.key !== "Escape") return;
                              event.stopPropagation();
                              setRenaming(null);
                            }}
                            className="min-w-0 flex-1 rounded-md border border-border bg-background px-2 py-1 text-sm outline-none focus:ring-2 focus:ring-ring"
                          />
                        </form>
                      ) : (
                      <button
                        type="button"
                        onClick={() => {
                          onSelect(w.id);
                          onExpandedChange(false);
                        }}
                        aria-current={active ? "true" : undefined}
                        title={expanded ? undefined : w.name}
                        className={cn(row, active ? "bg-primary/10 text-primary" : "text-foreground/90 hover:bg-accent/60")}
                      >
                        <span className="flex h-11 w-11 shrink-0 items-center justify-center"><FileText className="h-5 w-5" /></span>
                        {expanded && (
                          <span className="min-w-0 flex-1 pr-9">
                            <span className="block truncate">{w.name}</span>
                            <span className="block truncate text-xs text-muted-foreground">
                              p{w.currentPage}/{w.pageCount}{w.model ? ` · ${w.model}` : ""}
                            </span>
                          </span>
                        )}
                      </button>
                      )}
                      {expanded && renaming !== w.id && (
                        // The translate makes its own stacking layer, so it must sit above the rows below while its menu is open.
                        <div ref={menuFor === w.id ? menuRef : undefined} className={cn("absolute right-1.5 top-1/2 -translate-y-1/2", menuFor === w.id && "z-30")}>
                          <button
                            type="button"
                            onClick={(event) => {
                              if (menuFor === w.id) return closeMenu();
                              const list = event.currentTarget.closest("nav")?.getBoundingClientRect();
                              const at = event.currentTarget.getBoundingClientRect();
                              setMenuUp(Boolean(list && list.height > 0 && at.top - list.top > list.height / 2));
                              setMenuFor(w.id);
                              setConfirming(null);
                            }}
                            aria-label={`Actions for ${w.name}`}
                            aria-haspopup="menu"
                            aria-expanded={menuFor === w.id}
                            className={cn(
                              "flex h-8 w-8 items-center justify-center rounded-full text-muted-foreground transition-opacity hover:bg-accent/60 hover:text-foreground focus-visible:opacity-100 group-hover/row:opacity-100 pointer-coarse:opacity-100",
                              menuFor === w.id ? "opacity-100" : "opacity-0",
                            )}
                          >
                            <MoreHorizontal className="h-4 w-4" />
                          </button>
                          {menuFor === w.id && (
                            <div role="menu" aria-label={`${w.name} actions`} data-opens={menuUp ? "up" : "down"} className={cn("absolute right-0 z-10 w-56 rounded-xl border border-border/80 bg-popover p-1 text-sm shadow-lg", menuUp ? "bottom-9" : "top-9")}>
                              {[
                                { label: "Rename", icon: Pencil, run: () => setRenaming(w.id) },
                                { label: w.pinned ? "Unpin" : "Pin to top", icon: w.pinned ? PinOff : Pin, run: () => onTogglePin(w) },
                                { label: "Forget model context", icon: RotateCcw, run: () => onForgetContext(w) },
                              ].map((item) => (
                                <button
                                  key={item.label}
                                  type="button"
                                  role="menuitem"
                                  onClick={() => {
                                    item.run();
                                    closeMenu();
                                  }}
                                  className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left hover:bg-accent/60"
                                >
                                  <item.icon className="h-4 w-4 text-muted-foreground" /> {item.label}
                                </button>
                              ))}
                              {/* Clearing history and removing cannot be undone, so the row itself turns into Accept | Cancel. */}
                              {confirming === "clear" ? (
                                <ConfirmRow label="Clear all history? This cannot be undone" onAccept={() => { onClearHistory(w); closeMenu(); }} onCancel={() => setConfirming(null)} />
                              ) : (
                              <button
                                type="button"
                                role="menuitem"
                                onClick={() => setConfirming("clear")}
                                className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left hover:bg-accent/60"
                              >
                                <Eraser className="h-4 w-4 text-muted-foreground" /> Clear history
                              </button>
                              )}
                              {confirming === "remove" ? (
                                <ConfirmRow label="Remove workstation? Your file is kept" destructive onAccept={() => { onRemove(w); closeMenu(); }} onCancel={() => setConfirming(null)} />
                              ) : (
                              <button
                                type="button"
                                role="menuitem"
                                onClick={() => setConfirming("remove")}
                                className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-destructive hover:bg-destructive/10"
                              >
                                <Trash2 className="h-4 w-4" /> Remove workstation
                              </button>
                              )}
                            </div>
                          )}
                        </div>
                      )}
                    </li>
                  );
                })}
              </ul>
            </div>
          ))}
        </FadeScrollArea>
        {footer && <div className="shrink-0 pb-4 pt-2">{footer(expanded)}</div>}
      </aside>
    </>
  );
}
