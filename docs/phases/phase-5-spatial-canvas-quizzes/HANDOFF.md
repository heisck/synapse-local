# phase-5-spatial-canvas-quizzes: handoff

Done. All 23 chunks are built, the final opus review's 6 findings are fixed with tests, and it's committed (d58055d). The next phase is [phase 6](../phase-6-rust-engine-and-packaging/HANDOFF.md).

- **Open, not blocking:** Antigravity was not measured for chunk 15; the cell picture check fails when the model picks no image (a model choice, not a bug).
- **Traps (PROGRESS has the detail):**
  - gpt-6-luna calls every tool from a JS script (code mode); no setting turns that off;
  - the app-server ignores unknown `-c` keys without a word, so test them with `codex debug prompt-input`;
  - the owner's `~/.codex/AGENTS.md` goes into every lesson.
- **To re-run an eval:**
  - start the test server on :3917 with `SYNAPSE_WORKSTATIONS_PATH="/home/heisck/heisck codes/synapse-local-eval/.eval/workstations.json" npx next dev --hostname 127.0.0.1 -p 3917`, plus `uv run voice-helper/voice-helper.py --origin http://127.0.0.1:3917`;
  - run `HELPER_ORIGIN=… BASE=http://127.0.0.1:3917 WS=ws-624cc48d DEV_LOG=<log> OUT_DIR=<dir> node model-tests/e2e/spoken-teaching-sequence.mjs codex gpt-6-luna` (`SET=2` for set 2);
  - harvest, run `npm run test:replay` and read logProblems;
  - switch the store back to ws-06638ffd "SOP" afterwards, and never run evals on :3001.
