"use client";

import { useState, type FormEvent } from "react";
import { FileText, FolderOpen, X } from "lucide-react";
import type { WorkstationRecord } from "@/lib/workstations/workstation-store";
import { cn } from "@/lib/utils";

export interface WorkstationBarProps {
  workstations: WorkstationRecord[];
  activeId: string | null;
  onAdd: (filePath: string) => Promise<void>;
  onActivate: (id: string) => Promise<void>;
  onRemove: (id: string) => Promise<void>;
}

export function WorkstationBar({
  workstations,
  activeId,
  onAdd,
  onActivate,
  onRemove,
}: WorkstationBarProps) {
  const [filePath, setFilePath] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const trimmed = filePath.trim();
    if (!trimmed || busy) return;
    setBusy(true);
    setError(null);
    try {
      await onAdd(trimmed);
      setFilePath("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not open file.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <section
      aria-label="Local workstations"
      className="w-full rounded-2xl border border-border/70 bg-card/65 p-4 text-left backdrop-blur"
    >
      <div className="mb-2.5 flex items-center justify-between gap-2">
        <span className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
          <FolderOpen className="h-3.5 w-3.5" />
          Local workstations (no upload)
        </span>
        {activeId && (
          <span className="text-[11px] text-emerald-300">Active document only</span>
        )}
      </div>

      <form onSubmit={(e) => void handleSubmit(e)} className="flex gap-2">
        <input
          value={filePath}
          onChange={(e) => setFilePath(e.target.value)}
          disabled={busy}
          aria-label="Local document path"
          placeholder="/home/user/Documents/lecture-slides.pdf"
          className="w-full rounded-xl border border-border bg-background/80 px-3 py-2 font-mono text-xs text-foreground outline-none transition-colors focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/25 disabled:opacity-50"
        />
        <button
          type="submit"
          disabled={busy || !filePath.trim()}
          className="shrink-0 rounded-xl border border-border bg-secondary px-3.5 py-2 text-xs font-medium text-secondary-foreground transition-colors hover:bg-accent disabled:opacity-50"
        >
          {busy ? "Opening…" : "Open"}
        </button>
      </form>

      {error && <p className="mt-2 text-xs text-amber-300">{error}</p>}

      {workstations.length > 0 && (
        <div className="mt-3 flex flex-wrap gap-2">
          {workstations.map((ws) => {
            const isActive = ws.id === activeId;
            return (
              <div
                key={ws.id}
                className={cn(
                  "inline-flex items-center gap-1.5 rounded-xl border px-2.5 py-1.5 text-xs transition-colors",
                  isActive
                    ? "border-primary/60 bg-primary/15 text-foreground"
                    : "border-border/60 bg-background/50 text-muted-foreground hover:text-foreground",
                )}
              >
                <button
                  type="button"
                  onClick={() => void onActivate(ws.id)}
                  className="inline-flex items-center gap-1.5 text-left"
                >
                  <FileText className="h-3.5 w-3.5 shrink-0" />
                  <span className="max-w-44 truncate font-medium">{ws.name}</span>
                  <span className="font-mono text-[10px] opacity-75">
                    p{ws.currentPage}/{ws.pageCount}
                  </span>
                </button>
                <button
                  type="button"
                  aria-label={`Remove ${ws.name}`}
                  onClick={() => void onRemove(ws.id)}
                  className="rounded p-0.5 opacity-60 transition-opacity hover:opacity-100"
                >
                  <X className="h-3 w-3" />
                </button>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
