#!/usr/bin/env node
/**
 * Full-runtime local setup for Synapse Local (`synapse-local setup`):
 * 1. Ensures `uv` is installed (auto-installs on Linux, macOS, and Windows).
 * 2. Downloads the local OCR & layout ONNX models into `~/.cache/synapse-local/ocr-models/`.
 * 3. Pre-warms Python + Pocket TTS, Kokoro-82M, Parakeet STT, and the PDF/PPTX/OCR helper.
 * 4. If no AI provider CLI is installed, asks the user whether to install Gemini CLI (recommended
 *    if you don't have a paid subscription), Codex, or Claude Code, and installs the unmodified
 *    official package. Never touches or wraps sign-in credentials.
 * 5. Builds the Next.js app if needed so `synapse-local` opens immediately.
 */
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import readline from "node:readline/promises";
import { fileURLToPath, pathToFileURL } from "node:url";
import { findOnPath } from "./check-synapse-setup.mjs";
import { runNpm } from "./run-npm.mjs";
import { findPackageDir } from "./find-package-dir.mjs";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const log = (msg) => console.log(`[setup] ${msg}`);

export const MODELS_RELEASE_BASE =
  process.env.SYNAPSE_MODELS_BASE_URL?.trim() ||
  "https://github.com/heisck/synapse-local/releases/download/models-v1";

export const OCR_MODEL_FILES = [
  { asset: "labeller-plusl-w8-model.onnx", relPath: path.join("labeller-plusl-w8", "model.onnx") },
  { asset: "reader-ppocrv6-tiny-det.onnx", relPath: path.join("reader-ppocrv6-tiny", "det.onnx") },
  { asset: "reader-ppocrv6-tiny-rec.onnx", relPath: path.join("reader-ppocrv6-tiny", "rec.onnx") },
  { asset: "reader-ppocrv6-tiny-dict.txt", relPath: path.join("reader-ppocrv6-tiny", "dict.txt") },
];

export const PROVIDER_CLI_CHOICES = [
  {
    key: "gemini",
    label: "Gemini CLI (Recommended if you don't have a paid subscription — free Google login)",
    pkg: "@google/gemini-cli",
    bin: "gemini",
  },
  {
    key: "codex",
    label: "OpenAI Codex CLI (requires a ChatGPT / OpenAI account)",
    pkg: "@openai/codex",
    bin: "codex",
  },
  {
    key: "claude",
    label: "Claude Code (requires a Claude subscription)",
    pkg: "@anthropic-ai/claude-code",
    bin: "claude",
  },
  {
    key: "skip",
    label: "Skip for now (I will install a provider CLI later)",
    pkg: null,
    bin: null,
  },
];

const ALL_PROVIDER_BINS = ["claude", "codex", "agy", "gemini"];

export function defaultCacheDir() {
  const base = process.env.XDG_CACHE_HOME?.trim() || path.join(os.homedir(), ".cache");
  return path.join(base, "synapse-local");
}

export function defaultOcrModelsDir() {
  return process.env.SYNAPSE_OCR_MODELS_DIR?.trim() || path.join(defaultCacheDir(), "ocr-models");
}

export function setupMarkerPath() {
  const cfg = process.env.XDG_CONFIG_HOME?.trim() || path.join(os.homedir(), ".config");
  return path.join(cfg, "synapse-local", "setup-complete.json");
}

export function isSetupCompleted() {
  return fs.existsSync(setupMarkerPath());
}

/** Parses setup CLI flags: `--yes`/`-y`, `--cli <gemini|codex|claude|skip>`, `--skip-models`, `--skip-build`. */
export function parseSetupArgs(argv) {
  const opts = { yes: false, cli: undefined, skipModels: false, skipBuild: false };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--yes" || arg === "-y") opts.yes = true;
    else if (arg === "--skip-models") opts.skipModels = true;
    else if (arg === "--skip-build") opts.skipBuild = true;
    else if (arg === "--cli" && argv[i + 1]) {
      const val = argv[++i].toLowerCase();
      if (!PROVIDER_CLI_CHOICES.some((c) => c.key === val)) {
        throw new Error(`Unknown --cli value "${val}". Choose one of: gemini, codex, claude, skip.`);
      }
      opts.cli = val;
    } else {
      throw new Error(`Unknown setup option "${arg}". Supported: --yes, --cli <gemini|codex|claude|skip>, --skip-models, --skip-build.`);
    }
  }
  return opts;
}

/** Checks common user bin directories where `uv` installs itself so a fresh install is visible right away. */
export function findUvBinary(platform = process.platform) {
  const onPath = findOnPath("uv", { platform });
  if (onPath) return onPath;
  const home = os.homedir();
  const exe = platform === "win32" ? "uv.exe" : "uv";
  const candidates =
    platform === "win32"
      ? [
          path.join(home, ".local", "bin", exe),
          path.join(home, ".cargo", "bin", exe),
          path.join(process.env.LOCALAPPDATA || path.join(home, "AppData", "Local"), "uv", exe),
        ]
      : [path.join(home, ".local", "bin", exe), path.join(home, ".cargo", "bin", exe), "/opt/homebrew/bin/uv"];
  for (const cand of candidates) {
    if (fs.existsSync(cand)) return cand;
  }
  return null;
}

