/**
 * The document a custom widget runs in (decision 12): our CSP, theme and runtime first in <head>, the model's HTML in
 * <body>. Nothing the model writes can come before the CSP, and any CSP it adds can only tighten ours (browsers
 * enforce every policy). The iframe's sandbox (no allow-same-origin) does the rest: no app DOM, cookies or storage.
 */
import { measureWidgetContent, widgetContentHeight, widgetFitScript } from "@/lib/workspace/fit-canvas-to-screen";
import { pointArrowsAtNextItemScript } from "@/lib/widgets/point-arrows-at-next-item";
import { squareWrappedPillsScript } from "@/lib/widgets/square-wrapped-pills";
import { brokenValueWatchScript } from "./find-broken-values";
import { drawInPieces } from "@/lib/workspace/draw-in-pieces";

export const WIDGET_CSP = [
  "default-src 'none'", "script-src 'unsafe-inline'", "style-src 'unsafe-inline'", "img-src https: data: blob:",
  "media-src https: data: blob:", "font-src data:", "connect-src 'none'", "form-action 'none'", "base-uri 'none'",
  "frame-src 'none'", "worker-src 'none'", "object-src 'none'",
].join("; ");

export const WIDGET_HTML_MAX_CHARS = 30_000;

/** Theme variables copied into the widget, so plain HTML matches the app. */
export const WIDGET_THEME_VARS = [
  "background", "foreground", "card", "card-foreground", "primary", "primary-foreground", "secondary", "secondary-foreground",
  "muted", "muted-foreground", "accent", "accent-foreground", "border", "destructive", "ring",
  "chart-1", "chart-2", "chart-3", "chart-4", "chart-5", "chart-6", "chart-7", "chart-8",
] as const;

/** Messages a widget sends to the page; every one is tagged so stray messages are ignored. */
type WidgetMessage =
  | { synapseWidget: 1; type: "error"; message: string }
  | { synapseWidget: 1; type: "send"; text: string }
  | { synapseWidget: 1; type: "commands"; names: string[] }
  /** Content size and the widget's own visible size, read in the same moment inside the widget. */
  /** `natural`: the content's height at scale 1 (the fit script zooms the body), so the board can lend the box room. */
  | { synapseWidget: 1; type: "size"; height: number; width: number; viewHeight: number; viewWidth: number; natural?: number }
  /** Where the widget's content is drawn, in frame px, once the runtime has centred it. */
  | { synapseWidget: 1; type: "drawn"; left: number; top: number; right: number; bottom: number }
  | { synapseWidget: 1; type: "broken"; values: string[] }
  | { synapseWidget: 1; type: "ready" }
  | { synapseWidget: 1; type: "leaving" };

/**
 * The widget page's own look. Pictures that scale (an SVG with a viewBox, an image, a video) stay under 70% of the
 * frame's height, leaving room for the text and buttons around them: a `width="100%"` picture otherwise grows with the
 * frame's width and is taller than the frame, and shrinking the page cannot help, because a smaller zoom lays the page
 * out wider (2026-12-09: luna's heart diagram stayed 626 px tall at 1x and at 0.7x in a 623 px box). vh follows the
 * zoom, so the fit script still grows or shrinks the picture with the rest. An SVG with no viewBox would be cropped,
 * and a canvas's clicks would land off its drawing, so both are left alone.
 */
