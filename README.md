# Synapse Local

> **Public Beta (`v0.1.0-beta.2`)** — This is our public beta. Core voice lessons, Plan Mode trails, local TTS/STT/OCR, and one-command setup work today, and we're actively polishing cross-OS edge cases and streaming speed. Issues and feedback are very welcome!

**A free, open-source, local-first AI voice tutor and interactive study workspace.**

Website: **[heisck.github.io/synapse-local](https://heisck.github.io/synapse-local/)**

Synapse Local turns your PDFs, PowerPoint decks (`.pptx`), and slide images into live voice lessons, visual diagrams, animated walkthroughs, and Duolingo-style study trails with interactive practice drills and exams — all running locally on your machine using **your own unmodified AI CLI** (Gemini CLI, Claude Code, Codex, or Antigravity).

- **100% local-first:** Your documents, voice audio (TTS & STT), OCR, progress, and cached lessons never leave your machine to a Synapse server.
- **Zero API keys or hosted relay:** Uses the official AI CLI you already sign into on your machine — including **Gemini CLI's free personal Google login** if you don't have a paid subscription.
- **One-command setup & updates:** Automatically installs the local Python runtime (`uv`), Pocket TTS, Kokoro-82M, Parakeet STT, local OCR models, and walks you through installing an official AI CLI.

<p align="center">
  <img src="docs/screenshots/voice-mode-light.png" alt="Synapse Local Voice Mode (Light)" width="49%" />
  <img src="docs/screenshots/voice-mode-dark.png" alt="Synapse Local Voice Mode (Dark)" width="49%" />
</p>

<p align="center">
  <img src="docs/screenshots/plan-trail.png" alt="Plan Mode winding learning trail" width="49%" />
  <img src="docs/screenshots/plan-lesson.png" alt="Full-viewport visual lesson canvas with bottom reading strip" width="49%" />
</p>

<p align="center">
  <img src="docs/screenshots/plan-quiz.png" alt="Adaptive interactive practice quiz" width="75%" />
</p>

---

## Quick Start (One Command)

### Option 1 — Install via `npm` (macOS, Linux, Windows)

Requires [Node.js 20.9+](https://nodejs.org/).

```bash
# Install the public beta from npm
npm install -g synapse-local@beta

# Or install directly from GitHub
npm install -g github:heisck/synapse-local
```

Then start Synapse Local from any terminal:

```bash
synapse-local
```

On the very first launch, `synapse-local` automatically runs full local setup:
1. Installs [`uv`](https://docs.astral.sh/uv/) if missing (macOS, Linux, Windows).
2. Downloads the local OCR & layout ONNX models (`~39 MB`) into `~/.cache/synapse-local/ocr-models/`.
3. Pre-warms the local speech & document runtimes (**Pocket TTS**, **Kokoro-82M**, **Parakeet STT**, **PyPDFium2**, **ONNX Runtime**).
4. Checks for an installed AI CLI — if none is found, asks whether you want to install **Gemini CLI** *(recommended if you don't have a paid subscription — free Google login)*, **OpenAI Codex CLI**, or **Claude Code**.
5. Adds **Synapse Local** to your app menu (Linux app menu, macOS `~/Applications`, Windows Start Menu and Desktop) for your user, so next time you can open it like any other app. Closing its window stops the local server. Set `SYNAPSE_NO_APP_MENU=1` to skip this, or run `synapse-local remove-shortcuts` to remove the entries (they stay off until `synapse-local add-shortcuts`).
6. Launches the app in a clean standalone desktop-style GUI window.

### Option 2 — One-Line Shell Installer (macOS, Linux, Windows)

Creates desktop / Start Menu shortcuts and adds `synapse-local` to your PATH automatically:

**macOS & Linux:**
```bash
curl -fsSL https://raw.githubusercontent.com/heisck/synapse-local/main/install.sh | bash
```

**Windows (PowerShell):**
```powershell
irm https://raw.githubusercontent.com/heisck/synapse-local/main/install.ps1 | iex
```

### Option 3 — Native Desktop App (`.AppImage`, `.deb`, `.dmg`, `.exe`)

Download the standalone desktop binary for your OS from [GitHub Releases](https://github.com/heisck/synapse-local/releases):

| Platform | Installer |
| --- | --- |
| **Linux** | `Synapse-Local-<version>-x86_64.AppImage` or `.deb` |
| **macOS** | `Synapse-Local-<version>-arm64.dmg` / `x64.dmg` |
| **Windows** | `Synapse-Local-Setup-<version>-x64.exe` |

### Option 4 — Don't have `npm` or `git`? Tell your AI assistant to install it

Paste this into Claude Code, Codex, Gemini CLI, Antigravity, or Cursor:

> Install Synapse Local from `https://github.com/heisck/synapse-local` on my machine. Check that Node.js 20.9+ and git are installed (install them if missing), run the installer for my OS (`install.sh` on macOS/Linux or `install.ps1` on Windows), run `synapse-local setup` to pre-download the local TTS/STT/OCR models and set up an AI CLI (default to Gemini CLI if I don't have one), verify with `synapse-local doctor`, and tell me how to sign in and launch `synapse-local`.

---

## Updating Synapse Local

Synapse Local checks for new versions in the background (cached 24h) and lets you update in one command:

```bash
synapse-local update
```

Or via npm:

```bash
npm install -g synapse-local@beta
# or from GitHub:
npm install -g github:heisck/synapse-local
```

---

## CLI Commands & Keyboard Shortcuts

### CLI Reference

| Command | What it does |
| --- | --- |
| `synapse-local` | Launches Synapse Local in a standalone GUI window (runs first-time setup automatically) |
| `synapse-local setup` | Runs full runtime setup (`--yes`, `--cli gemini\|codex\|claude\|skip`, `--skip-models`) |
| `synapse-local update` | Updates Synapse Local to the latest version and rebuilds cleanly |
| `synapse-local remove-shortcuts` | Removes the app menu, Start Menu and Desktop entries, and keeps them off |
| `synapse-local add-shortcuts` | Adds the app menu entries again |
| `synapse-local doctor` | Checks Node.js, packages, `uv`, installed AI CLIs, writable storage, and free ports |
| `synapse-local --port 3100` | Runs on a specific localhost port |
| `synapse-local --browser` | Opens in a regular browser tab instead of standalone app window |
| `synapse-local --no-open` | Starts the local server without opening a window |

### Plan Mode Keyboard Shortcuts

| Key | Action |
| --- | --- |
| `→` / `←` | Next / Previous slide, animation scene, or quiz question |
| `Space` | Toggle inline voice question (morphs `< \| >` into the live voice waveform pill) |
| `Enter` | Send recorded voice question (or submit numeric-fill answer) |
| `Esc` | Cancel voice recording (or return to trail) |
| `↑` / `↓` | Switch between the full-screen AI Answer canvas and your active lesson |

---

## What Synapse Local Includes

### 1. Live Voice Mode
- **Hands-free conversation** powered by local **Silero VAD** (in-browser WebAssembly/ONNX) with barge-in support — interrupt the tutor naturally at any time.
- **Local TTS & STT** via a lightweight Python sidecar managed automatically by `uv`:
  - **Pocket TTS** (fast streaming CPU speech, ~0.45s first audio) and **Kokoro-82M** (28 voices).
  - **NVIDIA Parakeet TDT 0.6B v2** (via `onnx-asr`) for fast local speech recognition.
- **Talk-while-building spatial canvas:** The tutor speaks immediately while drawing diagrams, charts, tables, syntax-highlighted code, KaTeX equations, live interactive HTML/SVG/JS widgets, and curated images/videos on a non-scrolling fitted viewport grid — with live browser measurement (`inspect_scene`) so the model sees and fixes any overflow or clipping itself.

### 2. Plan Mode (Adaptive Course Trail)
- Upload any **PDF**, **PowerPoint (`.pptx`)**, or **image** deck and Plan Mode maps every examinable slide in chronological order into a winding scenic learning trail (lessons, worked illustrations, practice drills, end-of-section exams, and final course recap + mastery exam).
- **Zero-AI replay:** Every completed lesson and practice drill is saved permanently under `~/.local/share/synapse-local/plans/` for instant offline replay.
- **Inline voice questions mid-lesson:** Tap the mascot head (or press `Space`) to ask a spoken question right inside the bottom pill; the model answers directly on the full-screen interactive canvas with diagrams + bottom explanation strip, and a top-right **Switch** button (`↑`/`↓`) flips seamlessly back to your exact lesson step.
- **Varied, grounded interactive practice:**
  - Mixes MCQs (balanced option length, deterministic shuffle), True/False, multi-step Numeric Fill (with anti-leak format examples), Matching, Ordering, Classify, Spot-the-Error, Table-Fill, full-viewport split-screen visual questions, and uncapped custom interactive widgets.
  - Wrong answers flip the card in place with Your Answer vs Correct Answer + Explanation, plus a back/forward arrow to flip back and re-read the question.
  - Per-level **Regenerate** button refreshes a single quiz without wiping the trail.

### 3. Local Document & OCR Engine
- Fast local PDF rendering (`pypdfium2`), safe `.pptx` parsing, and memory-bounded local **PP-OCRv6 + layout labelling** (`onnxruntime`) so scanned slides and diagrams are indexed locally without uploading files to third-party OCR APIs.

---

## Supported AI CLIs & Provider Terms

Synapse Local runs your **own, unmodified official CLI binary**, signed in by you on your own machine:

| Provider | Official CLI package | Sign-in command | Notes |
| --- | --- | --- | --- |
| **Gemini CLI** | `@google/gemini-cli` | `gemini` | Free personal Google login tier available (recommended if you don't have a paid subscription) |
| **OpenAI Codex** | `@openai/codex` | `codex` | Uses your ChatGPT / OpenAI account |
| **Claude Code** | `@anthropic-ai/claude-code` | `claude` | Uses your Claude subscription |
| **Antigravity** | `agy` | `agy` | Local Antigravity CLI |

> **Privacy & Terms Guarantee:** Synapse Local never reads, copies, stores, or forwards CLI login files or tokens (`~/.claude`, `~/.codex/auth.json`, `~/.gemini`, or OS keychains), never builds a custom sign-in, and never runs a hosted relay.

---

## Project Status — What Works & What's Left

### Ready today
- Full Voice Mode with local Pocket TTS / Kokoro-82M, Parakeet STT, Silero VAD barge-in, talk-while-building spatial canvas, and live `inspect_scene` self-repair.
- Local PDF, PPTX, and image workstations with local PP-OCRv6 + layout indexing.
- Full Plan Mode: winding scenic trail, live browser-measured lessons, inline mascot voice asking with full-screen Answer/Lesson switching, grounded interactive quizzes (10 activity types + split-screen visuals), offline Lottie celebrations, and keyboard navigation.
- Cross-platform CLI (`synapse-local`), one-command `setup` / `update` / `doctor`, standalone app-window launch, Electron Desktop packaging, and GitHub Actions CI/Release workflows.
- 1,540+ automated unit & component tests passing cleanly.

### Known gaps / roadmap
- **Live OS field checks:** `install.ps1` has been audited for Windows compatibility (including fixing Unix-only `resource` imports in Python helpers), and CI runs on Windows + macOS + Linux, but live end-to-end audio/mic tests on native macOS and Windows PowerShell 5.1 still welcome community feedback.
- **Gemini CLI live eval:** The Gemini CLI streaming/tool adapter is unit-tested; a full live spoken lesson benchmark is pending live account runs.
- **Kokoro streaming latency:** First-audio latency on Kokoro-82M is ~1.2 s compared to ~0.45 s on Pocket TTS; intra-phrase streaming parity for Kokoro is planned.
- **Desktop code signing:** Linux `.AppImage`/`.deb`, macOS `.dmg`, and Windows `.exe` installers built by GitHub Releases are currently unsigned (macOS users may need Right-Click → Open on first run; Windows users may see a SmartScreen prompt).
- **Voice helper port:** The local voice helper currently binds to `127.0.0.1:18230` (one running instance at a time).

---

## FAQ

### What is Synapse Local?
Synapse Local is a free, open-source (AGPL-3.0) AI voice tutor that runs on your own computer. You give it a PDF, a PowerPoint deck or slide images, and it teaches the material out loud while drawing diagrams, equations and code, then builds a study trail of lessons, practice drills and exams.

### Is Synapse Local free?
Yes. Synapse Local itself is free and open source under the AGPL-3.0. The lessons are written by an AI CLI you already use, so that CLI's own plan and limits apply. Gemini CLI has a free personal Google login tier.

### Do I need an API key?
No. Synapse Local drives the official Gemini CLI, Claude Code, Codex or Antigravity CLI that you sign into yourself. It never reads, stores or forwards their login tokens.

### What stays on my computer?
Speech (text-to-speech and speech-to-text), OCR, document parsing, your progress and saved lessons all run and stay on your machine, and there is no Synapse server. The text of what you study is sent to your AI provider through your own CLI, the same as when you use that CLI directly. Finished lessons replay offline without any AI calls.

### Can I build a product on Synapse Local?
Yes, if your product is open source too. The AGPL-3.0 requires anyone who ships Synapse Local, or runs a changed copy as a service, to share their full source code under the same licence with their users. Closed, paid platforms built on it are not allowed without a separate licence from the author.

### Which operating systems does it support?
macOS, Linux and Windows. Install it with `npm install -g synapse-local@beta`, the one-line installer, or a desktop installer from [GitHub Releases](https://github.com/heisck/synapse-local/releases).

### How is it different from NotebookLM or a chatbot?
Synapse Local runs on your machine with your own AI CLI, speaks and draws at the same time in a live two-way voice conversation you can interrupt, and turns a whole slide deck into a step-by-step trail with graded practice.

---

## Development

```bash
git clone https://github.com/heisck/synapse-local.git
cd synapse-local
npm install
npm run dev          # Starts Next.js + local voice helper together
```

Run the full verification suite:

```bash
npm test             # Unit & component tests (Vitest)
npm run typecheck    # TypeScript check
npm run lint         # ESLint
npm run check:docs   # Documentation integrity check
npm run test:browser # Real-browser Playwright component tests
npm run desktop:build # Build native Electron desktop installer for your OS
```

Architecture & phase history live in [docs/BUILD.md](docs/BUILD.md) and [docs/TESTING.md](docs/TESTING.md).

## License

Copyright (C) 2026 heisck. Licensed under the [GNU AGPL-3.0](LICENSE). You can use, study, change and share Synapse Local for free. If you build a product or a hosted service on it, paid or not, you must publish that product's full source code under the same licence, including to the people who use it over a network. For a different licence, open an issue.

Versions up to and including `0.1.0-beta.1` were released under MIT and keep that licence.
