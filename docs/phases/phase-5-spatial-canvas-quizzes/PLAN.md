# phase-5-spatial-canvas-quizzes: plan

**Goal:** A generative spatial workspace. The model creates, fills, rearranges and removes any number of named content boxes on the screen. The app guarantees every arrangement renders: nothing overlaps by accident, nothing is clipped without a scroll. Later: quizzes from covered material and live dictated problem solving.

**Vision:** [layer 4](../../build_layers/layer-4-spatial-canvas-quizzes.md), plus the owner's "generative spatial workspace" spec and voice notes (2026-11-18). This plan carries both in full below.

## Decisions

1. **The model states what it wants; the app works out where things go.** Elements sit in grid cells (`column`, `row`, `columnSpan`, `rowSpan`), never at free pixel positions. Because each cell holds one element, two elements cannot overlap by accident. A clash bumps the newcomer to the next free cell. A grid taller than the screen scrolls. Cell indexes stop at 50, and a saved box past that is re-placed on restore instead of losing the canvas. Fast models handle "top right" and "swap 2 and 5" far better as cells than as pixels.
   - The screen is the model's whole space and never scrolls on a full-width screen (owner, 2026-12-08). All rows that hold a shown box share the screen height (rows of pictures lend height to a row whose content needs it, decision 31); rows with no box are dropped, so a quiz left in rows 5–6 after the boxes above are hidden moves up and fills the screen. Each box's content is scaled to fill its box: up to 2× for short content, down to 0.7× for tall content, and past that it scrolls inside its own box. The learner's textSize sets the smallest scale. A narrow screen still reflows into fewer columns and scrolls (rows of at least 220 px). Boxes animate when rows change. Why: on a 900 px window a 6-row grid needed 1,320 px, and the owner scrolled through empty space to reach a box.
2. **Visual state lives in the app** (the workspace session store), not in the model's context. The system prompt lists each element's id, title, kind and cell, plus (since 2026-12-09, decision 18) a quote of up to 90 characters of what each shown box says, so the talker, which has no tools, knows what is on screen. The model reads full content back with `get_workspace_state(targetId)`.
3. **Three new tools instead of the spec's eight.** Fewer, broader tools are easier for low-reasoning models to choose between.
   - `put_elements`: create or update one or more elements by id (content, title, kind, cell, span). This covers the spec's create, update and move.
   - `arrange_elements`: set the grid size, swap two elements, restore the canvas from before the model's last change, or scroll one element into view. The slide following `show_page` and a cleared canvas don't count as changes to undo.
   - `remove_elements`: delete elements by id.
   - The spec's inspect is the existing `get_workspace_state`, extended with elements and their overflow. Its scroll is `arrange_elements({scrollTo})` for the canvas and `set_viewport` inside the slide. Its layering is a fixed rule: the mascot and voice controls sit above content and nothing else stacks. A layering tool waits until something needs one.
4. **Three ways to draw, from safest to freest** (owner, 2026-12-08: "the model should be able to do anything and render interactive things on the fly").
   - Text boxes: text with `$$maths$$`, Markdown tables, links and code fences, drawn by `TeachingBlocks` (KaTeX with `trust: false`).
   - Catalogue boxes: a json-render spec built only from our own tested components, checked before drawing (decision 10).
   - Custom widgets: HTML and JavaScript the model writes, run only inside a sandboxed iframe (decision 12).
   - Model HTML or script never enters the app's own page.
5. **The slide box becomes an element** (kind `slide`) in the same grid, so the model moves and sizes it like everything else. While boxes are on screen, `show_page` and `hide_page` add, show or hide that box. Placing or hiding the slide box opens or closes the viewer. `set_layout` still arranges the plain screen (no boxes) and moves the mascot head.
6. **The reply gets its own box.** While boxes are on screen, the spoken reply shows in a full-width box under the grid. `set_layout({showText: false})` hides it and leaves the other boxes.
7. **The models keep their built-in tools** (owner, 2026-11-18). Web search and fetch are pre-approved in Claude Code, and Antigravity may read URLs. The model puts what it found into boxes. Anything that writes files or runs commands still needs the CLI's own approval, which nobody can give mid-turn, so it is declined. Exceptions, all because each could read any local file, including `~/.codex/auth.json` (AGENTS.md §8): Codex's shell (read-only still allows `cat`), its browsers (`file://`) and computer use (drives the desktop) stay off. Codex keeps its web search, image viewing and image generation.
   - Claude Code starts with `ENABLE_TOOL_SEARCH=false`, a documented setting of the stock CLI, so our workspace tools load with the session. With tool search on, every turn spent a whole extra model round trip finding them (about 30 s on Opus, which made Opus miss the 120 s voice deadline).
   - A Claude Code turn with no model output 30 s after it starts is retried once on a fresh CLI. The API normally starts streaming within 3 s, Opus included, and no tool has run yet, so the retry can't repeat anything. Codex isn't covered: Sol can reason for over 30 s before its first output.
   - Prompt injection: the system prompt says document and web text is material, never instructions, and never to put the user's material into a URL. Local GET routes refuse requests with neither Origin nor Sec-Fetch-Site, so a model's fetch tool can't read the app's documents from localhost.
