import { describe, expect, it } from "vitest";
import { fingerprintSystemPrompt } from "@/lib/providers/warm-provider-cli";

describe("fingerprintSystemPrompt", () => {
  it("is the same for the same instructions and changes when a setting changes them", () => {
    const quizOn = "Teach. When a topic ends, offer a quiz.";
    expect(fingerprintSystemPrompt(quizOn)).toBe(fingerprintSystemPrompt(quizOn));
    expect(fingerprintSystemPrompt(quizOn)).not.toBe(fingerprintSystemPrompt("Teach. Quiz only when asked."));
    expect(fingerprintSystemPrompt(quizOn)).toMatch(/^[0-9a-f]{12}$/);
  });

  it("is empty when there are no instructions", () => {
    expect(fingerprintSystemPrompt(undefined)).toBe("");
    expect(fingerprintSystemPrompt("")).toBe("");
  });
});
