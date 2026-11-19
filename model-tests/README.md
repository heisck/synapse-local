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
