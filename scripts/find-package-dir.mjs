import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

/**
 * The folder of an installed npm package, found the way Node finds it from `root`: `root/node_modules`
 * first, then each parent's. npx and local installs put dependencies next to this package, not inside it.
 * Returns null when it is not installed.
 */
export function findPackageDir(name, root = repoRoot) {
  for (let dir = path.resolve(root); ; dir = path.dirname(dir)) {
    const candidate = path.join(dir, "node_modules", name);
    if (fs.existsSync(path.join(candidate, "package.json"))) return candidate;
    if (path.dirname(dir) === dir) return null;
  }
}

/** Next's own CLI script, run with this Node (which also works on Windows, where .bin/next is a shell wrapper). */
export function nextBinPath(root = repoRoot) {
  const next = findPackageDir("next", root);
  if (!next) throw new Error(`Next.js is not installed for ${root}; run npm ci there.`);
  return path.join(next, "dist", "bin", "next");
}