const BASE_CSS = `
*,*::before,*::after{box-sizing:border-box}
html,body{margin:0;background:transparent;color:var(--foreground);font:14px/1.5 var(--font-sans,system-ui,sans-serif)}
body{padding:2px}
h1,h2,h3,h4{margin:.2em 0 .4em;line-height:1.25}
button{font:inherit;font-weight:500;border:0;border-radius:8px;padding:6px 14px;background:var(--primary);color:var(--primary-foreground);cursor:pointer}
button:hover{filter:brightness(1.08)}button:disabled{opacity:.5;cursor:default}
button.secondary,button[data-variant=secondary]{background:var(--secondary);color:var(--secondary-foreground)}
button.outline,button[data-variant=outline]{background:transparent;color:var(--foreground);border:1px solid var(--border)}
input,select,textarea{font:inherit;color:inherit;background:transparent;border:1px solid var(--border);border-radius:8px;padding:5px 8px}
input[type=range],input[type=checkbox],input[type=radio]{accent-color:var(--primary);padding:0}
table{border-collapse:collapse}th,td{border-bottom:1px solid var(--border);padding:6px 8px;text-align:left}
img,svg,canvas,video{max-width:100%}
svg[viewBox],img,video{max-height:70vh}img,video{object-fit:contain}
a{color:var(--primary)}
.muted{color:var(--muted-foreground)}.card{border:1px solid var(--border);border-radius:12px;padding:12px;background:var(--card)}
.row{display:flex;flex-wrap:wrap;gap:8px;align-items:center}.stack{display:flex;flex-direction:column;gap:10px}
.stat{display:inline-flex;flex-direction:column;min-width:96px;border:1px solid var(--border);border-radius:10px;padding:8px 12px}
.stat b{font-size:1.4em}.stat span{font-size:.75em;color:var(--muted-foreground);text-transform:uppercase;letter-spacing:.05em}
pre,code{font:13px/1.5 ui-monospace,SFMono-Regular,Menlo,monospace}pre{background:var(--muted);border-radius:8px;padding:10px 12px;overflow:auto;margin:0}
.status{background:var(--muted);border-radius:8px;padding:6px 10px;font-size:.9em}
input[type=range]{width:100%}label{display:block;font-size:.9em;color:var(--muted-foreground)}
/* Centred flex scenes can otherwise grow wider than the slide's neighbouring box and clip both ends. */
:where(div[data-scene]){max-width:100%}
[data-scene]{transition:opacity .45s ease}.synapse-scene-off{opacity:0!important;pointer-events:none}
.synapse-scene-off,.synapse-scene-off *{animation:none!important}
/* Persistent rows stay legible while the newest row carries a non-colour cue. No layout shift. */
:where(div,p,li,tr,section,span).synapse-current-step{background-color:color-mix(in srgb,var(--primary,#168052) 12%,transparent);box-shadow:inset 3px 0 var(--primary,#168052)}
svg text.synapse-current-step,svg g.synapse-current-step text{text-decoration:underline;text-decoration-color:var(--primary,#168052);text-underline-offset:.14em}
.scenes{display:grid}.scenes>[data-scene]{grid-area:1/1}
`;

