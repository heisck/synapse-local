# phase-10-audit-and-cleanup: plan

**Goal:** a smaller, safer, faster Synapse Local with a test system and docs a newcomer can follow. Every shipped bug the audit found is fixed with a regression test, dead code is gone, shared logic lives in one place, the first page loads far less JavaScript, and the test suites run faster and catch more.

**Why:** the owner asked on 2026-12-13 for a whole-codebase pass: duplicate code, over-engineering, security, performance, test architecture, standard docs, fewer lines.

**Honest size target:** jscpd measured 954 duplicated lines of 57,418 (1.7%), so the line cut comes mostly from dead code and simpler designs, not from merging copies. The audit found about 3,000 removable source lines out of about 36,000. "10x" is reachable on other measures: first-load JavaScript, replay time and the size of the docs you have to read to start working.

## Baseline (measured 2026-12-13)

| Measure | Now | Target |
| --- | --- | --- |
| App source (`src`, `scripts`, `bin`, helpers, `desktop`) | ~36,000 lines | -3,000 |
| First-load JS (`.next`, existing build) | 2.68 MB raw / 803 KB gzip; one 2.07 MB chunk with recharts, xyflow, katex, shiki | under 0.9 MB raw |
| Unit suite (`npx vitest run`) | 27.0 s wall; `voice-mode.test.tsx` alone 22.8 s | under 15 s |
| Replay suite | 7 min 08 s (328 widgets run one at a time) | under 2 min |
| Docs on the read path | 5,243 lines in 43 files | ~1,400 lines live, history archived |
| CI | typecheck, lint, docs, unit, build on 3 OSes; no browser, replay or Python tests | add browser and pytest jobs |

## Audit method

Eight read-only auditors, one per area, each covering security, bugs, performance, duplication and over-engineering, seeded with the jscpd clone list and the knip unused-export list. Opus for process spawning and installers, Sonnet for the rest. The areas:

- A: providers, conversation, tools, MCP server
- B: launcher, installers, desktop, Python helpers, CI
- C: workspace, documents
- D: widgets
- E: Plan
- F: voice and UI shell
- G: test architecture
- H: docs

Reports B, C, E, F, G and H are in the session scratchpad. The findings that matter are copied into the chunks below, so this plan is complete without them.

## Decisions

