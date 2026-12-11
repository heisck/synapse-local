import { describe, expect, it } from "vitest";
import { labelSilenceCause, labelSilences } from "../../../model-tests/e2e/label-silence-causes.mjs";

// Shapes from the p5l (gpt-6-luna) voice log, 2026-12-11, in page ms.
describe("labelSilenceCause", () => {
  it("names a lesson-turn boundary and splits it into the wait before the request and the model's first words", () => {
    const events = [{ at: 10_250, kind: "turn", role: "voice" }];
    expect(labelSilenceCause({ from: 10_000, to: 13_100 }, events)).toEqual({ cause: "next turn", beforeRequestMs: 250, firstWordsMs: 2850 });
  });

  it("marks a turn boundary that waited for the builder to finish (p4l's 5.9 s gap)", () => {
    const events = [{ at: 11_000, kind: "log", text: "[Parts] builder done" }, { at: 11_200, kind: "turn", role: "voice" }];
    expect(labelSilenceCause({ from: 10_000, to: 15_900 }, events)).toMatchObject({ cause: "next turn", afterBuilder: true });
  });

  it("ignores the builder's own reply requests: they are never heard", () => {
    const events = [{ at: 10_100, kind: "turn", role: "builder" }];
    expect(labelSilenceCause({ from: 10_000, to: 13_000 }, events).cause).toBe("quiet mid-reply");
  });

  it("names a write-on answer that came too close to the end of the speech (p4l: 0.3 to 2 s before)", () => {
    const events = [{ at: 9_200, kind: "caughtUp" }];
    expect(labelSilenceCause({ from: 10_000, to: 14_000 }, events)).toEqual({ cause: "talk on late", answeredBeforeEndMs: 800 });
    const talkOn = [{ at: 9_500, kind: "log", text: "[Parts] the voice was running out of words; show_part told it to talk on" }];
    expect(labelSilenceCause({ from: 10_000, to: 13_000 }, talkOn)).toEqual({ cause: "talk on late", answeredBeforeEndMs: 500 });
  });

  it("says how much audio was left when the last chunk queued, and how long the voice ran dry (p7l)", () => {
    const events = [
      { at: 2_000, kind: "speech", aheadS: 6, dryS: 0, waitedS: 0 },
      { at: 9_900, kind: "speech", aheadS: 0.1, dryS: 1.24, waitedS: 0 },
      { at: 9_950, kind: "caughtUp" },
    ];
    expect(labelSilenceCause({ from: 10_000, to: 13_000 }, events)).toEqual({
      cause: "talk on late", answeredBeforeEndMs: 50, queuedAheadS: 0.1, voiceDryS: 1.24,
    });
  });

  it("does not blame a write-on answer from long before the silence", () => {
    expect(labelSilenceCause({ from: 30_000, to: 33_000 }, [{ at: 10_000, kind: "caughtUp" }]).cause).toBe("quiet mid-reply");
  });

  it("names a voice held for a part when the builder's board lands inside the silence", () => {
    const events = [{ at: 11_000, kind: "log", text: "[Parts] builder board applied" }];
    expect(labelSilenceCause({ from: 10_000, to: 13_000 }, events)).toEqual({ cause: "waiting for part" });
  });

  it("labels every silence and drops the raw clock times, keeping afterS and ms", () => {
    expect(labelSilences([{ afterS: 76.6, ms: 2685, from: 1, to: 2686 }], [])).toEqual([{ afterS: 76.6, ms: 2685, cause: "quiet mid-reply" }]);
    expect(labelSilences([], [])).toEqual([]);
  });
});
