# The build loop

The only loop. One review, after everything is built, then commit.

1. **Split.** Break the part into small chunks, each scoped so its context stays clean.
2. **Build + test each chunk.** Smallest change that works. Tests for every layer are required (unit, integration boundary, failure and edge cases). Run them with the cheap test model: Haiku (Claude), Luna (Codex), Flash (Antigravity). Then `npx vitest run`, `npx tsc --noEmit`, `npm run lint` must be clean before the next chunk.
3. **Review once, after the whole build.** ONE fresh agent with no history, over the whole range. It runs `code-review` (effort high) and `security-review` and returns one report.
   - Claude: `sonnet` if it can handle the range; `opus` when the range is more technical (auth, billing, secrets, concurrency, security, tricky architecture).
   - Codex / Antigravity: the strongest model of that tool for technical ranges, otherwise the mid one.
   - Review is not testing. Tests are mandatory and run during the build; the review does not replace them.
4. **Verify and fix.** Treat each finding as a claim: read the code or run something. Fix every real finding, related or not, each with a regression test. Re-run the three gates.
5. **Commit.** Only after the gates are clean. Do not spawn a second reviewer; if a question comes up, message the same one.

If the reviewer is stopped by a usage limit, resume that same agent. Subagents never spawn agents.