1. **The Electron desktop build is dropped** (owner, 2026-12-13). The npm launcher already opens a Chrome app window. `desktop/` had Electron 35 (out of support), no lockfile, an undrained stdout pipe that freezes speech, no bundled `src/` (so tools broke), and a `startsWith` URL check for the mic. The icons in `desktop/icons/` move to `public/` or `scripts/`, because the app-menu entry uses them.
2. **Unreachable Plan code is deleted** (owner): the `word-cloze` activity and the older "beats" lesson pipeline.
3. **The mascot keeps only the poses in use** (owner): idle, think, speaking, head-only. Its CSS becomes one static stylesheet, not a `<style>` per instance.
4. **Docs restructure** (owner): phases 0 to 7 and `build_layers` move to a new docs/history folder. `Orchestrate.md` and the dead HANDOFFs are deleted. ARCHITECTURE, CONTRIBUTING, SECURITY and CHANGELOG are added. Exactly one phase is Current.
5. **One guard for every API route.** `guardApiRequest` (`src/lib/http/guard-api-request.ts`) runs the cross-site check and the launch-cookie check. A Next 16 `src/proxy.ts` runs it on every `/api` route, replacing 19 hand-copied calls, so a new route can't forget it; a test walks `src/app/api` and checks the matcher. Two routes stay outside the matcher and guard themselves. The upload route stays out because a proxy buffers each body and cuts it at `proxyClientMaxBodySize` (10 MB, with no error), while uploads go up to 512 MB. The MCP tool route stays out because it has its own token. The proxy answers 413 when the declared length is over 10 MB. A body sent without a length is still cut, and then fails the route's JSON parse with a 400.
6. **A per-launch secret on the localhost API.** Today any local process or other OS user can send `Host: 127.0.0.1` plus a matching `Origin`, and `PUT /api/providers/command` will save and run any executable. The installed launcher (`scripts/start-synapse-app.mjs`) makes a random token, keeps it in its 0600 running-instance file and the app's environment (never a CLI's), and opens `/?launch=<code>`: a code signed with the token that works once and lives 3 minutes, since a browser's command line is readable by every local user (`src/lib/http/launch-open-code.mjs`). The proxy swaps a good code for a per-port HttpOnly SameSite=Strict cookie and then requires that cookie on `/api`. `npm run dev` and the e2e scripts set no token, so the guard is the cross-site check only: those are developer runs, and the scripts call the API directly. The voice helper refuses requests with no `Origin`, because a browser always sends one to another port; that keeps other web pages out, not a local program, and the helper only does speech.
7. **Voice and Plan mode load on demand** with `next/dynamic`, and again once the home page is idle so a click rarely waits. They are the only screens that show the board, so recharts, @xyflow/react, shiki, katex and mermaid leave the home page with them. The widgets are not split one by one inside the board: a box would first render empty and then fill, and the box fit measures what a box holds when it lands. The rich-text renderers also left the home page through one import: it needed only the history storage helpers, now in `src/lib/conversation/local-turn-history.ts`.
8. **One atomic-write helper and one serial-queue helper** (new `write-file-atomic.ts` and `run-one-at-a-time.ts` in a src/lib/files folder). They replace six atomic-write copies (which use colliding `pid.Date.now()` temp names) and three hand-written mutexes.
9. **Tests share fakes from a new tests/support folder**: the AudioContext and microphone, server-sent event streams, and the workspace fixtures. Child processes stay real: the CLI-pool and MCP-server tests spawn a small Node script, which checks real pipes, exit codes and signals that a fake would only restate. `vitest.config.ts` points `HOME`, `USERPROFILE` and `XDG_*` at a temp folder, so no test touches the real home.
10. **An interrupted trail build resumes; it is never marked failed.** `map.json` stays `building` with `mappedThroughPage`, and the next Plan open carries on from the next window, rebuilding the units from the saved trail. While the deck is still being mapped the last section is open, so its trailing practice and exam are left out until it closes. That keeps every level id stable, so saved progress and cached levels never land on a different level. One failed window call is retried once.
11. **knip guards dead code.** It is a dev dependency, `npm run check:unused` runs it as a gate and in CI. `knip.json` lists the files started at run time (the MCP tool server, `scripts/*.mjs`, the e2e scripts, board shots, the site script) as entries, and ignores two dependencies used outside imports: `onnxruntime-web` (its wasm is copied by `copy-vad-assets.mjs`) and `postcss` (loads `postcss.config.mjs`; installed by `@tailwindcss/postcss` and Next).

12. **Listening lessons** (owner follow-up, 2026-12-14). Use the local voice helper's PyAV 17.1.0 atempo filter to slow speech without shifting pitch. Gentle is the default at 0.86×, Slow is 0.76× and Original keeps the old delivery. The browser adds breathing room between marked sentences, freezes the lesson clock on pause, and keeps at most ten seconds of heard speech plus one boundary buffer in memory. Replay uses a second clock and makes no provider call. Explain again starts a new turn from the sentence reached on the first clock. Allow typed turns and a one-tap lesson when mic access fails.

13. **A scene cue needs words before it** (2026-12-15). Lesson traces showed the tutor cueing a box's next scene right after the last, so a shaded region and a second equation appeared with nothing said. `control_element` refuses the cue once if fewer than 20 characters were spoken since that box's previous cue, and tells the tutor to explain what is on screen. A second try goes through and is logged as silent, so a lesson can never stall.
14. **The tutor knows how each turn arrived** (owner, 2026-12-15). The app tags every learner turn as spoken or typed (`noteHowLearnerAnswered`). The tag comes from the input path, not the text, so wording cannot fake it. The tutor can open the typing box (`open_typing_box`) when an answer is easier to type, such as a formula, code or a spelling. Plan questions carry the same tag (the client sends `via`; anything else gets no note). A Plan lesson or answer is never offered the voice-only tools (`show_page`, `keep_teaching`, `end_session`, `open_typing_box`): `workspaceToolsFor(reader)` filters every provider's list, so the prompt needs no rule against them.
15. **Practice has no quotas** (owner, 2026-12-15). The drill length follows the material, with a floor of 3 items for a drill and 5 for an exam. An exam caps at clamp(round(concepts × 2.5 + pages × 0.2), 6, 30). The tutor picks each format by what the question tests. Everything the learner needs sits in the question, and a `visual` appears only for something they must inspect. The prompt lists up to 3,000 characters of earlier questions in an `<already_asked>` block, so drills do not repeat. It draws on the last 6 quizzes in the section (the whole course for the recap) and on this level's own last set when regenerating.
16. **Every level opens** (owner). There are no locks. The trail marks the first unfinished level (`findNextIncompleteNodeId`).
17. **The trail backdrop is an outline of the mascot head** (owner). It replaces the trees and scenery.
18. **A progress screen replaces the celebrations** (owner). After a level it shows the stars, the score, course progress by section, the concepts worth another look, and a Next button. The 57 Lottie files (4.87 MB), `lottie-web` and the celebration cursor are removed. The tier still sets the default XP and the length of the chime.
19. **Simulations follow a rule, and the prompt names no subject** (owner). For behaviour over time, the prompt asks for a widget that computes every frame from the governing rule. It has labelled controls with units, a live readout, and `synapse.on` commands for its parameters and for pause. A simulation never moves the lesson on by itself. A test keeps the owner's example subjects out of the prompt.
20. **A slow screen can pause a reply** (2026-12-15). Read incoming lines once, pause a busy CLI's output at 500 queued lines and resume at 250. Time out only while waiting for the CLI. Cancelling the request or the response stops the producer. Voice and Plan give a hidden tab 100 ms to paint and release media and widget waits on cancellation.
21. **Keep the old file until replacement succeeds** (2026-12-15). On Windows only, retry a rename refused with EPERM, EACCES or EBUSY six times over 630 ms. Surface the final failure and remove the temporary file.

