import path from "node:path";
import { defineConfig } from "vitest/config";

// Replays real model output (replay-tests/corpus/) in a real browser against our own runtime: no model is called.
// Catches what unit tests can't: our code mishandling what models really write. Run with `npm run test:replay`.
export default defineConfig({
  resolve: { alias: { "@": path.resolve(__dirname, "src") } },
  test: {
    include: ["replay-tests/**/*.test.ts"],
    environment: "node",
    testTimeout: 60_000,
    hookTimeout: 60_000,
    maxConcurrency: 24,
  },
});
