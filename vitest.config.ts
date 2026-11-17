import path from "node:path";
import { defineConfig } from "vitest/config";

// Fast, free tests only. Tests that call real AI models live in model-tests/ (vitest.model-tests.config.ts).
export default defineConfig({
  resolve: { alias: { "@": path.resolve(__dirname, "src") } },
  test: {
    include: ["tests/**/*.test.{ts,tsx}"],
    environment: "node",
  },
});
