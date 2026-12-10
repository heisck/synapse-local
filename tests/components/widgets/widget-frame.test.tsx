// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { act, render } from "@testing-library/react";
import { WIDGET_READY_TIMEOUT_MS, WidgetFrame, measureWidgetNeed } from "@/components/widgets/widget-frame";
import { describeLiveWidget, getLiveWidget, onWidgetReady } from "@/lib/widgets/live-widgets";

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
    // Loading until its page says ready: the measurement waits for that to list the widget's commands.
    expect(getLiveWidget("cmd")!.ready).toBeFalsy();
    await fromFrame(frame, { synapseWidget: 1, type: "ready" });
    expect(getLiveWidget("cmd")!.ready).toBe(true);
    const post = vi.spyOn(frame.contentWindow!, "postMessage");
    getLiveWidget("cmd")!.send!("highlight", { index: 2 });
    expect(post).toHaveBeenCalledWith({ synapseWidget: 1, type: "command", name: "highlight", args: { index: 2 } }, "*");
    unmount();
    expect(getLiveWidget("cmd")).toBeUndefined();
  });

  it("tells ready listeners (the build curtain) when its page reports ready, and only for its own iframe", async () => {
    const heard: string[] = [];
    const stop = onWidgetReady((id) => heard.push(id));
    const { container } = render(<WidgetFrame id="loads" html="" />);
    const frame = container.querySelector("iframe")!;
    await fromFrame(frame, { synapseWidget: 1, type: "ready" }, window);
    expect(heard).toEqual([]);
    await fromFrame(frame, { synapseWidget: 1, type: "ready" });
    expect(heard).toEqual(["loads"]);
    stop();
    await fromFrame(frame, { synapseWidget: 1, type: "ready" });
    expect(heard).toEqual(["loads"]);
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

  it("tells the board the box heights its content needs, from the natural height the page reports", async () => {
    const onNeed = vi.fn();
    const { container } = render(<section data-canvas-element="beats"><div data-canvas-body=""><WidgetFrame id="beats" html="<p>x</p>" onNeed={onNeed} /></div></section>);
    const box = container.querySelector<HTMLElement>("[data-canvas-element]")!;
    const body = container.querySelector<HTMLElement>("[data-canvas-body]")!;
    const frame = container.querySelector("iframe")!;
    // A 266 px box whose body and frame are 216 px: 50 px of title and padding.
    Object.defineProperty(box, "offsetHeight", { value: 266 });
    box.getBoundingClientRect = () => ({ height: 266 }) as DOMRect;
    body.getBoundingClientRect = () => ({ height: 216 }) as DOMRect;
    frame.getBoundingClientRect = () => ({ height: 216 }) as DOMRect;
    await fromFrame(frame, { synapseWidget: 1, type: "size", height: 216, width: 400, viewHeight: 216, viewWidth: 400, natural: 276 });
    expect(onNeed).toHaveBeenCalledWith("beats", { full: 320, least: 256 });
    // An older page without natural reports nothing.
    onNeed.mockClear();
    await fromFrame(frame, { synapseWidget: 1, type: "size", height: 216, width: 400, viewHeight: 216, viewWidth: 400 });
    expect(onNeed).not.toHaveBeenCalled();
  });

  it("rounds a widget's need down, so a page that fills its frame never claims more than its box and grows the row step by step", () => {
    const box = document.createElement("section");
    box.setAttribute("data-canvas-element", "fill");
    const frame = document.createElement("iframe");
    box.append(frame);
    Object.defineProperty(box, "offsetHeight", { value: 375 });
    // Mid-animation: rects are scaled by 0.9, sizes still come out in board px. A text-size zoom of 1.25 shows the
    // 260 px page in a 325 px frame.
    box.getBoundingClientRect = () => ({ height: 375 * 0.9 }) as DOMRect;
    frame.getBoundingClientRect = () => ({ height: 325 * 0.9 }) as DOMRect;
    const need = measureWidgetNeed(frame, 260, 260)!;
    expect(need.full).toBeLessThanOrEqual(375);
    expect(need).toEqual({ full: 368, least: 288 });
    expect(measureWidgetNeed(document.createElement("iframe"), 260, 260)).toBeNull();
  });

  it("counts the title and padding from the box's body, not a frame held taller than the body by its min height", () => {
    const box = document.createElement("section");
    box.setAttribute("data-canvas-element", "heart");
    const body = document.createElement("div");
    body.setAttribute("data-canvas-body", "");
    const frame = document.createElement("iframe");
    body.append(frame);
    box.append(body);
    // 2026-12-09, 1440x700: a 224 px box, 174 px body, 192 px frame (min height); the page is 276 px at scale 1.
    Object.defineProperty(box, "offsetHeight", { value: 224 });
    box.getBoundingClientRect = () => ({ height: 224 }) as DOMRect;
    body.getBoundingClientRect = () => ({ height: 174 }) as DOMRect;
    frame.getBoundingClientRect = () => ({ height: 192 }) as DOMRect;
    expect(measureWidgetNeed(frame, 276, 192)).toEqual({ full: 320, least: 256 });
    // A short page still needs the frame's min height (12rem) below the title.
    const holder = document.createElement("div");
    holder.style.minHeight = "192px";
    body.append(holder);
    holder.append(frame);
    expect(measureWidgetNeed(frame, 100, 192)).toEqual({ full: 256, least: 256 });
    expect(measureWidgetNeed(frame, 260, 0)).toBeNull();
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
