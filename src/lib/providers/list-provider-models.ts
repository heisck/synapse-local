import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { ProviderId } from "./detect-installed-provider-clis";

export interface ProviderModel {
  id: string;
  label: string;
}

export interface ProviderModelList {
  models: ProviderModel[];
  /** "cli": the CLI listed them, so anything else is invalid. "aliases": known short names; full model names also work. */
  source: "cli" | "aliases";
}

export interface ListProviderModelsOptions {
  cliVersion?: string | null;
  forceRefresh?: boolean;
  /** How old a cached list can get before a background refresh runs (default 5 minutes). */
  refreshAfterMs?: number;
  cachePath?: string;
}

interface CachedProviderModelsEntry {
  command: string;
  cliVersion: string | null;
  source: "cli" | "aliases";
  models: ProviderModel[];
  fetchedAt: number;
}

type ProviderModelsCache = Partial<Record<ProviderId, CachedProviderModelsEntry>>;

// shortcut: Claude Code has no command that lists models; these aliases always point at the latest model of each tier.
// Upgrade when Claude Code gains a models command.
const CLAUDE_CODE_MODEL_ALIASES: ProviderModel[] = [
  { id: "haiku", label: "Haiku (fastest)" },
  { id: "sonnet", label: "Sonnet" },
  { id: "opus", label: "Opus" },
  { id: "fable", label: "Fable" },
];

/** Gemini CLI 0.73 has no command that lists models; these are its own aliases (`--model`), which follow its releases. */
const GEMINI_CLI_MODEL_ALIASES: ProviderModel[] = [
  { id: "flash-lite", label: "Flash-Lite (fastest)" },
  { id: "flash", label: "Flash" },
  { id: "pro", label: "Pro" },
  { id: "auto", label: "Auto (the CLI picks)" },
];

const LIST_TIMEOUT_MS = 30_000;
const DEFAULT_REFRESH_AFTER_MS = 5 * 60_000;
const SAFE_MODEL_ID = /^[\w.:/-]+$/;

const memoryCaches = new Map<string, ProviderModelsCache>();
const cacheWriteQueues = new Map<string, Promise<void>>();
const inflightRefreshes = new Map<string, Promise<ProviderModelList | null>>();

export function getProviderModelsCachePath(): string {
  const cacheHome = process.env.XDG_CACHE_HOME || path.join(os.homedir(), ".cache");
  return path.join(cacheHome, "synapse-local", "provider-models-cache.json");
}

function normalizeJsonModelList(items: unknown[]): ProviderModel[] {
  const out: ProviderModel[] = [];
  for (const item of items) {
    if (!item || typeof item !== "object") continue;
    const record = item as { id?: unknown; slug?: unknown; label?: unknown; display_name?: unknown; name?: unknown };
    const rawId = typeof record.id === "string" ? record.id : typeof record.slug === "string" ? record.slug : "";
    const id = rawId.trim();
    if (!id || !SAFE_MODEL_ID.test(id)) continue;
    const rawLabel =
      typeof record.label === "string"
        ? record.label
        : typeof record.display_name === "string"
          ? record.display_name
          : typeof record.name === "string"
            ? record.name
            : id;
    out.push({ id, label: rawLabel.trim() || id });
  }
  return out;
}

/** Reads `codex debug models` JSON: offers models marked `visibility: "list"` (or all with slugs if `visibility` disappears), best first. */
export function parseCodexModelsOutput(output: string): ProviderModel[] {
  const catalog = JSON.parse(output) as {
    models?: { slug?: unknown; display_name?: unknown; visibility?: unknown; priority?: unknown }[];
  };
  if (!Array.isArray(catalog.models)) throw new Error("codex debug models output has no models array");
  const hasVisibility = catalog.models.some((model) => model.visibility !== undefined);
  const priorityOf = (model: { priority?: unknown }) => (typeof model.priority === "number" ? model.priority : Infinity);
  return catalog.models
    .filter((model) => (hasVisibility ? model.visibility === "list" : model.visibility !== "hide") && typeof model.slug === "string")
    .sort((a, b) => priorityOf(a) - priorityOf(b))
    .map((model) => ({
      id: model.slug as string,
      label: typeof model.display_name === "string" ? model.display_name : (model.slug as string),
    }));
}

