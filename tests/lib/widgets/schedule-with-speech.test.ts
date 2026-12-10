import { describe, expect, it, vi } from "vitest";
import { SpeechTimedControls } from "@/lib/widgets/schedule-with-speech";

describe("SpeechTimedControls", () => {
  it("runs a control called before any speech at once", () => {
    const controls = new SpeechTimedControls();
    const run = vi.fn();
    controls.hold(0, run, 0);
    expect(run).toHaveBeenCalledOnce();
  });

  it("waits until the chunk holding the words before the call has played", () => {
    const controls = new SpeechTimedControls();
    const run = vi.fn();
    controls.hold(40, run, 0);
    controls.chunkScheduled(25, 1.5, 0);
    expect(run).not.toHaveBeenCalled();
    controls.chunkScheduled(52, 3.2, 0.2);
    controls.tick(3.1);
    expect(run).not.toHaveBeenCalled();
    controls.tick(3.2);
    expect(run).toHaveBeenCalledOnce();
  });

  it("runs a control with a lead that many seconds before its chunk has played, so the model can write on while the voice ends", () => {
    const controls = new SpeechTimedControls();
    const run = vi.fn();
    controls.chunkScheduled(52, 10, 0);
    controls.hold(52, run, 1, undefined, 4);
    controls.tick(5.9);
    expect(run).not.toHaveBeenCalled();
    controls.tick(6);
    expect(run).toHaveBeenCalledOnce();
  });

  it("runs at once when the voice already said those words before the call arrived", () => {
    const controls = new SpeechTimedControls();
    controls.chunkScheduled(30, 2, 0);
    const run = vi.fn();
    controls.hold(30, run, 2.5);
    expect(run).toHaveBeenCalledOnce();
  });

  it("keeps calls in order: a later control never overtakes an earlier one", () => {
    const controls = new SpeechTimedControls();
    const order: string[] = [];
    controls.hold(80, () => order.push("second-sentence"), 0);
    controls.hold(10, () => order.push("first-sentence"), 0);
    controls.chunkScheduled(20, 1, 0);
    controls.tick(1);
    expect(order).toEqual([]);
    controls.chunkScheduled(90, 2, 1);
    controls.tick(2);
    expect(order).toEqual(["second-sentence", "first-sentence"]);
  });

  it("after the voice is lost, runs what is held and every later control at once instead of at the end of the turn", () => {
    const controls = new SpeechTimedControls();
    const early = vi.fn(), late = vi.fn();
    controls.hold(40, early, 0);
    controls.voiceLost();
    expect(early).toHaveBeenCalledTimes(1);
    controls.hold(120, late, 0);
    expect(late).toHaveBeenCalledTimes(1);
    expect(controls.pending).toBe(0);
  });

  it("runs everything still held when the turn ends or the voice fails, and survives a throwing control", () => {
    const controls = new SpeechTimedControls();
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const run = vi.fn();
    controls.hold(50, () => { throw new Error("gone"); }, 0);
    controls.hold(60, run, 0);
    expect(controls.pending).toBe(2);
    controls.flush();
    expect(run).toHaveBeenCalledOnce();
    expect(error).toHaveBeenCalledWith("[WidgetControl] control failed", expect.any(Error));
    expect(controls.pending).toBe(0);
    error.mockRestore();
  });
});

describe("SpeechTimedControls spacing cues with no words between them", () => {
  it("runs cues to one box at the same speech point at least 2.5 s apart", () => {
    const controls = new SpeechTimedControls();
    const order: number[] = [];
    controls.chunkScheduled(40, 2, 0);
    [2, 3, 4].forEach((n) => controls.hold(40, () => order.push(n), 0, "pipeline"));
    controls.tick(2);
    expect(order).toEqual([2]);
    controls.tick(4.4);
    expect(order).toEqual([2]);
    controls.tick(4.5);
    expect(order).toEqual([2, 3]);
    controls.tick(7);
    expect(order).toEqual([2, 3, 4]);
  });

  it("does not delay cues with words between them, or cues to different boxes", () => {
    const controls = new SpeechTimedControls();
    const order: string[] = [];
    controls.chunkScheduled(40, 1, 0);
    controls.chunkScheduled(80, 1.5, 0);
    controls.hold(40, () => order.push("a1"), 0, "a");
    controls.hold(40, () => order.push("b1"), 0, "b");
    controls.hold(80, () => order.push("a2"), 0, "a");
    controls.tick(1.5);
    expect(order).toEqual(["a1", "b1", "a2"]);
  });

  it("drain keeps the spacing after the voice ends, then flushes what is left", async () => {
    vi.useFakeTimers();
    try {
      const controls = new SpeechTimedControls();
      let clock = 0;
      const order: number[] = [];
      controls.chunkScheduled(10, 0, 0);
      [1, 2, 3].forEach((n) => controls.hold(10, () => order.push(n), 0, "w"));
      const drained = controls.drain(() => clock, 4000, 100);
      expect(order).toEqual([1]);
      clock = 2.5;
      await vi.advanceTimersByTimeAsync(100);
      expect(order).toEqual([1, 2]);
      await vi.advanceTimersByTimeAsync(4000);
      await drained;
      expect(order).toEqual([1, 2, 3]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("drain stops waiting and flushes as soon as the turn is interrupted, so an old turn's cues never land in the new one (review)", async () => {
    vi.useFakeTimers();
    try {
      const controls = new SpeechTimedControls();
      const order: number[] = [];
      let stale = false;
      controls.chunkScheduled(10, 0, 0);
      [1, 2, 3].forEach((n) => controls.hold(10, () => order.push(n), 0, "w"));
      const drained = controls.drain(() => 0, 4000, 100, () => stale);
      expect(order).toEqual([1]);
      stale = true;
      await vi.advanceTimersByTimeAsync(100);
      await drained;
      expect(order).toEqual([1, 2, 3]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("drain flushes at once what no spoken chunk will ever reach, instead of waiting out its limit (review)", async () => {
    vi.useFakeTimers();
    try {
      const controls = new SpeechTimedControls();
      const run = vi.fn();
      controls.chunkScheduled(10, 0, 0);
      controls.hold(40, run, 0);
      const drained = controls.drain(() => 0, 4000, 100);
      await vi.advanceTimersByTimeAsync(0);
      await drained;
      expect(run).toHaveBeenCalledOnce();
    } finally {
      vi.useRealTimers();
    }
  });
});
