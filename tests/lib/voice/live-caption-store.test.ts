import { describe, expect, it, vi } from "vitest";
import { createLiveCaptionStore } from "@/lib/voice/live-caption-store";

describe("createLiveCaptionStore", () => {
  it("starts empty with no word spoken", () => {
    expect(createLiveCaptionStore().get()).toEqual({ text: "", hearing: "", spokenWord: -1 });
  });

  it("tells listeners about a change and stays quiet when a value is set to what it already is", () => {
    const store = createLiveCaptionStore();
    const listener = vi.fn();
    const stop = store.subscribe(listener);
    store.setText("Hello");
    store.setText("Hello");
    store.setHearing("");
    expect(listener).toHaveBeenCalledTimes(1);
    stop();
    store.setText("Hello there");
    expect(listener).toHaveBeenCalledTimes(1);
    expect(store.get().text).toBe("Hello there");
  });

  it("never moves the spoken word back within a reply, and starts over on reset", () => {
    const store = createLiveCaptionStore();
    store.raiseSpokenWord(4);
    store.raiseSpokenWord(2);
    expect(store.get().spokenWord).toBe(4);
    store.resetSpokenWord();
    expect(store.get().spokenWord).toBe(-1);
  });
});
