import os from "node:os";
import path from "node:path";
import { defineConfig } from "vitest/config";

const testHome = path.join(os.tmpdir(), "synapse-local-tests", "home");

// Fast, free tests only. Tests that call real AI models live in model-tests/ (vitest.model-tests.config.ts).
export default defineConfig({
  resolve: { alias: { "@": path.resolve(__dirname, "src") } },
  // postcss.config.mjs names its plugin as a string, which Next reads but Vite does not. jsdom lays nothing out,
  // so component stylesheets (the mascot's) load with no PostCSS plugins at all.
  css: { postcss: { plugins: [] } },
  test: {
    include: ["tests/**/*.test.{ts,tsx}"],
    environment: "node",
    setupFiles: ["./vitest.setup.ts"],
    environmentOptions: {
      jsdom: {
        url: "http://localhost/",
      },
    },
    // Home, settings, data and cache all point at a temp folder, so no test ever reads or writes the real home.
    env: {
      HOME: testHome,
      USERPROFILE: testHome,
      XDG_CONFIG_HOME: path.join(testHome, ".config"),
      XDG_CACHE_HOME: path.join(testHome, ".cache"),
      XDG_DATA_HOME: path.join(testHome, ".local", "share"),
      XDG_STATE_HOME: path.join(testHome, ".local", "state"),
    },
  },
});
