// @vitest-environment jsdom
import { act, fireEvent, render, renderHook, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { usePushToTalk } from "@/hooks/use-push-to-talk";

describe("usePushToTalk", () => {
  it("handles spacebar hold/release, ignores inputs/menus/repeats, and cancels when disabled", () => {
    const onStart = vi.fn();
    const onEnd = vi.fn();
    const onCancel = vi.fn();

    const { result, rerender } = renderHook(
      ({ enabled }: { enabled: boolean }) => usePushToTalk({ enabled, onStart, onEnd, onCancel }),
      { initialProps: { enabled: true } },
    );

    // Space inside an <input> or [role="menu"] is ignored; key repeat does not double-start.
    const input = document.createElement("input");
    document.body.appendChild(input);
    fireEvent.keyDown(input, { code: "Space" });
    expect(onStart).not.toHaveBeenCalled();
    input.remove();

    act(() => {
      fireEvent.keyDown(window, { code: "Space", repeat: false });
      fireEvent.keyDown(window, { code: "Space", repeat: true });
    });
    expect(result.current.holding).toBe(true);
    expect(onStart).toHaveBeenCalledTimes(1);

    act(() => {
      fireEvent.keyUp(window, { code: "Space" });
    });
    expect(result.current.holding).toBe(false);
    expect(onEnd).toHaveBeenCalledTimes(1);

    act(() => {
      fireEvent.keyDown(window, { code: "Space" });
    });
    rerender({ enabled: false });
    expect(result.current.holding).toBe(false);
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  it("handles button pointer, Enter key with blur cancellation, and touch surface hold", () => {
    const onStart = vi.fn();
    const onEnd = vi.fn();
    const onCancel = vi.fn();

    function Harness() {
      const talk = usePushToTalk({ enabled: true, onStart, onEnd, onCancel });
      return (
        <div data-voice-surface="">
          <button type="button" data-voice-talk="" {...talk.handlers}>
            {talk.holding ? "Holding" : "Idle"}
          </button>
        </div>
      );
    }

    const { unmount } = render(<Harness />);
    const btn = screen.getByRole("button", { name: "Idle" });

    // Pointer hold -> release sends.
    fireEvent.pointerDown(btn, { button: 0, pointerId: 1 });
    expect(screen.getByRole("button", { name: "Holding" })).toBeTruthy();
    fireEvent.pointerUp(btn, { pointerId: 1 });
    expect(onEnd).toHaveBeenCalledTimes(1);

    // Enter hold -> blur cancels instead of wedging holding=true.
    fireEvent.keyDown(btn, { key: "Enter" });
    expect(screen.getByRole("button", { name: "Holding" })).toBeTruthy();
    fireEvent.blur(btn);
    expect(screen.getByRole("button", { name: "Idle" })).toBeTruthy();
    expect(onCancel).toHaveBeenCalledTimes(1);

    // Touch hold on [data-voice-surface] -> window blur cancels.
    const surface = btn.parentElement!;
    fireEvent.pointerDown(surface, { pointerType: "touch", pointerId: 7 });
    expect(screen.getByRole("button", { name: "Holding" })).toBeTruthy();
    fireEvent.blur(window);
    expect(onCancel).toHaveBeenCalledTimes(2);

    unmount();
  });

  it("talks while Space is held even when a clicked button still has focus, but leaves Space to a button reached with Tab", () => {
    const onStart = vi.fn();
    const onEnd = vi.fn();
    renderHook(() => usePushToTalk({ enabled: true, onStart, onEnd, onCancel: vi.fn() }));
    const close = document.createElement("button");
    close.textContent = "Close";
    document.body.appendChild(close);
    try {
      // Clicked with the mouse: Space is hold-to-talk, whatever the browser says about :focus-visible.
      fireEvent.pointerDown(close);
      close.focus();
      act(() => {
        fireEvent.keyDown(close, { code: "Space", key: " " });
        fireEvent.keyUp(close, { code: "Space", key: " " });
      });
      expect(onStart).toHaveBeenCalledTimes(1);
      expect(onEnd).toHaveBeenCalledTimes(1);

      // Reached with Tab: Space presses the button instead.
      fireEvent.keyDown(window, { key: "Tab", code: "Tab" });
      close.focus();
      act(() => {
        fireEvent.keyDown(close, { code: "Space", key: " " });
      });
      expect(onStart).toHaveBeenCalledTimes(1);
    } finally {
      close.remove();
    }
  });
});
