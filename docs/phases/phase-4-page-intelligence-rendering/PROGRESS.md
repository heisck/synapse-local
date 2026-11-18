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
