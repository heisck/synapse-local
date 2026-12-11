# phase-7-voice-screen-sync: plan

**Goal:** Make the voice and the screen move together like a presenter going through slides. What the voice talks about is on screen at that moment: nothing is described before it appears, and nothing appears after the voice has moved on. Building never shows half-made boxes. The learner's own choices stick (slides on or off), and the voice says numbers, units and short forms correctly.

**Why:** the owner's test on 2026-12-11 scored 4/10 overall and 6/10 for rendering. The voice ran ahead of or behind the boxes. Half-built boxes flashed. The slides came back after the learner closed them. Examples were forced to one country. Pocket TTS misread numbers and short forms.

## Decisions

1. **Board changes always wait for the voice.** Each `put_elements` or scene change is pinned to where it was called in the reply text (`SpeechFeed.cueAt`). Speech chunks end exactly at that point, so the change lands as the voice reaches those words, not when a long chunk that ran past them ends. Slide turns, `keep_teaching` and `control_element` wait the same way (`holdForVoice` in `voice-mode.tsx`).
2. **The build curtain rises at the start of a call, not after the first box.** The start of a `put_elements` call is sent as a preview of the board as it is, so even one-box calls hide the half-built screen behind the mascot.
   - A refused call keeps the curtain up for `CURTAIN_RETRY_LINGER_MS` (2 s), because the model usually retries at once. This stops the flash between the two tries.
3. **Forgive the model's common shape mistakes instead of refusing the call.**
   - `hide` written inside a box is lifted to the call.
   - Charts written in another library's shape (Chart.js, Recharts) are read.
   - Diagrams written as other shapes are read.
   - An unknown box field gets a note back, not a refusal.

   Each refusal costs a retry and a silent pause, which is the exact gap the owner heard.
4. **`keep_teaching` tells the model when the screen changed and the voice said too little about it** (under 60 characters). The note asks it to walk the learner through what just appeared before moving on.
5. **Teaching prompt rules.** These cover the owner's points and the gaps the evals showed:
   - Examples are plain and anyone knows them: no people's names, foods or places from one country unless the learner's document uses them.
   - No check-ins ("does that make sense?", "ready?").
   - A summary or any list of three or more points goes on screen and is said in one or two sentences.
   - The model talks about the subject, never about its own work ("let me look at the next slide").
   - Once a box is up, it walks the learner through it in reading order.
   - A promise ("let me show you") is kept in the same turn.
6. **The learner's Slides switch sticks, per document.** It is one click in the navigation rail, where the app keeps the voice options: Slides is the first item, a switch with a tick. The mascot opens the rail. (A top-bar copy was tried and removed: the app always puts the options in the rail, so it never showed.)
   - When the slides are off, the tutor may still turn the page, but the slides stay hidden. `show_page` answers `displayed: false` with `SLIDES_HIDDEN_NOTE`, so the model teaches the page through boxes.
   - A slide box the model adds is kept hidden too.
   - The choice is stored with the rest of the per-document screen choices (`voice-screen.ts`).
   - It is sent with every turn as `slidesHiddenByLearner`.
7. **Private MCP token folders are cleaned up when their server is gone.** Before this, each folder was removed only on a clean `exit`, so signals and test workers left them behind. 212 were found in `~/.cache/synapse-local`.
   - Each folder now holds an `owner-pid` file.
   - Before making a new folder, folders whose owner is dead are removed. Folders with no owner are removed once their newest file is more than 24 h old.
   - `XDG_CACHE_HOME` is honoured, so tests write under their own cache.
8. **Pocket TTS 4.0.1** replaces 3.3.0. Its default voice model (english_2026-10) is the same size as 3.3.0's english_2026-09 (d_model 1024, 6 layers), and the API is the same.
   - Measured round trip, Pocket then Parakeet: 12 hard sentences said raw. Numbers, prices, percentages, °C and ordinals that 3.3.0 misread, 4.0.1 says right. See PROGRESS chunk 5 for the transcripts.
   - The real helper starts with it: first audio 239 ms, 3.7× real time, 2.2 GB resident.
9. **Speech text prep is measured, not guessed.** `prepareForPocket` only rewrites what the measured round trip shows 4.0.1 still gets wrong. It uses general rules (symbols, units after numbers, maths written in plain text, short letter-names), never a list of how single words sound.
10. **Pointing is a glow on the box, not a drawn circle.**
    - A box that lands beside boxes already on screen glows for 2.4 s (`POINT_GLOW_MS`) as the voice reaches it. A whole new board does not glow, because there everything is new.
    - `control_element` with only a box id points at any shown box (text, picture, chart, code). The slide is refused: zoom into it with `set_viewport` instead.
    - The glow is a ring drawn over the box, so it never moves the layout. Under reduced motion it shows without the animation.
