# Synapse Local: project map

Synapse Local is the free, open-source, local-first version of Synapse: a voice-driven learning workspace.
The user's own AI CLIs (Codex, Claude, Gemini) do the thinking; this app owns the files, the screen and the voice.

Rules: [AGENTS.md](../AGENTS.md). Read that first.

## Phases

| Phase | Builds | Vision doc | Status |
| --- | --- | --- | --- |
| [phase-0-project-setup](history/phases/phase-0-project-setup/) | Stack, Next.js app, test folders, gates | [layer 5](history/build_layers/layer-5-tech-stack-and-summary.md) | Done |
| [phase-1-voice-conversation](history/phases/phase-1-voice-conversation/) | Provider CLIs, streaming reply, Pocket TTS speech | [layer 1](history/build_layers/layer-1-voice-conversation.md) | Done |
| [phase-2-voice-mode-ui-port](history/phases/phase-2-voice-mode-ui-port/) | Synapse voice mode screen and mascot, ported as is | none (port) | Done |
| [phase-3-workstations-ocr-visual-control](history/phases/phase-3-workstations-ocr-visual-control/) | Local documents, OCR, AI-controlled layout | [layer 2](history/build_layers/layer-2-workstations-ocr-visual-control.md) | Done |
| [phase-4-page-intelligence-rendering](history/phases/phase-4-page-intelligence-rendering/) | Page index, page retrieval, tables/maths/code rendering | [layer 3](history/build_layers/layer-3-page-intelligence-rendering.md) | Done |
| [phase-5-spatial-canvas-quizzes](history/phases/phase-5-spatial-canvas-quizzes/) | Generative spatial canvas (named grid elements), quizzes, live problem solving | [layer 4](history/build_layers/layer-4-spatial-canvas-quizzes.md) | Done (chunks 24–34 continued it: teach by demonstrating) |
| [phase-6-rust-engine-and-packaging](history/phases/phase-6-rust-engine-and-packaging/) | Rust only where benchmarks prove it pays; installers | [layer 5](history/build_layers/layer-5-tech-stack-and-summary.md) | Done; what is left: [Left to do](#left-to-do) |
| [phase-7-voice-screen-sync](history/phases/phase-7-voice-screen-sync/) | Voice and screen in step, sticky Slides switch, clearer speech | Owner test 2026-12-11 | Done |
| [phase-8-no-silence-between-parts](phases/phase-8-no-silence-between-parts/) | No silence between lesson parts; boxes that fill their space; the model sees its own screen in detail | Owner asks 2026-12-11 | Paused for phase 10; resume from its HANDOFF |
| [phase-9-app-launcher-and-project-site](phases/phase-9-app-launcher-and-project-site/) | App menu entry on first run, one server per install, AGPL licence, project site | Owner asks 2026-12-12 | Released as 0.1.0-beta.2; open items in its HANDOFF |
| [phase-10-audit-and-cleanup](phases/phase-10-audit-and-cleanup/) | Whole-codebase audit: one API guard and launch key, bug fixes, dead code, shared helpers, performance, test architecture, docs | Owner asks 2026-12-13 | Current |

A phase's chunks are written when it starts, using what the previous phase learnt.

## Where things live

| Path | What |
| --- | --- |
| `src/` | App code |
| `tests/` | All tests, mirroring `src/`. Run by `npx vitest run` |
| `model-tests/` | Tests that call real AI models, CLIs or TTS. Run by `npm run test:models` |
| `replay-tests/` | Widgets real models made, re-run in a real browser. Run by `npm run test:replay`; all layers in [TESTING.md](TESTING.md) |
| `docs/phases/` | Open phases, one folder each: PLAN, PROGRESS, HANDOFF |
| `docs/history/` | Finished phases 0 to 7 (PLAN and PROGRESS, kept as written) and `build_layers/`, the owner's vision for each layer |
| [ARCHITECTURE.md](ARCHITECTURE.md) | How the parts fit: app, API guard, provider CLIs, voice and doc helpers, launcher |
| `docs/build-guide/` | Reference: [Advisor.md](build-guide/Advisor.md) (Opus advisor) |

## Reused from the Synapse repo (`../synapse`)

| What | Where in Synapse | Used in |
| --- | --- | --- |
| Pocket TTS + Parakeet STT local helper (Python) | `../synapse/public/voice-helper.py` | Phase 1 |
| Voice client code (helper, PCM, WAV, speech splitting) | `../synapse/src/lib/voice/` | Phase 1 |
| Voice mode screen, mascot, Silero VAD + WebRTC noise gate (`audioLive.ts`) | `../synapse/src/components/tutor/VoiceMode.tsx`, `../synapse/src/lib/voice/audioLive.ts` | Phase 2 |

## Left to do

Carried from phase 6; the open phases' HANDOFFs hold their own items.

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

**Eval servers:** keep spoken evals on an isolated dev copy with its own store (`SYNAPSE_WORKSTATIONS_PATH`), never :3001. Pass `HELPER_ORIGIN` and `DEV_LOG`, and give the copy its own voice helper with `SYNAPSE_VOICE_HELPER_PORT` (the default 18230 belongs to the main checkout).
