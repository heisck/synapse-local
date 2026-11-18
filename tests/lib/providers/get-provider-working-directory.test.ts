import { mkdtemp, rm, stat } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getProviderWorkingDirectory } from "@/lib/providers/get-provider-working-directory";

let cacheHome: string;
let previousCacheHome: string | undefined;

beforeEach(async () => {
  previousCacheHome = process.env.XDG_CACHE_HOME;
  cacheHome = await mkdtemp(path.join(os.tmpdir(), "synapse-workdir-test-"));
  process.env.XDG_CACHE_HOME = cacheHome;
});

afterEach(async () => {
  if (previousCacheHome === undefined) delete process.env.XDG_CACHE_HOME;
  else process.env.XDG_CACHE_HOME = previousCacheHome;
  await rm(cacheHome, { recursive: true, force: true });
});

describe("getProviderWorkingDirectory", () => {
  it("returns the provider-workdir folder inside the XDG cache home", async () => {
    expect(await getProviderWorkingDirectory()).toBe(path.join(cacheHome, "synapse-local", "provider-workdir"));
  });

  it("creates the folder so the CLI can start in it", async () => {
    const directory = await getProviderWorkingDirectory();

    expect((await stat(directory)).isDirectory()).toBe(true);
  });

  it("returns the same folder when called again, without failing", async () => {
    const first = await getProviderWorkingDirectory();
    const second = await getProviderWorkingDirectory();

    expect(second).toBe(first);
    expect((await stat(second)).isDirectory()).toBe(true);
  });

  it("falls back to ~/.cache when XDG_CACHE_HOME is not set", async () => {
    delete process.env.XDG_CACHE_HOME;
    const home = await mkdtemp(path.join(os.tmpdir(), "synapse-workdir-home-"));
    const homedir = vi.spyOn(os, "homedir").mockReturnValue(home);
    try {
      expect(await getProviderWorkingDirectory()).toBe(path.join(home, ".cache", "synapse-local", "provider-workdir"));
    } finally {
      homedir.mockRestore();
      await rm(home, { recursive: true, force: true });
    }
  });
});
