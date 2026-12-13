import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  absolutePathFolders,
  addSynapseToAppMenu,
  appMenuLocations,
  appMenuStatePath,
  desktopExecArg,
  launchTarget,
  linuxDesktopEntry,
  macInfoPlist,
  macLaunchScript,
  mergePathFolders,
  removeSynapseFromAppMenu,
  restoreTerminalPath,
  shellQuote,
  skipReason,
  stableNodePath,
  windowsShortcutEnv,
} from "../../scripts/add-synapse-to-app-menu.mjs";

let home: string;
let env: Record<string, string>;
// Literal POSIX paths, so the generated text is the same on every OS the tests run on.
const target = (overrides: Partial<ReturnType<typeof launchTarget>> = {}) => ({
  node: "/opt/node 22/bin/node",
  bin: "/home/a b/synapse-local/bin/synapse-local.mjs",
  root: "/home/a b/synapse-local",
  iconPng: "/home/a b/synapse-local/desktop/icons/synapse-local.png",
  iconIco: "/home/a b/synapse-local/desktop/icons/synapse-local.ico",
  ...overrides,
});

beforeEach(() => {
  home = fs.mkdtempSync(path.join(os.tmpdir(), "synapse-menu-"));
  env = { PATH: ["/usr/bin", "/home/u/.local/bin"].join(path.delimiter) };
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
});
afterEach(() => {
  vi.restoreAllMocks();
  fs.rmSync(home, { recursive: true, force: true });
});

describe("desktop entry Exec quoting", () => {
  it("quotes a path with spaces so it stays one argument", () => {
    expect(desktopExecArg("/home/a b/node")).toBe('"/home/a b/node"');
  });

  it("escapes quote, backtick, dollar and backslash, and doubles % so it is not a field code", () => {
    expect(desktopExecArg('/x/"q"`$HOME\\100%')).toBe('"/x/\\\\"q\\\\"\\\\`\\\\$HOME\\\\\\\\100%%"');
  });

  it("rejects a path with a line break instead of writing a broken entry", () => {
    expect(() => desktopExecArg("/bad\npath")).toThrow(/line break/);
  });
});

describe("generated launchers", () => {
  it("writes a Linux entry that starts node on the CLI with the menu flag, no terminal, and the app icon", () => {
    const entry = linuxDesktopEntry(target());
    expect(entry).toContain('Exec="/opt/node 22/bin/node" "/home/a b/synapse-local/bin/synapse-local.mjs" "--from-app-menu"');
    expect(entry).toContain("Icon=/home/a b/synapse-local/desktop/icons/synapse-local.png");
    expect(entry).toContain("Terminal=false");
    expect(entry.startsWith("[Desktop Entry]\n")).toBe(true);
  });

  it("single-quotes macOS script paths, including paths that hold a single quote", () => {
    expect(shellQuote("/Users/o'neil/node")).toBe("'/Users/o'\\''neil/node'");
    const script = macLaunchScript(target({ node: "/Users/o'neil/node" }));
    expect(script.startsWith("#!/bin/sh\n")).toBe(true);
    expect(script).toContain("exec '/Users/o'\\''neil/node' '/home/a b/synapse-local/bin/synapse-local.mjs' --from-app-menu");
  });

  it("escapes the version in the macOS Info.plist", () => {
    const plist = macInfoPlist("1.0.0-beta<&>");
    expect(plist).toContain("<string>1.0.0-beta&lt;&amp;&gt;</string>");
    expect(plist).toContain("<key>CFBundleExecutable</key><string>synapse-local</string>");
  });

  it("passes Windows shortcut paths through environment variables with the CLI path quoted", () => {
    const shortcutEnv = windowsShortcutEnv(target({ bin: "C:\\Users\\A B\\synapse\\bin\\synapse-local.mjs" }), "C:\\x\\Synapse Local.lnk");
    expect(shortcutEnv.SYNAPSE_ARGS).toBe('"C:\\Users\\A B\\synapse\\bin\\synapse-local.mjs" --from-app-menu');
    expect(shortcutEnv.SYNAPSE_LNK).toBe("C:\\x\\Synapse Local.lnk");
  });
});

describe("skipReason", () => {
  it("adds entries for a normal install", () => {
    expect(skipReason({ root: "/usr/lib/node_modules/synapse-local", env: {}, platform: "linux" })).toBeNull();
  });

  it("skips when the user turned it off", () => {
    expect(skipReason({ root: "/x", env: { SYNAPSE_NO_APP_MENU: "1" }, platform: "linux" })).toMatch(/SYNAPSE_NO_APP_MENU/);
  });

  it("skips an npx run, whose folder is temporary", () => {
    expect(skipReason({ root: "/home/u/.npm/_npx/abc/node_modules/synapse-local", env: {}, platform: "linux" })).toMatch(/npx/);
    expect(skipReason({ root: "C:\\Users\\u\\AppData\\Local\\npm-cache\\_npx\\abc\\node_modules\\synapse-local", env: {}, platform: "win32" })).toMatch(/npx/);
  });

  it("skips platforms without an app menu it knows", () => {
    expect(skipReason({ root: "/x", env: {}, platform: "freebsd" })).toMatch(/freebsd/);
  });
});

