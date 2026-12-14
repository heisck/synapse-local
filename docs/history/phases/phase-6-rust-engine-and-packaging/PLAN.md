# phase-6-rust-engine-and-packaging: plan

**Goal:** Measure the app's own hot paths against the layer 5 targets, move a path to Rust only if it misses its target and the time is spent in our code, then make Synapse installable and startable with one command on Linux, macOS and Windows.

**Vision:** [layer 5](../../build_layers/layer-5-tech-stack-and-summary.md)

## Decisions

1. **Measure before moving anything.** Each layer 5 target gets a measured number from a script anyone can re-run. Rust is added only for a path that misses its target where the time is spent in our own code. Time spent waiting on a model, a CLI booting, Pocket/Kokoro or OCR does not count, because rewriting our side cannot shorten it.
2. **Phase 5 leftovers are finished here as chunk 1**, so the review covers them. They are:
   - the Gemini CLI reply adapter;
   - the float-noise check;
   - the quiz layout check;
   - re-creating the MCP folder when something removes it;
   - Kokoro's own thread count;
   - the rule to give the exact definition once.
3. **Gemini CLI is driven like the others: the user's own CLI, signed in by the user.** Settings live in a private per-session folder:
   - `.gemini/settings.json` holds our MCP server with `trust: true` and a read-only `tools.core` allowlist.
   - The flags are `--extensions none --allowed-mcp-server-names synapse_workspace`.
   - `GEMINI_CLI_TRUST_WORKSPACE=true` trusts only that folder for the run.

   We never read `~/.gemini`. Its first live run needs the owner to install the CLI and sign in.
4. **Kokoro gets its own `--kokoro-threads`, default 4** (Pocket stays at 2). Measured 2026-12-10 on 12 cores with load 4–5, the helper's first 100 ms of Kokoro audio had a median of 1.18 s and 1.33 s on 4 threads, against 1.35 s and 1.53 s on 2. The fp32 model was no faster than the int8 one (7 words on 4 threads: 1.31 s against 1.45 s; 18 words on 2 threads: 5.04 s against 3.51 s).
   - Pocket under the same load: 0.45 s.
   - Kokoro renders a whole phrase before any sound, and even 2 words cost about 0.8 s. Matching Pocket would take a model that streams inside a phrase; no setting can do it.
5. **Ship as a local web app opened in the user's own browser, not a desktop shell.** Three reasons:
   - The microphone already needs Chrome, Edge or Firefox; Linux webviews (WebKitGTK, which Tauri uses) do not reliably support `getUserMedia`.
   - Electron would add about 150 MB to wrap a page the browser already shows.
   - The CLIs and the Python helpers run as the user anyway.
6. **One command starts everything: `npm run app`.**
   - It builds once (and again when the source is newer than the build).
   - It then runs `next start` on the first free port from 3000, with the voice helper beside it, using the same `runTogether` as `npm run dev`.
   - It opens the browser.
7. **`npm run doctor` says what is missing, in plain words.** It checks Node ≥ 20.9, uv, which provider CLIs are on PATH, a free port, and that the folder is writable. It never reads provider login files.
8. **Installers are thin scripts over a downloaded or cloned folder:** `install.sh` for Linux and macOS, `install.ps1` for Windows. Each one:
   - checks Node and uv, and points to their official installers rather than piping them unseen;
   - runs `npm ci` and `npm run build`;
   - adds a launcher: a `.desktop` entry on Linux, a `.command` file on macOS, a Start-menu shortcut on Windows.

   Only Linux can be run here; macOS and Windows are syntax-checked and left for the owner to try.

## Code map

| Path | Role |
| --- | --- |
| `src/lib/providers/gemini-cli/` | Gemini CLI stream parsing and reply adapter (decision 3) |
| `src/lib/tools/provider-tool-adapters.ts` | Private MCP and Gemini settings folders |
| `voice-helper/voice-helper.py` | `--kokoro-threads` (decision 4) |
| `src/app/api/tools/execute/route.ts` | Logs each tool's `durationMs` and `dispatchMs` (chunk 2) |
| `model-tests/lib/tools/tool-dispatch-timing.test.ts` | In-process dispatch timing (chunk 2) |
| `model-tests/lib/documents/ocr-page-switch-timing.test.ts` | OCR job drop on page switch (chunk 2) |
| `src/lib/widgets/live-widgets.ts` | `waitForLiveWidgetsReady` before the board is measured (chunk 2 fix) |
| `src/lib/tools/workspace-session-store.ts` | Remembers each widget's registered commands; `control_element` refuses others (chunk 2 fix) |
| `model-tests/e2e/measure-hot-paths.mjs` | The layer 5 measurements (chunk 2) |
| `scripts/start-synapse-app.mjs` | `npm run app` (chunk 4) |
| `scripts/check-synapse-setup.mjs` | `npm run doctor` (chunk 5) |
| `install.sh`, `install.ps1` | Installers (chunk 6) |

## Chunks

1. **Phase 5 leftovers** (decisions 2–4). Done.
   - **Gemini CLI:** stream parsing, arguments, stdin, settings folder, routing, talker model.
   - **`find-broken-values.ts`:** float noise such as `0.30000000000000004`.
   - **`measure-canvas-in-page.mjs`:** `quizFaults`. Each option is as wide as its words; options sit side by side when they fit; options and feedback are centred.
   - **`ensurePrivateRuntimeDir`:** makes the folder again if it is missing.
   - **Kokoro threads.**
   - **Teaching prompt:** after the everyday meaning, the exact definition once.
   - **Tests:**
     - unit tests for each change;
     - the quiz check mutation-checked three ways (stretched, stacked, off centre);
     - replays 903 passing;
     - live haiku stack and compiler passing.
2. **Measure the hot paths** (decision 1). Done; numbers in PROGRESS.
   - `[ToolExecute] done {tool, durationMs, dispatchMs}` in the execute route.
   - `measure-hot-paths.mjs` runs against an eval server and measures:
     - tool dispatch round trip (one box, and twenty);
     - store update to painted board;
     - frame rate while a scene widget plays;
     - cached slide navigation;
     - the time from asking for another page to the old OCR job being dropped (a model-test, since it needs the OCR engine).
   - `LESSON=1` drives real tool calls in production from a board button, because the spoken test hook is dev-only.
   - Results go in PROGRESS as a table against the targets.
3. **Fix any miss in TypeScript, or record the Rust decision.** If every path meets its target, record "no Rust" with the numbers, and end the chunk. Done: no Rust.
4. **`npm run app`** (decision 6). It reuses `runTogether`, `findFreePort` and `hasUv` from `dev-with-voice-helper.mjs`.
   - **Tests:** the build is skipped when it is fresh and run when the source is newer; the port and origins reach both the app and the helper; a missing uv starts the app only.
   - **Live:** start it, load the page, check the helper's health.
   - Done.
5. **`npm run doctor`** (decision 7). Tests: each check passes and fails with a plain message; the exit code is 1 only when something required is missing. Done.
6. **Installers** (decision 8). The Linux run happens in a fresh copy of the folder, and the launcher is checked. `bash -n` checks `install.sh`; the PowerShell script is left for the owner. Done on Linux.
7. **Phase review.** One fresh agent runs code-review and security-review over the phase. Fix every real finding, then re-run the gates.
