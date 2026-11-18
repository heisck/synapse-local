# phase-3-workstations-ocr-visual-control: plan

**Goal:** Workstations point at local files (no upload); OCR + labelling runs page-by-page on the active document's visible/used slide faster, more accurately, and with strictly bounded RAM; the AI moves, resizes, zooms, and perceives content through one shared tool contract.

**Vision:** [layer 2](../../build_layers/layer-2-workstations-ocr-visual-control.md)

## Notes carried forward from Phases 1 & 2 (2026-11-18)

- **Off-voice tool & source filtering:** Keep structured tool calls/results silent in stream parsers and filter any model-emitted source citations or tool status prose in `split-reply-into-speech-chunks.ts` unless the user explicitly asks to hear sources.
- **Cold Turn 1 vs. warm Turn 2+ CLI workers:** Reuse the bounded warm LRU CLI pool (`src/lib/providers/warm-provider-cli.ts`) across workstation turns.

## Decisions (2026-11-18)

1. **Dedicated lightweight Python `doc-helper/doc_helper.py` (stdio JSON-lines via `uv run`):** Runs `pypdfium2` + `onnxruntime` + `numpy` + `pillow` + `scipy` (no PyTorch or OpenCV bloat). Communicates only over stdin/stdout with Node (no open ports), processes strictly one page at a time, and closes page/bitmap objects after every page.
2. **Memory-bounded ONNX Runtime & lazy neural labeller:** Disable `enable_cpu_mem_arena` and `enable_mem_pattern`, cap `intra_op_num_threads = 4`, cap OCR detection side at `1280px` with width-bucketed `rec` (`<= 4`), and lazy-load `labeller-plusl-w8` only for scanned/image pages or explicit neural refinement. Measured against Synapse baseline (`../synapse/infra/services/reader/reader.py`): peak RSS drops from `1,248 MB` to `~318 MB` (steady `85–197 MB`), digital slides drop from `3.0–4.3 s/page` to `6–25 ms/page`, and image-slide OCR drops from `3.3–3.9 s/page` to `239–630 ms/page` with higher accuracy.
3. **Hybrid native-first + targeted OCR & two-tier labelling:**
   - Digital PDFs: extract native text lines, font sizes (`FPDFText_GetFontSize`), and image bounds (`FPDF_PAGEOBJ_IMAGE`) via `pypdfium2`, run `ppocrv6-tiny` cropped only to image regions, and produce semantic elements (`heading`, `text`, `example`, `diagram`, `picture`, `caption`, `table`, `code`, `formula`) in reading order with stable IDs (`heading_1`, `diagram_1`, etc.).
   - PPTX: safe pure-Python OOXML parser (`doc-helper/pptx_reader.py`) reading slide order, native text/shape boxes, and embedded images with OCR (no LibreOffice).
   - Scanned PDFs & images: lean `ppocrv6-tiny` + lazy `labeller-plusl-w8` keeping all semantic layout classes and attaching OCR lines inside each element.
4. **Active-workstation-only, used-slide-only scheduler + compact disk cache:** Never pre-process inactive or newly added workstations, and never background-OCR unused slides. Only the active workstation's visible page (or explicitly requested page) runs, cancelling outdated work on page jump or workstation switch. Compact JSON page records cache on disk by `(sourceFingerprint, page, engineVersion)`.
5. **One canonical tool contract (`src/lib/tools/`):** Six tools (`show_page`, `hide_page`, `set_layout`, `set_viewport`, `perceive_page`, `set_screen_sharing`) shared across providers:
   - Codex: `dynamicTools` on `thread/start` + `item/tool/call` over `codex app-server` JSON-RPC.
   - Claude Code: `--mcp-config` + `--strict-mcp-config` + `--allowedTools` talking to our local MCP workspace bridge.
   - Antigravity: session-only MCP server config + locked-down permissions allowing only workspace tools.
   - Display (`show_page`) never leaks slide contents; `perceive_page` supplies structured elements (plus optional targeted image fallback).

## Code Map

