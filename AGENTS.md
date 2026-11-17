<!-- BEGIN:nextjs-agent-rules -->

# This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

# Agent Development Standards & Directives

## 1. Mandatory Testing Across Every Layer (Non-Negotiable)

Whenever you add, modify, fix, or refactor any code in this repository:
- **Write Tests for Every Layer**: Every new feature, utility, parser, service, extractor, storage handler, or UI component behavior must have dedicated tests covering unit logic, integration boundaries, and realistic failure/edge cases.
- **Design for Easy Debugging**:
  - Use clear, descriptive test descriptions indicating expected behavior and conditions (e.g., `it("rejects corrupt zip headers with clear error message")`).
  - Isolate test scenarios and provide explicit assertions with informative failure output so any failure immediately identifies the exact layer and failure mode.
  - Test corrupt inputs, boundary conditions (empty files, giant buffers, malformed data, unexpected characters), and network/storage error recovery.
- **Run and Verify Before Finishing**:
  - Always execute relevant test suites (`npx vitest run ...`) and verify 100% pass rates.
  - Always verify TypeScript compilation (`npx tsc --noEmit`) and lint checks (`npm run lint`).
  - Never conclude a task with broken tests, unverified changes, or missing coverage for modified layers.

---

## 2. Detailed Logging & Observability

To ensure rapid troubleshooting and transparent debugging in development, tests, and production:
- **Comprehensive Step & Progress Logging**:
  - Complex pipelines (e.g. file upload, extraction, sanitization, indexing, embedding generation, LLM streaming, database operations) must emit structured, readable logs tracing each pipeline stage.
  - Include relevant contextual metadata in log statements (such as `fileName`, `fileSize`, `mimeType`, `step`, `slideIndex`, `courseId`, duration/timing).
- **Actionable Error & Warning Logs**:
  - Never catch and swallow errors silently.
  - Always log descriptive error messages along with the cause, stack trace, and recovery fallback if one is taken (e.g., `console.error("[DocumentExtractor] Failed to parse slide 3 in PPTX:", error)`).
  - Distinguish between expected graceful fallbacks (`console.warn`) and critical pipeline failures (`console.error`).
- **Debugging Ergonomics**:
  - Keep log messages clean, structured, and easy to filter using consistent prefixes (e.g., `[UploadPipeline]`, `[Normalizer]`, `[PptxBrowser]`, `[OriginalStorage]`).
  - Provide sufficient detail in logs so that any developer or agent inspecting test output or runtime console can trace execution flow without attaching an interactive debugger.

---

## 3. Subagents: the smallest model that can do the job (owner's rule, 2026-09-27)

Subagents cost credits, so each subtask goes to the cheapest model that can handle it. Set
`model` on every Agent call; never leave it to inherit the main model by default.

| Subtask | Model |
| --- | --- |
| Look up one fact: a package version, a model card, a licence, an API signature, a file list | `haiku` |
| Research across several sources, or read and summarise long docs, with a structured report | `sonnet` |
| The ONE review after everything is built (code-review plus security-review) | `sonnet` if it can handle the range; `opus` when the range is more technical (auth, billing, secrets, concurrency, security, tricky architecture) |
| Writing or running tests | the tool's cheap test model: `haiku` (Claude), Luna (Codex), Flash (Antigravity) |
| Building code | not delegated; the main agent builds |

- Keep briefs tight: say exactly what to return and how short, so a small model stays on task.
- One agent per question. Do not fan out several agents for one answer.
- A subagent's report is a claim. Verify anything that decides code or money before acting on it.

### 3a. Do it yourself, delegate, fan out, or ask the advisor (owner's rule, 2026-11-11)

Source: `docs/build-guide/Advisor.md`, `docs/build-guide/Orchestrate.md`, the Claude API cost guide. Every extra
model costs a handoff. Take the first row that fits.

| Situation | Do this |
| --- | --- |
| One dependent chain, or small enough that a handoff costs more than doing it | Do it myself. No agent, no advisor. Measured: a coordinator or advisor lost to the main model alone on such work. |
| A self-contained bulky step and I only need the conclusion (many files, logs, long docs, research) | One subagent on the cheapest model that can do it (table above). |
| Many independent pieces, or too big for one context | One cheap agent per piece, all in one message. |
| Stuck, or about to commit to a risky plan | The advisor, under the rules below. |
| Is it right? | Tests, tsc, lint, then the ONE reviewer. The advisor is not a second reviewer. |

