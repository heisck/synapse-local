# phase-2-voice-mode-ui-port: handoff

**Current chunk:** Phase 1 & Phase 2 complete and verified (`31` unit test files / `296` tests, `9` live model test files / `20` tests, `tsc`, `lint`, `next build`, and Playwright browser checks all green).
**Next step:** Start Phase 3 (`docs/phases/phase-3-workstations-ocr-visual-control/PLAN.md`): plan local documents, OCR, and AI-controlled layout.
**Deferred / carry-over notes:**
- Physical microphone + live browser-to-CLI Turn 2 audio verification through the Next.js server was skipped in headless CI (verified via Chromium fake mic + Playwright reload/UI checks, persistent warm-worker unit tests, and `npm run test:models`).
- Turn 1 of a fresh session still pays cold `agy` CLI startup (`8.6–26.4 s`) until Turn 2+ reuses the warm LRU worker.
- When Phase 3 enables workspace and web tools, also add speech filtering for any model-emitted source citations that should stay off-voice (see Phase 3 `PLAN.md`).
