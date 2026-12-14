# phase-10-audit-and-cleanup: progress

One entry per finished chunk.

## Chunk 1: security boundary (2026-12-13)

- **One guard:** `src/proxy.ts` runs `guardApiRequest` on every `/api` route, and 19 hand-copied cross-site checks are gone. The upload and MCP tool routes stay outside the matcher and guard themselves. A test walks `src/app/api` against the real matcher (`unstable_doesMiddlewareMatch`).
- **Launch key:** the installed launcher opens `/?launch=<token>`. The proxy trades it for a per-port HttpOnly SameSite=Strict cookie, and `/api` refuses a tab without it. The running file is now 0600 because it holds the token.
- **Other guards:**
  - The proxy answers 413 when a body is declared over 10 MB.
  - `tools/execute` validates `sessionKey`.
  - Claude Code denies Bash, Edit, Write and NotebookEdit.
  - The voice helper refuses requests with no Origin.
  - The widget fixes listed in the plan, each with a test.
- **Traps:**
  - A Next 16 proxy buffers every matched body and cuts it at 10 MB with no error, so a matched upload route would get a cut file.
  - `NextResponse.redirect` rewrites `127.0.0.1` to `localhost`, which is a different cookie host, so the launch redirect uses a relative `Location`.
  - A 20k-character widget spec could nest 6,000 deep and overflow the stack in `checkWidgetSpec`.
  - The Plan author path drew widget HTML of any length, and the builder then cut it at 30k.
- **Gates:** vitest 1597 passed and 1 skipped (Windows only); tsc, lint and check:docs clean. Replay: 6 files, 1759 passed, 419 s.
- **Not checked:** the `--disallowedTools` flag against a live Claude Code (needs `npm run test:models`), and the launch-cookie flow in a real browser.

## Chunk 2: launcher and provider bugs (2026-12-13)

- **Windows:** `scripts/run-npm.mjs` runs `npm.cmd` through a shell and refuses any argument that is not a plain word. `resolveCliLaunch` runs a provider's npm `.cmd` shim as `node <script>` and keeps prompt text out of any shell; the five provider spawn and execFile sites use it. A batch file that is not an npm shim is refused with a clear error.
- **Updates:** the launcher runs the app with an async spawn, so the update notice can print, and it forwards SIGTERM and SIGHUP. The updater reads npm dist-tags, and a beta install also follows `beta`.
- **No unasked installs:** without a terminal and without `--yes`, setup installs no provider CLI. `install.sh` asks on `/dev/tty` under `curl | bash`.
- **No orphans:** the app server (through a `node --import` preload) and the voice helper (`--exit-when-stdin-closes`) stop when the launcher's stdin pipe closes. A SIGKILLed launcher now leaves nothing running.
- **A stop path with no window:** the page checks in once a minute (`/api/app/heartbeat`). A launcher with no terminal and no window of its own stops after 15 minutes with no page.
- **npx:** `scripts/find-package-dir.mjs` finds `next`, `vad-web` and `onnxruntime-web` the way Node does, including when they are hoisted next to the package.
- **Warm pool:**
  - Codex turn ids are 1, 2, 3, 4… (the first reused turn sent 3 again).
  - The pool trims back to 4 when a busy worker frees up.
  - An idle CLI keeps at most 500 waiting lines.
  - The Claude warm key is built from the whole request minus the session, so `talker` counts.
  - The MCP config file name carries a hash of the session key.
  - Two first turns share one private folder.
- **CI:** `release.yml` has a per-job least-privilege token and actions pinned to commits, with no install or scripts in publish, `--provenance`, and `gh release create` in place of the desktop build (dropped by the owner). `ci.yml` and `pages.yml` are pinned too; `ci.yml` reads only.
- **Traps:**
  - Tests that only sleep can race a slow CI. The launcher's SIGTERM test waits for a ready file instead.
  - A child started with the stdin preload but without a pipe sees EOF at once and stops, so the two always go together (`exitWithParent`).