## Chunks

<!-- not-code: refuseCrossSiteRequest searchCommons parseJsonStreamLine postNode layoutDependency; removed in chunk 1, helpers not built yet, and a motion prop -->

Each chunk follows the AGENTS §4 loop: smallest change, tests, gates, then a PROGRESS entry.

### 1. Security boundary
- `src/proxy.ts` and `guard-api-request.ts` (decisions 5 and 6). Remove the per-route `refuseCrossSiteRequest` calls. The upload route calls the guard itself.
- The launch token from `scripts/start-synapse-app.mjs`.
- Validate `sessionKey` in `tools/execute` with the conversation route's `isSafeArgumentValue`.
- Claude Code: `--disallowedTools Bash Edit Write NotebookEdit` (`stream-claude-code-reply.ts`). A model test must confirm the CLI still answers and uses the workspace tools with it.
- `voice-helper.py`: require an allowed `Origin`.
- Widgets: `clean-preview-html.ts` checks `xlink:href`, `poster` and `background` and drops `srcset`. `fetchThumbnailDataUrl` checks `content-length` before it buffers. `checkWidgetSpec` refuses nesting deeper than 32 (6,000 levels overflowed the stack). `checkWidgetHtml` refuses HTML over 30,000 characters (941 ms at 200k; the Plan path had no cap). `codeLanguage` uses `Object.hasOwn`.
- **Done when** a request with no launch cookie gets 403 on every `/api` route, the old route tests pass, and the new guards have tests.

### 2. Launcher and provider bugs
- Windows: `npm.cmd` needs `shell: true` (`update-synapse.mjs:126,142,144,155`, `setup-synapse.mjs:228,271`). Provider `.cmd` shims cannot run through plain `spawn`/`execFile` (`detect-installed-provider-clis.ts:26`).
- The update notice never shows, because `spawnSync` blocks (`bin/synapse-local.mjs:99,131`). The updater reads `@latest` and GitHub `releases/latest` while beta users installed `@beta` (`update-synapse.mjs:72-79,153`).
- `curl | bash` installs Gemini CLI without asking (`install.sh:53`, `setup-synapse.mjs:242`).
- A hard-killed launcher leaves helpers running in their own process groups (`dev-with-voice-helper.mjs:28`).
- A menu launch with no Chromium browser can never be stopped (`start-synapse-app.mjs:245`).
- Hard-coded `<pkg>/node_modules/<dep>` paths break under npx (`copy-vad-assets.mjs:22` and four others).
- Codex request id 3 is sent twice (`warm-provider-cli.ts:199`). The warm pool can exceed its cap (`:123`). An idle worker's line buffer grows without limit (`:154`).
- The Claude warm key leaves out `talker` (`stream-claude-code-reply.ts:127`). MCP config names collide (`provider-tool-adapters.ts:142`). Two first turns each `mkdtemp` (`:68`).
- `release.yml`: least-privilege token per job, pinned actions, no `npm ci` in publish, `--provenance`.
- **Done when** each bug has a regression test, the Windows paths have tests of their pure parts, and all gates pass.

