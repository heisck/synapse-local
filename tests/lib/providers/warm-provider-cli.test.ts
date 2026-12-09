import { describe, expect, it } from "vitest";
import { fingerprintWarmWorkerSetup } from "@/lib/providers/warm-provider-cli";

describe("fingerprintWarmWorkerSetup", () => {
  it("is the same for the same instructions and changes when a setting changes them", () => {
    const quizOn = "Teach. When a topic ends, offer a quiz.";
    expect(fingerprintWarmWorkerSetup(quizOn)).toBe(fingerprintWarmWorkerSetup(quizOn));
    expect(fingerprintWarmWorkerSetup(quizOn)).not.toBe(fingerprintWarmWorkerSetup("Teach. Quiz only when asked."));
    expect(fingerprintWarmWorkerSetup(quizOn)).toMatch(/^[0-9a-f]{12}$/);
  });

  it("is empty when there are no instructions", () => {
    expect(fingerprintWarmWorkerSetup(undefined)).toBe("");
    expect(fingerprintWarmWorkerSetup("")).toBe("");
  });
});
