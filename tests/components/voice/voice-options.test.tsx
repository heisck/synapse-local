// @vitest-environment jsdom
import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { VoiceOptions, prefsForReplyStyle, replyStyleOf } from "@/components/voice/voice-options";
import { DEFAULT_VOICE_SCREEN, type VoiceScreenPrefs } from "@/lib/voice/voice-screen";

function setup(prefs: Partial<VoiceScreenPrefs> = {}, hasDocument = true) {
  const handlers = { onToggleSlides: vi.fn(), onToggleHandsFree: vi.fn(), onChange: vi.fn() };
  render(<VoiceOptions prefs={{ ...DEFAULT_VOICE_SCREEN, ...prefs }} handsFree={false} hasDocument={hasDocument} {...handlers} />);
  return handlers;
}

describe("replyStyleOf / prefsForReplyStyle", () => {
  it("reads one reply style from the two saved settings; talk while building wins as it does in a turn", () => {
    expect(replyStyleOf({ fastReplies: false, partsMode: false })).toBe("one-model");
    expect(replyStyleOf({ fastReplies: true, partsMode: false })).toBe("fast-replies");
    expect(replyStyleOf({ fastReplies: false, partsMode: true })).toBe("talk-while-building");
    expect(replyStyleOf({ fastReplies: true, partsMode: true })).toBe("talk-while-building");
  });
  it("never turns both settings on", () => {
    expect(prefsForReplyStyle("one-model")).toEqual({ fastReplies: false, partsMode: false });
    expect(prefsForReplyStyle("fast-replies")).toEqual({ fastReplies: true, partsMode: false });
    expect(prefsForReplyStyle("talk-while-building")).toEqual({ fastReplies: false, partsMode: true });
  });
});

describe("VoiceOptions", () => {
  it("starts at Gentle and lets the learner slow down or restore the original delivery", () => {
    const h = setup();
    expect(screen.getByRole("menuitemradio", { name: "Gentle" }).getAttribute("aria-checked")).toBe("true");
    fireEvent.click(screen.getByRole("menuitemradio", { name: "Slow" }));
    expect(h.onChange).toHaveBeenCalledWith({ pace: "slow" });
    fireEvent.click(screen.getByRole("menuitemradio", { name: "Original" }));
    expect(h.onChange).toHaveBeenCalledWith({ pace: "original" });
  });

  it("groups the options under Screen, Conversation and How replies are made", () => {
    setup();
    expect(within(screen.getByRole("group", { name: "Screen" })).getAllByRole("menuitemcheckbox").map((b) => b.textContent))
      .toEqual(["SlidesShow the document beside the boxes", "Show reply textLive spoken caption", "Follow spoken wordsHighlight each word as it is said", "Auto-hide controlsFade the buttons when idle"]);
    expect(within(screen.getByRole("group", { name: "Conversation" })).getAllByRole("menuitemcheckbox")).toHaveLength(2);
    expect(within(screen.getByRole("group", { name: "How replies are made" })).getAllByRole("menuitemradio").map((b) => b.textContent))
      .toEqual(["One model", "Fast replies", "Talk & build"]);
  });

  it("shows each setting as a switch, not a check mark, and flips it", () => {
    const h = setup({ showText: true, followWords: false });
    const text = screen.getByRole("menuitemcheckbox", { name: /Show reply text/ });
    expect(text.getAttribute("aria-checked")).toBe("true");
    expect(text.querySelector("[data-switch]")?.getAttribute("data-switch")).toBe("on");
    expect(screen.getByRole("menuitemcheckbox", { name: /Follow spoken words/ }).querySelector("[data-switch]")?.getAttribute("data-switch")).toBe("off");
    fireEvent.click(text);
    expect(h.onChange).toHaveBeenCalledWith({ showText: false });
  });

  it("leaves out Slides with no document open", () => {
    setup({}, false);
    expect(screen.queryByTestId("slides-toggle")).toBeNull();
  });

  it("picks one reply style and explains the chosen one", () => {
    const h = setup({ fastReplies: true });
    expect(screen.getByRole("menuitemradio", { name: "Fast replies" }).getAttribute("aria-checked")).toBe("true");
    expect(screen.getByTestId("reply-style-explained").textContent).toMatch(/small, quick model answers aloud at once/);
    fireEvent.click(screen.getByRole("menuitemradio", { name: "Talk & build" }));
    expect(h.onChange).toHaveBeenCalledWith({ fastReplies: false, partsMode: true });
    h.onChange.mockClear();
    fireEvent.click(screen.getByRole("menuitemradio", { name: "Fast replies" }));
    expect(h.onChange).not.toHaveBeenCalled();
  });
});
