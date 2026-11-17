---
name: delegated-tech-choices
description: "When the user asks for a proposal on a model or library choice, pick one and record it; explain in plain words."
metadata:
  node_type: memory
  type: feedback
  originSessionId: 45238cc6-67ff-445f-8bf5-f1f9ddc1b13d
  modified: 2026-09-22T21:03:25.508Z
---

On technical picks (which TTS model, which runtime), the user asks for research, then says "you just choose what you think will work best". Decide, write the decision into the vision doc's decisions log, and explain it simply. Don't hand back a menu.

**Why:** they asked to have things explained "simply", and the explicit handover on 2026-09-22 (voice model: Chatterbox over Pocket TTS) was them delegating, not asking for more options.

**How to apply:** give one recommendation, with the fallback and the caveat that could change it. Measure vendor claims before building on them. Their stated goal for voice is that the pipeline never *feels* like separate steps. See [[docs-are-gitignored]] for where the decision lives.
