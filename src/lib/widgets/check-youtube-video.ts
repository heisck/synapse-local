export type YouTubeCheck = { ok: true; title?: string; unverified?: true } | { ok: false; error: string };

const OEMBED_TIMEOUT_MS = 5000;
const MAX_CACHED = 200;
const cache = new Map<string, YouTubeCheck>();

/**
 * Asks YouTube's oEmbed endpoint whether a video exists and may be embedded (decision 11), so a guessed or dead id is
 * refused while the model can still pick another. If YouTube can't be reached the video is allowed, marked unverified.
 */
export async function checkYouTubeVideo(id: string, fetchImpl: typeof fetch = fetch): Promise<YouTubeCheck> {
  const cached = cache.get(id);
  if (cached) return cached;
  const started = Date.now();
  let result: YouTubeCheck;
  try {
    const watch = `https://www.youtube.com/watch?v=${encodeURIComponent(id)}`;
    const response = await fetchImpl(`https://www.youtube.com/oembed?format=json&url=${encodeURIComponent(watch)}`, { signal: AbortSignal.timeout(OEMBED_TIMEOUT_MS) });
    if (response.ok) {
      const body = (await response.json().catch(() => ({}))) as { title?: unknown };
      result = { ok: true, ...(typeof body.title === "string" ? { title: body.title.slice(0, 200) } : {}) };
    } else if (response.status === 401 || response.status === 403) {
      result = { ok: false, error: `YouTube video ${id} does not allow embedding; pick another video.` };
    } else if (response.status === 404 || response.status === 400) {
      result = { ok: false, error: `YouTube video ${id} does not exist or is private; search again and use a real video link.` };
    } else {
      console.warn("[YouTubeCheck] unexpected status, allowing the video unverified", { id, status: response.status });
      return { ok: true, unverified: true };
    }
  } catch (error) {
    console.warn("[YouTubeCheck] YouTube unreachable, allowing the video unverified", { id, durationMs: Date.now() - started, error: error instanceof Error ? error.message : String(error) });
    return { ok: true, unverified: true };
  }
  console.info("[YouTubeCheck] checked", { id, ok: result.ok, durationMs: Date.now() - started });
  if (cache.size >= MAX_CACHED) cache.delete(cache.keys().next().value!);
  cache.set(id, result);
  return result;
}
