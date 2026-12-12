import { describe, expect, it } from "vitest";
import { PROVIDER_DISPLAY_NAMES, providerDisplayName } from "@/lib/providers/provider-names";

describe("providerDisplayName", () => {
  it("names each provider the way the learner sees it", () => {
    expect(providerDisplayName("codex")).toBe("Codex");
    expect(providerDisplayName("gemini-cli")).toBe("Gemini CLI");
    expect(Object.keys(PROVIDER_DISPLAY_NAMES).sort()).toEqual(["antigravity", "claude-code", "codex", "gemini-cli"]);
  });

  it("falls back to the id for a provider it does not know", () => {
    expect(providerDisplayName("someday-cli")).toBe("someday-cli");
    expect(providerDisplayName("")).toBe("");
  });
});
