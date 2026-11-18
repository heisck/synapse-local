import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const {
  findProviderCommandProblem,
  getProviderCommandSettingsPath,
  loadProviderCommands,
  saveProviderCommand,
} = await import("@/lib/settings/provider-command-settings");

let dir: string;
let settingsPath: string;
const originalXdgConfigHome = process.env.XDG_CONFIG_HOME;

beforeEach(async () => {
  dir = await mkdtemp(path.join(os.tmpdir(), "synapse-settings-"));
  settingsPath = path.join(dir, "provider-commands.json");
  vi.spyOn(console, "info").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(async () => {
  if (originalXdgConfigHome === undefined) delete process.env.XDG_CONFIG_HOME;
  else process.env.XDG_CONFIG_HOME = originalXdgConfigHome;
  await rm(dir, { recursive: true, force: true });
});

describe("loadProviderCommands", () => {
  it("returns no user commands when the settings file does not exist yet", async () => {
    expect(await loadProviderCommands(settingsPath)).toEqual({});
  });

  it("returns no user commands and warns when the settings file is not valid JSON", async () => {
    await writeFile(settingsPath, "{ not json", "utf8");

    expect(await loadProviderCommands(settingsPath)).toEqual({});
    expect(console.warn).toHaveBeenCalledWith(
      "[ProviderCommandSettings] settings file is not valid JSON, using default commands",
      expect.objectContaining({ settingsPath }),
    );
  });

  it("returns no user commands when the settings file holds a JSON array", async () => {
    await writeFile(settingsPath, JSON.stringify(["claude"]), "utf8");

    expect(await loadProviderCommands(settingsPath)).toEqual({});
    expect(console.warn).toHaveBeenCalledWith(
      "[ProviderCommandSettings] settings file is not a JSON object, using default commands",
      { settingsPath },
    );
  });

  it("skips an entry for a provider this app does not know and keeps the valid ones", async () => {
    await writeFile(settingsPath, JSON.stringify({ gemini: "gemini", codex: "codex" }), "utf8");

    expect(await loadProviderCommands(settingsPath)).toEqual({ codex: "codex" });
    expect(console.warn).toHaveBeenCalledWith(
      "[ProviderCommandSettings] skipped invalid entry",
      expect.objectContaining({ providerId: "gemini", problem: "unknown provider" }),
    );
  });

  it.each([
    ["an empty string", ""],
    ["a command with leading spaces", "  claude"],
    ["a command with a line break", "a\nb"],
    ["a command of 1025 characters", "x".repeat(1025)],
    ["a number", 1],
  ])("skips a command that is %s and keeps the other providers", async (_label, badCommand) => {
    await writeFile(settingsPath, JSON.stringify({ "claude-code": badCommand, codex: "codex" }), "utf8");

    expect(await loadProviderCommands(settingsPath)).toEqual({ codex: "codex" });
    expect(console.warn).toHaveBeenCalledWith(
      "[ProviderCommandSettings] skipped invalid entry",
      expect.objectContaining({ providerId: "claude-code" }),
    );
  });
});

describe("saveProviderCommand", () => {
  it("creates missing parent folders and writes a file that loadProviderCommands reads back", async () => {
    const deepPath = path.join(dir, "deep", "nested", "provider-commands.json");

    await saveProviderCommand("claude-code", "/opt/claude", deepPath);

    expect(await loadProviderCommands(deepPath)).toEqual({ "claude-code": "/opt/claude" });
    expect(JSON.parse(await readFile(deepPath, "utf8"))).toEqual({ "claude-code": "/opt/claude" });
  });

  it("keeps the commands of other providers when one provider is set", async () => {
    await saveProviderCommand("claude-code", "/opt/claude", settingsPath);
    const saved = await saveProviderCommand("codex", "codex-beta", settingsPath);

    expect(saved).toEqual({ "claude-code": "/opt/claude", codex: "codex-beta" });
    expect(await loadProviderCommands(settingsPath)).toEqual({ "claude-code": "/opt/claude", codex: "codex-beta" });
  });

  it("clears only that provider when the command is null", async () => {
    await saveProviderCommand("claude-code", "/opt/claude", settingsPath);
    await saveProviderCommand("codex", "codex-beta", settingsPath);

    const saved = await saveProviderCommand("claude-code", null, settingsPath);

    expect(saved).toEqual({ codex: "codex-beta" });
    expect(await loadProviderCommands(settingsPath)).toEqual({ codex: "codex-beta" });
  });

  it("throws on an invalid command and leaves the existing file unchanged", async () => {
    await saveProviderCommand("claude-code", "/opt/claude", settingsPath);
    const before = await readFile(settingsPath, "utf8");

    await expect(saveProviderCommand("codex", "  bad", settingsPath)).rejects.toThrow("The command has spaces at the start or end.");

    expect(await readFile(settingsPath, "utf8")).toBe(before);
  });

  it("throws on an invalid command and does not create the file when none existed", async () => {
    await expect(saveProviderCommand("codex", "", settingsPath)).rejects.toThrow("The command is empty.");

    expect(await readdir(dir)).toEqual([]);
  });

  it("leaves no temporary file behind after a successful save", async () => {
    await saveProviderCommand("claude-code", "/opt/claude", settingsPath);

    expect(await readdir(dir)).toEqual(["provider-commands.json"]);
  });

  it("keeps all entries when multiple providers are saved concurrently", async () => {
    await Promise.all([
      saveProviderCommand("claude-code", "/opt/claude", settingsPath),
      saveProviderCommand("codex", "/opt/codex", settingsPath),
      saveProviderCommand("antigravity", "/opt/agy", settingsPath),
    ]);

    expect(await loadProviderCommands(settingsPath)).toEqual({
      "claude-code": "/opt/claude",
      codex: "/opt/codex",
      antigravity: "/opt/agy",
    });
    expect(await readdir(dir)).toEqual(["provider-commands.json"]);
  });
});

describe("findProviderCommandProblem", () => {
  it("accepts a plain command name", () => {
    expect(findProviderCommandProblem("claude")).toBeNull();
  });

  it("accepts a full path that contains spaces", () => {
    expect(findProviderCommandProblem("/home/me/my tools/claude")).toBeNull();
  });
});

describe("getProviderCommandSettingsPath", () => {
  it("puts the settings under XDG_CONFIG_HOME when that is set", () => {
    process.env.XDG_CONFIG_HOME = path.join(dir, "xdg");

    expect(getProviderCommandSettingsPath()).toBe(path.join(dir, "xdg", "synapse-local", "provider-commands.json"));
  });

  it("falls back to ~/.config when XDG_CONFIG_HOME is not set", () => {
    delete process.env.XDG_CONFIG_HOME;

    expect(getProviderCommandSettingsPath()).toBe(path.join(os.homedir(), ".config", "synapse-local", "provider-commands.json"));
  });
});