describe("PATH folders", () => {
  it("merges two PATHs in order without repeats or blanks", () => {
    expect(mergePathFolders("/a::/b", "/b:/c:", ":")).toBe("/a:/b:/c");
    expect(mergePathFolders(undefined, "/c", ":")).toBe("/c");
  });

  it("keeps only absolute folders when saving a terminal PATH", () => {
    expect(absolutePathFolders("/a:bin:./venv::/b:/a", ":")).toBe("/a:/b");
    expect(absolutePathFolders(undefined, ":")).toBe("");
  });

  it("adds the saved terminal folders after the menu launch's own", () => {
    const statePath = appMenuStatePath({ XDG_CONFIG_HOME: home }, home);
    fs.mkdirSync(path.dirname(statePath), { recursive: true });
    fs.writeFileSync(statePath, JSON.stringify({ terminalPath: ["/home/u/.nvm/bin", "/usr/bin"].join(path.delimiter) }));
    const menuEnv: Record<string, string> = { PATH: "/usr/bin" };
    restoreTerminalPath({ env: menuEnv, statePath });
    expect(menuEnv.PATH).toBe(["/usr/bin", "/home/u/.nvm/bin"].join(path.delimiter));
  });

  it("leaves PATH alone when nothing was saved or the state file is corrupt", () => {
    const statePath = path.join(home, "app-menu.json");
    const menuEnv: Record<string, string> = { PATH: "/usr/bin" };
    restoreTerminalPath({ env: menuEnv, statePath });
    fs.writeFileSync(statePath, "{not json");
    restoreTerminalPath({ env: menuEnv, statePath });
    expect(menuEnv.PATH).toBe("/usr/bin");
  });
});

describe("addSynapseToAppMenu on Linux", () => {
  const add = (extra: Record<string, unknown> = {}) => addSynapseToAppMenu({ platform: "linux", env, home, target: target(), version: "1.0.0", ...extra });
  const entryFile = () => {
    const file = appMenuLocations("linux", { env, home }).desktopEntry;
    if (!file) throw new Error("expected a Linux desktop entry path");
    return file;
  };
  const state = () => JSON.parse(fs.readFileSync(appMenuStatePath(env, home), "utf8"));

  it("writes the desktop entry and saves the terminal PATH on the first launch", () => {
    const result = add();
    expect(result.added).toEqual([entryFile()]);
    expect(fs.readFileSync(entryFile(), "utf8")).toContain("--from-app-menu");
    expect(state().terminalPath).toBe(env.PATH);
  });

  it("writes nothing on a later launch when nothing moved", () => {
    add();
    expect(add().added).toEqual([]);
  });

  it("leaves a deleted entry deleted until the install moves, then writes it again", () => {
    add();
    fs.rmSync(entryFile());
    expect(add().added).toEqual([]);
    expect(fs.existsSync(entryFile())).toBe(false);
    expect(addSynapseToAppMenu({ platform: "linux", env, home, target: target({ node: "/new/node" }) }).added).toEqual([entryFile()]);
    expect(fs.readFileSync(entryFile(), "utf8")).toContain('"/new/node"');
  });

  it("keeps the saved terminal PATH when launched from the menu with the desktop's thin PATH", () => {
    add();
    addSynapseToAppMenu({ platform: "linux", env: { PATH: "/usr/bin" }, home, target: target(), fromAppMenu: true });
    expect(state().terminalPath).toBe(env.PATH);
  });

  it("logs and carries on instead of throwing when the menu folder cannot be written", () => {
    const blocker = path.join(home, "not-a-folder");
    fs.writeFileSync(blocker, "x");
    const result = addSynapseToAppMenu({ platform: "linux", env: { ...env, XDG_DATA_HOME: blocker }, home, target: target() });
    expect(result.added).toEqual([]);
    expect(result.skipped).toBeTruthy();
    expect(console.warn).toHaveBeenCalledWith(expect.stringContaining("could not add Synapse Local"));
  });

  it("does nothing at all when turned off", () => {
    expect(addSynapseToAppMenu({ platform: "linux", env: { ...env, SYNAPSE_NO_APP_MENU: "1" }, home, target: target() }).added).toEqual([]);
    expect(fs.existsSync(appMenuStatePath(env, home))).toBe(false);
  });

  it("removes the entry on remove-shortcuts and leaves it off on later launches", () => {
    add();
    const removed = removeSynapseFromAppMenu({ platform: "linux", env, home });
    expect(removed).toEqual([entryFile()]);
    expect(fs.existsSync(entryFile())).toBe(false);
    const later = add();
    expect(later.added).toEqual([]);
    expect(later.skipped).toMatch(/remove-shortcuts/);
    expect(fs.existsSync(entryFile())).toBe(false);
  });

  it("adds the entry again on add-shortcuts after a removal", () => {
    add();
    removeSynapseFromAppMenu({ platform: "linux", env, home });
    expect(add({ addAgain: true }).added).toEqual([entryFile()]);
    expect(state().removed).toBeUndefined();
    expect(add().added).toEqual([]);
  });

  it("replaces the saved terminal PATH with the latest terminal's absolute folders", () => {
    add();
    env.PATH = ["/opt/bin", "relative/bin", "/usr/bin"].join(path.delimiter);
    add();
    expect(state().terminalPath).toBe(["/opt/bin", "/usr/bin"].join(path.delimiter));
  });
});

