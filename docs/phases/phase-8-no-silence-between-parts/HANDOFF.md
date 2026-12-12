# phase-8-no-silence-between-parts: handoff

**Done:** chunks 0, 1, 5 and P1 to P6 (decisions 5 to 11), decisions 12 to 15, and the learnt lead, committed 2026-12-11. Since then, uncommitted:
- Arrows (decision 16), the fit drift fix, and the harness audit's cut markers.
- The Hydrogen benchmark (p1g to p3g), the builder-board starvation fix (`takeReadyBuilderBoard`), `unseenParts` in the eval, and every box drawing in.
- Slide layout (decision 17): row merge, the slide box sized to its page, the side column, no control bar, no diagram label, and the narrowed-box centring fix.

**Current chunk:** 4, the sweep.

**Next step:** run all gates, including `npm run test:replay` and `npm run test:browser`. Commit with explicit paths. Then run p4g (Hydrogen), Haiku and Luna on the eval copy, and check the slide size in their screenshots.

**Eval runs:** `bash synapse-local-eval/.eval-runs/run-one-eval.sh <run> <provider> <model>` in the background. Rsync `src/`, `model-tests/` and `scripts/` first. Summarise with `summ2.py`, and read `turn.json` `voiceLog` for the browser's `[Parts]` lines.

**Open:**
- p3g's 7.0 s "talk on late" silence. The side column is a heuristic (70% share, larger page wins). On a phone the model's row spans are kept, so a slide below a tall box sits far down.
- Harness audit items need measured runs. A barge-in may leave a chained reply's board changes; `keepPlan` lets a late builder rewrite a shown box; an old `show_part` hold may release a re-planned box at the old place.
- `start-synapse-app` uses only the default helper port. Gemini or Antigravity resume across per-role folders is unchecked.
