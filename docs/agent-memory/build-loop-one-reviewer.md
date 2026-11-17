---
name: build-loop-one-reviewer
description: "Build in small chunks with tests, ONE fresh review after everything is built (sonnet, or opus if technical), fix all, then commit."
metadata:
  type: feedback
---

The loop is `docs/the-build-loop.md`. One review after the whole build, then commit. No per-step reviewers, no second reviewer.

**Why:** the owner wants no contradicting rules and low credit use; a fresh reviewer gives unbiased feedback.
**How to apply:** tests are mandatory during the build and are separate from the review. Fix every finding, related or not. Related: [[subagent-model-choice]], [[resume-same-subagent]].
