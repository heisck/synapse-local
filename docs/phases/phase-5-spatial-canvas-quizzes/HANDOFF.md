# phase-5-spatial-canvas-quizzes: handoff

Chunks 1–12 are built and committed. Chunk 12 also covers the owner's SOP feedback: the screen never scrolls, content scales to fill its box, and the prompt says to explain by showing.

- **Now:** round 2 of the teaching eval runs on the eval app (:3001) with the code from before chunk 12; the eval copy was synced only for the Antigravity tool-description fix. Haiku set 1: 10/11 (video missed). Wait for haiku set 2, luna and hydrogen, then record the table in PROGRESS.
- **Then:** sync the eval copy (`rsync` without node_modules, .next, .git and .eval) and run `SET=3` (chunk 12) on all three models.
- **Next build:** chunks 13–15, the fast talker and background builder (decision 16). Start with 13 (`split-talker-brief.ts`).
- The owner's "SOP" workstation is on the eval app too. The eval stops itself unless the test workstation is the active one. Their canvas was restored on 2026-12-08 at their request (test boxes removed).
- Check pages on a private server: `SYNAPSE_SKIP_VOICE_HELPER=1 SYNAPSE_WORKSTATIONS_PATH=<one-workstation list> node scripts/dev-with-voice-helper.mjs --port 3917`, then `show-canvas-in-browser.mjs`.
- Stop eval runs by pid. `pkill -f <name>` matches the shell running it.
