# Phase 10 handoff

**Current** Chunks 1–18. The local follow-up evidence is in [PROGRESS.md](PROGRESS.md#chunk-18-release-checks-and-reply-streams-2026-12-15).

**Next** Finish the two blocked provider runs and native Windows checks below. Keep phase 10 current until the remaining checks and owner calls are resolved or moved to BUILD.

- Run one Voice and one Plan lesson with Claude Code Sonnet after the 04:20 Accra reset on December 15. Both attempts returned a usage limit. The CLI's tool list excluded Bash, Edit, Write and NotebookEdit.
- Repeat with the standalone Gemini CLI after sign-in. Both attempts returned exit 41. Gemini 4 Neon through Antigravity passed separately.
- Verify the Windows npm command shim, Start Menu shortcut, update and transient file locks on Windows. The Linux update used an isolated local Git remote.
- Check the new hosted CI jobs after the owner publishes the commits. The last hosted run tested older code and failed on Windows during a canvas rename.
- Check normal live speech with the owner, especially names. Generated speech through the laptop speaker and microphone sometimes changed Kojo and Ama.
- If the earlier Next.js `ECONNRESET` recurs, capture the server log alongside the browser close. Neither the live Codex disconnects nor the controlled 199-second stream reproduced it.

**Owner decisions** Whether to migrate stores to XDG paths and whether to enable GitHub private vulnerability reporting.

**Peer** Another session may share this checkout. Use a separate server and commit with explicit paths.
