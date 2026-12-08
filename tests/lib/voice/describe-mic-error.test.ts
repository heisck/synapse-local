import { describe, expect, it } from "vitest";
import { describeMicError } from "@/lib/voice/describe-mic-error";

const domError = (name: string, message = "raw") => new DOMException(message, name);

describe("describeMicError", () => {
  it("turns a blocked microphone into what to do about it", () => {
    expect(describeMicError(domError("NotAllowedError", "Permission denied"))).toMatch(/blocked\. Allow it/);
  });

  it("says plainly when there is no microphone, a busy one, or a browser that can't record", () => {
    expect(describeMicError(domError("NotFoundError"))).toMatch(/No microphone was found/);
    expect(describeMicError(domError("NotReadableError"))).toMatch(/busy or unavailable/);
    expect(describeMicError(domError("NotSupportedError", "Not supported"))).toMatch(/can't record from a microphone/);
  });

  it("keeps the message of any other error, and has a sentence for a thrown non-error", () => {
    expect(describeMicError(new Error("VAD model failed to load"))).toBe("VAD model failed to load");
    expect(describeMicError("weird")).toMatch(/failed to start/);
  });
});
