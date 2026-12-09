/**
 * Finds free teaching videos and animations on Wikimedia Commons, so a model without web search (or one that never
 * searches: haiku in every round 4 run) can still show a movement in motion. Only the search words leave the machine.
 */
import { plain, rankImagesForQuery, readImageDescription, shapeOf, type FoundImage } from "./find-commons-images";

export interface FoundVideo extends FoundImage {
  /** A still from the video (330 px), which the model looks at before choosing. */
  still: string;
  seconds: number;
}

const API = "https://commons.wikimedia.org/w/api.php";
const TIMEOUT_MS = 10_000;
const CACHE_MS = 60 * 60_000;
const CACHE_MAX = 50;
const found = new Map<string, { at: number; videos: FoundVideo[] }>();
export const FIND_VIDEOS_MAX = 3;
/** Shorter is a flicker; longer is a lecture, not a look at one movement. */
export const VIDEO_SECONDS = { min: 3, max: 600 } as const;
/** Chrome no longer plays Theora (.ogv), so the VP9 WebM copy Commons makes of every video is used, at most 720p. */
const PLAYABLE_HEIGHT = 720;
/**
 * Clips from research papers, named after the paper ("Reversing-Blood-Flows-Act-through-klf2a-to-…"): microscope
 * and scanner footage, rarely what a lesson wants (2026-12-09: 6 of 8 hits for "heart blood flow").
 */
const PAPER_CLIP = /^[\p{L}\p{N}]+(?:-[\p{L}\p{N}]+){5,}/u;

/** Forgets every remembered search (tests). */
export function clearFoundVideosCache(): void {
  found.clear();
}

type Derivative = { src?: unknown; type?: unknown; height?: unknown };

/** The VP9 WebM copy closest to 720p without going over (else the smallest), or a WebM original; null if none. */
export function pickPlayableUrl(original: { url?: unknown; mime?: unknown }, derivatives: Derivative[] = []): string | null {
  const vp9 = derivatives
    .filter((d) => typeof d.src === "string" && d.src.startsWith("https://") && /^video\/webm/.test(String(d.type)) && /vp9/.test(String(d.type)))
    .map((d) => ({ src: String(d.src).split("?")[0], height: Number(d.height) || 0 }))
    .sort((a, b) => a.height - b.height);
  const fitting = vp9.filter((d) => d.height <= PLAYABLE_HEIGHT);
  const best = fitting.at(-1) ?? vp9[0];
  if (best) return best.src;
  const url = typeof original.url === "string" ? original.url.split("?")[0] : "";
  return url.startsWith("https://") && original.mime === "video/webm" ? url : null;
}

export async function findCommonsVideos(query: string, fetchImpl: typeof fetch = fetch): Promise<FoundVideo[]> {
  const key = query.trim().toLowerCase().replace(/\s+/g, " ");
  const remembered = found.get(key);
  if (remembered && Date.now() - remembered.at < CACHE_MS) {
    console.info("[FindVideos] reused an earlier search", { results: remembered.videos.length });
    return remembered.videos;
  }
  const params = new URLSearchParams({
    action: "query", format: "json", formatversion: "2", generator: "search", gsrnamespace: "6", gsrlimit: String(FIND_VIDEOS_MAX * 4),
    gsrsearch: `${query} filetype:video`, prop: "videoinfo", viprop: "url|size|mime|derivatives|extmetadata", viurlwidth: "330",
    viextmetadatafilter: "Artist|LicenseShortName|ImageDescription",
  });
  const startedAt = Date.now();
  const response = await fetchImpl(`${API}?${params}`, { headers: { "User-Agent": "SynapseLocal/0.1 (local tutoring app)" }, signal: AbortSignal.timeout(TIMEOUT_MS) });
  if (!response.ok) throw new Error(`Wikimedia Commons answered ${response.status}.`);
  const body = (await response.json()) as { query?: { pages?: Array<{ title?: string; index?: number; videoinfo?: Array<Record<string, unknown>> }> } };
  const searched = (body.query?.pages ?? [])
    .sort((a, b) => (a.index ?? 0) - (b.index ?? 0))
    .flatMap((page) => {
      const info = page.videoinfo?.[0];
      if (!info) return [];
      const seconds = Number(info.duration);
      if (!(seconds >= VIDEO_SECONDS.min && seconds <= VIDEO_SECONDS.max)) return [];
      const url = pickPlayableUrl(info, Array.isArray(info.derivatives) ? (info.derivatives as Derivative[]) : []);
      const still = typeof info.thumburl === "string" ? info.thumburl.split("?")[0] : "";
      if (!url || !still.startsWith("https://")) return [];
      const meta = (info.extmetadata ?? {}) as Record<string, { value?: unknown }>;
      const credit = [plain(meta.Artist?.value, 60), plain(meta.LicenseShortName?.value, 30)].filter(Boolean).join(", ");
      const width = Number(info.width), height = Number(info.height);
      const shape = shapeOf(width, height);
      return [{ url, still, seconds: Math.round(seconds), title: (page.title ?? "").replace(/^File:/, "").slice(0, 100), size: `${width}x${height}`,
        credit: credit ? `Wikimedia Commons: ${credit}` : "Wikimedia Commons", description: readImageDescription(meta.ImageDescription?.value),
        ...(shape ? { shape } : {}), pixels: [width, height] as [number, number] }];
    });
  // Ranked as pictures are, then research-paper clips after the rest (a stable sort keeps the order within each).
  const ranked = rankImagesForQuery(searched, query).sort((a, b) => Number(PAPER_CLIP.test(a.title)) - Number(PAPER_CLIP.test(b.title)));
  const videos: FoundVideo[] = ranked.slice(0, FIND_VIDEOS_MAX).map((video) => {
    const shown: FoundVideo & { pixels?: unknown } = { ...video };
    delete shown.pixels;
    return shown;
  });
  console.info("[FindVideos] searched Wikimedia Commons", { query, searched: searched.length, results: videos.map((video) => video.title), durationMs: Date.now() - startedAt });
  found.delete(key);
  found.set(key, { at: Date.now(), videos });
  if (found.size > CACHE_MAX) found.delete(found.keys().next().value!);
  return videos;
}
