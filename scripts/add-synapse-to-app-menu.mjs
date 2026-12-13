/**
 * Puts Synapse Local in the user's own app menu, so after the first `synapse-local` it opens like any
 * installed app: a `.desktop` entry on Linux, `~/Applications/Synapse Local.app` on macOS, and Start Menu
 * and Desktop shortcuts on Windows. Everything is per user and needs no admin rights.
 *
 * Each entry runs `node bin/synapse-local.mjs --from-app-menu`. A menu launch does not get the terminal's
 * PATH (nvm, uv and the AI CLIs often live in folders only the shell adds), so every terminal launch saves
 * its PATH folders here and a menu launch adds them back (`restoreTerminalPath`).
 *
 * Entries are written when what they point at changes, not on every launch, so a shortcut the user deleted
 * stays deleted until Synapse moves. `SYNAPSE_NO_APP_MENU=1` turns this off; `synapse-local remove-shortcuts`
 * takes the entries away again.
 */
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const APP_NAME = "Synapse Local";
const COMMENT = "Local-first AI voice tutor for your slides and PDFs";
const FROM_APP_MENU = "--from-app-menu";
const log = (message) => console.log(`[app-menu] ${message}`);

/**
 * Where the menu state (what the entries point at, the saved PATH folders) lives.
 * @param {Record<string, string | undefined>} [env]
 * @param {string} [home]
 */
export function appMenuStatePath(env = process.env, home = os.homedir()) {
  const config = env.XDG_CONFIG_HOME?.trim() || path.join(home, ".config");
  return path.join(config, "synapse-local", "app-menu.json");
}

/**
 * The node a menu entry should run. `process.execPath` is the resolved real file, which for Homebrew or a
 * versioned install is a folder that the next upgrade deletes. A `node` on PATH that is the same file (such as
 * /opt/homebrew/bin/node) keeps working after an upgrade, so it is preferred.
 */
export function stableNodePath({ execPath = process.execPath, pathEnv = process.env.PATH, platform = process.platform } = {}) {
  const real = (file) => {
    try {
      return fs.realpathSync(file);
    } catch {
      return null;
    }
  };
  const target = real(execPath);
  const name = platform === "win32" ? "node.exe" : "node";
  for (const folder of (pathEnv ?? "").split(path.delimiter)) {
    if (!path.isAbsolute(folder)) continue;
    const candidate = path.join(folder, name);
    if (candidate !== execPath && target && real(candidate) === target) return candidate;
  }
  return execPath;
}

/** What a menu entry starts, from this install. */
export function launchTarget({ node = stableNodePath(), root = repoRoot } = {}) {
  return {
    node,
    bin: path.join(root, "bin", "synapse-local.mjs"),
    root,
    iconPng: path.join(root, "desktop", "icons", "synapse-local.png"),
    iconIco: path.join(root, "desktop", "icons", "synapse-local.ico"),
  };
}

/**
 * The per-user files each platform's entry lives in.
 * @param {string} [platform]
 * @param {{ env?: Record<string, string | undefined>, home?: string, windowsDesktop?: string }} [options]
 */
export function appMenuLocations(platform = process.platform, { env = process.env, home = os.homedir(), windowsDesktop } = {}) {
  if (platform === "linux") {
    const data = env.XDG_DATA_HOME?.trim() || path.join(home, ".local", "share");
    return { desktopEntry: path.join(data, "applications", "synapse-local.desktop") };
  }
  if (platform === "darwin") return { appBundle: path.join(home, "Applications", `${APP_NAME}.app`) };
  if (platform === "win32") {
    const appData = env.APPDATA || path.join(home, "AppData", "Roaming");
    return {
      startMenuShortcut: path.join(appData, "Microsoft", "Windows", "Start Menu", "Programs", `${APP_NAME}.lnk`),
      desktopShortcut: path.join(windowsDesktop ?? path.join(home, "Desktop"), `${APP_NAME}.lnk`),
    };
  }
  return {};
}

/**
 * Why this install should not get menu entries, or null when it should.
 * @param {{ root?: string, env?: Record<string, string | undefined>, platform?: string }} [options]
 */
export function skipReason({ root = repoRoot, env = process.env, platform = process.platform } = {}) {
  if (env.SYNAPSE_NO_APP_MENU === "1") return "SYNAPSE_NO_APP_MENU=1";
  if (!["linux", "darwin", "win32"].includes(platform)) return `no app menu support on ${platform}`;
  // npx runs from a throwaway cache folder; a shortcut there would break once npx cleans it.
  if (root.split(/[\\/]/).includes("_npx")) return "running through npx, which uses a temporary folder";
  return null;
}

