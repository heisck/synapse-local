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

## Chunk 7: widget catalogue and `ui` boxes (2026-12-08)

- A `ui` box holds a json-render spec built from our catalogue (`src/lib/widgets/widget-catalog.ts`): 17 components drawn with shadcn primitives (`src/components/widgets/widget-registry.tsx`).
- `checkWidgetSpec` fills in missing `children`, applies json-render's lossless fixes, then checks structure, types, props, actions and `$computed` names. Each problem comes back as one plain line. Unknown props are dropped and reported in `notes`.
- `textSize` scales a whole box with CSS `zoom`.
- `PUT /api/workspace/canvas` loads a saved canvas, so `model-tests/e2e/show-canvas-in-browser.mjs` can show any canvas in the real app without a model.
- Browser check: `model-tests/e2e/canvases/stack-widget.json` in both themes. Push, Pop and tabs work by clicking, the stack size updates live, and the page shows no widget or page errors.
- **Traps:**
  - json-render wraps each element in its own error boundary, which only logs and draws nothing, so the model never heard that a part broke. Every catalogue component now sits in our own boundary that writes `data-widget-error`, and the measurement reads that.
  - State paths index lists only by number (`getByPath` uses `parseInt`), so `${/stack/length}` is empty. Added `$computed` helpers: count, sum, min, max, first, last, join.
  - `removeState` needs an index, so a stack pop had no way to say "the last one". Added `popState`, `shiftState` and `incrementState`.
  - The shadcn CLI imported `cn` from an unrelated npm package called `cn` instead of `@/lib/utils`, and left out `class-variance-authority`. Fixed both by hand.
  - Tab buttons have role `tab`, not `button`, in Playwright.
- The test workstation `ws-ea36ecf6` ("Eval test page", `model-tests/e2e/fixtures/blank-page.png`) keeps test runs off the owner's real canvases.

## Chunk 8: media and data components (2026-12-08)

- Five components joined the catalogue: Image, Video, Chart (Recharts), Diagram (React Flow plus our layered layout) and Quiz. Each can also be its own box kind (`image`, `video`, `chart`, `diagram`, `quiz`), with `data` holding that component's props.
- Text boxes render `[text](https://...)` links, which open in a new tab with `noopener noreferrer`.
- URL checks (`check-media-url.ts`) allow only https on a public host. `put_elements` asks YouTube's oEmbed endpoint about every YouTube id before reading the canvas, so the network wait can't lose a change made by another call running alongside.
- The measurement waits up to 4 s for images and video files, then lists broken ones under `problems`.
- Chart colours are the dataviz reference palette (`--chart-1..8`, with dark steps). Scatter charts are capped at 3 series and pies at 8 slices, per its all-pairs rule.
- Browser check: `model-tests/e2e/canvases/media-and-data.json` in both themes.
  - The heart image, chart, BFS diagram, quiz feedback and video all draw.
  - The dead image is reported as `Image could not load: …`.
- **Traps:**
  - oEmbed said yes to a music video (`dQw4w9WgXcQ`) that still shows "This video is unavailable" when embedded, with or without the sandbox and on either domain. A page can't look inside a YouTube frame, so this can't be detected. The component description steers the model to educational channels. `jNQXAC9IVRw` embeds fine.
  - A made-up YouTube id gets 400 from oEmbed, not 404. Both count as "does not exist".
  - Transparent Wikimedia diagrams have black labels, which were unreadable on the dark theme. Images now sit on a white backdrop.
  - Recharts sorts legends alphabetically by default. `itemSorter={null}` keeps series order, so colour order matches the data.
  - Importing React Flow's CSS from a component made vitest load the Tailwind PostCSS plugin and fail. It is now imported once in `globals.css`. A global rule hiding its handles never applied, so they are hidden through React Flow's own `--xy-handle-*` variables.
  - **The owner uses the same dev server during runs.** `treat-as-active-workstation.mjs` answers only the test browser's `GET /api/workstations` with the test workstation marked active, so the server's active workstation is never switched. Warm CLI workers are reused only for the same session id, so test turns can't mix with the owner's.

## Chunk 9: custom widgets (2026-12-08)

- New box kind `widget`: the model writes HTML with inline `<style>` and `<script>` in `content`. Its limit is `WIDGET_HTML_MAX_CHARS` (30,000) instead of 8,000, and an empty widget is refused.
- `buildWidgetDocument` puts these in `<head>`, ahead of anything the model writes:
  - the CSP: `default-src 'none'`, `connect-src 'none'`, only inline scripts, pictures and media from https;
  - the theme variables, cleaned so they can't close the style block;
  - styled defaults for buttons, inputs and tables;
  - the runtime: `synapse.send`, `synapse.on`, error, rejection and CSP-violation reporting, a size report, and an in-memory `localStorage`.
- `WidgetFrame` runs the document in an iframe with `sandbox="allow-scripts allow-forms"` (opaque origin, no popups, no top navigation).
  - It accepts a message only when `event.source` is that iframe's own window, and only once `readWidgetMessage` has checked and trimmed it.
  - Errors show under the widget as `data-widget-error`, so they reach the model through the measurement. They are tied to their document, so corrected HTML starts clean.
  - The widget registers with `live-widgets`, which lists the commands it accepts and passes commands into the iframe.
- Browser check: `model-tests/e2e/canvases/custom-widget.json` (a bubble sort) in both themes.
  - Step sorts the bars, the storage shim works and the colours follow the theme.
  - A thrown error reports `script error: Uncaught ReferenceError … (line 60)`.
  - `fetch` to an outside host is blocked and reported as `Blocked by the widget sandbox: connect-src …`.
- **Traps:**
  - An iframe's overflow can't be read from the page, so the widget reports its own scroll size and the frame marks `data-widget-overflow` for the measurement.
  - Calling setState in the effect to clear old errors broke lint's `set-state-in-effect` rule. Keying the error list by document avoids it.

## Chunk 10: learner clicks reach the model; control_element timed to speech (2026-12-08)