### 3. Plan bugs
- A build that stops leaves `status:"building"`, which nothing reads; add resume or retry instead of the destructive Rebuild.
- An empty-screens node is cached forever (`nodes/[nodeId]/stream/route.ts:168`), and the spinner never stops when no `done` arrives.
- Node ids are renumbered across map windows, so an exam node turns into a lesson.
- The canvas sessions of the ask and stream routes are never deleted.
- `recordNodeCompletion` has no lock (double XP). `xpEarned:0` is accepted, so lessons earn 0.
- A provider or model change re-runs the load effect, kicking the learner out and restarting a paid build.
- Rebuild deletes progress with no confirmation and swallows a DELETE failure.
- **Done when** each has a regression test.

### 4. Workspace and voice bugs
- The page cache is poisoned by `skipLabeller` results (`extract-document-pages.ts:90`, `page-cache.ts:50`).
- Plan routes call `wsStore.activate` without syncing `PageScheduler`, so the page route returns 409. The fix is to remove `PageScheduler.activeWorkstationId` and trust the store.
- A corrupt `workstations.json` is treated as empty and then overwritten (`workstation-store.ts:88`).
- Removing an upload leaves up to 512 MB on disk.
- `doc-helper-client.ts:174` has no stdin `error` handler, which crashes on EPIPE.
- The voice error toast sits under the voice shell (`turn-error-toast.tsx:26` z-70 vs `voice-stage.tsx:353` z-80).
- Swallowed errors listed by auditors C, E and F become `console.warn` or `console.error`.
- `transcribe-while-speaking.ts` preview frames grow without limit while the helper is down.
- **Done when** each has a regression test.

### 5. Dead code
- The unused conversation-turn runner (stream-conversation-turn.ts) and its Pocket TTS chunk-speaking path, with their tests. Done: the SSE reader moved to `src/lib/conversation/read-server-sent-events.ts`.
- `run-streaming-provider-cli.ts` folds into the warm runner with a one-shot option.
- Word-cloze, beats, and mascot trimming (decisions 2 and 3).
- `desktop/` (decision 1).
- The mic-level meter (`voice-mode.tsx:1785-1845`).
- Dead options and exports that knip found, unused shadcn variants, and the empty `<AnimatePresence />`.
- **Done when** knip is clean except for listed false positives, and all gates pass.

