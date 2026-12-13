/**
 * Sanitizes model-authored prose for Plan Mode reading:
 * - Removes decorative em-dashes (`—`), clause en-dashes (`–`), double-hyphens (`--`), and standalone
 *   horizontal-rule dash lines (`---`) that clutter learner reading.
 * - Preserves math expressions (`$...$`, `$$...$$`, `\(...\)`, `\[...\]`), code blocks, normal
 *   hyphenated words (`double-entry`, `T-account`), and numeric minus signs untouched.
 */

const PROTECTED_SPAN =
  /(```[\s\S]*?```|~~~[\s\S]*?~~~|\$\$[\s\S]*?\$\$|\\\[[\s\S]*?\\\]|`[^`\n]+`|\\\([\s\S]+?\\\)|(?<![\\$])\$(?!\s)[^$\n]+?(?<!\s)\$(?!\d))/g;

function cleanProseSegment(segment: string): string {
  return (
    segment
      // Remove standalone decorative dash divider lines (e.g. "---", "———").
      .replace(/^[ \t]*[-—–_]{3,}[ \t]*$/gm, "")
      // Spaced em-dash, en-dash, or double-hyphen between clauses -> clean comma.
      .replace(/[ \t]+(?:—|–|--)[ \t]+/g, ", ")
      // Leading em-dash/en-dash at start of a line or after punctuation -> strip cleanly.
      .replace(/(^|\n)[ \t]*[—–]+[ \t]*/g, "$1")
      // Unspaced em-dash between words -> clean comma + space.
      .replace(/([^\s—])—([^\s—])/g, "$1, $2")
      // Any remaining lone em-dash.
      .replace(/—/g, ", ")
      // Tidy accidental punctuation combos like "., " or ":, " or ", , ".
      .replace(/([.!?:;]),\s+/g, "$1 ")
      .replace(/,\s*,+/g, ", ")
      .replace(/\n{3,}/g, "\n\n")
  );
}

export function formatPlanText(raw: string): string {
  if (!raw) return "";
  let out = "";
  let last = 0;
  for (const match of raw.matchAll(PROTECTED_SPAN)) {
    const start = match.index ?? 0;
    if (start > last) {
      out += cleanProseSegment(raw.slice(last, start));
    }
    out += match[0];
    last = start + match[0].length;
  }
  if (last < raw.length) {
    out += cleanProseSegment(raw.slice(last));
  }
  return out.trim();
}
