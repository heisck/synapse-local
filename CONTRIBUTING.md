# Contributing

Thanks for helping. Synapse Local is AGPL-3.0; by sending a change you agree it is released under that licence.

## Set up

You need Node.js 20.9 or newer and [uv](https://docs.astral.sh/uv/) (for the Python voice and document helpers), plus at least one AI CLI signed in on your machine to try a real lesson.

```bash
git clone https://github.com/heisck/synapse-local.git
cd synapse-local
npm install
npm run dev     # the app on the first free port from 3000, with the voice helper beside it
```

How the parts fit: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

## Before you send a change

All of these must pass; CI runs the same ones.

```bash
npm run typecheck
npm run lint
npm test
npm run check:docs
npm run check:unused
```

Also run `npm run test:browser` after changing the board, box fitting or captions, `npm run test:replay` after changing widgets, the canvas fit or the teaching prompt, and `npm run test:python` after changing `doc-helper/`. [docs/TESTING.md](docs/TESTING.md) says what each layer catches and how to write a unit test.

## How the code is written

- App code lives in `src/`; tests live in `tests/`, in the same folders (`src/lib/speech/split-reply-into-speech-chunks.ts` is tested by `tests/lib/speech/split-reply-into-speech-chunks.test.ts`).
- Every name says what the thing does, in kebab-case for files: `split-reply-into-speech-chunks.ts`, not `utils.ts`.
- Test names state the behaviour: `it("rejects a corrupt zip header with a clear error")`. Cover the failure and edge cases, not only the happy path.
- Pipelines log each stage with a `[Prefix]` and context. Never swallow an error: `console.warn` for an expected fallback, `console.error` with the cause for a failure.
- Tests that call a real AI model, CLI or speech engine go in `model-tests/` and run only with `npm run test:models`.

## AI CLIs: stay inside their terms

Synapse runs each learner's own, unmodified CLI, signed in by that learner. A change must never read, copy, store or forward a CLI's login files or tokens, call a provider's API with them, patch or wrap the CLI, or add a hosted relay. The full rule: [AGENTS.md](AGENTS.md#8-provider-clis-stay-inside-their-terms).

## Reporting bugs and security problems

Open an issue for a bug, with the steps, what you expected and the terminal output. For a security problem, see [SECURITY.md](SECURITY.md) instead.