- **Gates:** vitest 1629 passed and 1 skipped; tsc, lint and check:docs clean. The pool and line-buffer tests were confirmed to fail without their fixes.
- **Not checked:**
  - Windows itself (only the pure parts are tested on Linux).
  - A real npx install.
  - A real menu launch with only Firefox.
  - The release workflow, which runs only on a tag.


## Chunk 3: Plan bugs (2026-12-14)

- **Resume:** an interrupted trail build carries on from its next window when Plan opens again (decision 10). A window call that fails is retried once. The Plan screen reports a build stream that ends without `done`.
- **Stable level ids:** the open last section leaves out its trailing practice and exam until it closes, so no id changes kind between windows. Both node routes reuse cached content only when its kind matches the level.
- **Level stream:** a level with no screen is not saved, a stream that stops without `done` sends an error, and the board runner stops its spinner with an error. The ask and level routes delete their board session when the stream ends; a level's session key is unique per build. A slide that fails to read is skipped with a warning.
- **Progress:** completions of one plan run one at a time (no double XP), and the Plan screen ignores a second Complete while one is saving. Zero or missing XP earns the tier's standard XP; the board runner no longer sends 0. A corrupt `progress.json`, `map.json` or level file is set aside as `.corrupt-<time>` rather than overwritten. Read errors other than "missing" now surface instead of looking like an empty plan.
- **Plan screen:** provider and model are read through refs, so changing them no longer closes the open level or starts a build. Rebuild asks first and keeps the trail when the delete fails.
- **Traps:** a reply with text but no board is still saved, as one text screen (`PlanScreenCapturer.finalize`); only a reply with neither is an error.
- **Gates:** vitest 156 files, 1646 passed and 1 skipped; tsc, lint and check:docs clean. Each new test was confirmed to fail without its fix. Replay and browser tests not run: no widget, canvas fit, prompt or board code changed.
- **Not checked:** a real interrupted build with a provider CLI; F6 (cleaning model JSON text) is left for chunk 6.

## Chunk 4: Workspace and voice bugs (2026-12-14)

- **Page cache:** a page that Plan read without the labeller is stored as `labelled: false`, and a voice-mode read treats it as a miss and reads it again. The temporary file name is now random. A read error other than "missing" logs a warning.
- **Page scheduler:** it no longer keeps its own copy of the active workstation; it asks the store, so a route that activates a workstation without telling the scheduler can't make it refuse pages. Deleting a workstation cancels its page work.
- **Workstation store:** a corrupt `workstations.json` is set aside as `.corrupt-<time>` with an error, never overwritten with an empty list. Read errors other than "missing" surface. Writes are flushed to disk (fsync) before the rename, with a random temp name. Removing a workstation deletes Synapse's own uploaded copy (only files inside the documents folder; a file added by path is never touched). The page cache is left alone: it is a cache, and the same file added again reuses it.
- **Document helper:** a write to a dead worker (EPIPE on stdin) rejects the waiting requests and starts a new worker, instead of crashing the server with an unhandled `error` event.
- **Swallowed errors:** the provider list, model list and open-page save warn with `[Providers]` or `[Workstations]` (the model load used to leave an unhandled rejection). The mic stop, level-meter close, VAD tidy-up and Plan recorder close warn too. `await speaking?.catch(...)` became `await speaking`, since that promise reports its own failures.
- **Live transcript:** once a preview fails, frames are no longer copied or kept until the next stretch.
- **Not a bug:** the turn-error toast's `z-[70]` (audit F). It renders inside the voice stage, so it only competes with the stage's own children (header `z-50`) and shows above them.
- **Left as is on purpose:** the `.catch(() => undefined)` at the start of the one-at-a-time queues (`plan-store`, `list-provider-models`, `provider-command-settings`). The earlier caller already got that error. Chunk 6 merges them into one helper.
- **Traps:** `WorkstationStore.add` with a path already listed returns that record, so two workstations never share an uploaded copy through `add`. Tests of the scheduler pass a fake `isActive`; the default reads the real store under HOME.
- **Gates:** vitest 156 files, 1653 passed and 1 skipped; tsc, lint and check:docs clean. Each new test was confirmed to fail without its fix. Replay and browser tests not run: no widget, canvas fit, prompt, board or caption code changed.
- **Not checked:** a real upload removed in the running app; a real helper crash under load.