### 6. Shared helpers
- The atomic-write and serial-queue helpers (decision 8).
- `sseResponse(request, fn)` for the ask, build, node-stream and conversation routes.
- A `searchCommons` core for images and videos.
- One `isRecord`, one `parseJsonStreamLine`, one seeded shuffle.
- `readServerSentEvents` in `plan-mode.tsx`, and a `postNode` helper.
- One page-route helper and one session-parameter helper.
- **Done when** jscpd shows no `src` clone over 10 lines (except the trail scenery's SVG drawings: different pictures that share attribute boilerplate) and all gates pass.

### 7. Performance
- Decision 7 (dynamic imports). Measure first-load JS before and after with `next build` in a separate checkout, never the shared dev server.
- Caption and word state move into a small store that only the caption component reads.
- `PlanMode` stops re-rendering and re-subscribing per streamed token.
- `canvas-board.tsx` `layout` animations get `layoutDependency`.
- The hero mascot pauses under the opaque overlays.
- **Done when** the measured numbers are in PROGRESS and the browser and replay tests pass.

### 8. Test architecture
- Add tests/support with the shared fakes, and HOME isolation (decision 9).
- Split `voice-mode.test.tsx` and `workspace-tools.test.ts` by behaviour.
- Replay runs widgets concurrently in one browser.
- Remove wall-clock asserts and real sleeps.
- Delete the prompt-sentence, pixel-string and config-restating tests.
- Add tests for the warm and streaming runners, the MCP server, symlinks and the 512 MB limit in `validate-local-path`, and pytest for `voice-helper.py`.
- CI: a browser job and a Python job; unit tests only on macOS and Windows.
- Fix the flaky `plan-voice-ask.test.tsx`, which failed 2 of 3 times under load.
- **Done when** replay is under 2 min, CI runs the new jobs, and the unit suite is faster than its 27 s baseline. Under 15 s was the first aim; on this machine the suite is bound by starting each file (about 185 CPU-seconds of environment, setup and import across 170 files), not by test time. happy-dom, `isolate: false` and the deps optimizer were measured and did not get there (PROGRESS).

### 9. Docs
- Decision 4. Also fix stale facts: 27 Kokoro voices, the test count, the helper port override, `SYNAPSE_*` env vars documented, the phase-6 "no Electron" note, Zustand, GSAP and PDF.js no longer used.
- Remove the README FAQ that the site duplicates, and update `check-docs.mjs` for the moved paths.
- **Done when** `npm run check:docs` is clean and BUILD has one Current row. Done 2026-12-14.

### 10. Phase review
One `opus` agent runs `code-review` (high) and `security-review` over the phase range. Fix every real finding.
- **Done when** every real finding is fixed with a regression test and every gate passes. Done 2026-12-14.

### 11. Listening through a real lesson
- **Goal** Follow a document by ear, interrupt and recover after losing the thread.
- **Files** Voice mode, controls and options, speech queue and helper, teaching prompt, slide timing, widget sizing and their tests.
- **Done when** A real deck plays through the last exercise, answers work without a mic, and pause, replay and a simpler explanation work from the lesson. Run the standard gates, replay, browser and the Pocket TTS round trip.

### 12. Follow the work on screen
- **Goal** Make each step understandable from the canvas and keep speech in step with it. Give the reader optional narration and the same ways to ask for help.
- **Decision** One selected tutor controls speech and visuals. The comparison in PROGRESS explains the choice. Keep background course mapping separate. Retire the competing roles in [phase 8 decisions 11 and 13](../phase-8-no-silence-between-parts/PLAN.md#decisions).
- **Files** Voice and Plan controls, the shared teaching prompt, provider dispatch and canvas tools, scene playback and their tests.
- **Done when** Both modes show progressive working, the current row is distinct, Space sends on release and narration follows the active step. Run the standard gates, browser tests, replay, a real model comparison and the local speech round trip.

### 13. Know how the learner answered
- **Goal** The tutor knows whether a turn was spoken or typed, and can open the typing box itself (decision 14).
- **Files** `note-how-learner-answered.ts`, voice mode and controls, the workspace tools and session store, the teaching prompt and their tests.
- **Done when** A typed turn and a spoken turn reach the model with different tags, and `open_typing_box` opens and focuses the box. Run the standard gates.

### 14. Practice that fits the material
- **Goal** Drills are sized by content, hold everything they need, show a picture only when needed, and do not repeat (decision 15).
- **Files** `author-plan-node.ts`, `plan-types.ts`, the quiz view and their tests, plus `model-tests/lib/plan/author-plan-node-quiz.test.ts`.
- **Done when** Unit tests cover the cap, the floor and the `<already_asked>` list. One real Haiku run authors two drills with no repeated question, money as text, and visuals on fewer than half the items.

### 15. An open trail and a progress screen
- **Goal** Any level opens, the backdrop is the mascot outline, and a finished level shows where it leaves the course (decisions 16 to 18).
- **Files** `describe-trail-progress.ts`, `plan-progress-overlay.tsx`, `plan-trail-backdrop.tsx`, `plan-mode.tsx`, `plan-store.ts`, the progress route, `plan-sounds.ts` and their tests.
- **Done when** Locked levels and the celebration files are gone, and the screen passes the ten UI tests at 390 and 1440 px in light and dark. Run the standard gates and the browser tests.

### 16. Explanations and simulations
- **Goal** Plan explanations read as teaching, and lessons simulate behaviour over time (decision 19).
- **Files** `plan-teaching-prompt.ts`, `teaching-prompt.ts` and their tests.
- **Done when** Prompt tests pass and replay is clean.

### 17. Second phase review
One `opus` agent runs `code-review` (high) and `security-review` over chunks 11 to 16.
- **Done when** every real finding is fixed with a regression test and every gate passes.

### 18. Follow the remaining release checks
- **Goal** Follow Voice and Plan on hardware, finish real levels, interrupt a build and check long replies, the launcher and file saves.
- **Files** Conversation stream route and reader, provider worker and Codex startup, Voice and Plan controls, scene measurement, progress overlay, atomic write helper, launcher test and README trail image.
- **Tests** Exercise disconnects and a slow reader, Windows lock failures, cancelled transcription and measurement, and a progress screen taller than the window. Repeat the launcher tests under load.
- **Done when** The local gates pass, verified runs are recorded and platform or account checks still needing a run are in the handoff.

## Not in this phase

- Shipping a prebuilt `.next` in the npm package, which removes the first-run build. It changes the release flow, so it gets its own phase.
- Thin `install.sh` and `install.ps1` wrappers around `npm i -g`.
- The phase-8 live evals and owner calls stay in phase 8's HANDOFF.
