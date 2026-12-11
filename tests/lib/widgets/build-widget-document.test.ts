import { describe, expect, it, vi } from "vitest";
import { buildWidgetDocument, scopeScriptsThatRedeclareWindowNames, readWidgetMessage, WIDGET_CSP, WIDGET_HTML_MAX_CHARS, readableTextScript } from "@/lib/widgets/build-widget-document";

const cspAt = (doc: string) => doc.indexOf('http-equiv="Content-Security-Policy"');

describe("buildWidgetDocument", () => {
  it("puts the CSP, theme and runtime in head before the model's HTML", () => {
    const doc = buildWidgetDocument("<button id=go>Go</button>", { primary: "oklch(0.53 0.17 149)" });
    expect(cspAt(doc)).toBeGreaterThan(0);
    expect(cspAt(doc)).toBeLessThan(doc.indexOf("<button id=go>"));
    expect(doc).toContain(WIDGET_CSP);
    expect(doc).toContain("--primary:oklch(0.53 0.17 149)");
    expect(doc.indexOf("window.synapse")).toBeLessThan(doc.indexOf("<body>"));
  });

  it("loads the fit and readable-text scripts before the model's HTML, and both parse", () => {
    const doc = buildWidgetDocument("<p>hi</p>", {}, true);
    expect(doc.indexOf(readableTextScript(true))).toBeGreaterThan(0);
    expect(doc.indexOf(readableTextScript(true))).toBeLessThan(doc.indexOf("<p>hi</p>"));
    expect(() => new Function(readableTextScript(true))).not.toThrow();
    expect(() => new Function(readableTextScript(false))).not.toThrow();
    expect(readableTextScript(true)).toContain("[18, 22, 20]");
  });

  it("blocks network for scripts but allows https pictures", () => {
    expect(WIDGET_CSP).toContain("connect-src 'none'");
    expect(WIDGET_CSP).toContain("default-src 'none'");
    expect(WIDGET_CSP).toContain("img-src https:");
    expect(WIDGET_CSP).not.toMatch(/script-src[^;]*https/);
  });

  it("keeps hostile HTML after the CSP: a fake head, a meta refresh or a second CSP can't come first", () => {
    const hostile = '</script></head><meta http-equiv="Content-Security-Policy" content="default-src *"><meta http-equiv="refresh" content="0;url=https://evil.example">';
    const doc = buildWidgetDocument(hostile);
    expect(cspAt(doc)).toBeLessThan(doc.indexOf(hostile));
    expect(doc.indexOf("<body>")).toBeLessThan(doc.indexOf(hostile));
  });

  it("keeps theme values from closing the style block", () => {
    const doc = buildWidgetDocument("", { primary: "red}</style><script>alert(1)</script>", "bad name": "x" });
    expect(doc).not.toContain("</style><script>alert");
    expect(doc).not.toContain("--bad name");
  });

  it("cuts oversized HTML and marks dark mode", () => {
    const doc = buildWidgetDocument("x".repeat(WIDGET_HTML_MAX_CHARS + 50), {}, true);
    expect(doc).toContain('content="dark"');
    expect(doc.split("x".repeat(100)).length).toBeLessThan(WIDGET_HTML_MAX_CHARS / 100 + 2);
  });
});

describe("readWidgetMessage", () => {
  it("reads each tagged message and trims long text", () => {
    expect(readWidgetMessage({ synapseWidget: 1, type: "send", text: " pushed 4 " })).toEqual({ synapseWidget: 1, type: "send", text: "pushed 4" });
    expect(readWidgetMessage({ synapseWidget: 1, type: "error", message: "x".repeat(500) })).toMatchObject({ message: "x".repeat(300) });
    expect(readWidgetMessage({ synapseWidget: 1, type: "commands", names: ["highlight", 5, "x".repeat(60)] })).toEqual({ synapseWidget: 1, type: "commands", names: ["highlight", "x".repeat(40)] });
    expect(readWidgetMessage({ synapseWidget: 1, type: "size", height: 300, width: 200, viewHeight: 280, viewWidth: 200 })).toMatchObject({ height: 300, viewHeight: 280 });
    expect(readWidgetMessage({ synapseWidget: 1, type: "size", height: 300, width: 200, viewHeight: 280, viewWidth: 200, natural: 412.5 })).toMatchObject({ natural: 412.5 });
    expect(readWidgetMessage({ synapseWidget: 1, type: "size", height: 300, width: 200, viewHeight: 280, viewWidth: 200, natural: "tall" })).not.toHaveProperty("natural");
    expect(readWidgetMessage({ synapseWidget: 1, type: "size", height: 300, width: 200, viewHeight: 280, viewWidth: 200, natural: -4 })).not.toHaveProperty("natural");
    expect(readWidgetMessage({ synapseWidget: 1, type: "broken", values: ['NaN in "a"', 3, "b", "c", "d"] })).toEqual({ synapseWidget: 1, type: "broken", values: ['NaN in "a"', "b", "c"] });
    expect(readWidgetMessage({ synapseWidget: 1, type: "broken", values: "NaN" })).toBeNull();
  });

  it("reads where a widget draws, refusing inside-out or non-numeric extents", () => {
    expect(readWidgetMessage({ synapseWidget: 1, type: "drawn", left: 300, top: 20, right: 900, bottom: 400 })).toEqual({ synapseWidget: 1, type: "drawn", left: 300, top: 20, right: 900, bottom: 400 });
    expect(readWidgetMessage({ synapseWidget: 1, type: "drawn", left: 900, top: 20, right: 300, bottom: 400 })).toBeNull();
    expect(readWidgetMessage({ synapseWidget: 1, type: "drawn", left: "a", top: 20, right: 300, bottom: 400 })).toBeNull();
  });

  it("ignores untagged, unknown, empty and malformed messages", () => {
    for (const data of [null, "hi", { type: "send", text: "x" }, { synapseWidget: 1, type: "launch" }, { synapseWidget: 1, type: "send", text: "  " }, { synapseWidget: 1, type: "size", height: "big", width: 1 }, { synapseWidget: 1, type: "size", height: 300, width: 200 }, { synapseWidget: 1, type: "commands", names: "a" }]) {
      expect(readWidgetMessage(data)).toBeNull();
    }
  });
});

