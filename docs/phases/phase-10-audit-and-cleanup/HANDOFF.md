# phase-10 handoff

**Current:** all 10 chunks are done, the phase review included (10 findings fixed, plus a proxy redirect 500 found by a real `next start`). Every gate passes. Nothing is committed; the owner has not asked for a commit.

**Next step:** the owner reviews and commits. Then this folder moves to `docs/history/phases/` once the lists below are cleared or moved to BUILD's "Left to do".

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
