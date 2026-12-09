/**
 * Reads the parts of a JSON object that are already complete while the object is still streaming in (decision 20).
 * `{"columns": 6, "elements": [{"id":"a"}, {"id":"b", "con` gives `{ columns: 6, elements: [{ id: "a" }] }`:
 * each top-level member whose value has ended, and, for a top-level array still open, the items that have ended.
 * A number or word at the very end is left out, since more digits or letters may follow.
 */
export function readFinishedJsonParts(partial: string): Record<string, unknown> {
  const parts: Record<string, unknown> = {};
  let i = skipSpace(partial, 0);
  if (partial[i] !== "{") return parts;
  i += 1;
  while (i < partial.length) {
    i = skipSpace(partial, i);
    if (partial[i] === ",") {
      i += 1;
      continue;
    }
    if (partial[i] !== '"') break;
    const keyEnd = findValueEnd(partial, i);
    if (keyEnd < 0) break;
    const key = parseOrUndefined(partial.slice(i, keyEnd));
    i = skipSpace(partial, keyEnd);
    if (typeof key !== "string" || partial[i] !== ":") break;
    i = skipSpace(partial, i + 1);
    if (i >= partial.length) break;
    const valueEnd = findValueEnd(partial, i);
    if (valueEnd < 0) {
      if (partial[i] === "[") parts[key] = readFinishedArrayItems(partial, i);
      break;
    }
    const value = parseOrUndefined(partial.slice(i, valueEnd));
    if (value === undefined) break;
    parts[key] = value;
    i = valueEnd;
  }
  return parts;
}

/** The items of the array opening at `start` that have ended, in order; stops at the first one still open. */
function readFinishedArrayItems(text: string, start: number): unknown[] {
  const items: unknown[] = [];
  let i = start + 1;
  while (i < text.length) {
    i = skipSpace(text, i);
    if (text[i] === ",") {
      i += 1;
      continue;
    }
    if (i >= text.length || text[i] === "]") break;
    const end = findValueEnd(text, i);
    if (end < 0) break;
    const item = parseOrUndefined(text.slice(i, end));
    if (item === undefined) break;
    items.push(item);
    i = end;
  }
  return items;
}

/** The index just past the JSON value starting at `start`, or -1 when the text ends before the value does. */
function findValueEnd(text: string, start: number): number {
  const first = text[start];
  if (first === '"') return findStringEnd(text, start);
  if (first === "{" || first === "[") {
    let depth = 0;
    for (let i = start; i < text.length; i += 1) {
      const c = text[i];
      if (c === '"') {
        const end = findStringEnd(text, i);
        if (end < 0) return -1;
        i = end - 1;
      } else if (c === "{" || c === "[") depth += 1;
      else if (c === "}" || c === "]") {
        depth -= 1;
        if (depth === 0) return i + 1;
      }
    }
    return -1;
  }
  // A number, true, false or null ends at the next separator; at the end of the text it may still be growing.
  for (let i = start; i < text.length; i += 1) {
    if (",}] \t\n\r".includes(text[i])) return i;
  }
  return -1;
}

function findStringEnd(text: string, start: number): number {
  for (let i = start + 1; i < text.length; i += 1) {
    if (text[i] === "\\") i += 1;
    else if (text[i] === '"') return i + 1;
  }
  return -1;
}

function skipSpace(text: string, i: number): number {
  while (i < text.length && " \t\n\r".includes(text[i])) i += 1;
  return i;
}

function parseOrUndefined(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}