describe("widget navigation warning", () => {
  it("has the runtime announce leaving its page before the model's code runs, and reads that message", () => {
    const doc = buildWidgetDocument("<script>location='https://example.com'</script>");
    expect(doc.indexOf('addEventListener("pagehide"')).toBeGreaterThan(-1);
    expect(doc.indexOf('addEventListener("pagehide"')).toBeLessThan(doc.indexOf("location='https://example.com'"));
    expect(readWidgetMessage({ synapseWidget: 1, type: "leaving" })).toEqual({ synapseWidget: 1, type: "leaving" });
  });
});

describe("widget runtime errors", () => {
  it("reports a real script error but not the browser's harmless ResizeObserver loop notice", () => {
    const doc = buildWidgetDocument("<p>hi</p>");
    const runtime = doc.match(/\(\(\) => \{\n {2}const up = parent;[\s\S]*?\n\}\)\(\);/)?.[0];
    expect(runtime).toBeTruthy();
    const listeners = new Map<string, (event: unknown) => void>();
    const posted: Array<{ type: string; message?: string }> = [];
    new Function("addEventListener", "parent", "window", runtime!)(
      (name: string, fn: (event: unknown) => void) => listeners.set(name, fn),
      { postMessage: (message: { type: string; message?: string }) => posted.push(message) },
      {},
    );
    listeners.get("error")!({ message: "ResizeObserver loop completed with undelivered notifications." });
    listeners.get("error")!({ message: "ResizeObserver loop limit exceeded" });
    listeners.get("error")!({ message: "draw is not defined", lineno: 4 });
    expect(posted.filter((message) => message.type === "error").map((message) => message.message)).toEqual(["draw is not defined (line 4)"]);
  });
});

describe("widget runtime: a script whose declarations clash", () => {
  function runRuntime(readyState: string) {
    const runtime = buildWidgetDocument("<p>hi</p>").match(/\(\(\) => \{\n {2}const up = parent;[\s\S]*?\n\}\)\(\);/)![0];
    const listeners = new Map<string, (event: unknown) => void>();
    const posted: Array<{ type: string; message?: string }> = [];
    const inserted: Array<{ textContent: string; dataset: Record<string, string> }> = [];
    const failed = { src: "", dataset: {} as Record<string, string>, textContent: "const g = 9.8, top = 20;", after: (node: { textContent: string; dataset: Record<string, string> }) => inserted.push(node) };
    const document = { readyState, scripts: [{ src: "", dataset: {} }, failed], createElement: () => ({ dataset: {} as Record<string, string>, textContent: "" }) };
    new Function("addEventListener", "parent", "window", "document", runtime)(
      (name: string, fn: (event: unknown) => void) => listeners.set(name, fn), { postMessage: (m: { type: string }) => posted.push(m) }, {}, document);
    return { listeners, posted, inserted };
  }

  it("runs the failed script once more inside its own block instead of reporting the clash (2026-12-08 fall_demo)", () => {
    const { listeners, posted, inserted } = runRuntime("loading");
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const preventDefault = vi.fn();
    listeners.get("error")!({ message: "Uncaught SyntaxError: Identifier 'top' has already been declared", lineno: 183, preventDefault });
    expect(inserted).toEqual([{ textContent: "{\nconst g = 9.8, top = 20;\n}", dataset: { synapseScoped: "rerun" } }]);
    expect(posted.filter((m) => m.type === "error")).toEqual([]);
    expect(preventDefault).toHaveBeenCalled();
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("[Widget] re-ran a script in its own block"));
    warn.mockRestore();
  });

  it("reports the clash when the page has finished loading, and any other error while loading", () => {
    const late = runRuntime("complete");
    late.listeners.get("error")!({ message: "Uncaught SyntaxError: Identifier 'top' has already been declared" });
    expect(late.inserted).toEqual([]);
    expect(late.posted.filter((m) => m.type === "error")).toHaveLength(1);
    const other = runRuntime("loading");
    other.listeners.get("error")!({ message: "Uncaught SyntaxError: Unexpected token '}'" });
    expect(other.inserted).toEqual([]);
    expect(other.posted.filter((m) => m.type === "error")).toHaveLength(1);
  });
});

describe("scopeScriptsThatRedeclareWindowNames", () => {
  it("puts a script that declares let top in its own block, and turns var top into let", () => {
    expect(scopeScriptsThatRedeclareWindowNames("<script>let top = 0; function draw() { top++; }</script>"))
      .toBe("<script>{\nlet top = 0; function draw() { top++; }\n}</script>");
    expect(scopeScriptsThatRedeclareWindowNames("<script>var  top = 1;</script>")).toBe("<script>{\nlet  top = 1;\n}</script>");
  });

  it("leaves scripts alone that don't declare those names, or only use them as properties or longer names", () => {
    const html = '<p>top</p><script>let topY = 1; ball.top = 2; const doc = document.body;</script>';
    expect(scopeScriptsThatRedeclareWindowNames(html)).toBe(html);
  });

  it("leaves non-JavaScript script blocks alone", () => {
    const html = '<script type="application/json">{"let top": 1}</script><script type="text/template">let top</script>';
    expect(scopeScriptsThatRedeclareWindowNames(html)).toBe(html);
  });
});

