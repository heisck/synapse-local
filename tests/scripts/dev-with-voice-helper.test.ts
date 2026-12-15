import { spawn } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

const SCRIPT = path.resolve(__dirname, "../../scripts/dev-with-voice-helper.mjs");
const SCRIPT_URL = pathToFileURL(SCRIPT).href;
let dir: string;

/** A child that writes its pid to a file and then waits, or exits after `exitAfterMs`. */
const sleeper = (name: string, exitAfterMs?: number) => ({
  name,
  command: process.execPath,
  args: ["-e", `require("fs").writeFileSync(${JSON.stringify(path.join(dir, `${name}.pid`))}, String(process.pid)); setTimeout(() => {}, ${exitAfterMs ?? 60_000});`],
});

/** Like `sleeper`, but first starts a grandchild (as uv starts Python) that writes `<name>-child.pid`. */
const sleeperWithChild = (name: string) => {
  const grandchild = `require("fs").writeFileSync(${JSON.stringify(path.join(dir, `${name}-child.pid`))}, String(process.pid)); setTimeout(() => {}, 60000);`;
  return {
    name,
    command: process.execPath,
    args: ["-e", `require("child_process").spawn(process.execPath, ["-e", ${JSON.stringify(grandchild)}], { stdio: "ignore" }); require("fs").writeFileSync(${JSON.stringify(path.join(dir, `${name}.pid`))}, String(process.pid)); setTimeout(() => {}, 60000);`],
  };
};

/** Runs `runTogether` in a child process; sending it "stop" aborts the run, as closing the window does. */
async function startHarness(app: object, helper: object) {
  // The children can write their pids before runTogether finishes installing the signal handlers.
  const code = `
    import(${JSON.stringify(SCRIPT_URL)}).then(async (m) => {
      const stop = new AbortController();
      const app = ${JSON.stringify(app)};
      if (app.env) app.env = { ...process.env, ...app.env };
      const running = m.runTogether(app, ${JSON.stringify(helper)}, { stopOn: stop.signal });
      process.on("message", (message) => { if (message === "stop") stop.abort(); });
      process.send("ready");
      process.exit(await running);
    }).catch((error) => {
      console.error(error);
      process.exit(2);
    });
  `;
  const harness = spawn(process.execPath, ["-e", code], {
    stdio: ["ignore", "ignore", "inherit", "ipc"], env: { ...process.env, SYNAPSE_TEST_ENV: "launcher" },
  });
  const exited = new Promise<number | null>((resolve) => harness.once("exit", resolve));
  await new Promise<void>((resolve, reject) => {
    harness.once("message", () => resolve());
    harness.once("error", reject);
    harness.once("exit", (code, signal) => reject(new Error(`Harness exited before ready (${signal ?? code})`)));
  });
  return { harness, exited };
}

const alive = (pid: number) => { try { process.kill(pid, 0); return true; } catch { return false; } };
async function waitFor<T>(read: () => Promise<T | undefined>, ms = 8000): Promise<T> {
  const until = Date.now() + ms;
  for (;;) {
    const value = await read().catch(() => undefined);
    if (value !== undefined) return value;
    if (Date.now() > until) throw new Error("timed out");
    await new Promise((r) => setTimeout(r, 50));
  }
}
const pidOf = (name: string) => waitFor(async () => Number(await fs.readFile(path.join(dir, `${name}.pid`), "utf8")) || undefined);
const gone = (pid: number) => waitFor(async () => (alive(pid) ? undefined : true));

