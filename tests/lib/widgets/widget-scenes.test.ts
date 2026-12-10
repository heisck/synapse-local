// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { buildWidgetDocument, moveScriptsOutOfSvg } from "@/lib/widgets/build-widget-document";

/** Runs the widget runtime against this test's DOM, with the parent page and its listeners stubbed. */
function startRuntime(body: string) {
  document.body.innerHTML = body;
  delete document.body.dataset.synapseScene;
  const runtime = buildWidgetDocument("<p>hi</p>").match(/\(\(\) => \{\n {2}const up = parent;[\s\S]*?\n\}\)\(\);/)![0];
  const listeners = new Map<string, (event: unknown) => void>();
  const posted: Array<{ type: string; message?: string; names?: string[] }> = [];
  const parentWindow = { postMessage: (message: { type: string }) => posted.push(message) };
  const fakeWindow: Record<string, unknown> = {};
  new Function("addEventListener", "parent", "window", "document", runtime)(
    (name: string, fn: (event: unknown) => void) => listeners.set(name, fn), parentWindow, fakeWindow, document);
  const synapse = fakeWindow.synapse as { on: (name: string, fn: (args: unknown) => void) => void };
  const command = (name: string, args?: unknown) => listeners.get("message")!({ source: parentWindow, data: { synapseWidget: 1, type: "command", name, args } });
  return { listeners, posted, synapse, command, load: () => { try { listeners.get("load")!({}); } catch { /* ResizeObserver is missing in jsdom */ } } };
}

const shown = () => Array.from(document.querySelectorAll("[data-scene]")).filter((el) => !el.classList.contains("synapse-scene-off")).map((el) => el.id);

describe("built-in widget scenes", () => {
  const PARTS = '<div id="a" data-scene="1"></div><div id="b" data-scene="2"></div><div id="c" data-scene="2+"></div><div id="d" data-scene="3"></div>';

  it("shows scene 1 when the page loads and lists scene as a command", () => {
    const { load, posted } = startRuntime(PARTS);
    load();
    expect(shown()).toEqual(["a"]);
    expect(document.body.dataset.synapseScene).toBe("1");
    expect(posted.find((m) => m.type === "commands")?.names).toEqual(["scene"]);
  });

  it("switches scenes with no script of the widget's own, and keeps a 2+ part on from scene 2", () => {
    const { load, command, posted } = startRuntime(PARTS);
    load();
    command("scene", { n: 2 });
    expect(shown()).toEqual(["b", "c"]);
    command("scene", { n: 3 });
    expect(shown()).toEqual(["c", "d"]);
    expect(document.getElementById("d")!.classList.contains("on")).toBe(true);
    expect(document.body.classList.contains("synapse-scene-off")).toBe(false);
    expect(document.body.hasAttribute("data-scene")).toBe(false);
    expect(posted.filter((m) => m.type === "error")).toEqual([]);
  });

  it("still runs the widget's own scene handler after the built-in switch", () => {
    const { load, command, synapse } = startRuntime(PARTS);
    load();
    const seen: unknown[] = [];
    synapse.on("scene", (args) => seen.push({ args, shownThen: shown() }));
    command("scene", { n: 2 });
    expect(seen).toEqual([{ args: { n: 2 }, shownThen: ["b", "c"] }]);
  });

  it("reports a scene command to a page with no scene parts and no handler, saying how to mark scenes", () => {
    const { command, posted } = startRuntime("<p>no scenes</p>");
    command("scene", { n: 2 });
    const error = posted.find((m) => m.type === "error")?.message ?? "";
    expect(error).toContain('No handler for command "scene"');
    expect(error).toContain('data-scene="1"');
  });

  it("ignores a malformed data-scene value and treats a missing n as scene 1", () => {
    const { command } = startRuntime('<div id="x" data-scene="two"></div><div id="a" data-scene="1"></div>');
    command("scene", {});
    expect(shown()).toEqual(["x", "a"]);
  });

  it("stops animations in parts that are off, so a part plays only while it is shown", () => {
    const doc = buildWidgetDocument("<p>hi</p>");
    expect(doc).toContain(".synapse-scene-off,.synapse-scene-off *{animation:none!important}");
    expect(doc).toContain(".scenes>[data-scene]{grid-area:1/1}");
  });
});

describe("moveScriptsOutOfSvg", () => {
  it("moves a script written inside an svg to just after it (2026-12-09 compiler pipeline)", () => {
    const html = `<svg viewBox="0 0 10 10"><g id="strip"></g><script>document.getElementById('strip').innerHTML='<rect id="b'+1+'"/>';synapse.on('scene',f)</script></svg><p>after</p>`;
    expect(moveScriptsOutOfSvg(html)).toBe(`<svg viewBox="0 0 10 10"><g id="strip"></g></svg><script>document.getElementById('strip').innerHTML='<rect id="b'+1+'"/>';synapse.on('scene',f)</script><p>after</p>`);
  });

  it("leaves scripts outside an svg, and an svg with none, exactly as written", () => {
    const html = "<script>var a = '<svg></svg>';</script><svg><circle r=2 /></svg><script>go()</script>";
    expect(moveScriptsOutOfSvg(html)).toBe(html);
  });

  it("moves every script of several svgs, and is applied when the page is built", () => {
    const html = "<svg><script>one()</script></svg><svg><script>two()</script><rect/></svg>";
    expect(moveScriptsOutOfSvg(html)).toBe("<svg></svg><script>one()</script><svg><rect/></svg><script>two()</script>");
    expect(buildWidgetDocument(html)).toContain("<svg></svg><script>one()</script>");
  });
});
