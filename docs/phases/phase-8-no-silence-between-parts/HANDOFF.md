# phase-8-no-silence-between-parts: handoff

**Done:** chunks 0, 1, 5, P1 to P6 and decisions 5 to 25. Decisions 20 to 25 and the 2026-12-12 PROGRESS entries are not yet reviewed. Decisions 23 to 25 (card hold, `show_earlier_boxes`, hand-over wait) are uncommitted until the owner asks.

**Current chunk:** 4, the sweep.

**Beta release (2026-12-13):** The launcher test now waits for signal handlers. CI and release workflows use Node 24 actions with Node 22 for the app. The sweep is unchanged.

**Next step:**
1. Live check of decisions 23 to 25: ask to go section by section and wait, then ask for an earlier diagram back; watch that the card stays put while captions change.
2. Dark text on a dark background on the owner's 10,000 balance board (screencast 6:05): find whether the builder's colours or our box theme caused it.
3. Live eval after these changes: rsync `src/`, `model-tests/` and `scripts/` to the eval copy, run p4g (Hydrogen), then Haiku and Luna.
4. The phase review (AGENTS §4): one `opus` agent runs code-review and security-review over 3903a3d..HEAD.

**Eval runs:** `bash synapse-local-eval/.eval-runs/run-one-eval.sh <run> <provider> <model>` in the background, then summarise with `summ2.py`.

**Open:**
- Owner calls: `SLIDE_SIDE_MAX_SHARE` 0.7 vs 0.55, and the phone layout of the whole voice page.
- p3g's 7.0 s "talk on late" silence. A touchscreen pinch is untested. The owner's dev server writes no log file, so a screencast session can't be matched to logs.