## Chunk 5: Dead code (2026-12-14)

- **Desktop build gone** (decision 1): `desktop/` is deleted; the app-menu icons live in `public/icons/` and ship through `package.json` `files`. The README and the site lost Option 3.
- **Plan:** word-cloze and the beats pipeline are deleted (decision 2); `PlanBeatVisual` is now `PlanVisual`. The level route answers 409 for a lesson, illustration or recap without `ensureActivities`. A level cached before this change shows only its questions.
- **Mascot** (decision 3): `synapse-mascot.tsx` went from 1333 to 262 lines plus a 106-line `synapse-mascot.css`, with poses `idle` and `think`, speaking and head-only. A browser test checks the CSS animations run. `vitest.config.ts` sets an empty PostCSS list, because the CSS import made Vite load `postcss.config.mjs`, whose string plugin it rejects.
- **Speech:** the unused `runConversationTurn` path and the Pocket TTS chunk-speaking path are deleted (`pocket-tts-client.ts` 737 to 613 lines). The SSE reader moved to `read-server-sent-events.ts`.
- **Provider runner:** `run-streaming-provider-cli.ts` (226 lines) is gone. Gemini CLI runs as a one-shot turn of the warm runner (`oneShot`): stdin closes after the prompt, the turn waits for the CLI to exit by itself, and the process is never pooled.
- **Mic meter:** not dead, as the audit said: it drove the "Listening to you…" cue. It was a second copy of the speech detector's level, so the cue now reads the detector's probability and the analyser loop is gone.
- **knip** (decision 11): `npm run check:unused` is a gate and a CI step. 56 unused exports and 62 unused exported types lost `export`; TabsContent, two pocket-tts helpers, a document-extension list, a layout type and the trail scenery's `hillCount` were deleted.
- **Plan keys:** the keyboard test failed twice in full runs. Enter pressed as the voice pill appeared went to a window listener left over from before recording (the effect re-subscribed on every state change). One listener now calls a `useEffectEvent` handler; the test asserts one registration (it saw 6 before).
- **Traps:** a CSS animation's `transform` overrides an SVG `transform` attribute, so the thinking-eye offset sits on an outer group. knip needs `typescript` resolvable next to it; `npx knip` from the npx cache could not find it.
- **Gates:** vitest 155 files, 1652 passed and 1 skipped; tsc, lint, check:docs and check:unused clean.
- **Not checked:** a real Gemini CLI turn through the one-shot runner; the mascot by eye in the running app.

## Chunk 6: Shared helpers (2026-12-14)

- **Files:** `writeFileAtomic` (random temp name, fsync, rename, temp removed on failure, optional mode) and `createOneAtATimeQueue` (per-key, drains and forgets the key) replace six hand-written copies: plan store, workstation store, page cache, canvas file store, the Antigravity and Gemini settings writes, and the provider command and model caches. The canvas store keeps its own write map, because loading waits on it.
- **Routes:** `serverSentEventsResponse` runs the Plan ask, build and level-stream routes: abort on disconnect, an error event on failure, always closed. The conversation route keeps its pull stream but shares the encoder and headers. `openActivePage` serves both page routes, `readSessionParam` the canvas and slides routes, and `openPlanNode` both level routes. `isProviderId` is defined once.
- **Small copies:** one `isRecord`/`asRecord`, one `parseJsonStreamLine` for the four CLI parsers, one seeded shuffle (bit for bit the old order), one `searchCommons` core for pictures and videos, and one speech-body reader in `pocket-tts-client.ts`.
- **Plan screen:** the build stream uses `readServerSentEvents`; four level fetches share `postNode`. A saved level that fails to open now falls back to building it live, with a warning, instead of showing an error.
- **F6:** the course map no longer trusts the model's JSON. Text fields go through `cleanText` and concepts through `cleanConcepts` (strings only, 80 characters each). Null units, placements and skipped entries are ignored. Before, a number where a title belonged threw a TypeError and stopped the whole build.
- **jscpd** (src, 10 lines or more): what remains is the trail scenery's SVG drawings (64, 50 and 31 lines): different pictures that share attribute boilerplate, so they stay.
- **Gates:** vitest 162 files, 1687 passed and 1 skipped; tsc, lint, check:docs and check:unused clean. New tests cover the page-route and session-parameter helpers (the page routes had none). The malformed-map test was confirmed to fail without its fix (TypeError on a null unit).
- **Replay speed:** `npm run test:replay` took 423 s (docs said 35 s; the corpus grew). The contrast file checked its 328 widgets one at a time, each waiting 1.2 s, and the runtime file's 991 checks ran 8 at a time with a 1.5 s wait. Contrast now runs side by side and `maxConcurrency` is 24: 87 s, 1759 passed, the same twice in a row. Trap: `it.concurrent.each` passes no test context in Vitest 4; `it.concurrent.for` does.
- **Replay and browser** for chunks 5 and 6: replay 6 files, 1759 passed; browser (chunk 5) 7 files, 31 passed.
- **Not checked:** a real Commons search after the merge (the fetch is faked in tests).

