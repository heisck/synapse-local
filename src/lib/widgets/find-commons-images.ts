/**
 * Finds real, loadable pictures on Wikimedia Commons for a topic, with their credit, so the model never has to guess
 * an image URL (small models invent them). Only the search words leave the machine.
 */
export interface FoundImage {
  url: string; title: string; size: string; credit: string; description: string;
  /** The search words its title or description holds: the model's evidence that this is the right picture. */
  matches?: string[];
  /** wide, tall or about square, with the ratio: which box shape shows it whole. */
  shape?: string;
}

const API = "https://commons.wikimedia.org/w/api.php";
// 6 s timed out on 10 of 21 searches in the 2026-12-08 eval, in runs of three while the machine was busy; the
// slowest search that finished took 5.1 s. The same search from an idle machine takes about 1.2 s.
const TIMEOUT_MS = 10_000;
/** Found pictures are kept per search for an hour, so asking again (or a model retrying) costs nothing. */
const CACHE_MS = 60 * 60_000;
const CACHE_MAX = 100;
const found = new Map<string, { at: number; results: FoundImage[] }>();

/**
 * Small copies the model looks at before choosing (decision 22): titles alone can't tell a clear diagram from a poor
 * one. Commons serves only standard thumbnail widths (320 was refused, 2026-12-09); 330 px is 20 to 45 KB and about
 * 0.8 s.
 */
const THUMBNAIL = { width: 330, maxBytes: 300_000, timeoutMs: 5_000 } as const;
const THUMBNAIL_TYPES = /^image\/(png|jpeg|gif|webp)$/;

/**
 * Where to fetch a found picture's small copy, best first. A thumbnail URL becomes its 330 px copy. A picture smaller
 * than the asked width is listed as its original file: its 330 px copy is asked for first (a 750 px original map was
 * 312 KB, 2026-12-09), then a raster original as is for one narrower than 330 px. Any other URL gives none.
 */
export function thumbnailUrls(url: string): string[] {
  const [path, query] = url.split("?");
  if (/^https:\/\/(upload|thumb)\.wikimedia\.org\/.+\/\d+px-[^/]+$/.test(path)) return [url.replace(/\/\d+px-/, `/${THUMBNAIL.width}px-`)];
  const original = path.match(/^https:\/\/upload\.wikimedia\.org\/wikipedia\/commons\/([0-9a-f]\/[0-9a-f]{2})\/([^/]+\.(png|jpe?g|gif|webp|svg))$/i);
  if (!original) return [];
  const [, folder, name, extension] = original;
  const small = `https://upload.wikimedia.org/wikipedia/commons/thumb/${folder}/${name}/${THUMBNAIL.width}px-${name}${extension.toLowerCase() === "svg" ? ".png" : ""}${query ? `?${query}` : ""}`;
  return extension.toLowerCase() === "svg" ? [small] : [small, url];
}

/**
 * Commons draws diagrams as see-through PNGs. A page shows them on white, but a model sees them on black: Codex read a
 * black-lined tree as "a lever escapement mechanism" (2026-12-09). So a picture that may be see-through is put on white.
 */
async function onWhite(bytes: Buffer, type: string): Promise<string> {
  if (type === "image/jpeg") return `data:${type};base64,${bytes.toString("base64")}`;
  try {
    const { default: sharp } = await import("sharp");
    const flat = await sharp(bytes, { animated: false }).flatten({ background: "#ffffff" }).png().toBuffer();
    return `data:image/png;base64,${flat.toString("base64")}`;
  } catch (error) {
    console.warn("[FindImages] could not put the picture on white; sending it as it is", { error: error instanceof Error ? error.message : String(error) });
    return `data:${type};base64,${bytes.toString("base64")}`;
  }
}

