import { execFile } from "node:child_process";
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

// shortcut: Claude Code has no command that lists models; these aliases always point at the latest model of each tier.
// Upgrade when Claude Code gains a models command.
const CLAUDE_CODE_MODEL_ALIASES: ProviderModel[] = [
  { id: "haiku", label: "Haiku (fastest)" },
  { id: "sonnet", label: "Sonnet" },
  { id: "opus", label: "Opus" },
  { id: "fable", label: "Fable" },
];

const LIST_TIMEOUT_MS = 30_000;

/** Reads `agy models` output: one `id<TAB>label` per line, after a "Fetching..." line. */
export function parseAntigravityModelsOutput(output: string): ProviderModel[] {
  return output
    .split("\n")
    .map((line) => line.split("\t"))
    .filter((parts) => parts.length >= 2 && /^[\w.-]+$/.test(parts[0].trim()))
    .map(([id, ...label]) => ({ id: id.trim(), label: label.join(" ").trim() || id.trim() }));
}

function runModelsCommand(command: string): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(command, ["models"], { timeout: LIST_TIMEOUT_MS }, (error, stdout) => (error ? reject(error) : resolve(stdout)));
  });
}

/** The models a provider offers, or null when we cannot know (Codex, Gemini CLI, or the CLI failed). Never throws. */
export async function listProviderModels(providerId: ProviderId, command: string): Promise<ProviderModelList | null> {
  if (providerId === "claude-code") return { models: CLAUDE_CODE_MODEL_ALIASES, source: "aliases" };
  if (providerId !== "antigravity") return null; // Codex, Gemini CLI: decided in their adapter chunks, once installed

  const startedAt = Date.now();
  try {
    const models = parseAntigravityModelsOutput(await runModelsCommand(command));
    console.info("[ProviderModels] listed", { providerId, command, count: models.length, durationMs: Date.now() - startedAt });
    if (!models.length) {
      console.warn("[ProviderModels] CLI listed no models", { providerId, command });
      return null;
    }
    return { models, source: "cli" };
  } catch (error) {
    console.warn("[ProviderModels] could not list models", { providerId, command, error: (error as Error).message });
    return null;
  }
}

/** A sentence telling the user which models they can pick, for error messages. */
export function describeAvailableModels(list: ProviderModelList): string {
  const ids = list.models.map((model) => model.id).join(", ");
  return list.source === "cli" ? `Models you can pick: ${ids}.` : `Models you can pick: ${ids} (or a full model name).`;
}