## Chunk 7: Performance (2026-12-14)

- **First-load JS on the home page** (`next build` in a separate copy, scripts in `index.html`): 2559 KiB raw / 775 KiB gzip before, 662 KiB / 205 KiB after. Voice and Plan mode load with `next/dynamic` on first open, and again when the page is idle (`requestIdleCallback`, else 1.5 s), so a click rarely waits. One 1960 KiB chunk held recharts, xyflow, shiki, katex, mermaid and the speech detector; none of them load first now.
- **One import kept the rich-text renderers on the home page:** it read two history helpers from `conversation-history.tsx`, which pulls in code and maths rendering. The storage helpers moved to `src/lib/conversation/local-turn-history.ts`.
- **Re-renders:** `createValueStore` with `useStoreValue` (`src/lib/state/create-value-store.ts`) holds values that change many times a second. The streamed reply, the learner's live words and the spoken word now sit in a live caption store that only the caption reads. Before, every token and every spoken word re-rendered all of Voice mode, board included. Plan's streamed answer (text and board) works the same way, read only by the answer stage. Plan's key listener was already one `useEffectEvent` listener (chunk 5).
- **Board:** box `layout` animations measure only when the box's cell, the grid tracks or the page size change (`layoutDependency`). The reply card measures only when it is placed somewhere new. The hero mascot pauses (`data-paused`, `animation-play-state`) while Voice or Plan mode covers the page.
- **Build warnings:** three "whole project traced" warnings came from file paths in the user's data and cache folders (provider command settings, model cache); they predate this phase. They are marked `turbopackIgnore`, and the build now has none.
- **Trap:** a test that opens a lazy mode waits on a cold transform longer than `findByRole` allows. The workspace test loads both modes in `beforeAll`.
- **Gates:** vitest 165 files, 1696 passed and 1 skipped; tsc, lint, check:docs and check:unused clean; browser 7 files, 31 passed; replay 6 files, 1759 passed in 91 s.
- **Not checked:** frame timing in a real browser (re-renders are checked by a render-count test, not a profile); how long the first open takes on a slow machine.

## Chunk 8: Test architecture (2026-12-14)

