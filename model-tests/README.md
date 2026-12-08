# model-tests

Tests that call a real AI model, provider CLI or the Pocket TTS engine. They are slow and can cost money,
so `npx vitest run` skips them. Run them with `npm run test:models`.

Mirror `src/` paths here the same way `tests/` does.

## Spoken end-to-end canvas run

`e2e/spoken-canvas-sequence.mjs` is the whole user path in a real browser. The local voice helper speaks each
request into a WAV, and Chrome plays it as a fake microphone while hold-to-talk is held. The real provider then
changes the canvas through its tools. After every step it checks the saved canvas (grid, swap, enlarge, hide, add,
undo, table, scroll, web search) and measures the page (overlaps, clipped boxes). Start `npm run dev` with its
output in a file first. It is a plain script, not a vitest file, because it needs a running app and Playwright:

    WS=<workstation id> DEV_LOG=/path/to/dev.log PLAYWRIGHT_MODULE=/path/to/playwright/index.mjs \
      node model-tests/e2e/spoken-canvas-sequence.mjs claude-code haiku

Each WAV starts with 8 s of silence: the mic opens with voice mode, so the clip starts playing before the talk
button is ready. With 5 s, a slow page load on a busy machine sometimes lost a whole request. Delete cached
`say-*.wav` files in `OUT_DIR` after changing this.

## Teaching eval (choosing the medium)

`e2e/spoken-teaching-sequence.mjs` asks for things a tutor should show, not say: a stack, a heart picture, a CSS lab,
a chart, a quiz (answered by clicking), a plain fact, bigger text. It never names a box kind; each step checks what
the model built. `SET=2` runs eight other subjects. Run it against an isolated copy of the app on :3001 with its own
workstation list, so it never touches the owner's canvases:

    SYNAPSE_WORKSTATIONS_PATH=$PWD/.eval/workstations.json node scripts/dev-with-voice-helper.mjs --port 3001
    HELPER_ORIGIN=http://127.0.0.1:3001 BASE=http://127.0.0.1:3001 WS=<workstation id> DEV_LOG=<that app's log> \
      PLAYWRIGHT_MODULE=/path/to/playwright/index.mjs node model-tests/e2e/spoken-teaching-sequence.mjs claude-code haiku

Turns are injected through `window.synapseTestTurn` (the reply is still spoken); `SPOKEN=1` uses the fake microphone.
