// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { act, render } from "@testing-library/react";
import { WIDGET_READY_TIMEOUT_MS, WidgetFrame } from "@/components/widgets/widget-frame";
import { describeLiveWidget, getLiveWidget } from "@/lib/widgets/live-widgets";

const fromFrame = (frame: HTMLIFrameElement, data: unknown, source: Window | null = frame.contentWindow) =>
  act(() => { window.dispatchEvent(new MessageEvent("message", { data, source })); });

describe("WidgetFrame", () => {
  it("runs the HTML in a sandbox without same-origin access", () => {
    const { container } = render(<WidgetFrame id="demo" html="<p>hi</p>" />);
    const frame = container.querySelector("iframe")!;
    expect(frame.getAttribute("sandbox")).toBe("allow-scripts allow-forms");
    expect(frame.getAttribute("srcdoc")).toContain("<p>hi</p>");
  });

  it("shows script errors, registers commands and forwards sends from its own iframe", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const onSend = vi.fn();
    const { container } = render(<WidgetFrame id="sim" html="<p>x</p>" onSend={onSend} />);
    const frame = container.querySelector("iframe")!;
    await fromFrame(frame, { synapseWidget: 1, type: "error", message: "boom is not defined (line 3)" });
    expect(container.querySelector("[data-widget-error]")?.getAttribute("data-widget-error")).toBe("script error: boom is not defined (line 3)");
    await fromFrame(frame, { synapseWidget: 1, type: "commands", names: ["highlight"] });
    expect(describeLiveWidget("sim")).toEqual({ commands: ["highlight"] });
    await fromFrame(frame, { synapseWidget: 1, type: "send", text: "I pressed pop" });
    expect(onSend).toHaveBeenCalledWith("sim", "I pressed pop");
    vi.restoreAllMocks();
  });

  it("keeps the latest broken values the page reported for the measurement, and clears them when it reports none", async () => {
    const { container } = render(<WidgetFrame id="sum" html="<p>x</p>" />);
    const frame = container.querySelector("iframe")!;
    const marker = () => container.querySelector<HTMLElement>("[data-widget-frame]")!.dataset.widgetBroken;
    expect(marker()).toBeUndefined();
    await fromFrame(frame, { synapseWidget: 1, type: "broken", values: ['NaN in "Total: NaN"'] });
    expect(JSON.parse(marker()!)).toEqual(['NaN in "Total: NaN"']);
    await fromFrame(frame, { synapseWidget: 1, type: "broken", values: [] });
    expect(marker()).toBeUndefined();
  });

  it("judges overflow by the visible size the widget read with its content, not the frame's size when the message lands", async () => {
    const { container } = render(<WidgetFrame id="sort" html="<p>x</p>" />);
    const frame = container.querySelector("iframe")!;
    const flagged = () => container.querySelector<HTMLElement>("[data-widget-frame]")!.dataset.widgetOverflow;
    // The frame has already shrunk to 623 px when a reading taken at 659 px arrives: the widget fit then.
    Object.defineProperty(frame, "clientHeight", { configurable: true, value: 623 });
    await fromFrame(frame, { synapseWidget: 1, type: "size", height: 659, width: 400, viewHeight: 659, viewWidth: 400 });
    expect(flagged()).toBeUndefined();
    await fromFrame(frame, { synapseWidget: 1, type: "size", height: 700, width: 400, viewHeight: 623, viewWidth: 400 });
    expect(flagged()).toBe("true");
    await fromFrame(frame, { synapseWidget: 1, type: "size", height: 623, width: 400, viewHeight: 623, viewWidth: 400 });
    expect(flagged()).toBeUndefined();
  });

  it("ignores the same messages from any other window", async () => {
    const onSend = vi.fn();
    const { container } = render(<WidgetFrame id="other" html="" onSend={onSend} />);
    const frame = container.querySelector("iframe")!;
    await fromFrame(frame, { synapseWidget: 1, type: "send", text: "spoofed" }, window);
    await fromFrame(frame, { synapseWidget: 1, type: "error", message: "spoofed" }, null);
    expect(onSend).not.toHaveBeenCalled();
    expect(container.querySelector("[data-widget-error]")).toBeNull();
  });

  it("sends commands into its iframe and unregisters when removed", async () => {
    const { container, unmount } = render(<WidgetFrame id="cmd" html="" />);
    const frame = container.querySelector("iframe")!;
    await fromFrame(frame, { synapseWidget: 1, type: "ready" });
    const post = vi.spyOn(frame.contentWindow!, "postMessage");
    getLiveWidget("cmd")!.send!("highlight", { index: 2 });
    expect(post).toHaveBeenCalledWith({ synapseWidget: 1, type: "command", name: "highlight", args: { index: 2 } }, "*");
    unmount();
    expect(getLiveWidget("cmd")).toBeUndefined();
  });

  it("holds commands sent before the widget is ready, and runs them in order once it is", async () => {
    const { container } = render(<WidgetFrame id="early" html="" />);
    const frame = container.querySelector("iframe")!;
    const post = vi.spyOn(frame.contentWindow!, "postMessage");
    getLiveWidget("early")!.send!("a", 1);
    getLiveWidget("early")!.send!("b", 2);
    expect(post).not.toHaveBeenCalled();
    await fromFrame(frame, { synapseWidget: 1, type: "ready" });
    expect(post.mock.calls.map(([message]) => (message as { name: string }).name)).toEqual(["a", "b"]);
  });

  it("reports held commands as an error when the widget never becomes ready", () => {
    vi.useFakeTimers();
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const { container } = render(<WidgetFrame id="stuck" html="" />);
      getLiveWidget("stuck")!.send!("go", null);
      act(() => { vi.advanceTimersByTime(WIDGET_READY_TIMEOUT_MS); });
      expect(container.querySelector("[data-widget-error]")?.getAttribute("data-widget-error")).toContain("did not finish loading");
      expect(error).toHaveBeenCalled();
    } finally { vi.useRealTimers(); vi.restoreAllMocks(); }
  });

  it("resets a widget that navigates away, ignores the old frame, and stops it after a second escape", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const onSend = vi.fn();
    const { container } = render(<WidgetFrame id="nav" html="<p>x</p>" onSend={onSend} />);
    const first = container.querySelector("iframe")!;
    const oldWindow = first.contentWindow;
    await fromFrame(first, { synapseWidget: 1, type: "leaving" });
    const second = container.querySelector("iframe")!;
    expect(second).not.toBe(first);
    expect(container.querySelector("[data-widget-error]")?.getAttribute("data-widget-error")).toContain("tried to open another page, so it was reset");
    // The page it escaped to may still post as the old window: nothing it says is trusted.
    await fromFrame(second, { synapseWidget: 1, type: "send", text: "from the escaped page" }, oldWindow);
    expect(onSend).not.toHaveBeenCalled();
    // A second load of the same frame (navigation without the runtime's warning) also counts as leaving.
    act(() => { second.dispatchEvent(new Event("load")); second.dispatchEvent(new Event("load")); });
    expect(container.querySelector("iframe")).toBeNull();
    expect(getLiveWidget("nav")).toBeUndefined();
    expect([...container.querySelectorAll("[data-widget-error]")].map((n) => n.getAttribute("data-widget-error")).join(" ")).toContain("so it was stopped");
    expect(warn).toHaveBeenCalledWith("[Widget] custom widget tried to leave its page", expect.anything());
    warn.mockRestore();
  });
});