describe("dev-with-voice-helper", () => {
  beforeEach(async () => {
    dir = await fs.mkdtemp(path.join(os.tmpdir(), "synapse-dev-"));
  });

  afterEach(async () => {
    for (const name of ["app", "helper", "app-child", "helper-child"]) {
      const pid = Number(await fs.readFile(path.join(dir, `${name}.pid`), "utf8").catch(() => "0"));
      if (!pid || !alive(pid)) continue;
      try {
        process.kill(pid, "SIGKILL");
      } catch (error) {
        // A child that already exited needs no cleanup.
        if ((error as NodeJS.ErrnoException).code !== "ESRCH") throw error;
      }
    }
    await fs.rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
  });

  it.skipIf(process.platform === "win32")("stops both the app and the voice helper on Ctrl+C", async () => {
    const { harness, exited } = await startHarness(sleeper("app"), sleeper("helper"));
    const [app, helper] = [await pidOf("app"), await pidOf("helper")];
    harness.kill("SIGINT");
    await gone(app);
    await gone(helper);
    expect(await exited).toBe(0);
  }, 15_000);

  it("stops the app, the voice helper and what each started when told to stop (the window was closed)", async () => {
    const { harness, exited } = await startHarness(sleeperWithChild("app"), sleeperWithChild("helper"));
    const pids = [await pidOf("app"), await pidOf("helper"), await pidOf("app-child"), await pidOf("helper-child")];
    harness.send("stop");
    for (const pid of pids) await gone(pid);
    expect(await exited).toBe(0);
  }, 20_000);

  it("stops children that watch their stdin pipe when the launcher is killed outright (SIGKILL, OOM, force quit)", async () => {
    const watcher = pathToFileURL(path.resolve(process.cwd(), "scripts/exit-when-stdin-closes.mjs")).href;
    const watching = (name: string) => ({ ...sleeper(name), args: ["--import", watcher, ...sleeper(name).args], exitWithParent: true });
    const { harness, exited } = await startHarness(watching("app"), watching("helper"));
    const [app, helper] = [await pidOf("app"), await pidOf("helper")];
    harness.kill("SIGKILL");
    await exited;
    await gone(app);
    await gone(helper);
  }, 15_000);

  it("gives a process its own environment when it has one, and the launcher's otherwise", async () => {
    // An app exit stops the helper. Keep both alive until even a slow helper has reported its environment.
    const reportsEnv = (name: string, ownEnv = false) => ({
      ...sleeper(name),
      args: ["-e", `require("fs").writeFileSync(${JSON.stringify(path.join(dir, `${name}.env`))}, String(process.env.SYNAPSE_TEST_ENV)); setTimeout(() => {}, 60_000);`],
      ...(ownEnv ? { env: { SYNAPSE_TEST_ENV: "app-only" } } : {}),
    });
    const { harness, exited } = await startHarness(reportsEnv("app", true), reportsEnv("helper"));
    const read = (name: string) => waitFor(async () => (await fs.readFile(path.join(dir, `${name}.env`), "utf8")) || undefined);
    try {
      expect(await read("app")).toBe("app-only");
      expect(await read("helper")).toBe("launcher");
    } finally {
      harness.send("stop");
      await exited;
    }
  }, 15_000);

  it("stops the voice helper when the app exits", async () => {
    const { exited } = await startHarness(sleeper("app", 300), sleeper("helper"));
    const helper = await pidOf("helper");
    await gone(helper);
    expect(await exited).toBe(0);
  }, 15_000);

  it("keeps the app running when the voice helper stops on its own", async () => {
    const { harness, exited } = await startHarness(sleeper("app"), sleeper("helper", 200));
    const [app, helper] = [await pidOf("app"), await pidOf("helper")];
    await gone(helper);
    await new Promise((r) => setTimeout(r, 300));
    expect(alive(app)).toBe(true);
    if (process.platform === "win32") process.kill(app, "SIGKILL");
    else harness.kill("SIGINT");
    await exited;
    await gone(app);
  }, 15_000);

  it.skipIf(process.platform === "win32")("stops both at once when Ctrl+C is pressed twice while they are stopping", async () => {
    // This app ignores the first SIGINT, so only the second Ctrl+C (SIGKILL to its group) stops it.
    const stubborn = { ...sleeper("app"), args: ["-e", `process.on("SIGINT", () => {}); require("fs").writeFileSync(${JSON.stringify(path.join(dir, "app.pid"))}, String(process.pid)); setTimeout(() => {}, 60_000);`] };
    const { harness, exited } = await startHarness(stubborn, sleeper("helper"));
    const [app, helper] = [await pidOf("app"), await pidOf("helper")];
    harness.kill("SIGINT");
    await gone(helper);
    expect(alive(app)).toBe(true);
    harness.kill("SIGINT");
    await gone(app);
    expect(await exited).toBe(0);
  }, 15_000);

  it("finishes instead of hanging when the app cannot start", async () => {
    const { exited } = await startHarness({ name: "app", command: path.join(dir, "missing-program"), args: [] }, sleeper("helper"));
    expect(await exited).toBe(1);
  }, 15_000);
});


describe("findFreePort", () => {
  it("skips a port that something else is already listening on", async () => {
    const { createServer } = await import("node:net");
    const { findFreePort } = await import(SCRIPT);
    const busy = createServer();
    await new Promise<void>((resolve) => busy.listen(0, "127.0.0.1", resolve));
    const taken = (busy.address() as { port: number }).port;
    try {
      expect(await findFreePort(taken)).toBeGreaterThan(taken);
    } finally {
      busy.close();
    }
  });
});

describe("the voice helper's port (a second checkout beside the first)", () => {
  it("listens on the default port when none is given, and on the given one otherwise", async () => {
    const { voiceHelperFor } = await import(SCRIPT);
    expect(voiceHelperFor(3919).args).not.toContain("--port");
    expect(voiceHelperFor(3919, 18240).args.slice(-2)).toEqual(["--port", "18240"]);
    expect(voiceHelperFor(3919, 18240).args).toContain("http://127.0.0.1:3919");
  });

  it("keeps the default recogniser unless SYNAPSE_STT_MODEL names one, and adds Phonon-2's package on CPU torch", async () => {
    const { voiceHelperFor } = await import(SCRIPT);
    expect(voiceHelperFor(3919).args).not.toContain("--stt-model");
    expect(voiceHelperFor(3919, undefined, " ").args).not.toContain("--stt-model");
    expect(voiceHelperFor(3919, undefined, "nemo-parakeet-tdt-0.6b-v3").args.slice(-2)).toEqual(["--stt-model", "nemo-parakeet-tdt-0.6b-v3"]);
    expect(voiceHelperFor(3919, undefined, "nemo-parakeet-tdt-0.6b-v3").args).not.toContain("--with");
    const phonon = voiceHelperFor(3919, 18240, "phonon-2").args;
    expect(phonon.slice(0, 6)).toEqual(["run", "--with", "fermion-research==0.2.19", "--index", "https://download.pytorch.org/whl/cpu", "voice-helper/voice-helper.py"]);
    expect(phonon.slice(-4)).toEqual(["--port", "18240", "--stt-model", "phonon-2"]);
  });

  it("reads SYNAPSE_VOICE_HELPER_PORT, ignoring it when unset and refusing a bad value with a clear error", async () => {
    const { helperPortFromEnv } = await import(SCRIPT);
    expect(helperPortFromEnv(undefined)).toBeUndefined();
    expect(helperPortFromEnv(" ")).toBeUndefined();
    expect(helperPortFromEnv("18240")).toBe(18240);
    for (const bad of ["abc", "0", "70000", "18.5"]) expect(() => helperPortFromEnv(bad)).toThrow(/SYNAPSE_VOICE_HELPER_PORT must be a port number/);
  });
});
