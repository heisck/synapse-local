# phase-10 handoff

**Current** Chunks 1–10 and their phase review are complete. Chunk 11 adds listening lessons after that review. Its changes are unstaged on top of the existing staged work. Nothing is committed.

**Next step** Review the listening changes and test the voice on physical speakers and a microphone. Investigate intermittent provider delays between slides. Move this folder to `docs/history/phases/` once the lists below are cleared or moved to BUILD's "Left to do".

**Check before release (needs the owner's machine or sign-in):**
- Run one Claude Code model test with the new `--disallowedTools`, and one Gemini CLI turn (now a one-shot warm-runner turn).
- Open the installed launcher once in a real browser: the window should trade its one-time code for the cookie and `/api` should answer.
- On Windows: one provider turn through an npm `.cmd` shim, and `synapse-local update`.
- Interrupt a real Plan trail build and reopen Plan: it should carry on.
- The new CI jobs on GitHub (browser, Python, macOS and Windows unit tests).

**Owner calls open:**
- Page cache, workstation and plan stores ignore `XDG_*` while the other stores honour it; unifying would move users' data.
- Turn on GitHub's private vulnerability reporting, which `SECURITY.md` points to (it is off).

**Peer:** another session may share this checkout. Don't share its dev server, and commit with explicit paths.