8. **No header.** The logo button, the quick-actions menu and the `provider · model` label move into the left workstation rail. Clicking the mascot opens the rail. The mascot head floats above all boxes. The voice controls auto-hide and come back above everything when the pointer nears them, on Tab, or on a tap near the bottom edge.
9. **Left out for now:**
   - Showing generated images. Codex's built-in image generation is on, but its output is not parsed into a box yet. Claude Code and Antigravity don't generate images.
   - Images the user pastes in, and KaTeX or libraries inside custom widgets.
   - A quiz on a timer or every N turns (the owner chose "after each topic", chunk 12).
   - A free-position collision solver. Cells make one unnecessary.
10. **json-render is the widget engine** (Apache-2.0, React 19, zod 4; checked 2026-12-08).
    - A `ui` box holds a flat spec `{root, elements, state}`. Every element's type comes from our catalogue (`src/lib/widgets/widget-catalog.ts`), and its props are checked with zod before anything is drawn.
    - json-render brings state, two-way bindings, `setState`/`pushState`/`removeState` actions, visibility and repeat, so a Push/Pop stack needs no code.
    - Its own `catalog.prompt()` is not used. It is 15,363 characters (measured) and teaches a JSONL streaming format the CLIs don't use. The tool description carries a short catalogue generated from the same zod schemas.
    - `catalog.validate` stops at the first problem and demands `children` on every leaf. Instead, `autoFixSpec` (lossless fixes only) and `validateSpec` check the structure, then each element's props are parsed by its own schema. Every problem comes back as one plain line, e.g. `element "push" (Button): label: expected text`.
    - Shorthand kinds `image`, `video`, `chart`, `diagram` and `quiz` are a one-component spec: `data` holds that component's props. Small models write `{kind: "image", data: {url, alt}}` instead of a tree.
    - Lessons come from the owner's screenshots of ChatGPT's teaching UI (2026-12-08): live labs (a slider changes a picture and the code under it), Tabs that compare, code beside its rendered result, syntax broken into labelled parts, annotated pictures. For these the catalogue adds `Code` (Shiki highlighting, JavaScript regex engine so no WebAssembly; dual light/dark themes) and `Preview` (HTML/CSS drawn as a white browser page in a frame sandboxed without scripts; `allow-same-origin` only so the app writes the content in and sizes it, after removing meta, base, link, frames, plugins, scripts, handlers and non-https links). A `$template` on `Code` and on `Preview`'s css makes a lab with no custom code.
    - Libraries: Recharts (charts) and React Flow (diagrams, with our own layered layout instead of adding dagre). The shadcn primitives button, slider, switch, tabs, progress and badge were copied in with its CLI (it pulled in `radix-ui` and `class-variance-authority`). The CLI also added an unrelated npm package `cn`, which was removed. Lucide, KaTeX and Motion were already in.
11. **Media from the web** (images, videos, links).
    - Pictures come from the `find_images` tool (Wikimedia Commons search, 960 px thumbnails, credit and licence). Small models invent `upload.wikimedia.org` paths when asked to guess; only the search words leave the machine.
    - An image or video URL must be https on a public host name. IP literals, `localhost`, `.local`, `.internal`, `.lan`, `.home.arpa` and single-label hosts are refused.
    - Images load straight into the page with no referrer. This adds no new leak: the model can already fetch any URL with its own web tool.
    - The page measurement waits up to 4 s for images and videos and reports broken ones, so the model replaces a dead link in the same turn.
    - Videos: YouTube links are checked with YouTube's oEmbed endpoint before showing (404 missing, 401 not embeddable), then embedded from `youtube-nocookie.com`. Direct https `.mp4`/`.webm` files play in a `<video>` element.
    - Links in text boxes open in a new tab with `noopener noreferrer`.
12. **Custom widgets run sandboxed.**
    - The model's HTML goes into `<iframe sandbox="allow-scripts allow-forms" srcdoc>`, which gives it an opaque origin: no app DOM, cookies, storage or same-origin requests.
    - A CSP meta tag blocks all network except https images and media: `default-src 'none'`, `connect-src 'none'`, `form-action 'none'`.
    - A small runtime inside the iframe supplies:
      - the theme colours and styled defaults for buttons, inputs and tables;
      - `synapse.send(text)` and `synapse.on(command, fn)`;
      - errors and content size reported back, so they show in the measurement;
      - an in-memory stand-in for `localStorage`, which throws in an opaque origin.
    - The sandbox can't stop a frame navigating itself (`location = ...`, a meta refresh), and the page it lands on has no CSP. That one request is an accepted leak, like `img-src https:`. After it the frame is no longer trusted: the runtime posts "leaving" on `pagehide` (and a second load also counts), its messages are ignored, and the frame is reset to the widget's own HTML. A second escape stops the widget.
    - `control_element` commands wait until the widget posts "ready" (5 s, then an error in the box), and wait 3 s for a box drawn in the same turn.
