# model-tests

Tests that call a real AI model, provider CLI or the Pocket TTS engine. They are slow and can cost money,
so `npx vitest run` skips them. Run them with `npm run test:models`.

Mirror `src/` paths here the same way `tests/` does.

## Plan practice drills

`npx vitest run --config vitest.model-tests.config.ts model-tests/lib/plan/author-plan-node-quiz.test.ts` authors two
drills for one small circuits section with the Claude Code CLI (`PLAN_QUIZ_MODEL`, default `haiku`). It checks that
each drill is sized by its content (3 to 15 questions), that most questions carry no visual, that money is never
written as `$30`, and that the second drill repeats no question from the first. `PLAN_QUIZ_OUT=<file>` keeps both
drills for reading by eye. Two Haiku drills took 121 s on 2026-12-15.

## Spoken end-to-end canvas run

`e2e/spoken-canvas-sequence.mjs` is the whole user path in a real browser. The local voice helper speaks each
request into a WAV, and Chrome plays it as a fake microphone while hold-to-talk is held. The real provider then
changes the canvas through its tools. After every step it checks the saved canvas (grid, swap, enlarge, hide, add,
undo, table, scroll, web search) and measures the page (overlaps, clipped boxes). Start `npm run dev` with its
output in a file first. It is a plain script, not a vitest file, because it needs a running app and Playwright:

    WS=<workstation id> DEV_LOG=/path/to/dev.log node model-tests/e2e/spoken-canvas-sequence.mjs claude-code haiku

Each WAV starts with 8 s of silence: the mic opens with voice mode, so the clip starts playing before the talk
button is ready. With 5 s, a slow page load on a busy machine sometimes lost a whole request. Delete cached
`say-*.wav` files in `OUT_DIR` after changing this.

## Teaching eval (choosing the medium)

`e2e/spoken-teaching-sequence.mjs` asks for things a tutor should show, not say: a stack, a heart picture, a CSS lab,
a chart, a quiz (answered by clicking), a plain fact, bigger text. It never names a box kind; each step checks what
the model built. `SET=2` runs eight other subjects. Run it against an isolated copy of the app on :3001 with its own
workstation list, so it never touches the owner's canvases:

    SYNAPSE_VOICE_HELPER_PORT=18240 SYNAPSE_WORKSTATIONS_PATH=$PWD/.eval/workstations.json \
      node scripts/dev-with-voice-helper.mjs --port 3001
    SYNAPSE_VOICE_HELPER_PORT=18240 BASE=http://127.0.0.1:3001 WS=<workstation id> DEV_LOG=<that app's log> \
      node model-tests/e2e/spoken-teaching-sequence.mjs claude-code haiku

`SYNAPSE_VOICE_HELPER_PORT` gives the eval app its own voice helper (the page and the helper both use it), so it runs
beside the owner's app on the default 18230 and audio streams as it does for a learner. Without it the eval shares
the one helper; set `HELPER_ORIGIN` to the origin that helper was started for, and audio is relayed whole.

Turns are injected through `window.synapseTestTurn` (the reply is still spoken). `SPOKEN=1` uses the fake microphone. A single tutor speaks and controls the canvas.
