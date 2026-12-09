import { afterEach, describe, expect, it, vi } from "vitest";
import { clearFoundVideosCache, findCommonsVideos, pickPlayableUrl, FIND_VIDEOS_MAX } from "@/lib/widgets/find-commons-videos";

const vp9 = (name: string, height: number) => ({ src: `https://upload.wikimedia.org/transcoded/${name}.${height}p.vp9.webm`, type: 'video/webm; codecs="vp9, opus"', height });
const page = (index: number, title: string, overrides: Record<string, unknown> = {}) => ({
  title: `File:${title}`, index,
  videoinfo: [{ url: `https://upload.wikimedia.org/${title}`, thumburl: `https://upload.wikimedia.org/thumb/${title}.jpg?x=1`, mime: "application/ogg", width: 1920, height: 1080, duration: 90.4,
    derivatives: [vp9(title, 240), vp9(title, 480), vp9(title, 720), vp9(title, 1080)],
    extmetadata: { Artist: { value: "<b>Blausen</b>" }, LicenseShortName: { value: "CC BY 3.0" }, ImageDescription: { value: "Blood flow through the heart" } }, ...overrides }],
});
const answer = (pages: unknown[], status = 200) => vi.fn(async () => new Response(JSON.stringify({ query: { pages } }), { status }));

afterEach(() => {
  vi.restoreAllMocks();
  clearFoundVideosCache();
});

describe("findCommonsVideos", () => {
  it("returns a playable 720p WebM copy, a still, the length and a plain credit", async () => {
    vi.spyOn(console, "info").mockImplementation(() => {});
    const fetchImpl = answer([page(1, "Heart blood flow.ogv")]);
    const [video] = await findCommonsVideos("heart blood flow", fetchImpl as unknown as typeof fetch);
    expect(video).toMatchObject({
      url: "https://upload.wikimedia.org/transcoded/Heart blood flow.ogv.720p.vp9.webm", still: "https://upload.wikimedia.org/thumb/Heart blood flow.ogv.jpg",
      seconds: 90, size: "1920x1080", credit: "Wikimedia Commons: Blausen, CC BY 3.0", description: "Blood flow through the heart", title: "Heart blood flow.ogv",
    });
    expect(video).not.toHaveProperty("pixels");
    const url = new URL(String((fetchImpl.mock.calls[0] as unknown[])[0]));
    expect(url.searchParams.get("gsrsearch")).toBe("heart blood flow filetype:video");
    expect(url.searchParams.get("prop")).toBe("videoinfo");
  });

  it("drops clips too short or too long, and ones with no playable copy or no still", async () => {
    vi.spyOn(console, "info").mockImplementation(() => {});
    const pages = [
      page(1, "Heart flicker.ogv", { duration: 1 }),
      page(2, "Heart lecture.ogv", { duration: 3600 }),
      page(3, "Heart theora.ogv", { derivatives: [{ src: "https://upload.wikimedia.org/x.ogv", type: "video/ogg; codecs=theora", height: 480 }] }),
      page(4, "Heart nostill.ogv", { thumburl: undefined }),
      page(5, "Heart good.webm"),
    ];
    const videos = await findCommonsVideos("heart", answer(pages) as unknown as typeof fetch);
    expect(videos.map((video) => video.title)).toEqual(["Heart good.webm"]);
  });

  it("puts research-paper clips after the rest and keeps at most the maximum", async () => {
    vi.spyOn(console, "info").mockImplementation(() => {});
    const pages = [
      page(1, "Reversing-Blood-Flows-Act-through-klf2a-to-Ensure-Normal-Heart.ogv"),
      page(2, "Heart pumping animation.webm"),
      page(3, "Heart pumping 3D.webm"),
      page(4, "Heart pumping CG.webm"),
    ];
    const videos = await findCommonsVideos("heart pumping", answer(pages) as unknown as typeof fetch);
    expect(videos).toHaveLength(FIND_VIDEOS_MAX);
    expect(videos.map((video) => video.title)).not.toContain(pages[0].title.replace("File:", ""));
  });

  it("reuses a search for the same words and fails clearly when Commons errors", async () => {
    vi.spyOn(console, "info").mockImplementation(() => {});
    const fetchImpl = answer([page(1, "Heart.webm")]);
    await findCommonsVideos("Heart ", fetchImpl as unknown as typeof fetch);
    await findCommonsVideos("heart", fetchImpl as unknown as typeof fetch);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    await expect(findCommonsVideos("lungs", answer([], 503) as unknown as typeof fetch)).rejects.toThrow(/503/);
  });
});

describe("pickPlayableUrl", () => {
  it("picks the largest VP9 copy at or under 720p, else the smallest, else a WebM original", () => {
    expect(pickPlayableUrl({}, [vp9("a", 1080), vp9("a", 480)])).toMatch(/480p/);
    expect(pickPlayableUrl({}, [vp9("a", 1080), vp9("a", 2160)])).toMatch(/1080p/);
    expect(pickPlayableUrl({ url: "https://upload.wikimedia.org/a.webm", mime: "video/webm" }, [])).toBe("https://upload.wikimedia.org/a.webm");
    expect(pickPlayableUrl({ url: "https://upload.wikimedia.org/a.ogv", mime: "application/ogg" }, [])).toBeNull();
    expect(pickPlayableUrl({}, [{ ...vp9("a", 480), src: "http://insecure/a.webm" }])).toBeNull();
  });
});
