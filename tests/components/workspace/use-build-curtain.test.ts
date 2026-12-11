// @vitest-environment jsdom
import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CURTAIN_DELAY_MS, CURTAIN_RETRY_LINGER_MS, CURTAIN_SETTLE_MAX_MS, useBuildCurtain, widgetsToWaitFor } from "@/components/workspace/use-build-curtain";
import { noteWidgetReady } from "@/lib/widgets/live-widgets";
import type { CanvasState } from "@/lib/workspace/canvas-state";

const cell = { column: 1, row: 1, columnSpan: 1, rowSpan: 1 };
const widget = (id: string, content: string, hidden = false) => ({ id, kind: "widget", title: "", content, cell, ...(hidden ? { hidden } : {}) });
const text = (id: string) => ({ id, kind: "text", title: "", content: id, cell });
const canvasOf = (...elements: unknown[]) => ({ grid: { columns: 2, rows: 1 }, elements }) as CanvasState;

describe("widgetsToWaitFor", () => {
  it("lists visible widgets that are new, changed or shown again, and skips unchanged, hidden and non-widget boxes", () => {
    const before = canvasOf(widget("same", "<p>a</p>"), widget("changed", "<p>old</p>"), widget("back", "<p>b</p>", true), text("t"));
    const after = canvasOf(widget("same", "<p>a</p>"), widget("changed", "<p>new</p>"), widget("back", "<p>b</p>"), widget("fresh", "<p>f</p>"), widget("off", "<p>o</p>", true), text("t2"));
    expect(widgetsToWaitFor(before, after)).toEqual(["changed", "back", "fresh"]);
  });

  it("returns nothing for an empty canvas", () => {
    expect(widgetsToWaitFor(canvasOf(), canvasOf())).toEqual([]);
  });
});

describe("useBuildCurtain", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());
  const board = canvasOf(text("old"));

  it("does not raise the curtain for a call that lands before the delay", () => {
    const { result } = renderHook(() => useBuildCurtain());
    act(() => result.current.composing(true));
    act(() => { vi.advanceTimersByTime(CURTAIN_DELAY_MS - 50); });
    act(() => result.current.landed(board, canvasOf(text("old"), text("new"))));
    act(() => { vi.advanceTimersByTime(CURTAIN_DELAY_MS); });
    expect(result.current.up).toBe(false);
  });

  it("lifts the curtain only when every new widget reports ready", () => {
    const info = vi.spyOn(console, "info").mockImplementation(() => {});
    const { result } = renderHook(() => useBuildCurtain());
    act(() => result.current.composing(true));
    act(() => { vi.advanceTimersByTime(CURTAIN_DELAY_MS); });
    expect(result.current.up).toBe(true);
    act(() => result.current.landed(board, canvasOf(widget("a", "<p>a</p>"), widget("b", "<p>b</p>"))));
    act(() => result.current.composing(false));
    act(() => noteWidgetReady("a"));
    act(() => noteWidgetReady("unrelated"));
    expect(result.current.up).toBe(true);
    act(() => noteWidgetReady("b"));
    expect(result.current.up).toBe(false);
    info.mockRestore();
  });

  it("shows the board after the settle limit when a widget never reports ready, with a warning", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const info = vi.spyOn(console, "info").mockImplementation(() => {});
    const { result } = renderHook(() => useBuildCurtain());
    act(() => result.current.landed(canvasOf(), canvasOf(widget("slow", "<p>s</p>"))));
    expect(result.current.up).toBe(true);
    act(() => { vi.advanceTimersByTime(CURTAIN_SETTLE_MAX_MS - 1); });
    expect(result.current.up).toBe(true);
    act(() => { vi.advanceTimersByTime(1); });
    expect(result.current.up).toBe(false);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("[BuildCurtain]"), expect.objectContaining({ widgets: ["slow"] }));
    warn.mockRestore();
    info.mockRestore();
  });

  it("keeps the curtain up when the next call starts while the last one's widgets load", () => {
    const info = vi.spyOn(console, "info").mockImplementation(() => {});
    const { result } = renderHook(() => useBuildCurtain());
    act(() => result.current.landed(canvasOf(), canvasOf(widget("a", "<p>a</p>"))));
    act(() => result.current.composing(true));
    act(() => noteWidgetReady("a"));
    expect(result.current.up).toBe(true);
    act(() => result.current.composing(false));
    expect(result.current.up).toBe(true);
    act(() => { vi.advanceTimersByTime(CURTAIN_RETRY_LINGER_MS); });
    expect(result.current.up).toBe(false);
    info.mockRestore();
  });

  it("lowers the curtain a moment after a call ends without landing", () => {
    const { result } = renderHook(() => useBuildCurtain());
    act(() => result.current.composing(true));
    act(() => { vi.advanceTimersByTime(CURTAIN_DELAY_MS); });
    act(() => result.current.composing(false));
    expect(result.current.up).toBe(true);
    act(() => { vi.advanceTimersByTime(CURTAIN_RETRY_LINGER_MS); });
    expect(result.current.up).toBe(false);
  });

  it("keeps the curtain up through a refused call that is sent again at once", () => {
    const { result } = renderHook(() => useBuildCurtain());
    act(() => result.current.composing(true));
    act(() => { vi.advanceTimersByTime(CURTAIN_DELAY_MS); });
    act(() => result.current.composing(false));
    act(() => { vi.advanceTimersByTime(CURTAIN_RETRY_LINGER_MS - 100); });
    act(() => result.current.composing(true));
    act(() => { vi.advanceTimersByTime(CURTAIN_RETRY_LINGER_MS); });
    expect(result.current.up).toBe(true);
    act(() => result.current.landed(board, canvasOf(text("old"), text("new"))));
    expect(result.current.up).toBe(false);
  });
});