/** Reads `agy models` output (`id<TAB>label` lines, or JSON fallback if future versions switch to JSON). */
export function parseAntigravityModelsOutput(output: string): ProviderModel[] {
  const trimmed = output.trim();
  if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
    try {
      const parsed = JSON.parse(trimmed) as unknown;
      const items = Array.isArray(parsed)
        ? parsed
        : parsed && typeof parsed === "object" && Array.isArray((parsed as { models?: unknown }).models)
          ? (parsed as { models: unknown[] }).models
          : null;
      if (items) return normalizeJsonModelList(items);
    } catch {
      // Not JSON despite leading brace; fall through to line-based parsing.
    }
  }

  return output
    .split("\n")
    .map((line) => line.split("\t"))
    .filter((parts) => parts.length >= 2 && SAFE_MODEL_ID.test(parts[0].trim()))
    .map(([id, ...label]) => ({ id: id.trim(), label: label.join(" ").trim() || id.trim() }));
}

function runModelsCommand(command: string, args: string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(command, args, { timeout: LIST_TIMEOUT_MS, maxBuffer: 16 * 1024 * 1024 }, (error, stdout) =>
      error ? reject(error) : resolve(stdout),
    );
  });
}

const MODEL_LISTERS: Partial<Record<ProviderId, { args: string[]; parse: (output: string) => ProviderModel[] }>> = {
  antigravity: { args: ["models"], parse: parseAntigravityModelsOutput },
  codex: { args: ["debug", "models"], parse: parseCodexModelsOutput },
};

async function readCacheFile(cachePath: string): Promise<ProviderModelsCache> {
  const resolved = path.resolve(cachePath);
  const existing = memoryCaches.get(resolved);
  if (existing) return existing;

  let loaded: ProviderModelsCache = {};
  try {
    const raw = await readFile(resolved, "utf8");
    const parsed = JSON.parse(raw) as unknown;
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      loaded = parsed as ProviderModelsCache;
    }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
      console.warn("[ProviderModels] could not read models cache", { cachePath: resolved, error: (error as Error).message });
    }
  }
  memoryCaches.set(resolved, loaded);
  return loaded;
}

function enqueueCacheWrite(cachePath: string, update: (cache: ProviderModelsCache) => void): Promise<void> {
  const resolved = path.resolve(cachePath);
  const previous = cacheWriteQueues.get(resolved) ?? Promise.resolve();
  const next = previous
    .catch(() => undefined)
    .then(async () => {
      const cache = { ...(await readCacheFile(resolved)) };
      update(cache);
      memoryCaches.set(resolved, cache);
      await mkdir(path.dirname(resolved), { recursive: true });
      const tempPath = `${resolved}.${process.pid}.${randomUUID()}.tmp`;
      await writeFile(tempPath, `${JSON.stringify(cache, null, 2)}\n`, "utf8");
      await rename(tempPath, resolved);
    });
  cacheWriteQueues.set(resolved, next);
  return next.finally(() => {
    if (cacheWriteQueues.get(resolved) === next) cacheWriteQueues.delete(resolved);
  });
}

/** Drops cached models (for one provider, or all providers) so a new CLI command fetches fresh models. */
export async function invalidateProviderModelsCache(
  providerId?: ProviderId,
  cachePath = getProviderModelsCachePath(),
): Promise<void> {
  const resolved = path.resolve(cachePath);
  if (!providerId) {
    memoryCaches.delete(resolved);
    await enqueueCacheWrite(resolved, (cache) => {
      for (const key of Object.keys(cache) as ProviderId[]) delete cache[key];
    });
    return;
  }
  await enqueueCacheWrite(resolved, (cache) => {
    delete cache[providerId];
  });
}

