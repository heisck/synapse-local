# phase-8-no-silence-between-parts: handoff

**Done:** chunks 0, 1, 5, P1 to P6 and decisions 5 to 22. Decisions 20 to 22 and the 2026-12-12 PROGRESS entries (card off frames and centred, wrapped pills, vertical widget centring, scene-aware show_part, fresh board per request, phone one column) are not yet reviewed.

**Current chunk:** 4, the sweep.

**Next step:**
1. Live eval after these changes: rsync `src/`, `model-tests/` and `scripts/` to the eval copy, then run p4g (Hydrogen) again, then Haiku and Luna. Check that the builder's `[Now:]` lists measured box sizes, that Hydrogen cues scenes 2 to 4, and where the card sits.
2. The phase review (AGENTS §4): one `opus` agent runs code-review and security-review over 3903a3d..HEAD.
3. Try Phonon-2's hotwords on code words ("git rebase", "localhost").

**Eval runs:** `bash synapse-local-eval/.eval-runs/run-one-eval.sh <run> <provider> <model>` in the background, then summarise with `summ2.py`.

**Open:**
- Owner calls: `SLIDE_SIDE_MAX_SHARE` 0.7 vs 0.55, and the phone layout of the whole voice page (transcript folding left, slides hidden). Only the board is checked at phone width.
- p3g's 7.0 s "talk on late" silence. A touchscreen pinch is untested. CPU cost of live previews is not measured.
