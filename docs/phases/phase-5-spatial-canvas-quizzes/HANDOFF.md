# phase-5-spatial-canvas-quizzes: handoff

Chunks 1–11 are built. The Opus phase review of 7–11 is done and all 8 findings are fixed (d97da1b). The eval guard and box centring followed in the next commit.

- **Now:** chunk 11's second eval round, with every fix in, on haiku, gpt-6-luna and gemini-4-hydrogen-low. It was stopped after 3 steps because the owner is using the eval app on :3001 (see PROGRESS chunk 11). Run it only on a server nobody else uses. `spoken-teaching-sequence.mjs` now stops by itself otherwise.
- **Owner's canvas:** the stopped run added `stack_demo` and hid two boxes on the owner's "SOP" workstation. They were left alone until the owner decides.
- **Next:** finish the round (both sets, all three models), fix the wording until each passes, and record the table in PROGRESS. Then chunk 12 needs the owner's design: the quiz interval setting, and talk-through versus solve-it-yourself problem solving.
- The eval copy lives at `../synapse-local-eval` (rsync from here, `.eval/workstations.json`, started with `node scripts/dev-with-voice-helper.mjs --port 3001`). The sync script is in the session scratchpad: rsync the tree without node_modules, .next, .git and .eval, and hard-link node_modules.
- Stop eval runs by pid. `pkill -f <name>` matches the shell running it.
- Keep the laptop lid open during a run.
