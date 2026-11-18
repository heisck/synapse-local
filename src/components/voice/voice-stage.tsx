"use client";

/**
 * The voice screen's layout: what the assistant put on screen, the words, the orb
 * and the controls, arranged by the user's screen preferences.
 *
 * Ported from Synapse (`VoiceStage.tsx`).
 */

import {
  useEffect,
  useId,
  useRef,
  useState,
  type HTMLAttributes,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import { LayoutGroup, motion } from "framer-motion";
import { Mic, MicOff, X } from "lucide-react";
import { SynapseMascot } from "@/components/mascot/synapse-mascot";
import type { VoiceLayout, VoiceScreenPrefs } from "@/lib/voice/voice-screen";
import { cn } from "@/lib/utils";

const FADE = {
  down: "[mask-image:linear-gradient(to_bottom,#000_calc(100%-1rem),transparent)] pb-4",
  up: "[mask-image:linear-gradient(to_top,#000_calc(100%-1rem),transparent)] pt-4",
  right: "@2xl:[mask-image:linear-gradient(to_right,#000_calc(100%-1.25rem),transparent)] @2xl:pb-4 @2xl:pr-5",
  left: "@2xl:[mask-image:linear-gradient(to_left,#000_calc(100%-1.25rem),transparent)] @2xl:pb-4 @2xl:pl-5",
} as const;

function visualClasses(layout: VoiceLayout, large: boolean): string {
  const stacked = cn("min-h-24 w-full", large ? "max-w-5xl" : "max-w-2xl");
  const beside = cn(
    "min-h-24 w-full @2xl:min-h-0 @2xl:max-h-full",
    large ? "@2xl:flex-[5]" : "@2xl:flex-1",
  );
  switch (layout) {
    case "visual-top":
      return cn(FADE.down, stacked);
    case "text-top":
      return cn(FADE.up, stacked);
    case "visual-left":
      return cn(FADE.down, FADE.right, beside);
    case "visual-right":
      return cn(FADE.down, FADE.left, beside);
  }
}

export function VoiceStage({
  prefs,
  visual,
  words,
  orb,
  controls,
  controlsVisible,
  notices,
}: {
  prefs: VoiceScreenPrefs;
  visual: ReactNode | null;
  words: ReactNode;
  orb: ReactNode;
  controls: ReactNode;
  controlsVisible: boolean;
  notices?: ReactNode;
}) {
  const visualOnly = Boolean(visual) && !prefs.showText;
  const side = !visualOnly && (prefs.layout === "visual-left" || prefs.layout === "visual-right");
  const large = prefs.size === "large";
  return (
    <div className="@container relative flex min-h-0 w-full flex-1 flex-col">
      <div
        className={cn(
          "flex min-h-0 w-full flex-1 flex-col items-center gap-4",
          visual ? "justify-center pt-16" : "justify-center gap-5 pb-2",
          visual && side && "@2xl:flex-row @2xl:items-center @2xl:gap-2",
          side && prefs.layout === "visual-right" && "@2xl:flex-row-reverse",
        )}
        data-layout={visualOnly ? "visual-only" : visual ? prefs.layout : "none"}
      >
        {!visual && <div className="flex min-h-0 flex-1 items-center justify-center">{orb}</div>}
        {visual && (
          <div
            className={cn(
              "min-h-0 min-w-0 overflow-auto rounded-2xl border bg-card/80 p-4 text-left",
              visualOnly ? "min-h-24 w-full max-w-5xl" : visualClasses(prefs.layout, large),
            )}
            aria-label="On screen"
          >
            {visual}
          </div>
        )}
        <div
          className={cn(
            "flex min-h-0 min-w-0 w-full flex-col items-center justify-end gap-5 text-center",
            visual && "shrink-0",
            visual && !visualOnly && prefs.layout === "text-top" && "order-first",
            visual && side && "@2xl:shrink @2xl:justify-center",
            visual && side && (large ? "@2xl:flex-[2]" : "@2xl:flex-1"),
          )}
        >
          {notices}
          {prefs.showText ? words : <div className="sr-only">{words}</div>}
        </div>
      </div>
      <div className="mt-6 flex w-full shrink-0 items-center justify-center gap-4 pb-4">
        {visual && <div className="absolute left-0 top-0">{orb}</div>}
        <div
          className={cn(
            "flex items-center justify-center gap-3 transition-opacity duration-300",
            controlsVisible ? "opacity-100" : "pointer-events-none opacity-0",
          )}
          data-testid="voice-controls"
          data-visible={controlsVisible}
        >
          {controls}
        </div>
      </div>
    </div>
  );
}

const displayWord = (word: string) => word.replace(/[*_#`~]/g, "") || word;
const WORDS_BOX = "max-h-[3lh] overflow-y-auto overscroll-contain";

export function ReadAlongText({
  text,
  words,
  current,
}: {
  text: string;
  words: readonly string[];
  current: number | null;
}) {
  const boxRef = useRef<HTMLDivElement>(null);
  const following = current !== null;

  useEffect(() => {
    const box = boxRef.current;
    if (!box || current === null || current < 0 || current >= words.length) return;
    const word = box.querySelector<HTMLElement>(`[data-word="${current}"]`);
    if (!word) return;
    const top = word.offsetTop - box.clientHeight / 2 + word.offsetHeight / 2;
    const reduce = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    box.scrollTo?.({ top: Math.max(0, top), behavior: reduce ? "auto" : "smooth" });
  }, [current, words.length]);

  if (!text && words.length === 0) return null;
  return (
    <div
      ref={boxRef}
      className={cn(
        "relative w-full max-w-xl text-[15px] sm:text-base leading-relaxed",
        WORDS_BOX,
        following &&
          "py-[1lh] [mask-image:linear-gradient(to_bottom,transparent,#000_0.6lh,#000_calc(100%-0.6lh),transparent)]",
      )}
      data-testid="reply-words"
      data-following={following}
    >
      {following ? (
        <>
          <p className="sr-only">{words.join(" ")}</p>
          <p aria-hidden>
            {words.map((word, index) => (
              <span key={index}>
                <span
                  data-word={index}
                  data-state={index < current ? "said" : index === current ? "saying" : "ahead"}
                  className={cn(
                    "-mx-0.5 rounded-md px-0.5 transition-[opacity,filter,color,background-color] duration-500 motion-reduce:transition-none",
                    index < current && current < words.length && "opacity-35 blur-[1px]",
                    index === current && "bg-primary/15 text-primary",
                  )}
                >
                  {displayWord(word)}
                </span>
                {index < words.length - 1 ? " " : null}
              </span>
            ))}
          </p>
        </>
      ) : (
        <p>{text}</p>
      )}
    </div>
  );
}

export const CONTROLS_AWAKE_MS = 2_500;

export function useControlsAwake(alwaysShown: boolean): boolean {
  const [awake, setAwake] = useState(true);
  useEffect(() => {
    if (alwaysShown) return;
    let timer = window.setTimeout(() => setAwake(false), CONTROLS_AWAKE_MS);
    const wake = () => {
      setAwake(true);
      window.clearTimeout(timer);
      timer = window.setTimeout(() => setAwake(false), CONTROLS_AWAKE_MS);
    };
    window.addEventListener("pointermove", wake);
    window.addEventListener("pointerdown", wake);
    window.addEventListener("keydown", wake);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("pointermove", wake);
      window.removeEventListener("pointerdown", wake);
      window.removeEventListener("keydown", wake);
    };
  }, [alwaysShown]);
  return alwaysShown || awake;
}

const FOCUSABLE =
  'button:not([disabled]), [href], input:not([disabled]), select, textarea, [tabindex]:not([tabindex="-1"])';

export function VoiceShell({
  label,
  title,
  notes,
  leading,
  toolbar,
  aside,
  closeLabel,
  onClose,
  children,
}: {
  label: string;
  title?: string;
  notes?: ReactNode;
  leading?: ReactNode;
  toolbar?: ReactNode;
  aside?: ReactNode;
  closeLabel: string;
  onClose: () => void;
  children: ReactNode;
}) {
  const shellRef = useRef<HTMLDivElement>(null);
  const layoutGroup = useId();
  const closeRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const focusInside = () => {
      const target =
        shellRef.current?.querySelector<HTMLElement>("[data-voice-talk]:not([disabled])") ?? closeRef.current;
      target?.focus();
    };
    focusInside();
    const keepInside = (event: FocusEvent) => {
      const shell = shellRef.current;
      const target = event.target;
      if (!shell || !(target instanceof HTMLElement) || target === document.body || shell.contains(target)) {
        return;
      }
      focusInside();
    };
    document.addEventListener("focusin", keepInside);
    return () => {
      document.removeEventListener("focusin", keepInside);
      opener?.focus();
    };
  }, []);

  const keepFocusInside = (event: KeyboardEvent) => {
    if (event.key !== "Tab" || !shellRef.current) return;
    const inside = [...shellRef.current.querySelectorAll<HTMLElement>(FOCUSABLE)];
    if (inside.length === 0) return;
    const first = inside[0];
    const last = inside[inside.length - 1];
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  };

  return (
    <LayoutGroup id={layoutGroup}>
      <motion.div
        ref={shellRef}
        onKeyDown={keepFocusInside}
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        className="fixed inset-0 z-[80] flex flex-col items-center bg-background px-4 pb-4 pt-3 sm:px-8 sm:pb-6 sm:pt-5"
        role="dialog"
        aria-modal="true"
        aria-label={label}
        data-voice-surface=""
      >
        <div className="relative z-50 flex w-full items-center justify-between gap-2">
          <div className="flex min-h-12 shrink-0 items-center gap-3">
            {leading}
            {title && <p className="text-sm font-semibold text-muted-foreground">{title}</p>}
            {notes}
          </div>
          {toolbar && (
            <div className="flex min-w-0 flex-1 justify-center overflow-x-auto" data-testid="voice-share-toolbar">
              {toolbar}
            </div>
          )}
          <div className="flex shrink-0 items-center gap-1">
            {aside}
            <button
              ref={closeRef}
              type="button"
              onClick={onClose}
              aria-label={closeLabel}
              className="flex h-10 w-10 pointer-coarse:h-11 pointer-coarse:w-11 items-center justify-center rounded-full text-muted-foreground hover:text-foreground hover:bg-muted/50 transition-colors"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
        </div>
        {children}
      </motion.div>
    </LayoutGroup>
  );
}

