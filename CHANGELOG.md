# Changelog

All notable changes to Synapse Local. Versions follow [semantic versioning](https://semver.org/); betas are published on the npm `beta` tag.

## Unreleased

Whole-codebase audit and cleanup ([phase 10](docs/phases/phase-10-audit-and-cleanup/PLAN.md)).

### Security
- One guard checks every `/api` request: it refuses cross-site requests and requires an HttpOnly, SameSite=Strict cookie that the app window gets for a one-time launch code. The launch key itself never goes on a command line or into a log.
- The AI CLI that runs a model turn no longer inherits the launch key, and the menu launch's `app.log` is readable only by you.
- On Windows, provider CLIs and npm are started without passing prompt text through a shell.
- The release workflow uses least-privilege tokens, actions pinned to commits, and npm provenance.

### Fixed
- Closing or killing the launcher no longer leaves the app server or voice helper running. A launcher with no window stops after 15 minutes without a page.
- Setup no longer installs a provider CLI without asking.
- An interrupted Plan trail build carries on where it stopped, and a level that fails to open from the cache is built again.
- Completing a level twice no longer gives double XP.
- A corrupt `workstations.json` is set aside, never overwritten with an empty list.
- A crashed document helper is restarted instead of taking the server down.
- The installer no longer stops when piped into a shell that has no terminal.
- Quitting the app also stops one-off CLI turns, and `synapse-local` reports a failure when the app is killed.

### Changed
- The home page loads about 205 KiB of gzipped JavaScript, down from 775 KiB. Voice and Plan modes load when first opened.
- Gemini CLI runs through the same runner as the other CLIs.
- The separate Electron desktop build is gone. The app opens in an app window of an installed Chromium browser (Chrome, Edge, Brave or Chromium), or a normal browser tab when none is found.
- Docs: finished phases moved to `docs/history/`. Added [ARCHITECTURE](docs/ARCHITECTURE.md), [CONTRIBUTING](CONTRIBUTING.md) and [SECURITY](SECURITY.md).

### Removed
- Unused code: the word-cloze and beats Plan pipeline, unused mascot poses, the old streaming runner and a second speech path. `npm run check:unused` now keeps unused files and exports out.

## 0.1.0-beta.2 (2026-12-13)

- First run adds Synapse Local to the app menu (Linux), `~/Applications` (macOS) or the Start Menu and Desktop (Windows). `synapse-local remove-shortcuts` and `add-shortcuts` turn this off and on.
- One server per install: opening the app again reuses the running one.
- Up and Down switch between the answer and the lesson while a Plan answer is still streaming.
- Project website at [heisck.github.io/synapse-local](https://heisck.github.io/synapse-local/).
- Licence changed to AGPL-3.0. Versions up to and including 0.1.0-beta.1 stay under MIT.

## 0.1.0-beta.1 (2026-12-13)

First public beta: voice mode with local speech and OCR, Plan mode trails and quizzes, and the `synapse-local` command with `setup`, `update` and `doctor`.