11. **A lesson reply ends after 6 parts, and the next turn goes on by itself.** In both Haiku deck evals the model broke off a long reply after its 8th or 9th part with a spoken recap and "say the word and I'll pick up at slide twenty three", though `keep_teaching` told it to go on. So the 6th `keep_teaching` in one reply (`KEEP_TEACHING_PARTS_PER_REPLY`) does not wait: it tells the model to end with no more words, and the page starts the kept-going turn, as before decision 48. The last slide still closes the lesson. The route starts each reply's count at zero.
12. **Once a reply is ended, it stays ended, and the server knows the slides the learner hid.** In the fourth Haiku deck eval the model, told at the part cap to end, pointed at a box, called `keep_teaching` again and spoke a recap; the recap cleared the page's kept-going flag and the lesson sat silent for minutes. Now the cap's `keep_teaching` carries `endsReply`: the session store refuses every later tool call in that reply, and the page drops any words after it and still starts the kept-going turn. In the same eval, Slides turned off mid-reply only reached the server with the next request, so the server still counted the slide as a row and hid a tall box to make room; it showed for 185 ms. The Slides switch now also posts to `/api/workspace/slides`, which updates a session that exists (and never makes one), and a learner-hidden slide is hidden before the board makes room. The prompt asks the model to say what the last scene shows, as unspoken last scenes were the eval's unspoken changes.
13. **Every part opens with words, and the lesson goes on unless the learner was asked something.** The evals turned up four ways a lesson went quiet. Each fix is in the runtime or a tool answer, never a model-specific rule.
   - The fourth Haiku run sat silent for 8.9 s while a box was written. The waited `keep_teaching` now says: turn to the next part, say one short sentence about it, then build. The prompt of a lesson turn the page starts says the same, from one shared file: told only "go on with the lesson", Haiku's seventh run built a box and cued four scenes before a word (10 s). It must not say "before any tool call": the prompt also says to speak about a slide only once its words are known, and Luna's first run guessed the slide when the two rules clashed.
   - In the fifth Haiku run, "I'll read its text" was spoken before reading a slide that was already read. `show_page` now returns the words of a page already in the page cache. It reads only the cache, so it never starts a model call.
   - Six unspoken changes in the fifth run came from a scene cue and `keep_teaching` sent in the same message. A waited `keep_teaching` with no words after the last screen change is now answered at once, once per change, with the unspoken-change note. The page is still told the lesson goes on: in the sixth run Haiku said the words and ended its reply without a second call.
   - Codex ends a reply with a `final_answer` message. Luna's first run ended on "Next: the deck explains …" after a waited `keep_teaching`, and that text used to cancel going on. Now only a closing question (`askedTheLearner`) waits for the learner.
   - Luna's second run ended a lesson turn on "The deck continues with the next slide." with no `keep_teaching`. Its third ended the learner's own "teach me these slides" turn on "Next, we'll see what the deck says about compilers." Both times the lesson sat silent. Now a turn that taught the open document goes on even without `keep_teaching`. Taught means it turned a page, changed the board or played a box's scene, with a document open; a lesson turn also counts without a document. It does not go on if it ends on a question, the reply was ended, or the deck is on its last page. It stays under the same turn limit. A chat reply never starts a lesson, and a turn that only says "nothing is left" never loops.
   - Luna's sixth run re-said the slide it had just taught in a one-sentence lesson turn and turned no page, so the lesson stopped on slide two. Now a lesson turn that only talked, before the deck's last page, gets one more turn told to go past what it just taught (`STALLED_LESSON_PROMPT`). A second such turn in a row waits for the learner. Luna's seventh run answered "teach me these slides" with one sentence and "I'll start at the beginning." and no tool call, so the learner's turn counts too when its last sentence promises to go on with a lesson verb (`promisedToGoOn`); "Let me know if you have questions" does not.
   - Prompt wording the models copy: the only example opener was "Next: …", and Luna opened all eight parts with "Next:". The examples now start on the subject. The note for an unexplained change says to talk only about the subject, because Haiku read its reasons aloud.
   - Widget fit: a wrapper as high as the body's inside (the frame less our `body{padding:2px}`) is unpinned like a frame-high one, so a centred column shrinks instead of being cut off top and bottom.
   - Phase review: a learner's turn that answers with a box or a point, with a document open, also starts the lesson going on. Requiring a page turn would leave gpt-6-luna's real lesson starts silent (l3, l8). A talker aside sends no screen view and never resets the builder's reply.