function rejectLineBreaks(...values) {
  for (const value of values) {
    if (/[\r\n]/.test(value)) throw new Error(`the path ${JSON.stringify(value)} holds a line break, which a menu entry cannot hold`);
  }
}

/**
 * One argument of a desktop entry `Exec` line: quoted, with `" \` $` escaped inside the quotes, then the
 * key-file escaping (`\` doubled) on top, and `%` doubled so it is not read as a field code.
 */
export function desktopExecArg(arg) {
  rejectLineBreaks(arg);
  const quoted = `"${arg.replace(/[\\"`$]/g, (c) => `\\${c}`)}"`;
  return quoted.replace(/\\/g, "\\\\").replace(/%/g, "%%");
}

/** The Linux `.desktop` file for `target`. */
export function linuxDesktopEntry(target) {
  rejectLineBreaks(target.iconPng);
  const exec = [target.node, target.bin, FROM_APP_MENU].map(desktopExecArg).join(" ");
  return [
    "[Desktop Entry]",
    "Type=Application",
    "Version=1.0",
    `Name=${APP_NAME}`,
    "GenericName=AI voice tutor",
    `Comment=${COMMENT}`,
    `Exec=${exec}`,
    `Icon=${target.iconPng.replace(/\\/g, "\\\\")}`,
    "Terminal=false",
    "Categories=Education;",
    "Keywords=tutor;study;voice;slides;pdf;",
    "StartupNotify=false",
    "",
  ].join("\n");
}

/** A POSIX shell single-quoted word. */
export function shellQuote(value) {
  return `'${value.replace(/'/g, `'\\''`)}'`;
}

function xmlEscape(value) {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

/** The macOS app bundle's Info.plist. LSUIElement keeps a second Dock icon away: the window is the browser's. */
export function macInfoPlist(version) {
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleName</key><string>${APP_NAME}</string>
  <key>CFBundleDisplayName</key><string>${APP_NAME}</string>
  <key>CFBundleIdentifier</key><string>io.github.heisck.synapse-local</string>
  <key>CFBundleExecutable</key><string>synapse-local</string>
  <key>CFBundleIconFile</key><string>synapse-local</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>CFBundleShortVersionString</key><string>${xmlEscape(version)}</string>
  <key>LSUIElement</key><true/>
</dict>
</plist>
`;
}

/** The script inside the macOS app bundle. */
export function macLaunchScript(target) {
  rejectLineBreaks(target.node, target.bin);
  return `#!/bin/sh\n# Opens Synapse Local (written by synapse-local).\nexec ${shellQuote(target.node)} ${shellQuote(target.bin)} ${FROM_APP_MENU}\n`;
}

/**
 * PowerShell that writes one Windows shortcut. Paths arrive in environment variables, so nothing in them is
 * ever read as PowerShell. WindowStyle 7 starts the console minimised; closing it stops Synapse.
 */
export const WINDOWS_SHORTCUT_SCRIPT = [
  "$ErrorActionPreference = 'Stop'",
  "$s = (New-Object -ComObject WScript.Shell).CreateShortcut($env:SYNAPSE_LNK)",
  "$s.TargetPath = $env:SYNAPSE_NODE",
  "$s.Arguments = $env:SYNAPSE_ARGS",
  "$s.WorkingDirectory = $env:SYNAPSE_ROOT",
  "$s.IconLocation = $env:SYNAPSE_ICON",
  "$s.Description = $env:SYNAPSE_COMMENT",
  "$s.WindowStyle = 7",
  "$s.Save()",
].join("; ");

/** Environment for WINDOWS_SHORTCUT_SCRIPT. Windows paths cannot hold `"`, so plain quoting is safe. */
export function windowsShortcutEnv(target, shortcutPath) {
  return {
    SYNAPSE_LNK: shortcutPath,
    SYNAPSE_NODE: target.node,
    SYNAPSE_ARGS: `"${target.bin}" ${FROM_APP_MENU}`,
    SYNAPSE_ROOT: target.root,
    SYNAPSE_ICON: `${target.iconIco},0`,
    SYNAPSE_COMMENT: COMMENT,
  };
}

