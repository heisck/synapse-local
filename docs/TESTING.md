# Testing

Each layer catches what the one before it cannot. A bug found by a slow layer gets a regression test in the fastest
layer that can hold it, so it is never found twice the slow way.

| Layer | Command | Runs | Catches | Cannot catch |
| --- | --- | --- | --- | --- |
| Unit | `npx vitest run` | `tests/`, seconds, no network | Logic, parsers, prompts, the layout maths; fakes the browser where needed | Real browser layout, real scripts, real models |
| Gates | `npx tsc --noEmit`, `npm run lint`, `npm run check:docs` | seconds | Type errors, lint, docs that lie (see below) | Behaviour |
| CLI streams | part of `npx vitest run` | `tests/fixtures/*-stream/*.jsonl` | How each provider CLI's recorded JSON events become text, tool calls and errors | A CLI update that changes its output (refresh the fixtures; see Planned) |
| Replay | `npm run test:replay` | `replay-tests/`, real Chromium, about 35 s, no model | Every widget a real model ever made, run in our widget runtime at three box sizes; every spec it sent for our components, run through today's checker | Anything the model has not made yet |
| Model tests | `npm run test:models` | `model-tests/`, real CLIs and TTS, minutes, costs usage | Our calls to the real CLIs and Pocket TTS still work end to end | The whole app in a browser |
| Evals | `node model-tests/e2e/spoken-teaching-sequence.mjs <provider> <model>` | Real app, real browser, real model; see [model-tests/README.md](../model-tests/README.md) | Whether the model picks the right medium and the screen ends up right, with a raw trace and a log audit of every step | Faults in boxes it did not happen to make this run |

## Replay: real model output against our runtime

Unit tests fake the browser, and an eval only sees the boxes one run happened to make, at one screen size. Replay
closes that gap. `scripts/harvest-replay-boxes.mjs` copies every distinct widget from eval traces into
`replay-tests/corpus/`, one JSON file each. `replay-tests/widget-runtime.replay.test.ts` renders each one with
`buildWidgetDocument` in a sandboxed iframe at full (1335x623), half (660x623) and quarter (660x300) size and
fails when:

- the widget throws a script error, or shows a broken value ("NaN", "undefined") that its file does not list in
  `knownModelFaults`;
- it is cut off or wider than its box while it could still shrink (zoom above 0.7);
- growing it re-flowed the layout instead of only magnifying it.

Its first run, on 50 harvested widgets, found two of our own bugs that every other layer had passed: a widget whose
`const g = 9.8, top = 20` clashed with `window.top` and never ran, and a fit that left out the body's margin, so a
grown widget was 8 px too tall for a quarter box.

After every eval run: `node scripts/harvest-replay-boxes.mjs <OUT_DIR>`, then `npm run test:replay`. A failure is
our bug until a browser replay proves the model wrote broken code. Then, and only then, add it to that file's
`knownModelFaults` with what the model did wrong.

The same harvest copies every spec a model sent for our own components (ui, chart, quiz, diagram, image, video)
into `replay-tests/spec-corpus/`. `replay-tests/widget-specs.replay.test.ts` runs each through today's spec checker.
Each one was drawn when it was harvested, so a refusal now means a catalogue change would refuse what models really
write, and the checker must not drop a prop the model sent. Dropping `bar` from the chart types fails 6 of the 66.

## Evals: read the trace, not the score

Each eval step writes `traces/<provider>-<model>/<nn>-<step>/` under `OUT_DIR`: the request, what was heard and
said, the tools called, the saved canvas and the page measurements. When a step fails, read its trace first, then
replay its boxes in a browser, before changing a prompt. Run the smallest and the slowest model per provider, never
on the owner's app on :3001 unless the eval workstation is the active one.

## Log audit: what the screen doesn't show

A step can look right and still have gone wrong underneath: a refused tool call the model then repaired, a preview
skipped, an image that failed to load. `model-tests/e2e/read-dev-log.mjs` reads each step's slice of the app's log
(by bytes) and gives every eval row `logProblems`: each unexpected problem entry, grouped and counted. It also gives
the tools the model called, from log entries Node may print on one line or across several. Problems headless Chrome
always logs (no microphone) are listed there with the reason, and skipped.

Its first run over the eval server's log found what no test had: quiz answers given as option text and refused,
chart types refused without saying what was sent, 14 Claude Code tool failures logged without the tool or the
reason, and an eval that had been reading no tools since a log entry grew past one line.

## Docs check

`npm run check:docs` (`scripts/check-docs.mjs`) fails when a doc links to a file or heading that is gone, or names a
code symbol in backticks that no code file holds. A PROGRESS.md is a dated log and is skipped. A doc that names
outside code on purpose marks it beside the text: `<!-- not-code: apiKeyHelper; a Claude Code setting -->`.

## Planned

- **CLI contract refresh:** re-record each provider's stream fixtures from the installed CLI version and diff them,
  so a CLI update that renames an event fails a test instead of a user's turn.
- **Log audit as a gate:** fail an eval step on a `logProblems` kind not on a known list, once the list is settled.
- **Property tests:** random layouts and random widget sizes against the fit and packing rules (some tests already
  loop over 200 random layouts by hand).