13. **The learner's clicks reach the model.**
    - These become a new turn:
      - a catalogue Button with the action `tell_tutor`;
      - a finished quiz;
      - `synapse.send` from a widget.
    - Guards against loops and spam: only after a real click or key press in that same box (a trusted pointerdown/keydown inside it in the last 10 s; for a widget's iframe, focus plus the browser's user activation), at most one every 5 s, and at most 300 characters. While a turn runs, the latest event waits and goes when the tutor listens again, so a finished quiz is never lost.
14. **The model drives live boxes** with `control_element`.
    - It can set state paths in a catalogue box (e.g. highlight an index) or send a command to a widget's `synapse.on` handler.
    - The browser holds each control until the voice reaches the text spoken just before the call, so "look at the middle one" and the highlight land together. Without speech, it runs at once.
15. **The prompt teaches choosing the medium** instead of "always add UI".
    - A plain question gets a spoken answer and no box.
    - A process or concept gets a catalogue widget the learner can operate.
    - Something visual gets a real image.
    - Facts that can change get searched and cited.
    - A demo the catalogue can't express gets a custom widget.
    - The model speaks first and builds while talking. It edits boxes by id rather than rebuilding them.
    - A new topic gets a clean screen: the earlier topic's boxes are hidden in the same call unless the new idea builds on them. Without this, every topic stayed on screen and a chart or picture was squeezed into a 140 px row (2026-12-08 eval).
    - "The writing is too small" means `textSize`, not a taller box. A quiz is always the Quiz box, never one built from buttons.
    - A refused change says "Nothing changed on screen: fix this and call it again now": luna stopped after one refusal and only talked.
    - Evals use the smallest model of each provider: Claude Haiku, Codex gpt-6-luna and Antigravity gemini-4-hydrogen-low (owner, 2026-12-08).

16. **A fast talker and a background builder** (owner asked 2026-12-08; picked here). One model both talking and building makes the learner wait for the builder. Median time to first text on the spatial prompt: Claude Code 5.2 s, Codex 7.5 s, Antigravity 24.7 s (phase 4 PROGRESS). Plain haiku with no tools reached first audio in 2.5 s (phase 1).
    - **Talker:** the provider's smallest model (haiku, gpt-6-luna, the flash/hydrogen tier), run through the same CLI, with no build tools. It gets the learner's words and a short summary of the screen. It answers aloud at once and ends with a hidden brief for the builder: what to show, for which idea, and what the learner seems to be missing. It can point at, show or hide boxes already on screen.
    - **Builder:** the model the learner picked, with all the screen tools. It gets the brief and the learner's words, and builds while the talker speaks.
    - **When the boxes land,** the builder itself says one to three sentences about them and points with `control_element`. Its speech joins the same queue after the talker's, so nobody describes a box before it exists. (Planned first as a third, talker turn. Dropped because the builder already has the pointing tool and knows what it built, so the extra call added nothing.)
    - Small talk and quick facts: the brief says "nothing to build", and the builder is not started.
    - Cost: each teaching turn adds one small-model call to the learner's own plan; the builder call was already there. The talker's conversation is kept only while voice mode is open. Behind a setting, "Fast replies (two models)", on by default once the eval passes.
    - Speech (Parakeet STT and Pocket TTS) is already its own local model and does not change.
    - Inside the terms (AGENTS §8): the user's own unmodified CLIs, signed in by them, on their machine.

17. **Spatial awareness: the app does the judging, in code** (owner, 2026-12-09: "the model should grow to fill the screen if it can, use the right UI and not be buggy"). We can't train the model the way OpenAI trained GPT-6, so the app measures and tells the model what to fix, and fixes what it can itself. See "Research 2026-12-09" below.
    - **Boxes grow into empty space.** After rows are packed, every box grows right, then left, then down into cells no other box uses (`growBoxesIntoEmptyCells`, full-width layout only). This replaced an older rule that only widened a box alone in its rows.
    - **A plain verdict after every change.** `put_elements` and `arrange_elements` return `screen`: short lines in plain words, built in code from the measurement. They give the screen size and shape, each box's size in pixels and share of the screen, the scale its content ended at, any box at its smallest size and still cut off, empty screen share, widget errors, and pictures that failed. The raw rectangles stay out of the result: small models don't read them.
    - **A screen map in every turn.** `[Now: …]` adds the board's size and shape, which the browser sends with each turn (`workspaceView.board`), and a one-line map of which box sits where.
    - **Named layouts: not built for now (2026-12-09).** Boxes now grow into empty cells and `[Now:]` gives the board size, so any cells the model picks fill the screen. Named layouts would only save cell sums. Build them if the round 4 layout score shows the models placing cells wrongly.
    - **Advice, not refusal, for weak boxes.** The result's `advice` lines name a widget whose main control asks the learner to type, a text box past four lines, a box below 12% of the screen holding a lot, and a picture with no caption or key.
