import os from "node:os";
import path from "node:path";
import { defineConfig } from "vitest/config";

// Fast, free tests only. Tests that call real AI models live in model-tests/ (vitest.model-tests.config.ts).
export default defineConfig({
  resolve: { alias: { "@": path.resolve(__dirname, "src") } },
  test: {
    include: ["tests/**/*.test.{ts,tsx}"],
    environment: "node",
    setupFiles: ["./vitest.setup.ts"],
    environmentOptions: {
      jsdom: {
        url: "http://localhost/",
      },
    },
    // Settings and cache go to a temp folder, so no test ever touches the real ~/.config or ~/.cache.
    env: {
      XDG_CONFIG_HOME: path.join(os.tmpdir(), "synapse-local-tests", "config"),
      XDG_CACHE_HOME: path.join(os.tmpdir(), "synapse-local-tests", "cache"),
    },
  },
});
