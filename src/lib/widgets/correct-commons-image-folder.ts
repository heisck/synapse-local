import { createHash } from "node:crypto";

const COMMONS_UPLOAD = /^(https:\/\/upload\.wikimedia\.org\/wikipedia\/commons\/(?:thumb\/)?)([0-9a-f]\/[0-9a-f]{2})\/([^/?#]+)(.*)$/;

/**
 * A Wikimedia Commons file URL with its folder recomputed from the file name: Commons keeps each file under
 * md5(name)[0]/md5(name)[0..1]. Models recall file names well and folders badly: gpt-6-luna wrote
 * `8/8e/Diagram_of_the_human_heart_(cropped).svg` for a file that lives under `e/e5`, and the picture failed twice
 * (2026-12-09 eval log). Any other URL, or one whose folder is already right, comes back unchanged. Server only.
 */
export function correctCommonsImageFolder(url: string): string {
  const match = url.match(COMMONS_UPLOAD);
  if (!match) return url;
  const [, start, folder, encodedName, rest] = match;
  let name: string;
  try {
    name = decodeURIComponent(encodedName).replace(/ /g, "_");
  } catch {
    return url;
  }
  const hash = createHash("md5").update(name, "utf8").digest("hex");
  const right = `${hash[0]}/${hash.slice(0, 2)}`;
  return right === folder ? url : `${start}${right}/${encodedName}${rest}`;
}
