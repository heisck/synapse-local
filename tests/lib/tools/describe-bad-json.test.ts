import { describe, expect, it } from "vitest";
import { describeBadJson } from "@/lib/tools/describe-bad-json";

describe("describeBadJson", () => {
  it("names the parser's reason and the text around where it broke", () => {
    const input = `{"a":1,${"x".repeat(200)}}`;
    const found = describeBadJson(input);
    expect(found.bytes).toBe(input.length);
    expect(found.reason).toMatch(/position 7/);
    expect(found.around).toBe(input.slice(0, 87));
    expect(found.input).toBe(input);
  });

  it("says when the text parses after all, and keeps at most 4000 characters of it", () => {
    const input = JSON.stringify("y".repeat(5000));
    expect(describeBadJson(input)).toEqual({ bytes: input.length, parses: true, input: input.slice(0, 4000) });
  });

  it("points at the end when text stops early", () => {
    const found = describeBadJson('[{"id":"a"');
    expect(found.reason).toBeTypeOf("string");
    expect(String(found.around)).toContain('"a"');
  });

  it("handles empty text", () => {
    expect(describeBadJson("")).toMatchObject({ bytes: 0, around: "" });
  });
});
