import { Script } from "node:vm";
import { WIDGET_HTML_MAX_CHARS } from "./build-widget-document";

/**
 * Checks a widget's HTML before it is drawn (decision 17), so a script that can't run is fixed in the same turn
 * instead of failing in front of the learner. Server only (node:vm). Scripts are compiled, never run.
 */
type WidgetHtmlCheck = { ok: true; notes: string[] } | { ok: false; error: string };

const SCRIPT_TAG = /<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi;
/** Classic scripts only: modules can't be compiled as a Script, and JSON or template blocks aren't code. */
const CLASSIC_TYPE = /^\s*$|type\s*=\s*["']?(text\/javascript|application\/javascript)["']?/i;
const HAS_SRC = /\bsrc\s*=/i;
const DRAWS = /<(svg|canvas)\b|\.getContext\(|createElementNS\(/i;
const TYPES_IN = /<textarea\b|<input\b(?![^>]*type\s*=\s*["']?(range|checkbox|radio|button|submit|reset|color|hidden)\b)/i;
const NETWORK = /\bfetch\s*\(|\bXMLHttpRequest\b|\bnew\s+WebSocket\b|\bimport\s*\(|<link\b[^>]*href|@import\b/i;

/** "widget-script-2.js:7" at the start of a V8 SyntaxError's stack gives the line inside that script. */
function syntaxErrorLine(error: unknown): number | undefined {
  const match = /^widget-script-\d+\.js:(\d+)/.exec(String((error as { stack?: string })?.stack ?? ""));
  return match ? Number(match[1]) : undefined;
}

export function checkWidgetHtml(html: string): WidgetHtmlCheck {
  // First: the page is cut at this length when drawn, which could split a script that compiled whole, and the
  // patterns below slow down on huge input (941 ms at 200k characters).
  if (html.length > WIDGET_HTML_MAX_CHARS) {
    return { ok: false, error: `The widget was not drawn: its HTML is ${html.length} characters; keep it under ${WIDGET_HTML_MAX_CHARS}.` };
  }
  const problems: string[] = [];
  const notes: string[] = [];
  let index = 0;
  for (const [, attributes, code] of html.matchAll(SCRIPT_TAG)) {
    index += 1;
    if (HAS_SRC.test(attributes)) { problems.push(`script ${index} loads a file (src=…), which the widget sandbox blocks: write the code inline.`); continue; }
    if (!CLASSIC_TYPE.test(attributes)) continue;
    try {
      new Script(code, { filename: `widget-script-${index}.js` });
    } catch (error) {
      const line = syntaxErrorLine(error);
      problems.push(`script ${index}${line ? `, line ${line}` : ""} does not compile: ${(error as Error).message}.`);
    }
  }
  if (problems.length) return { ok: false, error: `The widget was not drawn: ${problems.slice(0, 3).join(" ")} Fix it and call put_elements again.` };
  if (NETWORK.test(html)) notes.push("it tries to reach the network (fetch, a link or an import), which the sandbox blocks: put the data in the page itself.");
  if (/\b100v[hw]\b/i.test(html)) notes.push("100vh/100vw is the whole frame before scaling: size the layout with 100% of the body instead.");
  if (TYPES_IN.test(html) && !DRAWS.test(html)) notes.push("the learner has to type into it, and nothing is drawn (no svg or canvas): show the idea working instead, with buttons or sliders that change a picture.");
  return { ok: true, notes };
}