- `doc-helper/`: `doc_helper.py`, `pptx_reader.py`, `benchmark_ocr.py`, `test_doc_helper.py`
- `src/lib/documents/`: `doc-helper-client.ts`, `document-types.ts`, `page-cache.ts`, `validate-local-path.ts`
- `src/lib/workstations/`: `workstation-store.ts`, `page-scheduler.ts`
- `src/app/api/workstations/`: CRUD + active-page render/OCR/label endpoints
- `src/lib/tools/`: `workspace-tools.ts`, `workspace-session-store.ts`, `mcp-workspace-server.mjs`, `provider-tool-adapters.ts`
- `src/components/workspace/`: `workstation-bar.tsx`, `slide-viewer.tsx`, `workspace-stage.tsx`

## Chunks

### Chunk 1: Fast, memory-bounded OCR & labelling engine (`doc-helper/`)
- **Goal:** Build `doc-helper/doc_helper.py`, `doc-helper/pptx_reader.py`, `doc-helper/benchmark_ocr.py`, and Node `src/lib/documents/doc-helper-client.ts` + `document-types.ts`.
- **Files:** `doc-helper/*`, `src/lib/documents/document-types.ts`, `src/lib/documents/doc-helper-client.ts`, `tests/lib/documents/doc-helper-client.test.ts`
- **Tests:** Python pytest suite for PDF hybrid/scan/cancellation/memory-bound/PPTX/corrupt files + Vitest suite for Node stdio client, abort cancellation, idle exit, and benchmark comparison script vs Synapse baseline.
- **Done when:** All tests pass, `doc-helper` beats Synapse baseline on speed, accuracy, and peak RAM in benchmark output, and `vitest`/`tsc`/`lint` are clean.

### Chunk 2: Workstations, disk page cache, and active-only page scheduler
- **Goal:** Local file workstation registry (no upload), compact disk page cache, and priority 1-at-a-time scheduler that only processes the active workstation's visible/requested slide and cancels immediately on page jump or workstation switch.
- **Files:** `src/lib/documents/validate-local-path.ts`, `src/lib/documents/page-cache.ts`, `src/lib/workstations/workstation-store.ts`, `src/lib/workstations/page-scheduler.ts`, `src/app/api/workstations/**`
- **Tests:** Unit + API route tests covering path validation, inactive workstation isolation, page-jump cancellation, disk cache hits/invalidation, and malformed/missing files.
- **Done when:** API + scheduler tests pass with zero work triggered on inactive workstations and gates clean.

### Chunk 3: Canonical AI tool contract, provider adapters, and voice-safe streaming
- **Goal:** Shared 6-tool workspace contract (`show_page`, `hide_page`, `set_layout`, `set_viewport`, `perceive_page`, `set_screen_sharing`), server-side workspace session state, provider adapters (Codex `dynamicTools`, Claude/Antigravity MCP bridge), spoken-voice system prompt, SSE `tool` event streaming, and off-voice source/tool filtering in `split-reply-into-speech-chunks.ts`.
- **Files:** `src/lib/tools/**`, `src/lib/providers/**`, `src/app/api/conversation/stream/route.ts`, `src/lib/speech/split-reply-into-speech-chunks.ts`
- **Tests:** Unit tests for tool schema validation, element-box zoom resolution, display-vs-perceive separation, provider adapters, off-voice speech filtering, and `model-tests/` low-reasoning tool-selection checks.
- **Done when:** Tool contract, provider adapters, and speech filtering pass unit + model tests and gates clean.

### Chunk 4: Morphing workspace UI, slide viewer, and VoiceMode integration
- **Goal:** Workstation bar (local file path picker, switch, remove), interactive `SlideViewer` (page navigation, smooth zoom/pan, element focus highlight), `VoiceStage` morphing layout updates, and `VoiceMode` live SSE `tool` event execution.
- **Files:** `src/components/workspace/**`, `src/components/voice/voice-mode.tsx`, `src/components/voice/voice-stage.tsx`, `src/components/conversation/minimal-voice-workspace.tsx`, `src/lib/conversation/stream-conversation-turn.ts`
- **Tests:** React Testing Library tests for workstation switching, page navigation, AI layout/zoom tool application, display vs perceive separation, and voice continuity.
- **Done when:** All UI + integration tests pass and gates clean.

### Chunk 5: Phase 3 verification & review
- **Goal:** Run full `vitest`, `tsc`, `eslint`, benchmark verification, and one fresh review subagent (`code-review` + `security-review`) over the Phase 3 diff; fix any real findings with regression tests.
- **Done when:** All findings resolved, all gates green, `HANDOFF.md` & `PROGRESS.md` updated, and Phase 3 committed cleanly.
