// @vitest-environment jsdom
import { act, fireEvent, render, renderHook, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import {
  CONTROLS_AWAKE_MS,
  ReadAlongText,
  VoiceControls,
  VoiceMascot,
  VoiceShell,
  VoiceStage,
  useControlsAwake,
} from "@/components/voice/voice-stage";
import { DEFAULT_VOICE_SCREEN } from "@/lib/voice/voice-screen";

describe("VoiceStage", () => {
  it("switches between centered mascot and visual layout with compact mascot", () => {
    const { container, rerender } = render(
      <VoiceStage
        prefs={DEFAULT_VOICE_SCREEN}
        visual={null}
        words={<p>Caption</p>}
        orb={<VoiceMascot state="listening" small={false} />}
        controls={<button type="button">End</button>}
        controlsVisible
      />,
    );
    expect(container.querySelector('[data-layout="none"]')).not.toBeNull();
    expect(screen.getByTestId("voice-mascot").getAttribute("data-compact")).toBe("false");

    rerender(
      <VoiceStage
        prefs={{ ...DEFAULT_VOICE_SCREEN, showText: false }}
        visual={<pre>const x = 1;</pre>}
        words={<p>Caption</p>}
        orb={<VoiceMascot state="speaking" small />}
        controls={<button type="button">End</button>}
        controlsVisible
      />,
    );
    expect(container.querySelector('[data-layout="visual-only"]')).not.toBeNull();
    expect(screen.getByLabelText("On screen").textContent).toContain("const x = 1;");
    expect(screen.getByTestId("voice-mascot").getAttribute("data-compact")).toBe("true");
  });

  it("highlights the spoken word and fades prior words in ReadAlongText", () => {
    const { container } = render(
      <ReadAlongText text="One two three" words={["One", "two", "three"]} current={1} />,
    );
    expect(container.querySelector('[data-word="0"]')?.getAttribute("data-state")).toBe("said");
    expect(container.querySelector('[data-word="1"]')?.getAttribute("data-state")).toBe("saying");
    expect(container.querySelector('[data-word="2"]')?.getAttribute("data-state")).toBe("ahead");
  });

  it("traps focus inside VoiceShell and wires VoiceControls buttons", () => {
    const onClose = vi.fn();
    const onToggleMute = vi.fn();
    const onEnd = vi.fn();
    render(
      <VoiceShell label="Voice conversation mode" closeLabel="Close voice mode" onClose={onClose}>
        <VoiceControls
          muted={false}
          handsFree={false}
          holding={false}
          talkHandlers={{}}
          onToggleMute={onToggleMute}
          onEnd={onEnd}
        />
      </VoiceShell>,
    );

    const talkBtn = screen.getByRole("button", { name: "Hold to talk" });
    const closeBtn = screen.getByRole("button", { name: "Close voice mode" });
    const endBtn = screen.getByRole("button", { name: "End" });
    expect(document.activeElement).toBe(talkBtn);

    endBtn.focus();
    fireEvent.keyDown(endBtn, { key: "Tab" });
    expect(document.activeElement).toBe(closeBtn);

    fireEvent.keyDown(closeBtn, { key: "Tab", shiftKey: true });
    expect(document.activeElement).toBe(endBtn);

    fireEvent.click(screen.getByRole("button", { name: "Mute microphone" }));
    expect(onToggleMute).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: "End" }));
    expect(onEnd).toHaveBeenCalledTimes(1);
    fireEvent.click(closeBtn);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("reclaims focusin from outside VoiceShell, restores opener focus on unmount, and auto-hides controls when idle", () => {
    const outside = document.createElement("button");
    outside.textContent = "Opener";
    document.body.appendChild(outside);
    outside.focus();

    const { unmount } = render(
      <VoiceShell label="Voice modal" closeLabel="Close" onClose={vi.fn()}>
        <button type="button" data-voice-talk="">
          Talk
        </button>
      </VoiceShell>,
    );

    const talk = screen.getByRole("button", { name: "Talk" });
    expect(document.activeElement).toBe(talk);

    // Focus escaping behind the modal is reclaimed.
    fireEvent.focusIn(outside);
    expect(document.activeElement).toBe(talk);

    unmount();
    expect(document.activeElement).toBe(outside);
    outside.remove();

    vi.useFakeTimers();
    try {
      const { result } = renderHook(() => useControlsAwake(false));
      expect(result.current).toBe(true);
      act(() => {
        vi.advanceTimersByTime(CONTROLS_AWAKE_MS);
      });
      expect(result.current).toBe(false);
      act(() => {
        fireEvent.keyDown(window, { key: "a" });
      });
      expect(result.current).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });
});
