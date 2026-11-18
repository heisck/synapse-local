import { existsSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { ORT_FILES, VAD_FILES, copyVadAssets } from "../../scripts/copy-vad-assets.mjs";

describe("copyVadAssets", () => {
  it("copies all Silero VAD and ONNX Runtime Web assets into public/vad", async () => {
    const copied = await copyVadAssets();
    expect(copied).toEqual([...VAD_FILES, ...ORT_FILES]);
    for (const file of copied) {
      expect(existsSync(path.join(process.cwd(), "public", "vad", file))).toBe(true);
    }
  });
});
