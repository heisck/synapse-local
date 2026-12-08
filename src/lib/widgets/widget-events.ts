/**
 * Turns what the learner does inside a box (a tell_tutor button, a finished quiz, synapse.send) into a turn for the
 * model (decision 13), with guards so a widget can't talk to the model by itself:
 * - only right after a real click or key press in that same box: a trusted pointerdown or keydown inside it in the
 *   last 10 s, or, for a widget's iframe (whose events the page can't see), the iframe has focus and the browser
 *   reports a fresh user gesture. A click elsewhere on the page doesn't count;
 * - at most one every 5 s; a second one sooner is dropped;
 * - while a turn is running, the latest one waits and is sent when the tutor is listening again;
 * - at most 300 characters.
 */
export const WIDGET_EVENT_LIMITS = { chars: 300, gapMs: 5_000 } as const;

export interface WidgetEvent { id: string; text: string }

export type WidgetEventOutcome = { send: WidgetEvent } | { held: WidgetEvent } | { refused: string };

export const LEARNER_INPUT_WINDOW_MS = 10_000;
let lastInput: { target: EventTarget | null; at: number } | null = null;
let watching = false;

/** Starts noting the page's last trusted click or key press (once per page). */
function watchLearnerInput() {
  if (watching || typeof document === "undefined") return;
  watching = true;
  const note = (event: Event) => { if (event.isTrusted) lastInput = { target: event.target, at: performance.now() }; };
  document.addEventListener("pointerdown", note, true);
  document.addEventListener("keydown", note, true);
}

/** True when the learner's own click or key press, just now, was inside box `id`. */
export function learnerJustUsedBox(id: string): boolean {
  const box = [...document.querySelectorAll("[data-canvas-element]")].find((el) => el.getAttribute("data-canvas-element") === id);
  if (!box) return false;
  const clickedInside = lastInput !== null && performance.now() - lastInput.at < LEARNER_INPUT_WINDOW_MS
    && lastInput.target instanceof Node && box.contains(lastInput.target);
  const usingItsFrame = document.activeElement instanceof HTMLIFrameElement && box.contains(document.activeElement)
    && Boolean(navigator.userActivation?.isActive);
  return clickedInside || usingItsFrame;
}

export class WidgetEventGate {
  private lastSentAt = -Infinity;
  private waiting: WidgetEvent | null = null;

  constructor(private readonly now: () => number = () => Date.now(), private readonly userActed: (id: string) => boolean = learnerJustUsedBox) {
    if (userActed === learnerJustUsedBox) watchLearnerInput();
  }

  offer(id: string, rawText: string, busy: boolean): WidgetEventOutcome {
    const text = rawText.replace(/\s+/g, " ").trim().slice(0, WIDGET_EVENT_LIMITS.chars);
    const refuse = (reason: string): WidgetEventOutcome => {
      console.warn("[WidgetEvent] not sent to the tutor", { id, reason });
      return { refused: reason };
    };
    if (!text) return refuse("empty");
    if (!this.userActed(id)) return refuse("no click or key press in this box just before it");
    if (busy) {
      this.waiting = { id, text };
      return { held: this.waiting };
    }
    if (this.now() - this.lastSentAt < WIDGET_EVENT_LIMITS.gapMs) return refuse("less than 5 s after the last one");
    return this.sent({ id, text });
  }

  /** The tutor is listening again: the event that waited during the turn, if any. */
  release(): WidgetEvent | null {
    const event = this.waiting;
    this.waiting = null;
    return event ? this.sent(event).send : null;
  }

  private sent(event: WidgetEvent) {
    this.lastSentAt = this.now();
    console.info("[WidgetEvent] sent to the tutor", { id: event.id, chars: event.text.length });
    return { send: event };
  }
}

/** The turn text the model gets; it says plainly that this came from the screen, not from speech. */
export const widgetEventPrompt = ({ id, text }: WidgetEvent) => `(Not spoken: the learner used box "${id}" on screen.) ${text}`;
