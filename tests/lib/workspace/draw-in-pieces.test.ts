// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { buildWidgetDocument } from "@/lib/widgets/build-widget-document";
import { drawInPieces } from "@/lib/workspace/draw-in-pieces";

/** jsdom has no layout or Web Animations: each piece gets a place and a recording animate(). */
function lay(el: Element, top: number, left: number, size = 20) {
  el.getBoundingClientRect = () => ({ top, left, width: size, height: size, right: left + size, bottom: top + size, x: left, y: top, toJSON: () => ({}) });
}
const animated: Array<{ id: string; delay: number }> = [];
function record(...els: Element[]) {
  els.forEach((el) => {
    (el as HTMLElement).animate = ((_frames: Keyframe[], options: KeyframeAnimationOptions) => {
      animated.push({ id: el.id, delay: Number(options.delay) });
      return {} as Animation;
    }) as HTMLElement["animate"];
  });
}

describe("drawInPieces (phase 8 decision 11)", () => {
  afterEach(() => {
    animated.length = 0;
    document.body.innerHTML = "";
    vi.unstubAllGlobals();
  });

  it("draws the pieces in reading order, rows from the top then left to right, each later than the last", () => {
    document.body.innerHTML = '<div id="box"><div id="wrap"><p id="c"></p><p id="b"></p><p id="a"></p><script id="s"></script></div></div>';
    const [a, b, c, s] = ["a", "b", "c", "s"].map((id) => document.getElementById(id)!);
    lay(a, 0, 0); lay(b, 3, 100); lay(c, 60, 0); lay(s, 0, 0);
    record(a, b, c, s);
    expect(drawInPieces(document.getElementById("box")!, 100)).toBe(3);
    expect(animated.map((each) => each.id)).toEqual(["a", "b", "c"]);
    expect(animated[0].delay).toBe(100);
    expect(animated[1].delay).toBeGreaterThan(animated[0].delay);
    expect(animated[2].delay).toBeLessThanOrEqual(100 + 480);
  });

  it("skips pieces that draw nothing and falls back to the box itself when none do", () => {
    document.body.innerHTML = '<div id="box"><span id="x"></span><span id="y"></span></div>';
    const box = document.getElementById("box")!;
    record(box);
    expect(drawInPieces(box)).toBe(1);
    expect(animated.map((each) => each.id)).toEqual(["box"]);
  });

  it("shows everything at once under reduced motion", () => {
    vi.stubGlobal("matchMedia", (query: string) => ({ matches: query.includes("reduce") }));
    document.body.innerHTML = '<div id="box"><p id="a"></p><p id="b"></p></div>';
    const [a, b] = ["a", "b"].map((id) => document.getElementById(id)!);
    lay(a, 0, 0); lay(b, 40, 0); record(a, b);
    expect(drawInPieces(document.getElementById("box")!)).toBe(0);
    expect(animated).toEqual([]);
  });

  it("runs inside a widget's frame on the reveal command, without being reported as a missing handler", () => {
    document.body.innerHTML = '<h2 id="a"></h2><div id="b"></div>';
    const [a, b] = ["a", "b"].map((id) => document.getElementById(id)!);
    lay(a, 0, 0); lay(b, 40, 0); record(a, b);
    const runtime = buildWidgetDocument("<p>hi</p>").match(/\(\(\) => \{\n {2}const up = parent;[\s\S]*?\n\}\)\(\);/)![0];
    const listeners = new Map<string, (event: unknown) => void>();
    const posted: Array<{ type: string }> = [];
    const parentWindow = { postMessage: (message: { type: string }) => posted.push(message) };
    new Function("addEventListener", "parent", "window", "document", runtime)((name: string, fn: (event: unknown) => void) => listeners.set(name, fn), parentWindow, {}, document);
    listeners.get("message")!({ source: parentWindow, data: { synapseWidget: 1, type: "command", name: "synapse:reveal", args: {} } });
    expect(animated.map((each) => each.id)).toEqual(["a", "b"]);
    expect(posted.filter((message) => message.type === "error")).toEqual([]);
  });
});
