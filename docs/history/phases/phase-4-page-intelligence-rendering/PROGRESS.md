# phase-4-page-intelligence-rendering: progress

## Chunk 1: document index and retrieval (2026-11-18)

- `get_page_index` reads up to 20 page summaries (title, element types, 180-char excerpt) from the local OCR cache. Unprocessed pages say `processed: false`. Never starts OCR. `perceive_page` now returns the page size.
- Tests: `tests/lib/documents/page-cache.test.ts` (pagination, unprocessed pages), `tests/lib/tools/workspace-tools.test.ts` (start page bounds, missing index).

## Chunk 2: live scene and controls (2026-11-18)

- The browser measures what is really on screen (`src/lib/tools/measure-workspace-scene.ts`): viewport, panels (`data-scene-panel`: slide, viewer, response, mascot, controls), page bounds, visible region after every clipping ancestor, clipped edges, scroll and max scroll, and per-element coverage plus overlapping panels.
- `get_workspace_state` asks the open tab to measure via an `inspect_scene` SSE command; the tab posts back to `/api/workspace/scene` (same-site only, 64 KB cap, random request id, 4 s timeout). `set_viewport` gains `mode` (fit / fill / cover) and `scroll` (top / bottom) and returns the measured result, not the requested one. Each turn also sends the current measurement with the prompt.
- SlideViewer now lays out by real pixels: fit = whole page, fill = full width with native vertical scroll, cover = both axes. Fit and Fill buttons added.
- Each browser tab uses its own workspace session key, and the turn carries its real view (`workspaceView`) so a refresh or second tab cannot steer another tab.
- Antigravity: MCP config must live in `<cwd>/.agents/mcp_config.json` and the permission syntax is `mcp(synapse_workspace/*)`. With the old `mcp__…` grant every Antigravity model returned an empty reply. A result with only refused actions is now an error, not silence.
- Codex workspace turns use `effort: "low"`.
- Proof: Haiku drove the four spoken commands in Chrome (fit, fill, scroll to bottom 742/742 px, fit + bottom 0 px left). Screenshots in `/tmp/synapse-phase4-proof/0*.png`.
- Traps: jsdom does not expand the `overflow` shorthand, so tests declare `overflow-x`/`overflow-y`. The Antigravity CLI sometimes answers "model not recognized" for listed models; a retry passes.

## Chunk 3: presentation and continuity (2026-11-18)

- `TeachingBlocks` renders tables, KaTeX display maths (`throwOnError: false`, `trust: false`) and code, including an unclosed fence while streaming.
- `ConversationHistory` keeps each workstation's turns in localStorage, scrolls, and shows "Back to live" when the user scrolls away. Replies are no longer cut to three faded lines.
- Tests: `tests/components/workspace/teaching-blocks.test.tsx`, `tests/components/workspace/conversation-history.test.tsx`.

## Chunk 4: response and voice latency (2026-11-18)

- Kokoro runs the pinned quantized ONNX model (`onnx-community/Kokoro-82M-v1.0-ONNX` rev `1939ad2…`, `model_quantized.onnx`). On this CPU it beat native PyTorch (first phrase 0.82 s vs 1.02 s at 2 threads); 2 threads is the sweet spot.
- `POST /v1/audio/prepare` warms the chosen Kokoro voice when it is selected (`health.tts.prepare`). Cold first audio was 5.2 s; the 4.5 s warm-up now happens before the first reply. Refuses other sites (403) and unknown voices (400).
- The first Kokoro phrase is cut at a word boundary, and SpeechFeed hands the first natural clause to speech before the sentence ends.
- Measured over HTTP, time to the first 100 ms of audio after warm-up: Pocket 0.34–0.43 s, Kokoro 0.80–0.86 s. Kokoro cannot stream within a phrase; even one word costs about 0.7 s, so full parity needs a streaming model. The fp32 ONNX comparison was not run (download throttled to ~20 KB/s).
- Provider first text on the spatial prompt (median of passing models): Claude Code 5.2 s (Sonnet 3.7 s), Codex 7.5 s (fastest 5.4 s), Antigravity 24.7 s (fastest 10.7 s). Codex workspace turns use low effort.

## Chunk 5: verification and review (2026-11-18)

