#!/usr/bin/env node
/**
 * `npm run app`: the everyday way to use Synapse. Builds the app when the build is missing or older than the
 * source, starts it on the first free port from 3000 with the voice helper beside it, and opens the browser.
 * `--no-open` leaves the browser alone; `--port <n>` picks the port.
 *
 * One copy per install: a second launch opens a window onto the copy already running. The app window uses its
 * own browser profile, so its browser process lives exactly as long as the window, and closing the last
 * Synapse window stops the app. A plain browser tab cannot be watched, so then the app runs until Ctrl+C.
 */
import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { findOnPath } from "./check-synapse-setup.mjs";
import { findFreePort, hasUv, runTogether, voiceHelperFor } from "./dev-with-voice-helper.mjs";
import { defaultCacheDir } from "./setup-synapse.mjs";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const log = (message) => console.log(`[app] ${message}`);

/** What the build is made from. public/vad is copied in by every build and dev start, so it says nothing. */
const SOURCES = ["src", "public", "package.json", "package-lock.json", "next.config.ts", "postcss.config.mjs", "tsconfig.json",
  // NEXT_PUBLIC_ values are written into the build.
  ".env", ".env.local", ".env.production", ".env.production.local"];
const GENERATED = new Set([path.join("public", "vad")]);

/** The newest change time under `relative`, in ms; 0 when it does not exist. */
function newestChange(root, relative) {
  if (GENERATED.has(relative)) return 0;
  let stat;
  try {
    stat = fs.statSync(path.join(root, relative));
  } catch {
    return 0;
  }
  if (!stat.isDirectory()) return stat.mtimeMs;
  return fs.readdirSync(path.join(root, relative)).reduce((newest, name) => Math.max(newest, newestChange(root, path.join(relative, name))), stat.mtimeMs);
}

/** True when `.next/BUILD_ID` exists and nothing the build is made from changed after it. */
export function buildIsFresh(root = repoRoot) {
  let built;
  try {
    built = fs.statSync(path.join(root, ".next", "BUILD_ID")).mtimeMs;
  } catch {
    return false;
  }
  return SOURCES.every((source) => newestChange(root, source) <= built);
}

/** Reads `--port <n>`, `--no-open`, and `--browser`; anything else is refused so a typo is not silently ignored. */
export function readAppArgs(argv) {
  const options = { port: undefined, open: true, browserTab: false };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--no-open") options.open = false;
    else if (argv[i] === "--browser") options.browserTab = true;
    else if ((argv[i] === "--port" || argv[i] === "-p") && /^\d+$/.test(argv[i + 1] ?? "")) {
      const port = Number(argv[++i]);
      // 0 would let Next pick a port the helper and the browser never hear of.
      if (port < 1 || port > 65535) throw new Error(`Port ${port} is out of range. Use a port from 1 to 65535.`);
      options.port = port;
    } else throw new Error(`Unknown option ${argv[i]}. Use --port <number>, --browser, or --no-open.`);
  }
  return options;
}

/** The app and helper to run on `port`; no helper without uv. */
export function appProcesses(port, { uv }) {
  const nextBin = path.join(repoRoot, "node_modules", "next", "dist", "bin", "next");
  const app = { name: "app", command: process.execPath, args: [nextBin, "start", "--hostname", "127.0.0.1", "--port", String(port)] };
  return { app, helper: uv ? voiceHelperFor(port, undefined, process.env.SYNAPSE_STT_MODEL) : null };
}

/** The platform's own "open this address" command. */
export function browserOpener(url, platform = process.platform) {
  if (platform === "darwin") return { command: "open", args: [url] };
  if (platform === "win32") return { command: "cmd", args: ["/c", "start", "", url] };
  return { command: "xdg-open", args: [url] };
}

/** The browser profile the app window uses, kept apart from the user's own browsing. */
export function appWindowProfileDir(cacheDir = defaultCacheDir()) {
  return path.join(cacheDir, "app-window");
}

/**
 * Opens Synapse Local in a clean standalone app window (`--app=<url>`) via an installed Chromium-family
 * browser when available (`ownsWindow`: the process ends when the window closes), falling back to the
 * user's default browser.
 */
export function appWindowOpener(url, { platform = process.platform, find = (cmd) => findOnPath(cmd, { platform }), profileDir = appWindowProfileDir() } = {}) {
  const windowArgs = [`--app=${url}`, `--user-data-dir=${profileDir}`, "--no-first-run", "--no-default-browser-check"];
  if (platform === "darwin") {
    const macBrowsers = [
      "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
      "/Applications/Brave Browser.app/Contents/MacOS/Brave Browser",
      "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
      "/Applications/Chromium.app/Contents/MacOS/Chromium",
    ];
    for (const bin of macBrowsers) {
      if (fs.existsSync(bin)) return { command: bin, args: windowArgs, ownsWindow: true };
    }
    return browserOpener(url, platform);
  }

  if (platform === "win32") {
    const roots = [process.env.PROGRAMFILES, process.env["PROGRAMFILES(X86)"], process.env.LOCALAPPDATA].filter(Boolean);
    const rels = [
      path.join("Google", "Chrome", "Application", "chrome.exe"),
      path.join("Microsoft", "Edge", "Application", "msedge.exe"),
      path.join("BraveSoftware", "Brave-Browser", "Application", "brave.exe"),
    ];
    for (const root of roots) {
      for (const rel of rels) {
        const full = path.join(root, rel);
        if (fs.existsSync(full)) return { command: full, args: windowArgs, ownsWindow: true };
      }
    }
    return browserOpener(url, platform);
  }

  for (const bin of ["google-chrome", "google-chrome-stable", "chromium", "chromium-browser", "brave-browser", "microsoft-edge"]) {
    const found = find(bin);
    if (found) return { command: found, args: windowArgs, ownsWindow: true };
  }
  return browserOpener(url, platform);
}

