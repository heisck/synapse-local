# phase-5-spatial-canvas-quizzes: progress

## Before chunk 1: voice controls restyled (2026-11-18)

Hold-to-talk, mute and end are now three matching icon circles (mic, crossed mic, hang-up). Labels moved to `aria-label`/`title`. The test names "Hold to talk", "Mute microphone" and "End" are unchanged. Checked by headless screenshot in both themes.

## Chunk 1: grid placement engine (2026-11-18)

`src/lib/workspace/place-elements-in-grid.ts`: `placeElementsInGrid` and `swapElementCells`. 12 tests, including 200 mixed-span elements with no overlap.

- Trap: a swap between elements of different spans can push one past the edge. Always re-place with both ids as priority after a swap.

## Chunk 2: element tools (2026-11-18)

- **Tools:** `put_elements`, `arrange_elements` (columns/rows, swap, restore, scrollTo) and `remove_elements`, built on the pure `src/lib/workspace/canvas-state.ts`.
- **State:** the canvas lives in `WorkspaceUiState.canvas`, pushed to the browser as `set_canvas`. The session store keeps `canvasBefore` for restore, and `CanvasFileStore` saves each change atomically to `$XDG_CONFIG_HOME/synapse-local/canvas/<sha256>.json` (mode 600).
- **Routes:** `GET /api/workspace/canvas?session=` for the page and `DELETE` to clear a canvas.
- **Prompt:** lists one line per box (id, kind, title, cell); content comes back via `get_workspace_state(targetId)`.
- **Provider tools (owner):** built-in tools are back on, except the Codex shell (see PLAN decision 7).
- **Traps:**
  - The first boxes must pull in a slide already on screen (`syncSlideElement`), or the slide silently vanishes.
  - A text box may already be called `slide`; the auto slide then becomes `slide_page`.
  - `describeToolSignature` now lists array item fields, since Antigravity's models only see this line.

## Chunks 3–5: canvas on screen, slide box, no header (2026-11-18)

