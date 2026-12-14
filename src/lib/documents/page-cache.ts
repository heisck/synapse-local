import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { writeFileAtomic } from "../files/write-file-atomic";
import type { PageAnalysis } from "./document-types";

export const OCR_ENGINE_VERSION = "synapse-local-ocr-v1";

interface CachedPageEnvelope {
  sourceFingerprint: string;
  engineVersion: string;
  neuralLabel: boolean;
  /** False when OCR ran without the layout labeller (Plan's quick read). Missing in older files: labelled. */
  labelled?: boolean;
  cachedAt: string;
  analysis: PageAnalysis;
}

function defaultCacheDir(): string {
  return process.env.SYNAPSE_CACHE_DIR?.trim() || path.join(os.homedir(), ".cache", "synapse-local", "pages");
}

function isSafeFingerprint(fingerprint: string): boolean {
  return /^[a-f0-9]{64}$/.test(fingerprint);
}

/** Stores only compact structured page JSON on disk (never duplicates original files or bitmaps). */
export class PageCache {
  readonly cacheDir: string;

  constructor(cacheDir: string = defaultCacheDir()) {
    this.cacheDir = cacheDir;
  }

  private pagePath(fingerprint: string, page: number): string {
    if (!isSafeFingerprint(fingerprint) || !Number.isSafeInteger(page) || page < 1) {
      throw new Error("[PageCache] Invalid cache key.");
    }
    return path.join(this.cacheDir, fingerprint, `page-${page}.json`);
  }

  async get(
    fingerprint: string,
    page: number,
    options: { requireNeural?: boolean; requireLabelled?: boolean; engineVersion?: string } = {},
  ): Promise<PageAnalysis | null> {
    const file = this.pagePath(fingerprint, page);
    let raw: string;
    try {
      raw = await fs.readFile(file, "utf-8");
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== "ENOENT") {
        console.warn("[PageCache] could not read a cached page; reading it again", {
          page,
          error: err instanceof Error ? err.message : String(err),
        });
      }
      return null;
    }

    try {
      const parsed = JSON.parse(raw) as Partial<CachedPageEnvelope>;
      const expectedVersion = options.engineVersion ?? OCR_ENGINE_VERSION;
      if (
        parsed.sourceFingerprint !== fingerprint ||
        parsed.engineVersion !== expectedVersion ||
        !parsed.analysis ||
        parsed.analysis.page !== page
      ) {
        return null;
      }
      if (options.requireNeural && !parsed.neuralLabel && parsed.analysis.mode === "digital-crop") {
        return null;
      }
      // The slide viewer needs the labelled layout; Plan's quick unlabelled read does not count for it.
      if (options.requireLabelled && parsed.labelled === false) {
        return null;
      }
      return parsed.analysis;
    } catch (err) {
      console.warn("[PageCache] ignoring corrupt cached page JSON", {
        page,
        error: err instanceof Error ? err.message : String(err),
      });
      return null;
    }
  }

  async readIndex(fingerprint: string, pageCount: number, startPage: number) {
    const endPage = Math.min(startPage + 19, pageCount);
    const pages = await Promise.all(Array.from({ length: endPage - startPage + 1 }, async (_, offset) => {
      const page = startPage + offset;
      const analysis = await this.get(fingerprint, page);
      if (!analysis || !Array.isArray(analysis.elements) || typeof analysis.rawText !== "string") {
        return { page, processed: false };
      }
      const title = analysis.elements.find((element) => element.type === "heading")?.text;
      return {
        page, processed: true,
        title: title?.slice(0, 100),
        types: [...new Set(analysis.elements.map((element) => element.type))],
        excerpt: analysis.rawText.replace(/\s+/g, " ").trim().slice(0, 180),
      };
    }));
    return { pageCount, pages, nextPage: endPage < pageCount ? endPage + 1 : null };
  }

  async set(fingerprint: string, page: number, analysis: PageAnalysis, neuralLabel = false, labelled = true): Promise<void> {
    const file = this.pagePath(fingerprint, page);
    const envelope: CachedPageEnvelope = {
      sourceFingerprint: fingerprint,
      engineVersion: analysis.engineVersion || OCR_ENGINE_VERSION,
      neuralLabel,
      labelled,
      cachedAt: new Date().toISOString(),
      analysis,
    };
    await writeFileAtomic(file, JSON.stringify(envelope));
  }
}

const GLOBAL_PAGE_CACHE_KEY = "__synapseLocalPageCache__";

export function getSharedPageCache(): PageCache {
  const g = globalThis as Record<string, unknown>;
  let cache = g[GLOBAL_PAGE_CACHE_KEY] as PageCache | undefined;
  if (!cache) {
    cache = new PageCache();
    g[GLOBAL_PAGE_CACHE_KEY] = cache;
  }
  return cache;
}
