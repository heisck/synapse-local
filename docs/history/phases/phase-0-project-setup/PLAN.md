# phase-0-project-setup: plan

**Goal:** a running Next.js app with the test folders and the three gates (vitest, tsc, lint) clean, and the stack decided.

**Vision:** [layer 5](../../build_layers/layer-5-tech-stack-and-summary.md)

## Stack decisions (2026-11-17)

| Part | Pick | When it is installed |
| --- | --- | --- |
| App | Next.js 16.4.4, React 19.3.0, TypeScript 5 | Phase 0 |
| Styling | Tailwind CSS 4 | Phase 0 |
| Tests | Vitest 4.1.10 (`tests/`, `model-tests/`) | Phase 0 |
| Local state | Zustand | First chunk that needs shared UI state |
| Animation | Motion; GSAP only for mascot choreography, never on the same properties | Phase 2 |
| Components | shadcn/ui + Radix | Phase 2 |
| Documents | PDF.js | Phase 3 |
| Maths | KaTeX | Phase 4 |
| Voice | Pocket TTS through the Synapse Python helper (`../synapse/public/voice-helper.py`) | Phase 1 |
| OCR | The existing Synapse pipeline (Python) | Phase 3 |
| Storage | Plain files on disk. No database, Redis, queue or cloud | All |
| Rust | Not now. Only in phase 6, only where benchmarks show a gain | Phase 6 |

Why: one language (TypeScript) plus the Python that already works in Synapse gets a full voice loop running soonest. Rust adds a toolchain and a process boundary, so it has to earn its place with numbers.

**Packages:** versions are pinned to ones other repos on this machine already installed (Next 16.4.4 and React 19.3.0
from the 16.4 repos, Vitest 4.1.10 and Tailwind 4.3.2 from `../synapse`), so `npm install` takes the package files from
npm's local cache instead of downloading them. We do not copy another repo's `node_modules`: it carries that repo's
extra packages and machine-specific links. `.npmrc` sets `legacy-peer-deps=true` (see PROGRESS.md for why).

## Chunks

### 0.1 App, tests and gates

- **Files:** `package.json`, `tsconfig.json`, `next.config.ts`, `eslint.config.mjs`, `postcss.config.mjs`, `vitest.config.ts`, `vitest.model-tests.config.ts`, `.gitignore`, `src/app/{layout.tsx,page.tsx,globals.css}`, `tests/`, `model-tests/`.
- **Tests:** one test in `tests/` that renders nothing heavier than a pure function; `npx vitest run` must not pick up `model-tests/`.
- **Done when:** `npm run dev` serves the page, and `npx vitest run`, `npx tsc --noEmit`, `npm run lint` are clean.
