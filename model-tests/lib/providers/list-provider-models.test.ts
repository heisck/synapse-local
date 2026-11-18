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

// Runs the real `agy models` (free, needs network and a signed-in Antigravity).
describe.skipIf(!isInstalled("agy"))("listProviderModels against the real Antigravity CLI", () => {
  it("returns the CLI's model list with ids and labels", async () => {
    const list = await listProviderModels("antigravity", "agy");
    console.info("[model-test] Antigravity models", list?.models.map((model) => model.id));

    expect(list?.source).toBe("cli");
    expect(list!.models.length).toBeGreaterThan(0);
    for (const model of list!.models) expect(model.id).toMatch(/^[\w.-]+$/);
  });
});
