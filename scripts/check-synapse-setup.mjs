#!/usr/bin/env node
/**
 * `npm run doctor`: says in plain words what Synapse needs and what is missing. It only looks for programs on
 * PATH and at folders; it never runs a provider CLI or reads its sign-in files. Exits 1 only when something the
 * app cannot start without is missing.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { findFreePort } from "./dev-with-voice-helper.mjs";
import { findPackageDir } from "./find-package-dir.mjs";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const MIN_NODE = [20, 9, 0];
const PROVIDER_CLIS = [
  ["Claude Code", "claude"],
  ["Codex", "codex"],
  ["Antigravity", "agy"],
  ["Gemini CLI", "gemini"],
];

/** True when `version` ("v22.1.0" or "22.1.0") is at least `min`. */
export function nodeIsNewEnough(version, min = MIN_NODE) {
  const parts = version.replace(/^v/, "").split(".").map((n) => Number.parseInt(n, 10) || 0);
  for (let i = 0; i < min.length; i++) {
    if ((parts[i] ?? 0) !== min[i]) return (parts[i] ?? 0) > min[i];
  }
  return true;
}

/** The full path of `command` on PATH, or null. On Windows it tries each PATHEXT ending, as the shell does. */
export function findOnPath(command, { pathValue = process.env.PATH ?? "", platform = process.platform, pathExt = process.env.PATHEXT } = {}) {
  const separator = platform === "win32" ? ";" : ":";
  const endings = platform === "win32" ? ["", ...(pathExt ?? ".COM;.EXE;.BAT;.CMD").split(";").filter(Boolean)] : [""];
  for (const dir of pathValue.split(separator).filter(Boolean)) {
    for (const ending of endings) {
      const candidate = path.join(dir, command + ending);
      try {
        const stat = fs.statSync(candidate);
        if (!stat.isFile()) continue;
        if (platform !== "win32") fs.accessSync(candidate, fs.constants.X_OK);
        return candidate;
      } catch {
        // Not here, or not runnable; keep looking.
      }
    }
  }
  return null;
}

/** True when `dir`, or the nearest folder above it that exists, can be written to. */
export function canWriteUnder(dir) {
  for (let current = path.resolve(dir); ; current = path.dirname(current)) {
    if (fs.existsSync(current)) {
      try {
        fs.accessSync(current, fs.constants.W_OK);
        return true;
      } catch {
        return false;
      }
    }
    if (path.dirname(current) === current) return false;
  }
}

/**
 * Every check as { name, ok, required, detail }. `deps` lets tests replace what is looked at.
 */
export async function runSetupChecks(deps = {}) {
  const {
    nodeVersion = process.version,
    find = (command) => findOnPath(command),
    root = repoRoot,
    storeDir = process.env.SYNAPSE_WORKSTATIONS_PATH?.trim() ? path.dirname(process.env.SYNAPSE_WORKSTATIONS_PATH.trim()) : path.join(os.homedir(), ".config", "synapse-local"),
    freePort = () => findFreePort(),
  } = deps;
  const checks = [];
  const add = (name, ok, required, detail) => checks.push({ name, ok, required, detail });

  add("Node.js", nodeIsNewEnough(nodeVersion), true,
    nodeIsNewEnough(nodeVersion) ? `${nodeVersion}` : `${nodeVersion} is too old; install Node.js ${MIN_NODE.join(".")} or newer from https://nodejs.org`);
  const installed = findPackageDir("next", root) !== null;
  add("App packages", installed, true, installed ? "installed" : "missing; run npm ci in this folder");
  const uv = find("uv");
  add("uv (speech and reading documents)", Boolean(uv), false,
    uv ? uv : "missing, so speech and document reading are off; install it from https://docs.astral.sh/uv/");
  const found = PROVIDER_CLIS.filter(([, command]) => find(command)).map(([name]) => name);
  add("A provider CLI", found.length > 0, true,
    found.length ? found.join(", ") : "none found; install Claude Code, Codex, Antigravity or Gemini CLI and sign in to it yourself");
  const writable = canWriteUnder(storeDir);
  add("Workstation folder", writable, true, writable ? storeDir : `${storeDir} cannot be written; check its permissions`);
  try {
    add("A free port", true, true, String(await freePort()));
  } catch (error) {
    add("A free port", false, true, `${error.message}; close another app using ports 3000-3049 or pass --port to npm run app`);
  }
  return checks;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const checks = await runSetupChecks();
  for (const check of checks) {
    const mark = check.ok ? "ok  " : check.required ? "MISSING" : "warn";
    console.log(`${mark.padEnd(8)}${check.name}: ${check.detail}`);
  }
  const blocking = checks.filter((check) => check.required && !check.ok);
  console.log(blocking.length ? `\n${blocking.length} thing(s) to fix before Synapse can start.` : "\nReady: run npm run app.");
  process.exit(blocking.length ? 1 : 0);
}