## Code map

| Path | Role |
| --- | --- |
| `src/lib/speech/split-reply-into-speech-chunks.ts` | `SpeechFeed.cueAt`: chunks end where a screen change waits (decision 1) |
| `src/components/voice/voice-mode.tsx` | `holdForVoice`, the Slides switch, `boardCanvas` without the slide box (decisions 1, 6) |
| `src/lib/workspace/preview-streamed-canvas.ts` | Start-of-call preview (decision 2) |
| `src/components/workspace/use-build-curtain.ts` | `CURTAIN_RETRY_LINGER_MS` (decision 2) |
| `src/lib/tools/workspace-tools.ts` | `liftHideOutOfBoxes`, `UNSPOKEN_CHANGE_NOTE`, `SLIDES_HIDDEN_NOTE` (decisions 3, 4, 6) |
| `src/lib/widgets/widget-catalog.ts` | `WIDGET_PROP_READERS` for other libraries' chart and diagram shapes (decision 3) |
| `src/lib/tools/teaching-prompt.ts` | Decision 5 |
| `src/lib/voice/voice-screen.ts` | `hideSlides` per document (decision 6) |
| `src/lib/tools/provider-tool-adapters.ts` | `sweepAbandonedRuntimeDirs` (decision 7) |
| `voice-helper/voice-helper.py` | Pocket TTS pin (decision 8) |
| `src/lib/speech/pocket-tts-client.ts` | `prepareForPocket` (decision 9) |
| `src/lib/workspace/find-boxes-to-point-at.ts` | Which boxes glow after a board change (decision 10) |
| `src/components/workspace/canvas-board.tsx` | `pointAt` ring; `voice-mode.tsx` `pointAtBoxes` (decision 10) |
| `src/lib/tools/workspace-session-store.ts` | `startReply`, `countPartInReply` (decision 11); `endReply`, `hasReplyEnded` (decision 12) |
| `src/app/api/workspace/slides/route.ts` | The Slides switch tells the tools mid-reply (decision 12) |
| `src/lib/tools/workspace-tools.ts` | `readShownPageWords`, the immediate `keep_teaching` answer (decision 13) |
| `src/lib/tools/lesson-pacing.ts` | `NEXT_PART_STARTS_SPOKEN`, `NO_RECAP`, `KEEP_TEACHING_PROMPT`, `STALLED_LESSON_PROMPT` (decision 13) |
| `src/lib/workspace/fit-canvas-to-screen.ts` | `widgetFitScript` unpins a wrapper as high as the body's inside (decision 13) |
| `src/lib/tools/workspace-session-store.ts` | `claimUnspokenChangeAnswer` (decision 13) |
| `src/components/voice/voice-mode.tsx` | `askedTheLearner`, and a lesson turn that goes on without `keep_teaching` (decision 13) |
| `model-tests/e2e/share-voice-helper.mjs` | Relays the helper only when it refuses the page's origin, and stops the run when it refuses both |

## Chunks

1. **Voice and screen in step** (decisions 1–4). Done.
   - Speech chunks end at the cue.
   - Every board change is held to the voice.
   - The curtain rises at the start of a call and lingers after a refusal.
   - The model's common shape mistakes are forgiven.
   - The unspoken-change note.
   - Tests: the speech feed, the stream route, the curtain, workspace tools, widget checks.
2. **Teaching prompt** (decision 5). Done. Tests check each rule is in the prompt and that no one-country names are left.
3. **Sticky Slides switch** (decision 6). Done.
   - Tests: the request parser, voice-screen storage, workspace tools (`show_page` and the last page while hidden), and voice-mode (one click off, the page turns while hidden, one click on).
4. **MCP token folder cleanup** (decision 7). Done. Tests: a dead owner and an old unowned folder are removed; a live one is kept.
5. **Pocket TTS 4.0.1 and speech text prep** (decisions 8–9). Done.
   - Done when the round trip of the 12 hard sentences through `prepareForPocket` and 4.0.1 hears each one right, or the miss is recorded.
   - Tests cover each rule in `tests/lib/speech/pocket-tts-client.test.ts`.
6. **Point at what the voice is talking about** (decision 10). Done. Tests: which boxes glow, the ring on the board, and voice-mode lighting a landed box and a pointed box in step with the voice.
7. **Live evals as a learner** (decisions 11–13). Done; runs and fixes in PROGRESS chunk 7. On an isolated dev copy: Haiku and Codex Luna only. Then harvest the replay boxes, run `npm run test:replay`, read the log problems, and fix what they show.
