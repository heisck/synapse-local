// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  DEFAULT_VOICE_SCREEN,
  readVoiceScreen,
  saveVoiceScreen,
  subscribeVoiceScreen,
} from "@/lib/voice/voice-screen";

describe("voice-screen prefs", () => {
  afterEach(() => {
    window.localStorage.clear();
    vi.restoreAllMocks();
  });

  it("returns defaults when unset or malformed and notifies subscribers on save", () => {
    expect(readVoiceScreen()).toEqual(DEFAULT_VOICE_SCREEN);

    const listener = vi.fn();
    const unsubscribe = subscribeVoiceScreen(listener);
    saveVoiceScreen({ layout: "visual-left", showText: false });
    expect(listener).toHaveBeenCalledTimes(1);
    expect(readVoiceScreen()).toEqual({
      ...DEFAULT_VOICE_SCREEN,
      layout: "visual-left",
      showText: false,
    });

    window.localStorage.setItem("synapse-local-voice-screen", "{bad json");
    expect(readVoiceScreen()).toEqual(DEFAULT_VOICE_SCREEN);
    unsubscribe();
  });
});
