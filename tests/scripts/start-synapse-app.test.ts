import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { appProcesses, appWindowOpener, browserOpener, buildIsFresh, findRunningInstance, instanceFilePath, isSynapseLocalPage, launchUrl, readAppArgs, recordRunningInstance, stopWhenNoPageIsOpen } from "../../scripts/start-synapse-app.mjs";
import { acceptLaunchOpenCode } from "../../src/lib/http/launch-open-code.mjs";

let root: string;
const write = (relative: string, secondsAgo: number) => {
  const file = path.join(root, relative);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, "x");
  const when = new Date(Date.now() - secondsAgo * 1000);
  fs.utimesSync(file, when, when);
  // Directory times move when a file is added; set them back so only file times decide.
  for (let dir = path.dirname(file); dir.startsWith(root) && dir !== root; dir = path.dirname(dir)) fs.utimesSync(dir, when, when);
};

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "synapse-app-"));
});
afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

describe("buildIsFresh", () => {
  it("is stale when there is no build yet", () => {
    write("src/app/page.tsx", 100);
    expect(buildIsFresh(root)).toBe(false);
  });

  it("is fresh when the build is newer than every source file", () => {
    write("src/app/page.tsx", 100);
    write("package.json", 100);
    write(".next/BUILD_ID", 10);
    expect(buildIsFresh(root)).toBe(true);
  });

  it("is stale when a source file deep in src changed after the build", () => {
    write("src/app/page.tsx", 100);
    write(".next/BUILD_ID", 10);
    write("src/lib/deep/inside/thing.ts", 1);
    expect(buildIsFresh(root)).toBe(false);
  });

  it("is stale when package-lock.json changed after the build", () => {
    write(".next/BUILD_ID", 10);
    write("package-lock.json", 1);
    expect(buildIsFresh(root)).toBe(false);
  });

  it("is stale when .env.local changed after the build, since NEXT_PUBLIC_ values are built in", () => {
    write("src/app/page.tsx", 100);
    write(".next/BUILD_ID", 10);
    write(".env.local", 1);
    expect(buildIsFresh(root)).toBe(false);
  });

  it("ignores public/vad, which every dev start copies in again", () => {
    write("public/logo.svg", 100);
    write("public/vad/silero_vad.onnx", 100);
    write(".next/BUILD_ID", 10);
    // A dev start copies over the existing file: its time moves, its folder's does not.
    const copied = path.join(root, "public/vad/silero_vad.onnx");
    fs.writeFileSync(copied, "y");
    fs.utimesSync(copied, new Date(), new Date());
    expect(buildIsFresh(root)).toBe(true);
  });
});

describe("readAppArgs", () => {
  it("opens the standalone app window on a free port by default", () => {
    expect(readAppArgs([])).toEqual({ port: undefined, open: true, browserTab: false });
  });

  it("reads --port, --browser, and --no-open", () => {
    expect(readAppArgs(["--port", "4100", "--no-open"])).toEqual({ port: 4100, open: false, browserTab: false });
    expect(readAppArgs(["-p", "4200", "--browser"])).toEqual({ port: 4200, open: true, browserTab: true });
  });

  it("refuses an unknown option or a port that is not a number", () => {
    expect(() => readAppArgs(["--prot", "4100"])).toThrow(/Unknown option --prot/);
    expect(() => readAppArgs(["--port", "abc"])).toThrow(/Unknown option --port/);
    expect(() => readAppArgs(["--port"])).toThrow(/Unknown option --port/);
  });

  it("refuses port 0 and ports above 65535, which the helper and browser could not follow", () => {
    expect(() => readAppArgs(["--port", "0"])).toThrow(/Port 0 is out of range/);
    expect(() => readAppArgs(["--port", "70000"])).toThrow(/Port 70000 is out of range/);
    expect(readAppArgs(["--port", "65535"]).port).toBe(65535);
  });
});

