<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

# Synapse Local: the rules

This file is the only rulebook. Project map and phase list: [docs/BUILD.md](docs/BUILD.md).

## 1. Start of a session

1. Open the current phase folder named in [docs/BUILD.md](docs/BUILD.md).
2. Read its `HANDOFF.md`, then only the current chunk in `PLAN.md`, then the files that chunk names.
3. Do not read other phases or old docs unless the plan links a specific section.

## 2. Phase folders

Each phase lives in `docs/phases/phase-<n>-<what-it-builds>/` with three files:

| File | Holds | How it changes |
| --- | --- | --- |
| `PLAN.md` | What to build: goal, decisions, code map, chunks (goal, files, tests, done-when) | Edited in place so it is always complete and current |
| `PROGRESS.md` | Finished chunks and traps learnt | Append one entry per finished chunk |
| `HANDOFF.md` | Resume here: current chunk, next step, blockers | Overwritten at the end of every session, under 20 lines |

When a phase is done and nothing in its HANDOFF is still open, its folder moves to `docs/history/phases/` without the HANDOFF, and anything left goes to the "Left to do" list in [docs/BUILD.md](docs/BUILD.md). Exactly one phase is Current.

Nothing is written twice. A chunk is one idea a reviewer can hold in their head: a few files and their tests.

## 3. Code layout and names

- App code in `src/`. All tests in `tests/`, mirroring `src/` (`src/lib/speech/split-reply-into-speech-chunks.ts` → `tests/lib/speech/split-reply-into-speech-chunks.test.ts`).
- Tests that call a real AI model, CLI provider or the TTS engine live in `model-tests/`. They cost money and time, so `npx vitest run` skips them; run them with `npm run test:models`.
- Every name says what the thing does: `split-reply-into-speech-chunks.ts`, not `utils.ts`; `startLocalMicVad`, not `handle`. Files and folders in kebab-case.

## 4. The build loop

1. **Build a chunk** with the smallest change that works.
2. **Test it.** Unit, integration boundary, and failure/edge cases (empty, huge, malformed, network/storage errors). Test names state the behaviour: `it("rejects a corrupt zip header with a clear error")`.
3. **Gates:** `npx vitest run`, `npx tsc --noEmit`, `npm run lint`, `npm run check:docs`, `npm run check:unused` all clean; after touching widgets, the canvas fit or the teaching prompt, also `npm run test:replay`; after touching the canvas board, box fit or captions, also `npm run test:browser`. Then add the `PROGRESS.md` entry and move on. What each test layer catches: [docs/TESTING.md](docs/TESTING.md).
4. **One review after the whole phase**: one fresh agent runs `code-review` (high) and `security-review` over the range. `sonnet`, or `opus` for technical ranges (auth, secrets, concurrency, process spawning).
5. **Fix every real finding** with a regression test, re-run the gates, then commit. If the reviewer stops on a usage limit, resume that same agent.

## 5. Logging

- Pipelines (voice, provider calls, OCR, file access) log each stage with a `[Prefix]` and context: `fileName`, `page`, `provider`, `durationMs`.
- Never swallow an error. `console.warn` for an expected fallback, `console.error` with the cause for a failure.

## 6. Subagents and the advisor

- I build the code myself. Subagents only read bulk material or do the one review.
- Always set `model`: `haiku` for one fact or for writing/running tests, `sonnet` for multi-source research and the review, `opus` only for a technical review.
- A brief is the question, file paths and return shape ("max 10 lines, with file:line"). Do not read the files first. Every brief says: do not spawn agents, do not consult the advisor, if stopped and told to continue, carry on.
- Escalate on evidence: the same error twice, or gates still failing after two honest attempts, or before a change costly to undo. If the main model is Sonnet, use the Opus advisor ([docs/build-guide/Advisor.md](docs/build-guide/Advisor.md), check `/advisor`).
- Start a new chat past about 150k tokens when the next work is a different part of the code.

## 7. Working with the owner

- Technical picks (library, model, runtime): choose one, record it in the phase `PLAN.md` decisions, explain in plain words. No menus.
- Ask only for design direction or owner calls; otherwise keep going with short updates.
- If another agent works in the repo at the same time: edit only my files, commit with explicit paths, pass findings about their code to the owner word for word.
- Explaining how something works: a plain story in order, one running example, no code talk, and for each AI call say when, how often, which model and roughly how big. Short first.

## 8. Provider CLIs: stay inside their terms

Synapse runs the user's own, unmodified Claude Code / Codex / Antigravity / Gemini CLI, signed in by the user, on the user's machine, for that user only. Anthropic's terms allow this ("an end user … signing in to the unmodified Claude Code binary with their own Claude subscription"). Hermes Agent and OpenClaw were blocked for taking subscription login tokens and calling the provider's API from their own code. These rules keep us on the allowed side; they do not limit how the app drives the CLIs.

- Never read, copy, store or forward a provider's login files or tokens (`~/.claude`, `~/.codex/auth.json`, `~/.gemini`, keychains), and never build our own sign-in. The CLI signs itself in.
- Never call a provider's API with credentials taken from its CLI, and never patch or wrap the CLI binary.
- No hosted relay, no shared accounts: one user, one machine, their own account and limits.
- Never use provider names or logos in our product name or logo. Plain text like "works with your Claude Code" is fine.
- Terms check and sources: [phase 1 PLAN](docs/history/phases/phase-1-voice-conversation/PLAN.md#provider-terms-checked-2026-11-18).
