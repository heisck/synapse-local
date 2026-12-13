# phase-8-no-silence-between-parts: plan

**Goal:** A lesson sounds like one presenter talking. Between two parts of a lesson the learner hears no silence longer than about 3 s. The parts are slide to slide, box to box, and one model turn to the next. The screen stays in step with the voice as it does after phase 7.

The owner also asked (same day) for better spatial awareness and attention to detail from the model, and an overall better experience. So the boxes must use the space they are given, and the model must be told plainly when a box looks wrong.

**Why:** the owner asked for "no silent waiting" (phase 7 owner test, 2026-12-11). After phase 7 the longest gaps were still 6.2 s on Haiku (r11) and 5.4 s on gpt-6-luna (l10). The owner also asked for 50 to 100 user-style test runs; phase 7 ran about 25.

## Decisions

1. **Measure before changing.** Each silence the eval finds gets a cause, read from the voice log around it:
   - *resume*: a waited keep_teaching was answered and the model's next words came late.
   - *new turn*: the reply ended and the next lesson turn started only after the voice stopped.
   - *speech*: the words were there but the audio was late.
   - *other*.
   The summary prints the count and longest gap per cause. A fix is kept only if its cause's gaps shrink in live runs.
2. **The head start learns the model's pace.** A waited keep_teaching is answered a lead before the voice reaches it. The lead is learnt per provider and model (`learn-keep-teaching-lead.ts`): the time from each answer to the model's next words, median of the last five, plus 1 s, clamped to 4–15 s, starting at 4 s. In p12h Haiku took 4.9, 7.8, 8.6 and 30.1 s to speak again after a fixed 4 s lead, leaving silences of 0.9, 3.9, 4.6 and 26.2 s. A changed provider or model starts again at 4 s.
3. **The next lesson turn starts before the voice ends.** When a reply ends and the lesson will go on, the next turn's request goes out while the voice still has about the lead time left, not 0.8 s after it stops. Its words queue behind the current voice. Its screen changes already wait for the voice (phase 7). If the learner speaks first, the early turn is stopped as any turn is now.
4. **Test runs are mostly short, and every run is harvested.** The phase 7 rules stand: only Haiku and gpt-6-luna, run on the isolated eval copy, never :3001. Each run is harvested and replayed.
   - The sweep runs sets 1–4 across both models.
   - The phase 6 items still untested live go in as their own steps: the last-page guard and the 4 s lead board hold.

5. **Boxes fill their space by layout, not by asking the model.** In r11, Haiku's `ui` box was a row of three cards that sat at the left and left about 70% of the full-screen box empty. The cards kept their content width. Cards in a row now grow to share its width from a 12rem base and wrap below that. A fix in the renderer helps every model on every lesson; a prompt rule only helps the model that obeys it.
6. **The model is told about wasted width as well as wasted height.** The screen report already says when a box's content fills little of its height. It gets the same check for width, measured from the content's real extent. Then a narrow drawing in a wide box is reported as "mostly empty" with the numbers, and the model can fix it in the same turn.

7. **A document is added by upload.** The add-workstation form takes a file through an upload button, not a typed path. The server checks the type and size (`MAX_DOCUMENT_BYTES`), saves the file under the app's data folder, then adds it as a typed path was. The owner asked for this on 2026-12-11.
8. **Boxes centre what they draw.** A model often draws its content at the left of a wide box. The app measures the drawn extent and moves it to the middle, in our own boxes (`FitContentToBox`) and inside widget frames (`widgetFitScript`). Root fixes from the browser tests:
   - The children move and the wrapper clips (`overflow-x: clip`), so the box never scrolls sideways.
   - The move is read back from the computed translate, so a re-measure mid-glide is right.
   - A MutationObserver re-centres when a script adds content, because a ResizeObserver does not fire for that.
