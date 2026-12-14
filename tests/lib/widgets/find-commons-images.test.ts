import { afterEach, describe, expect, it, vi } from "vitest";
import { clearFoundImagesCache, DESCRIPTION_CHARS, fetchThumbnailDataUrl, findCommonsImages, thumbnailUrls, rankImagesForQuery, readImageDescription, FIND_IMAGES_MAX, type FoundImage } from "@/lib/widgets/find-commons-images";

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

  it("puts the pictures holding the most search words first, says which words, and drops the ones holding none", async () => {
    vi.spyOn(console, "info").mockImplementation(() => {});
    const noHeart = { ImageDescription: { value: "Seen from above" } };
    const pages = [
      { ...page(1, { extmetadata: noHeart }), title: "File:Accra street.jpg" },
      { ...page(2, { extmetadata: noHeart }), title: "File:Valve stem.jpg" },
      { ...page(3), title: "File:Heart valves open.png" },
    ];
    const images = await findCommonsImages("heart valves", answer(pages) as unknown as typeof fetch);
    expect(images.map((image) => [image.title, image.matches])).toEqual([["Heart valves open.png", ["heart", "valves"]], ["Valve stem.jpg", ["valves"]]]);
    expect(images[0].shape).toBe("wide, 1.3:1");
  });

  it("puts a map, flag or scan the search did not ask for, and a small picture, after the others", () => {
    const image = (title: string, pixels: [number, number] = [1200, 900]) => ({ url: "https://u/x", title, size: "", credit: "", description: "", pixels });
    const ranked = rankImagesForQuery([image("Heart map.png"), image("Heart tiny.png", [300, 200]), image("Heart flag.svg"), image("Heart scan page 3.pdf"), image("Heart.png")], "heart");
    expect(ranked.map((entry) => entry.title)).toEqual(["Heart.png", "Heart tiny.png", "Heart map.png", "Heart flag.svg", "Heart scan page 3.pdf"]);
    expect(rankImagesForQuery([image("Ghana.png"), image("Ghana map.png")], "map of Ghana").map((entry) => entry.title)).toEqual(["Ghana map.png", "Ghana.png"]);
    expect(rankImagesForQuery([image("Map.png"), image("Ghana.png")], "ghana map")[0].title).toBe("Map.png");
  });

  it("puts surgery photos and pictures labelled in another language later, and keeps one of each picture family", () => {
    const image = (title: string, description = ""): FoundImage => ({ url: "https://u/x", title, size: "", credit: "", description });
    const ranked = rankImagesForQuery([
      image("Heart valve replacement operations.jpg"), image("2011 Heart Valves es.png"), image("Heart valves.svg"),
      image("Damaged heart valve (NIH 628720).png"), image("Damaged heart valve (NIH 628730).png"),
    ], "heart valve");
    // "2011 Heart Valves es" is the Spanish copy of "Heart valves": same family, so only the English one stays.
    expect(ranked.map((entry) => entry.title)).toEqual(["Heart valves.svg", "Damaged heart valve (NIH 628720).png", "Heart valve replacement operations.jpg"]);
    expect(rankImagesForQuery([image("Heart.png"), image("Heart dissection.jpg")], "heart dissection")[0].title).toBe("Heart dissection.jpg");
  });

  it("reads any two-letter language code ending a name, but not English words or capital abbreviations", () => {
    const image = (title: string): FoundImage => ({ url: "https://u/x", title, size: "", credit: "", description: "" });
    const titles = ["Leaf as.svg", "Root-gl.png", "Stem ku.svg", "Seed zh-hans.svg", "Flower en.svg", "Fruit AV.png", "Bud set up.png", "Bark.svg"];
    expect(rankImagesForQuery(titles.map(image), "leaf root stem seed flower fruit bud bark").map((entry) => entry.title)).toEqual([
      "Flower en.svg", "Fruit AV.png", "Bud set up.png", "Bark.svg", "Leaf as.svg", "Root-gl.png", "Stem ku.svg", "Seed zh-hans.svg",
    ]);
  });

  it("keeps one picture of a diagram drawn in several languages, the English or unlabelled one first", () => {
    const image = (title: string): FoundImage => ({ url: "https://u/x", title, size: "", credit: "", description: "" });
    const ranked = rankImagesForQuery(["Photosynthesis as.svg", "Photosynthesis-gl.png", "Photosynthesis.svg", "Photosynthesis ku.svg", "Calvin cycle.svg"].map(image), "photosynthesis calvin");
    expect(ranked.map((entry) => entry.title)).toEqual(["Photosynthesis.svg", "Calvin cycle.svg"]);
  });

  it("reads a language named in the title, unless the search asked for it", () => {
    const image = (title: string): FoundImage => ({ url: "https://u/x", title, size: "", credit: "", description: "" });
    expect(rankImagesForQuery(["Mitosis Stages - Persian.svg", "Mitosis Stages.svg", "Mitosis Stages - Numerical version.svg"].map(image), "mitosis stages").map((entry) => entry.title))
      .toEqual(["Mitosis Stages.svg", "Mitosis Stages - Numerical version.svg"]);
    expect(rankImagesForQuery(["French Revolution map.png", "Revolution.png"].map(image), "french revolution")[0].title).toBe("French Revolution map.png");
    expect(rankImagesForQuery(["French Revolution.png", "Revolution.png"].map(image), "revolution")).toHaveLength(2);
  });

  it("puts a labelled drawing before a scanned book page or an advert holding the same words", () => {
    // 2026-12-09: "human heart interior" gave 1900s book engravings; "inside human heart" a 1922 film advert.
    const image = (title: string, description: string): FoundImage => ({ url: "https://u/x", title, size: "", credit: "", description });
    const ranked = rankImagesForQuery([
      image("Interior of the right side of the human heart (1903).jpg", "Identifier : academicphysio00bran ( find matches ); Title : An academic physiology"),
      image("Human Hearts (1922) - 3.jpg", "Advertisement for the American drama film Human Hearts"),
      image("Human heart interior.jpg", "Photo of a human heart interior"),
      image("Human heart interior labelled.svg", "Diagram of the human heart interior: 1. Right atrium; 2. Left atrium"),
    ], "human heart interior");
    expect(ranked.map((entry) => entry.title)).toEqual([
      "Human heart interior labelled.svg", "Human heart interior.jpg", "Interior of the right side of the human heart (1903).jpg", "Human Hearts (1922) - 3.jpg",
    ]);
  });

  it("keeps Commons' order when the search has no usable words", () => {
    const image = (title: string): FoundImage => ({ url: "https://u/x", title, size: "", credit: "", description: "" });
    expect(rankImagesForQuery([image("B"), image("A")], "of a").map((entry) => [entry.title, entry.matches])).toEqual([["B", undefined], ["A", undefined]]);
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


describe("thumbnails for the model", () => {
  const thumb = "https://upload.wikimedia.org/wikipedia/commons/thumb/1/11/Heart.svg/960px-Heart.svg.png?utm_source=x";
  const reply = (body: Uint8Array, type: string, status = 200) => vi.fn(async () => new Response(new Blob([body as Uint8Array<ArrayBuffer>]), { status, headers: { "content-type": type } }));

  it("asks Commons for the 330 px copy of a thumbnail or an original, and refuses other hosts", () => {
    expect(thumbnailUrls(thumb)).toEqual(["https://upload.wikimedia.org/wikipedia/commons/thumb/1/11/Heart.svg/330px-Heart.svg.png?utm_source=x"]);
    expect(thumbnailUrls("https://upload.wikimedia.org/wikipedia/commons/b/bd/Ghana_Map.png?utm_content=thumbnail_unscaled")).toEqual([
      "https://upload.wikimedia.org/wikipedia/commons/thumb/b/bd/Ghana_Map.png/330px-Ghana_Map.png?utm_content=thumbnail_unscaled",
      "https://upload.wikimedia.org/wikipedia/commons/b/bd/Ghana_Map.png?utm_content=thumbnail_unscaled",
    ]);
    expect(thumbnailUrls("https://upload.wikimedia.org/wikipedia/commons/1/19/Heart.svg")).toEqual(["https://upload.wikimedia.org/wikipedia/commons/thumb/1/19/Heart.svg/330px-Heart.svg.png"]);
    expect(thumbnailUrls("https://upload.wikimedia.org/wikipedia/commons/1/19/Heart.pdf")).toEqual([]);
    expect(thumbnailUrls("https://example.com/thumb/960px-a.png")).toEqual([]);
  });

  it("falls back to a small original when Commons has no 330 px copy of it", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const fetchImpl = vi.fn(async (url: string) => (url.includes("/thumb/") ? new Response("no", { status: 400, headers: { "content-type": "text/html" } }) : new Response(new Blob([new Uint8Array([1, 2, 3])]), { headers: { "content-type": "image/jpeg" } })));
    expect(await fetchThumbnailDataUrl("https://upload.wikimedia.org/wikipedia/commons/1/19/Tiny.jpg", fetchImpl as unknown as typeof fetch)).toBe("data:image/jpeg;base64,AQID");
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    vi.restoreAllMocks();
  });

  it("returns a data URL for a small picture", async () => {
    const fetchImpl = reply(new Uint8Array([1, 2, 3]), "image/jpeg");
    expect(await fetchThumbnailDataUrl(thumb, fetchImpl as unknown as typeof fetch)).toBe("data:image/jpeg;base64,AQID");
    expect(String((fetchImpl.mock.calls[0] as unknown[])[0])).toContain("/330px-");
  });

  it("puts a see-through picture on white, so a model does not see black lines on black", async () => {
    const { default: sharp } = await import("sharp");
    const clear = await sharp({ create: { width: 4, height: 4, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } }).png().toBuffer();
    const dataUrl = await fetchThumbnailDataUrl(thumb, reply(new Uint8Array(clear), "image/png") as unknown as typeof fetch);
    const { data, info } = await sharp(Buffer.from(String(dataUrl).split(",")[1], "base64")).raw().toBuffer({ resolveWithObject: true });
    expect(info.channels).toBe(3);
    expect([...data.subarray(0, 3)]).toEqual([255, 255, 255]);
  });

  it("sends a picture it cannot read as it came, with a warning", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(await fetchThumbnailDataUrl(thumb, reply(new Uint8Array([1, 2, 3]), "image/png") as unknown as typeof fetch)).toBe("data:image/png;base64,AQID");
    expect(warn).toHaveBeenCalledWith(expect.stringMatching(/on white/), expect.anything());
    warn.mockRestore();
  });

  it("skips a picture whose declared size is too large without reading its body", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const body = new ReadableStream<Uint8Array>({ pull: () => { throw new Error("the body was read"); } });
    const huge = vi.fn(async () => new Response(body, { headers: { "content-type": "image/jpeg", "content-length": "50000000" } }));
    expect(await fetchThumbnailDataUrl(thumb, huge as unknown as typeof fetch)).toBeNull();
    expect(warn).toHaveBeenCalledWith("[FindImages] thumbnail too large to show the model", { bytes: 50_000_000 });
    warn.mockRestore();
  });

  it("returns null for an error page, a non-picture, a too-large picture or a failed fetch, with a warning", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(await fetchThumbnailDataUrl(thumb, reply(new Uint8Array([1]), "text/html", 400) as unknown as typeof fetch)).toBeNull();
    expect(await fetchThumbnailDataUrl(thumb, reply(new Uint8Array([1]), "image/svg+xml") as unknown as typeof fetch)).toBeNull();
    expect(await fetchThumbnailDataUrl(thumb, reply(new Uint8Array(300_001), "image/jpeg") as unknown as typeof fetch)).toBeNull();
    expect(await fetchThumbnailDataUrl(thumb, vi.fn(async () => { throw new Error("timeout"); }) as unknown as typeof fetch)).toBeNull();
    expect(warn).toHaveBeenCalledTimes(4);
    warn.mockRestore();
  });

  it("names the file and the network cause when a thumbnail fetch fails, which Node's own message hides", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const failed = Object.assign(new TypeError("fetch failed"), { cause: Object.assign(new Error("read ECONNRESET"), { code: "ECONNRESET" }) });
    expect(await fetchThumbnailDataUrl(thumb, vi.fn(async () => { throw failed; }) as unknown as typeof fetch)).toBeNull();
    expect(warn).toHaveBeenCalledWith("[FindImages] thumbnail fetch failed", { file: "330px-Heart.svg.png", error: "fetch failed", cause: "ECONNRESET" });
    warn.mockRestore();
  });
});
