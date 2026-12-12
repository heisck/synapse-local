import { describe, expect, it } from "vitest";
import { describeTurnError } from "@/lib/voice/describe-turn-error";

// The message Codex printed on 2026-12-12, which filled the top of the board with two long links.
const CODEX_LIMIT =
  "You've hit your usage limit. Upgrade to Pro (https://chatgpt.com/explore/pro), visit https://chatgpt.com/settings/usage to purchase more credits or try again at 10:20 AM.";

describe("describeTurnError", () => {
  it("turns a usage limit into one short line with the account and the time to try again", () => {
    expect(describeTurnError(CODEX_LIMIT, "Codex")).toEqual({
      text: "Your Codex account hit its usage limit. Try again at 10:20 AM, or pick another model.",
      limit: true,
    });
  });

  it("keeps the provider's own wording for when to retry", () => {
    expect(describeTurnError("Rate limit exceeded, try again in 5 minutes.", "Claude Code").text).toBe(
      "Your Claude Code account hit its usage limit. Try again in 5 minutes, or pick another model.",
    );
  });

  it("recognises rate limits however a provider words them", () => {
    for (const message of ["429 Too Many Requests", "RESOURCE_EXHAUSTED: quota exceeded", "Your credit balance is too low", "rate-limited by upstream", "HTTP 429", "You exceeded your current quota", "insufficient_quota"]) {
      expect(describeTurnError(message).limit).toBe(true);
    }
    expect(describeTurnError("429 Too Many Requests").text).toBe("Your AI account hit its usage limit. Wait a while, or pick another model.");
  });

  it("does not call an error a limit for a bare quota or 429 in it (review, 2026-12-12)", () => {
    for (const message of ["Cannot read quota.ts", "SyntaxError at line 429", "disk quota settings missing"]) {
      expect(describeTurnError(message).limit).toBe(false);
    }
  });

  it("cuts links in any other error to their site and keeps the words", () => {
    expect(describeTurnError("Login needed: see https://example.com/a/very/long/path?x=1 for help", "Codex")).toEqual({
      text: "Login needed: see example.com for help",
      limit: false,
    });
  });

  it("shortens a very long error at a word and marks the cut", () => {
    const text = describeTurnError(`The provider failed ${"because something went wrong ".repeat(20)}`).text;
    expect(text.length).toBeLessThanOrEqual(221);
    expect(text.endsWith("…")).toBe(true);
    expect(text).not.toMatch(/\s…$/);
  });

  it("says something useful for an empty message", () => {
    expect(describeTurnError("   ")).toEqual({ text: "Voice reply failed. Please try again.", limit: false });
  });
});