/** A found picture's small copy as a data URL for the model to see, or null (not on Commons, too big, failed). */
export async function fetchThumbnailDataUrl(url: string, fetchImpl: typeof fetch = fetch): Promise<string | null> {
  for (const candidate of thumbnailUrls(url)) {
    try {
      const response = await fetchImpl(candidate, { headers: { "User-Agent": "SynapseLocal/0.1 (local tutoring app)" }, signal: AbortSignal.timeout(THUMBNAIL.timeoutMs) });
      const type = (response.headers.get("content-type") ?? "").split(";")[0].trim();
      if (!response.ok || !THUMBNAIL_TYPES.test(type)) {
        console.warn("[FindImages] thumbnail not usable", { status: response.status, type });
        continue;
      }
      // The declared size first, so a huge file is never read into memory; the real size after, for a body with none.
      const declared = Number(response.headers.get("content-length"));
      if (declared > THUMBNAIL.maxBytes) {
        await response.body?.cancel();
        console.warn("[FindImages] thumbnail too large to show the model", { bytes: declared });
        continue;
      }
      const bytes = Buffer.from(await response.arrayBuffer());
      if (bytes.length > THUMBNAIL.maxBytes) {
        console.warn("[FindImages] thumbnail too large to show the model", { bytes: bytes.length });
        continue;
      }
      return await onWhite(bytes, type);
    } catch (error) {
      // Node's fetch says only "fetch failed"; the cause holds the network error (ECONNRESET, a timeout...), which tells a
      // passing failure from a broken address (2026-12-09: one of luna's three video stills, fine when fetched again).
      const cause = error instanceof Error ? (error.cause as { code?: string; message?: string } | undefined) : undefined;
      console.warn("[FindImages] thumbnail fetch failed", { file: decodeURIComponent(candidate.split("?")[0].split("/").pop() ?? "").slice(0, 100), error: error instanceof Error ? error.message : String(error), ...(cause ? { cause: cause.code ?? cause.message } : {}) });
    }
  }
  return null;
}

/** Forgets every remembered search (tests). */
export function clearFoundImagesCache(): void {
  found.clear();
}
/** Pictures returned, best first, out of three times as many searched. */
export const FIND_IMAGES_MAX = 4;

/** Words too common to tell pictures apart. */
const STOP_WORDS = new Set(["the", "and", "for", "with", "from", "how", "what", "diagram", "picture", "image", "photo", "of", "in", "on", "a", "an"]);
/** Pictures that are rarely what a lesson wants unless asked for: maps, flags, logos, emblems, scanned pages. */
const SIDE_KINDS = /\b(map|flag|logo|coat of arms|emblem|seal|icon|stamp|banknote|coin|scan|page \d+|advertisement)\b|\.(pdf|djvu|tiff?)$/i;
/** Labels in another language: Commons names translated diagrams "… es.png", "…-fr.svg" (2026-12-09: a Spanish heart diagram). */
const OTHER_LANGUAGE = /[\s_-](?!(?:en|of|up|in|on|to|an|is|at|by|or|vs)\b)[a-z]{2}(?:-[a-z]{2,4})?\.(svg|png|jpe?g|gif|webp)$/;
/** Operations and dissections (2026-12-09: "heart valves" put a surgery photo first); the teaching prompt asks for no gory photos. */
const GORY = /\b(surgery|surgical|operation|operations|dissection|dissected|autopsy|cadaver|wound|injury)\b/i;
/** One title per picture family: "Damaged Mitochondria (NIH BioArt 101 - 628720)" and "… 628730" are the same picture to a learner. Short numbers stay: "delete 3" and "delete 8" are different steps. The same diagram labelled in another language ("Photosynthesis ku.svg") is the same family too. */
/** A language named in the title ("Mitosis Stages - Persian.svg", 2026-12-09). */
const LANGUAGE_NAME = /\b(persian|farsi|spanish|español|french|français|german|deutsch|arabic|chinese|russian|portuguese|italian|japanese|korean|hindi|bengali|urdu|turkish|polish|dutch|ukrainian|hebrew|greek|vietnamese|indonesian|catalan|swedish|thai)\b/i;
const LANGUAGE_NAME_ENDING = new RegExp(`[\\s_-]+${LANGUAGE_NAME.source}([\\s_]+version)?(?=\\.[A-Za-z]+$)`, "i");
const LANGUAGE_SUFFIX = /[\s_-](?!(?:of|up|in|on|to|an|is|at|by|or|vs)\.)[a-z]{2}(?:-[a-z]{2,4})?(?=\.[A-Za-z]+$)/;
const familyOf = (title: string) => title.replace(LANGUAGE_SUFFIX, "").replace(LANGUAGE_NAME_ENDING, "").toLowerCase().replace(/\.[a-z]+$/, "").replace(/\([^)]*\)|\b\d{4,}\b|[_-]+/g, " ").replace(/\s+/g, " ").trim();

