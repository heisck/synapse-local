import { describe, expect, it } from "vitest";
import {
  addVoicedSpans,
  readAlongOf,
  spokenWordIndex,
  voicedSecondsUntil,
  type VoicedSpans,
} from "@/lib/voice/read-along";

describe("read-along", () => {
  it("maps pieces to word indices and resolves spokenWordIndex proportionally", () => {
    const along = readAlongOf(["Hello world.", "How are you?"]);
    expect(along.words).toEqual(["Hello", "world.", "How", "are", "you?"]);
    expect(along.pieceStart).toEqual([0, 2]);

    expect(spokenWordIndex(along, -1, 0, 1)).toBe(-1);
    expect(spokenWordIndex(along, 0, 0.0, 1.0)).toBe(0);
    expect(spokenWordIndex(along, 0, 0.8, 1.0)).toBe(1);
    expect(spokenWordIndex(along, 1, 0.5, 1.0)).toBe(3);
    expect(spokenWordIndex(along, 1, 2.0, 1.0)).toBe(4);
  });

  it("handles un-marked multi-piece spans via `through` and empty inputs", () => {
    expect(spokenWordIndex(readAlongOf([]), 0, 0, 1)).toBe(-1);
    const along = readAlongOf(["One two.", "Three four."]);
    expect(spokenWordIndex(along, 0, 0.9, 1.0, undefined, 1)).toBe(3);
  });

  it("records voiced spans above noise floor and accumulates voicedSecondsUntil", () => {
    const sampleRate = 1000; // 20 ms frame = 20 samples
    const samples = new Float32Array(60);
    samples.fill(0.001, 0, 20); // silence
    samples.fill(0.1, 20, 60); // 40 ms speech

    const spans: VoicedSpans = [];
    addVoicedSpans(spans, samples, sampleRate, 1.0);
    expect(spans).toEqual([[1.02, 1.06]]);
    expect(voicedSecondsUntil(spans, 1.01)).toBe(0);
    expect(voicedSecondsUntil(spans, 1.04)).toBeCloseTo(0.02, 5);
    expect(voicedSecondsUntil(spans, 2.0)).toBeCloseTo(0.04, 5);
  });
});
