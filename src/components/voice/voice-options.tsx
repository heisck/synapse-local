"use client";

import type { ReactNode } from "react";
import type { VoiceScreenPrefs } from "@/lib/voice/voice-screen";
import { cn } from "@/lib/utils";

/** An on/off row: the label says what it does, the switch on the right says whether it is on. */
function SwitchRow({ label, hint, on, onToggle, testId }: { label: string; hint: string; on: boolean; onToggle: () => void; testId?: string }) {
  return (
    <button
      type="button"
      role="menuitemcheckbox"
      aria-checked={on}
      onClick={onToggle}
      data-testid={testId}
      className="flex w-full items-center gap-3 rounded-lg px-2.5 py-2 text-left text-sm transition-colors duration-150 hover:bg-accent hover:text-accent-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/50"
    >
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="font-medium leading-tight">{label}</span>
        <span className="text-xs leading-tight text-muted-foreground">{hint}</span>
      </span>
      <span
        aria-hidden
        data-switch={on ? "on" : "off"}
        className={cn("relative h-5 w-9 shrink-0 rounded-full transition-colors duration-150", on ? "bg-primary" : "bg-muted-foreground/30")}
      >
        <span className={cn("absolute top-0.5 left-0.5 h-4 w-4 rounded-full bg-background shadow-sm transition-transform duration-150 motion-reduce:transition-none", on && "translate-x-4")} />
      </span>
    </button>
  );
}

function Group({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div role="group" aria-label={label} className="flex flex-col gap-0.5">
      <p aria-hidden className="px-2.5 pb-0.5 pt-1 text-xs font-medium uppercase tracking-wide text-muted-foreground">{label}</p>
      {children}
    </div>
  );
}

/**
 * Voice mode's options, grouped: what the screen shows, how the conversation runs, and how replies are made. Used in
 * the header menu and in the navigation rail.
 */
export function VoiceOptions({
  prefs,
  handsFree,
  hasDocument,
  onToggleSlides,
  onToggleHandsFree,
  onChange,
}: {
  prefs: VoiceScreenPrefs;
  handsFree: boolean;
  /** The Slides switch only makes sense with a document open. */
  hasDocument: boolean;
  onToggleSlides: () => void;
  onToggleHandsFree?: () => void;
  onChange: (patch: Partial<VoiceScreenPrefs>) => void;
}) {
  return (
    <div className="flex flex-col gap-2">
      <Group label="Speaking pace">
        <div className="mx-2 flex rounded-lg bg-muted p-1">
          {(["slow", "gentle", "original"] as const).map(pace => (
            <button key={pace} type="button" role="menuitemradio" aria-checked={prefs.pace === pace}
              onClick={() => onChange({ pace })}
              className={cn("flex-1 rounded-md py-1.5 text-xs font-medium", prefs.pace === pace && "bg-background text-foreground shadow-sm")}>
              {{ slow: "Slow", gentle: "Gentle", original: "Original" }[pace]}
            </button>
          ))}
        </div>
        <p className="px-2.5 pt-1 text-xs text-muted-foreground">Applies to the next speech the tutor prepares.</p>
      </Group>
      <Group label="Screen">
        {hasDocument && <SwitchRow label="Slides" hint="Show the document beside the boxes" on={!prefs.hideSlides} onToggle={onToggleSlides} testId="slides-toggle" />}
        <SwitchRow label="Show reply text" hint="Live spoken caption" on={prefs.showText} onToggle={() => onChange({ showText: !prefs.showText })} />
        <SwitchRow label="Follow spoken words" hint="Highlight each word as it is said" on={prefs.followWords} onToggle={() => onChange({ followWords: !prefs.followWords })} />
        <SwitchRow label="Auto-hide controls" hint="Fade the buttons when idle" on={!prefs.showControls} onToggle={() => onChange({ showControls: !prefs.showControls })} />
      </Group>
      <Group label="Conversation">
        {onToggleHandsFree && <SwitchRow label="Hands-free" hint="Automatic turn-taking" on={handsFree} onToggle={onToggleHandsFree} />}
        <SwitchRow label="Offer a quiz after each topic" hint="Luna asks first; the quiz plays itself" on={prefs.offerQuiz} onToggle={() => onChange({ offerQuiz: !prefs.offerQuiz })} />
      </Group>
    </div>
  );
}
