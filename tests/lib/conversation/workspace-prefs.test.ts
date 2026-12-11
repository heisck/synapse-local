import { describe, expect, it } from "vitest";
import { sessionKeyFor } from "@/lib/conversation/workspace-prefs";

describe("sessionKeyFor", () => {
  it("keys a saved conversation by provider and trimmed model", () => {
    expect(sessionKeyFor("codex", " gpt-6-luna ")).toBe("codex:gpt-6-luna");
  });

  it("keeps Talk & build's conversation apart from the one-model one, since a Codex thread keeps the tools it started with", () => {
    expect(sessionKeyFor("codex", "gpt-6-luna", { partsMode: true })).toBe("codex:gpt-6-luna:parts");
    expect(sessionKeyFor("codex", "gpt-6-luna", { partsMode: false })).toBe("codex:gpt-6-luna");
  });
});
