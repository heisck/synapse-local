import { spawn } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { afterEach, describe, expect, it } from "vitest";

const SCRIPT = path.resolve(__dirname, "../../scripts/dev-with-voice-helper.mjs");
const SCRIPT_URL = pathToFileURL(SCRIPT).href;
let dir: string;

/** A child that writes its pid to a file and then waits, or exits after `exitAfterMs`. */
const sleeper = (name: string, exitAfterMs?: number) => ({
  name,
  command: process.execPath,
  args: ["-e", `require("fs").writeFileSync(${JSON.stringify(path.join(dir, `${name}.pid`))}, String(process.pid)); setTimeout(() => {}, ${exitAfterMs ?? 60_000});`],
});

async function startHarness(app: object, helper: object) {
  // The children can write their pids before runTogether finishes installing the signal handlers.
  const code = `
    import(${JSON.stringify(SCRIPT_URL)}).then(async (m) => {
      const running = m.runTogether(${JSON.stringify(app)}, ${JSON.stringify(helper)});
      process.send("ready");
      require("fs").writeFileSync(${JSON.stringify(path.join(dir, "done"))}, String(await running));
      process.exit(0);
    });
  `;
  const harness = spawn(process.execPath, ["-e", code], { stdio: ["ignore", "ignore", "inherit", "ipc"] });
  await new Promise<void>((resolve, reject) => {
    harness.once("message", () => resolve());
    harness.once("error", reject);
    harness.once("exit", (code, signal) => reject(new Error(`Harness exited before ready (${signal ?? code})`)));
  });
  return harness;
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

afterEach(async () => {
  for (const name of ["app", "helper"]) {
    const pid = Number(await fs.readFile(path.join(dir, `${name}.pid`), "utf8").catch(() => "0"));
    if (pid && alive(pid)) process.kill(pid, "SIGKILL");
  }
  await fs.rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
});

describe("dev-with-voice-helper", () => {
  it.skipIf(process.platform === "win32")("stops both the app and the voice helper on Ctrl+C", async () => {
    dir = await fs.mkdtemp(path.join(os.tmpdir(), "synapse-dev-"));
    const harness = await startHarness(sleeper("app"), sleeper("helper"));
    const [app, helper] = [await pidOf("app"), await pidOf("helper")];
    harness.kill("SIGINT");
    await gone(app);
    await gone(helper);
    expect(await waitFor(() => fs.readFile(path.join(dir, "done"), "utf8"))).toBe("0");
  }, 15_000);

  it("stops the voice helper when the app exits", async () => {
    dir = await fs.mkdtemp(path.join(os.tmpdir(), "synapse-dev-"));
    await startHarness(sleeper("app", 300), sleeper("helper"));
    const helper = await pidOf("helper");
    await gone(helper);
    expect(await waitFor(() => fs.readFile(path.join(dir, "done"), "utf8"))).toBe("0");
  }, 15_000);

  it("keeps the app running when the voice helper stops on its own", async () => {
    dir = await fs.mkdtemp(path.join(os.tmpdir(), "synapse-dev-"));
    const harness = await startHarness(sleeper("app"), sleeper("helper", 200));
    const [app, helper] = [await pidOf("app"), await pidOf("helper")];
    await gone(helper);
    await new Promise((r) => setTimeout(r, 300));
    expect(alive(app)).toBe(true);
    harness.kill(process.platform === "win32" ? "SIGKILL" : "SIGINT");
    if (process.platform !== "win32") {
      await gone(app);
    }
  }, 15_000);

  it.skipIf(process.platform === "win32")("stops both at once when Ctrl+C is pressed twice while they are stopping", async () => {
    dir = await fs.mkdtemp(path.join(os.tmpdir(), "synapse-dev-"));
    // This app ignores the first SIGINT, so only the second Ctrl+C (SIGKILL to its group) stops it.
    const stubborn = { ...sleeper("app"), args: ["-e", `process.on("SIGINT", () => {}); require("fs").writeFileSync(${JSON.stringify(path.join(dir, "app.pid"))}, String(process.pid)); setTimeout(() => {}, 60_000);`] };
    const harness = await startHarness(stubborn, sleeper("helper"));
    const [app, helper] = [await pidOf("app"), await pidOf("helper")];
    harness.kill("SIGINT");
    await gone(helper);
    expect(alive(app)).toBe(true);
    harness.kill("SIGINT");
    await gone(app);
  }, 15_000);

  it("finishes instead of hanging when the app cannot start", async () => {
    dir = await fs.mkdtemp(path.join(os.tmpdir(), "synapse-dev-"));
    await startHarness({ name: "app", command: path.join(dir, "missing-program"), args: [] }, sleeper("helper"));
    expect(await waitFor(() => fs.readFile(path.join(dir, "done"), "utf8"))).toBe("1");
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