/** Where the running copy of this install records itself; one file per install folder. */
export function instanceFilePath(root = repoRoot, cacheDir = defaultCacheDir()) {
  const id = createHash("sha256").update(root).digest("hex").slice(0, 12);
  return path.join(cacheDir, `running-${id}.json`);
}

const processIsAlive = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    // EPERM: alive, but someone else's process.
    return error.code === "EPERM";
  }
};

/** True for the Synapse Local page: its `application-name` meta tag, not any page that says "Synapse". */
export function isSynapseLocalPage(html) {
  return /<meta\s+name="application-name"\s+content="Synapse Local"/.test(html);
}

/** True when `url` answers with the Synapse Local page, not just anything on that port. */
async function servesSynapse(url) {
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(2000) });
    return response.ok && isSynapseLocalPage(await response.text());
  } catch {
    return false;
  }
}

/** The address of this install's copy that is already running, or null. A stale record is removed. */
export async function findRunningInstance(file, { isAlive = processIsAlive, isServing = servesSynapse } = {}) {
  let record;
  try {
    record = JSON.parse(fs.readFileSync(file, "utf8"));
  } catch (error) {
    if (error.code === "ENOENT") return null;
    console.warn(`[app] removing an unreadable ${file} (${error.message}).`);
    fs.rmSync(file, { force: true });
    return null;
  }
  const url = `http://127.0.0.1:${record?.port}`;
  if (Number.isInteger(record?.pid) && Number.isInteger(record?.port) && isAlive(record.pid) && (await isServing(url))) return url;
  fs.rmSync(file, { force: true });
  return null;
}

/** Opens the Synapse window or tab; returns the opener process and whether its exit means the window closed. */
function openSynapse(url, { browserTab }) {
  const opener = browserTab ? browserOpener(url) : appWindowOpener(url);
  if (opener.ownsWindow) fs.mkdirSync(appWindowProfileDir(), { recursive: true });
  const child = spawn(opener.command, opener.args, { stdio: "ignore", detached: true });
  child.on("error", (error) => console.warn(`[app] could not open the GUI (${error.message}); open ${url} yourself.`));
  return { child, ownsWindow: Boolean(opener.ownsWindow) };
}

/** An app window that exits this fast handed itself to a window already open, so it says nothing about closing. */
export const HANDOFF_MS = 3000;

async function waitUntilServing(url, ms = 60_000) {
  const until = Date.now() + ms;
  while (Date.now() < until) {
    const ok = await fetch(url).then((r) => r.ok, () => false);
    if (ok) return true;
    await new Promise((r) => setTimeout(r, 300));
  }
  return false;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  let options;
  try {
    options = readAppArgs(process.argv.slice(2));
  } catch (error) {
    console.error(`[app] ${error.message}`);
    process.exit(2);
  }
  const instanceFile = instanceFilePath();
  const runningUrl = await findRunningInstance(instanceFile);
  if (runningUrl) {
    log(`Synapse is already running at ${runningUrl}; opening it.`);
    if (options.open) openSynapse(runningUrl, options).child.unref();
    process.exit(0);
  }
  if (!buildIsFresh()) {
    log("building the app (the first time, or after the source changed); this takes a minute.");
    const nextBin = path.join(repoRoot, "node_modules", "next", "dist", "bin", "next");
    // The VAD assets the build serves come from prebuild, which npm runs only for `npm run build`.
    const steps = [[path.join(repoRoot, "scripts", "copy-vad-assets.mjs")], [nextBin, "build"]];
    for (const args of steps) {
      const result = spawnSync(process.execPath, args, { cwd: repoRoot, stdio: "inherit" });
      if (result.status !== 0) {
        console.error(`[app] the build failed (${result.error?.message ?? `exit ${result.status}`}); fix the error above and start Synapse again.`);
        process.exit(1);
      }
    }
  }
  const port = options.port ?? (await findFreePort());
  const uv = hasUv();
  if (!uv) log("uv was not found, so speech is off. Run synapse-local setup (or install it from https://docs.astral.sh/uv/) and start Synapse again.");
  const { app, helper } = appProcesses(port, { uv });
  const url = `http://127.0.0.1:${port}`;
  log(`starting Synapse at ${url}`);
  const windowClosed = new AbortController();
  const running = runTogether(app, helper, { stopOn: windowClosed.signal });
  let window = null;
  waitUntilServing(url).then((serving) => {
    if (!serving) return log(`the app did not answer within a minute; open ${url} yourself once it is up.`);
    fs.mkdirSync(path.dirname(instanceFile), { recursive: true });
    fs.writeFileSync(instanceFile, JSON.stringify({ pid: process.pid, port }));
    if (!options.open) return;
    const openedAt = Date.now();
    window = openSynapse(url, options);
    if (!window.ownsWindow) return window.child.unref();
    window.child.on("exit", () => {
      if (Date.now() - openedAt < HANDOFF_MS) return log("the window joined a browser that was already open; press Ctrl+C here to stop Synapse.");
      log("the Synapse window was closed; stopping.");
      windowClosed.abort();
    });
  });
  running.then((code) => {
    try {
      if (JSON.parse(fs.readFileSync(instanceFile, "utf8")).pid === process.pid) fs.rmSync(instanceFile, { force: true });
    } catch {
      // Never written (the app stopped before it served) or already gone.
    }
    // Stopped from the terminal: close the window too, so it is not left on a dead page.
    if (window?.ownsWindow && window.child.exitCode === null && window.child.signalCode === null) window.child.kill();
    process.exit(code);
  });
}