describe("appProcesses", () => {
  it("starts the built app on the port and lets the voice helper answer only that address", () => {
    const { app, helper } = appProcesses(4100, { uv: true });
    expect(app.args.slice(-5)).toEqual(["start", "--hostname", "127.0.0.1", "--port", "4100"]);
    expect(helper?.args).toEqual(["run", "voice-helper/voice-helper.py", "--exit-when-stdin-closes", "--origin", "http://127.0.0.1:4100", "--origin", "http://localhost:4100"]);
  });

  it("makes the app and the helper stop when the launcher dies without cleaning up", () => {
    const { app, helper } = appProcesses(4100, { uv: true });
    expect(app.args[0]).toBe("--import");
    expect(app.args[1]).toMatch(/^file:.*\/scripts\/exit-when-stdin-closes\.mjs$/);
    expect(app.exitWithParent).toBe(true);
    expect(helper?.exitWithParent).toBe(true);
  });

  it("starts the app alone without uv", () => {
    expect(appProcesses(4100, { uv: false }).helper).toBeNull();
  });
});

describe("browserOpener & appWindowOpener", () => {
  it("uses each platform's own opener", () => {
    expect(browserOpener("http://127.0.0.1:3000", "linux")).toEqual({ command: "xdg-open", args: ["http://127.0.0.1:3000"] });
    expect(browserOpener("http://127.0.0.1:3000", "darwin")).toEqual({ command: "open", args: ["http://127.0.0.1:3000"] });
    expect(browserOpener("http://127.0.0.1:3000", "win32")).toEqual({ command: "cmd", args: ["/c", "start", "", "http://127.0.0.1:3000"] });
  });

  it("opens a standalone --app window in its own profile when Chromium/Chrome is installed, falling back to browserOpener", () => {
    expect(
      appWindowOpener("http://127.0.0.1:3000", {
        platform: "linux",
        find: (cmd: string) => (cmd === "chromium" ? "/usr/bin/chromium" : null),
        profileDir: "/cache/app-window",
      }),
    ).toEqual({
      command: "/usr/bin/chromium",
      args: ["--app=http://127.0.0.1:3000", "--user-data-dir=/cache/app-window", "--no-first-run", "--no-default-browser-check"],
      ownsWindow: true,
    });

    expect(
      appWindowOpener("http://127.0.0.1:3000", {
        platform: "linux",
        find: () => null,
      }),
    ).toEqual({ command: "xdg-open", args: ["http://127.0.0.1:3000"] });
  });
});

describe("one running copy per install", () => {
  const record = (content: string) => {
    const file = path.join(root, "running.json");
    fs.writeFileSync(file, content);
    return file;
  };

  it("keeps a separate record for each install folder", () => {
    expect(instanceFilePath("/a", "/cache")).not.toBe(instanceFilePath("/b", "/cache"));
    expect(instanceFilePath("/a", "/cache")).toBe(instanceFilePath("/a", "/cache"));
  });

  it("finds nothing when no copy recorded itself", async () => {
    expect(await findRunningInstance(path.join(root, "missing.json"))).toBeNull();
  });

  it("reuses a copy whose process is alive and serves Synapse", async () => {
    const file = record(JSON.stringify({ pid: 4242, port: 3005 }));
    const url = await findRunningInstance(file, { isAlive: (pid: number) => pid === 4242, isServing: async () => true });
    expect(url).toEqual({ url: "http://127.0.0.1:3005", launchToken: undefined });
    expect(fs.existsSync(file)).toBe(true);
  });

  it("finds a running copy's launch token, so the new window can get the launch cookie", async () => {
    const file = path.join(root, "running.json");
    recordRunningInstance(file, { pid: 4242, port: 3005, launchToken: "a/b+c" });
    const running = await findRunningInstance(file, { isAlive: () => true, isServing: async () => true });
    expect(running).toEqual({ url: "http://127.0.0.1:3005", launchToken: "a/b+c" });
  });

  it("opens with a one-time code the server accepts, never the token itself, which other users could read off the browser's command line", () => {
    const opened = new URL(launchUrl("http://127.0.0.1:3005", "secret-token"));
    const code = opened.searchParams.get("launch") ?? "";
    expect(opened.origin).toBe("http://127.0.0.1:3005");
    expect(code).not.toContain("secret-token");
    expect(acceptLaunchOpenCode(code, "secret-token", { spent: new Map() })).toBe(true);
    expect(launchUrl("http://127.0.0.1:3005", "secret-token")).not.toBe(opened.href);
  });

  it.skipIf(process.platform === "win32")("keeps the running file, which holds the launch token, readable only by this user", () => {
    const file = path.join(root, "running.json");
    fs.writeFileSync(file, "old", { mode: 0o644 });
    recordRunningInstance(file, { pid: 1, port: 3000, launchToken: "t" });
    expect(fs.statSync(file).mode & 0o777).toBe(0o600);
  });

  it("opens the plain address when no token is known", () => {
    expect(launchUrl("http://127.0.0.1:3000", undefined)).toBe("http://127.0.0.1:3000");
  });

  it("removes the record of a copy that is gone, or whose port now serves something else", async () => {
    const dead = record(JSON.stringify({ pid: 4242, port: 3005 }));
    expect(await findRunningInstance(dead, { isAlive: () => false, isServing: async () => true })).toBeNull();
    expect(fs.existsSync(dead)).toBe(false);
    const other = record(JSON.stringify({ pid: 4242, port: 3005 }));
    expect(await findRunningInstance(other, { isAlive: () => true, isServing: async () => false })).toBeNull();
    expect(fs.existsSync(other)).toBe(false);
  });

  it("ignores and removes a corrupt record", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const file = record("{not json");
    expect(await findRunningInstance(file)).toBeNull();
    expect(fs.existsSync(file)).toBe(false);
    const wrongShape = record(JSON.stringify({ pid: "x", port: 3005 }));
    expect(await findRunningInstance(wrongShape, { isAlive: () => true, isServing: async () => true })).toBeNull();
    expect(fs.existsSync(wrongShape)).toBe(false);
  });
});