export type OrbState = "connecting" | "listening" | "transcribing" | "thinking" | "speaking" | "error";

export function VoiceMascot({ state, small }: { state: OrbState; small: boolean }) {
  return (
    <motion.div
      layoutId="voice-mascot"
      transition={{ type: "spring", stiffness: 230, damping: 28 }}
      className={cn(
        "flex shrink-0 items-center justify-center",
        small
          ? "h-14 w-14 overflow-hidden rounded-full border border-border/70 bg-muted/30"
          : "max-h-full w-[min(52vw,300px)]",
      )}
      data-testid="voice-mascot"
      data-compact={small}
    >
      <SynapseMascot
        size={small ? 56 : 300}
        headOnly={small}
        pose={state === "thinking" ? "think" : "idle"}
        speaking={state === "speaking"}
        className="h-auto max-h-[min(48vh,340px)] max-w-full"
        label={state === "speaking" ? "Synapse speaking" : "Synapse listening"}
      />
    </motion.div>
  );
}

export function VoiceControls({
  muted,
  handsFree = false,
  holding = false,
  talkHandlers,
  onToggleMute,
  onEnd,
}: {
  muted: boolean;
  handsFree?: boolean;
  holding?: boolean;
  talkHandlers?: HTMLAttributes<HTMLButtonElement>;
  onToggleMute: () => void;
  onEnd: () => void;
}) {
  return (
    <>
      {!handsFree && talkHandlers && (
        <button
          type="button"
          data-voice-talk=""
          aria-label="Hold to talk"
          aria-pressed={holding}
          disabled={muted}
          {...talkHandlers}
          className={cn(
            "flex h-14 select-none touch-none items-center rounded-full border px-6 text-sm font-semibold transition-colors",
            holding
              ? "border-primary bg-primary text-primary-foreground"
              : "border-border bg-muted/40 text-foreground hover:bg-muted",
            muted && "cursor-not-allowed opacity-50",
          )}
        >
          {holding ? "Release to send" : "Hold to talk"}
        </button>
      )}
      <button
        type="button"
        onClick={onToggleMute}
        aria-label={muted ? "Unmute microphone" : "Mute microphone"}
        className={`flex h-14 w-14 items-center justify-center rounded-full border transition-colors ${
          muted
            ? "border-red-500/50 bg-red-500/10 text-red-500"
            : "border-border bg-muted/40 text-foreground hover:bg-muted"
        }`}
      >
        {muted ? <MicOff className="h-6 w-6" /> : <Mic className="h-6 w-6" />}
      </button>
      <button
        type="button"
        onClick={onEnd}
        className="flex h-14 items-center rounded-full bg-red-500 px-6 text-sm font-semibold text-white hover:bg-red-600 transition-colors"
      >
        End
      </button>
    </>
  );
}