9. **Layout is tested in a real browser.** Vitest browser mode runs Playwright Chromium with the app's CSS (`npm run test:browser`), all free and local. `npm run shots:board` screenshots saved model boards with the reply card, for a check by eye. jsdom cannot measure layout, so centring and placement bugs only showed here.
10. **The reply floats where it hides least.** The reply is a caption card over the boxes, not a strip under them. The board measures what each box really draws: widget frames report it, a diagram is its nodes and arrows, the slide is its page picture, our other boxes are measured, and a box still waiting for the voice counts nothing. The box being taught (the last one pointed at or landed) costs five times as much to cover (`FOCUS_WEIGHT`): in p5l the card sat over the pipeline Luna was explaining, because the diagram and slide counted as whole boxes and every box cost the same. The card takes the bottom or top spot (centre, right or left) that covers the least of it, and only moves when that saves at least 15% of its own area. It shows the sentence being said and the one before, not a scrolling wall. Earlier turns open on request and never scroll by themselves.
    - **The mascot floats over the board (owner, 2026-12-11).** No strip is kept for it, so the boxes get the full height. The card steps up from the bottom, or down from the top, just far enough to clear the mascot. It takes another spot only when that hides less of the drawing.
11. **The voice talks while a second session builds; each part shows when the voice gets to it.** This replaces chunks 2 and 3. A head start and an early next turn only shorten the gap: one model stream must stop talking to write a widget, and that is the cause.
    - **Voice:** the learner's chosen model. It keeps the teaching, the slides and the light tools (show_page, control_element, keep_teaching). It no longer writes boxes. It calls `build_parts` once with the parts in order, each `{id, title, shows}`. It says first what the learner needs before the first part, calls `show_part {id}` where that part should appear, then talks about it.
    - **Builder:** a second session of the same model, with no voice, started when `build_parts` arrives. It builds each part as its own box, in order, with put_elements and its screen checks. Its text is never spoken.
    - **Release:** a part shows when the voice reaches its `show_part` and the part is built. If the voice gets there first, the voice waits at that point. After 20 s it goes on, with a `[Parts]` error in the log. Parts still unreleased when the turn ends show then, with a warning.
    - **Where the wait lives (P4):** `show_part` waits on the server until the builder has written that part, up to 20 s. The voice model cannot write past the call, so its speech stops there by itself. The builder's board then always reaches the page before the voice's `show_part`. The answer tells the voice what the box really shows (`onScreen`), or that it is not built yet.
    - **The wait never outlasts the voice (P6):** while `show_part` waits, the store sends the page `part_waiting`. The page answers it `KEEP_TEACHING_LEAD_S` (4 s) before the voice's queued speech ends, like a waiting `keep_teaching`. The voice is then told the part is not built yet and talks on about its idea, and the part shows when it is built. Before this, gpt-6-luna said one sentence and then waited 6–10 s for the builder in silence (p1l eval: longest silence 6.0 s). Haiku talks longer before `show_part`, so its 11 s waits were already covered (p1h: 2.6 s).
    - **Lesson-turn boundary (P6):** the pause between a kept turn's speech and the next lesson turn is a 200 ms breath (was 800 ms). Lesson replies now chain before the speech ends (decision 13); the pause is left for turns that were not chained. The learner's window to speak is the next turn's thinking, about 1.5–2.5 s, when an utterance still takes the turn.
    - **At-once answers stay bounded (P6):** `keep_teaching` answers at once after an unspoken screen change, but never twice without a waited, counted part between. A model that ignores the answer still waits for its voice and still reaches the part cap.
    - **The builder thinks at low effort (P6):** a Codex builder turn runs at `low` reasoning effort, the voice at `medium`. In p4l the builder took 20–34 s per box at medium, so no part was ready when the voice reached it; in p5l at low it took 5.5–14.3 s and every part was ready in time.
    - **Order across two streams:** the store stamps every board change it sends with a rising `version`. The page holds a builder board behind any earlier voice change still waiting for speech (else that change would show early), and drops a board older than the one shown.
    - Known gap: a planned id already on screen goes unseen as soon as the builder rewrites it, which can be before the voice reaches its `show_part`.
    - **Space:** a part not yet shown keeps its place on the board, invisible, so nothing jumps when it appears.
    - **Drawing:** a released box draws in. Its frame fades in, then its content appears piece by piece in reading order over about 0.6 s, with no stagger under reduced motion.
    - The voice is the chosen model, not the small talker, because the voice decides what is taught. The talker mode (`fastReplies`) is unchanged.
    - **Clearing:** `build_parts` takes `keep`, the boxes on screen the new parts build on. Every other box but the slide hides when the voice reaches `build_parts`, so the builder lays its parts out on a clean grid and never needs to hide anything. A planned id already on screen stays up; its new version shows at its `show_part`.
    - **Prompts:** the voice keeps every teaching rule and plans parts instead of writing boxes (`buildVoicePrompt`). The builder gets how to build each medium, scenes, the screen and quality, and is told it is never heard (`buildBuilderPrompt`). The one-model prompt is unchanged, byte for byte.
    - Tool sets follow the role. The voice has no put_elements, arrange_elements, remove_elements, find_images or find_videos. The builder has no page, lesson or session tools.