/** Internet Archive book scans ("Identifier : academicphysio00bran …", 2026-12-09: 1900s engravings for "human heart interior"): a printed page, small print and all. */
const BOOK_SCAN = /^identifier\s*:/i;
/** Drawn to teach: a labelled diagram or cut-away reads better in a lesson than a photo of the same words. */
const TEACHING_DRAWING = /\b(diagram|labell?ed|schematic|cross[- ]section|cut[- ]?away|illustration)\b/i;

/** Smaller than this on its long side, a picture looks blurry once it fills a box. */
const SMALL_PICTURE_PX = 600;

const searchWords = (query: string) => [...new Set(query.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((word) => word.length >= 3 && !STOP_WORDS.has(word)))];
/** Matches the word or its singular (hearts → heart, valves → valve). */
const holdsWord = (text: string, word: string) => text.includes(word) || (word.length > 4 && word.endsWith("s") && text.includes(word.slice(0, -1)));

function shapeOf(width: number, height: number): string | undefined {
  if (!(width > 0 && height > 0)) return undefined;
  const ratio = width / height;
  return ratio >= 1.25 ? `wide, ${ratio.toFixed(1)}:1` : ratio <= 0.8 ? `tall, 1:${(1 / ratio).toFixed(1)}` : "about square";
}

/**
 * Best first: the most search words in the title and description, then the fewest marks against it, then Commons'
 * own order; one picture per title family. Pictures holding none of
 * the words are dropped when any picture holds one (2026-12-09 review: a search for a heart valve returned a map). Marks against
 * a picture: a map, flag, logo, scan or advertisement, or an operation or dissection, the search did not ask for (2 each); labels in
 * another language, by code or by name (1); small (1); a scanned book page (1). A labelled diagram, schematic, cross section or
 * cut-away takes one mark off.
 */
export function rankImagesForQuery<T extends FoundImage & { pixels?: [number, number] }>(images: T[], query: string): T[] {
  const words = searchWords(query);
  const asked = query.toLowerCase();
  const scored = images.map((image, order) => {
    const text = `${image.title.replace(/[_-]+/g, " ")} ${image.description}`.toLowerCase();
    const matches = words.filter((word) => holdsWord(text, word));
    const side = SIDE_KINDS.exec(image.title);
    const offTopic = side && !asked.includes(side[0].toLowerCase()) ? 1 : 0;
    const small = image.pixels && Math.max(...image.pixels) < SMALL_PICTURE_PX ? 1 : 0;
    const gory = GORY.exec(text);
    const unasked = (match: RegExpExecArray | null) => (match && !asked.includes(match[0].toLowerCase()) ? 1 : 0);
    const penalty = offTopic * 2 + unasked(gory) * 2 + (OTHER_LANGUAGE.test(image.title) || unasked(LANGUAGE_NAME.exec(image.title)) ? 1 : 0) + small
      + (BOOK_SCAN.test(image.description) ? 1 : 0) - (TEACHING_DRAWING.test(text) ? 1 : 0);
    return { image: words.length ? { ...image, matches } : image, matches: matches.length, penalty, order };
  });
  const families = new Set<string>();
  const best = Math.max(0, ...scored.map((entry) => entry.matches));
  return scored
    .filter((entry) => !best || entry.matches > 0)
    .sort((a, b) => b.matches - a.matches || a.penalty - b.penalty || a.order - b.order)
    .filter((entry) => {
      const family = familyOf(entry.image.title);
      if (family && families.has(family)) return false;
      families.add(family);
      return true;
    })
    .map((entry) => entry.image);
}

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

type CommonsPage = { title?: string; index?: number; imageinfo?: Array<Record<string, unknown>>; videoinfo?: Array<Record<string, unknown>> };
type Ranked<T> = T & { pixels: [number, number] };