- **Shared parts:** `tests/support/` holds the AudioContext and microphone fakes, server-sent event streams and the workspace fixtures (a 25-page PDF and its read page 12). `vitest.config.ts` points `HOME`, `USERPROFILE` and `XDG_*` at a temp folder. `vitest.setup.ts` loads the DOM cleanup only in jsdom files: setup went from 36 s to 12 s summed.
- **Splits:** `voice-mode.test.tsx` became four files (core, board, build curtain, lesson pacing) and `workspace-tools.test.ts` five (core, canvas, media, prompts, build_parts). The replay files read their corpus through `replay-tests/replay-corpus.ts`, which throws on a missing or empty folder; three files used to pass silently with no corpus.
- **Time:** wall-clock asserts and long real waits are gone: fake timers for the build curtain, a page signal or a short cap for build_parts, a "stop" message for the launcher harness. The slowest tests went from 3.1 s to 1.0 s and workspace-tools from 4.3 s to 0.7 s.
- **Deleted, as they restated the code:** prompt-sentence locks (kept: the brief words the talker parser reads, the tutor sections, the tool names, the quiz switch), pixel-radius checks (now: the theme switch moves its pill), the config-restating test (now: the trap it guards, fast and model patterns kept apart), and four copies of the provider-routing test (now one table).
- **Added:** the MCP tool server (7 tests: handshake, token, image mapping, 403, unreachable app, unknown method; a non-JSON line is now logged, not swallowed); `validate-local-path` symlinks and the 512 MB limit (sparse file); the voice helper's status for each malformed or oversized request; the warm CLI pool when the CLI is missing, dies mid-turn, returns an error, is reused per conversation, gets its env, never answers (retried once), and is disposed per provider. The streaming runner in the plan no longer exists: every CLI runs through `warm-provider-cli.ts`.
- **Python:** `npm run test:python` runs the doc-helper pytest through `uv` (4 passed, 1 skipped; 5 passed with `SYNAPSE_TEST_PDFS_DIR`). It read real PDFs from a hard-coded path on the owner's machine before.
- **CI:** full checks and `next build` on Ubuntu; unit tests only on macOS and Windows; a browser job (browser and replay tests); a Python job that downloads the OCR models with `ensureOcrModels`.
- **Flaky tests:** `plan-voice-ask.test.tsx` passed 3 full runs and 3 runs with the CPU saturated; not reproduced. The flake that did show, the board's "applies AI workspace tool SSE events", was the test: its fake model taught and ended on a statement every turn, so the lesson went on by itself (decision 48) and spoke 13 times; the check passed only when it read before turn two. The fake reply now ends on a question; 2 s later it has still spoken once.
- **Measured, rejected:** happy-dom 20.6 s against 22.3 s with 8 failures (layout and measuring); `isolate: false` 48.9 s with 15 failures (module mocks leak); the deps optimizer no gain over 3 alternating pairs. The suite spends about 185 CPU-seconds starting files and 64 s running tests, so the 15 s aim is out of reach here.
- **Gates:** vitest 173 files, 1711 passed and 1 skipped, 18.96 s (27 s before the phase); tsc, lint, check:docs and check:unused clean; browser 31 passed; replay 1759 passed in 87 s.
- **Not checked:** the CI jobs on GitHub (written, not run); short real waits of 10 to 400 ms that check nothing happens are left in voice-mode-parts, warm-provider-cli and stream-codex-reply; no fake child process, fetch router or temp-dir helper was added, as each use is different enough that a shared one did not shrink them.

## Chunk 9: Docs (2026-12-14)

- **History:** phases 0 to 7 and `build_layers` moved to `docs/history/`, without their HANDOFFs. Phase 6's "one list for the whole project" is now "Left to do" in `docs/BUILD.md`, with the stale "helper port 18230 is fixed" line corrected (`SYNAPSE_VOICE_HELPER_PORT` moves a dev checkout's helper). `Orchestrate.md` is deleted. BUILD has one Current row (phase 10); AGENTS.md section 2 says when a phase moves to history.
- **check-docs:** `docs/history/` is a frozen record like PROGRESS.md and is not checked, but a live doc's link into it still is (new test). Old notes inside history, such as phase 6's Electron plan, stay as written.
- **New docs:** `docs/ARCHITECTURE.md` (the parts, one turn in order, the security boundary, where data lives, the environment variables), `CONTRIBUTING.md`, `SECURITY.md` and `CHANGELOG.md` (beta.1, beta.2 and this phase as Unreleased).
- **README:** 27 Kokoro voices (was 28), about 1,700 tests (was 1,540+), the helper port note, all gate commands, links to the new docs. The FAQ is gone; it links to the site's FAQ, which says the same.
- **Not found in live docs:** Zustand, GSAP and PDF.js (grep over every `.md` outside history and PROGRESS).
- **Gates:** vitest 173 files, 1712 passed and 1 skipped, 18.10 s; tsc, lint, check:docs (41 docs) and check:unused clean.
- **Owner:** `SECURITY.md` points to GitHub's "Report a vulnerability", which is off for this repository (checked through the API). It needs turning on in the repository's Security settings.