12. **A trophy for a perfect quiz.** When every question of a quiz box is answered right, the box shows a trophy and the voice says well done once. (Done: a gold trophy rises in over the score, still under reduced motion; the tutor's quiz message says the trophy is on screen, so the voice can say well done once.)
13. **The next lesson reply is asked for while the voice still talks.** When a lesson reply's stream ends and the lesson goes on, the page sends the next lesson request at once, inside the same turn, instead of after the speech ends. Its words join the same speech queue, and its board changes wait for the voice like any other. In p8l the next turn only started 200 ms after the speech ended, so the model's start-up (1 to 40 s on a warm Codex) was all silence: 40.8 s and 23.4 s gaps, while 7 to 20 s of voice was still queued when each stream ended. The chained request does not wait for the builder, and it carries `continuesLesson`, so the server keeps the last reply's plan: a part still being built lands and shows when the voice ends. Only a new learner turn drops the plan (p11h).
    - The rule for going on is one pure function (`nextLessonStep`), used both when the stream ends and when the speech ends; the speech-end path only runs when nothing was chained (talker mode, a stopped chain).
    - A chained request sends no page view: the voice may not have reached a slide change the last reply made, and the old view would undo it on the server. It sends the measured free space only when nothing is held for the voice.
    - The chain stops at the limit of turns in a row, on a question, on the deck's last page, when the learner speaks, and while the learner's words over a build are still being answered. The whole chain is saved as one turn in the history.
14. **The voice helper's port is a setting.** `SYNAPSE_VOICE_HELPER_PORT` (default 18230) sets the helper's port for the app, the start script and the eval helper share, so an eval copy can run beside the owner's app.
15. **The rail's voice options are grouped switches, beside the workstations (owner, 2026-12-11).** With voice mode open, the rail splits into two equal halves, options above and workstations below. Each half scrolls on its own, with no scrollbar or arrow buttons: a fade at an edge shows more is there (`FadeScrollArea`). Options are grouped under Screen, Conversation and How replies are made, and each is a switch, not a check mark. Fast replies and Talk while building were two check marks that never ran together (a parts turn has no talker), so they are now one three-way choice (One model, Fast replies, Talk & build), with a line under it that explains the chosen one. A row low in the list opens its menu upward.
16. **Arrows point at the next item wherever it lands (owner, 2026-12-12).** Models draw a flow once, for the width they imagined, and a row that wraps on a narrow box puts the next stage below its "→". After each layout change the app turns every arrow-only element in a flex or grid row to point at the next item: down when it starts below, back when it sits to the left. It only rotates the arrow, so nothing else moves and the zoom fit is unaffected. Widget pages run it as a script (`pointArrowsAtNextItemScript`) and ui-spec rows call the same pass (`pointArrowsIn`). Parts that the scene runtime stacks in one spot are not "next"; the item after the stack is. The arrow is measured as laid out, before its turn, or a stretched arrow flips back and forth.
17. **The slide hugs its own shape and can sit beside the boxes (owner, 2026-12-12).** In p3g the slide sat in a thin strip at the bottom, with empty space on both sides, too small to read. Three causes, each fixed where it starts:
    - Rows that one box spans together (notes over rows 1 to 4) counted as four rows, so the slide's single row got a fifth of the height. `packUsedRows` now merges rows that the same boxes cover.
    - The slide's box was a grid cell of any shape, and the page was letterboxed inside it. The board now knows the page's shape (`onPageAspect`) and sizes the slide's box to wrap the page (`place-slide-on-board.ts`).
    - On a wide screen, a slide alone in its rows may move to a side column, at most 70% of the width (`SLIDE_SIDE_MAX_SHARE`), when the page comes out bigger there than stacked. The other boxes keep their order beside it.
    - The control bar is gone. The model turns pages. The learner pinches (or holds Ctrl and uses the wheel) to zoom. The plain wheel never zooms: over a fitted page it scrolls the board, as everywhere else (review, 2026-12-12: zooming there took the board's scrolling and cancelled sideways swipes). Once zoomed, two fingers or the wheel move the page, as dragging does, and the picture can't be dragged or selected (owner, 2026-12-12: after a pinch, two fingers zoomed again, and holding the button dragged a ghost of the picture). A double-click resets, and arrow keys turn pages. Diagrams no longer show the "React Flow" label.
    - When the screen is busy, the model hides the page with `hide_page` and says nothing about it.
18. **The reply card makes room, says what it covers, and shows the learner's words as they talk (owner, 2026-12-12).**
    - A refused or rate-limited turn shows a short toast that names the provider and what to do (`describeTurnError`, `TurnErrorToast`), not the raw CLI text in the reply.
    - The card's width adapts. It tries a few widths at each spot (`captionSizes`), and a spot that hides nothing always beats one that hides something. Narrowing and staying put only break ties between spots that are alike in that. Astra's review found the old margins let a 512 px card over 28 px of words beat a clear 464 px one, and a browser test caught it.
    - With no clear spot, the card covers the document's page before anything the model drew (owner, 2026-12-12, from a screenshot where it sat on the model's widget over a zoomed page). Spots rank as clear, then page only, then the model's drawing. A page the model is pointing at counts as its drawing.
    - When the card shows, a slide alone in its rows leaves room for it: it moves to the right and shrinks to `SLIDE_SHRINK_FOR_CAPTION` of its width at most. With no card, the page stays whole and centred. The side column is weighed against the shrunk stacked page, not the unshrunk one.
    - The screen report tells the model where the card sits, what it hides, and which buttons it covers ("covers Check answer in quiz, so the learner cannot press it"). It also says which boxes are not shown yet because they wait for the voice. The card is placed with the same focus box the board uses. The advice for a crowded screen is to hide a box or the page, never to leave a gap, which the prompt forbids.
    - While the learner talks, their words show live (`transcribeWhileSpeaking`). Every 0.7 s of new speech, the open stretch of speech goes to the local recogniser, one request at a time. The final transcript still decides what is sent. A stretch past 8 s is closed at the learner's latest pause (or at 12 s with none), its words are kept, and later previews read only what came after. Root cause it fixes (review, 2026-12-12): previews and the final transcript share one recogniser that cannot stop a request midway, so a preview of the whole turn (up to 30 s, about 2.5 s to read) held up the final transcript; a stretch costs about 1.2 s at most (Parakeet: 1221 ms for 14.4 s). Speech that is dropped (echo, too short, muted, or open-mic speech while push-to-talk is on) clears its words, and held speech keeps its words through a pause. Once the live words have opened the card, it stays, so dropped speech can't make the page jump twice.
    - Card order: the Transcript button sits on top with the learner's words under it. When the reply starts, the words fold away, the button shows them again, and the reply sits below.
    - No scrollbars anywhere (fades show more content instead), spaced picker rows, no data path under the Group input, and Save and Reset as one split button.
    - Deferred from Astra's proposal: publishing the card's placed spot instead of placing it again for the report, one coordinate origin, a frozen screen report per request, gating builder board changes on speech cues, `show_part` saying queued or shown, more than one region per drawing for staying put, and a reserved strip for the card.
19. **Phonon-2 speech recognition is opt-in; Parakeet stays the default (2026-12-12).** Neon benchmarked both on an i5-1335U with 4 threads. Phonon-2 was faster: 83, 133, 282, 436 and 895 ms on 1, 2, 4, 7 and 14 s clips, against Parakeet's 213, 269, 511, 716 and 1221 ms. It also used less memory (985 vs 1459 MiB) and a smaller download (164 vs 661 MB). But its word error was worse on clean read speech (2.85% vs 1.68% over 40 clips), and it garbled code words: "localhost" became "look alvast", and in our own helper "git rebase" became "Jitry Base". A tutor for technical documents needs those words, so the default stays. `SYNAPSE_STT_MODEL=phonon-2 npm run dev` runs it. The launcher adds the `fermion-research` package for that run, pinned to the 0.2.19 that was measured, with the CPU torch index, because uv resolves `--with` packages past the script's own torch source: the first try started pulling CUDA torch (about 3 GB). Checked live on the eval port: 0.35 to 0.46 s for 4 to 8 s clips, and speech still worked. Not on Intel Macs, where the package needs numpy below 2 and the helper needs numpy 2.
20. **Every request tells the model the board as it is now, and the builder brief carries no internal nudges (Neon and Astra reviews, 2026-12-12).** The board size was read once at turn start, so a chained reply or a request after a resize described the old screen, and the builder (which sends no view, so it cannot move the learner's place) was told no board at all. Each voice request now measures the board when it is sent, with each box's resting size (`measure-board-for-model.ts`), and the builder sends the same as a read-only top-level `board` that only feeds its `[Now:]`. `describeBoard` gives the measured sizes ("slide 1000×569, compiler_stages 428×900") when every shown box was measured, else the old equal-cell estimate. Box sizes are left out while a board change is held for speech, as the boxes on screen are then not the server's. The builder brief now gives the learner's own words (or "the learner has not spoken since" for a turn the page started), not the "(Not spoken: …)" lesson prompt, drops the turn-start page JSON, and keeps 320 chars of the voice's words instead of 800, since the parts already say what each box shows. Both reviewers proposed 160; 320 keeps two or three sentences of terms.
21. **A phone board is one column (owner's p4g phone check, 2026-12-12).** Two 180 px columns fit a 390 px board, so a widget got about 180 px and was fit-scaled past reading. `columnsThatFit` gives one column under 480 px, and both the board and `describeBoard` ("Narrow: one column, as on a phone") use it. `MIN_COLUMN_PX` stays 180 because it also decides when the slide sits beside boxes on a wide screen.
22. **Review points weighed and not taken (Neon and Astra reviews, 2026-12-12).** Each was checked against the code or the p4g logs:
    - Removing `set_layout` and `set_screen_sharing`: they are not dead. They still arrange the slide view when no boxes show.
    - Collapsing hidden boxes: they are already brief (id, kind, title, no content), so it would save about 15 chars a box. The title is what lets the model bring one back.
    - Deduping `PUT_BOX_SCHEMA`: the second copy is `element`, decision 46's fix for the `,,0` that ended long `elements` lists. `$ref` is not safe across every CLI's tool schema.
    - Slimming get_workspace_state: 0 calls in p4g, and its raw `scene.canvas` is already replaced by the text.
    - Widget `contentFill` from `data-drawn`: the only empty widget seen (p4g `compiler_stages`) has scenes, so scene 1 is meant to look empty and the advice would push the model to cram or shrink it. Vertical centring fixed the look.
    - Reading the card's live rect for the report: the report predicts where the card settles, including the new `shift`, because the card moves after the boxes do and the live rect would be mid-glide.
    - Measuring builder boards held for the voice: 1 in p4g, and a true measure would need a hidden second board.
    - Holding the builder's layout until the cue: no failure seen, and it is a large change.
    - Resetting the builder session each plan: needs a latency and cache measurement first.
    - `SLIDE_SIDE_MAX_SHARE` 0.7 to 0.55: an owner call, since the owner set the demo at about 60%.
23. **The reply card is placed for a full caption and holds its spot while only its words change (owner's screencast, 2026-12-12: "the transcript box was hopping around").** Three causes, each fixed: the card was placed at its current height, so a caption that grew to three lines no longer fit its spot and jumped; it was placed again whenever its own size changed and its spot reset each reply; and over a box's empty frame part it scored the area covered, so a narrower card always "won" and the width changed caption by caption. Now `planCaptionSize` places the card as if it held three lines (`CAPTION_PLANNED_LINES`, the caption window's 36 words), `describeBoardForCaption` keys the board (size, drawn rects, mascot) and while that key is unchanged the card keeps its spot and width unless it would cover the model's drawing, the spot carries over between replies, and a frame part costs its share of the card, not its area.
24. **The voice brings an earlier box back with `show_earlier_boxes` (owner's screencast, 2026-12-12).** Asked "go back to the earlier diagram", the voice said the boards are kept, then planned it again, so the builder drew it from scratch with new words. Hidden boxes stay on the board and `[Now:]` lists them, but the voice had no tool to show one. `show_earlier_boxes {ids, keep?}` unhides 1 to 4 hidden boxes as they were and hides the rest except `keep` and the slide; its `set_canvas` is held for speech like any voice board change. It refuses an unknown id with the list it can bring back, and returns `onScreen` plus scene cues for a widget (it restarts at scene 1). Voice only: a single model brings a box back with `put_elements {id, hidden: false}`.
25. **A hand-over line makes the lesson wait (owner's screencast, 2026-12-12).** The owner asked to go section by section and wait for "continue"; the model said "Tell me when you want the next step" and went straight on, because a lesson reply ending on a statement goes on (decision 48). The prompts now allow one short hand-over line, and no keep_teaching, only when the learner set that pace; `handedOverToTheLearner` hears such a line in the last two sentences ("tell me when", "let me know when", "when you're ready", "I'll wait", "take your time") and `nextLessonStep` then waits, with or without keep_teaching. Since the prompt bans the line otherwise, taking it at its word is safe.

## Code map

| File | Change |
| --- | --- |
| `model-tests/e2e/spoken-teaching-sequence.mjs`, `model-tests/e2e/read-dev-log.mjs` | Label each silence with its cause; summary per cause |
| `src/components/voice/voice-mode.tsx` | Learnt lead per model; early start of the next lesson turn |
| `src/lib/tools/lesson-pacing.ts` | The lead estimate (pure, unit-tested) |
| `src/components/widgets/widget-registry.tsx` | Cards in a Row share its width |
| `src/lib/tools/measure-workspace-scene.ts`, `src/lib/workspace/describe-screen-layout.ts` | Width fill measured and reported |
| `src/lib/speech/split-reply-into-speech-chunks.ts` | A gate in the speech feed: no speech past a closed point |
| `src/lib/tools/workspace-tools.ts`, `src/lib/tools/teaching-prompt.ts` | `build_parts`, `show_part`, tool sets by role; voice and builder prompts |
| `src/lib/providers/stream-provider-reply.ts`, `src/lib/conversation/parse-conversation-request.ts` | The builder role |
| `src/components/voice/voice-mode.tsx` | Starts the builder, holds built parts, releases them at the voice |
| `src/components/workspace/canvas-board.tsx`, `src/lib/widgets/build-widget-document.ts` | Waiting parts keep their place; a released box draws in |
| `src/components/workspace/caption-card.tsx`, `src/lib/workspace/pick-caption-spot.ts`, `src/lib/voice/caption-window.ts` | The floating reply card |
| `src/lib/workspace/centre-drawn-content.ts`, `src/components/workspace/fit-content-to-box.tsx` | Centring what a box draws |
| `browser-tests/`, `vitest.browser.config.ts` | Real-browser layout tests and board screenshots |
| `src/lib/workspace/place-slide-on-board.ts`, `src/components/workspace/slide-viewer.tsx` | The slide's box wraps its page; side column; zoom by pinch or Ctrl and the wheel, drag to pan |
| `src/lib/voice/describe-turn-error.ts`, `src/components/voice/turn-error-toast.tsx`, `src/lib/providers/provider-names.ts` | The turn error toast |
| `src/lib/workspace/pick-caption-spot.ts`, `src/lib/tools/measure-workspace-scene.ts`, `src/lib/workspace/describe-screen-layout.ts` | Card widths, clear spots, and what the card hides and covers in the screen report |
| `src/lib/voice/transcribe-while-speaking.ts`, `src/lib/voice/local-mic-vad.ts`, `src/components/workspace/caption-card.tsx` | Live learner words and the card's order |
| `voice-helper/voice-helper.py`, `scripts/dev-with-voice-helper.mjs` | Opt-in Phonon-2 (`SYNAPSE_STT_MODEL`) |
| `src/components/workspace/canvas-board.tsx`, `src/lib/workspace/pick-caption-spot.ts` | The card planned at three lines, held while the board is unchanged (decision 23) |
| `src/lib/tools/workspace-tools.ts`, `src/lib/tools/teaching-prompt.ts`, `src/components/voice/voice-mode.tsx` | `show_earlier_boxes`; the learner's own pace (decisions 24, 25) |

## Chunks

1. **Silence causes in the eval.** (Done: `model-tests/e2e/label-silence-causes.mjs`; each silence in the summary carries `cause`: next turn (with `afterBuilder`), talk on late, waiting for part, quiet mid-reply.)
   - Files: the two model-tests files above.
   - Test: gap shapes from p4l and p5l. Saved traces before p6 cannot be replayed: their voice log and their audio use different clocks.
   - Done when: the summary prints gaps per cause.
2. ~~Learnt head start~~ and 3. ~~next lesson turn starts early~~: replaced by decision 11 (chunks P1 to P6).
0. **Boxes use their width.** (Done first, from the r11 screenshot.)
   - Files: `widget-registry.tsx`; then `measure-workspace-scene.ts`, `describe-screen-layout.ts`.
   - Tests:
     - Cards in a row get the grow and basis classes; badges in a row don't.
     - A box whose content spans little of its width gets the "mostly empty" advice with the width figure. A full box doesn't.
     - A box with no measured width says nothing.
   - Done when: the next live screenshot of a card row spans the box.
5. **Upload, centring, browser tests, reply card.** (Done: decisions 7 to 10.)
P1. **Speech gate.** `SpeechFeed.gateAt(at)` returns an opener; no chunk is cut past a closed gate.
   - Tests: speech stops at the gate and goes on once it opens; a gate already passed does nothing; skip() clears gates.
P2. **Parts tools and tool sets by role.**
   - Files: `workspace-tools.ts`, `stream-provider-reply.ts`, `parse-conversation-request.ts`.
   - Tests: build_parts checks its ids (unique, safe, 1 to 6 parts) and stores the plan; show_part refuses an id not in the plan; each role sees only its tools; the builder never resets the voice's reply count.
P3. **Voice and builder prompts.**
   - Tests: the voice prompt has the parts rules and no box-writing rules; the builder prompt has the box rules and says it is never heard.
P4. **Release at the voice.**
   - File: `voice-mode.tsx`.
   - Tests (fake streams):
     - A part built before its cue shows at the cue.
     - A cue reached before its part is built holds the voice until the part lands.
     - A part never built lets the voice go on after the timeout.
     - Unreleased parts show at the end.
     - The builder's text is never spoken.
P5. **Draw-in.**
   - Files: `canvas-board.tsx`, `build-widget-document.ts`.
   - Tests: a waiting part keeps its cell, unseen and hidden from screen readers; on release its pieces appear in reading order (browser test); reduced motion shows it at once.
P6. **Live check.**
   - Run Haiku and gpt-6-luna lessons on the eval copy.
   - Done when the longest gap between parts is 3 s or less and nothing shows before the voice reaches it.
4. **Sweep.**
   - Run sets 1–4 on both models, at least 30 runs in total, plus the two phase 6 live checks.
   - Fix what the runs find, each fix with a test.
   - Done when: two clean sweeps in a row.
