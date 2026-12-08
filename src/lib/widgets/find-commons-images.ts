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
        credit: credit ? `Wikimedia Commons: ${credit}` : "Wikimedia Commons", description: plain(meta.ImageDescription?.value, 160) }];
    })
    .slice(0, FIND_IMAGES_MAX);
  console.info("[FindImages] searched Wikimedia Commons", { results: images.length, durationMs: Date.now() - startedAt });
  return images;
}
