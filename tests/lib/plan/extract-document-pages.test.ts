import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { PageAnalysis } from "@/lib/documents/document-types";
import { PageCache } from "@/lib/documents/page-cache";
import {
  derivePageTitle,
  extractDocumentPages,
  pageHasDiagram,
} from "@/lib/plan/extract-document-pages";

const FINGERPRINT = "a".repeat(64);

function makeAnalysis(page: number, overrides: Partial<PageAnalysis> = {}): PageAnalysis {
  return {
    page,
    format: "pdf",
    size: { width: 1280, height: 720 },
    mode: "digital-fast",
    lines: [],
    elements: [{ id: "heading_1", type: "heading", text: `Slide ${page} Heading`, box: { x: 0, y: 0, width: 1, height: 0.1 } }],
    rawText: `Slide ${page} Heading\nBody content for page ${page}.`,
    timingsMs: { totalMs: 4 },
    rssMb: 90,
    peakMb: 95,
    engineVersion: "synapse-local-ocr-v1",
    ...overrides,
  };
}

describe("extractDocumentPages", () => {
  const tempDirs: string[] = [];

  afterEach(async () => {
    while (tempDirs.length) {
      await fs.rm(tempDirs.pop()!, { recursive: true, force: true });
    }
  });

  it("extracts pages sequentially with skipLabeller and reuses the shared disk PageCache", async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "synapse-plan-extract-"));
    tempDirs.push(dir);
    const cache = new PageCache(dir);
    await cache.set(FINGERPRINT, 1, makeAnalysis(1), false);

    const processPage = vi.fn(async (_fp: string, page: number) =>
      makeAnalysis(page, { vectorPathCount: page === 2 ? 40 : 2, hasDiagram: page === 2 }),
    );
    const donePages: number[] = [];

    const results = await extractDocumentPages(
      { id: "ws-1", name: "Intro.pptx", filePath: "/tmp/Intro.pptx", fingerprint: FINGERPRINT, pageCount: 3 },
      {
        startPage: 1,
        endPage: 3,
        cache,
        docHelper: { processPage },
        onPageDone: ({ page }) => donePages.push(page),
      },
    );

    expect(results.map((r) => r.page)).toEqual([1, 2, 3]);
    expect(results[0].fromCache).toBe(true);
    expect(results[1].fromCache).toBe(false);
    expect(results[1].hasDiagram).toBe(true);
    expect(results[2].hasDiagram).toBe(false);
    expect(donePages).toEqual([1, 2, 3]);
    expect(processPage).toHaveBeenCalledTimes(2);
    expect(processPage).toHaveBeenCalledWith(
      "/tmp/Intro.pptx",
      2,
      expect.objectContaining({ neuralLabel: false, skipLabeller: true }),
    );
    // Page 2 and 3 should now be cached on disk for Voice Mode too.
    expect(await cache.get(FINGERPRINT, 2)).not.toBeNull();
    expect(await cache.get(FINGERPRINT, 3)).not.toBeNull();
  });

  it("detects diagrams from vector paths, diagram elements, or explicit flags and derives titles cleanly", () => {
    expect(pageHasDiagram(makeAnalysis(1, { vectorPathCount: 30 }))).toBe(true);
    expect(pageHasDiagram(makeAnalysis(1, { elements: [{ id: "diagram_1", type: "diagram", text: "A->B", box: { x: 0, y: 0, width: 1, height: 1 } }] }))).toBe(true);
    expect(pageHasDiagram(makeAnalysis(1, { hasDiagram: false, vectorPathCount: 5 }))).toBe(false);
    expect(derivePageTitle(makeAnalysis(4, { elements: [], rawText: "\n  Recursion Basics \nDetail" }))).toBe("Recursion Basics");
  });

  it("aborts immediately when signal is already aborted", async () => {
    const controller = new AbortController();
    controller.abort();
    const processPage = vi.fn();

    await expect(
      extractDocumentPages(
        { id: "ws-1", name: "Deck.pdf", filePath: "/tmp/Deck.pdf", fingerprint: FINGERPRINT, pageCount: 2 },
        { docHelper: { processPage }, signal: controller.signal },
      ),
    ).rejects.toThrow("cancelled");
    expect(processPage).not.toHaveBeenCalled();
  });
});
