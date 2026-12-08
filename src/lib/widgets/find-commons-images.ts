/**
 * Finds real, loadable pictures on Wikimedia Commons for a topic, with their credit, so the model never has to guess
 * an image URL (small models invent them). Only the search words leave the machine.
 */
export interface FoundImage { url: string; title: string; size: string; credit: string; description: string }

const API = "https://commons.wikimedia.org/w/api.php";
const TIMEOUT_MS = 6_000;
export const FIND_IMAGES_MAX = 6;

const plain = (html: unknown, max: number) =>
  typeof html === "string" ? html.replace(/<[^>]*>/g, " ").replace(/&[a-z#0-9]+;/gi, " ").replace(/\s+/g, " ").trim().slice(0, max) : "";

/** A short description, or a longer one when it holds a numbered key: "1. Right atrium; 2. Left atrium; …". */
export const DESCRIPTION_CHARS = { usual: 160, withKey: 700 } as const;
const HAS_NUMBERED_KEY = /(?:^|[\s;:])1\s*[.):=-]\s*\S[\s\S]*?(?:^|[\s;])2\s*[.):=-]\s*\S/;

/**
 * A picture's description as plain text. List items are kept apart ("; ") and items of a numbered list get their
 * numbers. A numbered diagram's key usually comes after the first 160 characters, and a model given only part of it
 * fills in the rest from memory (2026-12-08: haiku keyed "Heart numlabels.svg" from 4 of its 13 entries), so a
 * description that holds a numbered key is kept up to 700 characters.
 */
export function readImageDescription(html: unknown): string {
  if (typeof html !== "string") return "";
  let inOrderedList = false;
  let item = 0;
  const marked = html.replace(/<(\/?)(ol|ul|li|dd|dt|br|p|div)\b[^>]*>/gi, (_tag, closing: string, name: string) => {
    const tag = name.toLowerCase();
    if (tag === "ol") {
      inOrderedList = !closing;
      item = 0;
      return " ";
    }
    if (closing || tag === "ul") return " ";
    if (tag === "li" && inOrderedList) return `; ${++item}. `;
    return "; ";
  });
  const text = plain(marked, 4_000).replace(/^[;\s]+/, "").replace(/\s*;\s*(;\s*)+/g, "; ").replace(/\s+;/g, ";");
  return text.slice(0, HAS_NUMBERED_KEY.test(text) ? DESCRIPTION_CHARS.withKey : DESCRIPTION_CHARS.usual).trim();
}

export async function findCommonsImages(query: string, fetchImpl: typeof fetch = fetch): Promise<FoundImage[]> {
  const params = new URLSearchParams({
    action: "query", format: "json", formatversion: "2", generator: "search", gsrnamespace: "6", gsrlimit: String(FIND_IMAGES_MAX * 2),
    gsrsearch: `${query} filetype:bitmap|drawing`, prop: "imageinfo", iiprop: "url|extmetadata|size|mime", iiurlwidth: "960",
    iiextmetadatafilter: "Artist|LicenseShortName|ImageDescription",
  });
  const startedAt = Date.now();
  const response = await fetchImpl(`${API}?${params}`, { headers: { "User-Agent": "SynapseLocal/0.1 (local tutoring app)" }, signal: AbortSignal.timeout(TIMEOUT_MS) });
  if (!response.ok) throw new Error(`Wikimedia Commons answered ${response.status}.`);
  const body = (await response.json()) as { query?: { pages?: Array<{ title?: string; index?: number; imageinfo?: Array<Record<string, unknown>> }> } };
  const images = (body.query?.pages ?? [])
    .sort((a, b) => (a.index ?? 0) - (b.index ?? 0))
    .flatMap((page) => {
      const info = page.imageinfo?.[0];
      const meta = (info?.extmetadata ?? {}) as Record<string, { value?: unknown }>;
      const url = typeof info?.thumburl === "string" ? info.thumburl : typeof info?.url === "string" ? info.url : "";
      if (!url.startsWith("https://") || !String(info?.mime ?? "").startsWith("image/")) return [];
      const credit = [plain(meta.Artist?.value, 60), plain(meta.LicenseShortName?.value, 30)].filter(Boolean).join(", ");
      return [{ url, title: (page.title ?? "").replace(/^File:/, "").slice(0, 100), size: `${info?.width}x${info?.height}`,
        credit: credit ? `Wikimedia Commons: ${credit}` : "Wikimedia Commons", description: readImageDescription(meta.ImageDescription?.value) }];
    })
    .slice(0, FIND_IMAGES_MAX);
  console.info("[FindImages] searched Wikimedia Commons", { results: images.length, durationMs: Date.now() - startedAt });
  return images;
}
