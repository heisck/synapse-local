import { describe, expect, it } from "vitest";
import { asRecord, isRecord } from "@/lib/is-record";

describe("isRecord", () => {
  it("accepts plain objects and refuses null, arrays and primitives", () => {
    expect(isRecord({ a: 1 })).toBe(true);
    expect(isRecord({})).toBe(true);
    for (const value of [null, undefined, [], [1], "x", 3, true]) expect(isRecord(value)).toBe(false);
  });
});

describe("asRecord", () => {
  it("returns the object itself, or an empty object for anything else", () => {
    const value = { a: 1 };
    expect(asRecord(value)).toBe(value);
    expect(asRecord(["a"])).toEqual({});
    expect(asRecord(null)).toEqual({});
  });
});
