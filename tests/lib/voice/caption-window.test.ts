import { describe, expect, it } from "vitest";
import { captionWindow, sentenceRanges } from "@/lib/voice/caption-window";

const words = (text: string) => text.split(/\s+/).filter(Boolean);
const shown = (all: string[], w: { start: number; end: number }) => all.slice(w.start, w.end).join(" ");

describe("captionWindow", () => {
  const reply = words("A compiler reads your code. It turns it into machine code. Then the computer runs it.");

  it("splits sentences at their end marks", () => {
    expect(sentenceRanges(reply)).toEqual([[0, 5], [5, 11], [11, 16]]);
  });

  it("shows the sentence being said with the one before it", () => {
    const w = captionWindow(reply, 7);
    expect(shown(reply, w)).toBe("A compiler reads your code. It turns it into machine code.");
    expect(w.sentenceStart).toBe(5);
  });

  it("does not move while the same sentence is said, so the eyes stay still", () => {
    expect(captionWindow(reply, 5)).toEqual(captionWindow(reply, 10));
  });

  it("shows the last sentences once the reply is said or when there is no timing", () => {
    expect(shown(reply, captionWindow(reply, null))).toBe("It turns it into machine code. Then the computer runs it.");
    expect(captionWindow(reply, reply.length)).toEqual(captionWindow(reply, null));
  });

  it("drops the sentence before when both would not fit", () => {
    const w = captionWindow(reply, 7, 8);
    expect(shown(reply, w)).toBe("It turns it into machine code.");
  });

  it("shows a very long sentence a fixed piece at a time", () => {
    const long = words("one two three four five six seven eight nine ten");
    expect(shown(long, captionWindow(long, 1, 4))).toBe("one two three four");
    expect(shown(long, captionWindow(long, 3, 4))).toBe("one two three four");
    expect(shown(long, captionWindow(long, 4, 4))).toBe("five six seven eight");
    expect(shown(long, captionWindow(long, 9, 4))).toBe("nine ten");
  });

  it("handles an empty reply and a reply with no end mark", () => {
    expect(captionWindow([], 0)).toEqual({ start: 0, end: 0, sentenceStart: 0 });
    const open = words("still talking about");
    expect(shown(open, captionWindow(open, 1))).toBe("still talking about");
  });
});