**The main model sets the cutoffs.** There are no fixed file, piece or consult counts. Delegate or fan out when the
tokens I would read myself clearly outweigh a short brief plus a short report; do it myself when they do not. Consult
the advisor when a wrong plan would cost more rework than one consult (chat size times the advisor's price).

**Delegating without double reads.** A subagent starts with an empty cache, so a file I read first is paid for twice, and I re-read it every message after.

- The brief is the question, the file paths and the return shape ("max 10 lines, with file:line"). Do not read the files first.
- Delegate only when I need the answer, not the contents. If I must see the code to decide or edit, I read it and nobody gets the file.
- Read only the file:line the agent returns.
- Every brief also says: do not spawn agents, do not consult the advisor (subagents inherit it), and if stopped and told to continue, carry on your own work.
- One failed piece does not fail the rest. List what was not covered. One agent per question still holds.

**The advisor.** Triggers are things I can see, not a feeling of difficulty (a model judging its own difficulty is the weak spot).

- After reading the code and forming a plan, before a change that is costly to undo (many files, a schema, auth, billing, a migration).
- The same error a second time.
- As many consults as the task earns, each worth its price. Not for routine edits, anything a test can answer, or the final check (the reviewer does that).
- Consult while the chat is small. Each consult re-reads the whole chat at the advisor's price with no cache (Opus 5.5 about $4 per 1M input, checked 2026-11-11: 100k tokens $0.40, 400k $1.60).
- If advice contradicts what I can see (a failing test, the file says otherwise), say so and trust the evidence.
- An advisor ranking below the main model is silently not attached. Check `/advisor`.

**Escalate on evidence.** Cheap first. If vitest, tsc or lint still fail after two honest attempts, escalate that step only (advisor, bigger model, or higher effort).

**Over or under.**

- Over: an agent for work that takes only a few tool calls; two agents on one question; reading a file and then delegating it; an advisor call on a routine turn.
- Under: reading many big files only to pull out one fact (that read belongs to haiku); the same failure three times with no escalation.

**Chat length.** Start a new chat when this one passes about 150k to 200k tokens and the next work is a different part of the code (Haiku: about 100k). Same part of the code: carry on. After 5 idle minutes the cache is cold, so above about 150k restart.

---

## 4. Explaining things to the owner (owner's rule, 2026-09-29)

When the owner asks how something works, explain it the way you would tell a friend:

- **Plain story, in order.** "We upload a slide, then this part does this, then that part does that." One short step per stage.
- **No code talk.** No file names, line numbers, function names or jargon unless asked.
- **One running example.** Pick one concrete case (e.g. "a 30 page biology PDF where page 12 is a picture of the heart") and follow it through every step.
- **Model calls spelled out.** For every AI call say when it happens, how many times, which model, and roughly how big the prompt is.
- **Short first.** Give the simple version; the owner will ask for details when they want them.

---

## 5. Phased builds: one folder, small chunks (owner's rule, 2026-11-10)

Big builds are split into phases, each in its own folder (for example
`docs/phases/phase-0-setup/`). The aim is a focused agent that never loses the
important context under too much reading.

- **Read only the phase folder.** Its `PLAN.md` is self contained: the rules, the decisions, a map
  of the code it touches, and the build chunks. Its `PROGRESS.md` says where the build stands and
  holds notes for the next agent. Do not read other phases' docs or older plans unless the phase
  plan links to a specific section and the current chunk needs it.
- **Keep PLAN.md complete.** When a decision changes or the code map moves, fix PLAN.md itself, so
  the next agent never has to piece the plan together from history. Nothing is said twice: PLAN.md
  is what to build, PROGRESS.md is where we are and what we learnt.
- **Build in chunks.** A chunk is one idea a reviewer can hold in their head: a handful of files,
  their tests, and nothing else. Each chunk in PLAN.md names its goal, the files it touches, the
  tests it needs, and when it is done.
- **Every chunk ends the same way.** Tests for every layer, `npx vitest run` on the touched areas,
  `npx tsc --noEmit`, `npm run lint`, a close read of the diff, then a PROGRESS.md entry
  (state, what changed, traps found). Then the next chunk, not before. The review happens once, after every chunk is built (see `docs/the-build-loop.md`).
- **Start of a session.** Read `PROGRESS.md` ("Resume here"), then only the current chunk in
  `PLAN.md`, then the files that chunk names.

---

## 6. Sonnet as main agent: escalate to the Opus advisor (owner's rule, 2026-11-17)

If the main agent is Sonnet (5.5 accepts an Opus 5 or later advisor) and it is having a hard time, use the advisor
tool as written in `docs/build-guide/Advisor.md` (pairing table: "Sonnet main + Opus advisor"). Check it is on with
`/advisor` (set with `/advisor opus`). The triggers are the ones in 3a: a plan costly to undo, the same error twice,
vitest/tsc/lint still failing after two honest attempts. Consult while the chat is small; trust evidence over advice.
