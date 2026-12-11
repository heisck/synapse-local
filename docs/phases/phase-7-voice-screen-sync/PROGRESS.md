# phase-7-voice-screen-sync: progress

## Chunk 1: voice and screen in step (2026-12-11)

- **What changed:**
  - Speech chunks end at each screen-change cue.
  - Every board change is held to the voice, including slide turns, `keep_teaching` and `control_element`.
  - The curtain rises at the start of a call and lingers 2 s after a refusal.
  - The model's common shape mistakes are forgiven: `hide` inside a box, other libraries' chart and diagram shapes, unknown box fields.
  - `keep_teaching` warns when the screen changed and the voice said under 60 characters about it.
- **Traps:**
  - With boards always held, a test's fake audio clock must move forward, or the boxes never land.
  - A refused call used to drop the curtain at once, then the retry raised it again. That was the flash the owner saw.

## Chunk 2: teaching prompt (2026-12-11)

- **Rules added:**
  - Plain examples anyone knows, with no one-country names. The lab example's table is now items and prices.
  - No check-ins.
  - Summaries and lists of three or more go on screen.
  - Talk about the subject, not the work.
  - Walk the learner through a new box in reading order.
  - Keep a promise in the same turn.
- **Trap:** a rule wrapped onto a new line inside one prompt string broke the string. Each rule is its own array string.
- **Left alone:** `model-tests/e2e/canvases/css-lab.json` still holds a saved model reply with a one-country name.

## Chunk 3: sticky Slides switch (2026-12-11)

- **What changed:**
  - One click in the options (or the navigation rail) hides or shows the slides. The choice is kept per document.
  - Every turn sends `slidesHiddenByLearner`.
  - While the slides are hidden:
    - `show_page` turns the page behind them and answers `displayed: false` with a note;
    - a slide box the model adds stays hidden;
    - the board leaves the slide out, so the boxes take its room.
- **Trap:** `boardCanvas` must be declared after `screen` in `voice-mode.tsx`. `tsc` catches the use-before-declare.

## Chunk 4: MCP token folder cleanup (2026-12-11)

- **What changed:**
  - Each folder now has an `owner-pid` file.
  - Before a new folder is made, folders whose owner is dead are removed, and so are unowned folders older than 24 h.
  - `XDG_CACHE_HOME` is honoured.
- **Measured:** 212 leftover `mcp-*` folders were in the real `~/.cache/synapse-local` before the fix. A full test run after it added none.

## Chunk 5: Pocket TTS 4.0.1 and speech text prep (2026-12-11)

- **What changed:**
  - The helper pins `pocket-tts==4.0.1`.
  - `prepareForPocket` gained general rules:
    - short forms (vs., etc., fig., cf., approx., eq.), keeping the full stop when the sentence ends there;
    - `&` becomes "and";
    - `O(…)` and `f(x)` are said as "big O of" and "f of";
    - a short aside in brackets becomes commas;
    - units after a number;
    - a single-letter or number fraction is said as "x over y";
    - letter-names are spaced, not comma-spaced, with plurals written as "A P I's";
    - number words skip currency.
  - Speech chunks no longer cut after "e.g.", "vs.", "Fig.", "Mr." and similar.
- **Measured round trip** (Pocket voice, then Parakeet recognition, 16 hard sentences):
  - Raw text through 3.3.0 misread prices, percentages, °C, ordinals and "1,000".
  - Raw text through 4.0.1 got those right, but:
    - it dropped "(ML)", "=", "/" and the "O(n log n)" part;
    - it said "0.2 s" as "0.2 Z" and "km/h" as "km h".
  - The final prep through the real helper and 4.0.1 got 15 of 16 right. The one miss: "LLMs", sent as "L L M's", is heard as "LMs". The recognizer also merged doubled letters in other takes, so a person should listen to it before it is changed.
- **Traps:**
  - Letters spelled with commas ("A, I") made 4.0.1 pause on each letter.
  - Dotted letters ("M.L.") came back as one word.
  - Spelling out a price after the `$` gave "$three hundred"; 4.0.1 already says "$300" right.
  - The old prep made 4.0.1 worse. Measure with the prep on, not the raw text.
  - The helper's `/v1/audio/speech` sends raw 24 kHz 16-bit PCM, not a WAV file. Its `/v1/audio/transcriptions` wants a 16 kHz WAV.

## Chunk 6: point at what the voice is talking about (2026-12-11)

- **What changed:**
  - `findBoxesToPointAt` picks the boxes that are new or changed when at least one box stayed.
  - `voice-mode` lights them for 2.4 s when the held change lands.
  - `control_element` with only an id points at any shown box. The slide is refused, and a missing box lists the boxes it can point at.
  - The teaching prompt tells the model to point when it comes back to a box already on screen.