function readState(statePath) {
  try {
    return JSON.parse(fs.readFileSync(statePath, "utf8"));
  } catch (error) {
    if (error.code !== "ENOENT") console.warn(`[app-menu] could not read ${statePath} (${error.message}); starting fresh.`);
    return {};
  }
}

function writeIfChanged(file, content, mode) {
  let current;
  try {
    current = fs.readFileSync(file, "utf8");
  } catch {
    current = undefined;
  }
  if (current !== content) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, content, mode ? { mode } : undefined);
  }
  if (mode) fs.chmodSync(file, mode);
}

/** The absolute folders of a PATH, in order, without repeats: what a terminal launch saves for menu launches. */
export function absolutePathFolders(pathValue, delimiter = path.delimiter) {
  return mergePathFolders(
    (pathValue ?? "").split(delimiter).filter((folder) => path.isAbsolute(folder)).join(delimiter),
    "",
    delimiter,
  );
}

/** PATH folders, in order, without repeats or blanks. */
export function mergePathFolders(first, second, delimiter = path.delimiter) {
  const seen = new Set();
  const out = [];
  for (const folder of [...(first ?? "").split(delimiter), ...(second ?? "").split(delimiter)]) {
    if (folder && !seen.has(folder)) {
      seen.add(folder);
      out.push(folder);
    }
  }
  return out.join(delimiter);
}

/**
 * On a menu launch, adds back the PATH folders saved by terminal launches, after the ones already there.
 * @param {{ env?: Record<string, string | undefined>, statePath?: string }} [options]
 */
export function restoreTerminalPath({ env = process.env, statePath = appMenuStatePath(env) } = {}) {
  const saved = readState(statePath).terminalPath;
  if (typeof saved === "string" && saved) env.PATH = mergePathFolders(env.PATH, saved);
}

function installLinux(target, locations) {
  writeIfChanged(locations.desktopEntry, linuxDesktopEntry(target), 0o755);
  // Optional: refreshes the menu cache on desktops that keep one. Missing is fine.
  spawnSync("update-desktop-database", [path.dirname(locations.desktopEntry)], { stdio: "ignore" });
  return [locations.desktopEntry];
}

/** Versions before 0.1.0-beta.2 put a `.command` launcher here; the app bundle replaces it. */
const legacyMacLauncher = (appBundle) => path.join(path.dirname(appBundle), `${APP_NAME}.command`);

function installMac(target, locations, version) {
  fs.rmSync(legacyMacLauncher(locations.appBundle), { force: true });
  const contents = path.join(locations.appBundle, "Contents");
  writeIfChanged(path.join(contents, "Info.plist"), macInfoPlist(version));
  writeIfChanged(path.join(contents, "MacOS", "synapse-local"), macLaunchScript(target), 0o755);
  const icns = path.join(contents, "Resources", "synapse-local.icns");
  if (!fs.existsSync(icns)) {
    fs.mkdirSync(path.dirname(icns), { recursive: true });
    const made = spawnSync("sips", ["-s", "format", "icns", target.iconPng, "--out", icns], { stdio: "ignore" });
    if (made.status !== 0) console.warn(`[app-menu] could not make the app icon with sips (${made.error?.message ?? `exit ${made.status}`}); the app gets the default icon.`);
  }
  return [locations.appBundle];
}

function installWindows(target, locations, { addDesktopShortcut }) {
  const shortcuts = [locations.startMenuShortcut, ...(addDesktopShortcut ? [locations.desktopShortcut] : [])];
  for (const shortcut of shortcuts) {
    fs.mkdirSync(path.dirname(shortcut), { recursive: true });
    const made = spawnSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", WINDOWS_SHORTCUT_SCRIPT], {
      env: { ...process.env, ...windowsShortcutEnv(target, shortcut) },
      stdio: ["ignore", "ignore", "pipe"],
      encoding: "utf8",
      timeout: 30_000,
    });
    if (made.status !== 0) throw new Error(`PowerShell could not write ${shortcut}: ${made.error?.message ?? made.stderr?.trim() ?? `exit ${made.status}`}`);
  }
  return shortcuts;
}

/** The Windows Desktop folder, which OneDrive may have moved. */
function windowsDesktopFolder() {
  const found = spawnSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", "[Environment]::GetFolderPath('Desktop')"], { encoding: "utf8", timeout: 15_000 });
  const folder = found.status === 0 ? found.stdout.trim() : "";
  return folder || undefined;
}

