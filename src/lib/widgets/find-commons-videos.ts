/**
 * Finds free teaching videos and animations on Wikimedia Commons, so a model without web search (or one that never
 * searches: haiku in every round 4 run) can still show a movement in motion. Only the search words leave the machine.
 */
import { rankImagesForQuery, readCommonsFile, searchCommons, type FoundImage } from "./find-commons-images";

export interface FoundVideo extends FoundImage {
  /** A still from the video (330 px), which the model looks at before choosing. */
  still: string;
  seconds: number;
}

const CACHE_MAX = 50;
const found = new Map<string, { at: number; results: FoundVideo[] }>();
export const FIND_VIDEOS_MAX = 3;
/** Shorter is a flicker; longer is a lecture, not a look at one movement. */
const VIDEO_SECONDS = { min: 3, max: 600 } as const;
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

export function findCommonsVideos(query: string, fetchImpl: typeof fetch = fetch): Promise<FoundVideo[]> {
  return searchCommons<FoundVideo>({
    query, logPrefix: "[FindVideos]", cache: found, cacheMax: CACHE_MAX, max: FIND_VIDEOS_MAX,
    params: {
      gsrlimit: String(FIND_VIDEOS_MAX * 4), gsrsearch: `${query} filetype:video`, prop: "videoinfo", viprop: "url|size|mime|derivatives|extmetadata",
      viurlwidth: "330", viextmetadatafilter: "Artist|LicenseShortName|ImageDescription",
    },
    readPage: (page) => {
      const info = page.videoinfo?.[0];
      if (!info) return null;
      const seconds = Number(info.duration);
      if (!(seconds >= VIDEO_SECONDS.min && seconds <= VIDEO_SECONDS.max)) return null;
      const url = pickPlayableUrl(info, Array.isArray(info.derivatives) ? (info.derivatives as Derivative[]) : []);
      const still = typeof info.thumburl === "string" ? info.thumburl.split("?")[0] : "";
      if (!url || !still.startsWith("https://")) return null;
      return { url, still, seconds: Math.round(seconds), ...readCommonsFile(page, info) };
    },
    // Ranked as pictures are, then research-paper clips after the rest (a stable sort keeps the order within each).
    rank: (videos) => rankImagesForQuery(videos, query).sort((a, b) => Number(PAPER_CLIP.test(a.title)) - Number(PAPER_CLIP.test(b.title))),
  }, fetchImpl);
}
