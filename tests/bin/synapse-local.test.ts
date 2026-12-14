import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { openPrivateLog, runUntilExit } from "../../bin/synapse-local.mjs";

const node = process.execPath;

describe("runUntilExit", () => {
  it("resolves with the child's exit code and leaves no signal listeners behind", async () => {
    const before = process.listenerCount("SIGTERM");
    await expect(runUntilExit(node, ["-e", "process.exit(3)"], { stdio: "ignore" })).resolves.toBe(3);
    expect(process.listenerCount("SIGTERM")).toBe(before);
    expect(process.listenerCount("SIGINT")).toBe(0);
  });

  it("does not block the launcher while the app runs, so the update notice can print", async () => {
    let ticked = false;
    setTimeout(() => (ticked = true), 10);
    await runUntilExit(node, ["-e", "setTimeout(() => {}, 300)"], { stdio: "ignore" });
    expect(ticked).toBe(true);
  });

  it("passes a stop signal sent to the launcher on to the app", async () => {
    const ready = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "synapse-launcher-")), "ready");
    const app = `process.on('SIGTERM', () => process.exit(7)); setInterval(() => {}, 1000); require('fs').writeFileSync(${JSON.stringify(ready)}, '')`;
    const run = runUntilExit(node, ["-e", app], { stdio: "ignore" });
    while (!fs.existsSync(ready)) await new Promise((resolve) => setTimeout(resolve, 20));
    process.emit("SIGTERM", "SIGTERM");
    await expect(run).resolves.toBe(7);
  });

  it.skipIf(process.platform === "win32")("fails with 128 + the signal number when the app is killed, never 0", async () => {
    await expect(runUntilExit(node, ["-e", "process.kill(process.pid, 'SIGKILL')"], { stdio: "ignore" })).resolves.toBe(137);
  });

  it("rejects when the program can't be started", async () => {
    await expect(runUntilExit("/no/such/program", [], { stdio: "ignore" })).rejects.toThrow(/ENOENT/);
  });
});

describe.skipIf(process.platform === "win32")("openPrivateLog", () => {
  it("makes the menu launch's log readable only by this user, tightening an older one, and appends to it", () => {
    const logFile = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "synapse-log-")), "cache", "app.log");
    fs.mkdirSync(path.dirname(logFile));
    fs.writeFileSync(logFile, "old\n", { mode: 0o644 });
    const fd = openPrivateLog(logFile);
    fs.writeSync(fd, "new\n");
    fs.closeSync(fd);
    expect(fs.statSync(logFile).mode & 0o777).toBe(0o600);
    expect(fs.readFileSync(logFile, "utf8")).toBe("old\nnew\n");
    const fresh = path.join(path.dirname(logFile), "fresh", "app.log");
    fs.closeSync(openPrivateLog(fresh));
    expect(fs.statSync(fresh).mode & 0o777).toBe(0o600);
  });
});
