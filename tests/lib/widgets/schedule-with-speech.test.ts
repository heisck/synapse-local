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
