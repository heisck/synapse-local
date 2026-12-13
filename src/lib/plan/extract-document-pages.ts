import { getSharedDocHelperClient, type DocHelperClient } from "../documents/doc-helper-client";
import type { PageAnalysis } from "../documents/document-types";
import { getSharedPageCache, type PageCache } from "../documents/page-cache";
import type { WorkstationRecord } from "../workstations/workstation-store";

export interface ExtractedSlidePage {
  page: number;
  title: string;
  text: string;
  hasDiagram: boolean;
  mode: PageAnalysis["mode"];
  fromCache: boolean;
}

export interface ExtractPagesOptions {
  startPage?: number;
  endPage?: number;
  docHelper?: Pick<DocHelperClient, "processPage">;
  cache?: PageCache;
  signal?: AbortSignal;
  onPageDone?: (info: { page: number; completed: number; total: number; fromCache: boolean }) => void;
}

/** Derives a clean, readable slide title from cached/extracted elements or the first non-empty line. */
export function derivePageTitle(analysis: PageAnalysis): string {
  const heading = analysis.elements.find((el) => el.type === "heading" && el.text.trim())?.text.trim();
  if (heading) return heading.slice(0, 120);
  const firstLine = analysis.rawText
    .split(/\r?\n/)
    .map((line) => line.trim())
    .find((line) => line.length >= 2);
  return (firstLine ?? `Slide ${analysis.page}`).slice(0, 120);
}

/** Whether a page likely holds a visual diagram, chart, or figure worth inspecting visually when authoring a lesson. */
export function pageHasDiagram(analysis: PageAnalysis): boolean {
  if (typeof analysis.hasDiagram === "boolean") return analysis.hasDiagram;
  if (typeof analysis.vectorPathCount === "number" && analysis.vectorPathCount > 25) return true;
  return analysis.elements.some((el) => el.type === "diagram" || el.type === "picture" || el.type === "chart");
}

/** Formats a page's extracted text & element labels into compact structured text for the map & lesson prompts. */
export function formatExtractedPageText(analysis: PageAnalysis): string {
  const parts: string[] = [];
  const raw = analysis.rawText.trim();
  if (raw) parts.push(raw);
  const tables = analysis.elements.filter((el) => el.type === "table" && el.text.trim());
  for (const table of tables) {
    if (!raw.includes(table.text.slice(0, 40))) {
      parts.push(`[Table]\n${table.text.trim()}`);
    }
  }
  const diagrams = analysis.elements.filter(
    (el) => (el.type === "diagram" || el.type === "chart") && el.text.trim(),
  );
  for (const diagram of diagrams) {
    if (!raw.includes(diagram.text.slice(0, 40))) {
      parts.push(`[Diagram labels]\n${diagram.text.trim()}`);
    }
  }
  return parts.join("\n\n").trim();
}

/**
 * Extracts a contiguous range of slides (PDF, PPTX, or image) sequentially through DocHelper,
 * reusing and populating the shared PageCache so Voice Mode and Plan Mode never OCR a slide twice.
 * Uses `skipLabeller: true` so scanned pages run ~4x faster without DocLayout bounding boxes.
 */
export async function extractDocumentPages(
  workstation: Pick<WorkstationRecord, "id" | "name" | "filePath" | "fingerprint" | "pageCount">,
  options: ExtractPagesOptions = {},
): Promise<ExtractedSlidePage[]> {
  const docHelper = options.docHelper ?? getSharedDocHelperClient();
  const cache = options.cache ?? getSharedPageCache();
  const totalPages = Math.max(1, workstation.pageCount);
  const start = Math.max(1, Math.min(totalPages, Math.trunc(options.startPage ?? 1)));
  const end = Math.max(start, Math.min(totalPages, Math.trunc(options.endPage ?? totalPages)));
  const windowSize = end - start + 1;
  const startedAt = Date.now();
  const out: ExtractedSlidePage[] = [];

  for (let page = start; page <= end; page++) {
    if (options.signal?.aborted) {
      throw new DOMException("Plan extraction cancelled.", "AbortError");
    }
    let fromCache = false;
    let analysis = await cache.get(workstation.fingerprint, page);
    if (analysis) {
      fromCache = true;
    } else {
      analysis = await docHelper.processPage(workstation.filePath, page, {
        neuralLabel: false,
        skipLabeller: true,
        signal: options.signal,
      });
      await cache.set(workstation.fingerprint, page, analysis, false);
    }

    out.push({
      page,
      title: derivePageTitle(analysis),
      text: formatExtractedPageText(analysis),
      hasDiagram: pageHasDiagram(analysis),
      mode: analysis.mode,
      fromCache,
    });
    options.onPageDone?.({
      page,
      completed: out.length,
      total: windowSize,
      fromCache,
    });
  }

  console.info("[PlanExtract] extracted page window", {
    fileName: workstation.name,
    startPage: start,
    endPage: end,
    cached: out.filter((p) => p.fromCache).length,
    diagrams: out.filter((p) => p.hasDiagram).length,
    durationMs: Date.now() - startedAt,
  });
  return out;
}
