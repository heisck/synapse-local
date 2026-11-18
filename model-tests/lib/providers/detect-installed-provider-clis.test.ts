import { describe, expect, it } from "vitest";
import { detectInstalledProviderClis } from "@/lib/providers/detect-installed-provider-clis";

// Runs the real CLIs on this machine. Free (only `--version`), but results depend on what is installed.
describe("detectInstalledProviderClis on this machine", () => {
  it("returns one consistent result per provider", async () => {
    const results = await detectInstalledProviderClis();
    console.table(results.map(({ id, installed, version, problem }) => ({ id, installed, version, problem })));

    expect(results.map((r) => r.id)).toEqual(["claude-code", "codex", "antigravity", "gemini-cli"]);
    for (const result of results) {
      if (!result.installed) expect(result.version).toBeNull();
      if (result.version) expect(result.installed).toBe(true);
    }
  });
});