// Runs before the model's code. Plain ES2017 so it needs no build step.
const RUNTIME = `(() => {
  const up = parent;
  const post = (msg) => up.postMessage(Object.assign({ synapseWidget: 1 }, msg), "*");
  // The sandbox can't stop the frame navigating itself; say so first, so the page stops trusting this frame.
  addEventListener("pagehide", () => post({ type: "leaving" }));
  const report = (message) => post({ type: "error", message: String(message).slice(0, 300) });
  // "ResizeObserver loop …" is the browser noting a resize caused another layout pass: harmless, and no fault of the widget.
  // A script whose top-level let/const/class clashes with a window name or another script's (\`const g = 9.8, top = 20\`)
  // never runs at all, so running it once more inside its own block can't repeat anything. While the page is parsing,
  // the last script in the document is the one that failed. See scopeScriptsThatRedeclareWindowNames for the plain cases.
  const rerunInBlock = (e) => {
    if (!/Identifier '[^']+' has already been declared/.test(e.message || "") || document.readyState !== "loading") return false;
    const failed = document.scripts[document.scripts.length - 1];
    if (!failed || failed.src || failed.dataset.synapseScoped) return false;
    const again = document.createElement("script");
    again.dataset.synapseScoped = "rerun";
    again.textContent = "{\\n" + failed.textContent + "\\n}";
    failed.after(again);
    e.preventDefault?.();
    console.warn("[Widget] re-ran a script in its own block after: " + e.message);
    return true;
  };
  addEventListener("error", (e) => { if (!/^ResizeObserver loop/.test(e.message || "") && !rerunInBlock(e)) report((e.message || "Script error") + (e.lineno ? " (line " + e.lineno + ")" : "")); });
  addEventListener("unhandledrejection", (e) => report("Unhandled rejection: " + ((e.reason && e.reason.message) || e.reason)));
  addEventListener("securitypolicyviolation", (e) => report("Blocked by the widget sandbox: " + e.effectiveDirective + " " + (e.blockedURI || "")));
  const memory = new Map();
  const storage = { getItem: (k) => (memory.has(String(k)) ? memory.get(String(k)) : null), setItem: (k, v) => void memory.set(String(k), String(v)),
    removeItem: (k) => void memory.delete(String(k)), clear: () => memory.clear(), key: (i) => Array.from(memory.keys())[i] ?? null, get length() { return memory.size; } };
  for (const name of ["localStorage", "sessionStorage"]) { try { Object.defineProperty(window, name, { value: storage, configurable: true }); } catch (e) { report("Could not set up " + name + " in memory: " + ((e && e.message) || e)); } }
  const handlers = new Map();
  // Built-in scenes (decision 42): parts marked data-scene="2" show only in scene 2, data-scene="2+" from scene 2 on.
  // A part that is off runs no animation, so each part plays only while the voice is on it, and starts over when shown.
  const sceneParts = () => (document.querySelectorAll ? Array.from(document.querySelectorAll("[data-scene]")) : []);
  // Parts that are never on together share one spot, so a part that is off leaves no gap: four stacked scenes left the
  // top of a slide empty and squeezed the one on screen (2026-12-10). A run of sibling parts whose scenes never overlap
  // ("1", "2", "3", or "1", "2+") moves into one grid wrapper, every part in its one cell; the parent keeps its own
  // layout (block or flex), and the wrapper takes its alignment. Never in svg, tables or the widget's own grids.
  const XHTML = "http://www.w3.org/1999/xhtml";
  const sceneRange = (el) => {
    const m = /^\\s*(\\d+)\\s*(\\+?)\\s*$/.exec((el.namespaceURI === XHTML && el.getAttribute("data-scene")) || "");
    return m ? [Number(m[1]), m[2] ? Infinity : Number(m[1])] : null;
  };
  const FLEX_ALIGN = { center: "center", "flex-start": "start", start: "start", "flex-end": "end", end: "end" };
  let stacked = false;
  const stackScenes = () => {
    stacked = true;
    for (const parent of new Set(sceneParts().map((el) => el.parentElement).filter(Boolean))) {
      const look = getComputedStyle(parent);
      if (parent.namespaceURI !== XHTML || parent.classList.contains("scenes") || /^(table|inline$|contents|grid|inline-grid|none)/.test(look.display)) continue;
      const flex = /flex/.test(look.display), column = flex && /column/.test(look.flexDirection);
      const kids = Array.from(parent.children);
      for (let i = 0; i < kids.length;) {
        let j = i, end = -Infinity;
        for (let r; j < kids.length && (r = sceneRange(kids[j])) && r[0] > end; j++) end = r[1];
        if (j - i > 1) {
          const run = kids.slice(i, j), wrap = document.createElement("div");
          wrap.className = "synapse-scene-stack";
          wrap.style.display = run.every((el) => getComputedStyle(el).display.startsWith("inline")) ? "inline-grid" : "grid";
          wrap.style.gridTemplateColumns = "minmax(0, 1fr)";
          if (flex) {
            wrap.style.alignItems = "center";
            wrap.style.justifyItems = (column && FLEX_ALIGN[look.alignItems]) || "stretch";
            if (column || run.length === kids.length) wrap.style.width = "100%";
          }
          parent.insertBefore(wrap, run[0]);
          for (const el of run) { wrap.appendChild(el); el.style.gridArea = "1 / 1"; }
        }
        i = Math.max(j, i + 1);
      }
    }
  };
  // The runtime owns scenes: a part that is on is seen even when the widget's own CSS or scene script hides it.
  // 2026-12-10: sonnet hid every part with [data-scene]{display:none} and showed them with +el.dataset.scene <= n,
  // which is NaN for "1+", so the box stayed blank all lesson.
  const INLINE_TAGS = /^(a|abbr|b|code|em|i|img|kbd|label|mark|q|s|small|span|strong|sub|sup|u|var)$/;
  const TABLE_DISPLAY = { table: "table", thead: "table-header-group", tbody: "table-row-group", tfoot: "table-footer-group", tr: "table-row", td: "table-cell", th: "table-cell" };
  const naturalDisplay = (el) => {
    if (el.namespaceURI !== XHTML) return "inline";
    const tag = el.tagName.toLowerCase();
    return TABLE_DISPLAY[tag] || (tag === "li" ? "list-item" : INLINE_TAGS.test(tag) ? "inline-block" : "block");
  };
  const reveal = (el) => {
    if (getComputedStyle(el).display !== "none") return;
    el.style.removeProperty("display");
    if (getComputedStyle(el).display !== "none") return;
    el.style.setProperty("display", naturalDisplay(el), "important");
    el.setAttribute("data-synapse-shown", "");
  };
  const showScene = (n) => {
    const parts = sceneParts();
    if (!parts.length) return false;
    if (!stacked) stackScenes();
    for (const el of parts) {
      const m = /^\\s*(\\d+)\\s*(\\+?)\\s*$/.exec(el.getAttribute("data-scene") || "");
      if (!m) continue;
      const on = m[2] ? n >= Number(m[1]) : n === Number(m[1]);
      el.classList.toggle("synapse-scene-off", !on);
      el.classList.toggle("on", on);
      el.classList.toggle("synapse-current-step", Boolean(m[2]) && n === Number(m[1]));
      if (on) reveal(el);
      else if (el.hasAttribute("data-synapse-shown")) { el.removeAttribute("data-synapse-shown"); el.style.removeProperty("display"); }
    }
    if (document.body) document.body.dataset.synapseScene = String(n);
    return true;
  };
  const commandNames = () => Array.from(new Set((sceneParts().length ? ["scene"] : []).concat(Array.from(handlers.keys()))));
  window.synapse = Object.freeze({
    send: (text) => post({ type: "send", text: String(text).slice(0, 300) }),
    on: (name, fn) => { handlers.set(String(name), fn); post({ type: "commands", names: commandNames() }); },
    scene: (n) => showScene(Number(n) || 1),
  });
  // The voice reached this part (phase 8 decision 11): its pieces appear in reading order.
  const drawInPieces = ${drawInPieces.toString()};
  addEventListener("message", (e) => {
    const data = e.data;
    if (e.source !== parent || !data || data.synapseWidget !== 1 || data.type !== "command") return;
    if (data.name === "synapse:reveal") { if (document.body) drawInPieces(document.body); return; }
    const fn = handlers.get(data.name);
    const args = data.args && typeof data.args === "object" ? data.args : {};
    // The built-in switch runs before the widget's own handler, so the handler finds its scene shown, and again after
    // it, so the built-in has the last word on what is seen.
    const sceneN = Number(args.n !== undefined ? args.n : args.scene) || 1;
    const builtIn = data.name === "scene" && showScene(sceneN);
    if (!fn && !builtIn) {
      return report('No handler for command "' + data.name + '"; registered: ' + (commandNames().join(", ") || "none") +
        (data.name === "scene" ? '. Mark the parts of each scene with data-scene="1", data-scene="2" (or "2+" to stay on) and scenes need no script.' : ""));
    }
    if (fn) {
      try { const result = fn(data.args); if (result && typeof result.catch === "function") result.catch(report); } catch (err) { report((err && err.message) || err); }
    }
    if (builtIn && fn) showScene(sceneN);
  });
  // The visible size is read here with the content size, not by the page when the message lands: the frame can change
  // size in between, and a widget that fit was flagged cut off (2026-12-09: 659 px read at a 659 px frame, compared on
  // arrival with the frame's new 623 px). Resizing the frame re-reports, since the body may not change size with it.
  // natural is measured as the fit script measures it: the content's height unzoomed, plus the body's margins.
  const measureWidgetContent = ${measureWidgetContent.toString()};
  const widgetContentHeight = ${widgetContentHeight.toString()};
  const size = () => {
    const root = document.documentElement, body = document.body, scale = Number(body.dataset.fitScale) || 1;
    const natural = widgetContentHeight(measureWidgetContent(body, scale));
    post({ type: "size", height: root.scrollHeight, width: root.scrollWidth, viewHeight: root.clientHeight, viewWidth: root.clientWidth, natural });
  };
  addEventListener("load", () => { if (sceneParts().length && !(document.body && document.body.dataset.synapseScene)) { showScene(1); post({ type: "commands", names: commandNames() }); } post({ type: "ready" }); size(); new ResizeObserver(size).observe(document.body); addEventListener("resize", size); });
})();`;