async function fetchAndStoreModels(
  providerId: ProviderId,
  command: string,
  cliVersion: string | null | undefined,
  cachePath: string,
): Promise<ProviderModelList | null> {
  const lister = MODEL_LISTERS[providerId];
  if (!lister) return null;

  const key = `${path.resolve(cachePath)}:${providerId}:${command}`;
  const existing = inflightRefreshes.get(key);
  if (existing) return existing;

  const promise = (async (): Promise<ProviderModelList | null> => {
    const startedAt = Date.now();
    try {
      const models = lister.parse(await runModelsCommand(command, lister.args));
      console.info("[ProviderModels] listed", { providerId, command, count: models.length, durationMs: Date.now() - startedAt });
      if (!models.length) {
        console.warn("[ProviderModels] CLI listed no models", { providerId, command });
        return null;
      }
      await enqueueCacheWrite(cachePath, (cache) => {
        cache[providerId] = {
          command,
          cliVersion: cliVersion ?? cache[providerId]?.cliVersion ?? null,
          source: "cli",
          models,
          fetchedAt: Date.now(),
        };
      });
      return { models, source: "cli" };
    } catch (error) {
      console.warn("[ProviderModels] could not list models", { providerId, command, error: (error as Error).message });
      return null;
    } finally {
      inflightRefreshes.delete(key);
    }
  })();

  inflightRefreshes.set(key, promise);
  return promise;
}

/** Triggers a background refresh if a cached entry exists for an older CLI version. */
export function refreshProviderModelsIfVersionChanged(
  providerId: ProviderId,
  command: string,
  cliVersion: string | null,
  cachePath = getProviderModelsCachePath(),
): void {
  if (!MODEL_LISTERS[providerId] || !cliVersion) return;
  void readCacheFile(cachePath).then((cache) => {
    const entry = cache[providerId];
    if (entry && entry.command === command && entry.cliVersion !== cliVersion) {
      void fetchAndStoreModels(providerId, command, cliVersion, cachePath);
    }
  });
}

/**
 * Returns the models a provider offers, keeping a persistent stale-while-revalidate cache so chat turns
 * never wait on slow CLI model checks (like `agy models`) while still refreshing stale or upgraded CLIs in the background.
 */
export async function listProviderModels(
  providerId: ProviderId,
  command: string,
  options: ListProviderModelsOptions = {},
): Promise<ProviderModelList | null> {
  if (providerId === "claude-code") return { models: CLAUDE_CODE_MODEL_ALIASES, source: "aliases" };
  if (providerId === "gemini-cli") return { models: GEMINI_CLI_MODEL_ALIASES, source: "aliases" };
  if (!MODEL_LISTERS[providerId]) return null;

  const cachePath = options.cachePath ?? getProviderModelsCachePath();
  const refreshAfterMs = options.refreshAfterMs ?? DEFAULT_REFRESH_AFTER_MS;
  const cache = await readCacheFile(cachePath);
  const entry = cache[providerId];
  const usableCached = entry && entry.command === command && entry.models.length > 0 ? entry : null;

  if (usableCached && !options.forceRefresh) {
    const isStale = Date.now() - usableCached.fetchedAt >= refreshAfterMs;
    const versionChanged = options.cliVersion !== undefined && options.cliVersion !== usableCached.cliVersion;
    if (isStale || versionChanged) {
      void fetchAndStoreModels(providerId, command, options.cliVersion, cachePath);
    }
    return { models: usableCached.models, source: usableCached.source };
  }

  const fresh = await fetchAndStoreModels(providerId, command, options.cliVersion, cachePath);
  if (fresh) return fresh;
  return usableCached ? { models: usableCached.models, source: usableCached.source } : null;
}

/** A sentence telling the user which models they can pick, for error messages. */
export function describeAvailableModels(list: ProviderModelList): string {
  const ids = list.models.map((model) => model.id).join(", ");
  return list.source === "cli" ? `Models you can pick: ${ids}.` : `Models you can pick: ${ids} (or a full model name).`;
}
