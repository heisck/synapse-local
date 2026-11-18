# Phase 4 — Page intelligence in the live workstation

## Decisions

Use the active document's local OCR cache for a paginated, extractive index. Opening the index must never start background OCR. Use the browser's measured CSS pixel rectangles, scroll boundaries, page dimensions and normalized OCR boxes for spatial feedback. A command is only verified once the browser has rendered it. Send compact geometry on demand. Keep document content inside the existing local workspace tool boundary.

## Chunks

1. **Document index and retrieval.** Extend the page cache, workspace tools and provider adapters. Test empty, partial, stale and paginated indexes and page dimensions. Done when the model can navigate from the index to a specific page.
2. **Live scene and controls.** Connect SlideViewer, VoiceStage, VoiceMode and workspace tools. Measure browser clipping, viewport and panels before and after fit, fill, scroll, focus and layout changes. Verify a real document in the browser with screenshots and compare all available models against the measured results.
3. **Presentation and continuity.** Render tables, equations, code and incremental steps in the voice workspace. Retain local workstation history, model, page and layout, with accessible navigation and return to live.
4. **Response and voice latency.** Measure provider first text and audio separately. Compare Pocket and Kokoro on identical cold and warm inputs and tune the measured bottlenecks. Preserve cancellation, intelligibility and the unchunked option.
5. **Verification.** Run all unit, integration, type, lint, browser, real provider and speech gates. Record per-model results, measurements, omissions and phase review before marking complete.
6. **Workstation-first navigation and model-sized panels.** Voice mode opens on "Your workstations" (pinned, grouped, create); a workstation keeps its document, provider/model, history, page and layout. Navigation is hidden during voice and opens from the Synapse logo (hover, click, keyboard, touch). Port the Synapse sidebar look as is. Clear history and clear model context are separate actions. The model can resize the response and slide panels and show or hide panels (never navigation or permission controls), verified through `get_workspace_state`. Done when a browser run shows switching workstations restores each one's state and a model call changes panel sizes with the measured result.
