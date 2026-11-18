"use client";

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
} from "react";

/** One held gesture owns one recording. Losing the gesture cancels; an intentional release sends. */
export function usePushToTalk({
  enabled,
  onStart,
  onEnd,
  onCancel,
}: {
  enabled: boolean;
  onStart: () => void;
  onEnd: () => void;
  onCancel: () => void;
}) {
  const [holding, setHolding] = useState(false);
  const held = useRef(false);
  const callbacks = useRef({ enabled, onStart, onEnd, onCancel });
  useLayoutEffect(() => {
    callbacks.current = { enabled, onStart, onEnd, onCancel };
  });

  const begin = useCallback(() => {
    if (held.current || !callbacks.current.enabled) return;
    held.current = true;
    setHolding(true);
    callbacks.current.onStart();
  }, []);

  const finish = useCallback((send: boolean) => {
    if (!held.current) return;
    held.current = false;
    setHolding(false);
    if (send) callbacks.current.onEnd();
    else callbacks.current.onCancel();
  }, []);

  useEffect(() => {
    let focusFromPointer = false;
    const pointerFocus = () => {
      focusFromPointer = true;
    };
    const keyboardFocus = (event: KeyboardEvent) => {
      if (event.key === "Tab") focusFromPointer = false;
    };
    window.addEventListener("pointerdown", pointerFocus, true);
    window.addEventListener("keydown", keyboardFocus, true);
    const down = (event: KeyboardEvent) => {
      if (event.code !== "Space" || event.altKey || event.ctrlKey || event.metaKey) return;
      const target = event.target instanceof Element ? event.target : null;
      if (
        target?.closest(
          'input,textarea,select,[contenteditable="true"],[role="menu"],[role="menuitem"],[role="menuitemcheckbox"],[role="menuitemradio"]',
        )
      ) {
        return;
      }
      // A button reached with Tab keeps Space for itself; one that only holds focus after a click does not.
      // Tracked by hand: Chrome reports :focus-visible as soon as a key is pressed, even after a click.
      if (!focusFromPointer && target?.closest("button:not([data-voice-talk])")) return;
      if (!callbacks.current.enabled) return;
      event.preventDefault();
      if (!event.repeat) begin();
    };
    const up = (event: KeyboardEvent) => {
      if (event.code === "Space" && held.current) {
        event.preventDefault();
        finish(true);
      }
    };
    const cancel = () => finish(false);

    let touchId: number | null = null;
    const touchDown = (event: PointerEvent) => {
      if (event.pointerType !== "touch" || touchId !== null || !callbacks.current.enabled) return;
      const target = event.target instanceof Element ? event.target : null;
      if (!target?.closest("[data-voice-surface]") || target.closest('input,textarea,select,a,video,button,[role="menu"]')) {
        return;
      }
      touchId = event.pointerId;
      begin();
    };
    const touchEnd = (send: boolean) => (event: PointerEvent) => {
      if (event.pointerId !== touchId) return;
      touchId = null;
      finish(send);
    };
    const touchUp = touchEnd(true);
    const touchCancel = touchEnd(false);

    window.addEventListener("keydown", down);
    window.addEventListener("keyup", up);
    window.addEventListener("blur", cancel);
    window.addEventListener("pointerdown", touchDown);
    window.addEventListener("pointerup", touchUp);
    window.addEventListener("pointercancel", touchCancel);
    return () => {
      window.removeEventListener("pointerdown", pointerFocus, true);
      window.removeEventListener("keydown", keyboardFocus, true);
      window.removeEventListener("keydown", down);
      window.removeEventListener("keyup", up);
      window.removeEventListener("blur", cancel);
      window.removeEventListener("pointerdown", touchDown);
      window.removeEventListener("pointerup", touchUp);
      window.removeEventListener("pointercancel", touchCancel);
      if (held.current) callbacks.current.onCancel();
      held.current = false;
    };
  }, [begin, finish]);

  useEffect(() => {
    if (!enabled) finish(false);
  }, [enabled, finish]);

  return {
    holding,
    cancel: () => finish(false),
    handlers: {
      onPointerDown: (event: ReactPointerEvent<HTMLButtonElement>) => {
        if (event.button !== 0) return;
        event.preventDefault();
        event.currentTarget.setPointerCapture?.(event.pointerId);
        begin();
      },
      onPointerUp: (event: ReactPointerEvent<HTMLButtonElement>) => {
        event.preventDefault();
        finish(true);
      },
      onPointerCancel: () => finish(false),
      onLostPointerCapture: () => finish(false),
      onKeyDown: (event: ReactKeyboardEvent<HTMLButtonElement>) => {
        if (event.key === "Enter") {
          event.preventDefault();
          if (!event.repeat) begin();
        }
      },
      onKeyUp: (event: ReactKeyboardEvent<HTMLButtonElement>) => {
        if (event.key === "Enter") {
          event.preventDefault();
          finish(true);
        }
      },
      onBlur: () => finish(false),
    },
  };
}
