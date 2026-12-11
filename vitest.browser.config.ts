import path from "node:path";
import tailwindcss from "@tailwindcss/postcss";
import { playwright } from "@vitest/browser-playwright";
import { defineConfig } from "vitest/config";

// Our React components in real Chromium with the app's own CSS: layout that jsdom cannot measure (fitting, centring,
// where the caption floats). Free and local, no model is called. Run with `npm run test:browser`.
export default defineConfig({
  resolve: { alias: { "@": path.resolve(__dirname, "src") } },
  // postcss.config.mjs names its plugin as a string, which Next reads but Vite does not.
  css: { postcss: { plugins: [tailwindcss()] } },
  // Scan every browser test for its packages before the first run: otherwise Vite finds new ones mid-run, reloads, and
  // the test file that pulled them in fails to import ("Failed to fetch dynamically imported module").
  optimizeDeps: { entries: ["browser-tests/**/*.{test,shots}.{ts,tsx}", "browser-tests/setup.ts"] },
  test: {
    // BOARD_SHOTS=1 (npm run shots:board) takes the screenshots in browser-tests/shots instead of running the tests.
    include: process.env.BOARD_SHOTS ? ["browser-tests/shots/*.shots.tsx"] : ["browser-tests/**/*.test.{ts,tsx}"],
    setupFiles: ["./browser-tests/setup.ts"],
    browser: {
      enabled: true,
      headless: true,
      provider: playwright(),
      instances: [{ browser: "chromium", viewport: { width: 1440, height: 900 } }],
    },
  },
});
