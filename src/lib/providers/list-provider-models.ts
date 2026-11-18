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

/** Reads `codex debug models` JSON: offers models marked `visibility: "list"`, best first (lowest priority number). */
export function parseCodexModelsOutput(output: string): ProviderModel[] {
  const catalog = JSON.parse(output) as { models?: { slug?: unknown; display_name?: unknown; visibility?: unknown; priority?: unknown }[] };
  if (!Array.isArray(catalog.models)) throw new Error("codex debug models output has no models array");
  const priorityOf = (model: { priority?: unknown }) => (typeof model.priority === "number" ? model.priority : Infinity);
  return catalog.models
    .filter((model) => model.visibility === "list" && typeof model.slug === "string")
    .sort((a, b) => priorityOf(a) - priorityOf(b))
    .map((model) => ({ id: model.slug as string, label: typeof model.display_name === "string" ? model.display_name : (model.slug as string) }));
}

/** Reads `agy models` output: one `id<TAB>label` per line, after a "Fetching..." line. */
export function parseAntigravityModelsOutput(output: string): ProviderModel[] {
  return output
    .split("\n")
    .map((line) => line.split("\t"))
    .filter((parts) => parts.length >= 2 && /^[\w.-]+$/.test(parts[0].trim()))
    .map(([id, ...label]) => ({ id: id.trim(), label: label.join(" ").trim() || id.trim() }));
}

function runModelsCommand(command: string, args: string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(command, args, { timeout: LIST_TIMEOUT_MS, maxBuffer: 16 * 1024 * 1024 }, (error, stdout) => (error ? reject(error) : resolve(stdout)));
  });
}

const MODEL_LISTERS: Partial<Record<ProviderId, { args: string[]; parse: (output: string) => ProviderModel[] }>> = {
  antigravity: { args: ["models"], parse: parseAntigravityModelsOutput },
  codex: { args: ["debug", "models"], parse: parseCodexModelsOutput },
};

/** The models a provider offers, or null when we cannot know (Gemini CLI, or the CLI failed). Never throws. */
export async function listProviderModels(providerId: ProviderId, command: string): Promise<ProviderModelList | null> {
  if (providerId === "claude-code") return { models: CLAUDE_CODE_MODEL_ALIASES, source: "aliases" };
  const lister = MODEL_LISTERS[providerId];
  if (!lister) return null; // Gemini CLI: decided in its adapter chunk, once installed

  const startedAt = Date.now();
  try {
    const models = lister.parse(await runModelsCommand(command, lister.args));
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
