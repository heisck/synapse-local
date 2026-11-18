import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { PageAnalysis } from "@/lib/documents/document-types";
import { OCR_ENGINE_VERSION, PageCache } from "@/lib/documents/page-cache";

const SAMPLE: PageAnalysis = {
  page: 3,
  format: "pdf",
  size: { width: 1280, height: 720 },
  mode: "digital-fast",
  lines: [{ text: "Action Potential", position: { x: 0.1, y: 0.1, width: 0.4, height: 0.05 } }],
  elements: [{ id: "heading_1", type: "heading", text: "Action Potential", box: { x: 0.1, y: 0.1, width: 0.4, height: 0.05 } }],
  rawText: "Action Potential",
  timingsMs: { totalMs: 5 },
  rssMb: 90,
  peakMb: 92,
  engineVersion: OCR_ENGINE_VERSION,
};

describe("PageCache", () => {
  const dirs: string[] = [];

  afterEach(async () => {
    while (dirs.length) {
      await fs.rm(dirs.pop()!, { recursive: true, force: true });
    }
  });

  it("writes and reads compact page JSON and rejects mismatched engineVersion or corrupt JSON", async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "synapse-cache-"));
    dirs.push(dir);
    const cache = new PageCache(dir);
    const fp = "a".repeat(64);

    expect(await cache.get(fp, 3)).toBeNull();
    await cache.set(fp, 3, SAMPLE);

    const index = await cache.readIndex(fp, 21, 1);
    expect(index.pages).toHaveLength(20);
    expect(index.nextPage).toBe(21);
    expect(index.pages[0]).toEqual({ page: 1, processed: false });
    expect(index.pages[2]).toMatchObject({ processed: true, title: "Action Potential" });
    expect((await cache.readIndex(fp, 21, 21)).nextPage).toBeNull();

    const hit = await cache.get(fp, 3);
    expect(hit?.rawText).toBe("Action Potential");
    expect(await cache.get(fp, 3, { engineVersion: "older-v0" })).toBeNull();

    // Corrupt JSON does not throw
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    await fs.writeFile(path.join(dir, fp, "page-3.json"), "{corrupt", "utf-8");
    expect(await cache.get(fp, 3)).toBeNull();
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });
});
