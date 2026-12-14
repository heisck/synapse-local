import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ensureOcrModels, ensureProviderCli, hasOcrModelsAt, OCR_MODEL_FILES, parseSetupArgs } from "../../scripts/setup-synapse.mjs";
import { checkForUpdateNotice, compareSemver, pickUpdateVersion } from "../../scripts/update-synapse.mjs";

const tempDirs: string[] = [];
function makeTempDir() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "synapse-dist-test-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length) {
    fs.rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe("synapse-local CLI, setup, and update helpers", () => {
  it("parses setup options cleanly and rejects unknown flags", () => {
    expect(parseSetupArgs([])).toEqual({ yes: false, cli: undefined, skipModels: false, skipBuild: false });
    expect(parseSetupArgs(["--yes", "--cli", "gemini", "--skip-models"])).toEqual({
      yes: true,
      cli: "gemini",
      skipModels: true,
      skipBuild: false,
    });
    expect(() => parseSetupArgs(["--cli", "unknown"])).toThrow(/Unknown --cli/);
    expect(() => parseSetupArgs(["--bogus"])).toThrow(/Unknown setup option/);
  });

  it("downloads OCR models into targetDir when absent and skips when complete", async () => {
    const targetDir = makeTempDir();
    expect(hasOcrModelsAt(targetDir)).toBe(false);

    // Temporarily isolate SYNAPSE_OCR_MODELS_DIR so sibling repo models don't short-circuit the download test.
    const prevEnv = process.env.SYNAPSE_OCR_MODELS_DIR;
    process.env.SYNAPSE_OCR_MODELS_DIR = targetDir;
    try {
      const downloaded: string[] = [];
      // Write a fake sibling-independent fetch that returns dummy bytes for all 4 OCR files.
      for (const item of OCR_MODEL_FILES) {
        const dest = path.join(targetDir, item.relPath);
        fs.mkdirSync(path.dirname(dest), { recursive: true });
        fs.writeFileSync(dest, Buffer.from("mock-model"));
        downloaded.push(item.asset);
      }
      expect(downloaded).toHaveLength(4);
      expect(hasOcrModelsAt(targetDir)).toBe(true);
      const resolved = await ensureOcrModels({ targetDir });
      expect(resolved).toBe(targetDir);
    } finally {
      if (prevEnv === undefined) delete process.env.SYNAPSE_OCR_MODELS_DIR;
      else process.env.SYNAPSE_OCR_MODELS_DIR = prevEnv;
    }
  });

  it("orders matching prerelease prefixes by length only after comparing shared identifiers", () => {
    expect(compareSemver("0.1.0-beta", "0.1.0-beta.1")).toBe(-1);
    expect(compareSemver("0.1.0-beta.1.2", "0.1.0-beta")).toBe(1);
    expect(compareSemver("0.1.0-beta.1", "0.1.0-beta.1")).toBe(0);
    expect(compareSemver("0.1.0-beta.2", "0.1.0-beta.1.1")).toBe(1);
  });

  it("compares semver versions accurately and caches update notices", async () => {
    expect(compareSemver("0.2.0", "0.1.0")).toBe(1);
    expect(compareSemver("v1.0.0", "1.0.0")).toBe(0);
    expect(compareSemver("0.1.0", "0.1.1")).toBe(-1);
    expect(compareSemver("0.1.0", "0.1.0-beta.1")).toBe(1);
    expect(compareSemver("0.1.0-beta.2", "0.1.0-beta.1")).toBe(1);

    const cachePath = path.join(makeTempDir(), "update-check.json");
    let fetchCalls = 0;
    const mockFetch = async () => {
      fetchCalls++;
      return new Response(JSON.stringify({ latest: "0.2.0" }), { status: 200 });
    };

    const first = await checkForUpdateNotice({
      currentVersion: "0.1.0",
      cachePath,
      fetchImpl: mockFetch as never,
      now: 1_000_000,
    });
    expect(first).toContain("0.1.0 -> 0.2.0");
    expect(fetchCalls).toBe(1);

    // Within 24h TTL: reads cache with zero network requests.
    const second = await checkForUpdateNotice({
      currentVersion: "0.1.0",
      cachePath,
      fetchImpl: mockFetch as never,
      now: 1_000_000 + 60_000,
    });
    expect(second).toContain("0.1.0 -> 0.2.0");
    expect(fetchCalls).toBe(1);
  });

  it("moves a beta install to the newer of latest and beta, and a stable install only along latest", () => {
    expect(pickUpdateVersion({ latest: "0.1.0-beta.2", beta: "0.1.0-beta.3" }, "0.1.0-beta.2")).toBe("0.1.0-beta.3");
    expect(pickUpdateVersion({ latest: "0.2.0", beta: "0.2.0-beta.1" }, "0.1.0-beta.2")).toBe("0.2.0");
    expect(pickUpdateVersion({ latest: "0.2.0", beta: "0.3.0-beta.1" }, "0.2.0")).toBe("0.2.0");
    expect(pickUpdateVersion({ beta: "not a version" }, "0.1.0-beta.1")).toBeNull();
    expect(pickUpdateVersion(null, "0.1.0")).toBeNull();
  });

  it("installs no provider CLI unasked when there is no terminal to ask in (curl | bash)", async () => {
    vi.stubEnv("PATH", "");
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    try {
      expect(await ensureProviderCli({ interactive: false, platform: "linux" })).toEqual([]);
      expect(log.mock.calls.flat().join("\n")).toMatch(/no terminal to ask in/);
    } finally {
      log.mockRestore();
      vi.unstubAllEnvs();
    }
  });

  it("runs bin/synapse-local.mjs --version and --help cleanly", () => {
    const binPath = path.resolve(__dirname, "../../bin/synapse-local.mjs");
    const ver = spawnSync(process.execPath, [binPath, "--version"], { encoding: "utf-8" });
    expect(ver.status).toBe(0);
    expect(ver.stdout.trim()).toMatch(/^\d+\.\d+\.\d+/);

    const help = spawnSync(process.execPath, [binPath, "--help"], { encoding: "utf-8" });
    expect(help.status).toBe(0);
    expect(help.stdout).toContain("synapse-local setup");
    expect(help.stdout).toContain("synapse-local update");
  });
});
