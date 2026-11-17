---
name: escalate-to-opus
description: When Sonnet is the main agent and stuck, escalate via the Opus advisor tool per docs/build-guide/Advisor.md (AGENTS.md section 6); no separate ESCALATE.md exists.
metadata:
  type: feedback
---

Owner, 2026-11-17, after switching the session to Sonnet: escalate to Opus when having a hard time, using the existing docs/build-guide/Advisor.md; do NOT create a new escalate file (I made ESCALATE.md first and had to delete it).

**Why:** Sonnet is cheaper as the main model; the Opus advisor is the backstop.
**How to apply:** only when Sonnet is main: check `/advisor` is opus, consult on the AGENTS.md 3a triggers (costly plan, same error twice, checks failing after two attempts). Look for existing docs in docs/ before writing a new guide. See [[subagent-model-choice]].
