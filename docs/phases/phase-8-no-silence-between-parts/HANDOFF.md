# phase-8-no-silence-between-parts: handoff

**Done:** chunks 0, 1, 5 and P1 to P6 (decisions 5 to 11), the trophy (12), chained replies (13), the helper port (14), the rail redesign (15), the p11h fixes, the learnt keep_teaching lead (decision 2), and all seven findings of the opus phase review. Committed on 2026-12-11.

**Current chunk:** 4, the sweep. The learnt lead is not yet checked live. The next Haiku run should show "talk on late" gaps under 2.5 s after the first slow answer (p12h: 3.9, 26.2, 4.6 s).

**Next step:** rsync `src/`, `model-tests/`, `scripts/` into `synapse-local-eval`, then run p13h (Haiku) and p12l (Luna). Summarise, harvest, and run `npm run test:replay`. Aim for at least 30 runs, then decide the `partsMode` default.

**Eval runs:** `bash synapse-local-eval/.eval-runs/run-one-eval.sh <run> <provider> <model>` in the background. It runs its own app on 3919 with the helper on 18240 and stops it afterwards. Test only Haiku and gpt-6-luna. Summarise with `python3 .eval-runs/summ2.py .eval-runs/<run>/teach-<provider-model>.json`.

**Open:**
- A chained reply dropped by a barge-in may leave board changes on the server.
- `start-synapse-app` uses only the default helper port.
- `keepPlan` lets a late builder rewrite a shown box.
- An old `show_part` hold may release a re-planned box at the old place.
- Resume for Gemini or Antigravity across per-role folders is unchecked.
- The p12h close step failed from a network outage (DNS lookups failed); re-run it when the network is up.
