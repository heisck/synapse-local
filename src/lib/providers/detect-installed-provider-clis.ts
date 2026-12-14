import { execFile } from "node:child_process";
import { PROVIDER_DISPLAY_NAMES } from "./provider-names";
import { resolveCliLaunch } from "./resolve-cli-launch";

export type ProviderId = "claude-code" | "codex" | "antigravity" | "gemini-cli";

interface ProviderCli {
  id: ProviderId;
  displayName: string;
  /** The command name used when the user has not set their own. */
  defaultCommand: string;
}

/** The command actually used: the user's own (name or full path) or the default. */
export type ProviderCommands = Partial<Record<ProviderId, string>>;

export interface DetectedProviderCli extends ProviderCli {
  command: string;
  commandSource: "default" | "user";
  installed: boolean;
  /** Semver from `<command> --version`, or null when missing or unreadable. */
  version: string | null;
  /** Why detection failed, when it did for a reason other than "not installed". */
  problem: string | null;
}

// Plain command names; on Windows `resolveCliLaunch` finds the `.exe` or the npm `.cmd` shim's script.
const PROVIDER_CLIS: readonly ProviderCli[] = [
  { id: "claude-code", displayName: PROVIDER_DISPLAY_NAMES["claude-code"], defaultCommand: "claude" },
  { id: "codex", displayName: PROVIDER_DISPLAY_NAMES.codex, defaultCommand: "codex" },
  { id: "antigravity", displayName: PROVIDER_DISPLAY_NAMES.antigravity, defaultCommand: "agy" },
  { id: "gemini-cli", displayName: PROVIDER_DISPLAY_NAMES["gemini-cli"], defaultCommand: "gemini" },
];

const PROVIDER_IDS = PROVIDER_CLIS.map((cli) => cli.id);

export function isProviderId(value: unknown): value is ProviderId {
  return typeof value === "string" && (PROVIDER_IDS as readonly string[]).includes(value);
}

const VERSION_PATTERN = /\d+\.\d+\.\d+(?:-[\w.]+)?/;
const DEFAULT_TIMEOUT_MS = 5_000;

export function parseCliVersion(output: string): string | null {
  return output.match(VERSION_PATTERN)?.[0] ?? null;
}

export function findProviderCli(id: string): ProviderCli | undefined {
  return PROVIDER_CLIS.find((cli) => cli.id === id);
}

export function resolveProviderCommand(id: ProviderId, commands: ProviderCommands): string {
  return commands[id] ?? findProviderCli(id)!.defaultCommand;
}

/** Runs `<command> --version` for one provider. Never throws. */
export function detectProviderCli(cli: ProviderCli, command: string, timeoutMs = DEFAULT_TIMEOUT_MS): Promise<DetectedProviderCli> {
  const startedAt = Date.now();
  const base = { ...cli, command, commandSource: command === cli.defaultCommand ? "default" : "user" } as const;
  return new Promise((resolve) => {
    let launch;
    try {
      launch = resolveCliLaunch(command, ["--version"]);
    } catch (error) {
      const problem = error instanceof Error ? error.message : String(error);
      console.warn("[ProviderDetection] CLI can't be started without a shell", { provider: cli.id, command, problem });
      return resolve({ ...base, installed: false, version: null, problem });
    }
    // execFile, not exec: no shell, so nothing in the command can be interpreted.
    execFile(launch.file, launch.args, { timeout: timeoutMs }, (error, stdout, stderr) => {
      const durationMs = Date.now() - startedAt;
      const log = { provider: cli.id, command, durationMs };

      if (error) {
        const code = (error as NodeJS.ErrnoException).code;
        if (code === "ENOENT") {
          console.info("[ProviderDetection] CLI not found", log);
          return resolve({ ...base, installed: false, version: null, problem: null });
        }
        const problem = error.killed
          ? `\`${command} --version\` timed out after ${timeoutMs}ms`
          : `\`${command} --version\` failed: ${error.message}`;
        console.warn("[ProviderDetection] CLI found but did not answer --version", { ...log, problem });
        return resolve({ ...base, installed: false, version: null, problem });
      }

      const version = parseCliVersion(`${stdout}\n${stderr}`);
      if (!version) {
        const problem = `unrecognised version output: ${JSON.stringify(stdout.trim().slice(0, 80))}`;
        console.warn("[ProviderDetection] CLI installed, version unreadable", { ...log, problem });
        return resolve({ ...base, installed: true, version: null, problem });
      }
      console.info("[ProviderDetection] CLI installed", { ...log, version });
      resolve({ ...base, installed: true, version, problem: null });
    });
  });
}

/** Checks every supported provider CLI in parallel, using the user's commands where set. Never throws. */
export function detectInstalledProviderClis(commands: ProviderCommands = {}, timeoutMs = DEFAULT_TIMEOUT_MS): Promise<DetectedProviderCli[]> {
  return Promise.all(PROVIDER_CLIS.map((cli) => detectProviderCli(cli, resolveProviderCommand(cli.id, commands), timeoutMs)));
}