/**
 * A safety net for text the model coloured for the other theme (2026-12-08 eval: haiku's binary-search widget wrote
 * dark grey text straight onto the dark board). Text under WCAG AA contrast (4.5:1, or 3:1 when large) against what is
 * really behind it (the nearest ancestor with a mostly opaque background, else the board) turns black or white,
 * whichever reads better.
 * SVG text is checked against the topmost filled shape drawn under its centre, else what is behind the SVG; text
 * over a gradient or pattern is left alone (2026-12-08: grey "from body" labels on the dark board). Re-checked when the widget
 * changes its own content, at most every 300 ms; a page of over 600 elements is skipped.
 */
export function readableTextScript(dark: boolean): string {
  return `(() => {
  const board = ${dark ? "[18, 22, 20]" : "[255, 255, 255]"};
  // The theme's colours are oklch(), which computed styles keep as written; a 1×1 canvas turns any CSS colour into
  // sRGB pixels. Before this, only rgb() was read, so theme-coloured text was never checked (2026-12-10 compiler deck:
  // light text on haiku's #eef code boxes).
  const pixel = document.createElement("canvas").getContext("2d", { willReadFrequently: true });
  const known = new Map();
  const parse = (value) => {
    if (!value || value === "none" || value === "transparent") return null;
    const m = /^rgba?\\(([^)]+)\\)$/.exec(value);
    if (m) { const p = m[1].split(/[ ,\\/]+/).filter(Boolean).map(Number); return { rgb: p.slice(0, 3), alpha: p.length > 3 ? p[3] : 1 }; }
    if (!pixel || /url\\(|gradient/.test(value)) return null;
    if (!known.has(value)) {
      pixel.clearRect(0, 0, 1, 1);
      pixel.fillStyle = "rgba(0, 0, 0, 0)";
      pixel.fillStyle = value;
      pixel.fillRect(0, 0, 1, 1);
      const d = pixel.getImageData(0, 0, 1, 1).data;
      known.set(value, d[3] ? { rgb: [d[0], d[1], d[2]], alpha: d[3] / 255 } : { rgb: [0, 0, 0], alpha: 0 });
    }
    return known.get(value);
  };
  const luminance = (rgb) => { const [r, g, b] = rgb.map((c) => { c /= 255; return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4); }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
  const contrast = (a, b) => { const x = luminance(a), y = luminance(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
  // WCAG AA: 4.5:1 for ordinary text, 3:1 for large text (24 px, or 18.66 px bold).
  const needed = (style) => { const size = parseFloat(style.fontSize) || 14; return size >= 24 || (size >= 18.66 && Number(style.fontWeight) >= 700) ? 3 : 4.5; };
  const behind = (el) => { for (let node = el; node && node.nodeType === 1; node = node.parentElement) { const bg = parse(getComputedStyle(node).backgroundColor); if (bg && bg.alpha >= 0.5) return bg.rgb; } return board; };
  const SHAPES = "rect,circle,ellipse,path,polygon,polyline";
  const shapeBehind = (text) => {
    const svg = text.ownerSVGElement;
    const box = text.getBoundingClientRect();
    const x = box.left + box.width / 2, y = box.top + box.height / 2;
    let found = undefined;
    for (const shape of svg.querySelectorAll(SHAPES)) {
      if (!(shape.compareDocumentPosition(text) & Node.DOCUMENT_POSITION_FOLLOWING)) break;
      const r = shape.getBoundingClientRect();
      if (x < r.left || x > r.right || y < r.top || y > r.bottom) continue;
      const fill = getComputedStyle(shape).fill;
      if (!fill || fill === "none") continue;
      const parsed = parse(fill);
      found = parsed && parsed.alpha >= 0.5 ? parsed.rgb : parsed ? found : null;
    }
    return found === undefined ? behind(svg) : found;
  };
  const fixSvgText = () => {
    for (const text of document.body ? document.body.querySelectorAll("svg text") : []) {
      if (!text.textContent.trim()) continue;
      const style = getComputedStyle(text);
      const fill = parse(style.fill);
      if (!fill || fill.alpha < 0.3) continue;
      const bg = shapeBehind(text);
      if (!bg || contrast(fill.rgb, bg) >= needed(style)) continue;
      text.style.setProperty("fill", contrast([0, 0, 0], bg) > contrast([255, 255, 255], bg) ? "#000" : "#fff", "important");
    }
  };
  const check = () => {
    const all = document.body ? document.body.querySelectorAll("*") : [];
    if (all.length > 600) return;
    for (const el of all) {
      if (el.closest("svg") || !Array.from(el.childNodes).some((n) => n.nodeType === 3 && n.textContent.trim())) continue;
      const style = getComputedStyle(el);
      const color = parse(style.color);
      if (!color || color.alpha < 0.3) continue;
      const bg = behind(el);
      if (contrast(color.rgb, bg) >= needed(style)) continue;
      el.style.setProperty("color", contrast([0, 0, 0], bg) > contrast([255, 255, 255], bg) ? "#000" : "#fff", "important");
    }
    fixSvgText();
  };
  let queued = false;
  // At most every 300 ms, so a widget that animates its own page doesn't pay for this on every frame.
  const soon = () => { if (!queued) { queued = true; setTimeout(() => { queued = false; check(); }, 300); } };
  addEventListener("load", () => { check(); new MutationObserver(soon).observe(document.body, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ["style", "class"] }); });
})();`;
}

