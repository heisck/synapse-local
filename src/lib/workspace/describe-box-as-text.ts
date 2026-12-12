/**
 * What a box says, in plain words, built from its content in code (decision 18): never written by the model, so it
 * can't drift from the screen. Shown in place of a box that fails to draw, and read by the model and the talker so
 * they can speak about what is actually on screen.
 */
import type { CanvasElement } from "./canvas-state";

/** Props that hold words the learner reads; other props (urls, colours, sizes, page HTML) are skipped. */
const WORD_PROPS = new Set(["title", "text", "label", "labels", "value", "tex", "caption", "alt", "question", "options", "steps", "items", "columns", "rows", "nodes", "questions", "code"]);
const record = (value: unknown): Record<string, unknown> => (value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {});

function readPointer(state: unknown, pointer: string): unknown {
  return pointer.split("/").filter(Boolean).reduce<unknown>((node, key) => (node && typeof node === "object" ? (node as Record<string, unknown>)[key.replace(/~1/g, "/").replace(/~0/g, "~")] : undefined), state);
}

/** A prop value as shown: state expressions read from the spec's starting state. */
function words(value: unknown, state: unknown, out: string[]): void {
  if (typeof value === "string") { if (value.trim()) out.push(value.trim()); return; }
  if (typeof value === "number" || typeof value === "boolean") { out.push(String(value)); return; }
  if (Array.isArray(value)) { value.forEach((item) => words(item, state, out)); return; }
  const expr = record(value);
  const pointer = expr.$state ?? expr.$bindState;
  if (typeof pointer === "string") return words(readPointer(state, pointer), state, out);
  if (typeof expr.$template === "string") return words(expr.$template.replace(/\$\{([^}]+)\}/g, (_, path: string) => String(readPointer(state, path) ?? "")), state, out);
  // A nested object (a quiz question, a diagram node): only its word props.
  for (const [key, inner] of Object.entries(expr)) if (WORD_PROPS.has(key) && key !== "code") words(inner, state, out);
}

/** A json-render spec's words, from the root down in child order. */
export function describeSpecAsText(spec: unknown, maxChars = 240): string {
  const { root, elements, state } = record(spec);
  const all = record(elements);
  const out: string[] = [];
  const seen = new Set<string>();
  const visit = (key: unknown) => {
    if (typeof key !== "string" || seen.has(key) || !all[key]) return;
    seen.add(key);
    const element = record(all[key]);
    for (const [prop, value] of Object.entries(record(element.props))) {
      if (!WORD_PROPS.has(prop)) continue;
      if (prop === "code" && typeof value === "string") out.push(`code: ${value.trim().split("\n")[0]}`);
      else words(value, state, out);
    }
    (Array.isArray(element.children) ? element.children : []).forEach(visit);
  };
  visit(root);
  return shorten(out.join(" · "), maxChars);
}

/** Visible words of an HTML page: scripts and styles dropped, tags removed, common entities read. */
export function describeHtmlAsText(html: string, maxChars = 240): string {
  const text = html
    .replace(/<(script|style|template)\b[\s\S]*?<\/\1\s*>/gi, " ")
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<(?:br|\/p|\/div|\/li|\/h\d|\/tr|\/button)\b[^>]*>/gi, " · ")
    .replace(/<[^>]*>/g, " ")
    .replace(/&nbsp;/g, " ").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, "&");
  return shorten(text.replace(/\s+/g, " ").replace(/(?:\s*·\s*)+/g, " · ").replace(/^\s*·\s*|\s*·\s*$/g, "").trim(), maxChars);
}

/** Elements with no closing tag. */
const VOID_TAGS = new Set(["area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "param", "source", "track", "wbr"]);

/**
 * What a widget page shows in one scene, and its controls. Parts marked data-scene="N" show only in scene N and
 * "N+" from scene N on (the widget runtime's rule), so the other scenes' parts are dropped before reading the words.
 * p4g (2026-12-12): show_part read every scene's words at once, so Hydrogen talked through all four compiler stages
 * while the screen stayed on the first, and it never moved the scenes on. `scenes` is the highest scene number;
 * `commands` are "scene" plus the names the widget's script listens for (`synapse.on("name", …)`).
 */
export function describeWidgetScene(html: string, scene = 1, maxChars = 240): { text: string; scenes: number; commands: string[] } {
  const commands = new Set<string>();
  for (const [, name] of html.matchAll(/\.on\(\s*["'`]([\w-]+)["'`]/g)) commands.add(name);
  const body = html.replace(/<(script|style|template)\b[\s\S]*?<\/\1\s*>/gi, " ").replace(/<!--[\s\S]*?-->/g, " ");
  let scenes = 0, kept = "", skipDepth = 0, last = 0;
  for (const match of body.matchAll(/<(\/?)([a-zA-Z][\w:-]*)\b([^>]*?)(\/?)>/g)) {
    const [tag, closing, rawName, attrs, selfClosed] = match;
    const name = rawName.toLowerCase();
    if (!skipDepth) kept += body.slice(last, match.index);
    last = match.index + tag.length;
    const single = Boolean(selfClosed) || VOID_TAGS.has(name);
    if (skipDepth) { if (!single) skipDepth += closing ? -1 : 1; continue; }
    const range = closing ? null : /\bdata-scene\s*=\s*["']?\s*(\d+)\s*(\+?)\s*["']?/i.exec(attrs);
    if (range) {
      scenes = Math.max(scenes, Number(range[1]));
      const on = range[2] ? scene >= Number(range[1]) : scene === Number(range[1]);
      if (!on) { if (!single) skipDepth = 1; continue; }
    }
    kept += tag;
  }
  if (!skipDepth) kept += body.slice(last);
  return { text: describeHtmlAsText(kept, maxChars), scenes, commands: [...(scenes ? ["scene"] : []), ...commands] };
}

/** Prose as read: Markdown marks and table rules dropped, lines joined. */
function describeProse(markdown: string, maxChars: number): string {
  const lines = markdown.split("\n").map((line) => line.trim()).filter((line) => line && !/^\|?\s*:?-{2,}/.test(line));
  return shorten(lines.map((line) => line.replace(/^#{1,6}\s+|^[-*+]\s+|^>\s*/g, "").replace(/\*\*|__|`/g, "").replace(/^\||\|$/g, "").replace(/\s*\|\s*/g, " | ").trim()).join(" / "), maxChars);
}

const shorten = (text: string, maxChars: number) => (text.length > maxChars ? `${text.slice(0, maxChars - 1).trimEnd()}…` : text);

export function describeBoxAsText(element: Pick<CanvasElement, "kind" | "title" | "content" | "data">, maxChars = 240): string {
  switch (element.kind) {
    case "text": return describeProse(element.content, maxChars);
    case "equation": return shorten(element.content.trim(), maxChars);
    case "code": return shorten(`code: ${element.content.trim().split("\n").slice(0, 3).join(" / ")}`, maxChars);
    case "widget": {
      const { text, scenes } = describeWidgetScene(element.content, 1, maxChars);
      return scenes > 1 ? shorten(`scene 1 of ${scenes}: ${text}`, maxChars) : text;
    }
    case "slide": return "the open document page";
    default: return element.data === undefined ? shorten(element.content.trim(), maxChars) : describeSpecAsText(element.data, maxChars);
  }
}
