import { beforeEach, describe, expect, it, vi } from "vitest";

type ExecFileCallback = (error: (Error & { code?: string | number }) | null, stdout: string, stderr: string) => void;

const execFileMock = vi.fn<(command: string, args: string[], options: object, callback: ExecFileCallback) => void>();
vi.mock("node:child_process", () => ({ execFile: execFileMock }));

const { parseAntigravityModelsOutput, listProviderModels, describeAvailableModels } = await import(
  "@/lib/providers/list-provider-models"
);

/** Makes the fake `execFile` answer like a CLI that printed `stdout` (or failed with `error`). */
function cliAnswers(stdout: string, error: (Error & { code?: string | number }) | null = null) {
  execFileMock.mockImplementation((_command, _args, _options, callback) => callback(error, stdout, ""));
}

beforeEach(() => {
  execFileMock.mockReset();
  vi.spyOn(console, "info").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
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
});

describe("listProviderModels", () => {
  it("lists the Claude Code aliases without running any command", async () => {
    const list = await listProviderModels("claude-code", "claude");

    expect(list?.source).toBe("aliases");
    expect(list?.models.map((model) => model.id)).toContain("haiku");
    expect(execFileMock).not.toHaveBeenCalled();
  });

  it("returns null for Codex, which has no model list yet, without running any command", async () => {
    expect(await listProviderModels("codex", "codex")).toBeNull();
    expect(execFileMock).not.toHaveBeenCalled();
  });

  it("runs `<command> models` with the given command and returns the CLI's models", async () => {
    cliAnswers("Fetching available models...\nm1\tModel One\n");

    const list = await listProviderModels("antigravity", "/opt/agy");

    expect(execFileMock).toHaveBeenCalledWith("/opt/agy", ["models"], { timeout: 30_000 }, expect.any(Function));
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
