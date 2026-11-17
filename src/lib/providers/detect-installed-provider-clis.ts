import { execFile } from "node:child_process";

export type ProviderId = "claude-code" | "codex" | "gemini-cli";

export interface ProviderCli {
  id: ProviderId;
  displayName: string;
  command: string;
}

export interface DetectedProviderCli extends ProviderCli {
  installed: boolean;
  /** Semver from `<command> --version`, or null when missing or unreadable. */
  version: string | null;
  /** Why detection failed, when it did for a reason other than "not installed". */
  problem: string | null;
}

// shortcut: plain command names work on Linux/macOS; Windows needs `.cmd` shims, handle in phase 6 packaging.
export const PROVIDER_CLIS: readonly ProviderCli[] = [
  { id: "claude-code", displayName: "Claude Code", command: "claude" },
  { id: "codex", displayName: "Codex", command: "codex" },
  { id: "gemini-cli", displayName: "Gemini CLI", command: "gemini" },
];

const VERSION_PATTERN = /\d+\.\d+\.\d+(?:-[\w.]+)?/;
const DEFAULT_TIMEOUT_MS = 5_000;

export function parseCliVersion(output: string): string | null {
  return output.match(VERSION_PATTERN)?.[0] ?? null;
}

function detectOne(cli: ProviderCli, timeoutMs: number): Promise<DetectedProviderCli> {
  const startedAt = Date.now();
  return new Promise((resolve) => {
    // execFile, not exec: no shell, so nothing in the command can be interpreted.
    execFile(cli.command, ["--version"], { timeout: timeoutMs }, (error, stdout, stderr) => {
      const durationMs = Date.now() - startedAt;
      const log = { provider: cli.id, command: cli.command, durationMs };

      if (error) {
        const code = (error as NodeJS.ErrnoException).code;
        if (code === "ENOENT") {
          console.info("[ProviderDetection] CLI not installed", log);
          return resolve({ ...cli, installed: false, version: null, problem: null });
        }
        const problem = error.killed
          ? `\`${cli.command} --version\` timed out after ${timeoutMs}ms`
          : `\`${cli.command} --version\` failed: ${error.message}`;
        console.warn("[ProviderDetection] CLI found but did not answer --version", { ...log, problem });
        return resolve({ ...cli, installed: false, version: null, problem });
      }

      const version = parseCliVersion(`${stdout}\n${stderr}`);
      if (!version) {
        const problem = `unrecognised version output: ${JSON.stringify(stdout.trim().slice(0, 80))}`;
        console.warn("[ProviderDetection] CLI installed, version unreadable", { ...log, problem });
        return resolve({ ...cli, installed: true, version: null, problem });
      }
      console.info("[ProviderDetection] CLI installed", { ...log, version });
      resolve({ ...cli, installed: true, version, problem: null });
    });
  });
}

/** Checks every supported provider CLI in parallel. Never throws. */
export function detectInstalledProviderClis(timeoutMs = DEFAULT_TIMEOUT_MS): Promise<DetectedProviderCli[]> {
  return Promise.all(PROVIDER_CLIS.map((cli) => detectOne(cli, timeoutMs)));
}
