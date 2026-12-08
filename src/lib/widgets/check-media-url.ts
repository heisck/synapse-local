export type UrlCheck = { ok: true; url: string } | { ok: false; error: string };

const PRIVATE_SUFFIXES = [".localhost", ".local", ".internal", ".lan", ".home.arpa", ".localdomain", ".intranet", ".corp"];

/**
 * An image or video URL the page may load (decision 11): https on a public host name. IP literals, local names and
 * single-label hosts are refused, so a model can't point the browser at the user's router or the app itself.
 */
export function checkPublicHttpsUrl(raw: unknown): UrlCheck {
  if (typeof raw !== "string" || !raw.trim()) return { ok: false, error: "needs a URL starting with https://" };
  if (raw.length > 2000) return { ok: false, error: "URL is over 2000 characters" };
  let url: URL;
  try { url = new URL(raw.trim()); } catch { return { ok: false, error: `"${raw.slice(0, 80)}" is not a URL` }; }
  if (url.protocol !== "https:") return { ok: false, error: "must start with https://" };
  if (url.username || url.password) return { ok: false, error: "must not contain a user name or password" };
  if (url.port && url.port !== "443") return { ok: false, error: "must use the normal https port" };
  const host = url.hostname.toLowerCase().replace(/\.$/, "");
  if (host.startsWith("[") || /^[\d.]+$/.test(host) || /^0x/i.test(host)) return { ok: false, error: "must use a host name, not an IP address" };
  if (!host.includes(".") || host === "localhost" || PRIVATE_SUFFIXES.some((suffix) => host.endsWith(suffix))) return { ok: false, error: `${host} is not a public web host` };
  return { ok: true, url: url.href };
}

const YOUTUBE_ID = /^[\w-]{11}$/;
const YOUTUBE_HOSTS = new Set(["youtube.com", "www.youtube.com", "m.youtube.com", "music.youtube.com", "youtu.be", "www.youtube-nocookie.com", "youtube-nocookie.com"]);

/** The 11-character id from any common YouTube link (watch, youtu.be, embed, shorts, live) or a bare id; else null. */
export function parseYouTubeId(raw: string): string | null {
  const text = raw.trim();
  if (YOUTUBE_ID.test(text)) return text;
  let url: URL;
  try { url = new URL(text); } catch { return null; }
  if (!YOUTUBE_HOSTS.has(url.hostname.toLowerCase())) return null;
  const candidate = url.hostname.endsWith("youtu.be")
    ? url.pathname.split("/")[1]
    : url.searchParams.get("v") ?? url.pathname.match(/^\/(?:embed|shorts|live|v)\/([^/?#]+)/)?.[1];
  return candidate && YOUTUBE_ID.test(candidate) ? candidate : null;
}

export type VideoSource = { kind: "youtube"; id: string } | { kind: "file"; url: string };

/** A video is a YouTube link (embedded privately) or a direct https .mp4/.webm/.ogv/.ogg file. */
export function readVideoSource(raw: unknown): { ok: true; source: VideoSource } | { ok: false; error: string } {
  const id = typeof raw === "string" ? parseYouTubeId(raw) : null;
  if (id) return { ok: true, source: { kind: "youtube", id } };
  const checked = checkPublicHttpsUrl(raw);
  if (!checked.ok) return checked;
  if (!/\.(mp4|webm|ogv|ogg)$/i.test(new URL(checked.url).pathname)) return { ok: false, error: "must be a YouTube link or a direct .mp4/.webm video file" };
  return { ok: true, source: { kind: "file", url: checked.url } };
}
