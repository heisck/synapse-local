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
import { ArrowUp, CircleHelp, Keyboard, Mic, MicOff, Pause, PhoneOff, Play, RotateCcw, X } from "lucide-react";
import type { PlaybackState } from "@/lib/speech/pocket-tts-client";
import { SynapseMascot } from "@/components/mascot/synapse-mascot";
import type { MascotCorner, VoiceLayout, VoiceScreenPrefs } from "@/lib/voice/voice-screen";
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

const CORNER_CLASSES: Record<MascotCorner, string> = {
  "top-left": "left-0 top-0",
  "top-right": "right-0 top-0",
  "bottom-left": "bottom-16 left-0 sm:bottom-0",
  "bottom-right": "bottom-16 right-0 sm:bottom-0",
};

/** Which corner a point is nearest to, inside `box`. */
export function nearestCorner(box: { left: number; top: number; width: number; height: number }, x: number, y: number): MascotCorner {
  const vertical = y < box.top + box.height / 2 ? "top" : "bottom";
  const horizontal = x < box.left + box.width / 2 ? "left" : "right";
  return `${vertical}-${horizontal}`;
}

/** The small mascot head while a slide is on screen: sits in a corner, dragged (or moved with arrow keys) to another. */
function CornerMascot({ corner, onCornerChange, onTap, children }: { corner: MascotCorner; onCornerChange?: (corner: MascotCorner) => void; onTap?: () => void; children: ReactNode }) {
  const [drag, setDrag] = useState<{ id: number; startX: number; startY: number; dx: number; dy: number } | null>(null);
  const ref = useRef<HTMLDivElement>(null);
  const move = (event: KeyboardEvent) => {
    if ((event.key === "Enter" || event.key === " ") && onTap) {
      event.preventDefault();
      onTap();
      return;
    }
    const [vertical, horizontal] = corner.split("-");
    const next = {
      ArrowUp: `top-${horizontal}`, ArrowDown: `bottom-${horizontal}`, ArrowLeft: `${vertical}-left`, ArrowRight: `${vertical}-right`,
    }[event.key] as MascotCorner | undefined;
    if (!next || !onCornerChange) return;
    event.preventDefault();
    if (next !== corner) onCornerChange(next);
  };
  return (
    <div
      ref={ref}
      role={onCornerChange || onTap ? "button" : undefined}
      tabIndex={onCornerChange || onTap ? 0 : undefined}
      aria-label={onCornerChange || onTap ? [onTap && "Open workstations.", onCornerChange && `Mascot in the ${corner.replace("-", " ")} corner. Drag it, or use the arrow keys, to move it.`].filter(Boolean).join(" ") : undefined}
      data-testid="corner-mascot"
      data-corner={corner}
      className={cn("absolute z-35 touch-none rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/50", CORNER_CLASSES[corner], onCornerChange && (drag ? "cursor-grabbing" : "cursor-grab"))}
      style={drag ? { transform: `translate(${drag.dx}px, ${drag.dy}px)` } : undefined}
      onKeyDown={move}
      onPointerDown={(event) => {
        if ((!onCornerChange && !onTap) || event.button !== 0) return;
        event.currentTarget.setPointerCapture?.(event.pointerId);
        setDrag({ id: event.pointerId, startX: event.clientX, startY: event.clientY, dx: 0, dy: 0 });
      }}
      onPointerMove={(event) => {
        if (drag?.id !== event.pointerId) return;
        setDrag({ ...drag, dx: event.clientX - drag.startX, dy: event.clientY - drag.startY });
      }}
      onPointerUp={(event) => {
        if (drag?.id !== event.pointerId) return;
        setDrag(null);
        const stage = ref.current?.parentElement?.getBoundingClientRect();
        // A tap that barely moved is not a move: it opens the workstations.
        if (Math.hypot(drag.dx, drag.dy) < 8) {
          onTap?.();
          return;
        }
        if (!stage) return;
        const next = nearestCorner(stage, event.clientX, event.clientY);
        if (next !== corner) onCornerChange?.(next);
      }}
      onPointerCancel={() => setDrag(null)}
    >
      {children}
    </div>
  );
}

