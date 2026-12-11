// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  DEFAULT_VOICE_SCREEN,
  keepVoiceScreenFor,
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

describe("voice-screen offer a quiz after each topic", () => {
  afterEach(() => window.localStorage.clear());

  it("is off by default, keeps a saved on, and ignores a stored value that is not true or false", () => {
    expect(readVoiceScreen().offerQuiz).toBe(false);
    saveVoiceScreen({ offerQuiz: true });
    expect(readVoiceScreen().offerQuiz).toBe(true);
    window.localStorage.setItem("synapse-local-voice-screen", JSON.stringify({ offerQuiz: "yes" }));
    expect(readVoiceScreen().offerQuiz).toBe(false);
  });

  it("does not carry over the old default-on quizAfterTopic saved with the other settings (decision 40)", () => {
    window.localStorage.setItem("synapse-local-voice-screen", JSON.stringify({ quizAfterTopic: true, showText: false }));
    expect(readVoiceScreen()).toMatchObject({ offerQuiz: false, showText: false });
  });

  it("keeps fast replies (two models) off by default and remembers it when turned on", () => {
    expect(readVoiceScreen().fastReplies).toBe(false);
    saveVoiceScreen({ fastReplies: true });
    expect(readVoiceScreen().fastReplies).toBe(true);
  });

  it("shows the slides by default, remembers the learner turning them off, and ignores a malformed saved value", () => {
    expect(readVoiceScreen().hideSlides).toBe(false);
    saveVoiceScreen({ hideSlides: true });
    expect(readVoiceScreen().hideSlides).toBe(true);
    window.localStorage.setItem("synapse-local-voice-screen", JSON.stringify({ hideSlides: "yes" }));
    expect(readVoiceScreen().hideSlides).toBe(false);
  });
});

describe("keepVoiceScreenFor", () => {
  it("loads a workstation's saved layout, saves later changes under its id, and stops after unsubscribe", () => {
    window.localStorage.setItem("synapse-local-voice-screen:ws-a", JSON.stringify({ layout: "visual-left", size: "large" }));
    const stop = keepVoiceScreenFor("ws-a");
    expect(readVoiceScreen()).toMatchObject({ layout: "visual-left", size: "large" });
    saveVoiceScreen({ showText: false });
    expect(JSON.parse(window.localStorage.getItem("synapse-local-voice-screen:ws-a")!)).toMatchObject({ layout: "visual-left", showText: false });
    stop();
    saveVoiceScreen({ size: "balanced" });
    expect(JSON.parse(window.localStorage.getItem("synapse-local-voice-screen:ws-a")!).size).toBe("large");
  });

  it("keeps the current layout for a workstation with none saved yet", () => {
    saveVoiceScreen({ layout: "text-top" });
    const stop = keepVoiceScreenFor("ws-new");
    expect(readVoiceScreen().layout).toBe("text-top");
    stop();
  });
});

describe("voice-screen slide width and mascot corner", () => {
  it("defaults to the layout's own width and the bottom-left corner, and clamps a saved width", () => {
    expect(DEFAULT_VOICE_SCREEN).toMatchObject({ visualWidth: null, mascotCorner: "bottom-left" });
    window.localStorage.setItem("synapse-local-voice-screen", JSON.stringify({ visualWidth: 140, mascotCorner: "top-right" }));
    expect(readVoiceScreen()).toMatchObject({ visualWidth: 90, mascotCorner: "top-right" });
    window.localStorage.setItem("synapse-local-voice-screen", JSON.stringify({ visualWidth: "content", mascotCorner: "nowhere" }));
    expect(readVoiceScreen()).toMatchObject({ visualWidth: "content", mascotCorner: "bottom-left" });
    window.localStorage.removeItem("synapse-local-voice-screen");
  });
});
