import { afterEach, describe, expect, it, vi } from "vitest";
import { checkYouTubeVideo } from "@/lib/widgets/check-youtube-video";

const reply = (status: number, body: unknown = {}) => vi.fn(async () => new Response(JSON.stringify(body), { status }));
let next = 0;
// Results are cached per id, so each test uses fresh ids.
const freshId = () => `vid${String(next++).padStart(8, "0")}`;

afterEach(() => vi.restoreAllMocks());

describe("checkYouTubeVideo", () => {
  it("accepts a video YouTube knows, with its title, asking the oEmbed endpoint", async () => {
    vi.spyOn(console, "info").mockImplementation(() => {});
    const fetchImpl = reply(200, { title: "How the heart works" });
    const id = freshId();
    expect(await checkYouTubeVideo(id, fetchImpl as unknown as typeof fetch)).toEqual({ ok: true, title: "How the heart works" });
    const url = new URL(String((fetchImpl.mock.calls[0] as unknown[])[0]));
    expect(url.origin + url.pathname).toBe("https://www.youtube.com/oembed");
    expect(url.searchParams.get("url")).toBe(`https://www.youtube.com/watch?v=${id}`);
  });

  it("refuses a missing video and one that may not be embedded, telling the model what to do", async () => {
    vi.spyOn(console, "info").mockImplementation(() => {});
    const missing = await checkYouTubeVideo(freshId(), reply(404) as unknown as typeof fetch);
    expect(!missing.ok && missing.error).toContain("does not exist");
    const blocked = await checkYouTubeVideo(freshId(), reply(401) as unknown as typeof fetch);
    expect(!blocked.ok && blocked.error).toContain("does not allow embedding");
  });

  it("allows the video, unverified and uncached, when YouTube can't be reached", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const id = freshId();
    const offline = vi.fn(async () => { throw new TypeError("fetch failed"); });
    expect(await checkYouTubeVideo(id, offline as unknown as typeof fetch)).toEqual({ ok: true, unverified: true });
    expect(warn).toHaveBeenCalled();
    vi.spyOn(console, "info").mockImplementation(() => {});
    const online = reply(404);
    expect((await checkYouTubeVideo(id, online as unknown as typeof fetch)).ok).toBe(false);
  });

  it("asks YouTube only once per video", async () => {
    vi.spyOn(console, "info").mockImplementation(() => {});
    const fetchImpl = reply(200, {});
    const id = freshId();
    await checkYouTubeVideo(id, fetchImpl as unknown as typeof fetch);
    await checkYouTubeVideo(id, fetchImpl as unknown as typeof fetch);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });
});
