// @vitest-environment jsdom
import { act, fireEvent, render, renderHook, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import {
  CONTROLS_AWAKE_MS,
  CONTROLS_REVEAL_ZONE_PX,
  ReadAlongText,
  VoiceControls,
  VoiceMascot,
  VoiceShell,
  VoiceStage,
  nearestCorner,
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

describe("VoiceStage slide width and mascot corner", () => {
  const stage = (prefs: Partial<typeof DEFAULT_VOICE_SCREEN>, onMascotCornerChange = vi.fn()) => render(
    <VoiceStage prefs={{ ...DEFAULT_VOICE_SCREEN, layout: "visual-left", ...prefs }} visual={<div>slide</div>} words={<p>words</p>}
      orb={<VoiceMascot state="listening" small />} controls={null} controlsVisible onMascotCornerChange={onMascotCornerChange} />,
  );

  it("sizes the slide box to a share of the width, or wraps it around the page", () => {
    const { rerender } = stage({ visualWidth: 40 });
    const slide = screen.getByLabelText("On screen");
    expect(slide.style.width).toBe("40%");
    expect(slide.getAttribute("data-visual-width")).toBe("40");
    rerender(<VoiceStage prefs={{ ...DEFAULT_VOICE_SCREEN, layout: "visual-left", visualWidth: "content" }} visual={<div>slide</div>}
      words={<p>words</p>} orb={<VoiceMascot state="listening" small />} controls={null} controlsVisible />);
    expect(screen.getByLabelText("On screen").className).toContain("w-fit");
    expect(screen.getByLabelText("On screen").style.width).toBe("");
  });

  it("puts the mascot head in the bottom-left corner by default and moves it with the arrow keys", () => {
    const onCorner = vi.fn();
    stage({}, onCorner);
    const head = screen.getByTestId("corner-mascot");
    expect(head.getAttribute("data-corner")).toBe("bottom-left");
    fireEvent.keyDown(head, { key: "ArrowUp" });
    expect(onCorner).toHaveBeenLastCalledWith("top-left");
    fireEvent.keyDown(head, { key: "ArrowRight" });
    expect(onCorner).toHaveBeenLastCalledWith("bottom-right");
    fireEvent.keyDown(head, { key: "ArrowLeft" });
    expect(onCorner).toHaveBeenCalledTimes(2); // already on the left
  });

  it("drops a dragged head in the nearest corner, and ignores a tap", () => {
    const onCorner = vi.fn();
    stage({}, onCorner);
    const head = screen.getByTestId("corner-mascot");
    head.parentElement!.getBoundingClientRect = () => ({ left: 0, top: 0, width: 1000, height: 800 }) as DOMRect;
    fireEvent.pointerDown(head, { pointerId: 1, button: 0, clientX: 30, clientY: 770 });
    fireEvent.pointerUp(head, { pointerId: 1, clientX: 32, clientY: 768 });
    expect(onCorner).not.toHaveBeenCalled();
    fireEvent.pointerDown(head, { pointerId: 2, button: 0, clientX: 30, clientY: 770 });
    fireEvent.pointerMove(head, { pointerId: 2, clientX: 900, clientY: 60 });
    fireEvent.pointerUp(head, { pointerId: 2, clientX: 900, clientY: 60 });
    expect(onCorner).toHaveBeenCalledWith("top-right");
  });

  it("finds the nearest corner of a box", () => {
    const box = { left: 100, top: 50, width: 400, height: 200 };
    expect(nearestCorner(box, 120, 60)).toBe("top-left");
    expect(nearestCorner(box, 480, 240)).toBe("bottom-right");
  });
});

describe("VoiceStage canvas mode and mascot navigation", () => {
  it("fills the screen with the boxes, floats the controls above them and keeps the mascot on top", () => {
    const { container } = render(
      <VoiceStage prefs={DEFAULT_VOICE_SCREEN} canvas visual={<div data-testid="board">boxes</div>} words={<p>words</p>}
        orb={<VoiceMascot state="listening" small />} controls={<button type="button">End</button>} controlsVisible={false} />,
    );
    expect(container.querySelector('[data-layout="canvas"]')).not.toBeNull();
    expect(screen.getByTestId("board")).toBeTruthy();
    // With reply text on, the words live inside the boxes (the reply box), not under them.
    expect(screen.queryByText("words")).toBeNull();
    const bar = screen.getByTestId("voice-controls").parentElement!;
    expect(bar.className).toContain("absolute");
    expect(bar.className).toContain("z-40");
    expect(screen.getByTestId("voice-controls").className).toContain("focus-within:opacity-100");
    expect(screen.getByTestId("corner-mascot").className).toContain("z-30");
  });

  it("opens the workstations when the corner mascot is tapped, clicked with Enter, or the big mascot is clicked", () => {
    const onMascotClick = vi.fn();
    const { rerender } = render(
      <VoiceStage prefs={DEFAULT_VOICE_SCREEN} visual={<div>slide</div>} words={<p>w</p>} orb={<VoiceMascot state="listening" small />}
        controls={null} controlsVisible onMascotClick={onMascotClick} />,
    );
    const head = screen.getByTestId("corner-mascot");
    expect(head.getAttribute("aria-label")).toContain("Open workstations.");
    fireEvent.pointerDown(head, { pointerId: 1, button: 0, clientX: 30, clientY: 770 });
    fireEvent.pointerUp(head, { pointerId: 1, clientX: 31, clientY: 770 });
    fireEvent.keyDown(head, { key: "Enter" });
    expect(onMascotClick).toHaveBeenCalledTimes(2);
    rerender(
      <VoiceStage prefs={DEFAULT_VOICE_SCREEN} visual={null} words={<p>w</p>} orb={<VoiceMascot state="listening" small={false} />}
        controls={null} controlsVisible onMascotClick={onMascotClick} />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Open workstations" }));
    expect(onMascotClick).toHaveBeenCalledTimes(3);
  });

  it("with boxes on screen, wakes the controls only for a pointer near the bottom edge or a key", () => {
    vi.useFakeTimers();
    try {
      const { result } = renderHook(() => useControlsAwake(false, true));
      act(() => vi.advanceTimersByTime(CONTROLS_AWAKE_MS));
      expect(result.current).toBe(false);
      act(() => { fireEvent.pointerMove(window, { clientY: 100 }); });
      expect(result.current).toBe(false);
      act(() => { fireEvent.pointerMove(window, { clientY: window.innerHeight - CONTROLS_REVEAL_ZONE_PX + 10 }); });
      expect(result.current).toBe(true);
      act(() => vi.advanceTimersByTime(CONTROLS_AWAKE_MS));
      act(() => { fireEvent.keyDown(window, { key: "Tab" }); });
      expect(result.current).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it("drops the header row entirely when the shell has no title, menu or close button", () => {
    const { container } = render(<VoiceShell label="Voice" closeLabel="Close" onClose={() => {}} showClose={false}><p>body</p></VoiceShell>);
    expect(screen.queryByRole("button", { name: "Close" })).toBeNull();
    expect(container.querySelector(".justify-between")).toBeNull();
  });
});
