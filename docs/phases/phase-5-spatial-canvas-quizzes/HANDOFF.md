# phase-5-spatial-canvas-quizzes: handoff

Chunks 1–6 are built, reviewed (Opus code and security review, 9 findings fixed) and committed. Every model passes the spoken canvas sequence; the table is in PROGRESS.md.

- Next: chunk 7 (quizzes and dictated problem solving) has no plan yet. Ask the owner for the design direction first, then write its chunks in PLAN.md.
- Spoken evals: `model-tests/e2e/spoken-canvas-sequence.mjs` (run line in `model-tests/README.md`). After a wording change, run the smallest model of each provider. Also run the slowest only after a timing change.
- Never run two evals, or two sessions, against the same dev server at once: they share the workstation's canvas and corrupt each other's results.
- Keep the laptop lid open during a run. Closing it suspends the machine and every step after that fails.
- Start the app with `npm run dev`.