/** The fields every found picture or video shares, read from its Commons file info. */
export function readCommonsFile(page: CommonsPage, info: Record<string, unknown>): Omit<FoundImage, "url" | "matches"> & { pixels: [number, number] } {
  const meta = (info.extmetadata ?? {}) as Record<string, { value?: unknown }>;
  const credit = [plain(meta.Artist?.value, 60), plain(meta.LicenseShortName?.value, 30)].filter(Boolean).join(", ");
  const width = Number(info.width), height = Number(info.height);
  const shape = shapeOf(width, height);
  return {
    title: (page.title ?? "").replace(/^File:/, "").slice(0, 100), size: `${info.width}x${info.height}`,
    credit: credit ? `Wikimedia Commons: ${credit}` : "Wikimedia Commons", description: readImageDescription(meta.ImageDescription?.value),
    ...(shape ? { shape } : {}), pixels: [width, height],
  };
}

/**
 * One Commons file search, shared by pictures and videos: remembered per query for an hour, files read by `readPage`
 * in Commons' order, ranked by `rank`, the best `max` returned without their pixel sizes.
 */
export async function searchCommons<T extends FoundImage>(search: {
  query: string;
  logPrefix: string;
  cache: Map<string, { at: number; results: T[] }>;
  cacheMax: number;
  max: number;
  params: Record<string, string>;
  readPage: (page: CommonsPage) => Ranked<T> | null;
  rank: (found: Ranked<T>[]) => Ranked<T>[];
}, fetchImpl: typeof fetch): Promise<T[]> {
  const { query, logPrefix, cache } = search;
  const key = query.trim().toLowerCase().replace(/\s+/g, " ");
  const remembered = cache.get(key);
  if (remembered && Date.now() - remembered.at < CACHE_MS) {
    console.info(`${logPrefix} reused an earlier search`, { results: remembered.results.length });
    return remembered.results;
  }
  const params = new URLSearchParams({ action: "query", format: "json", formatversion: "2", generator: "search", gsrnamespace: "6", ...search.params });
  const startedAt = Date.now();
  const response = await fetchImpl(`${API}?${params}`, { headers: { "User-Agent": "SynapseLocal/0.1 (local tutoring app)" }, signal: AbortSignal.timeout(TIMEOUT_MS) });
  if (!response.ok) throw new Error(`Wikimedia Commons answered ${response.status}.`);
  const body = (await response.json()) as { query?: { pages?: CommonsPage[] } };
  const searched = (body.query?.pages ?? []).sort((a, b) => (a.index ?? 0) - (b.index ?? 0)).flatMap((page) => search.readPage(page) ?? []);
  const results = search.rank(searched).slice(0, search.max).map((found) => {
    const shown: T & { pixels?: unknown } = { ...found };
    delete shown.pixels;
    return shown as T;
  });
  console.info(`${logPrefix} searched Wikimedia Commons`, { query, searched: searched.length, results: results.map((found) => found.title), durationMs: Date.now() - startedAt });
  cache.delete(key);
  cache.set(key, { at: Date.now(), results });
  if (cache.size > search.cacheMax) cache.delete(cache.keys().next().value!);
  return results;
}

export function findCommonsImages(query: string, fetchImpl: typeof fetch = fetch): Promise<FoundImage[]> {
  return searchCommons<FoundImage>({
    query, logPrefix: "[FindImages]", cache: found, cacheMax: CACHE_MAX, max: FIND_IMAGES_MAX,
    params: {
      gsrlimit: String(FIND_IMAGES_MAX * 3), gsrsearch: `${query} filetype:bitmap|drawing`, prop: "imageinfo", iiprop: "url|extmetadata|size|mime",
      iiurlwidth: "960", iiextmetadatafilter: "Artist|LicenseShortName|ImageDescription",
    },
    readPage: (page) => {
      const info = page.imageinfo?.[0];
      const url = typeof info?.thumburl === "string" ? info.thumburl : typeof info?.url === "string" ? info.url : "";
      if (!info || !url.startsWith("https://") || !String(info.mime ?? "").startsWith("image/")) return null;
      return { url, ...readCommonsFile(page, info) };
    },
    rank: (images) => rankImagesForQuery(images, query),
  }, fetchImpl);
}