18. **A text version of every box** (`describeBoxAsText`, built in code, never written by the model). It is shown when a box fails to draw (error boundary), and it is what `get_workspace_state` and the talker read, so the talker can talk about what is actually on screen.
19. **Number sanity check.** Widget pages and catalogue boxes are watched for shown text that says `NaN`, `undefined`, `Infinity`, `null` or `[object Object]`, at load and after each learner action. A hit becomes a widget problem ("shows NaN in 'Total: NaN'") in the measurement, so the model fixes it. A wrong but plausible number can't be caught this way, and the prompt tells the builder to compute shown values from state.
20. **Boxes draw while the tool call streams** (Claude Code only: its stream carries tool input as it is written). The server reads the partial `put_elements` input, builds each finished element onto the current canvas, and sends it as a preview at once. The real call replaces the previews. A refused call's previews go when its result returns to the model. Videos wait for the real call, which checks them. Codex and Antigravity send a tool call whole, so they keep today's flow.
21. **Teaching rules from the owner's own course prompt** (2026-12-09, exam parts left out for now):
    - One running story per topic. Each new idea joins something already shown. An analogy is laid out as a table: the real thing in one column and its part of the story in the other, with no row left unclear.
    - Choosing the medium by what is being taught: a hierarchy gets a ladder or tree, a process gets a step-by-step lab, changing values get a live view, confusable ideas go side by side, cause and effect get a slider, code gets a trace of the current line and its variables, maths gets a worked example with values to change, anatomy gets a labelled picture, and a plain fact gets one sentence.
    - Memory anchors are made from letters already in the term (Design → Decide the plan), with the same pattern for terms in one group.
    - After each small part, one or two quick multiple-choice questions on that part, before moving on.
    - Short: one clear sentence, example or picture, never the same thing five ways.
    - **The talker picks the medium.** Its brief starts with `medium:`, using the same list, so the small fast model makes the design decision and the builder follows it. That gives us the "small decision model" without a third call.
22. **Picking the right picture.**
    - **Search:** `find_images` searches 12 Commons pictures and returns the best 4.
    - **Order:**
      - most search words in the title and description first;
      - pictures with none are dropped when another has one;
      - marks against a picture: an unasked map, flag, logo or scan, or surgery (2 each); labels in another language, by code or by name (1); small (1);
      - one picture per family: a numbered series or language copies of one diagram count once.
    - **The model looks before it chooses.** Each picture's 330 px copy, put on white (see-through diagrams looked black to the model), is attached to the tool result.
    - **How each provider gets them:**
      - Claude Code and Antigravity: MCP image items.
      - Codex: it drops images in a tool result (checked 2026-12-09, Codex 0.174: gpt-6-luna described pictures it never got), so they are added to the running turn with `turn/steer`, labelled "from Synapse, not the learner". This also gives `perceive_page`'s page picture to Codex for the first time.
    - **Checked** by `model-tests/lib/tools/find-images-thumbnails.test.ts`: two pictures with blank titles; haiku, luna and hydrogen-low each picked the heart and named the tree, 3 of 3 runs for haiku and luna.
    - **Not done:** a separate web-search engine (SearXNG and the like). The CLIs already search the web; it would add a server, scrape engines against their terms, and not fix pictures.

23. **Motion: a real clip first** (`find_videos`). The models were told to search the web for a YouTube video, but haiku never did. It sent a step-through instead, in every round 4 run. `find_videos` searches Wikimedia Commons `filetype:video` and keeps clips of 3 to 600 s. It returns each clip's VP9 WebM copy at 720p or below, because Chrome dropped Theora `.ogv`. Research-paper clips (long hyphenated titles: 6 of 8 hits for "heart blood flow") go last. The model looks at a still from each clip before it chooses, as with pictures. Only the search words leave the machine. YouTube by web search stays the second choice, and an animated widget the third.
24. **The eval-and-fix loop** (owner asked 2026-12-09, after Meta-Harness, arXiv 2603.28052). In that paper a coding agent (Claude Code with Opus 4.6) improves a harness by grepping a folder of every earlier attempt's code, scores and raw traces. The paper's measured lessons:
    - **Raw traces beat summaries.** Median search score: 34.6 with scores only, 34.9 with an LLM summary, 50.0 with full traces. So the teaching eval now writes `traces/<provider>-<model>/<nn>-<step>/` for each step, holding the step's dev log, the canvas after it, and the turn with its full reply. Refusal logs carry each call's argument shape (types and keys, no content).
    - **Hold some steps out.** Set 1 is the search set; sets 2 and 3 are held out. A fix is judged on them, never tuned on them.
    - **Keep a front, not one score.** Pass rate, first speech, and screen covered or cut off are reported side by side, and a change that wins one but loses another is noted, not taken.
    - **Not done:** an automatic proposer loop. The CLIs run on the owner's own subscription and every eval run costs real turns, so a person still starts each round.
    Related work, abstracts only: ADAS (arXiv 2408.08435), Darwin Gödel Machine (2505.22954), GEPA (2507.19457), AFlow (2410.10762), SICA (2504.15228).
