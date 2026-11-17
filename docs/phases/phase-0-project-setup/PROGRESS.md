# phase-0-project-setup: progress

## 0.1 App, tests and gates — done 2026-11-17

- **State:** `npm run dev` serves the page; `npx vitest run` 2/2, `npx tsc --noEmit` clean, `npm run lint` clean, `npm run test:models` passes with no tests yet.
- **Changed:** Next.js app in `src/app/`, configs at the root, `tests/` and `model-tests/` with separate vitest configs, `.npmrc`.
- **Traps:**
  - npm 10.9 crashes with `Cannot read properties of null (reading 'edgesOut')` while resolving vitest's optional peers. Fixed by `legacy-peer-deps=true` in `.npmrc`.
  - `npm install --prefer-offline` reads stale package lists from the cache and asks for versions that do not exist (`@tailwindcss/node@4.3.5`). Plain `npm install` still reuses cached package files.
  - `mergeConfig` in vitest concatenates `include` arrays, so a model-tests config built on the base config would also run every fast test. The model-tests config is standalone; `tests/vitest-configs-keep-model-tests-separate.test.ts` guards it.
  - `next dev` rewrites the block between the `nextjs-agent-rules` markers at the top of AGENTS.md. Leave it.
  - Never run `npx tsc` before `npm install`: npx installs an unrelated package called `tsc`.
