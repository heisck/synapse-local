import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type ExecFileCallback = (error: (Error & { code?: string | number }) | null, stdout: string, stderr: string) => void;

const execFileMock = vi.fn<(command: string, args: string[], options: object, callback: ExecFileCallback) => void>();
vi.mock("node:child_process", () => ({ execFile: execFileMock }));

const {
  parseAntigravityModelsOutput,
  parseCodexModelsOutput,
  listProviderModels,
  invalidateProviderModelsCache,
  describeAvailableModels,
} = await import("@/lib/providers/list-provider-models");

/** Makes the fake `execFile` answer like a CLI that printed `stdout` (or failed with `error`). */
function cliAnswers(stdout: string, error: (Error & { code?: string | number }) | null = null) {
  execFileMock.mockImplementation((_command, _args, _options, callback) => callback(error, stdout, ""));
}

let cacheDir: string;

beforeEach(async () => {
  cacheDir = await mkdtemp(path.join(os.tmpdir(), "synapse-models-cache-"));
  process.env.XDG_CACHE_HOME = cacheDir;
  await invalidateProviderModelsCache();
  execFileMock.mockReset();
  vi.spyOn(console, "info").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(async () => {
  await rm(cacheDir, { recursive: true, force: true });
});

describe("parseAntigravityModelsOutput", () => {
  it("reads each tab-separated id and label, after the Fetching line", () => {
    const output = "Fetching available models...\ngemini-3.8-flash-low\tGemini 3.8 Flash (Low)\nclaude-sonnet-5-5-high\tClaude Sonnet 5.5 (High)\n";

    expect(parseAntigravityModelsOutput(output)).toEqual([
      { id: "gemini-3.8-flash-low", label: "Gemini 3.8 Flash (Low)" },
      { id: "claude-sonnet-5-5-high", label: "Claude Sonnet 5.5 (High)" },
    ]);
  });

  it("returns no models for empty output", () => {
    expect(parseAntigravityModelsOutput("")).toEqual([]);
  });

  it("skips garbage lines that have no tab, an empty id, or an id with odd characters", () => {
    const output = "Fetching...\nno tabs on this line\n\t\n<bad id!>\tLabel\nok-id\tOK label\n";

    expect(parseAntigravityModelsOutput(output)).toEqual([{ id: "ok-id", label: "OK label" }]);
  });

  it("adapts if a future Antigravity CLI switches to JSON output", () => {
    const output = JSON.stringify({ models: [{ id: "gemini-4-pro", name: "Gemini 4 Pro" }] });

    expect(parseAntigravityModelsOutput(output)).toEqual([{ id: "gemini-4-pro", label: "Gemini 4 Pro" }]);
  });
});

describe("parseCodexModelsOutput", () => {
  const model = (slug: string, extra: Record<string, unknown> = {}) => ({ slug, visibility: "list", ...extra });
  const catalog = (...models: object[]) => JSON.stringify({ models });

  it("keeps only models whose visibility is 'list'", () => {
    const output = catalog(model("shown"), model("hidden", { visibility: "hide" }), model("no-visibility", { visibility: undefined }));

    expect(parseCodexModelsOutput(output).map((m) => m.id)).toEqual(["shown"]);
  });

  it("falls back to listing slug entries if a future Codex CLI drops the visibility field", () => {
    const output = catalog({ slug: "gpt-future", display_name: "GPT Future" });

    expect(parseCodexModelsOutput(output)).toEqual([{ id: "gpt-future", label: "GPT Future" }]);
  });

  it("sorts models by priority ascending, and puts models without a priority last", () => {
    const output = catalog(
      model("no-priority"),
      model("second", { priority: 2 }),
      model("first", { priority: 1 }),
    );

    expect(parseCodexModelsOutput(output).map((m) => m.id)).toEqual(["first", "second", "no-priority"]);
  });

  it("uses display_name as the label, and the slug when display_name is missing", () => {
    const output = catalog(model("gpt-a", { display_name: "GPT A" }), model("gpt-b"));

    expect(parseCodexModelsOutput(output)).toEqual([
      { id: "gpt-a", label: "GPT A" },
      { id: "gpt-b", label: "gpt-b" },
    ]);
  });

  it("skips entries without a string slug", () => {
    const output = catalog({ visibility: "list" }, model(42 as unknown as string), model("ok"));

    expect(parseCodexModelsOutput(output).map((m) => m.id)).toEqual(["ok"]);
  });

  it("throws a clear error when the catalog has no models array (format changed)", () => {
    expect(() => parseCodexModelsOutput("{}")).toThrow("codex debug models output has no models array");
    expect(() => parseCodexModelsOutput('{"models":{}}')).toThrow("no models array");
  });

  it("sorts a model with a very large priority before one with no priority", () => {
    const output = JSON.stringify({ models: [
      { slug: "no-priority", visibility: "list" },
      { slug: "big-priority", visibility: "list", priority: 5000 },
    ] });
    expect(parseCodexModelsOutput(output).map((m) => m.id)).toEqual(["big-priority", "no-priority"]);
  });

  it("throws on output that is not JSON", () => {
    expect(() => parseCodexModelsOutput("Fetching models...")).toThrow(SyntaxError);
  });
});

describe("listProviderModels", () => {
  it("lists the Claude Code aliases without running any command", async () => {
    const list = await listProviderModels("claude-code", "claude");

    expect(list?.source).toBe("aliases");
    expect(list?.models.map((model) => model.id)).toContain("haiku");
    expect(execFileMock).not.toHaveBeenCalled();
  });

  it("runs `<command> debug models` for Codex and returns its visible models, best first", async () => {
    cliAnswers(JSON.stringify({ models: [{ slug: "gpt-x", display_name: "GPT X", visibility: "list", priority: 5 }] }));

    const list = await listProviderModels("codex", "/opt/codex");

    expect(execFileMock).toHaveBeenCalledWith(
      "/opt/codex",
      ["debug", "models"],
      expect.objectContaining({ timeout: expect.any(Number) }),
      expect.any(Function),
    );
    expect(list).toEqual({ source: "cli", models: [{ id: "gpt-x", label: "GPT X" }] });
  });

  it("returns null without throwing when Codex prints output that is not JSON", async () => {
    cliAnswers("Warning: something unexpected");

    await expect(listProviderModels("codex", "codex")).resolves.toBeNull();
    expect(console.warn).toHaveBeenCalledWith(
      "[ProviderModels] could not list models",
      expect.objectContaining({ providerId: "codex", command: "codex" }),
    );
  });

  it("returns null when the Codex command fails", async () => {
    cliAnswers("", Object.assign(new Error("spawn codex ENOENT"), { code: "ENOENT" }));

    await expect(listProviderModels("codex", "codex")).resolves.toBeNull();
  });

  it("runs `<command> models` with the given command and returns the CLI's models", async () => {
    cliAnswers("Fetching available models...\nm1\tModel One\n");

    const list = await listProviderModels("antigravity", "/opt/agy");

    expect(execFileMock).toHaveBeenCalledWith(
      "/opt/agy",
      ["models"],
      expect.objectContaining({ timeout: expect.any(Number) }),
      expect.any(Function),
    );
    expect(list).toEqual({ source: "cli", models: [{ id: "m1", label: "Model One" }] });
  });

  it("returns null without throwing when the Antigravity command fails", async () => {
    cliAnswers("", Object.assign(new Error("spawn agy ENOENT"), { code: "ENOENT" }));

    await expect(listProviderModels("antigravity", "agy")).resolves.toBeNull();
    expect(console.warn).toHaveBeenCalledWith(
      "[ProviderModels] could not list models",
      expect.objectContaining({ providerId: "antigravity", error: "spawn agy ENOENT" }),
    );
  });

  it("returns null when the Antigravity output lists no models", async () => {
    cliAnswers("Fetching available models...\n");

    await expect(listProviderModels("antigravity", "agy")).resolves.toBeNull();
    expect(console.warn).toHaveBeenCalledWith("[ProviderModels] CLI listed no models", { providerId: "antigravity", command: "agy" });
  });

  it("returns cached models immediately without re-running the CLI", async () => {
    cliAnswers("m1\tModel One\n");
    expect(await listProviderModels("antigravity", "agy")).toEqual({ source: "cli", models: [{ id: "m1", label: "Model One" }] });
    expect(execFileMock).toHaveBeenCalledTimes(1);

    // Second call uses cache and never spawns agy again.
    const second = await listProviderModels("antigravity", "agy");
    expect(second).toEqual({ source: "cli", models: [{ id: "m1", label: "Model One" }] });
    expect(execFileMock).toHaveBeenCalledTimes(1);
  });

  it("serves stale cache immediately and refreshes in the background (deduplicated)", async () => {
    const cachePath = path.join(cacheDir, "custom-cache.json");
    cliAnswers("m1\tOld Model\n");
    await listProviderModels("antigravity", "agy", { cachePath });

    // Next CLI run returns a new model list; refreshAfterMs: 0 forces stale-while-revalidate.
    cliAnswers("m2\tNew Model\n");
    const immediate = await listProviderModels("antigravity", "agy", { cachePath, refreshAfterMs: 0 });
    const immediate2 = await listProviderModels("antigravity", "agy", { cachePath, refreshAfterMs: 0 });

    expect(immediate).toEqual({ source: "cli", models: [{ id: "m1", label: "Old Model" }] });
    expect(immediate2).toEqual({ source: "cli", models: [{ id: "m1", label: "Old Model" }] });

    // Wait a tick for the deduplicated background refresh to finish and write to cache.
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(execFileMock).toHaveBeenCalledTimes(2);
    expect(await listProviderModels("antigravity", "agy", { cachePath })).toEqual({
      source: "cli",
      models: [{ id: "m2", label: "New Model" }],
    });
  });

  it("keeps the last cached models if a background refresh fails (e.g. offline)", async () => {
    const cachePath = path.join(cacheDir, "offline-cache.json");
    cliAnswers("m1\tCached Model\n");
    await listProviderModels("antigravity", "agy", { cachePath });

    cliAnswers("", new Error("offline"));
    const list = await listProviderModels("antigravity", "agy", { cachePath, refreshAfterMs: 0 });
    await new Promise((resolve) => setTimeout(resolve, 20));

    expect(list).toEqual({ source: "cli", models: [{ id: "m1", label: "Cached Model" }] });
    expect(await listProviderModels("antigravity", "agy", { cachePath })).toEqual({
      source: "cli",
      models: [{ id: "m1", label: "Cached Model" }],
    });
  });

  it("refreshes in the background when the CLI version changes, and bypasses cache for a different command", async () => {
    const cachePath = path.join(cacheDir, "version-cache.json");
    cliAnswers("m1\tV1\n");
    await listProviderModels("antigravity", "agy", { cachePath, cliVersion: "1.5.10" });

    cliAnswers("m2\tV2\n");
    await listProviderModels("antigravity", "agy", { cachePath, cliVersion: "1.6.0" });
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(await listProviderModels("antigravity", "agy", { cachePath, cliVersion: "1.6.0" })).toEqual({
      source: "cli",
      models: [{ id: "m2", label: "V2" }],
    });

    cliAnswers("m3\tAlt Binary\n");
    expect(await listProviderModels("antigravity", "/opt/agy-beta", { cachePath })).toEqual({
      source: "cli",
      models: [{ id: "m3", label: "Alt Binary" }],
    });
  });

  it("invalidates only the specified provider's cache entry", async () => {
    const cachePath = path.join(cacheDir, "invalidate-cache.json");
    cliAnswers("m1\tAgy\n");
    await listProviderModels("antigravity", "agy", { cachePath });
    cliAnswers(JSON.stringify({ models: [{ slug: "gpt-a", visibility: "list" }] }));
    await listProviderModels("codex", "codex", { cachePath });

    await invalidateProviderModelsCache("antigravity", cachePath);
    execFileMock.mockClear();

    // Codex stays cached; Antigravity fetches again.
    await listProviderModels("codex", "codex", { cachePath });
    expect(execFileMock).not.toHaveBeenCalled();

    cliAnswers("m2\tFresh Agy\n");
    expect(await listProviderModels("antigravity", "agy", { cachePath })).toEqual({
      source: "cli",
      models: [{ id: "m2", label: "Fresh Agy" }],
    });
    expect(execFileMock).toHaveBeenCalledTimes(1);
  });
});

describe("describeAvailableModels", () => {
  it("lists the ids for a list the CLI gave", () => {
    expect(
      describeAvailableModels({ source: "cli", models: [{ id: "a", label: "A" }, { id: "b", label: "B" }] }),
    ).toBe("Models you can pick: a, b.");
  });

  it("adds that a full model name also works for an alias list", () => {
    expect(
      describeAvailableModels({ source: "aliases", models: [{ id: "haiku", label: "Haiku" }, { id: "sonnet", label: "Sonnet" }] }),
    ).toBe("Models you can pick: haiku, sonnet (or a full model name).");
  });
});
