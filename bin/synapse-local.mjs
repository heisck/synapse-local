#!/usr/bin/env node
/**
 * Main `synapse-local` CLI entrypoint (installed globally via `npm install -g synapse-local`
 * or `npm install -g github:heisck/synapse-local`).
 *
 * Usage:
 *   synapse-local                    Launch Synapse Local GUI (runs first-time setup automatically)
 *   synapse-local setup [options]    Install uv, local TTS/STT/OCR models, and choose an AI CLI
 *   synapse-local update             Update to the latest version in one command
 *   synapse-local doctor             Check Node, uv, OCR models, provider CLIs, and ports
 *   synapse-local --port <n>         Launch on a specific localhost port
 *   synapse-local --browser          Open in a normal browser tab instead of standalone app window
 *   synapse-local --no-open          Start server without opening a window
 *   synapse-local --version          Print installed version
 */
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { isSetupCompleted, runSetup } from "../scripts/setup-synapse.mjs";
import { checkForUpdateNotice, runUpdate } from "../scripts/update-synapse.mjs";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const pkg = JSON.parse(fs.readFileSync(path.join(repoRoot, "package.json"), "utf-8"));

export function helpText(version = pkg.version) {
  return [
    `Synapse Local v${version} — local-first AI voice tutor & interactive study workspace`,
    "",
    "Usage:",
    "  synapse-local [options]             Launch Synapse Local (opens in an app window)",
    "  synapse-local setup [options]       Install uv, TTS/STT/OCR models, and an AI CLI",
    "  synapse-local update                Update Synapse Local to the latest version",
    "  synapse-local doctor                Diagnose local setup and dependencies",
    "",
    "Launch options:",
    "  --port, -p <number>                 Port to serve on (default: first free from 3000)",
    "  --browser                           Open in a standard browser tab instead of app window",
    "  --no-open                           Do not open a GUI window automatically",
    "  --skip-setup                        Skip automatic first-run setup check",
    "  --version, -v                       Show version number",
    "  --help, -h                          Show this help message",
    "",
    "Setup options:",
    "  --yes, -y                           Non-interactive setup (defaults to Gemini CLI)",
    "  --cli <gemini|codex|claude|skip>    Choose which official AI provider CLI to install",
    "  --skip-models                       Skip pre-downloading local TTS/STT/OCR models",
  ].join("\n");
}

async function main(argv) {
  const [cmd, ...rest] = argv;

  if (cmd === "-h" || cmd === "--help" || cmd === "help") {
    console.log(helpText());
    return 0;
  }

  if (cmd === "-v" || cmd === "--version" || cmd === "version") {
    console.log(pkg.version);
    return 0;
  }

  if (cmd === "setup") {
    return await runSetup(rest, repoRoot);
  }

  if (cmd === "update" || cmd === "upgrade") {
    return await runUpdate(repoRoot);
  }

  if (cmd === "doctor") {
    const res = spawnSync(process.execPath, [path.join(repoRoot, "scripts", "check-synapse-setup.mjs"), ...rest], {
      cwd: repoRoot,
      stdio: "inherit",
    });
    return res.status ?? 1;
  }

  // Launch path: check for updates asynchronously (never blocks launch).
  void checkForUpdateNotice({ currentVersion: pkg.version }).then((notice) => {
    if (notice) console.log(`[synapse-local] ${notice}`);
  });

  const skipSetup = argv.includes("--skip-setup");
  const appArgs = argv.filter((a) => a !== "--skip-setup");

  // On very first run after `npm install -g`, guide the user through full local runtime setup automatically.
  if (!skipSetup && !isSetupCompleted()) {
    console.log("[synapse-local] First-time launch detected — preparing local voice, OCR, and AI CLI setup...");
    await runSetup([], repoRoot);
  }

  const res = spawnSync(process.execPath, [path.join(repoRoot, "scripts", "start-synapse-app.mjs"), ...appArgs], {
    cwd: repoRoot,
    stdio: "inherit",
  });
  return res.status ?? 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(fs.realpathSync(process.argv[1])).href) {
  main(process.argv.slice(2))
    .then((code) => process.exit(code))
    .catch((err) => {
      console.error(`[synapse-local] ${err instanceof Error ? err.message : String(err)}`);
      process.exit(1);
    });
}
