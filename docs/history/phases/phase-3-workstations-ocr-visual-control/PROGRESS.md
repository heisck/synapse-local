# phase-3-workstations-ocr-visual-control: progress

## Chunk 1: Fast, memory-bounded OCR & labelling engine (2026-11-18)

- Built `doc-helper/pptx_reader.py` (safe OOXML slide/text/table/embedded-image extraction without LibreOffice; rejects zip bombs, duplicate entries, traversal, external rels, and XML DOCTYPE/ENTITY).
- Built `doc-helper/doc_helper.py` (stdio NDJSON worker, single-page execution, immediate page/bitmap cleanup + `gc.collect()`, ONNX Runtime CPU arena & mem-pattern disabled, 4-thread cap, hybrid native PDF text + font sizes + image-crop `ppocrv6-tiny` OCR + lazy `labeller-plusl-w8`, semantic block clustering with stable element IDs, and immediate `cancel` support).
- Built `src/lib/documents/document-types.ts` and `src/lib/documents/doc-helper-client.ts` (serialized stdio client, `AbortSignal` cancellation, idle shutdown, crash recovery).
- Verified with `doc-helper/test_doc_helper.py` (5/5 pytest passing), `tests/lib/documents/doc-helper-client.test.ts`, `npx vitest run` (32 files, 299 tests), `tsc`, `eslint`, and `doc-helper/benchmark_ocr.py` vs Synapse baseline (`8,196 ms` vs `32,959 ms` across 9 pages = `4.0x` faster overall, `6–51 ms` on digital pages, `310.7 MB` vs `1,246.8 MB` peak RSS = `4.0x` lower RAM).

## Chunk 2: Workstations, disk page cache, and active-only page scheduler (2026-11-18)

- Built `src/lib/documents/validate-local-path.ts` (absolute path + realpath + file type/size checks + streaming SHA-256 fingerprint without buffering large PDFs in RAM).
- Built `src/lib/documents/page-cache.ts` (compact JSON page cache keyed by `(fingerprint, page, engineVersion)` with corrupt-JSON recovery).
- Built `src/lib/workstations/workstation-store.ts` (local reference registry `id`, `name`, `filePath`, `pageCount`, `currentPage`, `active`; inspects metadata only, never triggers OCR on add/list).
- Built `src/lib/workstations/page-scheduler.ts` (strict single-flight active-workstation-only scheduler; refuses inactive workstations, deduplicates matching requests, and cancels outdated work via monotonic epoch + `AbortSignal` on page jump or workstation switch).
- Built `/api/workstations`, `/api/workstations/[id]`, `/api/workstations/[id]/activate`, `/api/workstations/[id]/pages/[page]`, and `/api/workstations/[id]/pages/[page]/image` with `refuseCrossSiteRequest` protection.
- Verified with 5 new test suites (`37` test files, `307` tests), `tsc --noEmit`, and `eslint .` all passing.

## Chunk 3: Canonical AI tool contract, provider adapters, and voice-safe streaming (2026-11-18)

- Built `src/lib/tools/workspace-tools.ts` (6 canonical tools: `show_page`, `hide_page`, `set_layout`, `set_viewport`, `perceive_page`, `set_screen_sharing`; enforces display vs perception separation, element-box focus zoom, and concise voice system prompt).
- Built `src/lib/tools/workspace-session-store.ts` (live session UI state + SSE command subscription).
- Built `src/lib/tools/provider-tool-adapters.ts`, `src/lib/tools/mcp-workspace-server.mjs`, and `src/app/api/tools/execute/route.ts` (Codex `dynamicTools` + in-process `item/tool/call`, Claude Code `--mcp-config` + `--strict-mcp-config`, Antigravity session-only `mcpServers` + lockdown deny rules, loopback-only token-authenticated bridge).
- Wired `workspaceTools` into `stream-provider-reply.ts`, `parse-conversation-request.ts`, `/api/conversation/stream/route.ts` (`event: tool` SSE emission), and added `stripOffVoiceTokens` in `split-reply-into-speech-chunks.ts`.
- Verified with 4 new test suites (`41` test files, `316` tests), `tsc --noEmit`, and `eslint .` all passing.

## Chunk 4: Morphing workspace UI, slide viewer, and VoiceMode integration (2026-11-18)

- Built `src/components/workspace/workstation-bar.tsx` (local file path entry, active workstation switcher, reference removal without deleting local files).
- Built `src/components/workspace/slide-viewer.tsx` (active-page image rendering, prev/next/zoom/reset controls, OCR/label readiness badge, element highlight box overlay, and abort-on-page-change).
- Wired live SSE `tool` event execution into `src/components/voice/voice-mode.tsx` (`show_page`, `hide_page`, `set_layout`, `set_viewport`, `set_screen_sharing`), `src/components/conversation/minimal-voice-workspace.tsx`, and `src/lib/conversation/stream-conversation-turn.ts`.
- Verified with `tests/components/workspace/workstation-bar.test.tsx`, `tests/components/workspace/slide-viewer.test.tsx`, and live SSE tool-morphing test in `tests/components/voice/voice-mode.test.tsx` (`43` test files, `319` tests, `tsc --noEmit`, `eslint .` all passing).

## Chunk 5: Phase 3 verification & review (2026-11-18)

- Ran one fresh `pro` review subagent over the full Phase 3 diff and resolved all 8 findings:
  - Added `refuseCrossSiteRequest` to all new workstation GET routes (`route.ts`, `pages/[page]/route.ts`, `pages/[page]/image/route.ts`).
  - Registered `doc_helper.py` cancel events on the stdin thread before queueing (`_serve_stdio`) so queued requests cancel cleanly before running.
  - Coalesced concurrent identical requests in `PageScheduler` during async disk cache lookup, prevented stale workstation snapshots from resurrecting inactive workstations, and propagated `AbortSignal`.
  - Scoped Antigravity warm worker key by `workspaceSessionKey`, kept `developerInstructions` on Codex `thread/resume` for tool sessions, and separated `activeSessionKey` per active workstation.
  - Synced `WorkspaceSessionStore` on workstation `PATCH` / `activate` / `DELETE` so manual page navigation updates `perceive_page` and `set_viewport`.
  - Moved ephemeral MCP config & `SYNAPSE_TOOL_TOKEN_FILE` to a `0o700` user-cache `mkdtemp` directory cleaned up on exit (keeping token out of CLI `--settings` argv).
  - Added cumulative slide media byte cap (`MAX_EXPANDED_BYTES`) in `pptx_reader.py` and forwarded `imageUrl` data URLs as MCP image content items.
  - Extracted shared `createServerToolExecutionDeps` helper and shrank `VoiceMascot` (`small`) whenever `SlideViewer` is visible.
- Added `model-tests/workspace-tools.test.ts` (fixed Codex `initialize` `capabilities.experimentalApi: true` for `dynamicTools`) and verified real Codex tool selection (`show_page`, `set_layout`, `perceive_page`).
