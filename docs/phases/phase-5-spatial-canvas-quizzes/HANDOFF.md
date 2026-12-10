# Phase 5 handoff

**State, 2026-12-10:** chunks 24–34 are built, tested, documented and committed. Talk while building (chunk 34) passed live on Haiku and Codex Luna. What is left for this phase is in the one list in the [phase 6 handoff](../phase-6-rust-engine-and-packaging/HANDOFF.md#left-to-do-the-one-list-for-the-whole-project).

**Note:** Checked from the docs (code.claude.com/docs/en/mcp, 2026-12-10), not live: `VOICE_WAIT_TIMEOUT_MS` (100 s) is well inside Claude Code's MCP limits. A stdio tool call fails only after 30 min idle (Claude Code's idle-timeout env var); the whole-call cap is about 28 h unless its MCP tool timeout env var or a per-server `timeout` is set, and our MCP config sets neither.

