#!/usr/bin/env node
/**
 * `npm run app`: the everyday way to use Synapse. Builds the app when the build is missing or older than the
 * source, starts it on the first free port from 3000 with the voice helper beside it, and opens the browser.
 * `--no-open` leaves the browser alone; `--port <n>` picks the port.
 */
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { findOnPath } from "./check-synapse-setup.mjs";
import { findFreePort, hasUv, runTogether, voiceHelperFor } from "./dev-with-voice-helper.mjs";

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

/**
 * Opens Synapse Local in a clean standalone app window (`--app=<url>`) via an installed Chromium-family
 * browser when available, falling back smoothly to the user's default browser.
 */
export function appWindowOpener(url, { platform = process.platform, find = (cmd) => findOnPath(cmd, { platform }) } = {}) {
  if (platform === "darwin") {
    const macBrowsers = [
      "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
      "/Applications/Brave Browser.app/Contents/MacOS/Brave Browser",
      "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
      "/Applications/Chromium.app/Contents/MacOS/Chromium",
    ];
    for (const bin of macBrowsers) {
      if (fs.existsSync(bin)) return { command: bin, args: [`--app=${url}`] };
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
        if (fs.existsSync(full)) return { command: full, args: [`--app=${url}`] };
      }
    }
    return browserOpener(url, platform);
  }

  for (const bin of ["google-chrome", "google-chrome-stable", "chromium", "chromium-browser", "brave-browser", "microsoft-edge"]) {
    const found = find(bin);
    if (found) return { command: found, args: [`--app=${url}`] };
  }
  return browserOpener(url, platform);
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
  if (!buildIsFresh()) {
    log("building the app (the first time, or after the source changed); this takes a minute.");
    const nextBin = path.join(repoRoot, "node_modules", "next", "dist", "bin", "next");
    // The VAD assets the build serves come from prebuild, which npm runs only for `npm run build`.
    const steps = [[path.join(repoRoot, "scripts", "copy-vad-assets.mjs")], [nextBin, "build"]];
    for (const args of steps) {
      const result = spawnSync(process.execPath, args, { cwd: repoRoot, stdio: "inherit" });
      if (result.status !== 0) {
        console.error(`[app] the build failed (${result.error?.message ?? `exit ${result.status}`}); fix the error above and run npm run app again.`);
        process.exit(1);
      }
    }
  }
  const port = options.port ?? (await findFreePort());
  const uv = hasUv();
  if (!uv) log("uv was not found, so speech is off. Install it from https://docs.astral.sh/uv/ and run npm run app again.");
  const { app, helper } = appProcesses(port, { uv });
  const url = `http://127.0.0.1:${port}`;
  log(`starting Synapse at ${url}`);
  const running = runTogether(app, helper);
  if (options.open) {
    waitUntilServing(url).then((serving) => {
      if (!serving) return log(`the app did not answer within a minute; open ${url} yourself once it is up.`);
      const { command, args } = options.browserTab ? browserOpener(url) : appWindowOpener(url);
      const opener = spawn(command, args, { stdio: "ignore", detached: true });
      opener.on("error", (error) => console.warn(`[app] could not open the GUI (${error.message}); open ${url} yourself.`));
      opener.unref();
    });
  }
  running.then((code) => process.exit(code));
}
