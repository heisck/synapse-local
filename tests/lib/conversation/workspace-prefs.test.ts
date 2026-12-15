import { describe, expect, it } from "vitest";
import { sessionKeyFor } from "@/lib/conversation/workspace-prefs";

describe("sessionKeyFor", () => {
  it("keys a saved conversation by provider and trimmed model", () => {
    expect(sessionKeyFor("codex", " gpt-6-luna ")).toBe("codex:gpt-6-luna");
  });
});