- `widget-events.ts` turns three things into a turn for the model: a catalogue `tell_tutor` button, a finished quiz, and `synapse.send` from a widget.
  - The model sees `(Not spoken: the learner used box "id" on screen.) text`; the learner sees only the text.
  - Guards:
    - a trusted pointerdown or keydown inside that same box in the last 10 s, or (for a widget's iframe) the iframe has focus and the browser reports a user gesture;
    - at most one every 5 s;
    - at most 300 characters;
    - during a turn, the latest event waits and is sent when the tutor is listening again (decision 13 said drop; a finished quiz must not be lost).
- The new tool `control_element` sets state paths in a `ui` box or sends a command to a widget's `synapse.on`. It is checked server-side: the box must be shown, of the right kind, with ≤12 paths and ≤2,000 characters.
  - The browser holds each control in `SpeechTimedControls` until the audio has played the speech chunk that holds the words said before the call. `SpeechFeed.takenUpTo` says how far each chunk reaches.
  - Anything still held runs when the turn ends or the voice fails.
- Resolved props are checked against the catalogue on every render, because values from state skip the spec check. A bad value shows `X got a bad value: path: reason` instead of crashing.
  - `highlight` takes one index or a list.
- Browser check: `model-tests/e2e/canvases/learner-events.json`, with a scripted reply (the test page answers `/api/conversation/stream` itself; no model is called).
  - Both clicks reached the tutor. The widget's own timer message was refused.
  - Controls were held at 6158 ms, first audio played at 6545 ms, and they ran at audio 2.73 s and 4.13 s, as the voice reached each point. The highlight and the widget's `marked 7` both showed.
- **Traps:**
  - `navigator.userActivation` alone was not enough. The click on "Voice mode" 3 s earlier let a widget's timer message through, so the click must be inside that box.
  - A number in `highlight` (the very example in the tool description) crashed ArrayView.

## Chunk 11: choosing the medium, plus evals (2026-12-08)

- `src/lib/tools/teaching-prompt.ts` is the teaching prompt (decision 15). The eval is `model-tests/e2e/spoken-teaching-sequence.mjs`: set 1 has 11 steps, `SET=2` has 8 other subjects. The model is never told which medium to use; each step checks what it built.
  - `quizclick` has no words. The harness answers the quiz by clicking, and the finished quiz must reach the tutor as a turn that gets a reply.
- Runs use an isolated copy of the app on :3001, synced with rsync, with its own workstation list (`SYNAPSE_WORKSTATIONS_PATH`) and its own voice helper started for :3001. `HELPER_ORIGIN` tells `share-voice-helper.mjs` which origin that helper accepts.
- **Fixed from the runs:**
  - Every topic's boxes stayed on screen and were squeezed into one screen, so a chart or a picture got a 140 px row and was cut off. Now rows with no box take no space, a row is at least 220 px, and the prompt hides the earlier topic's boxes when a new topic starts.
  - The floating mascot covered the first words of the reply. The reply box now keeps that corner clear.
  - A picture that fails once is tried again after 1.5 s before it is called broken. Wikimedia briefly refused one during a run, and the same URL loaded fine a minute later.
  - A value from state that resolves to nothing (state not set yet) now counts as not given instead of "bad value". `min`/`max`/`sum` also accept a single number. Luna's binary search drew an error on its first frame because of this.
  - A refused change now says "Nothing changed on screen: fix this and call it again now". Luna stopped after one refusal and only talked. The log lists the refused spec's element keys.
  - Short content in a box that fits on one screen sits in its middle, not at the top of an empty box. It stays top-aligned in a box taller than the screen, so it is never below the fold. Checked in both themes on a private server.
  - Prompt wording:
    - "the writing is too small" means `textSize`;
    - a quiz is always the Quiz box;
    - a ranking is not a quick fact, so it gets a chart;
    - "how do I … in CSS" gets a lab;
    - a real movement gets a video before any step-through;
    - the box title is not repeated inside the box.
- **Results, first full round** (2026-12-08). Every set ran on the prompt from before the fixes below. Haiku set 1 was run twice.

  | Model | Set 1 (11 steps) | Set 2 (8 steps) | Misses |
  | --- | --- | --- | --- |
  | Claude Code haiku | 9/11; rerun 8 of 10 before a harness crash | 8/8 | video (built a step-through instead), bigger (made the slide box taller), quiz (built one from buttons) |
  | Codex gpt-6-luna | 9/11 | 6/8 | padding (code and text boxes, no lab), chart (spoke only), colours (stopped after a refused spec), fractions (spoke only) |
  | Antigravity gemini-4-hydrogen-low | 6/11 | 3/8 | point (said it, no call), heart (drew a widget, no picture), video (spoke only), quiz (buttons), dead controls in colours, binary and loop |

- **Hydrogen guesses the ui format.** It wrote `"$high"` and `rgb($r, $g, $b)` as plain text, `{"$state": "step"}` without the slash, sliders with fixed numbers and buttons with no `on`. The labs looked right and did nothing. The spec checker now fixes a path missing its slash. It refuses a Button with no `on.press`, a Slider or Switch that isn't `$bindState`, and `$name` shown as text when `name` is a state key. Each refusal gives the right form, and the "Nothing changed" note asks for a retry.
- **The second round, with every fix, was stopped after 3 haiku steps.** At 19:53 the owner opened the eval app on :3001 and added their own workstation ("SOP"). The server sends tool calls to its own active workstation, so test turns changed the owner's canvas: `stack_demo` ("A pile of plates") was added, and two boxes there were hidden. Those were "A leaf's kitchen" (likely from hydrogen's plants step) and "Fetch, decode, execute". The harness now stops (exit 2) unless the test workstation is the server's only, active one, checked before every step.
- **Traps:**
  - The voice helper refused the test browser (403) because the shim presented :3000. With no speech, `control_element` steps can't be judged, so check the helper log before trusting a run.
  - `pkill -f <script name>` also matched the shell running it. A killed run kept writing into the next run's log, so stop runs by pid.
  - The reply box holds a screen-reader copy of the words next to the visible ones, so `textContent` reads every reply twice. That is not an app bug.
  - Haiku has web search but never used it in any step. It answers "how does the heart pump" with a step-through ui instead of a video. Wikimedia Commons videos were checked as an alternative: the results for the heart were research clips, not teaching videos.

## Phase review of chunks 7–11 (2026-12-08)

One Opus agent ran the code and security review over the uncommitted range. All 8 findings were fixed, each with a regression test:

1. **High:** image, video, chart, diagram and quiz boxes were dropped when a saved canvas was read back (restart, or GET then PUT). The stored one-component spec was wrapped a second time. It is now recognised as a spec.
2. **Security:** a widget could navigate its own frame to an outside page that has no CSP. That request can't be blocked (decision 12). After it, the frame's messages are ignored and the frame is reset; a second escape stops the widget.
3. `watch` bindings were never checked and could loop forever or start turns the learner didn't ask for. They are refused.
4. The YouTube check was skipped when an update left out the box kind. A Video url that comes from state is refused.
5. Turning a long widget into a text box kept HTML past the text limit. The limit now applies to the content the box ends up with.
6. After the voice failed, controls waited for the end of the turn. They now run at once.
7. A control sent before a box or widget was ready was lost. It now waits (3 s for the box, 5 s for the widget's "ready").
8. A component crash stayed visible after its state was fixed. Its error boundary now retries when the props change.

## Chunk 12: quiz after each topic, guided problem solving, and a screen that never scrolls (2026-12-08)

- **Built:**
  - A "Quiz after each topic" switch in the voice menu (on by default, stored with the screen settings). Each turn sends it, and the prompt says either to quiz when a topic ends or to quiz only on request.
  - Guided solving: the problem goes on screen and the tutor checks each step the learner says. A right step goes into a Working box; a wrong one gets a hint, never the answer. The full solution comes on request or after two hints.
  - Eval `SET=3` carries one conversation across steps (the browser's saved session).
- **Owner feedback after using the SOP workstation**, also built here:
  - The board never scrolls on a full-width screen: empty rows are dropped and the rest share the screen (`packUsedRows`), and content scales to fill its box (`FitContentToBox`, `nextFitScale`). Checked in Chromium with the owner's layout: the board was 653 px tall with 653 px of content, and neither box scrolled.
  - Prompt: "EXPLAIN BY SHOWING" (draw the thing working, and every control makes something visible happen; no empty boxes to fill in) and "THE SCREEN IS YOUR WHOLE SPACE" (1–3 rows; hide or replace boxes instead of adding rows).
- **Antigravity sees tool descriptions now.** Its models call our tools through a generic `call_mcp_tool` and only got argument names, so hydrogen never saw the ui spec format or the lab example. The prompt now carries each tool's description too (about 9,000 characters in all, 6,932 of them `put_elements`).
- **Round 2 so far** (prompt before chunk 12): haiku set 1 scored 10/11. The miss was video again: it built a pump lab and didn't search. Haiku doesn't use web search, so videos need a search tool of our own; not built.
- **Traps:**
  - In the test browser, a `fetchImpl` mock needs `vi.mocked(...)` before `.mock.calls`, or tsc fails.
  - Writing a ref during render fails lint (`react-hooks/refs`); write it in a layout effect.

## Chunk 13: talker turn (2026-12-08)

- **Built:**
  - `role: "talker"` on the conversation route. The talker runs the smallest model with no screen tools and the talker prompt, but still sees the document and the screen.
  - `createTalkerBriefSplitter` keeps `<brief>…</brief>` out of the spoken text, even when the tag is split across stream chunks. The route sends it as a `brief` event before `done`; "nothing to build" becomes `null`.
- **Live, haiku** (`model-tests/lib/conversation/talker-turn.test.ts`, 3/3 passed), run while the teaching eval was also using haiku:

  | Prompt | First text | Total | Result |
  | --- | --- | --- | --- |
  | "What is a register in a computer?" | 3,076 ms | 4,276 ms | Briefed a labelled processor diagram and a step-through of 2 + 3 |
  | "Hi! How are you today?" | 6,529 ms | 6,844 ms | No brief |
  | "Help me solve 2x plus 3 equals 11." | 7,951 ms | 8,801 ms | Asked for the first step, no answer given |

- **Measured again with haiku otherwise idle:** first text 3,339 / 2,490 / 2,056 / 2,536 ms on a new CLI process. A follow-up on the reused process came at 1,868 ms and still remembered the stack. Done-when met: the 6–8 s above came from sharing haiku with the running eval.

## Chunk 14: builder after the talker (2026-12-08)

- **Built:** "Fast replies (two models)" in the voice menu, off by default.
  - With it on, a turn streams the talker on the provider's smallest model, then, if it sent a brief, the learner's model with `describeBuilderTask`. Both feed one speech queue, so the builder's few sentences follow the talker's answer.
  - Decision 16 changed: no third "explain" turn. The builder explains what it built.
- **Tests:** the voice screen sends the talker request first (`role: "talker"`, haiku), then the builder (its own model, with the brief and the talker's words), and speaks them in that order.
- **Then fixed:**
  - The talker's conversation id is saved per workspace and provider (`synapse-local-talker-session:…`), so a reload keeps its memory.
  - A builder failure after the talker spoke is said aloud ("I couldn't put that on the screen just now"), logged as an error, and doesn't replace the answer with an error screen.
- Not yet run on a real model (chunk 15).

## Fixes found while the eval ran (2026-12-08)

- **Every follow-up turn saw an old screen.** The screen and document descriptions lived in the system prompt. A reused Claude Code process keeps the system prompt it started with, and Codex and Antigravity send their instructions only when a conversation starts. So from the second turn on, the model's picture of the screen was frozen: boxes the learner hid, a page they turned, the quiz switch. Now each turn's message starts with `[Now: document, canvas]` (`describeWorkspaceNow`). The system prompts are fixed text, and Claude Code and Codex start a new warm process when that text changes (`fingerprintSystemPrompt` in the reuse key).
- **`let top = …` killed a widget.** In haiku's falling-balls demo the script threw "Identifier 'top' has already been declared" (a fixed window property). The model was told and didn't fix it. Scripts that declare `top`, `window`, `document` or `location` now get their own block (`scopeScriptsThatRedeclareWindowNames`). Checked in Chromium: the script as written crashes and its button does nothing; scoped, it runs and the `onclick` still reaches the function.
- **Round 2 results** (the prompt from before chunk 12; Antigravity had its tool descriptions from set 1 on):

  | Model | Set 1 (11) | Set 2 (8) | Round 1 | Misses |
  | --- | --- | --- | --- | --- |
  | Claude Code haiku | 10 | 5 | 9, 8 | video; loop, fractions, plants |
  | Codex gpt-6-luna | 6 | 4 | 9, 6 | heart, padding, chart, quiz (+quizclick); cell, loop, fractions, plants |
  | Antigravity gemini-4-hydrogen-low | 9 | 8 | 6, 3 | stack, heart |

  - Hydrogen gained 8 steps once it could read the tool descriptions.
  - Luna answered 5 of its 19 steps aloud with no tool call and no error. Its padding and chart steps did that in both rounds.
  - One run per step, so a swing of 2–3 steps is within noise.
- **Scaling with a growing widget, checked in Chromium:** a stack widget pushed from 3 to 9 items shrank from 1.45× to 0.82×. Before the fix it settled about 20 px too tall after every push and scrolled. Overflowing content now shrinks by the whole gap at once; growing stays cautious. After the fix it scrolled 0 px at every size.
- **The mascot covered the bottom-left box** when no reply box was showing (it hid "Stack size"). The board now keeps a strip clear under the boxes in that case (`mb-16`). Padding didn't work, because row heights are measured from the padded height.
- The teaching eval now records `firstSpeechMs`: from the turn request to the first speech request, the silence the learner sits through.
- **Sentences glued across a tool call** ("a short quiz.Great. Two questions", "bigger.I've made"): Claude Code starts a new text block after each tool call, and its deltas carry no leading space. Checked on a live haiku stream: each block opens with `content_block_start` and `content_block.type: "text"`. The parser turns that into a single space; the speech feed drops it at the start of a reply.
- **Round 3, haiku set 3 (chunk 12): 5/5.** Queue lab, a quiz when the learner said "I get queues now", the problem on screen without the answer, the right step added to Working and the next one asked for, and x = 4 only after "just show me".
- **Chunk 12 done.** Set 3 passed on haiku (above), and both switches were checked in Chromium. In the side panel's options, "Quiz after each topic" off and "Fast replies (two models)" on are saved. The next turn sent the talker request (`role: "talker"`, haiku) and then the builder, both with `quizAfterTopic: false`. The turn before the switch sent one request with `quizAfterTopic: true`. With boxes on screen, the options live in the side panel the mascot opens, not behind the "…" menu.
- **Numbered picture keys were half made up.** In round 3, haiku showed "Heart numlabels.svg" with a key for 1–6 only, while the picture has 13 numbers. Commons holds the full key in the description, but we cut every description at 160 characters, which kept only the first few items. Now `readImageDescription` keeps list items apart and numbers `<ol>` items. When a description holds a numbered key, it is kept up to 700 characters. The find_images tool and the teaching rule both say to copy every number from the description.
- **A lone box left half the screen empty.** Haiku placed the padding demo in the left half and nothing beside it. Now a box that shares none of its rows with another box spans every column (`widenBoxesAloneInTheirRows`, full-width layout only). Checked in Chromium: a lone stack box filled the width and still scrolled 0 px from 3 to 9 items.
- **Widgets now fill their box like other boxes.** A widget lays itself out inside its own frame, out of reach of the board's scaling, so haiku's blood-flow widget used the top half of its box. Each widget page now runs `widgetFitScript`. It applies the same `nextFitScale` rule, copied in from the function's own source, and a test checks the copy behaves the same. It zooms the body between 0.7× and 1.5×. It remembers the scale at which content spilled sideways, so growing and shrinking can't take turns. Checked in Chromium on a lone full-width widget at 1175×539. Small content went to 1.5×, a canvas drawn at the frame's width went to 1.5× with no sideways spill, and 30 tall rows went to 0.7× and scrolled inside. All three were steady 1.5 s later. Trap: in standards mode the body's rect height is its shown height, and `scrollWidth` vs `clientWidth` shows content that doesn't narrow.
- **The full-size mascot covered the reply** when haiku hid the document page (as now taught) before any teaching text arrived. The mascot was kept small only while teaching text or the page was showing. Now it also stays small while boxes are on screen.
- **Widget text unreadable in the dark theme.** Haiku's binary-search widget used `#334155`-style text on the dark board. Two fixes: the widget instructions now say to colour text only with the theme variables, and widget pages run `readableTextScript`. That script turns text below 3:1 contrast against its real background black or white, whichever reads better, and checks again (at most every 300 ms) when the widget changes. SVG is skipped. Checked in dark Chromium: grey text on the board turned white on load and after a click changed it, and dark text on light-blue tiles was left alone.
- **Picture search timed out on half the searches** (10 of 21 in round 3's eval log, in runs of three), so haiku drew an animal cell instead of finding one and set 2's `cell` step failed. Successful searches took 0.1–5.1 s against a 6 s limit. From an idle machine the same search takes about 1.2 s, with or without the description metadata, so the metadata is not the slow part. The limit is now 10 s, and found pictures are remembered per search (ignoring case and spacing) for an hour. Failed searches are not remembered.
- **Microphone errors in plain words.** A mic that wouldn't start showed the browser's raw message, such as a bare red "Not supported" in headless Chromium. `describeMicError` now turns the common DOMException names (blocked, none found, busy, unsupported browser, bad settings) into what to do next. Any other error keeps its own message.
- **No silent wait in fast replies.** While the learner's model builds after the talker has answered, a small "Putting it on screen…" pill (`role="status"`) shows at the top. It is portalled to the body so nothing shifts, and it clears when the builder ends, fails or is interrupted.
- **"Thinking…" no longer rescales the boxes every turn.** Over boxes, the activity line sat above the board, so every turn shrank the board and then grew it back, and the boxes rescaled twice. With boxes on screen it now floats at the top in the same pill as "Putting it on screen…". It keeps `data-testid="voice-activity"`, so the evals' end-of-turn wait now also covers the builder in fast replies. Checked in Chromium: 2.5 s after the turn, the board scrolled 0 and the box started at the board's top.
- **Contrast net: AA thresholds and SVG labels.** The first version used 3:1, and `#666` on the dark board measures 3.15:1, so dim grey labels passed. The net now uses WCAG AA: 4.5:1, or 3:1 for large text. It also checks SVG text against the topmost filled shape under its centre, else what's behind the SVG, and leaves text over a gradient alone. Checked in dark Chromium: a grey label on the board turned white, while dark text on a light shape, text over a gradient and readable text were kept. The theme's own styles (muted, label, stat, card, both button kinds) were kept in both themes.

- **Chunk 16: boxes grow into empty space.** `growBoxesIntoEmptyCells` replaces `widenBoxesAloneInTheirRows`. The board now fills itself in two ways:
  - Boxes that sit side by side in the same rows share the full width, in the ratio the model gave them.
  - Every other box grows right, then left, then down, then up, into cells no other box uses.
  - So a 2×2 grid with three boxes no longer leaves a hole, and a short box beside a tall one fills the space under it.
  - A test of 200 random layouts finds no overlap and no box leaving the grid.
  - The zoom limit for content that is too small rose from 1.5× to 2×.
  - Inside a box filled by one picture, chart or diagram, the picture is no longer capped at 60vh, and charts and diagrams drop their fixed minimum height (`[data-fill-box]`).
  - **Trap:** the board's `placed` needs `{cells, rows}`. Returning the bare map broke 12 board tests.
  - **Still to do:** the server keeps the model's raw cells, so `describeCanvas` reports the grid before it grows. Chunk 17 sends the layout as drawn.
- **Chunk 17: the screen in words.** After put_elements, arrange_elements and remove_elements, the result now carries `screen` (`describeScreenLayout`) in place of the raw `layout` rectangles. It holds:
  - a verdict, `fine` or `fix`;
  - the board's size and shape, and each box's size in pixels;
  - problems, each with what to do: a box cut off even at the smallest text, a box under 220×130 px, a box partly off screen, overlaps, and widget errors;
  - advice: a box that looks mostly empty even at 2× (content under 50% of its height), and more than four boxes on screen.
  - get_workspace_state adds the same `screen`.
  - The browser sends the board's size with each turn (`workspaceView.board`, checked to be 1–20,000 px). `[Now:]` then says, for example, "Screen for boxes: 1200×600 px (wide, 2.0:1)", plus a cell's size for the rows in use, or that a narrow screen stacks the boxes. The board size is not stored in the session's view.
  - The prompt tells the model to plan for the screen's shape and to fix a `fix` verdict before finishing.
  - The "scroll the screen to a box" line contradicted "never scrolls" and was dropped from the system prompt. The tool still takes `scrollTo` for narrow screens.
  - `CANVAS_GAP_PX` and `MIN_COLUMN_PX` moved to `fit-canvas-to-screen.ts`, so server code can use the board's rules without importing a client component.
  - **Checked in Chromium (1280×800):** a 2×2 grid with three text boxes drew the third box at 1201×281 px across both columns, with no hole. Each one-line box reported `fitScale` 2 and `contentFill` 0.2, which is the "looks mostly empty" advice case.
- **The localStorage SecurityError was the eval harness, not the app.**
  - Playwright's `addInitScript` runs in every frame, sandboxed widget frames included.
  - `FAST=1`'s script wrote `localStorage` with no guard, so every widget frame threw. The harness counted those errors against the model.
  - That is why only fast runs showed it: haiku fast 4 steps, luna fast 9, normal runs 0. It also explains why it appeared on steps whose own box was a picture: a widget from an earlier step was still on screen.
  - Both init scripts now return early outside the top window.
  - Checked in Chromium: unguarded, a sandboxed frame threw the exact SecurityError; guarded, no error.
  - The widget runtime now reports a failure to set up its in-memory storage instead of swallowing it.
  - Fast-run pass rates from round 4 need a re-run before chunk 15 is decided.
- **Chunk 18: checks before drawing.** A widget whose script does not compile is refused before the learner sees it, with the script and line ("script 2, line 3 does not compile: Unexpected token '{'"). The check uses `node:vm`, which compiles without running, so a loop or a throw is not run. A script loaded from a file is refused too, because the sandbox blocks it. Notes, which still draw:
  - network use (fetch, links, imports);
  - `100vh`/`100vw`;
  - a page where the learner types and nothing is drawn (no svg or canvas);
  - a ui spec whose controls only change words;
  - a text box over 4 prose lines (table rows don't count).

  Named layouts are on hold: growth plus the board size cover the need, so they wait on the round 4 layout score.
- **Chunk 19: text version of every box, and the number check.**
  - `describeBoxAsText` builds what a box says from its content, in code:
    - prose without its Markdown;
    - a spec's words from the root down, with state values filled in;
    - a widget's visible words, without its scripts;
    - a picture's alt and caption.
  - Where that text is used:
    - It shows under the error when a catalogue box fails to draw.
    - `[Now:]` quotes up to 90 characters of each shown box (decision 2 now says so). The talker has no tools, and this way it knows what is on screen.
    - `get_workspace_state` quotes up to 200.
  - `findBrokenValues` looks for shown `NaN`, `Infinity` and `[object Object]`, plus `undefined` or `null` where a value goes ("Score: undefined"). It skips code, maths, monospace and hidden text.
    - **Widget pages:** the page runs the check at load and whenever it changes (at most every 400 ms) and posts the list.
    - **Other boxes:** the measurement reads them directly.
    - **The verdict:** a hit turns it to fix.
  - **Checked in Chromium on :3917.** A widget whose button writes `'Total: ' + (Number('x') + 1)` reported `NaN in "Total: NaN"` after the click and nothing before it. A text box's "Score: undefined" sits in sans-serif text inside `[data-canvas-content]`, where the measurement reads it.
  - **Trap:** jsdom has no layout, so the hidden-text check uses computed `display` and `visibility` and the `hidden` attribute, not `getClientRects`.
- **Chunk 20: the owner's teaching rules, and the talker picks the medium.**
  - `MEDIUM_BY_CONTENT` lists 12 pairings in one place, and both prompts print it. Some of them:
    - hierarchy: tree or ladder;
    - process: step-through;
    - code that runs: code trace;
    - maths: worked example;
    - confusable ideas: side by side;
    - plain fact: one sentence.
  - New rules in the teaching prompt:
    - CONNECTED LEARNING: a running story, a two-column analogy table, memory anchors made from letters in the term;
    - be brief;
    - how to build a code trace, a worked example and a tree or ladder.
    - "Tabs to compare" is now "side by side".
  - Quizzes now come after each part (1 or 2 MCQs) and at the end of each topic (2 or 3).
  - The talker's brief now starts `medium: …`. `readBriefMedium` reads it, and `describeBuilderTask` adds `[Medium: …]` for the builder.
  - Prompt sizes, measured:
    - teaching: 7,630 → 9,261 characters;
    - talker: 1,794 → 2,145 characters.
  - Exam parts are left out, as the owner asked.
- **Chunk 21 (part 1): picture ranking.** `rankImagesForQuery` searches 12 pictures and returns the best 4.
  - **Order:**
    - most search words in the title and description first (singulars count);
    - pictures holding none are dropped when another holds one;
    - pictures with marks against them come later: an unasked map, flag, logo or scan, or an operation or dissection (2 each); labels in another language (1); small, under 600 px (1);
    - one picture per title family.
  - **New fields** on each picture: `matches` (which search words it holds) and `shape` (for picking the box).
  - **Live Commons searches:** for "heart valves" the surgery photo and the Spanish diagram dropped out of the top 4. For "mitochondria structure" the 4 copies of one artwork became 1, which leaves a single result. Text can't tell a good diagram from a poor one, so part 2 (showing the model the thumbnails) is still open.
  - **Openverse checked and not added:** it answered in about 1.5 s, but its top 5 for "mitochondria" and "heart valves" were mostly Flickr photos, not teaching diagrams.
- **Chunk 21 (part 2): the model sees the pictures.**
  - **Thumbnails:** `find_images` attaches a 330 px copy of each of its 4 pictures and numbers them (`picture: n`). A search plus its thumbnails took 0.6 to 1.7 s, and thumbnails were 11 to 95 KB.
  - **Traps learnt (2026-12-09):**
    - Commons refuses non-standard widths: 320 px gave a 400, while 250 and 330 worked.
    - A picture smaller than 960 px comes back as its original file, so its thumbnail URL is built and the original is the fallback. A 750 px map original was 312 KB, over the 300 KB cap.
    - Codex 0.174 drops `inputImage` in a dynamic tool result. With one picture, luna said none came back; with two, it invented "an ornate scene". The same picture in a user message was read down to its labels. The fix is `turn/steer` with the pictures, sent before the text-only result.
    - See-through PNG diagrams reach the model as black on black. Codex called a tree "a lever escapement mechanism". The fix flattens pictures onto white with sharp, which is now a direct dependency (0.35.6).
  - **Ranking additions:**
    - any two-letter language code ends a name ("as", "ku", "gl", "zh-hans"), but not "en" or English words;
    - language names ("- Persian");
    - language copies of one diagram count as one family;
    - years and long ID numbers no longer split a family, while short step numbers ("delete 3") still do.
  - **Real-model check:** two pictures with blank titles, a tree first and a heart second.

    | Provider | Runs passed |
    | --- | --- |
    | haiku | 3 of 3 |
    | luna | 3 of 3 |
    | hydrogen-low | 1 of 1 |

    A pass means the model picked picture 2 as the heart and named picture 1 as a tree or diagram.
  - **Flaky test fixed:** the canvas route test deleted its folder while a canvas save was still writing (ENOTEMPTY). `CanvasFileStore.settled()` now waits for pending saves. After the fix it passed 8 of 8 runs.
- **Chunk 22: streaming previews.**
  - **Recorded:** Claude Code (haiku) sends `put_elements` input in pieces of 4 to 26 characters, after a `tool_use` start that names the tool. The CLI prints the tool result as a `user` line before the model goes on.
  - **Flow:**
    - The stream reader turns those lines into `tool-input` events (the input so far) and a `tool-finished` event.
    - The route reads the finished boxes and puts them on the session's canvas in a copy, which the store never keeps.
    - It sends `preview_canvas` only when a new box has finished, and `preview_canvas: null` when a call that showed previews returns.
  - **Timing:** one real run each, four text boxes in a 2 by 2 grid.

    | Model | First box shown | Real canvas | Earlier by |
    | --- | --- | --- | --- |
    | haiku | 4.2 s | 5.3 s | 1.1 s |
    | opus | 2.65 s | 4.79 s | 2.1 s |
  - **Unchanged widgets stay loaded:** a widget frame's document comes from its HTML, so when the real canvas replaces a preview with the same HTML, the widget does not reload.
  - **Trap:** a route pull that sends nothing may never be pulled again. The pull loop therefore reads on past tool input that brings no new preview.

- **Reviewer items 5 and 11.**
  - **Item 5 (fixed):** Chart and Diagram no longer take a `height`. The box sets it. A sent `height` is dropped with the usual unknown-prop note, and the catalogue line no longer offers it.
  - **Item 11 (no change needed):** the Antigravity tool list is not a duplicate. Its models call our tools through `call_mcp_tool` and never see the schemas (phase 4 trap). The tool list (10,642 characters) and the system prompt (11,227 characters) share no sentence of 40 or more characters.
- **Reviewer items 4, 9 and 12 (closed without change, with reasons).**
  - **Item 4:** `describeCanvas` keeps the cells the model set. Those are what it addresses in its calls. `describeBoard` says boxes grow into empty cells, and the measured layout gives the real pixel boxes. If grown cells were reported, free cells would look taken, and the model would stop adding boxes.
  - **Item 9:** the widget fit script zooms the body, so content sized to 100% of the body stays at scale 1. The existing 100vh note already says this. Extra `--frame-w`/`--frame-h` variables would add nothing a widget can't read.
  - **Item 12:** the talker gets the same `[Now: …]` line as the builder, with the board's size and shape. Placing boxes is the builder's job, so the talker needs no free-cell list.
- **Round 4 fixes (part of chunk 23): room on screen, and diagrams that fill their box.**
  - **Room on screen:** Luna's set 1 run piled boxes into 5 full-width rows, which cut off 7 steps. Now `makeRoomOnScreen` (canvas-state.ts) hides the oldest boxes once a put needs more than `SCREEN_ROWS` = 3 packed rows. It never hides a slide or a box from the same put. The tool result names the boxes it hid. The streamed preview does the same, so the screen does not jump when the call ends.
  - **Diagrams:** a seven-step heart chain with no `direction` ran down the middle of a wide box, small and cut off at the bottom. There were two causes:
    - React Flow's `fitView` fits only once, on mount. DiagramWidget now fits again from a ResizeObserver.
    - With `direction` unset, `pickDiagramLayout` tries top-down, then left-to-right in 1 to 6 rows that read like text, and keeps the layout that draws largest. It caps zoom at 1.5, and a new layout has to be 10% larger to win.
  - **Measured (screenshots of the same chain):**
    - Full-width box: 4 + 3 nodes in two rows, words about 1.5× bigger.
    - Half-width box: 3 + 3 + 1, in place of a thin column.
  - **Trap:** don't use iterator helpers (`map.values().map`) in widget code. tsc accepts them, but older Safari does not have them.
- **Round 4, Luna set 1 rerun:** 7 of 11 passed. Covered 69% on average, cut off in 1 step, NaN in 0, typing-only in 0.
  - **Blank screen (fixed):** an update kept a box's old `hidden` flag. At the quiz step, Luna rewrote the hidden `stack_demo` box into a plate-stack check and hid the chart. Every box ended up hidden while it said "I've set up a plate-stack check". That one bug also caused the quizclick and bigger failures that followed.
    - Now, a put that changes a box's kind, title, content or data shows the box again, unless the call sets `hidden: true`. Moving a box alone keeps it hidden.
    - The schema text says so, and there is a regression test.
  - **Point (not fixed):** Luna spoke only ("Look at the top plate.") and never called a tool. This is the known Luna speech-only habit; see the HANDOFF effort trial.
  - **Slow first speech:** 32.4 s on the first step. Codex took 20.3 s to accept the first prompt, a cold start on the CLI's side, then 2.8 s on the next step.
  - **Diagram wrap edges:** an arrow that wraps to the next row now runs along the gap as right angles (smoothstep) instead of a diagonal across the drawing. A render test fakes React Flow and the box size.
- **Round 4, Luna set 1 after the hidden-box fix:** 11 of 11 passed. Covered 99% on average, cut off in 2 steps, NaN in 0, typing-only in 0. First speech was 4.0–6.1 s; the first step took 5.1 s this time. Both cut-offs are now fixed:
  - **Video:** a 16:9 player in a short full-width row was cut off at the bottom, with empty space on both sides. Video is now a fill kind. Its frame is a size container, and the player is `min(100cqw, calc(100cqh * 16 / 9))` wide and centred. Screenshots checked: a short row and a tall half box both show the whole player.
  - **Bigger:** Luna made the stack lesson large but left the quiz on screen, so the lesson's buttons were cut off. Its reply even said the screen check found it cut off. Now `clearScreenForBiggerText` handles this: when a put raises a box to large or xlarge, the other shown boxes (not the slide, not boxes from the same put) are hidden, and the tool result names them. The streamed preview does the same.
  - **Trap:** the CSS pipeline silently dropped a whole new block of rules because of `min(100cqw, 100cqh * 16 / 9)`. Wrapping the sum in `calc()` fixed it. To check, grep the served `/_next/static/chunks/*.css`, not the source file.
  - **Log:** "canvas changed" now lists the shown box ids, so a blank screen can be traced from the log alone.
- **Round 4, hydrogen-low set 1:** 8 of 11 passed. Covered 91% on average, cut off in 1 step, NaN in 0, typing-only in 0.
  - **Stack (fixed what could be):** all 6 put_elements calls were refused; hydrogen then only spoke, with first speech at 43.6 s. A rerun logged the argument shape, `elements: [null]`, four times. agy sends every MCP call through one generic `call_mcp_tool`, whose Arguments the model writes freely, so nothing holds it to our schema. Three more runs of the step all passed (first speech 10.5–14.7 s), so the empty box comes and goes.
    - **Changes:** the error now says "Box 1 in elements arrived empty (null), not a box", not "needs an id … Got null", which the model kept resending. A list sent as JSON text is accepted. Each Antigravity tool step is logged (`[AntigravityReply] tool use`) with its tool, time and argument shape, never content.
  - **Point:** it put the stack box again instead of pointing. In the rerun it called control_element and passed.
  - **Compiler (not fixed):** agy sent no tool step and no text for 120 s, then the client deadline ended the turn. The new tool-step log will show where the time goes next time.
  - **Video:** a click-through widget printed "Widget error: ResizeObserver loop completed …" three times in red. That is a harmless browser notice; the widget runtime now drops it (regression test runs the real runtime).
- **find_videos (decision 23):** haiku drew a Step/Reset widget for "how does the heart pump" in every round 4 run, and the eval passed it, since any widget counted. Three causes were fixed:
  - **No tool:** haiku never searched the web for a video. `find_videos` now searches Wikimedia Commons, with stills shown to the model before it chooses.
  - **Prompt contradiction:** the "explain by showing" rule said "a widget for real motion" and the medium table said "real motion: video" next to "a process: step-through". Both now say: video from find_videos, else a widget that animates by itself.
  - **Eval too lenient:** the video step now passes only on a video, or on a widget with requestAnimationFrame, setInterval or @keyframes.
  - **Haiku rerun, heart and video:** both passed. Video step: find_videos ("heart blood flow"), then a video box playing the 1:30 Commons clip, first speech 2.6 s. Flaw: haiku's caption swapped which colour carries oxygen.
- **Eval traces (decision 24):** each step now writes `traces/<provider>-<model>/<nn>-<step>/` holding dev.log, canvas.json and turn.json, after Meta-Harness found raw traces beat summaries (median 50.0 vs 34.9). Trap fixed: the step's log was read from a byte offset but sliced by characters, which drifts after non-ASCII text.
- **Haiku set 2 (held out), first run:** 7/8 passed, boxes covered 100% of the screen on average, cut off in 2. First speech 4.8–25.0 s. Read from the traces:
  - **Slow first speech:** in each slow step haiku thought, then wrote the whole widget, then spoke. The voice rule said "start speaking at once while you build", which haiku read loosely. It now says the reply starts with one spoken sentence before any tool call, and why: nothing is heard until the call is written.
  - **Binary search cut off:** the widget fit script zoomed the lab to 1.876×. Our base CSS gives `.row` `flex-wrap`, so the tenth cell wrapped onto a second line instead of overflowing sideways, and the fit only watched for sideways overflow. Growing now only magnifies: a zoom where the unzoomed height rises becomes a ceiling, and the fit settles below it (1.672× in the browser, one row). Three regression tests run the real script on a fake page.
  - **Colours cut off:** the eval's workstation has a blank test page open, so the first box shared the screen with a blank slide. That is an eval set-up artefact, not changed.
  - **Cell:** haiku drew its own rough cell diagram instead of finding one. The parts rule said "prefer a labelled diagram" without saying where from; it now says to call find_images for "<thing> labelled diagram" and to draw one only when none fits.
- **Haiku set 2 rerun after the fixes (colours, binary, pythagoras, cell):** 4/4 passed. Cell now finds a labelled diagram (find_images, first speech 3.1 s, was 25.0 s). Binary is no longer cut off. Pythagoras spoke first but only after 33.7 s of thinking.
- **Claude Code `--effort low` on board turns (decision 25):** same four steps, 4/4 passed, first speech 3.8, 10.0, 23.1 and 2.3 s (was 6.4, 18.3, 33.7, 3.1). Trap: the warm-worker key left out the CLI flags, so a worker started before the change would have been reused without `--effort`; the key is now built from the flags.
- **Test system: replay, docs check, [docs/TESTING.md](../../TESTING.md) (decision 26):** `scripts/harvest-replay-boxes.mjs` copies every distinct widget in eval traces into `replay-tests/corpus/` (50 so far); `npm run test:replay` renders each in Chromium at full, half and quarter box size, 150 checks in about 35 s, no model. The first run found two of our bugs that unit tests and evals had passed:
  - **fall_demo never ran:** `const g=9.8,k=5,top=20,floor=258;` clashes with `window.top`, and the pre-scan only spots a fixed name right after `let`/`const`. A regex can't read every declaration form (lists, destructuring, two scripts declaring one name), so the widget runtime now catches the "already been declared" error while the page parses and runs that script once more inside its own block. It can't have run any part, so nothing repeats. The pre-scan stays for `var top`, which never throws.
  - **loop_walk cut off in a quarter box:** the fit measured the body's box but not its own margin, which zooms with it: `body{margin:8px}` at 1.527× left it 8 px too tall for 300 px. The fit now adds the body's margins. Regression test fails on the old fit.
  - **Docs check:** `npm run check:docs` (`scripts/check-docs.mjs`, ported from the Synapse repo's link and stale-symbol checks) found 24 problems: example paths and names in AGENTS.md that never existed, Synapse paths in BUILD.md written as if in this repo, a broken Advisor anchor, a renamed test file, and names of removed code in PLAN. All fixed; it is now a gate in AGENTS §4. PROGRESS logs are skipped as dated history.
  - **Cleanup:** Playwright is a dev dependency, so the `PLAYWRIGHT_MODULE` override is gone from the eval scripts and docs.
- **Round 4, haiku set 3 (held out, one conversation):** 5/5 passed (queue, gotit, solve, step, showme). Covered 98%, cut off in 0. First speech 4.5, 1.6, 1.6, 2.8 and 1.4 s.
- **Log audit ([docs/TESTING.md](../../TESTING.md#log-audit-what-the-screen-doesnt-show)):** `model-tests/e2e/read-dev-log.mjs` gives each eval row `logProblems` from its own log slice. Run over the whole :3917 log, it found:
  - **Eval read no tools:** since `shown` was added to "canvas changed", Node wraps that entry across lines and the one-line regex matched nothing (haiku s3 rows all said `tools: []`). The point step's pass depends on that list. Both evals now read tools through entries, and the canvas eval reads its slice by bytes.
  - **Quiz answers refused:** the model gave `answer` as a string, and zod's "expected number, received string" didn't say what to send. The option's own text, a digit, or a lone letter now become its index, and a digit that is one option's text and another's index is refused. A failed answer now says "the 0-based index of the right option, a number". The checker now keeps the schema's parsed props, so the index is what gets drawn.
  - **Chart type refused 8 times, value unknown:** a bad option now says what was sent (`got "histogram"`), for the model and the log.
  - **14 bare "tool refused or failed" lines:** they now name the tool and the error text.
  - **Noise:** 377 six-line `thinking_tokens` entries are gone; each model message logs its output and thinking tokens once ("message done"), the direct measure of a slow first speech.
- **Hydrogen's empty boxes, root cause ([antigravity-cli#1529](https://github.com/google-antigravity/antigravity-cli/issues/1529)):** agy's own step record already held `elements: []` or `[null]`, so the model's boxes were lost inside agy, before our server. On Gemini models, `call_mcp_tool` turns nested objects whose keys aren't plain names into null or [], and a ui spec is full of `$state` and `/path` keys. Text survives.
  - **Changes:**
    - The Antigravity tool guide now says to send every list or object argument as one JSON string. The executor decodes JSON text for any argument declared as a list or object, before any check. Before, only `putCanvasElements` decoded it, so the video checks saw a string and skipped the URL.
    - An empty list's error now says to send the boxes as a JSON string.
    - Failed agy tool steps (state ERROR) are logged too, with their argument shape.
  - **Result:** hydrogen set 1 rerun went 11/11 (was 8/11), first speech 5.3–8.0 s, covered 100%, no log problems; it sent `elements` and `set` as strings. Set 2 (before the guide) was 8/8, first speech 6.2–8.6 s, with one empty-list refusal it repaired.
- **Broken picture from a wrong Commons folder:** luna showed `commons/8/8e/Diagram_of_the_human_heart_(cropped).svg`, which failed twice; the file lives under `e/e5`. Commons folders are md5 of the file name, so put_elements now recomputes them on the server (`correctCommonsImageFolder`) for image boxes and ui Image components, logs it and tells the model.
- **Spec replay ([docs/TESTING.md](../../TESTING.md#replay-real-model-output-against-our-runtime)):** the harvest now also keeps every spec models sent for our components, 66 from three providers, and `npm run test:replay` runs each through today's checker. Dropping `bar` from the chart types fails 6 of them. A probe first showed the checker's parsed props keep every key the models sent, so keeping zod's parsed values drops nothing real.
- **Round 4, luna set 1 (luna-s1d):** 8/11. Stack and point failed because I edited src during the run: the dev server recompiled and the page dropped the reply. The eval now says so in `failure` and marks every step that recompiled (`recompiled: true`); a step that fails its check with no other reason now quotes the check. Padding was luna's: a 236-character spoken answer with no box, where luna-s1c built a lab for the same question.
- **Video file cut off (luna's `cycle_video`):** a 480p webm drew at its own size over its caption. Percent sizes resolved against nothing in the grid's auto row. The video now fits the frame both ways with container units and its own shape (`--video-ratio`, read from its metadata). The canvas check gives `cutOff: [cycle_video]` on the old CSS and none on the new.
- **Pins on a picture:** the Image component takes `marks` (numbered pins at percent x/y, with a key under the picture) and `highlight` (the 0-based pin being talked about), which can bind to `$state`, so control_element points at one part after another. `drawnPictureRect` places pins on the drawn picture, not its letterbox. The teaching prompt says to pin the parts of a picture it has seen. A control call on an image box now says it has nothing to control and how to pin it instead.
- **Error texts:** a bad box kind or text size now says what was sent (`got "hologram"`); `set` sent as JSON text works in control_element.
- **Canvas check, model-free ([docs/TESTING.md](../../TESTING.md#canvas-check-our-layout-no-model)):** `show-canvas-in-browser.mjs` prints the eval's layout score and exits 1 on a box cut off or showing NaN; `VIEWPORT` and a `resize` step. New fixture `model-tests/e2e/canvases/pictures-and-video.json` (pinned picture, video file, YouTube). Its first run over all six fixtures found:
  - **Widgets flagged cut off while they fit (4 of 6 runs of `custom-widget`):** the widget posted its height (659 px) at a 659 px frame, the frame settled to 623 px, and the page compared the old height with the new frame on arrival. The widget never re-reported, because its body did not change size. The flag also goes into the model's board measurement, so models were told a fitting widget was cut off. The widget now sends its own visible size with its content size, read in the same moment, and re-reports when its window resizes: 0 of 6 runs flagged, all six fixtures clean twice at 1440x900. Regression test fails on the old frame.
- **Round 4, luna set 1 rerun (luna-s1e, no src edits during the run):** 8/11, covered 99%, cut off in 0 (2, 2 and 7 in earlier luna runs, before the widget-frame fix). Failed: padding and quiz, where luna spoke and ended its turn with no tool ("let's change it live so you can see the effect"; "tell me in your own words and I'll check"), and quizclick, which needs that quiz. Our Codex reader ends a turn only on Codex's own `turn/completed`, and that came with status completed, so luna chose to stop. Measured on those two steps alone, 8 runs at effort low: padding 3/8, quiz 3/8. In every logged failure Codex marked a short message `commentary` and the announcing one `final_answer`, so luna itself declared the turn finished; twice it drew only text or code boxes instead of a lab or quiz.
- **Our context line spoken aloud:** 3 of 141 round 4 replies, all luna, started with our own `[Now: …]` line ("[Now: Active document: “Eval test page”; canvas empty.] CSS padding…"). The prompt now says the line is for the model only, and `dropEchoedNowMarker` drops it from the start of a reply and logs it. Text is held only while it could still be that marker, so other replies are not delayed.
- **Logs that couldn't answer:** a refused put_elements now logs each box's id and kind (luna's refused second slide box couldn't be told from its others), and a failed thumbnail names the file and Node's hidden network cause (luna's failed video still downloaded fine when fetched again). Each Codex message logs its phase and length (`[CodexReply] message done`), since OpenAI's Codex guide ties early stops to message phases.
- **Luna's early stops, measured one change at a time** (padding and quiz only, 8 runs each, fresh thread per step; built = the step's check passed):

  | Setting | Padding | Quiz | First speech, median |
  | --- | --- | --- | --- |
  | Effort low | 3/8 | 3/8 | 5.1 s / 4.6 s |
  | Effort medium (decision 27) | 4/8 | 5/8 | 5.1 s / 6.0 s |
  | + "the first sentence is a promise the same turn keeps" | 4/8 | 6/8 | 4.9 s / 6.1 s |
  | + teaching prompt as Codex `baseInstructions` (decision 28) | 7/8 | 2/8 | 4.8 s / 6.4 s |
  | + `CODEX_BOARD_TURN_RULES` (after the reboot) | 7/8 | 5/8 | 7.8 s / 9.2 s |
  | Control, same hour: Codex's own prompt again | 1/4 | 2/4 | 6.0 s / 6.8 s |
  | + follow-up turn when a promise is unkept (decision 29) | 8/8 | 8/8 | 11.9 s / 9.5 s |

  The padding failures under Codex's own prompt made no tool call at all: luna answered as a coding assistant, code in the reply ("For example, td, th { pa…"), once saying "try moving the slider" with nothing drawn. Replacing that prompt fixed padding but dropped Codex's persistence rule, and luna then announced the quiz and stopped; `CODEX_BOARD_TURN_RULES` puts a persistence rule back. After the reboot Codex took longer before the model started ("prompt accepted" medians 5.5 s with our prompt, 4.1 s for the control, 2.7–3.5 s before the reboot), so part of the slower first speech is the machine, and part (about 1.4 s, 16 vs 8 turns) may be the longer base prompt; not settled. The 3 quiz failures left were each a single `final_answer` with no tool call ("Sure, try this quick check about stacks.").
- **Trap: a reboot wipes the scratchpad** (all round 4 traces went with it), and the test server must be restarted with the eval workstation store, or it serves the owner's own workstations; the eval's active-workstation guard stopped that run before any step.

## Follow-up turn for unkept screen promises (decision 29), 2026-12-09

- `askAgainWhenScreenPromiseUnkept` wraps every board turn: when the reply promised something on screen ("try this quick check", "I'll show") and the session's screen-change count did not move, the same conversation is asked once more; the learner hears one reply. `WorkspaceSessionStore.countScreenChanges` counts every command except `inspect_scene` (a listener would have broken `inspectScene`'s "no browser listening" check).
- Luna, 8 runs: padding 8/8, quiz 8/8. The follow-up ran twice, both in quiz turns, and both drew the quiz.
- First speech was slower (medians 11.9 s and 9.5 s), and the time is Codex's: on a warm worker it took 4.4–17.8 s to accept the prompt, and the model answered 1.5–11 s after that. `[CodexReply] conversation ready` now splits thread setup from the turn's start.
- Trap: adding a method to `WorkspaceSessionStore` broke every turn on the running dev server ("countScreenChanges is not a function"). `next dev` reloads the module, but the store kept on `globalThis` is the old class's object. `getSharedWorkspaceSessionStore` now moves such a store onto the reloaded class and keeps its maps. Three routes each did this once after the edit, then it held. Run one eval and read it before looping.
- Luna set 1, one run with the follow-up on: 11/11. The follow-up rescued the compiler step: the first reply promised a diagram and drew nothing.

## Where Codex's first-speech time goes; spare conversations (decision 30), 2026-12-09

- The new `conversation ready` log split the wait. With the app, Codex had the thread in about 0.5 s, then took 7–17 s more to accept the prompt. A follow-up on the same open thread was accepted in 82 ms.
- Measured outside the app with the owner's own CLI and our exact arguments (scratch driver):
  - a new thread's first turn was accepted in 2.1–4.3 s;
  - our 13,217-character prompt and 14 tools added nothing;
  - 10 threads in a row in one process did not slow down;
  - two processes side by side did not slow down;
  - the old build (0.174.0-alpha.17) was no faster than the new one.
- Codex's debug log shows why: each new thread connects a WebSocket to OpenAI and sends a warm-up request (`startup_prewarm`) before its first turn can start. That is network time, and an eval loads Commons pictures and video at the same moment.
- Trap: the `codex` launcher runs the newest VS Code extension's binary, and the extension updated itself at 12:55, after the reboot. Since then evals run on Codex 0.176.0-alpha.10, not 0.174. Note the CLI version with every timing table.
- Sets 1 and 2 start a new conversation at every step (only set 3 carries one over), so their first-speech times include this cost every step; a learner pays it only on a new conversation.
- Built: decision 30 (spare conversation). Tests pass; not yet measured live, because the owner's Codex usage limit ran out at about 14:00 (it resets at 17:50).
- Harvested the 9 runs: replay 270 boxes, all pass.
- Haiku quiz, 2026-12-09: the first `put_elements` was refused with "questions.0.answer: is the 0-based index…". The error didn't say what haiku sent, and the trace kept only the retry that worked, so the cause can't be found. String answers were already read as option text, digits or letters.
  - Fix: every type error now ends with what was sent, `(got [0])`. A missing field names the keys its object had, `(missing; it has question, options, correct)`, so a renamed key shows up in the model's retry and in the log.
  - Problems are joined with "; ". Before, they ran together: "…0 for the first element "main"…".


### Haiku's broken tool JSON, lab cut off on short screens, widget pictures too tall (2026-12-09)

- Haiku padding: Claude Code refused `put_elements` as bad JSON in 5 of 8 runs logged in full (haiku-json-5..12). The stream reader now logs `[ClaudeCodeReply] tool input was not JSON` with the byte offset, the reason and the text around it. Every one had `}}}}}},,0}` where `}}}}}}]}` belonged, right after the lab's last `Code` `$template`: haiku copies the tool description's lab example, which ended on that deep close. Both examples now end with `state` (decision 33). After: 0 of 6 (haiku-json-13..18), all passed, with keys sent as `root, elements, state`.
  - Turning off eager tool-input streaming would not help: the buffered mode hands the broken input over as a string (Claude API docs, "Eager input streaming"). Strict tool use refuses recursive schemas, and ours is recursive.
  - Run 13 put `data` on a code box, was refused and fixed it. Run 17 took 12.3 s to first speech.
- A cut-off check with no model (show-canvas-in-browser, haiku-json-16's canvas, resized 1440×900 → 1440×700) cut the lab off at 700 in both themes. The probe read its rows as 264 / 264 px and its content as 262 px tall at the 0.7× floor, in a 216 px body. So it was our layout, not the model. Rows of pictures now lend height (decision 31): 397 / 131 px, scale 0.93, no cut-off. At 900, 0.97× (was 0.85×). Canvas check of all 5 cut-offs recorded this round: luna rules-5 and rules-7 padding, and haiku-json-16, now fit at both heights.
- luna set 1's `heart_pump` widget was cut off with no model, at both heights. Its `width="100%"` SVG stayed 626 px tall at 1× and at 0.7× (a smaller zoom lays the page out wider). Widget pictures are now capped at 70vh (decision 32): it fits at 1.06×. The replay measured it at 1006 px in a 623 px frame before. The replay now fails any widget cut off in a full or half box; it fails heart_pump without the cap.
- Still open: luna set 1 step 5, a lab over that widget, is cut off at 1440×700 only, because widget rows don't lend height. 8 of 57 corpus widgets are cut off in a quarter box (660×300) at 0.7×, all labs with 440–650 px of content.
- Harvested haiku-json-1..18 into the replay corpus. Gates: vitest 926, replay 293, tsc, lint, check:docs clean.
- Haiku set 1 after the row change (haiku-rows-1): 11/11 passed, nothing cut off, no NaN, screen covered 99% on average. First speech 2.7–5.8 s, and 17.4 s on the compiler step.
- The quiz refusal's new error text named the cause: haiku sent `answerIndex` (keys `question, options, answerIndex, explanation`), though the catalogue line says `answer`. 2 of 31 quiz runs today were refused for it. The checker now reads `answerIndex`, `correct`, `correctAnswer` and the like as `answer`, only when `answer` is missing and exactly one of them is given. The spec replay doesn't count those names as dropped inside a quiz question. Gates: vitest 927, replay 302.
- Hydrogen set 3 (hydrogen-set3-1, with the follow-up turn): 5/5 passed, nothing cut off, screen covered 99%. First speech 2.6–8.5 s. The follow-up didn't hurt. One refused call in `gotit`: elements came as a 596-character string that didn't decode, and the model got "they were lost on the way", which was wrong. It sent the boxes again and succeeded. Argument text that isn't JSON is now refused with the parser's reason and the text around the break, and logged in full (`[WorkspaceTools] argument text is not the declared JSON`). The next such case will show whether the model or the CLI broke it. `describeBadJson` moved to `src/lib/tools/` and is shared with the Claude Code reader.
- **Fast replies, re-run (chunk 15), haiku set 1** (decision 34):
  - **haiku-fast-1:** 9/11. First speech had a median of 4.7 s, against 4.3 s for one model. Three causes:
    - The talker ran without `--effort low`, which was given only to turns with the MCP config.
    - The talker's medium table lacked the how-to case, so "add space inside table cells" was answered as a plain fact and nothing was built. The builder then described the old heart boxes.
    - "How does the heart pump" was built as a step-through, not a video.
  - **haiku-fast-2,** with the talker at low effort and the table fixed: 10/11.
    - `video` was again a step-through.
    - `bigger` left three boxes cut off. The brief said "keep all three where they are. Don't add or hide anything", so the builder saw `fix` and only offered to fix it aloud.
  - **haiku-fast-3,** with the movement row winning, the screen check above the brief, and "nothing to build" briefs that name a change still built: 11/11, nothing cut off.
    - First speech had a median of 4.3 s (2.1–9.4 s), the same as one model: with haiku chosen, the talker is the same model.
    - The talker still thinks 40–520 tokens at low effort. The docs give no way to turn thinking off on haiku.
    - Fast replies can only help a slower chosen model (luna, hydrogen, or a larger Claude). That is the next measurement.
  - Also: argument text that isn't JSON now names the parser's reason (hydrogen set 3, above).
- **Opus, normal against fast** (chunk 15; slowest Claude model, 4 steps: stack, video, padding, chart):
  - **Normal:** 4/4, first speech 2.6, 2.5, 2.3 and 3.0 s.
  - **Fast (haiku talker):** 3/4, first speech 3.2, 4.3, 4.5 and 3.2 s. Turns finished sooner (57–86 s against 72–119 s), but the learner heard the first words later.
    - At low effort Opus starts speaking sooner than the haiku talker, which still thinks 200–500 tokens.
    - So fast replies don't meet chunk 15's bar on Claude Code, and stay off there.
  - The failed fast step: the talker answered "the five most populous countries" as a fact and wrote no brief. The talker table's chart row now names rankings, as the full prompt does. Re-run: passed.
  - Charts in other shapes are now read:
    - `{data, xKey, yKeys}` rows, as Recharts takes them: 10 refusals today.
    - `{labels, values, unit}`: 3 refusals today.
    - Both become `labels` and `series` before the check (`WIDGET_PROP_READERS`), and values are still checked.
- **Rows lend by need, widgets included** (decision 31; luna set 1 step 5, lab over the heart widget at 1440×700):
  - Every box reports a full and a smallest height, widgets included: their page now sends `natural`.
  - Any row lends what it doesn't need; if even the smallest sizes don't fit, the board scrolls rather than a box.
  - Before, at 700 tall, the lab's body needed 297 px and had 216: its slider and code were hidden.
  - After: lab 352 px at 0.711×, heart 256 px, nothing cut off in either theme.
  - Five other saved boards (chart, quiz, video, equation, widget) are clean at both heights.
  - **Traps:**
    - A widget frame's min height (12rem) can be taller than its body. Measure the title and padding as the box less its body, not less the frame.
    - Round a widget's full need down, or a page that fills its frame ratchets its row up 16 px at a time.
    - Round its smallest need up, and never below its full need.

## Round 4 finished for luna: spares measured, Codex memories and MCP servers off, Codex stall retry (decisions 30, 35, 36), 2026-12-09

- **Decision 30 measured** (luna-spare-1..8): a new conversation took the spare in under 100 ms on 8 turns, against 9.7 s for a new one. Later turns waited 0.9–5.06 s for Codex to accept the prompt; the 5.06 s ones are Codex's `world_state` lookup of chatgpt.com hitting its 5 s limit, because this machine's DNS is slow (below). An unused spare leaves nothing: Codex writes a conversation file only at its first message.
- **Decision 35:** Codex's debug log showed its memory jobs and the user's own MCP servers (`figma`, `rea`) running inside our warm process. `memories` is now off, and each server is turned off by name (`codex mcp list --json`, about 70 ms per new process).
  - Trap: `-c mcp_servers={}` merges into config.toml rather than replacing it, so it turned nothing off.
- **Decision 29 widened:** "let's adjust it and see" and "play with … and watch" now count as promises (luna padding said it and drew nothing). "Let's move on to queues" still doesn't.
- **Decision 36:** a luna quiz turn had its prompt accepted at 5.1 s and then no model output until the page dropped it at 120 s; only Claude Code had the never-answered retry. Codex now gets it at 60 s (first output over 26 turns: median 7.4 s, p90 23.5 s, max 46.5 s). Codex's own `willRetry` notices are logged.
  - Trap: the fake Codex server writes on `setImmediate`, which fake timers jump past. Let real I/O run until the line is out before advancing the clock.
- **This machine's DNS, for the owner:** the current DNS server 10.55.0.1 and 1.1.1.1 both timed out at 5 s for api.openai.com; 8.8.8.8 answered in 2.89 s. Through the system resolver, chatgpt.com took 16.25 s and api.openai.com 155.55 s. During set 2, Codex logged `Reconnecting... waiting for network` 6 times and `Reconnecting... n/5` 11 times, and four turns took 31–48 s to first speech.
- **luna set 2 (luna-set2):** 5/8 during that network trouble.
  - binary: said "I'll show the search narrowing…" and drew nothing. The follow-up also drew nothing, with network retries throughout (137 s, then 92 s).
  - pythagoras: a text-only answer with no promise.
  - cell: drew a labelled diagram where the check wants a picture.
- **luna set 3:** 3/5 at first. "Okay, I get queues now" got praise and no quiz, and a right step ("2x equals 8") was praised but not written into the Working box.
  - The runtime was fine: same warm thread, board effort, prompt delivered.
  - The teaching prompt now says the learner saying they get it ends a part, so the quiz comes in this reply, and that a right step goes into the Working box in the same reply. The talker prompt says the same.
  - Re-run (luna-set3b): 5/5.

## Luna's tool scripts, fast replies for luna (decisions 37, 38), 2026-12-09
- **Decision 37:** gpt-6-luna is `code_mode_only` in Codex's catalog, so every tool call is a JavaScript script for `exec`. Empty boards came from scripts that failed to parse (55 of 365, nearly all an unbalanced bracket in one long literal), not from our tools. Codex reports these calls to us as ordinary `item/tool/call`, so only the rollout shows the script.
  - After "one `const` per element": 2 of 26 scripts failed (set 1 and set 2 runs below). The one that never recovered (set 2 colours) had left a ui element's outer brace open twice, so the rule now asks for each part of a ui element as its own `const` too.
  - Trap: `codex app-server` ignores an unknown `-c` key without a word; `codex debug prompt-input -c key=value hi` errors on one, so check keys there. `code_mode` lives under `features.`; `features.code_mode.excluded_tool_namespaces` is accepted, but luna still wrote a script.
  - Trap: disabling the `code_mode_host` feature stops luna's tool calls entirely.
- **Set 1 after the rule (r8):** 9/11, cut off in 0. heart and video failed their media checks (heart drew no image; video got no video).
- **Set 2 after the rule (r8):** 6/8, screen covered 85% on average, cut off in 2 (the quiz in gravity and plants, `three_quarters_quiz`). colours drew nothing (the brace above), and cell drew a diagram where the check wants a picture. Codex logged 37 `Reconnecting` notices during the runs, all "failed to lookup address information": first speech of 48.7 s, 51.2 s and 116.8 s came from the network.
- **Set 2 again with ui parts as their own consts (r9):** 7/8, cut off in 0, covered 97%. colours drew its lab. 2 of 15 scripts failed and both conversations recovered. cell still drew a diagram where the check wants a picture.
- **Cut-off quiz was our layout:** replaying the r8 gravity board with no model cut the fractions quiz off too. Its body went 142 ↔ 158 px without end: at 0.7× it needed 143 px, so its row grew; it grew to 0.76× in the room, its least need projected from 0.76× came out 2 px lower, and the row shrank back, until the step limit stopped it overflowing. A box's least need now keeps the height measured at its smallest scale until its width changes (`boxNeedAfterMeasure`). Replayed: nothing cut off; the board scrolls 16 px, as designed when every row is at its least.
  - Trap: a growth ceiling (as widget pages use) did not help here, because the box's own size changed every round.
- **Literal `\n` in a text box:** luna's script escaped line breaks like LaTeX (`\\nThree … $\\frac{3}{4}$`), and in JavaScript `\\n` is a backslash and an n. The script rule now says a line break takes one backslash and only LaTeX doubles it. Seen in 1 of 37 text boxes.
- **Decision 38 (chunk 15) for luna:** 2/4 with fast replies against 3/4 without; first audio was not faster on every step. Fast replies stay off by default.
- **For the owner:** `~/.codex/AGENTS.md` (your global Codex instructions) is put into every Synapse lesson's prompt (313 of 314 lessons today), and no Codex setting leaves it out. Synapse lessons also show in your Codex history.

## Phase 5 final review fixes, 2026-12-09

One opus review (code-review high + security-review) over the uncommitted range found 6; each is fixed with a regression test.

- **Security:** the MCP listing logged its first 200 characters, which can hold a server's env or headers. It now logs only the error name and output length. A failed listing logs the first line of the message (the command) and its exit details, never stderr. V8's JSON parse message quotes the input, so only its name is logged.
- **Unwanted follow-up turns:** "Try moving the slider", "let me check" and "let's look at" matched about a lab already on the board. The promise words are now split. Words that promise something new (show, build, quick check) always count. Words that send the learner to a box (use the slider, try moving it, let's look) count only when no visible ui, widget or quiz box is shown.
- **Cancel:** a cancel during the follow-up turn is passed on, not swallowed. Other follow-up failures log with `console.error`.
- **Folder:** `codex mcp list` runs in the worker's folder, so a project `.codex/config.toml` lists the same servers the worker loads.
- **Spare thread:** Codex usually answers the spare `thread/start` after the turn ends, while nothing reads the worker. So the spare id sat in the buffer and the next new conversation started a new process. Before deciding on reuse, an idle worker's waiting lines now go through `onWaitingLine`, which takes only the spare's reply.
- **Fit:** the smallest-scale measurement is kept only for the same width and the same smallest scale. A text size change forgets it.
- Gates: vitest 975, tsc, lint, check:docs, test:replay 412, all clean.

## Continuation chunk 24: scenes in widgets (decision 42), 2026-12-09
- Widgets mark parts `data-scene="2"` (or `"2+"`). Scene 1 shows at load, and the runtime handles `scene` with `{n}` before the widget's own handler. Parts that are off run no animations.
- **Root cause of "No handler for command scene":** Sonnet's compiler pipeline (s6) wrote its `<script>` inside `<svg>`. The HTML parser read `'<rect id="b'+i+'"…'` in it as markup, so the script died before `synapse.on`. `moveScriptsOutOfSvg` now puts such scripts after `</svg>`.
- **Replay:** `replay-tests/widget-scenes.replay.test.ts` drives Sonnet's real s4–s6 widgets (`replay-tests/scene-corpus/`) through scenes 2–7 in Chromium. s6 fails without the move: 5 "No handler" errors. It passes with it.
- Trap: the runtime first set `body.dataset.scene`, so the body matched `[data-scene]` and scene 2 would have hidden the page. It is now `data-synapse-scene`, with a regression test.
- The put_elements and control_element descriptions teach scenes, short loops per scene, and scripts after `</svg>`.

## Continuation chunk 25: cues with no words between them (decision 43), 2026-12-09
- The browser runs cues to one box at the same speech point at least 2.5 s apart. When the voice ends, `drain` keeps that spacing for up to 15 s, then flushes. A stopped turn still flushes at once.
- The server counts the streamed reply text per session. A cue to a box with no words since its last cue gets a note in the result: talk before the next cue.
- Gates: vitest 988, tsc, lint, check:docs, test:replay 416, all clean.

## Continuation chunk 26: the canvas never refuses for count (decision 44), 2026-12-09
- Over 24 boxes, the oldest hidden boxes this call did not touch are dropped, and a note names them. With too few hidden boxes it still refuses and nothing changes.

## Continuation chunk 27: one box per call (decision 46), 2026-12-09
- `put_elements` takes `element` (one box) and `hide` (ids), merged into `elements` before every check (`mergeOneBoxCall`). The schema lists `hide` before `element`, so a one-box call ends on the box's own `}`.
- The description says to send a big box alone as `element`, and to resend a box refused as unparseable JSON that way. Argument-error signatures now show `hide?: [string]` and `element?: {id, …}`.
- Not yet measured on a model: the refused-call count on Sonnet and Haiku is part of the chunk 32 eval.

## Continuation chunk 28: the quiz plays itself (decision 41), 2026-12-09
- Options are sized to their text and centred. A right answer goes green, says "Correct" and moves on after 1.2 s. A wrong one goes red, shows the right one green with the explanation centred, and moves on after a 6 s countdown bar; a click on the feedback skips it. The score card is centred, with no Next or See-score button.
- The auto-advance uses `useEffectEvent`: writing a ref during render fails the React lint.
- The eval's quiz clicker now clicks an option and waits, since there is no button.

## Continuation chunk 29: teaching prompt (decisions 39, 40), 2026-12-09
- New sections: DEMONSTRATE IN SCENES (one box, `data-scene` parts, a sentence or two before each cue, short loops with meaning, nothing to press) and TEACHING A DOCUMENT (keep going, chain slides that tell one story, never "shall we stop"/"say next", `keep_teaching` last).
- Removed: the two-column analogy table, the Step button and learner-operated buttons as the default, the quiz after each part, and "check that it landed". Labs: Luna moves the slider herself with `control_element`.
- The setting is now "Offer a quiz after each topic", off by default. It is stored as `offerQuiz`, so the old `quizAfterTopic: true` saved with every setting does not carry over. The request and both prompt builders default to off.
- The eval counts a demonstration (scenes or `control_element`) and fails a quiz nobody asked for. "I get queues now" must not build a quiz.
- Trap: unescaped `"` inside a double-quoted prompt string again (see the own-mistakes log).
- Gates: vitest 995, tsc, lint, test:replay 416, all clean.

## Continuation chunk 30: build out of sight (decision 45), 2026-12-10
- Half-built previews are no longer drawn. A `put_elements` call still being written after 0.4 s raises a curtain over the grid: the big mascot and "Putting the next part on screen…". The reply text stays in view. The one mascot moves from its corner into the curtain and back, so it never appears twice.
- When the call lands, the new boxes render under the curtain. It lifts once every new, changed or re-shown widget has posted "ready", or after 2.5 s with a `[BuildCurtain]` warning. Plain boxes cut in at once. The first board of a lesson also waits for its widgets. A quick small change (under 0.4 s) never raises the curtain.
- A `set_canvas` that hides everything mid-turn keeps the last boxes until the turn ends (after its speech and held cues). A later `set_canvas` replaces it.
- `widget-frame` tells `onWidgetReady` listeners when its own iframe reports ready.
- Gates: vitest 1004, tsc, lint, check:docs, test:replay 416, all clean.

## Continuation chunk 31: `end_session` and `keep_teaching` (decisions 47, 48), 2026-12-10
- Two tools with no arguments. They send browser-only commands, and the session store leaves its state unchanged.
- `end_session` closes voice mode when its turn is over, after the goodbye has been spoken. A stopped or interrupted turn does not close.
- `keep_teaching` starts the next turn 0.8 s after the voice ends, with "(Not spoken: go on with the lesson.)", shown to the learner as "(going on with the lesson)". It skips if the learner spoke or stopped the turn: the turn token changes. After 12 turns in a row it waits; the learner speaking or acting starts the count again.
- The talker has no tools. For "close the chat" it says goodbye and writes `<brief>end the session</brief>`, and the builder is told only to call `end_session`.
- Mutation-checked: without the turn-token guard, the "learner speaks during the pause" test fails.
- Gates: vitest 1008, tsc, lint, check:docs, test:replay 416, all clean.

## Continuation chunk 32: compiler deck eval and what it found, 2026-12-10
- **`keep_teaching` waits for the voice** (decision 48 revised). Before the change, Sonnet taught the whole deck in one reply (44 calls) with boxes landing slides ahead of the voice, and Haiku spoke a recap after each call. Now the tool sends the page a request (`waitForVoice` in the session store). The page holds it like a timed control and answers on `/api/workspace/scene` once the voice has said the words before the call. The tool then says to go on in the same reply. The wait is capped at 100 s, under the page's 120 s turn deadline. The page re-arms its deadline on the answer, and an aborted tool call stops waiting. The drop-text-after-the-call rule from earlier today is gone, since it silenced Sonnet's chain.
- The prompt and tool now agree: teach a part, call `keep_teaching`, then the next slide in the same reply. Banned: ending with a recap or an offer ("whenever you're ready", "tell me if you'd like me to go on"), skipping or summing up slides, text-art diagrams, a box that repeats the slide's words, and a tool call before the first spoken sentence.
- **Scene runtime.** Sibling parts with distinct single scene numbers share a grid row, so a part that is off leaves no gap. A part that is on is revealed even if the widget's own CSS or script hides it (Sonnet's `+"1+"` was NaN, so the box stayed blank). The built-in switch runs before and after the widget's own handler. The contrast mender reads any CSS colour (oklch included) through a canvas pixel: 9 corpus widgets went from failing to passing.
- Eval: SET=4 counts parts that went on (voice caught up, or a kept-going turn), reads the deck screen mid-lesson, and lets closing the page stop the lesson without failing the step. `read-dev-log` sees the waiting `keep_teaching`.
- Measured, Haiku (deck + close, KEPT_TURNS=2): 12 waits in 2 replies, each caught up 16–54 s after the call. First speech 2.5 s. 1 malformed `put_elements` (a missing `]`), retried at once. Text boxes only, and one parse tree as text art. Reply 1 ended with "I can carry on from there whenever you're ready".
- Measured, Sonnet (KEPT_TURNS=3), before the prompt fixes: passed 2/2. 12 waits in one reply, 11–36 s apart, with no refused tools and no log problems. First speech 42.8 s (index, page and box calls before any words). Pages 1, 4, 8, 13–16, 18, 20, 23, 25, 38, 42, 44, then the rest summed up with "Tell me if you'd like me to go through them too". The eval's regex missed that offer, so the pass was false. The one widget was blank.
- Trap: a pull that enqueues nothing may not be pulled again, so a dropped stream event must be skipped inside the read-ahead loop, not in the enqueue.
- Measured, Sonnet after the prompt fixes (eval-deck4, KEPT_TURNS=3): passed 2/2 in 709 s + 20 s. First speech 1.9 s, down from 42.8 s. 19 waits in one reply, caught up 46–674 s into it. Slides 1–53 shown in order; 12 never went on screen (6, 7, 9, 10, 12, 17, 19, 21, 26, 33, 38, 41), but their words partly appear in the speech, and 17, 19 and 21 repeat one diagram, so they look merged rather than skipped. No recap and no offer at the end; it ended on the grammar of slide 13. No refused tools, no log problems, no blank box. The last box carried the running example (`result = a + b * c / d`) through all seven phases. Close: 2.7 s to speech.
- The harvest added 18 widgets (corpus 91), and 4 replays failed. Fixed (decision 49): scene parts now share a grid wrapper, not a parent turned grid. A body fixed to the frame whose content spills grows with it and is shrunk, instead of staying cut off at any zoom. Two regression replays (flex-row stacking, fixed body) each fail with their fix removed. Gates: vitest 1013, test:replay 577, tsc, lint, check:docs clean.
- Trap: zoom shrinks a `100vh` body along with its content, and a flex column body squeezes its children to fit, so neither the body's box nor its children's span showed the overflow until the body was let grow.
- Measured, Haiku after the prompt fixes (eval-deck4-haiku, KEPT_TURNS=3): passed 2/2 in 2326 s. First speech 3.3 s. All 53 slides fetched in order, 71 `keep_teaching` calls (70 caught up), 35 `put_elements`, 38 `control_element`, 1 new box, no log problems. Two faults: after slide 53 it kept going and said "there is nothing left to teach", and the close said goodbye twice, because the `end_session` result asked for "a short goodbye" after one was said. Both fixed in chunk 33. The harvest took the replay suite to 669, all passing.
- Measured, Sonnet (eval-deck4): each `keep_teaching` returned only once the voice was done, and the model then took 4–18 s (a `show_page`, up to 3 `perceive_page`, then a ~570-token `put_elements`) before its next words. That silence is chunk 33's target. Also `show_page` ran at once, so slide 3 came up while the voice was on slide 2.

## Continuation chunk 33: write on while the voice ends, 2026-12-10
- `keep_teaching` is answered `KEEP_TEACHING_LEAD_S` (4 s) before the voice has said the words before it (`hold(..., lead)`). `show_page`, `hide_page` and `set_viewport` are held in the same queue as box controls, so the slide turns when the voice gets there and a zoom is never undone by the slide change called before it. While one waits, `inspect_scene` marks the measurement `heldForVoice`, and `set_viewport` returns a note instead of the old view's edges.
- On the active document's last page `keep_teaching` does not wait: it says to close in a sentence or two and not call it again. `end_session` says to add no second goodbye.
- Trap: the shared test `AudioContext` fake has a still clock (`currentTime = 0` as a class field, which also hides a subclass getter), so held commands only run at the turn's drain. The new test defines a moving `currentTime` on the instance.
- Measured, Sonnet (silence = deck wall time - audio played - first speech, over the waits): eval-deck4 10.8 s per wait (709 s wall, 501 s of audio); eval-deck5 with the lead and held slide changes 8.3 s (562 s, 394 s); eval-deck6 with "one sentence about it before you build its box" 3.2 s (672 s, 608 s). First speech 2.1 s; the close 16 s. Both runs passed 2/2. The remaining gap in deck5 was the model writing a ~750-token box before any word about its slide.
- Eval-deck6: 35 `show_page`, 20 `put_elements`, 44 `control_element`, 19 waits. One refused diagram (no nodes), redrawn as a widget on the next call.
- The deck6 harvest found a widget cut off at every zoom: an inner wrapper at `height:100vh` with a centred column taller than the box. Decision 49 now lets such a wrapper grow too, less what sits outside it (the runtime's 2 px body padding kept the first try at zoom 0.7). Two replays: the wrapper shrinks until its content shows; a wrapper whose content fits is left alone. Replay suite 831.
- Fixed a flaky Codex test: a fake reply timed after the fake process closed threw "write after end" into a later test (1 in 3 full runs).

## Phase review fixes, 2026-12-10
One opus review (`code-review` high plus `security-review`) over the phase 5 continuation. No security findings. Fixed, each with a regression test that fails without the fix:
- `keepGoing` was set by every `keep_teaching` and never cleared, so a reply that went on after a waited call and closed the lesson or asked a question still started a kept-going turn. Now later text or any other call clears it.
- The turn-end drain kept waiting (up to 15 s) after the learner stopped the turn, so the old turn's cues landed in the new one; it now flushes at once when the turn is stale, and when no spoken chunk will ever reach the next cue.
- `set_canvas` ran at once while `show_page` was held, so the next slide's boxes appeared while the voice was still on the old slide (and a slide box showed "No document open"). Board changes now wait in the same queue while a slide change is held or within the 4 s lead; `put_elements` measured while held returns "Saved; it shows when your voice gets there".
- A held `keep_teaching` flushed on interrupt posted `voice_caught_up`, telling the stopped model to go on, and armed a deadline timer. It now posts `interrupted`, which the store resolves as `cancelled`, and the tool says the learner spoke or stopped the lesson.
- `hide` with an id not on the board added an empty hidden box; it is dropped with a note.
- The "Putting it on screen" pill was hidden whenever the curtain was up, but the curtain only shows over a board with boxes.
- Accepted: wrapping scenes in a part breaks a widget's child selectors (`.r>div`); 2 of 67 corpus scene widgets use them and their replays pass.
- Haiku eval-deck7 (before these fixes): passed 2/2, 363 s, first speech 3.5 s, 14 waits, 7.2 s silence per wait; the eval stops after 3 kept turns, so the last-page guard was not reached (unit-tested only). Close: one goodbye.
- Test trap: the voice-mode `startVoice` helper serves no speech, so the voice is lost and every held control runs at once; the interrupt test makes speech hang until aborted. `sseStream` takes a `hang` event that keeps the stream open until the request aborts.
- Sonnet eval-deck8 (with these fixes): passed 2/2; deck 366 s, 302 s of audio, first speech 2.3 s, 15 waits, 4.1 s silence per wait (deck6: 3.2 s); 15 `show_page`, 13 `put_elements`, 20 `control_element`, no refused change. The close said goodbye twice in one reply ("Goodbye for now, … Goodbye, and see you next time!"). Harvesting deck7 and deck8 took the replay suite to 903, all passing.

## Chunk 34: talk while building (2026-12-10)

Built per decision 50. Gates: 1051 unit tests, tsc, lint, docs clean. Each new rule was mutation-checked (the test fails with the rule removed).
- Live eval `model-tests/e2e/talk-while-building.mjs`, claude-code/haiku on `:3917`:
  - "comment": passed in 3 runs out of 3. The learner talked over the voice 16.6–24.2 s in; the talker's first audio came 5.4–6.0 s later; the build went on and the water_cycle widget landed.
  - "redirect": passed in 2 runs out of 2. The brief escalated, and photosynthesis boxes replaced the water cycle.
- Fixes found in the live runs:
  - `voiceIdle` counted a chunk still being synthesised as quiet. It now checks in-flight speech and untaken feed text.
  - Haiku never drafts a preview, so a one-model reply that has spoken counts as building (`inReply`).
  - After a cut, the dropped chunk's TTS request kept running and held the helper's single synth lock. The speech readers now cancel the body when the caller stops early. They skip the cancel after a failed read, so no false warning is logged.
  - The resumed voice started mid-word ("ed up as the temperature rises"). `skip` now drops the cut sentence to its end.
- Double goodbye: words written after `end_session` are dropped when a goodbye was already said.
- Traps learnt:
  - A thinking turn accepts utterances as barge-in, so `canAcceptUtterance` cannot tell whether the voice is busy.
  - TypeScript narrows a `let` assigned in callbacks to `never`, so read it through a function.
  - The eval helper bridge returns audio whole, which inflates first-audio times. Measured directly, the helper's first audio comes in 382–441 ms.
- Not measured: Sonnet, Codex and Antigravity on this path. The talker's text latency on a new session was 5.4–11.6 s, against about 2 s when warm.
