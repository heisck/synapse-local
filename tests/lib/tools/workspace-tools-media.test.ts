import { describe, expect, it, vi } from "vitest";
import { WorkspaceSessionStore } from "@/lib/tools/workspace-session-store";
import { executeWorkspaceTool, findVideoUrls } from "@/lib/tools/workspace-tools";

describe("find_images", () => {
  const base = { getActiveWorkstation: vi.fn(async () => null), setWorkstationPage: vi.fn(async () => null), processPage: vi.fn(), getUiState: () => new WorkspaceSessionStore().getState("s"), applyCommand: vi.fn() } as unknown as Parameters<typeof executeWorkspaceTool>[2];

  it("returns the pictures found for trimmed search words", async () => {
    const findImages = vi.fn(async () => [{ url: "https://upload.wikimedia.org/a.png", title: "a", size: "1x1", credit: "Wikimedia Commons", description: "" }]);
    const result = await executeWorkspaceTool("find_images", { query: "  human   heart " }, { ...base, findImages });
    expect(findImages).toHaveBeenCalledWith("human heart");
    expect(result).toMatchObject({ ok: true, result: { images: [{ url: "https://upload.wikimedia.org/a.png" }] } });
  });

  it("says when nothing was found, and fails clearly on empty words or a network error", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    expect((await executeWorkspaceTool("find_images", { query: "zzz" }, { ...base, findImages: vi.fn(async () => []) })).result.note).toMatch(/Nothing found/);
    expect((await executeWorkspaceTool("find_images", { query: " " }, { ...base, findImages: vi.fn() })).result.error).toMatch(/search words/);
    expect((await executeWorkspaceTool("find_images", { query: "x" }, { ...base, findImages: vi.fn(async () => { throw new Error("offline"); }) })).result.error).toMatch(/network/);
    vi.restoreAllMocks();
  });

  it("shows the model the thumbnails it could fetch, numbered in order, and still offers the others by words", async () => {
    vi.spyOn(console, "info").mockImplementation(() => {});
    const picture = (name: string) => ({ url: `https://upload.wikimedia.org/${name}.png`, title: name, size: "1x1", credit: "Wikimedia Commons", description: "" });
    const findImages = vi.fn(async () => [picture("a"), picture("b"), picture("c")]);
    const fetchThumbnail = vi.fn(async (url: string) => (url.includes("/b.") ? null : url.includes("/c.") ? Promise.reject(new Error("reset")) : "data:image/png;base64,QQ=="));
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const result = await executeWorkspaceTool("find_images", { query: "heart" }, { ...base, findImages, fetchThumbnail });
    expect(result.imageUrls).toEqual(["data:image/png;base64,QQ=="]);
    const images = result.result.images as Array<{ title: string; picture?: number }>;
    expect(images.map((image) => [image.title, image.picture])).toEqual([["a", 1], ["b", undefined], ["c", undefined]]);
    expect(result.result.note).toMatch(/Look at the 1 attached picture \(/);
    vi.restoreAllMocks();
  });

  it("sends no images and no look-note when no thumbnail could be fetched", async () => {
    vi.spyOn(console, "info").mockImplementation(() => {});
    const findImages = vi.fn(async () => [{ url: "https://upload.wikimedia.org/a.png", title: "a", size: "1x1", credit: "Wikimedia Commons", description: "" }]);
    const result = await executeWorkspaceTool("find_images", { query: "heart" }, { ...base, findImages, fetchThumbnail: vi.fn(async () => null) });
    expect(result.imageUrls).toBeUndefined();
    expect(result.result.note).toBeUndefined();
    vi.restoreAllMocks();
  });
});

describe("find_videos", () => {
  const base = { getActiveWorkstation: vi.fn(async () => null), setWorkstationPage: vi.fn(async () => null), processPage: vi.fn(), getUiState: () => new WorkspaceSessionStore().getState("s"), applyCommand: vi.fn() } as unknown as Parameters<typeof executeWorkspaceTool>[2];
  const clip = (name: string) => ({ url: `https://upload.wikimedia.org/${name}.480p.vp9.webm`, still: `https://upload.wikimedia.org/thumb/${name}.jpg`, seconds: 30, title: name, size: "1920x1080", credit: "Wikimedia Commons", description: "" });

  it("shows the model a still of each clip, numbered, and keeps each clip's playable url", async () => {
    vi.spyOn(console, "info").mockImplementation(() => {});
    const findVideos = vi.fn(async () => [clip("a"), clip("b")]);
    const fetchThumbnail = vi.fn(async (url: string) => (url.includes("/b.") ? null : "data:image/jpeg;base64,QQ=="));
    const result = await executeWorkspaceTool("find_videos", { query: "  heart   pumping " }, { ...base, findVideos, fetchThumbnail });
    expect(findVideos).toHaveBeenCalledWith("heart pumping");
    expect(fetchThumbnail).toHaveBeenCalledWith("https://upload.wikimedia.org/thumb/a.jpg");
    expect(result.imageUrls).toEqual(["data:image/jpeg;base64,QQ=="]);
    const videos = result.result.videos as Array<{ url: string; picture?: number }>;
    expect(videos.map((video) => [video.url, video.picture])).toEqual([["https://upload.wikimedia.org/a.480p.vp9.webm", 1], ["https://upload.wikimedia.org/b.480p.vp9.webm", undefined]]);
    expect(result.result.note).toMatch(/attached still \(/);
    vi.restoreAllMocks();
  });

  it("says when nothing was found, and fails clearly on empty words, no search or a network error", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    expect((await executeWorkspaceTool("find_videos", { query: "zzz" }, { ...base, findVideos: vi.fn(async () => []) })).result.note).toMatch(/Nothing found/);
    expect((await executeWorkspaceTool("find_videos", { query: " " }, { ...base, findVideos: vi.fn() })).result.error).toMatch(/search words/);
    expect((await executeWorkspaceTool("find_videos", { query: "x" }, base)).result.error).toMatch(/not available/);
    expect((await executeWorkspaceTool("find_videos", { query: "x" }, { ...base, findVideos: vi.fn(async () => { throw new Error("offline"); }) })).result.error).toMatch(/network/);
    vi.restoreAllMocks();
  });
});

describe("findVideoUrls", () => {
  it("finds video boxes and Video components inside ui specs, ignoring the rest", () => {
    expect(findVideoUrls([
      { id: "a", kind: "video", data: { url: "https://youtu.be/x" } },
      { id: "b", kind: "ui", data: { root: "v", elements: { v: { type: "Video", props: { url: "https://y" } }, t: { type: "Text", props: { text: "z" } } } } },
      { id: "c", kind: "text", content: "https://youtu.be/not-a-box" },
      null,
    ])).toEqual(["https://youtu.be/x", "https://y"]);
    expect(findVideoUrls("nope")).toEqual([]);
  });

  it("also finds the url of an update that leaves the kind out", () => {
    expect(findVideoUrls([{ id: "clip", data: { url: "https://youtu.be/ccccccccccc" } }])).toEqual(["https://youtu.be/ccccccccccc"]);
  });
});
