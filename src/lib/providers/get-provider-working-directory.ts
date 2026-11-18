import { mkdir } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

/**
 * An empty folder the provider CLIs run in (`$XDG_CACHE_HOME/synapse-local/provider-workdir`), so they never load a
 * project's AGENTS.md / CLAUDE.md or see its files. Always the same folder, so resumed conversations are found.
 */
export async function getProviderWorkingDirectory(): Promise<string> {
  const cacheHome = process.env.XDG_CACHE_HOME || path.join(os.homedir(), ".cache");
  const directory = path.join(cacheHome, "synapse-local", "provider-workdir");
  await mkdir(directory, { recursive: true });
  return directory;
}
