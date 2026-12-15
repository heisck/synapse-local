// @vitest-environment jsdom
import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { VoiceOptions } from "@/components/voice/voice-options";
import { DEFAULT_VOICE_SCREEN, type VoiceScreenPrefs } from "@/lib/voice/voice-screen";

function setup(prefs: Partial<VoiceScreenPrefs> = {}, hasDocument = true) {
  const handlers = { onToggleSlides: vi.fn(), onToggleHandsFree: vi.fn(), onChange: vi.fn() };
  render(<VoiceOptions prefs={{ ...DEFAULT_VOICE_SCREEN, ...prefs }} handsFree={false} hasDocument={hasDocument} {...handlers} />);
  return handlers;
}

describe("VoiceOptions", () => {
  it("starts at Gentle and lets the learner slow down or restore the original delivery", () => {
    const h = setup();
    expect(screen.getByRole("menuitemradio", { name: "Gentle" }).getAttribute("aria-checked")).toBe("true");
    fireEvent.click(screen.getByRole("menuitemradio", { name: "Slow" }));
    expect(h.onChange).toHaveBeenCalledWith({ pace: "slow" });
    fireEvent.click(screen.getByRole("menuitemradio", { name: "Original" }));
    expect(h.onChange).toHaveBeenCalledWith({ pace: "original" });
  });

  it("groups the options under Screen and Conversation", () => {
    setup();
    expect(within(screen.getByRole("group", { name: "Screen" })).getAllByRole("menuitemcheckbox").map((b) => b.textContent))
      .toEqual(["SlidesShow the document beside the boxes", "Show reply textLive spoken caption", "Follow spoken wordsHighlight each word as it is said", "Auto-hide controlsFade the buttons when idle"]);
    expect(within(screen.getByRole("group", { name: "Conversation" })).getAllByRole("menuitemcheckbox")).toHaveLength(2);
    expect(screen.queryByTestId("reply-style")).toBeNull();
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
});