/** Ensures `uv` is available on the machine, installing it automatically if missing. */
export function ensureUv(platform = process.platform) {
  let uvPath = findUvBinary(platform);
  if (uvPath) {
    prependDirToPath(path.dirname(uvPath));
    log(`uv ready (${uvPath})`);
    return uvPath;
  }

  log("installing uv (fast Python & local AI runtime manager)...");
  const result =
    platform === "win32"
      ? spawnSync(
          "powershell",
          ["-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", "irm https://astral.sh/uv/install.ps1 | iex"],
          { stdio: "inherit" },
        )
      : spawnSync("sh", ["-c", "curl -LsSf https://astral.sh/uv/install.sh | sh"], { stdio: "inherit" });

  if (result.status !== 0) {
    log("could not auto-install uv; install it manually from https://docs.astral.sh/uv/ and re-run `synapse-local setup`.");
    return null;
  }

  uvPath = findUvBinary(platform);
  if (uvPath) {
    prependDirToPath(path.dirname(uvPath));
    log(`uv installed (${uvPath})`);
  }
  return uvPath;
}

function prependDirToPath(dir) {
  const sep = process.platform === "win32" ? ";" : ":";
  const parts = (process.env.PATH ?? "").split(sep);
  if (!parts.includes(dir)) {
    process.env.PATH = `${dir}${sep}${process.env.PATH ?? ""}`;
  }
}

export function hasOcrModelsAt(dir) {
  return OCR_MODEL_FILES.every((f) => fs.existsSync(path.join(dir, f.relPath)));
}

export function findExistingOcrModels(root = repoRoot) {
  const candidates = [
    process.env.SYNAPSE_OCR_MODELS_DIR?.trim(),
    path.join(root, "doc-helper", "models"),
    defaultOcrModelsDir(),
    path.resolve(root, "..", "synapse", "public", "helpers"),
  ].filter(Boolean);
  return candidates.find((dir) => hasOcrModelsAt(dir)) ?? null;
}

/** Downloads the 4 lightweight local OCR/layout ONNX files if not already present. */
export async function ensureOcrModels({ baseUrl = MODELS_RELEASE_BASE, targetDir = defaultOcrModelsDir(), fetchImpl = fetch } = {}) {
  const existing = findExistingOcrModels();
  if (existing) {
    log(`local OCR/layout models ready (${existing})`);
    return existing;
  }

  log(`downloading local OCR & layout models (~39 MB) to ${targetDir}...`);
  for (const item of OCR_MODEL_FILES) {
    const dest = path.join(targetDir, item.relPath);
    if (fs.existsSync(dest) && fs.statSync(dest).size > 0) continue;
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    const url = `${baseUrl.replace(/\/+$/, "")}/${item.asset}`;
    const res = await fetchImpl(url);
    if (!res.ok) {
      throw new Error(`Failed to download ${item.asset} (${res.status} ${res.statusText}) from ${url}`);
    }
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length === 0) throw new Error(`Downloaded empty model file: ${item.asset}`);
    const tmp = `${dest}.tmp`;
    fs.writeFileSync(tmp, buf);
    fs.renameSync(tmp, dest);
    log(`  downloaded ${item.asset} (${(buf.length / (1024 * 1024)).toFixed(1)} MB)`);
  }
  log("local OCR/layout models ready.");
  return targetDir;
}

/** Pre-downloads Python, Pocket TTS, Kokoro-82M, Parakeet STT, and document/OCR dependencies via `uv`. */
export function prefetchLocalModels(uvPath, root = repoRoot) {
  if (!uvPath) return false;
  log("warming up local voice runtime (Pocket TTS, Kokoro-82M, Parakeet STT)... this runs once.");
  const voice = spawnSync(uvPath, ["run", path.join(root, "voice-helper", "voice-helper.py"), "--prefetch"], {
    cwd: root,
    stdio: "inherit",
  });
  if (voice.status !== 0) {
    log("voice model prefetch hit an issue (it will retry automatically on first launch).");
  }

  log("warming up local document & OCR runtime (PyPDFium2, ONNX Runtime)...");
  const doc = spawnSync(uvPath, ["run", path.join(root, "doc-helper", "doc_helper.py"), "--prefetch"], {
    cwd: root,
    stdio: "inherit",
  });
  if (doc.status !== 0) {
    log("document helper prefetch hit an issue (it will retry automatically when you open a document).");
  }
  return voice.status === 0 && doc.status === 0;
}

