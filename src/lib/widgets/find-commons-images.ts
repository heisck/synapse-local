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
const found = new Map<string, { at: number; images: FoundImage[] }>();

/** Forgets every remembered search (tests). */
export function clearFoundImagesCache(): void {
  found.clear();
}
/** Pictures returned, best first, out of three times as many searched. */
export const FIND_IMAGES_MAX = 4;

/** Words too common to tell pictures apart. */
const STOP_WORDS = new Set(["the", "and", "for", "with", "from", "how", "what", "diagram", "picture", "image", "photo", "of", "in", "on", "a", "an"]);
/** Pictures that are rarely what a lesson wants unless asked for: maps, flags, logos, emblems, scanned pages. */
const SIDE_KINDS = /\b(map|flag|logo|coat of arms|emblem|seal|icon|stamp|banknote|coin|scan|page \d+)\b|\.(pdf|djvu|tiff?)$/i;
/** Labels in another language: Commons names translated diagrams "… es.png", "…-fr.svg" (2026-12-09: a Spanish heart diagram). */
const OTHER_LANGUAGE = /[\s_-](es|fr|de|it|pt|ru|pl|nl|ca|ja|zh|ar|uk|cs|sv|fi|hu|ro|tr|ko|fa|he|el|id|vi|bg|sr|hr|da|no|nb)\.(svg|png|jpe?g|gif|webp)$/i;
/** Operations and dissections (2026-12-09: "heart valves" put a surgery photo first); the teaching prompt asks for no gory photos. */
const GORY = /\b(surgery|surgical|operation|operations|dissection|dissected|autopsy|cadaver|wound|injury)\b/i;
/** One title per picture family: "Damaged Mitochondria (NIH BioArt 101 - 628720)" and "… 628730" are the same picture to a learner. Short numbers stay: "delete 3" and "delete 8" are different steps. */
const familyOf = (title: string) => title.toLowerCase().replace(/\.[a-z]+$/, "").replace(/\([^)]*\)|\b\d{4,}\b|[_-]+/g, " ").replace(/\s+/g, " ").trim();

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
 * a picture: a map, flag, logo or scan, or an operation or dissection, the search did not ask for (2 each); labels in
 * another language (1); small (1).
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
    const penalty = offTopic * 2 + unasked(gory) * 2 + (OTHER_LANGUAGE.test(image.title) ? 1 : 0) + small;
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

export async function findCommonsImages(query: string, fetchImpl: typeof fetch = fetch): Promise<FoundImage[]> {
  const key = query.trim().toLowerCase().replace(/\s+/g, " ");
  const remembered = found.get(key);
  if (remembered && Date.now() - remembered.at < CACHE_MS) {
    console.info("[FindImages] reused an earlier search", { results: remembered.images.length });
    return remembered.images;
  }
  const params = new URLSearchParams({
    action: "query", format: "json", formatversion: "2", generator: "search", gsrnamespace: "6", gsrlimit: String(FIND_IMAGES_MAX * 3),
    gsrsearch: `${query} filetype:bitmap|drawing`, prop: "imageinfo", iiprop: "url|extmetadata|size|mime", iiurlwidth: "960",
    iiextmetadatafilter: "Artist|LicenseShortName|ImageDescription",
  });
  const startedAt = Date.now();
  const response = await fetchImpl(`${API}?${params}`, { headers: { "User-Agent": "SynapseLocal/0.1 (local tutoring app)" }, signal: AbortSignal.timeout(TIMEOUT_MS) });
  if (!response.ok) throw new Error(`Wikimedia Commons answered ${response.status}.`);
  const body = (await response.json()) as { query?: { pages?: Array<{ title?: string; index?: number; imageinfo?: Array<Record<string, unknown>> }> } };
  const searched = (body.query?.pages ?? [])
    .sort((a, b) => (a.index ?? 0) - (b.index ?? 0))
    .flatMap((page) => {
      const info = page.imageinfo?.[0];
      const meta = (info?.extmetadata ?? {}) as Record<string, { value?: unknown }>;
      const url = typeof info?.thumburl === "string" ? info.thumburl : typeof info?.url === "string" ? info.url : "";
      if (!url.startsWith("https://") || !String(info?.mime ?? "").startsWith("image/")) return [];
      const credit = [plain(meta.Artist?.value, 60), plain(meta.LicenseShortName?.value, 30)].filter(Boolean).join(", ");
      const width = Number(info?.width), height = Number(info?.height);
      const shape = shapeOf(width, height);
      return [{ url, title: (page.title ?? "").replace(/^File:/, "").slice(0, 100), size: `${info?.width}x${info?.height}`,
        credit: credit ? `Wikimedia Commons: ${credit}` : "Wikimedia Commons", description: readImageDescription(meta.ImageDescription?.value),
        ...(shape ? { shape } : {}), pixels: [width, height] as [number, number] }];
    });
  const images: FoundImage[] = rankImagesForQuery(searched, query).slice(0, FIND_IMAGES_MAX).map((image) => {
    const shown: FoundImage & { pixels?: unknown } = { ...image };
    delete shown.pixels;
    return shown;
  });
  console.info("[FindImages] searched Wikimedia Commons", { searched: searched.length, results: images.length, durationMs: Date.now() - startedAt });
  found.delete(key);
  found.set(key, { at: Date.now(), images });
  if (found.size > CACHE_MAX) found.delete(found.keys().next().value!);
  return images;
}
