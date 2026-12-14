import { describe, expect, it } from "vitest";
import fastTestsConfig from "../vitest.config";
import modelTestsConfig from "../vitest.model-tests.config";

// mergeConfig joins include lists, so a model-tests config built on the fast one would also run every fast test,
// and a stray pattern in the fast config would spend money on every `npx vitest run` (phase 0 trap).
describe("vitest configs", () => {
  it("looks only inside tests/ in the default fast run, never in the paid model-tests/", () => {
    const include = fastTestsConfig.test?.include ?? [];
    expect(include.length).toBeGreaterThan(0);
    for (const pattern of include) expect(pattern.startsWith("tests/"), pattern).toBe(true);
  });

  it("looks only inside model-tests/ under npm run test:models", () => {
    const include = modelTestsConfig.test?.include ?? [];
    expect(include.length).toBeGreaterThan(0);
    for (const pattern of include) expect(pattern.startsWith("model-tests/"), pattern).toBe(true);
  });
});
