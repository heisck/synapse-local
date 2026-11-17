---
name: parallel-agents-isolation
description: "When the owner runs another model in parallel, stay in my own files, stage only them, and hand reviewer findings about the other work over verbatim."
metadata:
  node_type: memory
  type: feedback
  originSessionId: d4f57c7c-fa2d-4f2e-9e0e-258571966215
  modified: 2026-09-25T12:35:42.105Z
---

The owner sometimes runs another model on something else in the same repo at the same time
(said 2026-09-25, during the L4 benchmark work in infra/).

**Why:** two agents fixing each other's code collide, and the owner wants to judge the other
agent's work themselves.

**How to apply:** keep edits inside the folders my task owns; commit with explicit paths, never
`git add -A` or `git add infra` wholesale if the other agent may be there; if a review agent
flags code I did not write, pass its finding to the owner word for word and do not fix it.
Failures in files I never touched are theirs. Related: [[user-commits-mid-session]],
[[build-loop-one-reviewer]].
