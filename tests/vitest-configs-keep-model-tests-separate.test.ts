import { describe, expect, it } from "vitest";
import fastTestsConfig from "../vitest.config";
import modelTestsConfig from "../vitest.model-tests.config";

describe("vitest configs", () => {
  it("runs only tests/ in the default fast run, never the paid model-tests/", () => {
    expect(fastTestsConfig.test?.include).toEqual(["tests/**/*.test.{ts,tsx}"]);
  });

  it("runs only model-tests/ under npm run test:models", () => {
    expect(modelTestsConfig.test?.include).toEqual(["model-tests/**/*.test.{ts,tsx}"]);
  });
});
