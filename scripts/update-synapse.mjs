#!/usr/bin/env node
/**
 * Update checker and one-command updater (`synapse-local update`).
 * Checks npm (`synapse-local`) first and falls back to GitHub Releases (`heisck/synapse-local`).
 */
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const PACKAGE_NAME = "synapse-local";
const GITHUB_REPO = "heisck/synapse-local";
const CHECK_TTL_MS = 24 * 60 * 60 * 1000;

/** Returns 1 if a > b, -1 if a < b, 0 if equal (strips leading "v" and pre-release tags). */
export function compareSemver(a, b) {
  const parse = (v) =>
    String(v ?? "0.0.0")
      .trim()
      .replace(/^v/i, "")
      .replace(/-.*$/, "")
      .split(".")
      .map((n) => Number.parseInt(n, 10) || 0);
  const pa = parse(a);
  const pb = parse(b);
  for (let i = 0; i < 3; i++) {
    if ((pa[i] ?? 0) !== (pb[i] ?? 0)) return (pa[i] ?? 0) > (pb[i] ?? 0) ? 1 : -1;
  }
  return 0;
}

function updateCachePath() {
  const base = process.env.XDG_CACHE_HOME?.trim() || path.join(os.homedir(), ".cache");
  return path.join(base, "synapse-local", "update-check.json");
}

/** Fetches the latest published version from npm registry or GitHub Releases (3s timeout, never throws). */
export async function fetchLatestVersion({ fetchImpl = fetch, timeoutMs = 3_000 } = {}) {
  const tryJson = async (url) => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetchImpl(url, {
        signal: controller.signal,
        headers: { Accept: "application/json", "User-Agent": "synapse-local-updater" },
      });
      if (!res.ok) return null;
      return await res.json();
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
    }
  };

  const npmData = await tryJson(`https://registry.npmjs.org/${PACKAGE_NAME}/latest`);
  if (npmData && typeof npmData.version === "string") {
    return { version: npmData.version, source: "npm" };
  }

  const ghData = await tryJson(`https://api.github.com/repos/${GITHUB_REPO}/releases/latest`);
  if (ghData && typeof ghData.tag_name === "string" && /^v?\d+\.\d+\.\d+/.test(ghData.tag_name)) {
    return { version: ghData.tag_name.replace(/^v/i, ""), source: "github" };
  }

  return null;
}

/** Returns a friendly one-line update notice if a newer release is available (cached for 24h, never throws). */
export async function checkForUpdateNotice({
  currentVersion = "0.0.0",
  cachePath = updateCachePath(),
  fetchImpl = fetch,
  now = Date.now(),
} = {}) {
  if (process.env.SYNAPSE_NO_UPDATE_CHECK === "1") return null;

  try {
    if (fs.existsSync(cachePath)) {
      const cached = JSON.parse(fs.readFileSync(cachePath, "utf-8"));
      if (cached && typeof cached.checkedAt === "number" && now - cached.checkedAt < CHECK_TTL_MS) {
        if (cached.latest && compareSemver(cached.latest, currentVersion) > 0) {
          return `Update available: ${currentVersion} -> ${cached.latest}. Run: synapse-local update`;
        }
        return null;
      }
    }
  } catch {
    // Ignore corrupt cache.
  }

  const remote = await fetchLatestVersion({ fetchImpl });
  try {
    fs.mkdirSync(path.dirname(cachePath), { recursive: true });
    fs.writeFileSync(
      cachePath,
      JSON.stringify({ checkedAt: now, latest: remote?.version ?? null, source: remote?.source ?? null }),
      "utf-8",
    );
  } catch {
    // Non-fatal.
  }

  if (remote && compareSemver(remote.version, currentVersion) > 0) {
    return `Update available: ${currentVersion} -> ${remote.version}. Run: synapse-local update`;
  }
  return null;
}

function npmCommand(platform = process.platform) {
  return platform === "win32" ? "npm.cmd" : "npm";
}

/** Updates Synapse Local in place (git pull + rebuild if cloned, or `npm install -g` if global package). */
export async function runUpdate(root = repoRoot) {
  const pkg = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf-8"));
  console.log(`[update] current version: v${pkg.version}`);

  const isGitRepo = fs.existsSync(path.join(root, ".git"));
  if (isGitRepo) {
    console.log("[update] pulling latest changes from GitHub...");
    const pull = spawnSync("git", ["pull", "--ff-only"], { cwd: root, stdio: "inherit" });
    if (pull.status !== 0) {
      throw new Error("git pull failed (you may have local uncommitted edits). Commit or stash them, then retry.");
    }
    const install = spawnSync(npmCommand(), ["install", "--no-audit", "--no-fund"], { cwd: root, stdio: "inherit" });
    if (install.status !== 0) throw new Error("npm install failed.");
    const build = spawnSync(npmCommand(), ["run", "build"], { cwd: root, stdio: "inherit" });
    if (build.status !== 0) throw new Error("npm run build failed.");
    const nextPkg = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf-8"));
    console.log(`[update] updated cleanly to v${nextPkg.version}.`);
    return 0;
  }

  // Global npm install path: prefer npm registry if published, otherwise pull straight from GitHub.
  const remote = await fetchLatestVersion();
  const target = remote?.source === "npm" ? `${PACKAGE_NAME}@latest` : `github:${GITHUB_REPO}`;
  console.log(`[update] installing ${target}...`);
  const res = spawnSync(npmCommand(), ["install", "-g", target], { stdio: "inherit" });
  if (res.status !== 0) {
    throw new Error(`Update failed. Try running manually: npm install -g ${target}`);
  }
  console.log("[update] Synapse Local is up to date.");
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  runUpdate()
    .then((code) => process.exit(code))
    .catch((err) => {
      console.error(`[update] ${err instanceof Error ? err.message : String(err)}`);
      process.exit(1);
    });
}
