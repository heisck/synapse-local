# phase-5-spatial-canvas-quizzes: handoff

Chunks 1–22 are built and committed. Reviewer items 4, 5, 9, 11 and 12 are closed (PROGRESS). Chunk 15 (fast replies on by default?) waits on round 4.

- **Now:** chunk 23, round 4. Done: luna s1, hydrogen s1, haiku s1 and s2 (PROGRESS). Left: luna s1 rerun, s2 and s3 for luna and hydrogen, s3 for haiku, then `FAST=1` runs. Record the table in PROGRESS and fix or explain every failure.
- **After every eval:** `node scripts/harvest-replay-boxes.mjs <OUT_DIR>`, then `npm run test:replay` (docs/TESTING.md). A replay failure is our bug until a browser replay proves otherwise.
- **Read failures from traces:** each step writes `OUT_DIR/traces/<provider>-<model>/<nn>-<step>/` (dev.log, canvas.json, turn.json). Read them raw before changing anything (decision 24).
- **Where evals run:** the owner's "SOP" workstation is active on :3001, so don't run evals there. Use the private server on :3917, which runs this repo's code with only the test workstation (ws-624cc48d). Its log is in the scratchpad `check/dev3917.log`.
- **Start it:** `SYNAPSE_SKIP_VOICE_HELPER=1 SYNAPSE_WORKSTATIONS_PATH=<one-workstation list> node scripts/dev-with-voice-helper.mjs --port 3917`.
- **Eval env:** `HELPER_ORIGIN=http://127.0.0.1:3001 BASE=http://127.0.0.1:3917 WS=ws-624cc48d DEV_LOG=<log> OUT_DIR=<dir> node model-tests/e2e/spoken-teaching-sequence.mjs <provider> <model>`. Add `SET=2` or `SET=3` for the other sets.
- **Luna:** some steps get speech only. Try Codex `effort: "medium"` on those steps, in a copy only.
- **Chunk 15 done-when:** fast is no worse on pass rate and gives faster first speech on all three providers.
- **Then:** one final review (opus, technical range), fix findings with regression tests, commit.
- Stop servers and eval runs by pid. `pkill -f <name>` matches the shell running it.
