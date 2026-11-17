---
name: resume-same-subagent
description: "When credits or a usage limit stop a subagent, resume that same subagent on \"continue\"; never start a new one, and subagents never spawn their own."
metadata:
  node_type: memory
  type: feedback
  originSessionId: d5874252-094a-43aa-beba-c992b47adc3c
  modified: 2026-09-27T14:20:08.650Z
---

Owner, 2026-09-27: when credits run out (usage limit, 429) and they say continue, the SAME subagent continues
(SendMessage to its id, with context intact). Never start a replacement agent, and a subagent must never spawn
agents of its own. Tell every subagent this in its brief.

**Why:** "else they will waste our credits": a fresh agent re-reads everything the old one already had.
That day the reviewer hit the session limit mid-review and was resumed with SendMessage, not respawned.

**How to apply:** put "do not spawn subagents; if stopped and told to continue, carry on your own work" in every
agent brief. On a limit failure, wait for the reset, then SendMessage the same id. Related:
[[build-loop-one-reviewer]], [[parallel-agents-isolation]].