- **Trap:** the voice-mode board renders in a portal, so tests find its boxes with `document.querySelector`, not `container`.

## Chunk 7: live evals as a learner (2026-12-11)

- **Setup:** an isolated dev copy on :3919 with the deck "Introduction to compilers". The learner says "Teach me these slides from the start", turns Slides off mid-lesson, and lets eight lesson turns run. Haiku and gpt-6-luna only.
- **Runs** (deck step; silence is the longest gap in the voice):

  | Run | Model | Passed | Seconds | Spoken s | Longest silence ms | What it showed |
  | --- | --- | --- | --- | --- | --- | --- |
  | r1 | Haiku | yes | 306 | 264 | 5280 | 3 unspoken changes; audio went through the relay |
  | r2 | Haiku | yes | 631 | 614 | 0 | 1 unspoken change |
  | r3 | Haiku | no | | | | the eval could not find the Slides switch in the rail |
  | r4 | Haiku | no | 1140 | 208 | 8875 | a recap after the part cap stopped the lesson; a 185 ms flash |
  | r5 | Haiku | yes | 337 | 327 | 2715 | 6 unspoken changes; "I'll read its text", "Scene three" |
  | l1 | gpt-6-luna | no | 947 | 24 | | a teaser after a waited `keep_teaching` cancelled going on |
  | l2 | gpt-6-luna | no | 971 | 68 | | a lesson turn ended with no `keep_teaching` |
  | l3 | gpt-6-luna | no | 941 | 27 | | the learner's turn ended with no `keep_teaching` |
  | l4 | gpt-6-luna | yes | 263 | 241 | 3786 | 0 flashes, 0 unspoken, 0 log problems, 3 points, 8 lesson turns |
  | r6 | Haiku | no | 1131 | 289 | 6996 | a lesson turn only played scenes; the at-once `keep_teaching` never reached the page |
  | r7 | Haiku | no | 300 | 285 | 11083 | 8 lesson turns; a lesson turn built and cued before a word; a recap ("covered slides one to five so far") |
  | r8 | Haiku | yes | 345 | 333 | 2575 | 0 flashes, 0 unspoken, 0 log problems, 7 points, 8 lesson turns; "compilers." cut at a colon |
  | l5 | gpt-6-luna | yes | 253 | 218 | 4520 | 0 flashes, 0 unspoken, 0 log problems, 8 lesson turns; every part opened "Next:"; "I've started with slides one, two" |
  | r9 | Haiku | yes | 320 | 282 | 8659 | 0 flashes, 0 unspoken, 10 points, 8 lesson turns; said "Only your reply's text is spoken"; one box cut off |
  | l6 | gpt-6-luna | no | 966 | 77 | 5794 | no "Next:" openers; a lesson turn re-said slide two in one sentence and the lesson stopped there |
  | l7 | gpt-6-luna | no | 923 | 7 | 0 | the learner's turn said only "… I'll start at the beginning." with no tool call, and nothing followed |
  | l8 | gpt-6-luna | yes | 224 | 154 | 13570 | 8 lesson turns to slide 9; the promise rule started the lesson; the 13.6 s gap is Codex thinking 8.2 s before that turn's first output |
  | r10 | haiku | yes | 320 | 291 | 8048 | 0 flashes, 0 unspoken, 16 points, 8 lesson turns, nothing cut off; self-talk "I'll point at it", "I'll add that to the screen" left, so both joined the ban list |
- **Fixes** (decisions 11–13):
  - The eval's voice relay checks itself.
  - `NO_RECAP` and the cap of six parts per reply; `endsReply` refuses tool calls after the cap.
  - The Slides switch posts to `/api/workspace/slides`. A learner-hidden slide is hidden before the board makes room.
  - Prompt rules: say the last scene; no self-talk ("I'll read its text", "I'll continue with the next slide"); never "scene three".
  - A spoken sentence before each box. `show_page` returns the words of a slide already read.
  - A waited `keep_teaching` with no words after the last change is answered at once.
  - A closing question waits for the learner, and a teaser goes on. A turn that taught the open document goes on even without `keep_teaching`. Taught means it turned a page, changed the board or played a scene.
  - The at-once `keep_teaching` answer still tells the page the lesson goes on.
  - A lesson turn the page starts carries the same speak-before-you-build rule and `NO_RECAP` (`lesson-pacing.ts`).
  - A star that stands alone or joins two words is spoken as "times"; the speech cleanup used to drop it ("+ and are grouped", r6). Measured: Pocket 4.0.1 already says "+" as "plus".
  - The prompt's one example opener was "Next: how the compiler reads your code.", and gpt-6-luna opened all eight parts with "Next:" (l5). The example now starts on the subject, and progress reports are banned.
  - The note for an unexplained screen change says to talk only about the subject; Haiku read its reasons aloud (r9).
  - The widget fit also unpins a wrapper as high as the body's inside: our `body{padding:2px}` left a `height:100%` wrapper 4 px short of the frame, so a centred flow stayed cut off top and bottom (r9; 4 harvested boxes failed `test:replay` before the fix).
  - A lesson turn that only talked, before the deck's last page, gets one more turn told to go past what it just taught (`STALLED_LESSON_PROMPT`); a second in a row waits for the learner (l6). The learner's own turn counts too when its last sentence promises to go on ("I'll start at the beginning.", `promisedToGoOn`, l7).
  - The first spoken clause is never cut at a colon. A lone "…compilers:" chunk was said as a full stop (r8).