/** Keeps a theme value to colour-function characters, so it can't close the style block. */
const safeCssValue = (value: string) => value.replace(/[^\w\s#%(),./-]/g, "").slice(0, 80);

/**
 * Globals a page script can't redeclare: they are fixed properties of the window, so `let top = 0` at the top level of a
 * script throws "Identifier 'top' has already been declared" and the whole widget is dead (seen in the 2026-12-08 eval:
 * haiku's falling-balls demo; the model was told and didn't fix it). `var top` doesn't throw but silently stays the window.
 */
const FIXED_WINDOW_NAMES = ["top", "window", "document", "location"];
const DECLARES_FIXED_NAME = new RegExp(`\\b(?:let|const|class|var)\\s+(?:${FIXED_WINDOW_NAMES.join("|")})\\b`);

/**
 * Gives a script that declares one of those names its own block, where its `let`/`const` no longer clash with the
 * window's (a `var` of such a name becomes `let`). Function declarations in a block still become globals in a classic
 * script, so `onclick="draw()"` keeps working. Other scripts are left exactly as written. This catches the plain forms
 * before they run, `var top` included, which never throws; the runtime re-runs in a block any other script that fails
 * with a clash (a declaration list, a destructuring, two scripts declaring the same name).
 */
export function scopeScriptsThatRedeclareWindowNames(html: string): string {
  return html.replace(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi, (whole, attrs: string, code: string) => {
    if (/\bsrc\s*=/i.test(attrs) || (/\btype\s*=/i.test(attrs) && !/\btype\s*=\s*["']?(?:text|application)\/javascript/i.test(attrs))) return whole;
    if (!DECLARES_FIXED_NAME.test(code)) return whole;
    const renamedVars = code.replace(new RegExp(`\\bvar(\\s+)(${FIXED_WINDOW_NAMES.join("|")})\\b`, "g"), "let$1$2");
    return `<script${attrs}>{\n${renamedVars}\n}</script>`;
  });
}

/**
 * Moves each <script> written inside an <svg> to just after that </svg>. In HTML, an SVG's script text is parsed as
 * markup, so a script building shapes as strings (`'<rect id="b' + i + '"/>'`) is cut into elements and never runs
 * (2026-12-09: Sonnet's compiler pipeline showed "No handler for command scene" three times). Just after the SVG the
 * same script runs as written, once the shapes it looks up exist.
 */
export function moveScriptsOutOfSvg(html: string): string {
  return html.replace(/<svg\b[\s\S]*?<\/svg>/gi, (svg) => {
    const scripts: string[] = [];
    const drawing = svg.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, (script) => { scripts.push(script); return ""; });
    return drawing + scripts.join("");
  });
}

export function buildWidgetDocument(html: string, theme: Record<string, string> = {}, dark = false): string {
  const vars = Object.entries(theme).filter(([name]) => /^[\w-]+$/.test(name)).map(([name, value]) => `--${name}:${safeCssValue(value)}`).join(";");
  return [
    "<!doctype html><html><head><meta charset=\"utf-8\">",
    `<meta http-equiv="Content-Security-Policy" content="${WIDGET_CSP}">`,
    `<meta name="color-scheme" content="${dark ? "dark" : "light"}">`,
    `<style>:root{${vars}}${BASE_CSS}</style>`,
    `<script>${RUNTIME}</script>`,
    `<script>${widgetFitScript()}</script>`,
    `<script>${pointArrowsAtNextItemScript()}</script>`,
    `<script>${squareWrappedPillsScript()}</script>`,
    `<script>${readableTextScript(dark)}</script>`,
    `<script>${brokenValueWatchScript()}</script>`,
    "</head><body>",
    scopeScriptsThatRedeclareWindowNames(moveScriptsOutOfSvg(html.slice(0, WIDGET_HTML_MAX_CHARS))),
    "</body></html>",
  ].join("");
}

/** Reads a message from a widget, or null for anything else (other frames, extensions, malformed data). */
export function readWidgetMessage(data: unknown): WidgetMessage | null {
  if (!data || typeof data !== "object") return null;
  const message = data as Record<string, unknown>;
  if (message.synapseWidget !== 1) return null;
  const text = (value: unknown) => (typeof value === "string" ? value.slice(0, 300) : null);
  switch (message.type) {
    case "error": return text(message.message) === null ? null : { synapseWidget: 1, type: "error", message: text(message.message)! };
    case "send": return text(message.text)?.trim() ? { synapseWidget: 1, type: "send", text: text(message.text)!.trim() } : null;
    case "commands": return Array.isArray(message.names) ? { synapseWidget: 1, type: "commands", names: message.names.filter((n): n is string => typeof n === "string").slice(0, 30).map((n) => n.slice(0, 40)) } : null;
    case "size": {
      const [height, width, viewHeight, viewWidth] = [message.height, message.width, message.viewHeight, message.viewWidth];
      if (![height, width, viewHeight, viewWidth].every(Number.isFinite)) return null;
      const natural = Number.isFinite(message.natural) && Number(message.natural) >= 0 ? { natural: Number(message.natural) } : {};
      return { synapseWidget: 1, type: "size", height: Number(height), width: Number(width), viewHeight: Number(viewHeight), viewWidth: Number(viewWidth), ...natural };
    }
    case "drawn": {
      const [left, top, right, bottom] = [message.left, message.top, message.right, message.bottom].map(Number);
      return [left, top, right, bottom].every(Number.isFinite) && right >= left && bottom >= top ? { synapseWidget: 1, type: "drawn", left, top, right, bottom } : null;
    }
    case "broken": return Array.isArray(message.values) ? { synapseWidget: 1, type: "broken", values: message.values.map(text).filter((v): v is string => v !== null).slice(0, 3) } : null;
    case "ready": return { synapseWidget: 1, type: "ready" };
    case "leaving": return { synapseWidget: 1, type: "leaving" };
    default: return null;
  }
}
