#!/usr/bin/env node
/**
 * `npm run app`: the everyday way to use Synapse. Builds the app when the build is missing or older than the
 * source, starts it on the first free port from 3000 with the voice helper beside it, and opens the browser.
 * `--no-open` leaves the browser alone; `--port <n>` picks the port.
 *
 * One copy per install: a second launch opens a window onto the copy already running. The app window uses its
 * own browser profile, so its browser process lives exactly as long as the window, and closing the last
 * Synapse window stops the app. A plain browser tab cannot be watched, so then the app runs until Ctrl+C.
 *
 * Each start makes a launch token (phase 10 decision 6). The server only answers API calls from a page that opened
 * `/?launch=<code>`, a one-time code made from the token, so other users and programs on this machine cannot drive
 * it. The token sits in the app's environment and the running file, readable only by this user, so a second launch
 * can make a code for its window too.
 */
import { spawn, spawnSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { makeLaunchOpenCode } from "../src/lib/http/launch-open-code.mjs";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { findOnPath } from "./check-synapse-setup.mjs";
import { findFreePort, hasUv, runTogether, voiceHelperFor } from "./dev-with-voice-helper.mjs";
import { defaultCacheDir } from "./setup-synapse.mjs";
import { nextBinPath } from "./find-package-dir.mjs";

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
  const nextBin = nextBinPath(repoRoot);
  const exitWithLauncher = pathToFileURL(path.join(repoRoot, "scripts", "exit-when-stdin-closes.mjs")).href;
  const app = {
    name: "app",
    command: process.execPath,
    args: ["--import", exitWithLauncher, nextBin, "start", "--hostname", "127.0.0.1", "--port", String(port)],
    exitWithParent: true,
  };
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

/**
 * The address that opens Synapse and hands the page its launch cookie: a one-time code, never the token, since a
 * browser's command line is readable by other users. A link printed for a person to open lives longer.
 */
export function launchUrl(url, launchToken, options) {
  return launchToken ? `${url}/?launch=${makeLaunchOpenCode(launchToken, options)}` : url;
}

/** A link a person opens from this terminal; a menu launch's output goes to a log file, which never gets a code. */
function linkToPrint(url, launchToken) {
  return process.stdout.isTTY ? launchUrl(url, launchToken, { lifetimeMs: 60 * 60_000 }) : `${url} (run synapse-local to open it with its launch key)`;
}

/** Records this running copy for the next launch; only this user may read it, since it holds the launch token. */
export function recordRunningInstance(file, record) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.rmSync(file, { force: true }); // the mode below applies only to a new file
  fs.writeFileSync(file, JSON.stringify(record), { mode: 0o600 });
}

/** This install's copy that is already running, as its address and launch token, or null. A stale record is removed. */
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
  const token = typeof record?.launchToken === "string" ? record.launchToken : undefined;
  if (Number.isInteger(record?.pid) && Number.isInteger(record?.port) && isAlive(record.pid) && (await isServing(url))) return { url, launchToken: token };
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

/**
 * For a copy nobody can stop (no terminal, no window of its own, e.g. a menu launch with only Firefox):
 * calls `stop` once no open page has checked in for `idleMs`. The page checks in once a minute.
 * Returns a function that ends the watch.
 */
export function stopWhenNoPageIsOpen(url, launchToken, stop, { idleMs = 15 * 60_000, everyMs = 60_000, fetchImpl = fetch, now = Date.now } = {}) {
  const startedAt = now();
  const headers = { origin: url, cookie: `synapse_launch_${new URL(url).port}=${launchToken}` };
  const timer = setInterval(async () => {
    const reply = await fetchImpl(`${url}/api/app/heartbeat`, { headers })
      .then((response) => (response.ok ? response.json() : Promise.reject(new Error(`status ${response.status}`))))
      .catch((error) => {
        console.warn(`[app] could not ask the app whether a page is open: ${error.message}`);
        return null;
      });
    if (!reply) return;
    // Never checked in: count from the start, in case the page never loaded.
    if ((reply.idleMs ?? now() - startedAt) < idleMs) return;
    clearInterval(timer);
    stop();
  }, everyMs);
  timer.unref();
  return () => clearInterval(timer);
}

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
  const running = await findRunningInstance(instanceFile);
  if (running) {
    log(`Synapse is already running at ${running.url}; opening it.`);
    if (options.open) openSynapse(launchUrl(running.url, running.launchToken), options).child.unref();
    else log(`open ${linkToPrint(running.url, running.launchToken)} to use Synapse.`);
    process.exit(0);
  }
  if (!buildIsFresh()) {
    log("building the app (the first time, or after the source changed); this takes a minute.");
    const nextBin = nextBinPath(repoRoot);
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
  const launchToken = randomBytes(32).toString("base64url");
  // Only the app gets the token: not the voice helper, and not the browser this launcher opens.
  app.env = { ...process.env, SYNAPSE_LAUNCH_TOKEN: launchToken };
  log(`starting Synapse at ${url}`);
  const windowClosed = new AbortController();
  const appRunning = runTogether(app, helper, { stopOn: windowClosed.signal });
  let window = null;
  waitUntilServing(url).then((serving) => {
    if (!serving) return log(`the app did not answer within a minute; open ${linkToPrint(url, launchToken)} yourself once it is up.`);
    recordRunningInstance(instanceFile, { pid: process.pid, port, launchToken });
    if (!options.open) return log(`open ${linkToPrint(url, launchToken)} to use Synapse.`);
    const openedAt = Date.now();
    window = openSynapse(launchUrl(url, launchToken), options);
    // A menu launch has no terminal, so without a window of its own nothing could ever stop it.
    const stopWhenIdle = () => stopWhenNoPageIsOpen(url, launchToken, () => {
      log("no Synapse page has been open for 15 minutes; stopping.");
      windowClosed.abort();
    });
    if (!window.ownsWindow) {
      window.child.unref();
      if (!process.stdin.isTTY) stopWhenIdle();
      return;
    }
    window.child.on("exit", () => {
      if (Date.now() - openedAt < HANDOFF_MS) {
        if (!process.stdin.isTTY) return stopWhenIdle();
        return log("the window joined a browser that was already open; press Ctrl+C here to stop Synapse.");
      }
      log("the Synapse window was closed; stopping.");
      windowClosed.abort();
    });
  });
  appRunning.then((code) => {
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
