import { describe, expect, it, vi } from "vitest";
import { createStateStore } from "@json-render/core";
import { CONTROL_WAIT_FOR_BOX_MS, controlLiveWidget, noteWidgetReady, registerLiveWidget, waitForLiveWidgetsReady } from "@/lib/widgets/live-widgets";

describe("controlLiveWidget", () => {
  it("updates a ui box's state, sends a widget command, and warns when the box is not live", () => {
    const store = createStateStore({ highlight: -1 });
    const offUi = registerLiveWidget("stack", { store });
    expect(controlLiveWidget("stack", { set: { "/highlight": 2 } })).toBe(true);
    expect(store.get("/highlight")).toBe(2);
    const send = vi.fn();
    const offWidget = registerLiveWidget("sim", { send });
    controlLiveWidget("sim", { command: { name: "step", args: { times: 2 } } });
    expect(send).toHaveBeenCalledWith("step", { times: 2 });
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(controlLiveWidget("sim", { set: { "/x": 1 } })).toBe(false);
    expect(warn).toHaveBeenCalledTimes(1);
    offUi(); offWidget(); warn.mockRestore();
  });

  it("holds a control for a box drawn in the same turn, and runs it when the box registers", () => {
    const store = createStateStore({ step: 0 });
    expect(controlLiveWidget("fresh", { set: { "/step": 1 } })).toBe(true);
    expect(controlLiveWidget("fresh", { set: { "/step": 2 } })).toBe(true);
    const off = registerLiveWidget("fresh", { store });
    expect(store.get("/step")).toBe(2);
    off();
  });

  it("drops a held control with a warning when the box never appears", () => {
    vi.useFakeTimers();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      controlLiveWidget("never", { set: { "/x": 1 } });
      vi.advanceTimersByTime(CONTROL_WAIT_FOR_BOX_MS);
      expect(warn).toHaveBeenCalledWith("[WidgetControl] box never appeared; control dropped", expect.objectContaining({ id: "never" }));
      const store = createStateStore({ x: 0 });
      const off = registerLiveWidget("never", { store });
      expect(store.get("/x")).toBe(0);
      off();
    } finally { vi.useRealTimers(); warn.mockRestore(); }
  });
});

describe("waitForLiveWidgetsReady", () => {
  it("returns at once when no custom widget is loading, ui boxes included", async () => {
    const off = registerLiveWidget("ui-box", { store: createStateStore({}) });
    const offReady = registerLiveWidget("loaded", { send: vi.fn(), ready: true });
    let done = false;
    void waitForLiveWidgetsReady(1000).then(() => { done = true; });
    await Promise.resolve();
    expect(done).toBe(true);
    off(); offReady();
  });

  it("waits until every loading widget reports ready, so the measurement lists their commands", async () => {
    vi.useFakeTimers();
    const a = { send: vi.fn(), ready: false }, b = { send: vi.fn(), ready: false };
    const offA = registerLiveWidget("a", a), offB = registerLiveWidget("b", b);
    let done = false;
    void waitForLiveWidgetsReady(1500).then(() => { done = true; });
    a.ready = true; noteWidgetReady("a");
    await Promise.resolve();
    expect(done).toBe(false);
    b.ready = true; noteWidgetReady("b");
    await Promise.resolve();
    expect(done).toBe(true);
    offA(); offB(); vi.useRealTimers();
  });

  it("gives up after the timeout with a warning naming the widget still loading", async () => {
    vi.useFakeTimers();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const off = registerLiveWidget("stuck", { send: vi.fn() });
    let done = false;
    void waitForLiveWidgetsReady(1500).then(() => { done = true; });
    await vi.advanceTimersByTimeAsync(1499);
    expect(done).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(done).toBe(true);
    expect(warn).toHaveBeenCalledWith("[Widget] measured before every widget loaded", { loading: ["stuck"], timeoutMs: 1500 });
    off(); warn.mockRestore(); vi.useRealTimers();
  });
});