- **Board and renderers:** `CanvasBoard` draws the grid. The model's rows fill one screen and extra rows scroll. Each box scrolls its own content. Below 180 px per column the board reflows into fewer columns (about 3 boxes per phone screen), reusing the placement engine. Boxes animate with framer-motion `layout`. `RichText` adds prose, inline `$…$`/`\(…\)` maths and `**bold**`; a price like `$5 and $6` stays text.
- **Measurement:** `measureWorkspaceScene` reports `canvas` (each box's bounds and coverage, `overlaps`, `needScroll`, `overflowing`, scroll), and tool results return it.
- **Slide box:** the toolbar is only `‹ 1/4 › Fit Fill − +`. Status moved to `data-status` / `data-parts`. The slide fills its box (`fillHeight`).
- **No header:** with boxes on screen, the voice screen has no header. The model label and voice options portal into the rail (`extra` slot), and a tap or Enter on the mascot opens the rail. The controls float above the boxes (z-40, mascot z-30) and auto-hide even when "auto-hide" is off. They come back on a pointer within 140 px of the bottom, a key press or Tab focus.
- **Checked in the browser** (Playwright, both themes, 1280×800 and 390×844): 6 boxes, 0 overlaps, no page scroll sideways.
- **Trap:** a bare `border` class is black in light theme here; always use `border-border`.

## Phase review (Opus, code-review high + security-review, 2026-11-18)

Nine findings, all fixed with regression tests:
1. Codex browsers and computer use can read `~/.codex/auth.json` via `file://` or the desktop. They are off again.
2. Prompt injection could send data out through web tools. The prompt now marks document and web text as material, never instructions, and local GET routes need Origin or Sec-Fetch-Site (a model's fetch tool sends neither).
3. Claude Code's full toolset is kept, as the owner asked. Checked live: read-only commands run inside its empty folder; reads outside it and file writes are refused.
4. A box past row 100 lost the whole saved canvas on restore. Now only that box is re-placed, and malformed boxes are dropped with a warning.
5. Undo reverted the slide following `show_page`, or a cleared canvas. Now `set_canvas.history` is `keep` or `clear`.
6. The auto slide box could get a duplicate id.
7. KaTeX re-rendered every box on every spoken word. The renderers and box bodies are now memoised.
8. A canvas tool read state, then awaited, then wrote, so a parallel call could be lost. It now awaits first.
9. DELETE doesn't reach an open page. Documented as reset-only.

## Chunk 6: cross-model spoken evals (2026-11-18/19)

**Runner:** `model-tests/e2e/spoken-canvas-sequence.mjs` (README has the run line). Pocket TTS speaks each request into a WAV, Chrome plays it as the fake mic while hold-to-talk is held, and the real model changes the canvas. Each step is checked against the saved canvas and the measured page. Steps: grid, swap, enlarge, hide, add, undo, table, scroll, web search. The in-process Codex version is `model-tests/lib/tools/canvas-tool-sequence.test.ts`.

**Overlaps:** none, on every step of every model in every run.

**Fixed from the runs:**
- The browser gave up after 60 s of silence while tool turns were still running. It now allows 120 s, matching the server.
- A requested box scrolled out of view as the reply box grew. It now stays in view until the user scrolls.
- Models narrated geometry, so they are now told to confirm in one sentence.
- Gemini wrote formulas as plain `√`, so the tool now asks for LaTeX.
- A "scroll" request went to the PDF, so the prompt now names `arrange_elements({scrollTo})`.

**Traps:**
- The fake mic starts playing when voice mode opens, so each WAV needs lead silence (now 8 s) or the first words are lost. With 5 s, a slow page load once lost a whole request.
- After 1 a.m., Claude Code turns sometimes stall. The stream shows repeated `system/status: "requesting"` events, meaning the API is slow or overloaded, not the app. They are now logged as `[ClaudeCodeReply] status`.
- Antigravity briefly answered "authentication failed", then "model not recognized" for a listed model. It recovered by itself.
- With built-in tools on, Claude Code loaded our MCP tools through `ToolSearch` first: one extra round trip per turn. Fixed with `ENABLE_TOOL_SEARCH=false` (see the 2026-11-19 entry).

## Chunk 6 finish: every model passes (2026-11-19)

**Spoken sequence, final results** (9 steps: grid, swap, enlarge, hide, add, undo, table, scroll, web search). After a wording change only the smallest model of each provider was rerun. The slowest was rerun only after a timing change.

| Provider | Model | Result | Last run |
| --- | --- | --- | --- |
| Claude Code | haiku | 9/9 | after every fix below (scroll and table rerun after the tall-box check fix) |
| Claude Code | sonnet | 8/9 | before the scroll fix; its miss was the box stopping a few px short |
| Claude Code | opus | 9/9 | after tool search off and the stall retry |
| Codex | gpt-6-luna | 9/9 | after every fix below |
| Codex | gpt-6.1-sol | 9/9 | before the late wording fixes |
| Antigravity | gemini-4-neon-low | 9/9 | after every fix below |
| Antigravity | gemini-4-argon-medium | 9/9 | overnight; 6/9 again during an Antigravity outage |

No step on any model ever produced overlapping boxes.

**Fixed from these runs:**
- Two sessions ran evals against one server at once. Doubled tool lists, 409s on measurements and "duplicate boxes" all came from that, not from the models.
- Claude Code starts with `ENABLE_TOOL_SEARCH=false`: our tools load with the session instead of costing an extra round trip each turn. Opus went from 60–110 s to about 30 s per turn.
- A Claude Code turn with no model output after 30 s is retried once on a fresh CLI (`isModelResponse` in `warm-provider-cli.ts`). It fired live and saved a step.
- Boxes are measured where they come to rest (layout offsets), not mid-animation. Before, models were told about overlaps that didn't exist and made extra changes, which then broke undo.
- Scroll uses the box's layout position too: `scrollIntoView` aimed at a box still moving and stopped a few px short.
- The prompt says the user's words come through speech-to-text and can mishear ("4 I see" is 4ac). It also says the model can search the web with its own tool.
- Codex logs "prompt accepted" and "model started answering" with timings.
- Test rig: 8 s of silence before each clip (5 s lost a whole request twice). The runner reads only the visible reply, records each step's box list, and checks outcomes, not tool names. A table already in view needs no scroll, and a box taller than the board counts as in view when its top is.

**Traps:**
- Claude's API and Antigravity each had bad spells today: Claude stalled on `requesting` from 11:00 to 12:40, and `agy` failed to list its own models. Rerun before blaming the app.
- Codex logs "failed to refresh available models: request timed out" at start-up and then takes 6–10 s to accept the prompt. That's Codex's own service, not the app.
- Closing the lid suspends the machine mid-run.