describe("isSynapseLocalPage", () => {
  it("knows the Synapse Local page by its application-name tag", () => {
    expect(isSynapseLocalPage('<head><meta name="application-name" content="Synapse Local"/><title>Synapse</title>')).toBe(true);
  });

  it("does not take another page that mentions Synapse for this app", () => {
    expect(isSynapseLocalPage("<title>Synapse is running</title><p>Matrix Synapse homeserver</p>")).toBe(false);
    expect(isSynapseLocalPage('<meta name="application-name" content="Synapse">')).toBe(false);
  });
});

describe("stopWhenNoPageIsOpen", () => {
  afterEach(() => vi.useRealTimers());

  const replies = (...idle: Array<number | null | Error>) => {
    const fetchImpl = vi.fn(async () => {
      const next = idle.shift();
      if (next instanceof Error) throw next;
      return Response.json({ idleMs: next ?? null });
    });
    return fetchImpl;
  };

  it("stops only once no page has checked in for the idle time, asking with the launch key", async () => {
    vi.useFakeTimers();
    const stop = vi.fn();
    const fetchImpl = replies(1_000, 59_000, 61_000);
    stopWhenNoPageIsOpen("http://127.0.0.1:4100", "key", stop, { idleMs: 60_000, everyMs: 10, fetchImpl });
    await vi.advanceTimersByTimeAsync(20);
    expect(stop).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(10);
    expect(stop).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(50);
    expect(fetchImpl).toHaveBeenCalledTimes(3);
    expect(fetchImpl).toHaveBeenCalledWith("http://127.0.0.1:4100/api/app/heartbeat", { headers: { origin: "http://127.0.0.1:4100", cookie: "synapse_launch_4100=key" } });
  });

  it("counts from the start when the page never loaded", async () => {
    vi.useFakeTimers({ now: 0 });
    const stop = vi.fn();
    stopWhenNoPageIsOpen("http://127.0.0.1:4100", "key", stop, { idleMs: 25, everyMs: 10, fetchImpl: replies(null, null, null) });
    await vi.advanceTimersByTimeAsync(20);
    expect(stop).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(10);
    expect(stop).toHaveBeenCalledTimes(1);
  });

  it("keeps running and warns when the app does not answer", async () => {
    vi.useFakeTimers();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const stop = vi.fn();
    const end = stopWhenNoPageIsOpen("http://127.0.0.1:4100", "key", stop, { idleMs: 0, everyMs: 10, fetchImpl: replies(new Error("ECONNREFUSED")) });
    await vi.advanceTimersByTimeAsync(10);
    expect(stop).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalledWith("[app] could not ask the app whether a page is open: ECONNREFUSED");
    end();
    warn.mockRestore();
  });
});