- **Traps:**
  - The helper refuses origins it was not started for; the eval relays the audio only then.
  - A background command stops at its time limit, so run each eval as its own command.
  - VoiceMode mounts with `controlsInNavigation`, so the Slides switch is in the rail, not the voice menu.
  - The server only learns about a mid-reply Slides change from the next request, hence the slides route.
  - A tool answer must not contradict the prompt: "one sentence before any tool call" clashed with "speak about a slide only once you have its words".
  - Codex ends a reply with a `final_answer` message and often skips `keep_teaching`, so the page cannot rely on that tool alone.
  - Python `str.replace` on a repeated block changes every copy; assert one match first.
- **Not fixed:** The 5–8 s gaps after a waited `keep_teaching` or at a lesson turn's start in r9 are Haiku's time to its first words; r8, on the same code, never went past 2.6 s. Kept as a watch item, not tuned on one run. gpt-6-luna once spoke its scratch note ("Oops final risk. We should continue next slide.", l2). Codex's first speech is about 2–6.6 s.

## Phase review (2026-12-11)

- **Who:** one fresh opus agent ran code-review (high) and security-review over the whole uncommitted range. Security pass: no findings.
- **Fixed, each with a regression test that fails without the fix:**
  - The browser ignores tool events after `keep_teaching` ends the reply. A refused `put_elements` still streamed its board previews, which stopped the lesson going on.
  - A talker aside no longer resets the builder reply's part count or reopens an ended reply (`route.ts`). It also sends no screen view, so its turn-start page and Slides switch cannot undo a mid-reply change. Every other request reads the Slides switch when it is sent.
  - Turning Slides back on brings the slide box back onto a board with boxes, in the browser and in the saved session (`setSlidesShownByLearner`). The switch counts as no screen change.
  - The curtain is lowered after held commands run at a turn's end, and a stopped turn's held previews no longer raise it. A reply that ended mid-call left it up.
  - The token-folder sweep uses the folder's own time as the floor, so it cannot delete a folder another server has just made.
  - List markers are stripped before the star-as-times rule ("* first\n  * nested" was read "first times nested").
  - Two numbers with a two-digit side ("12/25", "24/7") are kept, not read as a fraction.
  - A page turned out of sight (`keepHidden`) is not a screen change.
  - New tests: direct session-store tests, and a real-browser replay test for the padded `height:100%` wrapper.
- **Kept on evidence:** a learner's turn that answers with a box or a point, with a document open, still starts the lesson going on. The reviewer suggested requiring a page turn, but gpt-6-luna began real lessons with boxes and no page turn (l3, l8), so that would leave them silent again. The code comment now says this.
- **Trap:** a fit test needs content that fits above the 0.7 zoom floor, or it measures the floor, not the rule.
- **Live check after the fixes:**
  - r11 (haiku): passed, 413 s, 400 s spoken, first speech 3.3 s, longest gap 6.2 s, 0 flashes, 0 unspoken changes, 6 points, 8 lesson turns, nothing cut off.
  - l9 (gpt-6-luna): failed. The `[Now:]` view said "don't show the slides" while the learner had them hidden; Luna read that as "don't call show_page", so she turned to slide 2 and never again. She taught on without the slides' words, and her place was lost. Gaps were 5 to 12 s. Fixed: the view and the hidden-slides note both say show_page still turns the page and gives its words. Two eval gaps hid this: the step counted neither stalled lesson turns nor a keep_teaching answered at once. Codex tool calls now log `[ToolExecute] done` with `provider: 'codex'` like Claude's; they ran with no trace before.
  - l10 (gpt-6-luna, after the fix): passed, 132 s, first speech 2.4 s, longest gap 5.4 s, a page turn every lesson turn (pages 3, 4, 5 … behind the hidden slides), 8 lesson turns, nothing cut off.
- **Trap:** a rule that says what not to show reads as a ban on the tool that does it. Say what the tool still does.
