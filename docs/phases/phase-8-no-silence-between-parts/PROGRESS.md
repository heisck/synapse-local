# phase-8-no-silence-between-parts: progress

One entry per finished chunk.

## Chunk 5: upload, centring, browser tests, floating reply card (2026-12-11)

- **Upload:** the add-workstation form takes a file by upload. `src/app/api/workstations/upload/route.ts` checks the type and size and saves under the data folder (`save-uploaded-document.ts`).
- **Centring:** our boxes (`FitContentToBox`) and widget frames (`widgetFitScript`) measure what they draw and move it to the middle. Frames report their drawing in a `drawn` message.
- **Browser tests:** `npm run test:browser` (Vitest browser mode, Playwright Chromium, the app's CSS) and `npm run shots:board` (screenshots of saved Haiku boards through the real stage).
- **Reply card:** the reply is a `CaptionCard` floating over the boxes. It shows the sentence being said and the one before, and the transcript opens on request with no auto-follow. `pickCaptionSpot` puts it where it hides least of what the boxes draw, and it steps clear of the floating mascot. The board has no strip for the mascot any more.
- **Checked:**
  - vitest: 1247 tests.
  - test:replay: 1171.
  - test:browser: 6.
  - tsc, lint and check:docs: clean.
  - Both placement browser tests were mutation-checked: each fails when its rule is switched off.
  - Shots at 1440 and 390 viewed: on the phone the card sits above the mascot and covers no drawing.
- **Traps:**
  - Vite finds browser-test deps mid-run, and the first run fails with "Failed to fetch dynamically imported module". Fix: list `optimizeDeps.entries`.
  - Placement runs 250 ms after the boxes settle, so a browser test must wait for several steady reads.
  - A blanket rule "never take a spot touching the mascot" sent the phone card to the top over the drawing. Stepping clear of the mascot is the root fix.
  - Screenshots must be written inside the project (server.fs strict).
- **Not fixed:** the card's centre sits about 7 px off the box centre because of the board's scrollbar gutter.

## Chunk P1: the voice can wait at a point for a part (2026-12-11)

- `SpeechFeed.gateAt(at)` stops the voice at a point until the returned opener runs. A gate behind the voice does nothing, and `skip()` clears all gates. 4 tests.

## Chunk P2: parts tools and tool sets by role (2026-12-11)

- **Tools:** `build_parts` stores the voice's plan (1 to 6 parts, safe unique ids, a title and what each shows). `show_part` marks where a part appears and refuses an id not planned or already shown.
- **Roles:** a request may say `role: "voice"` or `"builder"`. Each role sees and may call only its own tools (`workspaceToolsForRole`, `toolAllowedForRole`). Codex gets the role's dynamic tools; the MCP server gets it from `SYNAPSE_TOOL_ROLE` and sends it to `/api/tools/execute`, which refuses a tool outside the role.
- **Store:** a command goes to the streams of the role that made it, or to all when that role has none. The builder's commands do not count as screen changes, do not end the voice's reply and do not reset its plan. The builder may only build planned ids, and may still build after the voice's reply ended.
- **Warm workers:** Codex and Antigravity keys include the role, so a voice worker is never reused as a builder.
- **Checked:** vitest 1265, tsc, lint, check:docs clean.
- **Traps:**
  - The builder's id check must use the whole plan, not the unshown parts: the voice may reach `show_part` before the builder has written that part.
- **Not done yet:** a builder that reflows visible boxes with columns/rows; a built but unshown box taking its cell at build time (P5 handles the look).

## Chunk P3: voice and builder prompts (2026-12-11)

- The teaching prompt is split into named sections. `buildTeachingPrompt` joins them as before, and its text was checked byte for byte against the old one.
- `buildVoicePrompt` has the teaching rules plus PLAN THE SCREEN IN PARTS, scene cues and a document walk with parts. It has no box-writing rules. `buildBuilderPrompt` has BUILD THE PLAN, each medium, scenes, the screen and quality. It has no lesson tools and no clean-screen rule.
- `streamProviderReply` picks the prompt by role. Antigravity's tool list follows the role too: with no role it had listed `build_parts` and `show_part`, which that turn may not call.
- `build_parts` `keep`: see decision 11, Clearing.
- **Checked:**
  - vitest: 1277.
  - test:replay: 1171.
  - tsc, lint and check:docs: clean.
  - The role-prompt test was mutation-checked: it fails when roles share one prompt.
- **Trap:** tool arguments that arrive as text are parsed as JSON (for Antigravity), so a bad `keep: "story"` is refused as bad JSON, not as "not a list".

## Chunk P4: release at the voice (2026-12-11)

- **Server:** the store keeps a `built` flag per part. Builder put_elements marks its ids built. `show_part` waits for that flag (20 s, `PART_WAIT_MS`), then answers with the box's text, or "not built yet" (`[Parts]` warning). It cancels when a new reply drops the plan. Every set_canvas sent carries a rising `version`.
- **Page:** the menu option "Talk while building" (`partsMode`, off by default) asks the chosen model as `role: "voice"`, and skips the talker. On `build_parts` it starts a builder stream: same model, its own session, prompt from `describe-parts-for-builder.ts`. Runs are chained one at a time. The builder's text is never spoken and its previews never raise the curtain. Its boards apply at once unless an earlier voice board is still held. A box it changed stays unseen in its cell (`waiting` on CanvasBoard) until the voice's `show_part` is reached. Leftovers show as the voice ends, with a warning, or at once when the turn stops.
- **Tests:**
  - Store waits: built, timeout, abort, unplanned. Versions.
  - show_part waits for the builder (order set_canvas → show_part), times out, and cancels.
  - Six component tests with fake voice and builder streams.
  - Pref test.
  - Mutation checks: each of the waiting prop, the stash, the release and the never-spoken text, when removed, fails its test.
- **Traps:**
  - A builder `inspect_scene` goes through the normal branch, so it must not reset `keepGoing`.
  - The voice's planned ids join the leak guard on arrival, but only a box the builder changed is hidden. An old version stays up until rewritten.

## Chunk P5: a released part draws in (2026-12-11)

- When a box leaves `waiting`, CanvasBoard fades the box in (180 ms) and draws its body piece by piece in reading order (`draw-in-pieces.ts`: up to 120 ms apart, 480 ms at most in all, 240 ms per piece). A live widget gets `synapse:reveal` and draws its own body the same way: the same function is put into the widget document with `toString()`. Reduced motion skips both. Logged as `[Parts] drew in`.
- **Tests:**
  - draw-in-pieces (4): reading order, fallback, reduced motion, and the widget reveal posting no error.
  - CanvasBoard: waiting and draw-in, reduced motion.
  - A real-Chromium browser test (`canvas-board-draw-in`): the box is hidden while waiting, then visible, and its pieces animate.
- **Trap:** the browser test caught a waiting box that showed in Chromium but passed in jsdom. framer-motion's layout projection writes the section's inline `visibility` itself and cleared our `hidden`. We now hide with the `invisible` class, which the projection does not touch.

## Chunk P6: live runs with talk while building (2026-12-11)

- The eval takes `PARTS=1` to turn on "Talk while building", and its browser log now keeps `[Parts]` lines.
- **p1h (Haiku):** passed. Longest silence 2.6 s, no unspoken changes, no flashes. The voice waited up to 11.7 s for the builder, but its speech covered the wait. Two `build_parts` were refused for `shows`, and the refusal did not say why: it now names what arrived ("got nothing", "got 601 characters"), and the log has the shape of the plan (field names and lengths, no lesson text).
- **p1l (gpt-6-luna):** passed, but the longest silence was 6.0 s. Luna said one sentence and then sat 6–10 s inside `show_part` waiting for the builder (about 10 s from its start to its first board).
- **Fix, in the coordination:** `show_part`'s wait now ends as the voice's speech nears its end (`part_waiting`, see PLAN, "The wait never outlasts the voice"). In p2l every wait ended this way, and the longest silence fell to 4.2 s.
- **The p2l gaps, labelled from the voice log:**
  - 2.6–4.2 s: the speech ran out while Luna wrote the plan. Codex sends each text whole, so one sentence cannot cover it.
  - 2.9–3.7 s: the next lesson turn starting up.
  - The document walk now asks for two or three sentences before planning (prompt test added).
- **Tests:**
  - Store: `part_waiting` reaches only the voice's stream; it is answered and resolves, a late answer after the part is built is ignored, and an interrupted turn cancels.
  - Tool: talks on well before the cap.
  - Page: answers 4 s before the speech ends, not sooner. Mutation-checked: answering with no lead fails it.
- **p3l (gpt-6-luna, with the prompt change):** passed. Longest silence 3.57 s. All four gaps were lesson-turn boundaries: Luna ends each reply after one slide, then 800 ms of pause plus about 1.5–2.5 s for the next turn's first words. The pause was dead time: the learner's real window to speak is the next turn's thinking, when an utterance still takes the turn. It is now a 200 ms breath, with a test that the learner can take the turn while the next one thinks.
- **Leftover warning fixed:** "the voice ended without showing these parts" fired for parts whose `show_part` was called but still held behind the voice. Only parts never shown count now (mutation-checked).
- **p3h (Haiku) ran away:** it ran 30 min and hit the eval's cap. Haiku sent a cue with `keep_teaching` for every part. Each new cue earned a fresh "answer at once", which neither waits nor counts a part. So the reply never waited, never reached the part cap, and ran 10.7 min ahead of its voice. Fix in the store: never two at-once answers without a counted, waited part between. A regression test replays the pattern: every other call waits, and the cap ends the reply (mutation-checked: 3 tests fail without the guard).
- **p4h (Haiku, with the at-once guard):** passed in 362 s. Longest silence 3.7 s, all lesson-turn boundaries.
- **p4l → p5l (Luna), builder effort:** p4l's builder took 20–34 s per box at medium effort and never had a part ready (`built: false`); one 5.9 s gap was a turn end waiting for it. The Codex builder now runs at low effort (PLAN decision 11). p5l passed: builder 5.5–14.3 s, every part ready in time, longest silence 4.45 s (one 3.2 s first-text time at a turn boundary).
- **Caption covered the taught box (p5l screenshot):** the card sat top-right over compiler_architecture's pipeline. Reproduced in the browser with p5l's board (fixture `p5l-full-board.json`): the diagram measured as its whole box (React Flow's corner credit stretched the extent) and the slide as its whole panel. Fixed at the measurement (diagram = nodes and arrows, slide = page picture, waiting boxes count nothing) and the cost (the taught box weighs `FOCUS_WEIGHT` 5). Browser tests for each; both fixes mutation-checked (weight 1 and whole-box measures each fail a test).
- **Chunk 1, silence causes:** the eval page now records reply requests (voice or builder), write-on answers and the page's parts lines in its own clock, and `label-silence-causes.mjs` names each silence's cause in the summary. Every run from p2l to p5l had been labelled by hand from the voice log. Tests use the p4l and p5l gap shapes.
- **Trophy (decision 12):** a perfect quiz shows a trophy (`data-quiz-trophy`, theme gold `--chart-4`) that rises in over the score, with no motion under reduced motion. The tutor hears "All right: the box shows a trophy." A missed answer shows none; Try again clears it. Checked by eye in Chromium.
- **p6l (Luna, caption fix):** passed in 201 s, 156 s spoken, longest silence 4.56 s, layout covered 0.97. The card sat over empty space in the top box, clear of the pipeline being taught. One builder box outside the plan was refused (`architecture_note`).
- **p6h (Haiku):** passed in 436 s, 434 s spoken, no silence of 2.5 s or more, layout covered 0.99. Haiku taught six parts in one reply with waited keep_teaching calls; the part cap ended it, and the next lesson turn's first audio came 1.3 s after its request. One build_parts refusal (a part's `shows` too short), which Haiku corrected. p6l and p6h harvested; replay 1318 passed.
- **Plan brief length:** p6h's build_parts was refused for a 652-character `shows` against a hard 600, and Haiku then called show_part on the part it thought it had planned. The schema now asks for about 600 characters and refuses only past 1200 (`PARTS_LIMITS`). Test: a 652-character brief is accepted.
- **Reboot lost the eval data:** `/tmp` was wiped with p7l's traces. Eval runs now live in `synapse-local-eval/.eval-runs`, and the helper port is a setting (decision 14) because 18230 was taken by the owner's app.
- **Speech timing log:** each queued chunk logs `[Speech] chunk queued` with its synthesis time and how far ahead of playback it is. In p8l synthesis took 1 to 3.6 s per chunk and stayed 9 to 20 s ahead, so slow synthesis did not cause the gaps.
- **p8l (Luna, parts):** passed in 219 s, 134 s spoken, no log problems, layout covered 0.99. Two long silences, 40.8 s and 23.4 s, both "next turn": the next lesson request left only after the speech ended, and the warm Codex took 39.6 s to start answering. Fix: decision 13 (chain the next lesson reply when the stream ends). Tests: `nextLessonStep` cases, a chained request goes out while the speech still plays and carries no page view, the limit holds across a chain and restarts after the learner speaks, and the learner speaking stops the chain.
- **Rail redesign (decision 15):** `VoiceOptions` (grouped switches and a reply-style choice) replaces the check-mark list in the rail and the header menu, and `FadeScrollArea` scrolls each half with no scrollbar. Tests: the groups, the switches, a reply style never turns both settings on, the fade edge for each scroll position, the rail's two halves, a low row's menu opening upward. In Chromium (`workstation-rail-split.test.tsx`), the halves measure within 2 px of each other at 900 px tall, neither shows a scrollbar, and every option can be reached at 600 px. A first run found the halves 8 px apart from different padding; fixed.
- **Test made stable:** a talk-over-build test counted every non-talker request, so the chained lesson turn made it fail about two runs in three. It now counts only the build's own request.
- **p9l (Luna, chained replies):** passed in 438 s, 397 s spoken (p8l: 134 s), layout covered 0.97, no log problems. Longest silence 16.8 s, down from 40.8 s, with one other gap of 2.5 s or more (2.5 s, talk on late). The 16.8 s gap was a "next turn" whose request left 14.1 s after the voice ended: before chaining, the page awaited the builder (`settleParts`). Fix: a reply's leftover parts now settle beside the next reply, and only that reply's planned parts count, so the next reply's parts wait for its own voice. The regression test fails under both mutations (awaiting the builder, settling every unreleased part).
- **p10l (Luna, settle fix):** failed. The deck step said one sentence ("This deck explains how compilers turn programs into instructions a computer can run.") as a final answer in 3.0 s, with no tool call, and the lesson never started; the eval then waited 917 s for lesson turns. The settle change was not involved: no part was planned. Cause: the prompt's "one sentence on what the document is about, then open it" let the model stop after the sentence. Fix: both teaching prompts now say to show_page the starting slide and teach it in the same reply, and that the sentence is never a whole reply. Test: both prompts carry the rule.
- **p11l (Luna, opening fix):** passed in 316 s, 300 s spoken, no silence of 2.5 s or more, 5 points, layout covered 0.99. One builder box outside the plan was refused (`front_end_stages`), as designed. Harvested.
- **p11h (Haiku, parts):** passed in 1232 s, 1146 s spoken, layout covered 0.98, but two long silences (21.6 s and 18.8 s, both "talk on late") and 16 log problems. Causes found in the log:
  - The chained lesson reply reset the server's plan while the builder was still building the last reply's part (`compile_then_run`). The builder's box was refused as outside the plan, and the voice had to plan and build it again. Fix: a chained request carries `continuesLesson` and the server keeps the plan; a new learner turn still drops it.
  - Haiku called `show_part` a second time for a part already queued and was told "plan them with build_parts first". Fix: a repeated `show_part` answers calmly with no second show.
  - After `keep_teaching`, Haiku turned the page and wrote `build_parts` and `show_part` with no words between. Fix: `show_page` returns a `next` telling the voice to explain the slide before planning (one sentence before building in one-model mode).
  - Tests: the store and route keep the plan only for a chained reply; the page sends `continuesLesson` on chained parts requests; a repeated show; the show_page hint. Mutation-checked: undoing the keep-plan fix or the repeated-show fix fails a test. Harvested (16 boxes added).
- **Eval runner:** a long-lived background eval server is stopped at the two-hour background limit (p12h died with `ECONNREFUSED`). `synapse-local-eval/.eval-runs/run-one-eval.sh <run> <provider> <model>` now starts the app for one run and stops it after. The voice helper loads its speech models after the app is up, so `shareVoiceHelper` retries a refused connection for up to `HELPER_WAIT_S` (300 s) and then stops the run with a clear error.
- **p12h (Haiku, p11h fixes):** the deck step passed in 751 s, 584 s spoken, 11 points, layout covered 0.99, first speech 3.4 s. Log problems fell from 16 kinds to 3. No plan-reset strays, and the repeated `show_part` was answered calmly. Three "talk on late" silences (3.9 s, 26.2 s, 4.6 s): Haiku turns the page after keep_teaching, says one short sentence, then plans, so 4 s of lead was too little. The close step failed with "the page dropped the reply before it finished" after 8 CLI `api_retry` attempts while DNS lookups for the provider failed, so it was a network outage, not our code. Harvested.
- **Learnt keep_teaching lead (decision 2):** the lead is now the model's measured time to speak again after an answer (median of five, plus 1 s, 4–15 s), kept per provider and model. Tests: the median and clamps, ignoring bad times, and a page test where a slow first answer makes the next one come earlier (mutation-checked: a fixed 4 s lead fails it).
- **Phase review fixes (opus):** seven findings, all fixed with tests:
  - The builder's session is kept per provider and model, so a switch starts a new builder conversation.
  - Voice sessions are saved per reply style (`sessionKeyFor` adds `:parts`), and a turn keeps the session it started with.
  - A queued builder gets the learner's words and measurement from when its parts were planned, not from later.
  - A part planned again after it was shown is treated as new.
  - Two `show_part` calls made together for one part show it once and answer both calmly.
  - Tests were added for `describePartsForBuilder`, and a race in the talk-while-building test was fixed (6 of 6 runs pass under load, from 3 of 12).
  - Each fix was mutation-checked.
- **Contrast replay measured a fade:** a harvested p12h box toggles its "Compiler" block every 1.1 s with a 0.4 s transition. The check sampled at 1.2 s, mid-fade, and read 1.23:1, but both rest states are above 4.5:1. The check now waits for finite animations to finish before it measures.
- **p13h (Haiku, learnt lead) ran out the eval's 40-minute cap:** Haiku taught 47 slides in 8 voice replies with 27 built parts. The voice was never behind (no chunk was queued after playback caught up), but the page was closed before anything was measured. Cause, in the eval: `synapseTestTurn` returns the turn's promise, and since decision 13 a turn holds every chained lesson reply. The eval awaited it, so its loop that stops the deck after `KEPT_TURNS` never ran. The deck step now starts the turn without awaiting it. The loop also counted builder requests, which quote the lesson prompt, as lesson turns; it now counts only the voice's requests. The learnt lead worked: across 36 answers Haiku took 2–7.7 s to speak again (mostly about 4 s), and the lead moved between 4 and 6.3 s.
- **p14h (Haiku, learnt lead, eval fixed):** both steps passed. The deck step took 363 s with 357 s spoken, 7 points, and layout covered 0.99. It had no silence long enough to count (p12h: 3.9, 26.2 and 4.6 s). Log problems: Haiku called `show_page` and `perceive_page` after keep_teaching had ended its reply; both were refused as designed. Harvested.
- **p12l (Luna, learnt lead):** both steps passed. The deck step took 220 s, all 220 s spoken, with no silence long enough to count, 5 points, layout covered 0.97 and no log problems. First speech came at 5.9 s. Harvested.
- **p1g (Gemini 4 Hydrogen low, first benchmark):** both steps passed. The deck step took 333 s with 334 s spoken, no silence long enough to count, 9 points, 6 board changes, first speech 8.6 s, layout covered 0.99. One log problem: Hydrogen's ui spec Row used `align: "stretch"`, which the renderer draws but the catalogue refused. Row now takes the same aligns as Stack, with a test that every align the renderer draws is accepted on both. Harvested.
- **Arrows (decision 16):** `point-arrows-at-next-item.ts`, run in every widget page and in ui-spec rows. Root causes found in the replay: an arrow stacked with the next node by the scene runtime was turned back at it (the next item now skips parts sharing its spot), and a turned, stretched arrow measured 210 px tall, picked another target and flipped every 0.6 s (it is now measured unturned). Tests: unit tests for the turn and the unturned box; a replay of all 78 corpus widgets with arrows at 320 and 1200 wide, checking the direction and that no arrow turns again after settling (now run side by side: 46 s, from about 5 minutes); a browser test of Haiku's ui-spec flow wrapping on a narrow box.
- **Fit drift:** a harvested Luna widget grew from 1x to 1.3x in steps that each re-flowed under 2%, but 2.4% in all. The fit now also compares each step with the layout where growing began.
- **Harness and prompt audit (2026-12-12):** silent cuts in tool results now say what was left out: a slide's words past 4,000 characters, a page's raw text past 12,000, elements past 80 (`elementsCut`), and a part's brief echoed past 200 (`cutForModel`, with tests). Stale eval facts were removed from the agent memory. The teaching prompt's "never" rules were checked against saved transcripts: Luna and the latest Haiku run had no tool or builder talk, so they stay. Other audit items (the part cap per reply, effort per role, the inactivity timeout margin) need measured runs first.
- **p2g (Hydrogen) and starved builder boards:** both steps passed, but the board barely changed (2 changes, 1 point), and the voice described boxes the learner could not see. The deck step took 287 s with 320 s spoken and no silence long enough to count. The browser log showed the cause. Each part's "hide the last part" change waits for the voice to reach its place, and each builder board waits behind it (decision 11). Only the newest builder board was kept. Hydrogen wrote about 25 s ahead of its speech, so when one held change fired, a newer change was already held before the newest board. All eight parts were released with `built: false`. Each waiting board now waits only for its own earlier changes (`takeReadyBuilderBoard`, with tests). The eval now lists parts the voice reached before their box was on the board (`unseenParts`), and the deck step fails on any.
- **Every box draws in:** only planned parts used to draw in. A box added by a board change, or a hidden box shown again, appeared in one frame. Every box that comes onto a board already on screen now fades in and draws in its pieces the same way. A board opened with boxes does not animate them. Browser tests cover an added box and a box shown again.
- **p3g (Hydrogen, starvation fix):** both steps passed. The deck step took 191 s, first speech 5.5 s, 4 points, and every planned part was shown (no `unseenParts`). One silence of 7.0 s, "talk on late", is not yet addressed. Its screenshot showed the slide as a thin strip at the bottom of the board.
- **Slide layout and controls (decision 17):** `packUsedRows` merges rows the same boxes cover, so a box spanning four rows no longer squeezes the slide to a fifth of the height. `place-slide-on-board.ts` sizes the slide's box to its page shape and picks a side column when the page comes out bigger there. The slide control bar is gone: wheel or pinch zooms around the pointer, dragging pans, a double-click resets, and arrow keys turn pages. The diagram's "React Flow" label is hidden. The prompt says the page sizes to its shape and is hidden without a word when the screen is busy. Tests: 16 layout unit tests, and 5 browser tests (the p3g board, long notes beside the slide, a phone, zoom and reset, no diagram label).
- **A narrowed box kept its old centring shift:** after the slide moved beside the notes, the notes box had kept a 236 px shift from its wide size, so its text was cut off on the right. `FitContentToBox` stopped at its step limit before recomputing the shift. Past the limit it now keeps the scale but still measures the shift. A browser test failed without the fix and passes with it.
- **Reply card, live words and polish (decisions 18 and 19, 2026-12-12):**
  - The turn error toast.
  - Card widths and clear spots.
  - Room for the card beside a lone slide.
  - The screen report naming what the card hides and covers, and which boxes wait for the voice.
  - Live learner words, folding under the Transcript button.
  - No scrollbars, the picker spacing and the Save/Reset split button.
  - Phonon-2 as an opt-in recogniser.

  Two delegates helped. Astra (GPT 6.3) reviewed the placement design; five of its points were adopted and the rest deferred (decision 18). Neon (Gemini Neon 4) benchmarked Phonon-2 against Parakeet (decision 19).

  Traps found:
  - A 512 px card hiding 28 px of words beat a clear 464 px card on the narrowing margin. It only showed in the full browser file, because the widget text moved by a few pixels.
  - The side-column choice compared against the unshrunk stacked page.
  - The crowded-screen advice said "leave a corner", which contradicts the prompt's "leave no gaps".
  - Mixing "reply" into the fit's memo would have refitted the board on every render; a boolean does it.
  - `uv run --with` resolves past the script's CPU torch source and starts a 3 GB CUDA download; `--index` fixes it.

  Tests:
  - Clear spots win, and the card never stays on a spot that hides something.
  - The side column vs the shrunk stack, and a whole page with no card.
  - Covers and waiting lines in the report, and the focus in the scene.
  - Seven live transcript tests (one request at a time, stale answers dropped, one warning, the trim), the VAD feeding them, and the card's order.
  - The launcher's model flag.
  - A browser test that narrows the card off the widget text.

  Gates: vitest 1430+1, tsc, lint, docs, replay 1725, browser 24.
- **Owner's two follow-ups (2026-12-12):**
  - The card sat on the model's widget, since a pixel of page cost the same as a pixel of widget and the top-right strip hid less area. Spots now rank clear, then page only, then the model's drawing (`page` on the drawn rect).
  - A touchpad two-finger scroll is a plain wheel, which always zoomed, so a zoomed page could not be moved. The press-and-hold started the browser's picture drag; the floating "COMPILER ARCHITECTURE" in the screenshot was its ghost. Now Ctrl-wheel (pinch) zooms, the plain wheel scrolls once zoomed, and the picture is not draggable or selectable.
  - Tests: the owner's layout picks the page over the widget, and a page being taught does not. In the browser: the slide is the only `page` rect, and the pinch, two-finger scroll and drag gestures. Both new tests failed on the old code.
- **Review fixes for decisions 18 and 19 (2026-12-12).** One opus review (code-review high plus security-review) of the uncommitted range. Every finding fixed, each with a test that fails without it:
  - The final transcript waited behind a live preview of the whole turn: one recogniser, and it cannot stop a request midway. A stretch of speech now closes at a pause past 8 s (or at 12 s), keeps its words, and later previews read only what follows (decision 18).
  - Open-mic speech in push-to-talk mode showed live words that never went away. Live words now start only when the speech can become a turn, and speech that is dropped (echo, the voice's tail, too short, no room for a turn, muted) clears them (`discard`).
  - A pause while holding to talk restarted the live words and wiped what was said before it.
  - Muting cut speech off but left its words on the card.
  - Room for the card beside a lone page was made even when the page sat between other rows, where the card never goes.
  - The card opening with the first live words, then closing on dropped speech, would make the page jump twice; once opened by the learner's words it stays.
  - `covers` named controls of boxes still waiting to draw in.
  - A bare "quota" or "429" in an ordinary error read as a usage limit.
  - Screen readers announced every live guess; now only the settled words.
  - A plain wheel over a fitted page zoomed it, taking the board's scrolling (it was there before this phase).
  - Holding the button on a zoomed page stopped it taking focus, so the arrow keys stopped working.
  - Phonon-2's package is pinned to the measured 0.2.19.
  - New tests for the toast and the provider names.

  Security pass: no findings beyond the pin. Spawns use no shell, origin checks apply, and no login files are read.

  Gates: vitest 1446, tsc, lint, docs, browser 25, replay 1725.
- **Reply card uses the free space (owner, p4g screenshots, 2026-12-12):**
  - In p4g the card covered the empty bottom of the compiler-stages box. Box frames were never measured, so an empty box counted as free space. Every box's frame is now measured, waiting boxes included. A spot clear of every frame comes first, then a box's empty part, then the page, then the model's drawing. Frames stay out of the report's `hides`. Commit d02ea8c; its browser test fails without the fix.
  - A clear card now centres in the free span at its height. The span runs between the board insets and the nearest thing drawn beside it: a box frame, the page or the model's drawing. Under a slide with a widget beside it, the card sits in the middle of the space below the slide, not in the board's corner.
  - Trap: framer-motion's layout glide moves boxes by transform, and no ResizeObserver or MutationObserver sees a transform. The last placement ran mid-glide, against box widths of 516 and 1020 when the final widths were 419 and 977. Each box now places the card again in `onLayoutAnimationComplete`. The browser test fails without that hook.
  - A first version took the span from box frames only, so it slid the card onto words outside any box: 286 px across a 464 px card. The span now ends at any drawn rect, and that unit test expects a 6 px shift.
  - Gates: vitest 1448, tsc, lint, docs, browser 27.
- **Wrapped pills become rounded rectangles (owner, p4g, 2026-12-12):** Hydrogen's "1. SCANNER (LEXICAL ANALYSIS)" badge (`border-radius: 999px`) wrapped onto two lines and looked like a blob. Every widget page now runs `square-wrapped-pills.ts`: an element shaped as a pill (radius at least half its height, at least 1.5 times as wide as tall) whose text runs past one line gets a 12 px radius. It gets its own radius back when the words fit on one line again. Circles stay round. Only the radius changes, so the fit is unaffected. The ui-spec Badge already never wraps (`whitespace-nowrap`). The replay test `widget-pills.replay.test.ts` runs 15 corpus widgets with pills at 320 and 1200 px, plus the p4g badge. Without the script, the p4g badge and Hydrogen's `compiler_errors` at 320 px fail. Gates: vitest 1448, tsc, lint, docs, replay 1757.
- **Widgets centre top to bottom too (Neon and Astra reviews, 2026-12-12):** a widget whose fit is held by its width drew across the top of a tall box and left the rest empty. `widgetFitScript`'s `centre()` now moves the page down to the middle as well, read back from the computed translate like the sideways move. The board's `drawn` message includes the move. A page that runs past the bottom has no slack, so it never moves. Trap: a translate extends the page's scroll height, so a check on `html.scrollHeight` would turn the move off again; the replay harness's "taller than its box" check subtracts the move. jsdom has no computed `translate`, so it is guarded. Two replay tests were added (a short row moves down to the middle; a long page stays), and every corpus widget is also checked for content pushed off the bottom. Gates: vitest 1448, tsc, lint, docs, replay 1759.
- **show_part says what scene 1 shows and how to move on (Neon 4, Astra 2; p4g, 2026-12-12):** `onScreen` stripped the tags from every scene at once. For p4g's `compiler_stages` it gave Scanner, Parser and Semantic Analysis while the screen showed only Scanner. Hydrogen talked through all four stages and never cued a scene. `describeWidgetScene` drops parts whose `data-scene` range excludes the scene, using the runtime's rule ("N" only, "N+" from N on). It walks tags in balance, with void and self-closed tags, so nested parts go with their scene. A widget box reads "scene 1 of N: …". show_part also returns `scenes` (how to cue scene 2 with `args {"n": 2}`) and `commands` (`scene` plus the `synapse.on` names in the widget's script). On the real p4g widget: "scene 1 of 4: 1. Scanner (Lexical Analysis) · Breaks total = 2 + 3 into 5 tokens …", commands `["scene"]`. 6 tests. Gates: vitest 1454, tsc, lint, docs.
- **The model sees the board as it is now (decision 20; owner "the model must know the viewport after a resize", Neon and Astra reviews, 2026-12-12):** `measure-board-for-model.ts` reads the board and each box's `offsetWidth/Height` (resting size, unaffected by the layout glide) when each request is sent. Voice requests send it in `workspaceView.board`; the builder sends a top-level `board`, parsed with the same checks (24 boxes, plain ids, 1 to 20000 px) and used only for `[Now:]`, never stored. `describeBoard` lists measured sizes when every shown box has one. The builder brief uses the learner's words with "the lesson is going on from there" on a chained reply, drops the page JSON, and cuts the voice's words to 320 chars. 14 new tests. Gates: vitest 1470, tsc, lint, docs.
- **A phone board is one column (decision 21; owner, 2026-12-12):** a new browser test renders the p5l board at 390×800 with the slide and a corner mascot. Before the change it showed two boxes of about 180 px side by side, with the widget's words clipped (screenshot `browser-tests/shots/out/caption-phone-390.png`). Now every box takes the board's width, and the reply card stays inside the board and off the mascot. A jsdom test checks one column at 390 px; the reflow test moved to 500 px, which still gives 2 columns. Review points not taken, with reasons: decision 22. Gates: vitest 1473, tsc, lint, docs, browser 28, replay 1759.
- **Three fixes from the owner's screencast (decisions 23 to 25, 2026-12-12):** read from 40 frames of the 6.7-minute recording (no audio, no dev log). The card changed spot or width on almost every caption from 3:15 to 6:35; at 5:35 the voice said it would bring back the debit-and-credit board and at 5:45 it came back rebuilt ("Not up or down" for "Not good or bad"); at 4:25 it said "Tell me when you want the next step" and the next board came at once. A unit test reproduced the hop (a longer caption at top-centre grew over the board title and the card jumped to top-right at 464 px) before the fix. Tests: 5 caption unit tests, 1 browser test (spot and width the same for a 1-line and a 30-word caption), 5 `show_earlier_boxes` tests, 2 prompt tests, 2 hand-over tests. Trap: Python `"\b"` in a heredoc wrote a backspace into a regex. Not fixed, seen at 6:05: the 10,000 balance board drew dark text on a dark background. Gates: vitest 1487, tsc, lint, docs, replay 1759, browser 29.