/**
 * Adds or refreshes this install's app menu entries and saves the terminal's PATH folders. Never throws:
 * a menu entry is a convenience, so a failure is logged and Synapse starts anyway.
 * @param {{ platform?: string, env?: Record<string, string | undefined>, home?: string,
 *   target?: ReturnType<typeof launchTarget>, version?: string, fromAppMenu?: boolean, windowsDesktop?: string,
 *   addAgain?: boolean }} [options]
 *   `addAgain` (from `synapse-local add-shortcuts`) undoes `remove-shortcuts`; without it a removal stays.
 */
export function addSynapseToAppMenu({
  platform = process.platform,
  env = process.env,
  home = os.homedir(),
  target = launchTarget(),
  version = "0.0.0",
  fromAppMenu = false,
  windowsDesktop,
  addAgain = false,
} = {}) {
  const reason = skipReason({ root: target.root, env, platform });
  if (reason) return { added: [], skipped: reason };
  const statePath = appMenuStatePath(env, home);
  try {
    const saved = readState(statePath);
    if (saved.removed && !addAgain) return { added: [], skipped: "removed by synapse-local remove-shortcuts" };
    // Adding again starts clean, so every entry (and the Windows Desktop shortcut) is written once more.
    const state = addAgain ? {} : saved;
    // A menu launch's own PATH is the thin desktop one: keep the saved terminal PATH as it is.
    const terminalPath = fromAppMenu ? saved.terminalPath : absolutePathFolders(env.PATH);
    const pointsAt = { node: target.node, bin: target.bin, version: platform === "darwin" ? version : undefined };
    const unchanged = JSON.stringify(state.pointsAt) === JSON.stringify(pointsAt) && state.platform === platform;

    let added = [];
    if (!unchanged) {
      if (platform === "linux") added = installLinux(target, appMenuLocations(platform, { env, home }));
      else if (platform === "darwin") added = installMac(target, appMenuLocations(platform, { env, home }), version);
      else {
        const locations = appMenuLocations(platform, { env, home, windowsDesktop: windowsDesktop ?? windowsDesktopFolder() });
        added = installWindows(target, locations, { addDesktopShortcut: !state.offeredDesktopShortcut });
      }
      for (const entry of added) log(`added ${APP_NAME} to your apps: ${entry}`);
    }
    const next = { platform, pointsAt, terminalPath, offeredDesktopShortcut: state.offeredDesktopShortcut || platform === "win32" };
    if (JSON.stringify(next) !== JSON.stringify(saved)) {
      fs.mkdirSync(path.dirname(statePath), { recursive: true });
      fs.writeFileSync(statePath, `${JSON.stringify(next, null, 2)}\n`);
    }
    return { added, skipped: null };
  } catch (error) {
    console.warn(`[app-menu] could not add ${APP_NAME} to your app menu (${error.message}); run synapse-local from a terminal instead.`);
    return { added: [], skipped: error.message };
  }
}

/**
 * Takes away every app menu entry this module writes and records the removal, so later launches leave them off
 * until `synapse-local add-shortcuts`. Returns the paths removed.
 * @param {{ platform?: string, env?: Record<string, string | undefined>, home?: string }} [options]
 */
export function removeSynapseFromAppMenu({ platform = process.platform, env = process.env, home = os.homedir() } = {}) {
  const locations = appMenuLocations(platform, { env, home, windowsDesktop: platform === "win32" ? windowsDesktopFolder() : undefined });
  const entries = Object.values(locations);
  if (locations.appBundle) entries.push(legacyMacLauncher(locations.appBundle));
  const removed = [];
  for (const entry of entries) {
    if (fs.existsSync(entry)) {
      fs.rmSync(entry, { recursive: true, force: true });
      removed.push(entry);
    }
  }
  const statePath = appMenuStatePath(env, home);
  fs.mkdirSync(path.dirname(statePath), { recursive: true });
  fs.writeFileSync(statePath, `${JSON.stringify({ ...readState(statePath), removed: true }, null, 2)}\n`);
  return removed;
}

// `node scripts/add-synapse-to-app-menu.mjs`: what install.sh and install.ps1 run after setup.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { version } = JSON.parse(fs.readFileSync(path.join(repoRoot, "package.json"), "utf8"));
  const result = addSynapseToAppMenu({ version });
  if (result.skipped) log(`not added (${result.skipped}).`);
  else if (!result.added.length) log(`${APP_NAME} is already in your app menu.`);
}