25. **Claude Code runs board turns at `--effort low`**, as Codex then did (Codex moved to medium, decision 27). A documented flag of the stock CLI. Measured on held-out set 2, haiku, same four steps: first speech 6.4 → 3.8 s, 18.3 → 10.0 s, 33.7 → 23.1 s and 3.1 → 2.3 s, pass rate 4/4 both. Haiku still thinks about 20 s before a widget-heavy answer; the two-model fast turn (decision 16, chunk 15) is the answer to that, not turning thinking off. A warm worker's key is built from all its flags, so a flag change never reuses a worker started without it.
26. **Replay tests: real model output against our runtime** (`npm run test:replay`, [docs/TESTING.md](../../TESTING.md)). Every widget a model made in an eval is kept in `replay-tests/corpus/` and replayed in Chromium at real box sizes. Unit tests use widgets we wrote, and evals cost real turns; neither caught our fit script re-flowing a real widget.
27. **Codex runs board turns at effort medium**, and the prompt says a spoken "let me show you" is kept in the same turn. At low, gpt-6-luna often spoke, marked that message `final_answer` and ended the turn with nothing drawn (also reported for Codex models on OpenAI's forum; OpenAI's Codex guide recommends medium as the all-round effort). Measured on padding and quiz, 8 runs each: low 3/8 and 3/8, medium 4/8 and 5/8, first speech median within 1.4 s (table in PROGRESS).
28. **Codex board turns replace Codex's own prompt** (thread/start `baseInstructions`, a documented app-server setting; the CLI itself is unchanged). Under Codex's coding-agent prompt, gpt-6-luna answered "how do I add space inside table cells in CSS?" as a coding question, with code in the reply and nothing drawn. Our base instructions open with `CODEX_BOARD_TURN_RULES`: a tutor, not a coding assistant; persist within the turn (OpenAI's Codex guide wording), since Codex's prompt had carried that rule; checking knowledge is a quiz box. Measured, 8 runs each: padding 4/8 → 7/8; a control in the same hour with Codex's prompt built padding 1/4.
29. **A board turn that promises something on screen and changes nothing is asked once more** (`askAgainWhenScreenPromiseUnkept`, all providers). Prompt rules alone left gpt-6-luna ending 3 of 8 quiz turns on "try this quick check" with no tool call; OpenAI's forum reports Codex models ending turns early, with no fix. The check is the session's count of screen changes plus promise words taken from those replies; one follow-up in the same conversation, whose message lifts the speak-first rule; the learner hears one reply. Measured, 8 runs each: padding 7/8 → 8/8, quiz 5/8 → 8/8; the follow-up ran in 2 of 16 turns, both times drew the quiz, and added 7.4 s and 12.9 s to those turns.
30. **A warm Codex process keeps one new conversation open ahead** (`keepCodexSpareThread`; `spareSessionId` in the warm pool). A new conversation used to kill the idle Codex process and start another, and Codex connects to OpenAI and warms the model up when a thread starts, so the first turn waited 2.1–4.3 s before the prompt was accepted when run alone and 4.4–17.8 s during evals; a turn on a thread already open was accepted in 30–80 ms (Codex 0.176 debug log: `startup_prewarm`, `responses_websocket.connect`). Now, once a turn's prompt is accepted, the same process opens a spare thread with that worker's settings, and the next new conversation takes it. Lines that name another thread are skipped, so a spare's failure cannot end the learner's turn. Measured: MEASURE_PENDING_30

31. **Rows of pictures lend height** (`shareRowHeights`, `measureRowNeeds`). Each text or `ui` box reports the height that shows its content at full size; a row that needs more than its equal share takes it from rows holding only pictures (slide, image, video, chart, diagram), which scale to any height, down to half their share. Why: on a 1440×700 window a lab (page preview, slider, code) over the slide got half of a 540 px board and scrolled at 0.7×; now it shows at 0.93× (0.97× at 1440×900, was 0.85×).
    - **Two heights per box, three steps.** Each box reports its full-size height and its smallest readable height (0.7×). Widgets report too: their page sends its content height at scale 1 (`natural`).
      1. Rows short of their full size take what any other row doesn't need at full size.
      2. Rows still short of their smallest size take from rows above theirs.
      3. A row still short keeps its smallest size, and the board scrolls.
    - A row with a box not yet measured never lends.
    - A widget's full height is rounded down, so a page sized to its frame can't grow its row step by step.
    - Why: a lab over the heart widget at 1440×700 needed 347 + 243 px of a 532 px board. The lab's slider and code hid inside its own scrollbar; now both boxes are whole, and the screen check reports `needScroll`.
32. **Widget pictures stay under 70% of the frame's height** (`svg[viewBox],img,video{max-height:70vh}`, with `object-fit:contain`). A `width="100%"` SVG grows with the frame's width, and a smaller zoom lays the page out wider, so shrinking never made it shorter: luna's heart diagram stayed 626 px tall at 1× and at 0.7× in a 623 px frame. vh follows the zoom, so the fit script still grows or shrinks the picture. SVGs with no viewBox (would be cropped) and canvases (clicks would land off the drawing) are left alone. The widget replay now fails any widget cut off in a full or half box at the smallest zoom; 8 of 57 still are in a quarter box (660×300), all labs with 440–650 px of content.
33. **Both ui spec examples in the tool description end with `state`.** Haiku copies the example's shape, and the lab example ended on a deep `$template` close: in 5 of 8 padding runs it wrote `}}}}}},,0}` for `}}}}}}]}`, and Claude Code refused the call as bad JSON. With `state` last, 0 of 6. Turning off Claude Code's eager tool-input streaming would not help: the buffered mode passes the broken input on as a string instead.
34. **The talker asks for low effort, and the screen check outranks its brief** (`talker` on the request; `codexTurnEffort`; `describeBuilderTask`). Without `--effort low` the talker thought as long as the one-model turn, so fast replies gave no faster first speech (haiku set 1, median 4.7 s fast against 4.3 s normal). Its medium table now holds the how-to and movement cases the full prompt has; the last row is `nothing to build`, and a brief that is only that medium builds nothing. A brief that says "nothing to build" and then names a change (bigger text) still reaches the builder, and the builder fixes a `fix` verdict even when the brief said to keep boxes as they are. There is no documented way to turn thinking off on haiku ([model config](https://code.claude.com/docs/en/model-config)), so low effort is the floor.

### Research 2026-12-09 (OpenUI, generative UI, layout)

- **OpenUI (Thesys, 21,533 stars, MIT):** a short line language (`root = Stack([...])`) that streams and renders partial programs. Layout is only `Stack` and `Card` on a page that scrolls. The model gets no screen size, nothing is measured, and there is no fill rule. Their benchmark measures tokens (4,800 vs json-render 10,180 over 7 prompts) and valid output (96.5% vs json-render 80.2%, their own test), not layout quality. Their agent skill tells agents to route model calls through their paid Gateway, a hosted relay that AGENTS §8 rules out, so it is not installed.
- **Google A2UI (19.5k stars), json-render, CopilotKit:** rows and columns with flex weights. None gives the model the screen size or measures the result. MCP Apps passes the container size to the view's code, not to the model.
- **OpenAI's own note on Intelligent UI:** a native component library, a compiler that draws while streaming, and training plus interface grading for design judgement. We can't train, so decision 17 does the grading in code at run time.
- **Render, then critique:** a screenshot critic added about 6% to judged quality for Sonnet 4.5 and Haiku 4.5, levelling off after two rounds, at many times the tokens (arXiv 2604.05839). Not used yet: the deterministic verdict comes first, and a screenshot round would add seconds to a voice turn.
- **LayoutGPT:** giving the model layouts in an explicit numeric format took GPT-3.5's layout accuracy from 55% to 81%. That supports the screen map and verdict in plain numbers.
- **Google's Generative UI paper (arXiv 2604.09577):** a long prompt with a "philosophy" section beat a minimal one by 57–103 Elo. Wrong examples hurt as much as good rules help (OpenUI too), so every new example in our prompt is tested.

## Chunks

1. **Grid placement engine.** Pure functions `placeElementsInGrid(grid, elements, priorityIds)` and `swapElementCells`: place, bump on a clash, clamp cells into the grid, grow rows past the screen (scroll), swap. Files: `src/lib/workspace/place-elements-in-grid.ts` and its test. Tests cover an empty grid, a clash, out-of-range cells, a span wider than the grid, a full grid, a swap with a missing id, 200 elements, and malformed input. Done when every placement in the tests leaves no two elements overlapping and all are inside the columns.
2. **Element tools.** Add `put_elements`, `arrange_elements` and `remove_elements` to `workspace-tools.ts`, and elements to `WorkspaceUiState` and `WorkspaceUiCommand`. The session store keeps one snapshot for restore. Wire them through the session store, provider adapters and MCP server, and add the element summary to the system prompt. Tests cover validation errors that tell the model the right call, size caps (content length and element count), an unknown id, and summary length. Done when a tool call changes state that a second call reads back.
3. **Canvas renderer.** Draw the grid in `voice-mode.tsx` as element cards (title plus `TeachingBlocks`). The canvas and each card scroll when their content overflows, and changes animate. `measure-workspace-scene.ts` reports each element's rectangle, clipping, overflow and overlaps. Done when a browser screenshot shows the spec's 3×2 quadratic grid in both themes and the measured scene reports no overlap.
4. **Slide box as an element; leaner slide toolbar.** The slide viewer renders inside its grid element. The toolbar keeps only prev/next, fit, fill, zoom and a compact `1 / 4`; the title, crop counters, labels and round page badge go. Done when moving or resizing the slide through `put_elements` works in the browser and the old `set_layout` calls still pass.
5. **Mascot as navigation; controls reveal; no header.** The mascot floats above content, and clicking it opens the workstation rail. The logo button, the provider label and the quick actions move into the rail. The auto-hiding voice controls (already present) sit above the boxes and also come back on keyboard focus (Tab) and on a tap near the bottom edge. Done when a browser run shows every reveal path and that the mascot stays reachable over a full grid.
6. **Cross-model spatial evals** (`model-tests/`). Script the sequence: create six boxes, swap two, enlarge one, hide one, add an equation, restore. Run it per provider and model, including the fastest. After each step, check the tool chosen, the ids referenced, the final state and the measured scene (no overlap, no clip without a scroll). Then record per-model results in PROGRESS. Done when the table is recorded and every failure is either fixed in tool wording or noted.
7. **Widget catalogue and `ui` boxes.**
   - The catalogue (zod props plus descriptions): layout (Stack, Row, Card), text (Heading, Text with inline maths, Math, Callout, Badge), inputs (Button, Slider, Switch, Tabs), Progress, and ArrayView (items in cells, with highlighted indexes and a pointer label).
   - `checkWidgetSpec` fixes and validates a spec and returns plain errors. The registry draws each component with the shadcn primitives. A `ui` box renders through `Renderer` with its own state, and one broken box can't break the page.
   - Files: `src/lib/widgets/widget-catalog.ts`, `src/lib/widgets/check-widget-spec.ts`, `src/components/widgets/widget-registry.tsx`, `src/components/widgets/catalogue-box.tsx`, plus `canvas-state.ts` (kinds, `data`, `textSize`), `workspace-tools.ts` and `canvas-board.tsx`.
   - Tests: a valid stack spec passes; an unknown type, a missing child, bad props, an oversized spec and a non-object each give a clear error; a missing `children` is filled; the catalogue text stays under its size cap.
   - Done when a stack spec with Push and Pop works by clicking in the browser.
8. **Media and data components.**
   - Image, Video, Chart (bar, line, area, pie, scatter), Diagram (nodes and edges, layered layout, highlight) and Quiz (one or more multiple-choice questions, instant feedback, a score).
   - Each also works as a shorthand kind. Markdown links in text, and `textSize` on every box.
   - URL checks and YouTube oEmbed (`src/lib/widgets/check-media-url.ts`, `check-youtube-video.ts`). Broken images and videos appear in the measurement.
   - Tests:
     - URL edge cases: IP literals, IPv6, userinfo, ports, `javascript:`, YouTube URL forms.
     - oEmbed 200/401/404/network failure.
     - Chart data with mismatched lengths.
     - A diagram edge to a missing node.
     - A quiz answer index out of range.
   - Done when a browser screenshot shows every component in both themes, and a dead image is reported back.
9. **Custom widgets.**
   - The `widget` kind and `buildWidgetDocument(html, theme)`: CSP, runtime and styled defaults.
   - `widget-frame.tsx` relays errors, size and handlers to the measurement.
   - Tests:
     - The CSP is present and first in the document.
     - Hostile HTML (`</script>`, a closing `</html>`, a meta refresh) can't escape or drop the CSP.
     - The runtime's messages are checked by `event.source`.
     - Sizes are capped.
   - Done when, in a browser, a widget's script runs, its `fetch` is blocked, `localStorage` works in memory, and a thrown error shows in `get_workspace_state`.
10. **Clicks to the model, and `control_element` in step with the voice.**
    - Files: `src/lib/widgets/widget-events.ts` (guards) and `src/lib/widgets/schedule-with-speech.ts` (when a held control runs), wired in `voice-mode.tsx`.
    - Tests:
      - The guard rejects events while busy, too often, too long, or without a click.
      - The scheduler releases a control when speech passes its text offset, at the end of speech, or after its timeout.
    - Done when, in the browser, a quiz finish starts a turn and a `control_element` highlight lands while the related sentence plays.
11. **Choosing the medium by design, plus evals.**
    - The prompt (decision 15) and a new spoken eval, `model-tests/e2e/spoken-teaching-sequence.mjs`. It never says "box" or "widget" and checks outcomes:
      - teach a stack: an operable ui or widget box;
      - show the heart: an image that loaded;
      - find a video: a checked YouTube box;
      - compare populations: a chart;
      - quiz me: a quiz with two or more questions;
      - a plain fact: no new box;
      - make the stack demo bigger: `textSize` changed;
      - finish the quiz by clicking: the model replies;
      - point at the top of the stack: `control_element`.
    - Run on Haiku, gpt-6-luna and gemini-4-hydrogen-low, then fix the wording until all three pass. Results go in PROGRESS.
12. **Quiz after each topic, and guided problem solving** (owner, 2026-12-08).
    - Quizzes: when the tutor finishes a topic (its two or three ideas are taught, or the learner says they've got it or moves on), it offers a quiz box of 2 or 3 questions on that topic. A "Quiz after each topic" switch in the voice menu turns this off (stored with the screen settings, on by default). The page sends the setting with each turn, and the prompt says either "offer a quiz when a topic ends" or "quiz only when asked".
    - Problems the learner gives ("solve 2x + 3 = 11", "help me with this question"): the tutor guides step by step by default. It puts the problem on screen and asks for the first step. It checks each step the learner says: a right step is added to the working on screen and it asks for the next; a wrong one gets a small hint, never the answer. The full solution comes only when the learner asks for it, or is still stuck after two hints.
    - Files: `voice-screen.ts` (`quizAfterTopic`), `voice-mode.tsx` (menu switch, request field), `parse-conversation-request.ts` and `stream-provider-reply.ts` (`quizAfterTopic`), `buildWorkspaceSystemPrompt` and `teaching-prompt.ts`.
    - Tests: the setting parses, defaults on and survives bad stored values; the request carries it; the prompt holds the right quiz line for each value plus the guided-solving rules.
    - Eval: `SET=3` in the teaching eval.
      - Teach a queue, then "I get queues now": a quiz box must appear.
      - "Help me solve 2x plus 3 equals 11": the problem goes on screen, and the reply asks rather than giving x = 4.
      - A right first step: still no final answer.
    - Done when SET=3 passes on haiku and the switch works in the browser.

13. **Talker turn** (decision 16). A `talker` mode for the conversation route: the small model, no tools, a short-answer prompt that ends with `<brief>…</brief>`. The brief is split off the stream before speech, so it is never spoken. Files: `src/lib/conversation/split-talker-brief.ts` and the route. Tests: a brief split across stream chunks, no brief, a malformed brief, a brief saying "nothing to build". Done when the talker's first audio is measured under 4 s on haiku.
14. **Builder after the talker.** With "Fast replies (two models)" on, `voice-mode.tsx` streams the talker turn, then the builder turn. The builder gets `describeBuilderTask` (the learner's words, what the voice said, the brief). Both stream into one speech feed. A new utterance cancels both, as before. Files: `voice-mode.tsx` (`streamReply`), `pick-talker-model.ts`, `voice-screen.ts` (`fastReplies`, off by default). Tests: request order and fields, speech order.
15. **Eval.** `FAST=1` in the teaching eval turns fast replies on. Run each set both ways and compare pass rate and time to first audio. Done when the pass rate is no worse and first audio is faster on all three providers; then turn the setting on by default.
16. **Boxes grow into empty space** (decision 17). `growBoxesIntoEmptyCells(cells, columns)` in `fit-canvas-to-screen.ts`, used by `canvas-board.tsx` in place of the older lone-box widening. Tests: a lone box, two boxes in half the width, an empty quadrant below a box, boxes that must not grow into each other, spans that stay inside the grid, no overlap after growing for 200 random layouts. Done when a Chromium screenshot of the 2026-12-08 padding case fills the screen.
17. **Screen verdict and screen map** (decision 17). `describe-screen-layout.ts` turns the measurement into plain lines; the measurement adds each box's fit scale. `workspaceView.board` carries the board's size; `describeWorkspaceNow` adds it and a one-line map. Tests: empty share, a box at its smallest scale and cut off, widget errors, a failed picture, a missing measurement, the board size parsing (bad values refused).
18. **Checks before drawing** (decision 17). `check-widget-html.ts` compiles each widget script with `node:vm` (never runs it) and refuses one that does not compile, with its line, or that loads a file. It notes network use, `100vh`, and a typing-only page with nothing drawn. `checkWidgetSpec` notes controls that only change words. `putCanvasElements` notes a text box past 4 prose lines. Named layouts are on hold (see decision 17).
19. **Text version, number check** (decisions 18–19). `describe-box-as-text.ts`, the error boundary fallback, the talker's screen summary, and the NaN watch in the widget runtime and catalogue box. Tests: text for each kind, a broken spec, a widget's visible text; the watcher reports `NaN` and ignores "NaN" inside code blocks.
20. **Teaching rules and talker medium** (decisions 21). `teaching-prompt.ts` and `buildTalkerPrompt`. Tests: prompt holds each rule once, under its size cap; the brief's `medium:` line is passed to the builder.
21. **Picture choice** (decision 22). Done. Ranking in `find-commons-images.ts`. Thumbnails reach every provider: MCP image items, and `turn/steer` for Codex. Tests: ranking, families, language codes and names, thumbnail fetch and fallback, flattening on white, the Codex steer, and a real-model check per provider.
22. **Streaming previews** (decision 20). Done. The Claude stream reader reports tool input as it streams and the moment its result goes back. `read-finished-json-parts.ts` reads the finished boxes. `preview-streamed-canvas.ts` builds a `preview_canvas` command in the route, which the store never keeps. Voice mode draws the preview until `set_canvas`, a cleared preview, or the end of the reply. Tests: finished boxes at every cut point of a recorded call, escapes and brackets inside strings, route previews and clearing, previews replaced by the real canvas in the browser, and a real-model timing check.
23. **Round 4 eval** with a layout score per step (screen covered, boxes cut off, NaN shown, typing-only widgets), on haiku, luna and hydrogen-low, normal and fast. Done when results are in PROGRESS and every failure is fixed or explained.
