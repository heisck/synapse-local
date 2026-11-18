# phase-3-workstations-ocr-visual-control: plan

**Goal:** Workstations point at local files (no upload); OCR runs on the active document, visible page first; the AI moves, resizes and zooms content through one shared tool contract.

**Vision:** [layer 2](../../build_layers/layer-2-workstations-ocr-visual-control.md)

## Notes carried forward from Phases 1 & 2 (2026-11-18)

- **Off-voice tool & source filtering:** When Phase 3 enables workspace/file/web tools on provider CLIs, keep structured tool calls/results silent in stream parsers and filter any model-emitted source citations or tool status prose in `split-reply-into-speech-chunks.ts` unless the user explicitly asks to hear sources.
- **Cold Turn 1 vs. warm Turn 2+ CLI workers:** Turn 1 of a fresh session still pays cold `agy` CLI boot (`8.6–26.4 s`), while Turn 2+ (including after closing Voice Mode, switching models and returning, or refreshing the page) reuses the bounded warm LRU CLI pool (`src/lib/providers/warm-provider-cli.ts`). Live physical-mic Turn 2 browser E2E against real `agy`/`codex` can be checked once Phase 3 workstation turns are wired.

## Chunks

Written when this phase starts, from what the previous phase learnt.
