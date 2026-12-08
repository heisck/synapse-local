import { afterEach, describe, expect, it, vi } from "vitest";
import { clearFoundImagesCache, DESCRIPTION_CHARS, findCommonsImages, readImageDescription, FIND_IMAGES_MAX } from "@/lib/widgets/find-commons-images";

const page = (index: number, overrides: Record<string, unknown> = {}) => ({
  title: `File:Heart ${index}.svg`, index,
  imageinfo: [{ thumburl: `https://upload.wikimedia.org/thumb/heart-${index}.png`, url: `https://upload.wikimedia.org/heart-${index}.svg`, mime: "image/svg+xml", width: 900, height: 700,
    extmetadata: { Artist: { value: '<a href="//x">ZooFari</a>' }, LicenseShortName: { value: "CC BY-SA 3.0" }, ImageDescription: { value: "<p>Diagram of the &amp; heart</p>" } }, ...overrides }],
});
const answer = (pages: unknown[], status = 200) => vi.fn(async () => new Response(JSON.stringify({ query: { pages } }), { status }));

afterEach(() => {
  vi.restoreAllMocks();
  clearFoundImagesCache();
});

describe("findCommonsImages", () => {
  it("returns working thumbnails in search order with a plain-text credit", async () => {
    vi.spyOn(console, "info").mockImplementation(() => {});
    const fetchImpl = answer([page(2), page(1)]);
    const images = await findCommonsImages("human heart", fetchImpl as unknown as typeof fetch);
    expect(images.map((image) => image.title)).toEqual(["Heart 1.svg", "Heart 2.svg"]);
    expect(images[0]).toMatchObject({ url: "https://upload.wikimedia.org/thumb/heart-1.png", size: "900x700", credit: "Wikimedia Commons: ZooFari, CC BY-SA 3.0", description: "Diagram of the heart" });
    const url = new URL(String((fetchImpl.mock.calls[0] as unknown[])[0]));
    expect(url.searchParams.get("gsrsearch")).toBe("human heart filetype:bitmap|drawing");
  });

  it("drops non-images and non-https links, and caps the list", async () => {
    vi.spyOn(console, "info").mockImplementation(() => {});
    const pages = [page(0, { mime: "application/pdf" }), page(1, { thumburl: "http://x/a.png", url: "http://x/a.png" }), ...Array.from({ length: 10 }, (_, i) => page(i + 2))];
    const images = await findCommonsImages("q", answer(pages) as unknown as typeof fetch);
    expect(images).toHaveLength(FIND_IMAGES_MAX);
    expect(images.every((image) => image.url.startsWith("https://"))).toBe(true);
  });

  it("answers the same search again from memory, ignoring case and spacing, but searches anew for other words", async () => {
    vi.spyOn(console, "info").mockImplementation(() => {});
    const fetchImpl = answer([page(1)]);
    const first = await findCommonsImages("Animal cell", fetchImpl as unknown as typeof fetch);
    expect(await findCommonsImages("  animal   CELL ", fetchImpl as unknown as typeof fetch)).toEqual(first);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    await findCommonsImages("plant cell", fetchImpl as unknown as typeof fetch);
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it("does not remember a failed search, so asking again tries Commons again", async () => {
    vi.spyOn(console, "info").mockImplementation(() => {});
    await expect(findCommonsImages("heart", answer([], 503) as unknown as typeof fetch)).rejects.toThrow();
    const working = answer([page(1)]);
    expect(await findCommonsImages("heart", working as unknown as typeof fetch)).toHaveLength(1);
    expect(working).toHaveBeenCalledTimes(1);
  });

  it("throws a clear error when Commons fails", async () => {
    await expect(findCommonsImages("q", answer([], 503) as unknown as typeof fetch)).rejects.toThrow("Wikimedia Commons answered 503.");
  });
});

describe("readImageDescription", () => {
  it("keeps a numbered diagram's whole key, with its items apart (the real Heart numlabels.svg description)", () => {
    const html = ":1. Right atrium (Atrium dextra)\n<dl><dd>2. Left atrium (Atrium sinistrum)</dd>\n<dd>3. Superior Vena Cave</dd>\n<dd>4. Aorta</dd>\n<dd>5. Pulmonary artery</dd>\n<dd>6. Pulmonary vein</dd>\n<dd>7. Mitral valve</dd>\n<dd>8. Aortic valve</dd>\n<dd>9. Left ventricle</dd>\n<dd>10. Right ventricle</dd>\n<dd>11. Inferior Vena Cave</dd>\n<dd>12. Tricuspid valve</dd>\n<dd>13. Pulmonary valve</dd></dl>";
    const text = readImageDescription(html);
    expect(text).toContain("2. Left atrium (Atrium sinistrum); 3. Superior Vena Cave");
    expect(text).toContain("13. Pulmonary valve");
    expect(text.length).toBeGreaterThan(DESCRIPTION_CHARS.usual);
  });

  it("numbers the items of an ordered list, whose numbers the HTML doesn't spell out", () => {
    expect(readImageDescription("Parts:<ol><li>Petal</li><li>Sepal</li><li>Stamen</li></ol>")).toBe("Parts:; 1. Petal; 2. Sepal; 3. Stamen");
  });

  it("keeps an ordinary description short", () => {
    const long = `<b>Heart</b> diagram with labels in English. ${"Blue components show blood without oxygen. ".repeat(10)}`;
    expect(readImageDescription(long).length).toBeLessThanOrEqual(DESCRIPTION_CHARS.usual);
    expect(readImageDescription(undefined)).toBe("");
  });
});

