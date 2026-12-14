# phase-6-rust-engine-and-packaging: progress

## Chunk 1: phase 5 leftovers (2026-12-10)

- **Gemini CLI reply adapter:** stream parsing, arguments, stdin, the private settings folder, routing and the talker model, all unit tested. The live run waits for the owner to install the CLI and sign in.
- **Other leftovers:**
  - The float-noise check (`0.30000000000000004`).
  - The quiz layout check, mutation-checked three ways: stretched, stacked, off centre.
  - `ensurePrivateRuntimeDir` makes the folder again when it is missing.
  - Kokoro's `--kokoro-threads 4`: first audio 1.18 s against 1.35 s on 2 threads.
  - The exact definition is given once.
- **Checks:** replays 903 passing; live haiku stack and compiler passing.
- **Trap:** fp32 Kokoro is no faster than int8. Kokoro renders a whole phrase before any sound, so no setting reaches Pocket's 0.45 s.

## Chunk 2: measure the hot paths (2026-12-10)

**How it was measured**
- `measure-hot-paths.mjs` against `next start` on :3918, with `LESSON=1`. A board button sends a real lesson to claude-code/haiku, so the tools are called by a model, not faked.
- Tool dispatch is also measured in-process by `model-tests/lib/tools/tool-dispatch-timing.test.ts` (40 runs after 5 warm-ups).
- OCR is measured by `model-tests/lib/documents/ocr-page-switch-timing.test.ts`.

| Path | Target | Measured (median / p95) |
| --- | --- | --- |
| Tool dispatch, put_elements (live, n=1) | < 20 ms | 6.3 ms |
| Tool dispatch, control_element (live, n=3) | < 20 ms | 0.3 / 0.4 ms |
| Tool dispatch, in-process | < 20 ms | 1 box 0.04 / 0.14; 20 boxes 0.7 / 0.89; 6 KB scene widget 0.14 / 0.24; control 0.01 / 0.02 ms |
| Store update to painted board | < 50 ms | 1 box 28.5 / 29.6 ms; 20 boxes 28.2 / 34.7 ms |
| Frame rate while a scene widget plays | 60 FPS | page 60.4 (longest frame 17 ms); widget 60.1 |
| Slide navigation | < 100 ms | first visit 80.5 ms; cached 30.7 / 31.4 ms |
| OCR page switch | immediate | old job dropped in 0.9 and 0.4 ms. The next page's OCR takes 3.3–3.6 s (3.2 s alone), but that is the OCR engine. |

**Logging added**
- `[ToolExecute] done` now carries `dispatchMs` (to the first screen command) beside `durationMs`. `put_elements` waits on purpose for the browser to measure the board: up to `MEASUREMENT_TIMEOUT_MS` 6 s, plus media up to 4 s. Before this split, that wait looked like slow dispatch: dev showed 24.7 ms median and 47.7 ms p95.
- `[WorkspaceCanvas] painted` marks the paint.

**Traps**
- Dev numbers are 2–4× slower (paint, 20 boxes: 111.7 ms). Measure on `next start`.
- `window.synapseTestTurn` is off in production, so spoken evals run only on dev; `LESSON=1` is the production route.
- The helper relay defaults to origin :3000; pass `HELPER_ORIGIN`. It now logs a 403 with the origin it used. (Phase 7: it now checks first and relays nothing when the helper accepts the page.)
- vitest hides `console.info` in model-tests; write results with `process.stdout.write`.

**Bug the lesson found:** haiku sent made-up commands ("top", then "point") to a scene-only widget, and the widget errored with "No handler".
- *Cause:* the box description dropped the widget's registered commands, and the board was measured before the iframe was ready.
- *Fixes:*
  - each box line lists `commands: …`;
  - `inspect_scene` waits up to 1.5 s for widgets to be ready (`waitForLiveWidgetsReady`), alongside media;
  - the server refuses an unknown command and names the registered ones;
  - the prompt says: to point at a part no scene marks yet, add a scene that colours it and cue it.
- *Results:* dev-haiku5 passed stack and point, with "← top" on Plate B (screenshot checked), no widget errors and no refusals.

## Chunk 3: Rust decision (2026-12-10)

**No Rust.** Every path meets its layer 5 target in production with room to spare (table above).
- The slow parts are outside our code: OCR at 3.2 s, a model's reply, Kokoro's first audio.
- Rewriting our side cannot shorten them.