describe.skipIf(process.platform === "win32")("addSynapseToAppMenu on macOS", () => {
  it("builds a runnable app bundle in ~/Applications, drops the old .command launcher, and rewrites it when the version changes", () => {
    const realIcon = launchTarget().iconPng;
    const legacy = path.join(home, "Applications", "Synapse Local.command");
    fs.mkdirSync(path.dirname(legacy), { recursive: true });
    fs.writeFileSync(legacy, "#!/bin/sh\n");
    const result = addSynapseToAppMenu({ platform: "darwin", env, home, target: target({ iconPng: realIcon }), version: "1.0.0" });
    const bundle = path.join(home, "Applications", "Synapse Local.app");
    expect(fs.existsSync(legacy)).toBe(false);
    expect(result.added).toEqual([bundle]);
    const script = path.join(bundle, "Contents", "MacOS", "synapse-local");
    expect(fs.statSync(script).mode & 0o111).toBeTruthy();
    expect(fs.readFileSync(path.join(bundle, "Contents", "Info.plist"), "utf8")).toContain("<string>1.0.0</string>");
    addSynapseToAppMenu({ platform: "darwin", env, home, target: target({ iconPng: realIcon }), version: "1.0.1" });
    expect(fs.readFileSync(path.join(bundle, "Contents", "Info.plist"), "utf8")).toContain("<string>1.0.1</string>");
  });
});

describe.runIf(process.platform === "win32")("addSynapseToAppMenu on Windows", () => {
  it("creates Start Menu and Desktop shortcuts once, and only the Start Menu one after that", () => {
    const winEnv: NodeJS.ProcessEnv = { ...process.env, APPDATA: path.join(home, "AppData"), XDG_CONFIG_HOME: path.join(home, "config") };
    const desktop = path.join(home, "Desktop");
    const first = addSynapseToAppMenu({ platform: "win32", env: winEnv, home, target: launchTarget(), windowsDesktop: desktop });
    const { startMenuShortcut, desktopShortcut } = appMenuLocations("win32", { env: winEnv, home, windowsDesktop: desktop });
    expect(first.added).toEqual([startMenuShortcut, desktopShortcut]);
    if (!desktopShortcut) throw new Error("expected a Desktop shortcut path on Windows");
    expect(fs.existsSync(startMenuShortcut) && fs.existsSync(desktopShortcut)).toBe(true);
    fs.rmSync(desktopShortcut);
    addSynapseToAppMenu({ platform: "win32", env: winEnv, home, target: launchTarget({ node: process.execPath, root: path.join(home, "moved") }), windowsDesktop: desktop });
    expect(fs.existsSync(desktopShortcut)).toBe(false);
  }, 60_000);
});

describe.skipIf(process.platform === "win32")("stableNodePath", () => {
  it("prefers a node on PATH that links to the running binary, so an upgrade does not break the entry", () => {
    const real = path.join(home, "Cellar", "node", "22.1.0", "bin");
    const link = path.join(home, "homebrew", "bin");
    fs.mkdirSync(real, { recursive: true });
    fs.mkdirSync(link, { recursive: true });
    fs.writeFileSync(path.join(real, "node"), "");
    fs.symlinkSync(path.join(real, "node"), path.join(link, "node"));
    const pathEnv = ["relative/bin", link, real].join(path.delimiter);
    expect(stableNodePath({ execPath: path.join(real, "node"), pathEnv, platform: "linux" })).toBe(path.join(link, "node"));
  });

  it("keeps the running binary when no node on PATH is the same file", () => {
    const other = path.join(home, "other");
    fs.mkdirSync(other, { recursive: true });
    fs.writeFileSync(path.join(other, "node"), "");
    const execPath = path.join(home, "node-real");
    fs.writeFileSync(execPath, "");
    expect(stableNodePath({ execPath, pathEnv: other, platform: "linux" })).toBe(execPath);
    expect(stableNodePath({ execPath, pathEnv: undefined, platform: "linux" })).toBe(execPath);
  });
});
