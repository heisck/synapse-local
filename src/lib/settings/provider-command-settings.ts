import { readFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createOneAtATimeQueue } from "../files/run-one-at-a-time";
import { writeFileAtomic } from "../files/write-file-atomic";
import { isProviderId, type ProviderCommands, type ProviderId } from "../providers/detect-installed-provider-clis";

/**
 * How the user starts each coding CLI (a command name on PATH, or a full path), saved as JSON in
 * `$XDG_CONFIG_HOME/synapse-local/provider-commands.json` (default `~/.config/...`).
 */

const MAX_COMMAND_CHARS = 1_024;
const runSave = createOneAtATimeQueue();

export function getProviderCommandSettingsPath(): string {
  const configHome = process.env.XDG_CONFIG_HOME || path.join(os.homedir(), ".config");
  return path.join(configHome, "synapse-local", "provider-commands.json");
}

/** Returns a reason the command cannot be used, or null when it is acceptable. */
export function findProviderCommandProblem(command: unknown): string | null {
  if (typeof command !== "string" || !command.trim()) return "The command is empty.";
  if (command !== command.trim()) return "The command has spaces at the start or end.";
  if (command.length > MAX_COMMAND_CHARS) return `The command is longer than ${MAX_COMMAND_CHARS} characters.`;
  if (/[\0\r\n]/.test(command)) return "The command contains a line break or null character.";
  return null;
}

/** Missing file → no user commands. Unreadable or invalid entries are skipped with a warning, never fatal. */
export async function loadProviderCommands(settingsPath = getProviderCommandSettingsPath()): Promise<ProviderCommands> {
  let raw: string;
  try {
    // The settings file lives in the user's data folder, never in the app, so the build must not trace it.
    raw = await readFile(/*turbopackIgnore: true*/ settingsPath, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return {};
    console.error("[ProviderCommandSettings] could not read settings file, using default commands", { settingsPath, error });
    return {};
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (error) {
    console.warn("[ProviderCommandSettings] settings file is not valid JSON, using default commands", { settingsPath, error: (error as Error).message });
    return {};
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    console.warn("[ProviderCommandSettings] settings file is not a JSON object, using default commands", { settingsPath });
    return {};
  }

  const commands: ProviderCommands = {};
  for (const [providerId, command] of Object.entries(parsed)) {
    const problem = isProviderId(providerId) ? findProviderCommandProblem(command) : "unknown provider";
    if (problem) {
      console.warn("[ProviderCommandSettings] skipped invalid entry", { settingsPath, providerId, problem });
      continue;
    }
    commands[providerId as ProviderId] = command as string;
  }
  return commands;
}

/** Sets (or, with null, clears) one provider's command. Serialized per path with atomic temp-file rename. */
export async function saveProviderCommand(
  providerId: ProviderId,
  command: string | null,
  settingsPath = getProviderCommandSettingsPath(),
): Promise<ProviderCommands> {
  if (command !== null) {
    const problem = findProviderCommandProblem(command);
    if (problem) throw new Error(problem);
  }

  return runSave(path.resolve(/*turbopackIgnore: true*/ settingsPath), async () => {
    const commands = await loadProviderCommands(settingsPath);
    if (command === null) delete commands[providerId];
    else commands[providerId] = command;

    await writeFileAtomic(settingsPath, `${JSON.stringify(commands, null, 2)}\n`);
    console.info("[ProviderCommandSettings] saved", { settingsPath, providerId, cleared: command === null });
    return commands;
  });
}
