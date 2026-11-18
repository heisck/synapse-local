import { execFileSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import { listProviderModels } from "@/lib/providers/list-provider-models";

function isInstalled(command: string) {
  try {
    execFileSync(command, ["--version"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
}

// Runs the real `codex debug models` (free, no model call).
describe.skipIf(!isInstalled("codex"))("listProviderModels against the real Codex CLI", () => {
  it("returns the CLI's model list with ids and labels", async () => {
    const list = await listProviderModels("codex", "codex");
    console.info("[model-test] Codex models", list?.models.map((model) => model.id));

    expect(list?.source).toBe("cli");
    expect(list!.models.length).toBeGreaterThan(0);
    for (const model of list!.models) expect(model.id).toMatch(/^[\w.-]+$/);
  });
});
