# phase-6-rust-engine-and-packaging: handoff

All phases are built. Chunks 1–7 of phase 6 are done and committed (2026-12-10); see PROGRESS. No Rust: every layer 5 path meets its target in production.

## Left to do (the one list for the whole project)

**Owner (needs your machine or sign-in)**
1. Install and sign in to the Gemini CLI, then run its first live reply. The adapter is unit-tested only.
2. Run `install.ps1` on Windows PowerShell 5.1. It was checked only in a PowerShell 7 container.
3. Run `install.sh` on macOS.

**Agent**
4. Rerun the Antigravity spoken eval (`gemini-4-hydrogen-low`) once its quota resets. On 2026-12-10 it scored 2/11, all on quota errors.
5. Run talk while building live on Sonnet and Antigravity. It has passed on Haiku and Codex Luna.
6. Kokoro speed: first audio about 1.2 s, against Pocket's 0.45 s. Parity needs a model that streams inside a phrase (owner ask A6).
7. Exam details in the teaching prompt, put off by the owner on 2026-12-09 (A13).
8. The chart check failed once (Haiku, dev-haiku3) and did not repeat. Watch for it in the next evals.
9. The last-page guard and the 4 s lead board hold are unit-tested only (phase 5).
**Eval servers:** keep spoken evals on an isolated dev copy with its own store (`SYNAPSE_WORKSTATIONS_PATH`), never :3001. Pass `HELPER_ORIGIN` and `DEV_LOG`. The voice helper's port 18230 is fixed, so only one helper runs at a time.
