# phase-8-no-silence-between-parts: handoff

**Done:** chunks 0, 1, 5, P1 to P6 and decisions 5 to 19 are built, reviewed and fixed (PROGRESS: "Review fixes for decisions 18 and 19"). Committed after this handoff.

**Current chunk:** 4, the sweep.

**Next step:**
1. p4g (Hydrogen, after the review fixes): 282 s, 6 points, no silence, no flashes, no log problems. The card sat bottom-centre over the widget box's empty lower half, crossing its frame, while the space under the slide was clear. Next: run Haiku and Luna, then decide whether a clear spot that crosses no box frame should win.
2. Try Phonon-2's hotwords on code words ("git rebase", "localhost").

**Eval runs:** rsync `src/`, `model-tests/` and `scripts/`. Run `bash synapse-local-eval/.eval-runs/run-one-eval.sh <run> <provider> <model>` in the background, then summarise with `summ2.py`.

**Open:**
- p3g's 7.0 s "talk on late" silence.
- Astra's deferred items (decision 18).
- A touchscreen pinch (pointerType touch) is untested.
- Live previews compete with the voice for CPU; not measured.