## Chunk 10: Phase review (2026-12-14)

One opus agent reviewed the working tree against `aa6fd26` (code-review high and security-review). 10 findings, all fixed with a test that fails without the fix:
- **Launch token on the browser's command line** (`/proc/<pid>/cmdline`, readable by every local user). The launcher now opens `/?launch=<code>`: an HMAC of the token over an expiry and a nonce, 3 minutes, one use (`src/lib/http/launch-open-code.mjs`). The proxy trades only a good, unspent code; the bare token gets no cookie. `--no-open` prints a 1-hour code only to a terminal.
- **Token in logs:** the "already running" and "open" lines print the plain address. The menu launch's `app.log` is opened 0600 in a 0700 folder (`openPrivateLog`).
- **Token inherited by children:** the app gets it through `app.env`, not the launcher's `process.env`, and the warm CLI spawn strips it (`cliEnvironment`).
- **`install.sh` with no terminal:** `[ -r /dev/tty ]` passes with no controlling terminal; the check now opens it (`(exec </dev/tty)`). Test runs it under `setsid` (Linux only).
- **`plan-store` prototype pollution:** a concept named `__proto__` is skipped and reads use `Object.hasOwn`.
- **One-shot and overflow CLIs** never took a pool slot, so app exit left them running. Every live worker is in a set that `disposeWarmProviderClis` stops.
- **`synapse-local` exit code:** a signal kill reports 128 + the signal number, not 0.
- **Canvas save queue** dropped once a session's last save finishes. **Two reads of a corrupt `workstations.json`** both start empty; the second rename's ENOENT is not an error.
- **Docs that claimed too much:** SECURITY and ARCHITECTURE say `npm run dev` has no launch key, and how the code works; the voice helper's Origin check is described as keeping web pages out, not local programs. `pages.yml` checkout has `persist-credentials: false`.
- **Found by a real `next start`, not by the review:** the proxy's relative redirect `Location` was a 500 in production (Next's adapter parses it as a URL). It now redirects to the cloned `nextUrl`, and Next sends the browser `/?x=1`. Checked with curl against a build: code gives the cookie once, reuse and the bare token get none, `/api` 403 then 200 with the cookie, cross-site 403.
- **Trap:** unit tests call `proxy()` without Next's adapter, so a Location Next rejects still passes them. Any change to the proxy's responses needs a `next start` check.
- **Left:** a local user who reads the code before the browser trades it can take the cookie first (3-minute window). The detect and list-models `execFile` calls and the doc helper still inherit the token; they run no model-chosen commands. Not reviewed: client components, the widget sanitiser, `install.ps1`, doc-helper Python, the website.
- **Gates:** vitest 175 files, 1725 passed and 1 skipped; tsc, lint, check:docs and check:unused clean; browser 7 files, 31 passed; replay 6 files, 1759 passed; `next build` in a scratch copy.

## Chunk 11. Listening through a real lesson (2026-12-14)

- Uploaded a four-page bakery queue PDF to an isolated workstation. The default Claude Code tutor and Pocket TTS taught the line, explained adding and serving people, then waited for a printer exercise answer. Checked spoken output from browser audio buffers and independent transcription. A simulated mic exposed a queue/cue mix-up. Giving the tutor the document name and page corrected the same spoken question.
- Gentle is the default. The same 45 words took about 14 seconds at Original, 17 at Gentle and 20 at Slow. The tutor introduces the everyday action before its technical name. Pause holds speech and the slide clock. Replay uses the last ten seconds locally. Explain again uses the last words reached. Teach me and typed answers also work with mic access denied.
- Corrected a clipped diagram and control overlap. Start preparing the next slide earlier. One real run still had a 108-second gap before the next spoken part. Show progress after three seconds and offer a manual retry after fifteen. A simulated stalled stream in Chromium confirmed exactly one replacement request after tapping Try again.
- Passed 1,736 unit and integration tests with one skip, 32 browser tests, 1,759 replays and four voice-helper checks covering three Pocket TTS round trips and origin rejection. Type checking, lint, documentation and unused-code checks passed. Physical microphone, speakers, subjective listening quality and the full provider suite remain unchecked.
