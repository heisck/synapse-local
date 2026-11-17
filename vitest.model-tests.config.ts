import path from "node:path";
import { defineConfig } from "vitest/config";

// Tests that call real AI models, CLIs or the TTS engine: slow and they cost money. Run with `npm run test:models`.
// Standalone on purpose: mergeConfig would concatenate `include` and also run every fast test in tests/.
export default defineConfig({
  resolve: { alias: { "@": path.resolve(__dirname, "src") } },
  test: {
    include: ["model-tests/**/*.test.{ts,tsx}"],
    environment: "node",
    testTimeout: 120_000,
  },
});