/** Interactively lets the user install an official, unmodified AI provider CLI if none is present. */
export async function ensureProviderCli({ yes = false, cli = undefined, platform = process.platform, interactive = Boolean(process.stdin.isTTY) } = {}) {
  const installed = ALL_PROVIDER_BINS.filter((cmd) => Boolean(findOnPath(cmd, { platform })));
  if (installed.length > 0 && !cli) {
    log(`provider CLI already installed: ${installed.join(", ")}`);
    return installed;
  }

  let chosenKey = cli;
  if (!chosenKey) {
    if (yes) {
      chosenKey = "gemini";
      log("no AI provider CLI found — installing Gemini CLI (free Google login), as --yes asked.");
    } else if (!interactive) {
      // E.g. `curl … | bash`: nobody can answer, and installing a global package unasked is not ours to decide.
      chosenKey = "skip";
      log("no AI provider CLI found, and there is no terminal to ask in.");
    } else {
      console.log("\nSynapse Local uses your own unmodified AI CLI (never touches or stores your login).");
      console.log("Choose which AI CLI to install now:\n");
      PROVIDER_CLI_CHOICES.forEach((choice, idx) => {
        console.log(`  ${idx + 1}) ${choice.label}`);
      });
      console.log("");
      const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
      try {
        const answer = (await rl.question("Select [1-4] (default 1 - Gemini CLI): ")).trim();
        const idx = answer === "" ? 0 : Number.parseInt(answer, 10) - 1;
        const picked = PROVIDER_CLI_CHOICES[idx] ?? PROVIDER_CLI_CHOICES.find((c) => c.key === answer.toLowerCase());
        chosenKey = picked ? picked.key : "gemini";
      } finally {
        rl.close();
      }
    }
  }

  const chosen = PROVIDER_CLI_CHOICES.find((c) => c.key === chosenKey);
  if (!chosen || !chosen.pkg) {
    log("skipped provider CLI install. Install Gemini CLI (`npm i -g @google/gemini-cli`), Codex (`npm i -g @openai/codex`), or Claude Code (`npm i -g @anthropic-ai/claude-code`) before starting a lesson.");
    return installed;
  }

  log(`installing official ${chosen.pkg}...`);
  const res = runNpm(["install", "-g", chosen.pkg], { stdio: "inherit" }, platform);
  if (res.status !== 0) {
    log(`could not install ${chosen.pkg} automatically. Run: npm install -g ${chosen.pkg}`);
    return installed;
  }
  log(`installed ${chosen.pkg}. Sign in yourself anytime by running: ${chosen.bin}`);
  return [...installed, chosen.bin];
}

export async function runSetup(argv = [], root = repoRoot) {
  const opts = parseSetupArgs(argv);
  const pkg = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf-8"));
  console.log(`\nSynapse Local v${pkg.version} — full local setup\n`);

  // 1. Copy VAD wasm/onnx assets into public/vad.
  spawnSync(process.execPath, [path.join(root, "scripts", "copy-vad-assets.mjs")], { cwd: root, stdio: "inherit" });

  // 2. Ensure uv runtime.
  const uvPath = ensureUv();

  // 3. Ensure OCR models & warm up local TTS/STT/OCR models.
  if (!opts.skipModels) {
    try {
      await ensureOcrModels();
    } catch (err) {
      log(`OCR model download skipped (${err instanceof Error ? err.message : String(err)}). Digital PDFs/PPTX still work; re-run \`synapse-local setup\` when online.`);
    }
    prefetchLocalModels(uvPath, root);
  }

  // 4. Offer official AI provider CLI setup (Gemini CLI with --yes; nothing unasked when there is no terminal).
  await ensureProviderCli({ yes: opts.yes, cli: opts.cli });

  // 5. Build Next.js production bundle if not fresh.
  if (!opts.skipBuild) {
    const nextDir = findPackageDir("next", root);
    const nextBin = nextDir && path.join(nextDir, "dist", "bin", "next");
    if (nextBin && fs.existsSync(nextBin) && !fs.existsSync(path.join(root, ".next", "BUILD_ID"))) {
      log("building Synapse Local GUI...");
      const build = spawnSync(process.execPath, [nextBin, "build"], { cwd: root, stdio: "inherit" });
      if (build.status !== 0) {
        throw new Error("Next.js build failed during setup.");
      }
    }
  }

  // Record completion marker so subsequent `synapse-local` launches open immediately.
  const marker = setupMarkerPath();
  fs.mkdirSync(path.dirname(marker), { recursive: true });
  fs.writeFileSync(
    marker,
    JSON.stringify({ version: pkg.version, completedAt: new Date().toISOString() }, null, 2),
    "utf-8",
  );

  console.log("\n[setup] All set! Run `synapse-local` anytime to launch.\n");
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  runSetup(process.argv.slice(2))
    .then((code) => process.exit(code))
    .catch((err) => {
      console.error(`[setup] ${err instanceof Error ? err.message : String(err)}`);
      process.exit(1);
    });
}