export function VoiceStage({
  prefs,
  visual,
  words,
  orb,
  controls,
  controlsVisible,
  notices,
  onMascotCornerChange,
  onMascotClick,
  canvas = false,
}: {
  prefs: VoiceScreenPrefs;
  visual: ReactNode | null;
  /** Clicking the mascot opens the workstation navigation. */
  onMascotClick?: () => void;
  /** The model's boxes fill the screen. Auto-hidden controls float over them when revealed. */
  canvas?: boolean;
  words: ReactNode;
  orb: ReactNode;
  controls: ReactNode;
  controlsVisible: boolean;
  notices?: ReactNode;
  onMascotCornerChange?: (corner: MascotCorner) => void;
}) {
  const floating = canvas && !prefs.showControls;
  const controlBar = (
    <div
      className={cn(
        "flex w-full shrink-0 items-center justify-center gap-4",
        floating ? "pointer-events-none absolute inset-x-0 bottom-0 z-40 pb-2" : canvas ? "pt-3" : "mt-6 pb-4",
      )}
    >
      <div
        className={cn(
          "flex max-w-full flex-wrap items-center justify-center gap-1.5 transition-opacity duration-300 sm:gap-3",
          // Tabbing onto a hidden button shows the controls again.
          controlsVisible ? "opacity-100" : "pointer-events-none opacity-0 focus-within:pointer-events-auto focus-within:opacity-100",
          floating && controlsVisible && "pointer-events-auto rounded-full bg-background/80 p-1.5 shadow-lg backdrop-blur",
        )}
        data-scene-panel={controlsVisible ? "controls" : undefined}
        data-testid="voice-controls"
        data-visible={controlsVisible}
      >
        {controls}
      </div>
    </div>
  );
  if (canvas && visual) {
    return (
      <div className="relative flex min-h-0 w-full flex-1 flex-col pt-2" data-layout="canvas">
        <CornerMascot corner={prefs.mascotCorner} onCornerChange={onMascotCornerChange} onTap={onMascotClick}>{orb}</CornerMascot>
        {notices && <div className="flex flex-col items-center gap-1 pb-2 empty:hidden">{notices}</div>}
        <div className="min-h-0 w-full flex-1">{visual}</div>
        {!prefs.showText && <div className="sr-only">{words}</div>}
        {controlBar}
      </div>
    );
  }
  const visualOnly = Boolean(visual) && !prefs.showText;
  const side = !visualOnly && (prefs.layout === "visual-left" || prefs.layout === "visual-right");
  const large = prefs.size === "large";
  // The model or the user may size the slide box: a share of the width, or wrapped around the page.
  const width = prefs.visualWidth;
  const sized = typeof width === "number";
  return (
    <div className="@container relative flex min-h-0 w-full flex-1 flex-col">
      {visual && <CornerMascot corner={prefs.mascotCorner} onCornerChange={onMascotCornerChange} onTap={onMascotClick}>{orb}</CornerMascot>}
      <div
        className={cn(
          "flex min-h-0 w-full flex-1 flex-col items-center gap-4",
          visual ? "justify-center pt-16" : "justify-center gap-5 pb-2",
          visual && side && "@2xl:flex-row @2xl:items-center @2xl:gap-2",
          side && prefs.layout === "visual-right" && "@2xl:flex-row-reverse",
        )}
        data-layout={visualOnly ? "visual-only" : visual ? prefs.layout : "none"}
      >
        {!visual && (
          <div className="flex min-h-0 flex-1 items-center justify-center">
            {onMascotClick ? (
              <button type="button" onClick={onMascotClick} aria-label="Open workstations" className="rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/50">
                {orb}
              </button>
            ) : orb}
          </div>
        )}
        {visual && (
          <div
            className={cn(
              "min-h-0 min-w-0 overflow-auto rounded-2xl border border-border bg-card/80 p-4 text-left",
              visualOnly ? "min-h-24 w-full max-w-5xl" : visualClasses(prefs.layout, large),
              sized && "max-w-none @2xl:flex-none",
              width === "content" && "w-fit max-w-full @2xl:flex-none",
            )}
            style={sized ? { width: `${width}%` } : undefined}
            data-visual-width={width ?? "auto"}
            data-scene-panel="slide"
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
          {prefs.showText ? <div data-scene-panel="response" className="min-h-0 w-full">{words}</div> : <div className="sr-only">{words}</div>}
        </div>
      </div>
      {controlBar}
    </div>
  );
}

export const CONTROLS_AWAKE_MS = 2_500;

/** Pointer this close to the bottom edge counts as reaching for the controls. */
export const CONTROLS_REVEAL_ZONE_PX = 140;

/**
 * Whether the voice controls show. They hide after a pause. `nearOnly` (boxes fill the screen): only a pointer near
 * the bottom edge, a tap there, or a key press brings them back, so they don't cover content while the mouse moves.
 */
export function useControlsAwake(alwaysShown: boolean, nearOnly = false): boolean {
  const [awake, setAwake] = useState(true);
  useEffect(() => {
    if (alwaysShown) return;
    let timer = window.setTimeout(() => setAwake(false), CONTROLS_AWAKE_MS);
    const wake = (event: Event) => {
      if (nearOnly && event instanceof MouseEvent && event.clientY < window.innerHeight - CONTROLS_REVEAL_ZONE_PX) return;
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
  }, [alwaysShown, nearOnly]);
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
  showClose = true,
  children,
}: {
  /** false: no close button (End in the controls closes); with nothing else in it, the header row goes too. */
  showClose?: boolean;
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
        shellRef.current?.querySelector<HTMLElement>("[data-voice-talk]:not([disabled])") ??
        shellRef.current?.querySelector<HTMLElement>("[data-voice-action]") ?? closeRef.current;
      target?.focus();
    };
    focusInside();
    const keepInside = (event: FocusEvent) => {
      const shell = shellRef.current;
      const target = event.target;
      if (!shell || !(target instanceof HTMLElement) || target === document.body || shell.contains(target)) {
        return;
      }
      // Panels opened on top of voice mode (the workstation rail) may hold focus.
      if (target.closest("[data-over-voice]")) return;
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
        {(leading || title || notes || toolbar || aside || showClose) && (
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
            {showClose && (
              <button
                ref={closeRef}
                type="button"
                onClick={onClose}
                aria-label={closeLabel}
                className="flex h-10 w-10 pointer-coarse:h-11 pointer-coarse:w-11 items-center justify-center rounded-full text-muted-foreground hover:text-foreground hover:bg-muted/50 transition-colors"
              >
                <X className="h-5 w-5" />
              </button>
            )}
          </div>
        </div>
        )}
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
      data-scene-panel="mascot"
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
  lesson,
  typingRequest,
  onTypingClosed,
}: {
  muted: boolean;
  handsFree?: boolean;
  holding?: boolean;
  talkHandlers?: HTMLAttributes<HTMLButtonElement>;
  onToggleMute?: () => void;
  onEnd: () => void;
  /** The tutor asked for a typed answer: the Type box is open with this hint until the learner sends or cancels. */
  typingRequest?: { hint?: string; serial: number };
  onTypingClosed?: () => void;
  lesson?: {
    startLabel?: string;
    onStart: () => void;
    onAsk: (text: string) => void;
    onExplain: () => void;
    speaking: boolean;
    playback: PlaybackState;
    onPlayback: (action: "pause" | "resume" | "replayRecent") => void;
  };
}) {
  const [typing, setTyping] = useState(false);
  const [draft, setDraft] = useState("");
  const keyboard = useRef<HTMLButtonElement>(null);
  const backToControls = () => {
    setTyping(false);
    onTypingClosed?.();
    requestAnimationFrame(() => keyboard.current?.focus());
  };
  const circle =
    "flex size-11 shrink-0 select-none items-center justify-center rounded-full bg-foreground/15 text-foreground transition-colors hover:bg-foreground/25 sm:size-12";
  const paused = lesson?.playback === "paused";
  const replaying = lesson?.playback === "replaying";
  const playLabel = replaying ? "Return to lesson" : paused ? "Resume lesson" : "Pause lesson";
  if ((typing || typingRequest) && lesson) {
    return (
      <form className="flex w-[min(30rem,80vw)] items-end gap-1.5" onSubmit={(event) => {
        event.preventDefault();
        if (!draft.trim()) return;
        lesson.onAsk(draft.trim());
        setDraft("");
        backToControls();
      }}>
        <button type="button" aria-label="Cancel typing" onClick={backToControls} className={circle}><X size={18} /></button>
        {/* A textarea, so an answer in code or several lines keeps its line breaks: Enter sends, Shift+Enter adds a line. */}
        <textarea autoFocus aria-label="Message to tutor" placeholder={typingRequest?.hint || "Ask or answer…"} maxLength={4000} rows={1}
          className="field-sizing-content max-h-40 min-h-11 min-w-0 flex-1 resize-none rounded-3xl border border-border bg-background px-4 py-2.5 text-base leading-6"
          value={draft} onChange={event => setDraft(event.target.value)}
          onKeyDown={event => {
            if (event.key === "Escape") {
              event.stopPropagation();
              backToControls();
            } else if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
              event.preventDefault();
              event.currentTarget.form?.requestSubmit();
            }
          }} />
        <button type="submit" disabled={!draft.trim()} aria-label="Send message" className={cn(circle, "bg-primary text-primary-foreground hover:bg-primary/90 disabled:opacity-40")}>
          <ArrowUp size={20} />
        </button>
      </form>
    );
  }
  return (
    <>
      {lesson && (
        <>
          {lesson.startLabel && !replaying && !paused && (
            <button type="button" data-voice-action="" onClick={lesson.onStart}
              aria-label={lesson.startLabel} title={lesson.startLabel}
              className={cn(circle, "bg-primary text-primary-foreground hover:bg-primary/90")}>
              <Play size={19} fill="currentColor" />
            </button>
          )}
          {(lesson.speaking || paused || replaying) && (
            <button type="button" aria-label={playLabel} title={playLabel} className={cn(circle, (paused || replaying) && "bg-primary text-primary-foreground hover:bg-primary/90")}
              onClick={() => lesson.onPlayback(paused || replaying ? "resume" : "pause")}>
              {paused || replaying ? <Play size={20} /> : <Pause size={20} />}
            </button>
          )}
          {(lesson.playback === "ready" || paused) && (
            <button type="button" aria-label="Replay last 10 seconds" title="Replay last 10 seconds" className={cn(circle, "relative")}
              onClick={() => lesson.onPlayback("replayRecent")}>
              <RotateCcw size={26} strokeWidth={1.6} /><span className="absolute text-[10px] font-semibold">10</span>
            </button>
          )}
          {paused && (
            <button type="button" onClick={lesson.onExplain} className={circle} aria-label="Explain again" title="Explain again">
              <CircleHelp size={20} />
            </button>
          )}
          <button type="button" ref={keyboard} data-voice-action="" aria-label="Type a message" title="Type a message" className={circle}
            onClick={() => setTyping(true)}><Keyboard size={21} /></button>
        </>
      )}
      {!handsFree && talkHandlers && (
        <button
          type="button"
          data-voice-talk=""
          aria-label="Hold to talk"
          title={holding ? "Release to send" : "Hold to talk"}
          aria-pressed={holding}
          disabled={muted}
          {...talkHandlers}
          className={cn(
            circle,
            "touch-none",
            holding && "bg-primary text-primary-foreground hover:bg-primary",
            muted && "cursor-not-allowed opacity-50",
          )}
        >
          <Mic className="h-5 w-5" />
        </button>
      )}
      {onToggleMute && <button
        type="button"
        onClick={onToggleMute}
        aria-label={muted ? "Unmute microphone" : "Mute microphone"}
        title={muted ? "Unmute" : "Mute"}
        aria-pressed={muted}
        className={cn(circle, muted && "bg-red-500/20 text-red-500 hover:bg-red-500/30")}
      >
        <MicOff className="h-5 w-5" />
      </button>}
      <button type="button" onClick={onEnd} aria-label="End" title="End session" className={circle}>
        <PhoneOff className="h-5 w-5" />
      </button>
    </>
  );
}