## Chunk 4: `npm run app` (2026-12-10)

- `scripts/start-synapse-app.mjs` builds only when the source is newer than `.next/BUILD_ID`, then runs `next start` beside the voice helper and opens the browser.
- Tests: 24 in `tests/scripts/start-synapse-app.test.ts`.
- **Trap:** each dev start copies `public/vad` in again, so the freshness check ignores it. A mutation check removed the ignore and the test caught it.

## Chunk 5: `npm run doctor` (2026-12-10)

- `scripts/check-synapse-setup.mjs` checks Node ≥ 20.9, installed packages, uv, provider CLIs on PATH, a writable workstation folder and a free port.
- Tests: 9 passing. A live run reported every check ok and exited 0.

## Chunk 6: installers (2026-12-10)

- `install.sh` was run in a fresh copy under a folder named "copy with space", with `XDG_BIN_HOME` and `XDG_DATA_HOME` pointed at a scratch folder.
  - **First run:** failed. `next build` type-checks `tests/`, and found unused `@ts-expect-error` and a possibly-null `helper`.
  - **Fix:** the tests were corrected; the rerun exited 0.
  - **What it wrote:** a launcher that sets PATH, `cd`s into the escaped path and runs `exec npm run app`, plus a `.desktop` entry.
- `install.ps1` was not run (pwsh is not installed here), and macOS was not run.

## Chunk 7: phase review (2026-12-10)

One fresh Opus agent reviewed all uncommitted work: phase 6 plus phase 5 chunk 34. The security pass found nothing.

**Important findings, fixed or recorded**
- **`install.ps1` Node check broke on Windows PowerShell 5.1.** That version drops the `"` inside a `node -e` script. The check now compares `[version]` in PowerShell.
  - Checked in a `pwsh` 7 container: the script parses, all five version cases are right, and with stub node and npm it runs through to the Windows-only shortcut.
  - The launcher is now written as UTF-8 with no byte order mark, under `chcp 65001`. Before, it was ASCII, which turned `José` into `?`.
  - PowerShell 5.1 itself is still unrun.
- **The aside uses a talker model even with "Fast replies" off.** This is kept on purpose (A16c) and recorded in phase 5 decision 50.

**Nits, fixed with tests**
- **Float noise** flagged real values such as `0.000001`, `99.999999` and `1.0000002`. Fix: it now needs a run of 8 zeros or nines, and leading zeros don't count.
- **No test for a talker that fails or says nothing.** Two tests added, mutation-checked.
- **Desktop `Exec` escaping.** `\` becomes four, `"` `` ` `` `$` get two in front, `%` doubles.
  - Measured with `gio launch`: the old escaping failed for `"` `` ` `` `$`, and the new one starts all of them.
  - GLib cannot start a path holding `%` in any spelling, so install.sh now warns and points to the `synapse-local` command.
  - The full script was run with stub npm, with quotes, backticks and `$` in both folders. The launcher and the menu entry both started it.
- **`npm run app` accepted `--port 0` and ports over 65535.** Both are now refused.
- **`.env*` files left out of the build freshness check.** They are in it now.

**Eval during review:** Codex `gpt-6-luna` scored 10/11 on the full spoken set.
- The padding step said "Let's use a live table so you can see…" and called no tool.
- The unkept-promise guard now hears "let's use a <table/demo/diagram…>" and "so you can see".
- 12 new replay cases were harvested from that run; replays 915 passing.
- After the guard fix, padding and fact were run again on Luna: 2/2. Padding built `cell_padding_lab` (Stack, Preview, Slider, Code).
- Talk while building on Luna: comment and redirect each passed, 1/1. The talker's first audio came at 9.7 s and 6.9 s.
- Antigravity `gemini-4-hydrogen-low` scored 2/11 (quiz, fact). The other 9 steps failed on "Individual quota reached", the provider's limit; the app showed that message to the learner. To stop a spent quota from scoring as a bad model, the spoken eval now stops at the first usage-limit log line and exits 3. Rerun Antigravity after the quota resets.
- Live `npm run app -- --no-open --port 3919`: it rebuilt (the source had changed), then served the page (200). The helper was healthy about 5 s later, and one speech request took 1.17 s (first audio 286 ms). One TERM to npm stopped the app, the helper and uv; nothing was left listening.