- Gates: 362 tests, `tsc`, lint clean. Model tests (21) and document helper tests (5) passed earlier in the session.
- Spatial matrix, every model asked to read the real measured page (600 × 900, filled, scrolled to the bottom): Codex 10/10, Claude Code 3/4 (`fable` out of usage credits), Antigravity 15/18 (orchestrator, flash-high, opus-low hit the 65 s limit). Every model that answered reported the clipping correctly. Raw results: `/tmp/synapse-phase4-proof/matrix-v3*.jsonl`.
- Phase review (Opus): no security findings. Fixed with regression tests: hidden-tab freeze while measuring (100 ms fallback), per-tab session key (back to one per workstation; Antigravity folder now stable inside the provider work folder), viewer jumping on resize, Fill scrollbar flicker (stable gutter), read-along word off screen, stale pan/focus after the user changed the view, history not following the workstation, unbounded history (capped at 50 turns), code blocks dropped or swallowing later blocks.
- Known limit: Fit/Fill/zoom changes the user makes during a turn reach the server only with the next turn.

## Chunk 6: workstation-first screen (2026-11-18)

- Rail `src/components/workspace/workstation-rail.tsx` (72 px / 300 px, `curve-out-r`), right panel `src/components/workspace/side-controls-panel.tsx` (`curve-out-l`, two boxes so the scroll box does not clip the curve), theme `src/lib/theme/app-theme.ts` + `src/components/brand/theme-switch.tsx` (boot script in `<head>` avoids a flash), app icon `src/app/icon.svg` (the missing favicon was the dev "1 Issue").
- PATCH `/api/workstations/[id]` takes `pinned`, `group`, `providerId`, `model` (short plain text only, unknown fields refused).
- `npm run dev` runs `scripts/dev-with-voice-helper.mjs`: app and helper in their own process groups; Ctrl+C or the app exiting stops both; the helper failing alone leaves the app up. `npm run dev:app` runs Next alone.
- Trap: saving the model from an effect overwrote a workstation's model on a fresh load (defaults and the model list arrive in any order). Now saved only after an explicit pick; regression test in `tests/components/conversation/minimal-voice-workspace.test.tsx`.
- Trap: Space was ignored whenever any button had focus, and voice mode focuses Close on open. A button now keeps Space only when focused with the keyboard (`:focus-visible`).
- Checked in Chrome on the live app: light, dark, phone width, rail, create form, Space hold-to-talk (cancelled before sending).
- Voice mode: `set_layout` now also takes `visualWidthPercent` (20–90), `fitVisualToContent` and `mascotCorner`, with `layout` optional, and returns the measured panels. The small mascot head starts bottom-left; drag it or use the arrow keys to move it to another corner. Checked in Chrome: 40% gave 40% (614 of 1536 px), fit wrapped the box around a 329 px page, and the drag snapped to the nearest corner.
- The live reply scrolled sideways because each read-along word's highlight pill overhangs its line by about 2 px. The box no longer scrolls sideways, and long words wrap.
- Review of chunk 6 (Opus): no security findings. Fixed with tests: Space ignored after clicking a button in Chrome (`:focus-visible` is true there once a key is pressed, so focus origin is now tracked by hand); keyboard users could not reach the rail over voice mode; the screen and voice mode could follow different workstations (switching now activates first and fails visibly); "forget model context" missed other models' sessions; "clear history" had no confirm; the model was saved per keystroke and before the model list settled; double Ctrl+C left servers running; a failed start hung `npm run dev`; per-workstation layout was ignored for the workstation opened on load; group names refused `, ' &`.
- Trap: `src/lib/voice/voice-screen.ts` started with `"use client"`, so the conversation and tool routes got client-reference stubs instead of its constants (`MASCOT_CORNERS is not iterable`, every voice turn 500). Removed the directive (the file already guards `window`). `tests/app/api/server-imports-no-client-modules.test.ts` walks every API route's imports and fails on any `"use client"` file.
- Real model check (Claude Code `haiku`, live route): "make the slides 40% wide" → `set_layout visualWidth 40`; "move your head to the top right" → `set_layout mascotCorner top-right`.
- Tool-choice matrix `model-tests/lib/tools/workspace-tool-choice-matrix.test.ts`: 13 spoken requests covering all 8 tools × 7 models, real CLIs and MCP bridge, fake page and screen measurement; table in `<tmp>/synapse-tool-matrix/`. First run: Claude Code haiku 13/13, sonnet 13/13; Codex gpt-6-luna 12/13 (gpt-6.2-sol no longer offered, now gpt-6.1-sol); Antigravity claude-sonnet-5-5-low 12/13, gemini-3.8-flash-low 12/13, gemini-4-argon-medium 7/13 (slow, 120 s timeouts).
- Trap: Antigravity's models call MCP tools through a generic `call_mcp_tool` and never see the schemas, so they guessed argument names; the Antigravity prompt now lists every tool's arguments, generated from `WORKSPACE_TOOLS`. Trap: misnamed arguments were silently ignored (`get_page_index {page: 21}` returned pages 1–20 again, Flash looped 20 times); every tool now refuses unknown arguments and names the real ones.
