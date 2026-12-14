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
 *   synapse-local remove-shortcuts   Remove the app menu, Start Menu and Desktop entries
 *   synapse-local add-shortcuts      Add them again after remove-shortcuts
 *   synapse-local --port <n>         Launch on a specific localhost port
 *   synapse-local --browser          Open in a normal browser tab instead of standalone app window
 *   synapse-local --no-open          Start server without opening a window
 *   synapse-local --version          Print installed version
 */
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { addSynapseToAppMenu, removeSynapseFromAppMenu, restoreTerminalPath } from "../scripts/add-synapse-to-app-menu.mjs";
import { defaultCacheDir, isSetupCompleted, runSetup } from "../scripts/setup-synapse.mjs";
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
    "  synapse-local remove-shortcuts      Remove Synapse Local from your app menu",
    "  synapse-local add-shortcuts         Add it to your app menu again",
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

  if (cmd === "remove-shortcuts") {
    const removed = removeSynapseFromAppMenu();
    console.log(removed.length ? removed.map((entry) => `[synapse-local] removed ${entry}`).join("\n") : "[synapse-local] no app menu entries to remove.");
    console.log("[synapse-local] they stay off; run synapse-local add-shortcuts to add them again.");
    return 0;
  }

  if (cmd === "add-shortcuts") {
    const result = addSynapseToAppMenu({ version: pkg.version, addAgain: true });
    if (result.skipped) console.log(`[synapse-local] not added (${result.skipped}).`);
    return result.skipped ? 1 : 0;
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

  const fromAppMenu = argv.includes("--from-app-menu");
  const skipSetup = argv.includes("--skip-setup");
  const appArgs = argv.filter((a) => a !== "--skip-setup" && a !== "--from-app-menu");

  // A menu launch gets the desktop's thin PATH; add back the folders a terminal launch saved (uv, the AI CLIs).
  if (fromAppMenu) restoreTerminalPath();

  // On very first run after `npm install -g`, guide the user through full local runtime setup automatically.
  // Setup asks questions, so a menu launch (no terminal to answer in) leaves it to `synapse-local setup`.
  if (!skipSetup && !isSetupCompleted()) {
    if (fromAppMenu) console.warn("[synapse-local] setup has not finished; run `synapse-local setup` in a terminal. Starting anyway.");
    else {
      console.log("[synapse-local] First-time launch detected — preparing local voice, OCR, and AI CLI setup...");
      await runSetup([], repoRoot);
    }
  }

  addSynapseToAppMenu({ version: pkg.version, fromAppMenu });

  // A menu launch has no terminal, so the app's output goes to a log file the user can read.
  let stdio = "inherit";
  if (fromAppMenu) {
    stdio = ["ignore", ...Array(2).fill(openPrivateLog(path.join(defaultCacheDir(), "app.log")))];
  }
  return await runUntilExit(process.execPath, [path.join(repoRoot, "scripts", "start-synapse-app.mjs"), ...appArgs], { cwd: repoRoot, stdio });
}

/**
 * Opens the menu launch's log for appending (a second launch may only hand over to a copy still writing there),
 * readable only by this user: it holds paths, document names and errors. An older log made with looser rights is
 * tightened too.
 */
export function openPrivateLog(logFile) {
  fs.mkdirSync(path.dirname(logFile), { recursive: true, mode: 0o700 });
  const fd = fs.openSync(logFile, "a", 0o600);
  if (process.platform !== "win32") fs.fchmodSync(fd, 0o600);
  return fd;
}

/**
 * Runs the app as a child without blocking this process, so the update check above can still print.
 * A stop signal sent to this launcher only (a menu launch, `kill`) is passed on so the app shuts its
 * server and helpers down. Ctrl+C already reaches the child from the terminal, so it is only waited out.
 */
export function runUntilExit(file, args, options) {
  return new Promise((resolve, reject) => {
    const child = spawn(file, args, options);
    const forward = (signal) => child.kill(signal);
    const waitOut = () => {};
    process.on("SIGTERM", forward);
    process.on("SIGHUP", forward);
    process.on("SIGINT", waitOut);
    const stopForwarding = () => {
      process.off("SIGTERM", forward);
      process.off("SIGHUP", forward);
      process.off("SIGINT", waitOut);
    };
    child.once("error", (error) => {
      stopForwarding();
      reject(error);
    });
    child.once("exit", (code, signal) => {
      stopForwarding();
      // Killed by a signal (OOM, SIGKILL): fail the way a shell does, 128 + the signal number, never 0.
      resolve(code ?? 128 + (os.constants.signals[signal] ?? 0));
    });
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(fs.realpathSync(process.argv[1])).href) {
  main(process.argv.slice(2))
    .then((code) => process.exit(code))
    .catch((err) => {
      console.error(`[synapse-local] ${err instanceof Error ? err.message : String(err)}`);
      process.exit(1);
    });
}
