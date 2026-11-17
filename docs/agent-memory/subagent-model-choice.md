---
name: subagent-model-choice
description: "Every subagent gets the cheapest model that can do it: haiku for lookups, sonnet for research and the one review, opus when the review range is technical."
metadata:
  type: feedback
---

The owner's rule, 2026-09-27: "spawn sub agents for researches but they should be small agents who don't use a lot of
credits ... delegate the subtask to just the right model that can handle it". It is written into AGENTS.md section 3
in AGENTS.md section 3.

**Why:** two research agents that day ran on the main model and burned credits on work a smaller model could do.

**How to apply:** always set `model` on the Agent call. Use haiku for one-fact lookups (versions, cards, licences,
signatures). Use sonnet for multi-source research, long-doc summaries and the ONE review. Use opus when the review range is technical (auth, billing, secrets, concurrency). Tests use the tool's cheap model (haiku, Luna, Flash). Write tight briefs with the return shape
spelled out. Related: [[build-loop-one-reviewer]], [[i-build-subagents-assist]].

**What the alias gives (owner asked, for usage tracking, 2026-10-01):** `model: "sonnet"` ran as Sonnet 5.5
(`claude-sonnet-5-5`), going by the subagent's own report of its system prompt. The Agent tool has no
reasoning-level parameter; the subagent saw an effort setting of "5" but did not know the scale. When the owner asks
which model ran, ask the subagent via SendMessage and relay it as its self-report.
