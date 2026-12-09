import { describe, expect, it } from "vitest";
import { readFinishedJsonParts } from "@/lib/tools/read-finished-json-parts";

// The input of a real put_elements call as Claude Code streamed it (haiku, 2026-12-09), joined from its pieces.
const RECORDED =
  '{"elements": [{"id":"a","kind":"text","content":"The heart pumps blood through the entire body."},{"id":"b","kind":"text","content":"The heart has four chambers: two atria and two ventricles."},{"id":"c","kind":"text","content":"A healthy adult heart beats about 60 to 100 times per minute at rest."}]}';

// Strings holding brackets, braces, commas, escaped quotes and backslashes, nested data, and members after the array.
const TRICKY = JSON.stringify({
  columns: 6,
  elements: [
    { id: "q", kind: "quiz", data: { question: 'Which is "right"? {a} [b], c\\d', options: ["[", "]", "{", "}"] }, column: 1 },
    { id: "w", kind: "widget", html: "<script>const a = [1, {b: 2}]; if (a) { console.log(\"}\") }</script>" },
    { id: "n", kind: "text", content: "Line one\nline two\té\u{1F600}", hidden: false, size: null },
  ],
  rows: 4,
});

function checkEveryCut(full: string) {
  const whole = JSON.parse(full) as { elements: unknown[] } & Record<string, unknown>;
  let lastCount = 0;
  for (let cut = 0; cut <= full.length; cut += 1) {
    const parts = readFinishedJsonParts(full.slice(0, cut));
    const elements = (parts.elements ?? []) as unknown[];
    // Only whole elements, each exactly as in the finished call, in order, and never fewer than before.
    expect(elements).toEqual(whole.elements.slice(0, elements.length));
    expect(elements.length).toBeGreaterThanOrEqual(lastCount);
    lastCount = elements.length;
    for (const [key, value] of Object.entries(parts)) if (key !== "elements") expect(value).toEqual(whole[key]);
  }
  expect(readFinishedJsonParts(full)).toEqual(whole);
}

describe("readFinishedJsonParts", () => {
  it("gives only finished elements at every cut point of a recorded put_elements call", () => {
    checkEveryCut(RECORDED);
  });

  it("is not fooled by brackets, quotes and escapes inside strings at any cut point", () => {
    checkEveryCut(TRICKY);
    checkEveryCut(JSON.stringify(JSON.parse(TRICKY), null, 2));
  });

  it("shows each element as soon as its closing brace arrives", () => {
    const cut = RECORDED.indexOf("},{") + 1;
    expect(readFinishedJsonParts(RECORDED.slice(0, cut)).elements).toEqual([{ id: "a", kind: "text", content: "The heart pumps blood through the entire body." }]);
    expect(readFinishedJsonParts(RECORDED.slice(0, cut - 1)).elements).toEqual([]);
  });

  it("leaves out a number that may still be growing", () => {
    expect(readFinishedJsonParts('{"columns": 1')).toEqual({});
    expect(readFinishedJsonParts('{"columns": 12,')).toEqual({ columns: 12 });
  });

  it("returns nothing for empty, non-object or malformed input", () => {
    expect(readFinishedJsonParts("")).toEqual({});
    expect(readFinishedJsonParts("[1, 2]")).toEqual({});
    expect(readFinishedJsonParts('{"elements": [{"id": nope}, {"id": "b"}]}')).toEqual({});
    expect(readFinishedJsonParts('{"elements": [{"id": "a"}, {"id": nope}, {"id": "b"')).toEqual({ elements: [{ id: "a" }] });
    expect(readFinishedJsonParts('{"a": 1, oops')).toEqual({ a: 1 });
  });

  it("reads a large call quickly", () => {
    const big = JSON.stringify({ elements: Array.from({ length: 200 }, (_, n) => ({ id: `e${n}`, kind: "text", content: "x".repeat(500) })) });
    const started = performance.now();
    expect((readFinishedJsonParts(big.slice(0, -3)).elements as unknown[]).length).toBe(199);
    expect(performance.now() - started).toBeLessThan(200);
  });
});
