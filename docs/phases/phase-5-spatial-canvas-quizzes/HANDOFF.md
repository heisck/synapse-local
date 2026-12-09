# phase-5-spatial-canvas-quizzes: handoff

Chunks 1–22 are built and committed. Chunk 15 (fast replies on by default?) waits on round 4.

- **Now:** chunk 23, round 4. Done this session (PROGRESS):
  - Codex board turns use our base instructions plus the persistence rules (decisions 27–28);
  - a follow-up turn when a reply promised something and drew nothing (decision 29): luna padding 8/8, quiz 8/8, set 1 11/11.
- **Also done:** decisions 31–34 (rows lend height, 70vh widget pictures, examples end with `state`, the fast talker at low effort with the screen check above its brief). Quiz answer aliases; JSON-text argument errors name the break. Haiku set 1 is 11/11 both normal and fast; hydrogen set 3 is 5/5.
- **Open layout case:** a lab over a widget cuts off at 1440×700 (luna set 1 step 5). Widget rows would need to report a size need. The catch: a picture capped to the frame makes that need depend on the row height.
- **Next:** after the owner's Codex limit resets (17:50), measure decision 30 (spare conversation): look for `reused warm CLI … spare: true` and a short `prompt accepted`, fill in MEASURE_PENDING_30, and check that an unused spare leaves nothing behind.
- **Left in round 4:** luna sets 2 and 3; `FAST=1` with a slower chosen model (Opus normal vs fast on 4 steps, then luna fast). Fast replies can't help when the talker is the chosen model (haiku, hydrogen).
- **After every eval:** harvest (`node scripts/harvest-replay-boxes.mjs <OUT_DIR>`), `npm run test:replay`, read logProblems. Run one eval and read it before you loop. Note the Codex version, since the VS Code extension updates it.
- **Test server:** :3917, started with `SYNAPSE_WORKSTATIONS_PATH="/home/heisck/heisck codes/synapse-local-eval/.eval/workstations.json" npx next dev --hostname 127.0.0.1 -p 3917`.
  - Voice helper: `uv run voice-helper/voice-helper.py --origin http://127.0.0.1:3917 …`.
  - Never run evals on :3001.
- **Eval:** `HELPER_ORIGIN=http://127.0.0.1:3917 BASE=http://127.0.0.1:3917 WS=ws-624cc48d DEV_LOG=<log> OUT_DIR=<dir> node model-tests/e2e/spoken-teaching-sequence.mjs <provider> <model> [steps]`, plus `SET=2` or `SET=3`.
- **When done:** switch the eval store back to ws-06638ffd "SOP" (`POST /api/workstations/ws-06638ffd/activate` with Origin and Sec-Fetch-Site same-origin). Then one final review (opus), fix its findings, commit. Stop servers by pid.
