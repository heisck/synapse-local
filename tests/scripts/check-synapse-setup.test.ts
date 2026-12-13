import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { canWriteUnder, findOnPath, nodeIsNewEnough, runSetupChecks } from "../../scripts/check-synapse-setup.mjs";

let dir: string;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "synapse-doctor-"));
});
afterEach(() => {
  fs.chmodSync(dir, 0o700);
  fs.rmSync(dir, { recursive: true, force: true });
});

const appRoot = () => {
  fs.mkdirSync(path.join(dir, "app", "node_modules", "next"), { recursive: true });
  fs.writeFileSync(path.join(dir, "app", "node_modules", "next", "package.json"), "{}");
  return path.join(dir, "app");
};
const healthy = () => ({ nodeVersion: "v22.3.0", find: (c: string) => (c === "uv" || c === "claude" ? `/bin/${c}` : null), root: appRoot(), storeDir: path.join(dir, "store"), freePort: async () => 3000 });
const byName = (checks: { name: string }[], name: string) => checks.find((c) => c.name.startsWith(name));

describe("nodeIsNewEnough", () => {
  it("compares major, minor and patch in order", () => {
    expect(nodeIsNewEnough("v20.9.0")).toBe(true);
    expect(nodeIsNewEnough("v20.10.0")).toBe(true);
    expect(nodeIsNewEnough("v26.0.0")).toBe(true);
    expect(nodeIsNewEnough("v20.8.9")).toBe(false);
    expect(nodeIsNewEnough("v18.20.0")).toBe(false);
    expect(nodeIsNewEnough("garbage")).toBe(false);
  });
});

describe("findOnPath", () => {
  it.skipIf(process.platform === "win32")("finds a runnable file and skips one that cannot run", () => {
    const bin = path.join(dir, "bin");
    fs.mkdirSync(bin);
    fs.writeFileSync(path.join(bin, "claude"), "#!/bin/sh\n", { mode: 0o755 });
    fs.writeFileSync(path.join(bin, "codex"), "text", { mode: 0o644 });
    expect(findOnPath("claude", { pathValue: `/nowhere:${bin}`, platform: "linux" })).toBe(path.join(bin, "claude"));
    expect(findOnPath("codex", { pathValue: bin, platform: "linux" })).toBeNull();
    expect(findOnPath("uv", { pathValue: "", platform: "linux" })).toBeNull();
  });

  it("tries PATHEXT endings on Windows", () => {
    const bin = path.join(dir, "bin");
    fs.mkdirSync(bin);
    fs.writeFileSync(path.join(bin, "gemini.CMD"), "@echo off");
    expect(findOnPath("gemini", { pathValue: bin, platform: "win32", pathExt: ".EXE;.CMD" })).toBe(path.join(bin, "gemini.CMD"));
  });
});

describe("canWriteUnder", () => {
  it("checks the nearest folder that exists", () => {
    expect(canWriteUnder(path.join(dir, "not", "made", "yet"))).toBe(true);
  });

  it.skipIf(process.platform === "win32" || process.getuid?.() === 0)("is false under a folder that cannot be written", () => {
    fs.chmodSync(dir, 0o500);
    expect(canWriteUnder(path.join(dir, "store"))).toBe(false);
  });
});

describe("runSetupChecks", () => {
  it("passes everything on a ready machine", async () => {
    const checks = await runSetupChecks(healthy());
    expect(checks.every((c: { ok: boolean }) => c.ok)).toBe(true);
    expect(byName(checks, "A provider CLI")).toMatchObject({ detail: "Claude Code" });
  });

  it("blocks on old Node, missing packages, no provider CLI or no free port, each with a plain fix", async () => {
    const checks = await runSetupChecks({ ...healthy(), nodeVersion: "v18.0.0", find: () => null, root: dir, freePort: async () => { throw new Error("no free port from 3000 to 3049"); } });
    expect(byName(checks, "Node.js")).toMatchObject({ ok: false, required: true, detail: expect.stringContaining("20.9.0 or newer") });
    expect(byName(checks, "App packages")).toMatchObject({ ok: false, required: true, detail: expect.stringContaining("npm ci") });
    expect(byName(checks, "A provider CLI")).toMatchObject({ ok: false, required: true, detail: expect.stringContaining("sign in to it yourself") });
    expect(byName(checks, "A free port")).toMatchObject({ ok: false, required: true, detail: expect.stringContaining("--port") });
  });

  it("only warns when uv is missing, since the app still starts without speech", async () => {
    const checks = await runSetupChecks({ ...healthy(), find: (c: string) => (c === "codex" ? "/bin/codex" : null) });
    expect(byName(checks, "uv")).toMatchObject({ ok: false, required: false, detail: expect.stringContaining("speech and document reading are off") });
    expect(checks.filter((c: { ok: boolean; required: boolean }) => c.required && !c.ok)).toEqual([]);
  });
});

describe("npm run doctor", () => {
  it("exits 1 and names the problem when no provider CLI is on PATH", () => {
    const run = spawnSync(process.execPath, [path.resolve(__dirname, "../../scripts/check-synapse-setup.mjs")], {
      env: { ...process.env, PATH: "", SYNAPSE_WORKSTATIONS_PATH: path.join(dir, "store", "workstations.json") },
      encoding: "utf8",
    });
    expect(run.status).toBe(1);
    expect(run.stdout).toMatch(/MISSING A provider CLI: none found/);
    expect(run.stdout).toMatch(/warn {4}uv/);
  });
});
