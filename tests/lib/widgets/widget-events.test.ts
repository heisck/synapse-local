// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { learnerJustUsedBox, WIDGET_EVENT_LIMITS, WidgetEventGate, widgetEventPrompt } from "@/lib/widgets/widget-events";

describe("WidgetEventGate", () => {
  let now = 0;
  let acted = true;
  const gate = () => new WidgetEventGate(() => now, () => acted);
  beforeEach(() => {
    now = 100_000;
    acted = true;
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.spyOn(console, "info").mockImplementation(() => {});
  });

  it("sends a clicked event right away, trimmed and capped", () => {
    const outcome = gate().offer("quiz", `  I finished\n the quiz ${"x".repeat(400)}`, false);
    expect("send" in outcome && outcome.send.text).toMatch(/^I finished the quiz x+$/);
    expect("send" in outcome && outcome.send.text.length).toBe(WIDGET_EVENT_LIMITS.chars);
  });

  it("refuses an event with no click before it, so a widget can't talk to the tutor on its own", () => {
    acted = false;
    expect(gate().offer("sim", "auto message", false)).toEqual({ refused: "no click or key press in this box just before it" });
  });

  it("refuses empty text and a second event within 5 s", () => {
    const g = gate();
    expect(g.offer("sim", "   ", false)).toEqual({ refused: "empty" });
    expect("send" in g.offer("sim", "one", false)).toBe(true);
    now += WIDGET_EVENT_LIMITS.gapMs - 1;
    expect(g.offer("sim", "two", false)).toEqual({ refused: "less than 5 s after the last one" });
    now += 1;
    expect("send" in g.offer("sim", "three", false)).toBe(true);
  });

  it("holds the latest event during a turn and gives it back when the tutor listens again", () => {
    const g = gate();
    expect(g.offer("quiz", "first try", true)).toEqual({ held: { id: "quiz", text: "first try" } });
    g.offer("quiz", "finished", true);
    expect(g.release()).toEqual({ id: "quiz", text: "finished" });
    expect(g.release()).toBeNull();
  });

  it("tells the model the turn came from the screen", () => {
    expect(widgetEventPrompt({ id: "quiz", text: "2 of 3 right" })).toBe('(Not spoken: the learner used box "quiz" on screen.) 2 of 3 right');
  });
});

describe("learnerJustUsedBox", () => {
  // Trusted clicks can't be made in jsdom (dispatched events are untrusted); the real-browser check is
  // model-tests/e2e/canvases/learner-events.json, where a widget's own timer message is refused.
  it("is false for a missing box, an untrusted click inside it, and a focused iframe without a user gesture", () => {
    document.body.innerHTML = '<div data-canvas-element="sim"><button>Go</button><iframe></iframe></div>';
    new WidgetEventGate();
    expect(learnerJustUsedBox("ghost")).toBe(false);
    document.querySelector("button")!.dispatchEvent(new Event("pointerdown", { bubbles: true }));
    expect(learnerJustUsedBox("sim")).toBe(false);
    document.querySelector("iframe")!.focus();
    expect(learnerJustUsedBox("sim")).toBe(false);
  });
});
