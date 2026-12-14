import { afterEach, describe, expect, it, vi } from "vitest";
import { transcribeWhileSpeaking } from "@/lib/voice/transcribe-while-speaking";

/** 100 samples per "second", so a step of 500 ms is 50 samples and frames stay tiny. */
const RATE = 100;
const frameOf = (samples: number, value = 0.1) => new Float32Array(samples).fill(value);

function pending() {
  const calls: { audio: Float32Array; signal: AbortSignal; resolve: (text: string) => void; reject: (error: unknown) => void }[] = [];
  const transcribe = vi.fn(
    (audio: Float32Array, signal: AbortSignal) =>
      new Promise<string>((resolve, reject) => {
        calls.push({ audio, signal, resolve, reject });
      }),
  );
  return { calls, transcribe };
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

afterEach(() => vi.restoreAllMocks());

describe("transcribeWhileSpeaking", () => {
  it("sends nothing until a step of new speech has come in", () => {
    const { transcribe } = pending();
    const live = transcribeWhileSpeaking({ transcribe, onText: vi.fn(), stepMs: 500, sampleRate: RATE });
    live.start();
    live.frame(frameOf(30));
    expect(transcribe).not.toHaveBeenCalled();
    live.frame(frameOf(20));
    expect(transcribe).toHaveBeenCalledTimes(1);
    expect(transcribe.mock.calls[0][0]).toHaveLength(50);
  });

  it("keeps one request out at a time and sends the newer speech once it answers", async () => {
    const { calls, transcribe } = pending();
    const onText = vi.fn();
    const live = transcribeWhileSpeaking({ transcribe, onText, stepMs: 500, sampleRate: RATE });
    live.start();
    live.frame(frameOf(50));
    live.frame(frameOf(50));
    live.frame(frameOf(50));
    expect(transcribe).toHaveBeenCalledTimes(1);

    calls[0].resolve("hello");
    await settle();
    expect(onText).toHaveBeenCalledWith("hello");
    expect(transcribe).toHaveBeenCalledTimes(2);
    expect(calls[1].audio).toHaveLength(150);
  });

  it("drops an answer that arrives after the speech stopped, and aborts its request", async () => {
    const { calls, transcribe } = pending();
    const onText = vi.fn();
    const live = transcribeWhileSpeaking({ transcribe, onText, stepMs: 500, sampleRate: RATE });
    live.start();
    live.frame(frameOf(50));
    live.stop();
    expect(calls[0].signal.aborted).toBe(true);
    expect(live.active).toBe(false);
    calls[0].resolve("late words");
    await settle();
    expect(onText).not.toHaveBeenCalled();
  });

  it("drops the last utterance's answer once a new one starts", async () => {
    const { calls, transcribe } = pending();
    const onText = vi.fn();
    const live = transcribeWhileSpeaking({ transcribe, onText, stepMs: 500, sampleRate: RATE });
    live.start();
    live.frame(frameOf(50));
    live.start();
    calls[0].resolve("old words");
    await settle();
    expect(onText).not.toHaveBeenCalled();
    live.frame(frameOf(50));
    expect(transcribe).toHaveBeenCalledTimes(2);
    expect(calls[1].audio).toHaveLength(50);
  });

  it("warns once and stops sending when the recogniser fails", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const transcribe = vi.fn(async () => {
      throw new Error("helper down");
    });
    const live = transcribeWhileSpeaking({ transcribe, onText: vi.fn(), stepMs: 500, sampleRate: RATE });
    live.start();
    live.frame(frameOf(50));
    await settle();
    live.frame(frameOf(100));
    await settle();
    expect(transcribe).toHaveBeenCalledTimes(1);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0][0])).toContain("[LiveTranscript]");

    live.start();
    live.frame(frameOf(50));
    expect(transcribe).toHaveBeenCalledTimes(2);
  });

  it("stops keeping audio once the recogniser fails, so a long failed stretch does not pile up", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const transcribe = vi.fn(async () => {
      throw new Error("helper down");
    });
    const live = transcribeWhileSpeaking({ transcribe, onText: vi.fn(), stepMs: 500, sampleRate: RATE });
    live.start();
    live.frame(frameOf(50));
    await settle();

    const later = frameOf(50);
    const copy = vi.spyOn(later, "slice");
    live.frame(later);
    expect(copy).not.toHaveBeenCalled();
  });

  it("closes a long stretch at its latest pause, keeps its words, and then reads only what came after", async () => {
    const { calls, transcribe } = pending();
    const onText = vi.fn();
    const live = transcribeWhileSpeaking({ transcribe, onText, stepMs: 500, segmentSeconds: 2, maxSeconds: 4, sampleRate: RATE });
    live.start();
    live.frame(frameOf(50, 0));
    // 200 more samples while the first preview is out; the learner pauses in the last frame.
    for (let i = 1; i <= 3; i += 1) live.frame(frameOf(50, i));
    live.frame(frameOf(50, 4), true);
    calls[0].resolve("one");
    await settle();
    expect(onText).toHaveBeenLastCalledWith("one");
    expect(calls[1].audio).toHaveLength(250);

    live.frame(frameOf(50, 5));
    calls[1].resolve("one two");
    await settle();
    // Closing a stretch shows nothing new by itself: the last preview stays until the next answers.
    expect(onText).toHaveBeenCalledTimes(1);
    expect(calls[2].audio).toHaveLength(50);
    expect(calls[2].audio[0]).toBe(5);
    calls[2].resolve("three");
    await settle();
    expect(onText).toHaveBeenLastCalledWith("one two three");
  });

  it("closes a stretch only at a pause past its start, or where it is once it is too long", async () => {
    const { calls, transcribe } = pending();
    const live = transcribeWhileSpeaking({ transcribe, onText: vi.fn(), stepMs: 500, segmentSeconds: 2, maxSeconds: 3, sampleRate: RATE });
    live.start();
    live.frame(frameOf(50));
    live.frame(frameOf(50), true); // a pause 1 s in: too early to close at
    live.frame(frameOf(150));
    calls[0].resolve("a");
    await settle();
    expect(calls[1].audio).toHaveLength(250); // a preview of the open stretch

    live.frame(frameOf(100)); // 3.5 s with no later pause
    calls[1].resolve("a b");
    await settle();
    expect(calls[2].audio).toHaveLength(350); // closed where it is
    live.frame(frameOf(50, 9));
    calls[2].resolve("a b c");
    await settle();
    expect(calls[3].audio).toHaveLength(50);
    expect(calls[3].audio[0]).toBe(9);
  });

  it("clears the words shown when the speech is discarded", async () => {
    const { calls, transcribe } = pending();
    const onText = vi.fn();
    const live = transcribeWhileSpeaking({ transcribe, onText, stepMs: 500, sampleRate: RATE });
    live.start();
    live.frame(frameOf(50));
    live.discard();
    expect(calls[0].signal.aborted).toBe(true);
    expect(live.active).toBe(false);
    expect(onText).toHaveBeenLastCalledWith("");
    calls[0].resolve("echo");
    await settle();
    expect(onText).toHaveBeenCalledTimes(1);
  });

  it("ignores frames before start, empty frames, and empty answers", async () => {
    const { calls, transcribe } = pending();
    const onText = vi.fn();
    const live = transcribeWhileSpeaking({ transcribe, onText, stepMs: 500, sampleRate: RATE });
    live.frame(frameOf(100));
    expect(transcribe).not.toHaveBeenCalled();
    live.start();
    live.frame(new Float32Array(0));
    expect(transcribe).not.toHaveBeenCalled();
    live.frame(frameOf(50));
    calls[0].resolve("");
    await settle();
    expect(onText).not.toHaveBeenCalled();
  });
});
