# phase-5-spatial-canvas-quizzes: handoff

Chunks 1–14 are built and committed. Chunk 15 (fast replies on by default?) waits on the round 3 numbers.

- **Now:** round 3 runs on the eval app (:3001) with code from before today's screen fixes. Haiku normal so far: set 3 5/5, set 1 11/11, set 2 7/8 (picture search timed out). Haiku fast set 1 is running, then haiku fast set 2 and luna fast sets 1–2. Record a table in PROGRESS comparing pass rate and `firstSpeechMs`, normal vs fast.
- **Then:** sync the eval copy (`rsync` without node_modules, .next, .git and .eval) and re-run the steps that showed today's fixes: compiler (process rule), heart (whole key), padding and video (widget fit), binary (text contrast), cell (picture search).
- **Luna:** 5 of 19 steps spoken only. Try Codex `effort: "medium"` in the eval copy only (`codex/stream-codex-reply.ts`, about line 83) on those steps.
- **Chunk 15 done-when:** fast is no worse on pass rate and has faster first speech on all three providers; hydrogen fast is not run yet.
- The owner's "SOP" workstation is on the eval app too. The eval stops itself unless the test workstation is the active one. Their canvas was restored on 2026-12-08 at their request (test boxes removed).
- Check pages on a private server: `SYNAPSE_SKIP_VOICE_HELPER=1 SYNAPSE_WORKSTATIONS_PATH=<one-workstation list> node scripts/dev-with-voice-helper.mjs --port 3917`. Scripts in the session scratchpad `private/` (grow-check, widget-fit-check, contrast-check, building-check) PUT a canvas and screenshot it.
- Stop servers and eval runs by pid. `pkill -f <name>` matches the shell running it.
- **Open lead:** fast padding (round 3) failed with widget errors "SecurityError: Failed to read the 'localStorage' property". In a plain sandboxed srcdoc frame the runtime's in-memory stand-in installs fine (probe: define ok, bare/window/self/globalThis all read it). Next: find which frame or script threw: the widget's own code before the runtime, a nested iframe, or `document.defaultView` of another document.

