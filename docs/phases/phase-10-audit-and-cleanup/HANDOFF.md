# phase-10 handoff

**Current** Chunks 1–17 are complete. Chunk 17 (second phase review) fixed all 9 findings, with tests, and every gate passes.

**Next step** Owner checks on real hardware: mic and speakers in Voice and Plan (mic click, Space hold, speaker), and the progress screen after a real level. Then move this folder to `docs/history/phases/` once the lists below are cleared or moved to BUILD's "Left to do".

**Check before release (needs the owner's machine or sign-in):**
- One Plan lesson and one Voice lesson on Codex, Gemini CLI and Sonnet (only Claude Code with Haiku ran in this phase).
- Regenerate `docs/screenshots/plan-trail.png` (README still shows the old trail).
- Older checks: Claude Code `--disallowedTools`, the launcher's one-time code in a real browser, Windows `.cmd` shim and `synapse-local update`, an interrupted Plan trail build, and the new CI jobs.

**Open, not ours as far as checked:** one eval (p10h) logged `uncaughtException: Error: aborted` (ECONNRESET) from Next.js frames when the page dropped a 3.3-minute reply stream. It did not recur in p10i.

**Owner calls open:**
- Page cache, workstation and plan stores ignore `XDG_*` while the other stores honour it; unifying would move users' data.
- Turn on GitHub's private vulnerability reporting, which `SECURITY.md` points to (it is off).

**Peer:** another session may share this checkout. Don't share its dev server, and commit with explicit paths.
