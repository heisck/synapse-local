import { describe, expect, it } from "vitest";
import { addReplyTime, MAX_KEEP_TEACHING_LEAD_S, MIN_KEEP_TEACHING_LEAD_S, pickKeepTeachingLead } from "@/lib/voice/learn-keep-teaching-lead";

describe("pickKeepTeachingLead", () => {
  it("starts at the old fixed 4 s lead before the model has replied once", () => {
    expect(pickKeepTeachingLead([])).toBe(MIN_KEEP_TEACHING_LEAD_S);
  });

  it("follows the median reply time plus a 1 s margin, so one stall is outvoted (p12h: 4.9, 7.8, 8.6 and 30.1 s)", () => {
    expect(pickKeepTeachingLead([7.8, 4.9, 30.1, 8.6])).toBeCloseTo(9.2);
    expect(pickKeepTeachingLead([7.8, 4.9, 8.6])).toBeCloseTo(8.8);
  });

  it("never answers later than 4 s before the end, nor earlier than 15 s", () => {
    expect(pickKeepTeachingLead([0.5, 1])).toBe(MIN_KEEP_TEACHING_LEAD_S);
    expect(pickKeepTeachingLead([40, 50, 60])).toBe(MAX_KEEP_TEACHING_LEAD_S);
  });
});

describe("addReplyTime", () => {
  it("keeps only the latest five reply times", () => {
    expect(addReplyTime([1, 2, 3, 4, 5], 6)).toEqual([2, 3, 4, 5, 6]);
  });

  it("ignores a reply time that is negative or not a number", () => {
    expect(addReplyTime([3], -1)).toEqual([3]);
    expect(addReplyTime([3], Number.NaN)).toEqual([3]);
    expect(addReplyTime([3], Infinity)).toEqual([3]);
  });
});
